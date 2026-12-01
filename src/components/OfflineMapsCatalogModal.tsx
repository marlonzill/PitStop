import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Download,
  FolderDown,
  HardDrive,
  Loader2,
  MapPin,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { GeoWaypoint } from '../utils/geoKmlParser';
import {
  BRAZIL_OFFLINE_REGIONS_CATALOG,
  clearOfflineMapsCache,
  deleteOfflineRallyPack,
  downloadRallyOfflineBundle,
  downloadRegionOfflinePack,
  estimateRegionTileCount,
  formatBytesCompact,
  getOfflineMapsStorageSummary,
  OFFLINE_MAPS_UPDATED_EVENT,
  resolveOfflinePackBounds,
  searchOfflineRegionOnline,
  type OfflineDownloadProgress,
  type OfflineMapsStorageSummary,
  type OfflineRallyPackMeta,
  type OfflineRegionPreset,
} from '../utils/offlineMapsService';
import type { VelocityTrack } from '../utils/velocityEngine';

interface OfflineMapsCatalogModalProps {
  open: boolean;
  onClose: () => void;
  activeFolderKey: string;
  activeFolderName: string;
  activeTracks: VelocityTrack[];
  activeWaypoints: GeoWaypoint[];
  onViewPackOnMap?: (pack: OfflineRallyPackMeta) => void;
  onToast?: (msg: string) => void;
}

