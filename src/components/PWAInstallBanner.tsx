import React from 'react';
import { Download, PlusSquare, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallBannerProps {
  variant?: 'home' | 'settings';
}

const AppleShareIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M12 3v12" />
    <path d="m8 7 4-4 4 4" />
    <path d="M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
  </svg>
);

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = ({ variant = 'home' }) => {
  const {
    isNative,
    isInstalled,
    isIOS,
    installing,
    canPromptNativeInstall,
    shouldShowIOSGuide,
    shouldShowHomeBanner,
    dismissBanner,
    promptInstall,
  } = usePWAInstall();

  if (isNative || isInstalled) return null;

  if (variant === 'home' && !shouldShowHomeBanner) {
    return null;
  }

  // Na aba Config. (variant === 'settings'), mostra guia iOS, botão Android ou dica geral se navegador ainda não disparou beforeinstallprompt
  const showCard = shouldShowIOSGuide || canPromptNativeInstall || variant === 'settings';
  if (!showCard) return null;

  return (
    <div
      className={`w-full rounded-xl border border-white/15 bg-[#12161E]/95 text-left shadow-xl backdrop-blur-md ${
        variant === 'home' ? 'max-w-md px-3.5 py-2.5' : 'p-3.5'
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E10600]/40 bg-[#E10600]/15 text-[#FF3B30]">
            {isIOS ? <AppleShareIcon className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-['Barlow_Condensed'] text-xs font-extrabold tracking-wider text-white uppercase sm:text-sm">
              {isIOS
                ? 'Instalar PitStop-Sports no iPhone'
                : 'Instalar App na Tela de Início'}
            </p>

            {isIOS ? (
              <p className="text-[11px] leading-relaxed text-zinc-300">
                Para instalar no iPhone: toque no ícone{' '}
                <strong className="inline-flex items-center gap-0.5 font-bold text-white">
                  Compartilhar (⬆️)
                </strong>{' '}
                abaixo e escolha{' '}
                <strong className="inline-flex items-center gap-1 font-bold text-white">
                  <PlusSquare className="inline h-3 w-3 text-[#38BDF8]" />
                  &apos;Adicionar à Tela de Início&apos;
                </strong>.
              </p>
            ) : canPromptNativeInstall ? (
              <p className="text-[11px] leading-relaxed text-zinc-300">
                Instale o app para abrir em tela cheia e rodar offline nas especiais de terra.
              </p>
            ) : (
              <p className="text-[11px] leading-relaxed text-zinc-300">
                No menu do navegador, toque em <strong>Adicionar à tela inicial</strong> ou <strong>Instalar aplicativo</strong> para uso em tela cheia e offline.
              </p>
            )}

            {canPromptNativeInstall && (
              <div className="pt-1">
                <button
                  type="button"
                  disabled={installing}
                  onClick={() => void promptInstall()}
                  className="pitstop-btn-red inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold tracking-wide uppercase disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{installing ? 'Instalando...' : 'Instalar App'}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {variant === 'home' && (
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dispensar aviso de instalação"
            className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-1 text-zinc-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
