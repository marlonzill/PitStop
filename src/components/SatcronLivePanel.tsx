import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Browser } from '@capacitor/browser';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { AlertTriangle, ExternalLink, Globe, RefreshCw, Trophy, WifiOff } from 'lucide-react';
import { resolveApiBaseUrl } from '../utils/baseApi';

const RESULTS_URL_STORAGE_KEY = 'pitstop_resultados_last_url_v1';
const MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

function normalizeResultsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasExplicitScheme
    ? trimmed
    : trimmed.startsWith('//')
      ? `https:${trimmed}`
      : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function loadSavedResultsUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(RESULTS_URL_STORAGE_KEY) || '';
    return normalizeResultsUrl(saved) ?? '';
  } catch {
    return '';
  }
}

function saveResultsUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (url) {
      window.localStorage.setItem(RESULTS_URL_STORAGE_KEY, url);
    } else {
      window.localStorage.removeItem(RESULTS_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function injectClientBaseHtml(html: string, targetUrl: string): string {
  const baseDirUrl = new URL('.', targetUrl).toString();
  const safeBaseHref = escapeHtmlAttr(baseDirUrl);

  const cleaned = html
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?\s*(?:Content-Security-Policy|Content-Security-Policy-Report-Only|X-Frame-Options)\s*["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');

  const navBridgeScript = `<script>(function(){try{document.addEventListener('click',function(e){if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;var el=e.target;while(el&&el.tagName!=='A')el=el.parentElement;if(!el)return;var rawHref=el.getAttribute('href');if(!rawHref)return;var trimmed=rawHref.trim();if(!trimmed||trimmed.charAt(0)==='#'||/^javascript:/i.test(trimmed)||/^mailto:/i.test(trimmed)||/^tel:/i.test(trimmed))return;if(el.hasAttribute('download'))return;var target=(el.getAttribute('target')||'').toLowerCase();if(target==='_blank')return;var resolved=el.href;if(!resolved||!/^https?:\\/\\//i.test(resolved))return;e.preventDefault();window.parent.postMessage({type:'pitstop-resultados-navigate',url:resolved},'*');},false);}catch(_err){}})();</script>`;
  const injectedHeadTags = `<base href="${safeBaseHref}">\n${navBridgeScript}`;

  if (/<head(\s[^>]*)?>/i.test(cleaned)) {
    return cleaned.replace(/<head(\s[^>]*)?>/i, (match) => `${match}\n${injectedHeadTags}`);
  }
  if (/<html(\s[^>]*)?>/i.test(cleaned)) {
    return cleaned.replace(
      /<html(\s[^>]*)?>/i,
      (match) => `${match}\n<head>\n${injectedHeadTags}\n</head>`
    );
  }
  return `<!doctype html><html><head>${injectedHeadTags}</head><body>${cleaned}</body></html>`;
}

export const SatcronLivePanel: React.FC = () => {
  const [urlInput, setUrlInput] = useState<string>(() => loadSavedResultsUrl());
  const [activeUrl, setActiveUrl] = useState<string>(() => loadSavedResultsUrl());
  const [reloadNonce, setReloadNonce] = useState<number>(() => Date.now());
  const [proxiedHtml, setProxiedHtml] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const applyAndReloadUrl = useCallback((rawValue: string) => {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      setUrlError(null);
      setFetchError(null);
      setProxiedHtml('');
      setActiveUrl('');
      saveResultsUrl('');
      return;
    }
    const normalized = normalizeResultsUrl(trimmed);
    if (!normalized) {
      setUrlError('Link inválido. Verifique o endereço digitado.');
      return;
    }
    setUrlError(null);
    setFetchError(null);
    setUrlInput(normalized);
    setActiveUrl(normalized);
    saveResultsUrl(normalized);
    setReloadNonce(Date.now());
  }, []);

  const handleOpenExternal = useCallback(async () => {
    const safeUrl = normalizeResultsUrl(activeUrl || urlInput);
    if (!safeUrl) return;
    if (Capacitor.isNativePlatform()) {
      try {
        await Browser.open({ url: safeUrl });
        return;
      } catch {
        // Fallback below if native browser plugin fails
      }
    }
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  }, [activeUrl, urlInput]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const payload = event.data as { type?: string; url?: string } | null;
      if (!payload || payload.type !== 'pitstop-resultados-navigate') return;
      if (typeof payload.url !== 'string') return;
      const nextSafeUrl = normalizeResultsUrl(payload.url);
      if (nextSafeUrl) {
        applyAndReloadUrl(nextSafeUrl);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [applyAndReloadUrl]);

  useEffect(() => {
    if (!activeUrl || !isOnline) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const cacheBust = reloadNonce || Date.now();

    const loadProxiedPage = async () => {
      setIsLoading(true);
      setFetchError(null);

      try {
        const apiBase = resolveApiBaseUrl();
        const useExpressProxy = !Capacitor.isNativePlatform() || Boolean(apiBase);

        if (useExpressProxy) {
          const proxyUrl = `${apiBase}/api/proxy-results?url=${encodeURIComponent(activeUrl)}&t=${cacheBust}`;
          const resp = await fetch(proxyUrl, {
            method: 'GET',
            cache: 'no-store',
            signal: controller.signal,
          });

          const contentType = resp.headers.get('content-type') || '';
          if (!resp.ok) {
            if (contentType.includes('application/json')) {
              const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
              throw new Error(errJson?.error || `Falha ao carregar apuração (HTTP ${resp.status}).`);
            }
            throw new Error(`Falha ao carregar apuração (HTTP ${resp.status}).`);
          }

          const html = await resp.text();
          if (!html.trim()) {
            throw new Error('A página retornou conteúdo vazio.');
          }
          if (!cancelled) {
            setProxiedHtml(html);
          }
          return;
        }

        // Standalone Android APK fallback using native CapacitorHttp (bypasses CORS and X-Frame-Options)
        const targetWithBust = (() => {
          try {
            const parsed = new URL(activeUrl);
            parsed.searchParams.set('_ps_t', String(cacheBust));
            return parsed.toString();
          } catch {
            return activeUrl;
          }
        })();

        const nativeResp = await CapacitorHttp.get({
          url: targetWithBust,
          headers: {
            'User-Agent': MOBILE_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
          connectTimeout: 12000,
          readTimeout: 12000,
        });

        if (nativeResp.status < 200 || nativeResp.status >= 300) {
          throw new Error(`O site respondeu com HTTP ${nativeResp.status}.`);
        }

        const rawHtml =
          typeof nativeResp.data === 'string'
            ? nativeResp.data
            : nativeResp.data
              ? String(nativeResp.data)
              : '';

        if (!rawHtml.trim()) {
          throw new Error('A página retornou conteúdo vazio.');
        }

        if (!cancelled) {
          setProxiedHtml(injectClientBaseHtml(rawHtml, activeUrl));
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar a apuração neste endereço.';
        setFetchError(msg);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadProxiedPage();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeUrl, reloadNonce, isOnline]);

  return (
    <section className="flex h-[calc(100dvh-118px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] min-h-[420px] flex-col gap-2 text-[var(--ps-text)]">
      {/* Barra Superior Enxuta: Título + Abrir Externo + Input URL + Botão ATUALIZAR */}
      <div className="shrink-0 space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Trophy className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <h2 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide uppercase truncate">
              RESULTADOS
            </h2>
          </div>

          {activeUrl && (
            <button
              type="button"
              onClick={() => {
                void handleOpenExternal();
              }}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 text-[11px] font-bold text-[var(--ps-muted)] transition-colors hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>Abrir Externo</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyAndReloadUrl(urlInput);
          }}
          className="flex flex-row items-center gap-2"
        >
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={urlInput}
            onChange={(e) => {
              const nextVal = e.target.value;
              setUrlInput(nextVal);
              if (urlError) setUrlError(null);
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData('text');
              if (pasted && pasted.trim()) {
                const normalized = normalizeResultsUrl(pasted);
                if (normalized) {
                  e.preventDefault();
                  applyAndReloadUrl(normalized);
                }
              }
            }}
            placeholder="Cole o link da apuração aqui..."
            aria-label="Link da apuração de resultados"
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 font-mono text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
          />

          <button
            type="submit"
            disabled={isLoading}
            className="pitstop-btn-red inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-extrabold uppercase whitespace-nowrap disabled:opacity-70"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 shrink-0 ${isLoading && isOnline ? 'animate-spin' : ''}`}
            />
            <span>ATUALIZAR</span>
          </button>
        </form>

        {urlError && (
          <p className="font-mono text-[11px] font-semibold text-[var(--ps-amber)]">
            {urlError}
          </p>
        )}
      </div>

      {/* Área Principal 100% Limpa (HTML Proxy via srcDoc ocupando largura total e toda altura restante) */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
        {!isOnline ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <WifiOff className="h-8 w-8 text-[var(--ps-amber)]" />
            <div className="space-y-1">
              <p className="text-sm font-extrabold text-[var(--ps-amber)] uppercase">
                Sem conexão com a internet
              </p>
              <p className="max-w-xs text-xs text-[var(--ps-muted)]">
                Quando o sinal retornar, toque em ATUALIZAR para recarregar os resultados.
              </p>
            </div>
            {activeUrl && (
              <button
                type="button"
                onClick={() => applyAndReloadUrl(urlInput || activeUrl)}
                className="pitstop-btn-red inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold uppercase"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>ATUALIZAR</span>
              </button>
            )}
          </div>
        ) : activeUrl ? (
          <>
            {fetchError ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <AlertTriangle className="h-8 w-8 text-[var(--ps-amber)]" />
                <div className="space-y-1">
                  <p className="text-sm font-extrabold text-[var(--ps-text)] uppercase">
                    Não foi possível exibir os resultados
                  </p>
                  <p className="max-w-sm text-xs text-[var(--ps-muted)]">{fetchError}</p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => applyAndReloadUrl(urlInput || activeUrl)}
                    className="pitstop-btn-red inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold uppercase"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>ATUALIZAR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleOpenExternal();
                    }}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-text)] uppercase"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>Abrir Externo</span>
                  </button>
                </div>
              </div>
            ) : (
              <iframe
                ref={iframeRef}
                key={`${activeUrl}-${reloadNonce}`}
                title="Resultados da Apuração"
                srcDoc={proxiedHtml}
                className="h-full w-full flex-1 border-0 bg-white"
              />
            )}

            {isLoading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-[var(--ps-bg)]/90 backdrop-blur-[2px]">
                <RefreshCw className="h-6 w-6 animate-spin text-[var(--ps-accent)]" />
                <p className="font-['Barlow_Condensed'] text-base font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                  Carregando apuração...
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)]">
              <Globe className="h-6 w-6 text-[var(--ps-accent)]" />
            </div>
            <p className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
              Resultados ao Vivo
            </p>
            <p className="max-w-xs text-xs text-[var(--ps-muted)]">
              Cole o link da apuração no campo acima e toque em{' '}
              <strong className="text-[var(--ps-text)]">ATUALIZAR</strong>. O endereço fica salvo automaticamente entre as especiais.
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