export const OfflineMapsCatalogModal: React.FC<OfflineMapsCatalogModalProps> = ({
  open,
  onClose,
  activeFolderKey,
  activeFolderName,
  activeTracks,
  activeWaypoints,
  onViewPackOnMap,
  onToast,
}) => {
  const [tab, setTab] = useState<'explore' | 'downloaded'>('explore');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeSatellite, setIncludeSatellite] = useState(false);
  const [onlineResults, setOnlineResults] = useState<OfflineRegionPreset[]>([]);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [storageSummary, setStorageSummary] = useState<OfflineMapsStorageSummary | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [progress, setProgress] = useState<OfflineDownloadProgress | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSummary = () => {
    void getOfflineMapsStorageSummary()
      .then((res) => setStorageSummary(res))
      .catch(() => {});
  };

  useEffect(() => {
    if (!open) return;
    refreshSummary();
    const onUpdated = () => refreshSummary();
    window.addEventListener(OFFLINE_MAPS_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(OFFLINE_MAPS_UPDATED_EVENT, onUpdated);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return BRAZIL_OFFLINE_REGIONS_CATALOG;
    return BRAZIL_OFFLINE_REGIONS_CATALOG.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        (item.stateCode && item.stateCode.toLowerCase().includes(q))
    );
  }, [searchQuery]);

  const handleSearchOnline = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) return;
    setSearchingOnline(true);
    try {
      const results = await searchOfflineRegionOnline(q);
      setOnlineResults(results);
      if (results.length === 0) {
        onToast?.('Nenhuma localidade adicional encontrada para essa busca.');
      }
    } finally {
      setSearchingOnline(false);
    }
  };

  const handleDownloadLoadedTracks = async () => {
    if (downloadingKey || activeTracks.length === 0) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const key = activeFolderKey || 'survey_loaded_tracks';
    const labelName = activeFolderName || 'Pistas Carregadas';
    setDownloadingKey(key);
    setProgress({
      phase: 'tiles',
      completed: 0,
      total: 1,
      bytesDownloaded: 0,
      label: `Preparando área de "${labelName}"...`,
    });
    try {
      const meta = await downloadRallyOfflineBundle({
        folderKey: key,
        folderName: labelName,
        tracks: activeTracks,
        waypoints: activeWaypoints,
        signal: ctrl.signal,
        onProgress: (p) => setProgress(p),
      });
      refreshSummary();
      onToast?.(
        `Área "${labelName}" salva offline (${formatBytesCompact(meta.estimatedBytes)} · ${meta.tileCount} tiles).`
      );
      setTab('downloaded');
    } catch {
      if (ctrl.signal.aborted) {
        onToast?.('Download cancelado.');
      } else {
        onToast?.('Falha ao baixar área das pistas. Verifique sua conexão.');
      }
    } finally {
      abortRef.current = null;
      setDownloadingKey(null);
      setProgress(null);
    }
  };

  const handleDownloadRegion = async (region: OfflineRegionPreset) => {
    if (downloadingKey) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setDownloadingKey(region.id);
    setProgress({
      phase: 'tiles',
      completed: 0,
      total: 1,
      bytesDownloaded: 0,
      label: `Preparando ${region.name}...`,
    });
    try {
      const meta = await downloadRegionOfflinePack({
        regionId: region.id,
        regionName: region.name,
        bounds: region.bounds,
        minZoom: region.minZoom,
        maxZoom: region.maxZoom,
        includeSatellite,
        signal: ctrl.signal,
        onProgress: (p) => setProgress(p),
      });
      refreshSummary();
      onToast?.(
        `Mapa "${region.name}" salvo (${formatBytesCompact(meta.estimatedBytes)}).`
      );
    } catch {
      if (ctrl.signal.aborted) {
        onToast?.('Download cancelado.');
      } else {
        onToast?.('Erro ao baixar região. Verifique sua internet.');
      }
    } finally {
      abortRef.current = null;
      setDownloadingKey(null);
      setProgress(null);
    }
  };

  const handleDeletePack = async (folderKey: string, folderName: string) => {
    await deleteOfflineRallyPack(folderKey);
    refreshSummary();
    onToast?.(`Mapa "${folderName}" excluído.`);
  };

  const handleClearAll = async () => {
    await clearOfflineMapsCache();
    setConfirmClearAll(false);
    refreshSummary();
    onToast?.('Cache de mapas offline limpo.');
  };

  if (!open) return null;

  const packs = storageSummary?.packs ?? [];
  const totalBytes = storageSummary?.totalBytes ?? 0;
  const loadedPackExists = packs.some(
    (p) => p.folderKey === (activeFolderKey || 'survey_loaded_tracks')
  );
  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-[10060] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Mapas Offline"
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-white/10 bg-[#0B0F17] text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#131A26] px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold tracking-tight text-white">
              Mapas Offline
            </h2>
            <p className="font-mono text-xs text-slate-400 tabular-nums">
              {packs.length} {packs.length === 1 ? 'pacote salvo' : 'pacotes salvos'} ·{' '}
              {formatBytesCompact(totalBytes)} em uso
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/25 hover:text-white"
            aria-label="Fechar Mapas Offline"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Segmented Control */}
        <div className="grid grid-cols-2 gap-2 border-b border-white/[0.08] bg-[#0B0F17] p-3">
          <button
            type="button"
            onClick={() => setTab('explore')}
            className={`min-h-[44px] rounded-xl px-3 text-xs font-extrabold uppercase tracking-wide transition-colors ${
              tab === 'explore'
                ? 'bg-amber-500 text-slate-950'
                : 'border border-white/10 bg-[#131A26] text-slate-300 hover:text-white'
            }`}
          >
            Explorar e Baixar
          </button>
          <button
            type="button"
            onClick={() => setTab('downloaded')}
            className={`min-h-[44px] rounded-xl px-3 text-xs font-extrabold uppercase tracking-wide transition-colors ${
              tab === 'downloaded'
                ? 'bg-emerald-500 text-slate-950'
                : 'border border-white/10 bg-[#131A26] text-slate-300 hover:text-white'
            }`}
          >
            Mapas Baixados ({packs.length})
          </button>
        </div>

        {/* Active Download Progress Banner */}
        {downloadingKey && progress && (
          <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
                <span className="truncate text-xs font-bold text-amber-100">
                  {progress.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="min-h-[36px] shrink-0 rounded-lg border border-white/15 bg-[#0B0F17] px-3 text-[11px] font-bold uppercase text-white hover:border-red-400/50"
              >
                Cancelar
              </button>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/50">
                <div
                  className="h-full bg-amber-400 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-amber-300">
                {progressPct}% · {formatBytesCompact(progress.bytesDownloaded)}
              </span>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'explore' ? (
            <>
              {/* Highlighted Track Area CTA */}
              <div className="rounded-xl border border-emerald-500/30 bg-[#131A26] p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                      Área das Pistas Carregadas
                    </p>
                    <p className="mt-0.5 text-sm font-extrabold text-white">
                      {activeFolderName || 'Nenhuma pista carregada'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                      {activeTracks.length > 0
                        ? `${activeTracks.length} ${
                            activeTracks.length === 1 ? 'especial' : 'especiais'
                          }${
                            activeWaypoints.length > 0
                              ? ` · ${activeWaypoints.length} POIs`
                              : ''
                          } · Ruas + Satélite + Rotas OSRM (Zoom 12–17)`
                        : 'Importe um KML/KMZ ou selecione uma pasta para baixar a área completa da prova.'}
                    </p>
                  </div>
                  {loadedPackExists && (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
                  )}
                </div>
                <button
                  type="button"
                  disabled={Boolean(downloadingKey) || activeTracks.length === 0}
                  onClick={() => void handleDownloadLoadedTracks()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold uppercase tracking-wide text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                >
                  <FolderDown className="h-4.5 w-4.5 shrink-0" />
                  <span>
                    {loadedPackExists
                      ? 'Atualizar Área das Pistas Carregadas'
                      : 'Baixar Área das Pistas Carregadas'}
                  </span>
                </button>
              </div>

              {/* Search Regions & Cities */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="offline-region-search"
                    className="text-xs font-extrabold uppercase tracking-wider text-slate-300"
                  >
                    Estados e Regiões do Brasil
                  </label>
                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-semibold text-slate-300">
                    <input
                      type="checkbox"
                      checked={includeSatellite}
                      onChange={(e) => setIncludeSatellite(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-[#131A26] accent-amber-500"
                    />
                    <span>Incluir Satélite</span>
                  </label>
                </div>

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="offline-region-search"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSearchOnline();
                      }}
                      placeholder="Buscar estado, região ou cidade (ex: Erechim, RS, SC)..."
                      className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#131A26] pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={searchingOnline || searchQuery.trim().length < 2}
                    onClick={() => void handleSearchOnline()}
                    className="min-h-[44px] shrink-0 rounded-xl border border-white/10 bg-[#131A26] px-3.5 text-xs font-bold uppercase text-amber-400 hover:border-amber-400/50 disabled:opacity-45 whitespace-nowrap"
                  >
                    {searchingOnline ? 'Buscando...' : 'Buscar Cidade'}
                  </button>
                </div>
              </div>

              {/* Online search results if any */}
              {onlineResults.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                    Resultados da Busca ({onlineResults.length})
                  </p>
                  {onlineResults.map((region) => {
                    const savedPack = packs.find((p) => p.folderKey === region.id);
                    const estTiles = estimateRegionTileCount(
                      region.bounds,
                      region.minZoom,
                      region.maxZoom,
                      includeSatellite
                    );
                    const estMb = formatBytesCompact(estTiles * 18000);
                    return (
                      <div
                        key={region.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-sky-500/25 bg-[#131A26] p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            <p className="truncate text-sm font-bold text-white">
                              {region.name}
                            </p>
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                            Zoom {region.minZoom}–{region.maxZoom} · ~{estMb} ·{' '}
                            {savedPack ? 'Salvo' : region.subtitle}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(downloadingKey)}
                          onClick={() => void handleDownloadRegion(region)}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-extrabold uppercase text-slate-950 hover:bg-sky-400 disabled:opacity-45 whitespace-nowrap"
                        >
                          <Download className="h-4 w-4" />
                          <span>{savedPack ? 'Atualizar' : 'Baixar'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Built-in Brazil Rally Catalog */}
              <div className="space-y-2">
                {filteredCatalog.map((region) => {
                  const savedPack = packs.find((p) => p.folderKey === region.id);
                  const estTiles = estimateRegionTileCount(
                    region.bounds,
                    region.minZoom,
                    region.maxZoom,
                    includeSatellite
                  );
                  const estMb = formatBytesCompact(estTiles * 18000);
                  return (
                    <div
                      key={region.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#131A26] p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Compass className="h-4 w-4 shrink-0 text-amber-400" />
                          <p className="truncate text-sm font-bold text-white">
                            {region.name}
                          </p>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {region.subtitle}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          Zoom {region.minZoom}–{region.maxZoom} ·{' '}
                          {savedPack
                            ? `Salvo (${formatBytesCompact(savedPack.estimatedBytes)})`
                            : `~${estMb} (${estTiles} tiles)`}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(downloadingKey)}
                        onClick={() => void handleDownloadRegion(region)}
                        className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold uppercase whitespace-nowrap transition-colors disabled:opacity-45 ${
                          savedPack
                            ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                        }`}
                      >
                        <Download className="h-4 w-4" />
                        <span>{savedPack ? 'Atualizar' : 'Baixar'}</span>
                      </button>
                    </div>
                  );
                })}
                {filteredCatalog.length === 0 && onlineResults.length === 0 && (
                  <div className="rounded-xl border border-dashed border-white/10 bg-[#131A26]/60 p-5 text-center space-y-2">
                    <p className="text-sm font-bold text-slate-200">
                      Nenhuma região pré-listada para &ldquo;{searchQuery}&rdquo;
                    </p>
                    <p className="text-xs text-slate-400">
                      Toque em <strong className="text-amber-400">Buscar Cidade</strong> acima para baixar o mapa de qualquer município brasileiro.
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {packs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-[#131A26] p-8 text-center space-y-2">
                  <HardDrive className="mx-auto h-8 w-8 text-slate-500" />
                  <p className="text-sm font-extrabold text-white">
                    Nenhum mapa offline baixado
                  </p>
                  <p className="text-xs text-slate-400">
                    Baixe a área das pistas carregadas ou uma região/estado na aba Explorar para navegar 100% sem internet.
                  </p>
                </div>
              ) : (
                packs
                  .slice()
                  .sort((a, b) => b.downloadedAtMs - a.downloadedAtMs)
                  .map((pack) => {
                    const hasBounds = Boolean(
                      resolveOfflinePackBounds(pack, activeTracks, activeWaypoints)
                    );
                    return (
                      <div
                        key={pack.folderKey}
                        className="flex flex-col gap-2.5 rounded-xl border border-white/[0.08] bg-[#131A26] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-extrabold text-white">
                            {pack.folderName}
                          </p>
                          <p className="mt-1 font-mono text-xs text-slate-300 tabular-nums">
                            {formatBytesCompact(pack.estimatedBytes)} ·{' '}
                            {pack.zoomRange || 'Zoom 12–17'}
                            {pack.stageCount > 0
                              ? ` · ${pack.stageCount} ${
                                  pack.stageCount === 1 ? 'especial' : 'especiais'
                                }`
                              : ' · Mapa de Ruas'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {onViewPackOnMap && (
                            <button
                              type="button"
                              disabled={!hasBounds}
                              onClick={() => onViewPackOnMap(pack)}
                              className="inline-flex min-h-[40px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-extrabold uppercase text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 whitespace-nowrap"
                              aria-label={`Ver ${pack.folderName} no mapa`}
                            >
                              <MapPin className="h-3.5 w-3.5 shrink-0" />
                              <span>Ver no Mapa</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeletePack(pack.folderKey, pack.folderName)}
                            className="inline-flex min-h-[40px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 text-xs font-bold uppercase text-red-300 hover:bg-red-500/20 whitespace-nowrap"
                            aria-label={`Excluir ${pack.folderName}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Excluir</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
              )}

              {(packs.length > 0 || totalBytes > 0) && (
                <div className="pt-2 border-t border-white/[0.08]">
                  {confirmClearAll ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
                      <span className="text-xs font-bold text-red-200">
                        Apagar todos os mapas offline armazenados?
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmClearAll(false)}
                          className="min-h-[40px] rounded-lg border border-white/15 bg-[#0B0F17] px-3 text-xs font-bold text-slate-300"
                        >
                          Não
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClearAll()}
                          className="min-h-[40px] rounded-lg bg-red-600 px-3 text-xs font-extrabold text-white"
                        >
                          Sim, limpar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#131A26] text-xs font-bold uppercase text-slate-300 hover:border-red-500/40 hover:text-red-300"
                    >
                      Limpar Todo o Cache Offline ({formatBytesCompact(totalBytes)})
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
