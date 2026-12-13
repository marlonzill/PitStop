import React, { useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Compass,
  FolderUp,
  Gauge,
  HardDriveDownload,
  Mail,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import type {
  DataloggerSubmission,
  RallyEvent,
  SpeedTier,
  TeamMemberRole,
  TeamRegistration,
} from '../types/rally';
import { getSpeedTierForCategory, roadbookSupportsAbcSpeeds } from '../utils/rallyEngine';
import {
  getDataloggerSyncStats,
  isEventCachedOffline,
  normalizeEmail,
} from '../utils/rallyEventsStorage';
import { PostRaceResultsView } from './PostRaceResultsView';

interface PreStartEventViewProps {
  events: RallyEvent[];
  selectedEvent: RallyEvent;
  onSelectEvent: (eventId: string) => void;
  competitorEmail: string;
  onSaveEmail: (email: string) => void;
  identifiedTeam: TeamRegistration | null;
  identifiedRole: TeamMemberRole;
  dataloggers: DataloggerSubmission[];
  speedTierPref?: 'auto' | SpeedTier;
  onChangeSpeedTierPref?: (tier: 'auto' | SpeedTier) => void;
  isSuperAdmin?: boolean;
  isAuthorizedCreator?: boolean;
  canAuditSelectedEvent?: boolean;
  onCacheEventOffline: (eventId: string) => void;
  onSyncPendingDataloggers: () => Promise<void>;
  onImportRaceFile?: (file: File) => Promise<string | void>;
  onStartRallyOfficial: () => void;
  onStartFreePractice: () => void;
  onOpenOrganizerSurvey: (eventOverride?: RallyEvent) => void;
  onOpenRegularityAdmin?: () => void;
  onCreateOrganizerEvent?: (name: string, date: string, location: string) => Promise<RallyEvent | void>;
}

export const PreStartEventView: React.FC<PreStartEventViewProps> = ({
  events,
  selectedEvent,
  onSelectEvent,
  competitorEmail,
  onSaveEmail,
  identifiedTeam,
  identifiedRole,
  dataloggers,
  speedTierPref = 'auto',
  onChangeSpeedTierPref,
  isSuperAdmin = false,
  isAuthorizedCreator = false,
  canAuditSelectedEvent = false,
  onCacheEventOffline,
  onSyncPendingDataloggers,
  onImportRaceFile,
  onStartRallyOfficial,
  onStartFreePractice,
  onOpenOrganizerSurvey,
  onOpenRegularityAdmin,
  onCreateOrganizerEvent,
}) => {
  const [activeTab, setActiveTab] = useState<'informacoes' | 'resultados'>('informacoes');
  const [emailInput, setEmailInput] = useState(competitorEmail);
  const [dataloggerExpanded, setDataloggerExpanded] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [showCreatorModal, setShowCreatorModal] = useState(false);
  const [newTrackName, setNewTrackName] = useState('');
  const [newTrackDate, setNewTrackDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newTrackLocation, setNewTrackLocation] = useState('');
  const [creatingTrack, setCreatingTrack] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasAbcSpeeds = roadbookSupportsAbcSpeeds(selectedEvent.roadbook);
  const autoCategoryTier = getSpeedTierForCategory(identifiedTeam?.category);
  const effectiveTier: SpeedTier = speedTierPref === 'auto' ? autoCategoryTier : speedTierPref;

  const normalizedEmail = normalizeEmail(competitorEmail);
  const myOwnedEvents = events.filter(
    (ev) => normalizeEmail(ev.createdByEmail || '') === normalizedEmail && normalizedEmail !== ''
  );
  const canEditSelectedEvent =
    isSuperAdmin ||
    (isAuthorizedCreator &&
      normalizedEmail !== '' &&
      normalizeEmail(selectedEvent.createdByEmail || '') === normalizedEmail);

  const isCached = isEventCachedOffline(selectedEvent);
  const syncStats = getDataloggerSyncStats(
    dataloggers,
    selectedEvent.id,
    identifiedTeam?.teamId
  );

  const handleEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveEmail(emailInput);
  };

  const handleSync = async () => {
    setSyncingNow(true);
    try {
      await onSyncPendingDataloggers();
    } finally {
      setSyncingNow(false);
    }
  };

  const handleOrganizerClick = () => {
    if (isSuperAdmin || canEditSelectedEvent) {
      onOpenOrganizerSurvey(selectedEvent);
      return;
    }
    if (isAuthorizedCreator) {
      setShowCreatorModal(true);
    }
  };

  const handleCreateOwnTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateOrganizerEvent || !newTrackName.trim()) return;
    setCreatingTrack(true);
    try {
      const created = await onCreateOrganizerEvent(
        newTrackName.trim(),
        newTrackDate,
        newTrackLocation.trim()
      );
      setShowCreatorModal(false);
      setNewTrackName('');
      setNewTrackLocation('');
      if (created) {
        onOpenOrganizerSurvey(created);
      }
    } finally {
      setCreatingTrack(false);
    }
  };

  const handleRaceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportRaceFile) return;
    setImportingFile(true);
    setImportFeedback(null);
    try {
      const msg = await onImportRaceFile(file);
      setImportFeedback({
        ok: true,
        text: msg || `Prova "${file.name}" carregada offline com sucesso!`,
      });
    } catch (err) {
      setImportFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Arquivo inválido ou corrompido.',
      });
    } finally {
      setImportingFile(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Barra superior compacta de Identificação por E-mail + Controles Autorizados */}
      <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-3 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <select
              value={selectedEvent.id}
              onChange={(e) => onSelectEvent(e.target.value)}
              className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] max-w-[200px] sm:max-w-xs truncate"
            >
              {events.map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {evt.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onStartFreePractice}
              className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1"
              title="Navegar com planilha solta ou simulação"
            >
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden sm:inline">Treino Livre</span>
              <span className="sm:hidden">Treino</span>
            </button>
            {isSuperAdmin && onOpenRegularityAdmin && (
              <button
                type="button"
                onClick={onOpenRegularityAdmin}
                className="min-h-[38px] px-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-[11px] font-extrabold text-sky-300 flex items-center gap-1"
              >
                <Shield className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Admin Reg.</span>
                <span className="sm:hidden">Admin</span>
              </button>
            )}
            {(isSuperAdmin || isAuthorizedCreator) && (
              <button
                type="button"
                onClick={handleOrganizerClick}
                className="min-h-[38px] px-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-[11px] font-extrabold text-amber-300 flex items-center gap-1"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Organizador</span>
              </button>
            )}
          </div>
        </div>

        {/* Auto-identificação por E-mail */}
        <form onSubmit={handleEmailSubmit} className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Mail className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="Seu e-mail da inscrição (ex: marlon@infoviasistemas.com.br)"
              className="w-full min-h-[38px] pl-8 pr-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
            />
          </div>
          <button
            type="submit"
            className="min-h-[38px] px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-extrabold text-white shrink-0"
          >
            Entrar
          </button>
          {!competitorEmail && (
            <button
              type="button"
              onClick={() => {
                const demo = selectedEvent.teams[0]?.navigatorEmail || 'marlon@infoviasistemas.com.br';
                setEmailInput(demo);
                onSaveEmail(demo);
              }}
              className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-amber-300 shrink-0"
            >
              Demo
            </button>
          )}
        </form>
      </div>

      {/* Abas principais: Informações | Resultados */}
      <div className="shrink-0 grid grid-cols-2 bg-[var(--bg-card)] border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setActiveTab('informacoes')}
          className={`min-h-[44px] text-xs font-black uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'informacoes'
              ? 'border-[#E10600] text-[var(--text-primary)] bg-[var(--bg-elevated)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Informações
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('resultados')}
          className={`min-h-[44px] text-xs font-black uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'resultados'
              ? 'border-[#E10600] text-[var(--text-primary)] bg-[var(--bg-elevated)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Resultados
        </button>
      </div>

      {activeTab === 'informacoes' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {/* Cartão do Evento + Disponível Offline */}
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-base font-black text-[var(--text-primary)] leading-tight">
                    {selectedEvent.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-amber-400" />
                      {selectedEvent.date}
                    </span>
                    {selectedEvent.location && (
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-rose-400" />
                        {selectedEvent.location}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onCacheEventOffline(selectedEvent.id)}
                  className={`shrink-0 px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1 ${
                    isCached
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-primary)]'
                  }`}
                >
                  {isCached ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Disponível offline ✓
                    </>
                  ) : (
                    <>
                      <HardDriveDownload className="w-3.5 h-3.5" />
                      Baixar offline
                    </>
                  )}
                </button>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-color)] flex flex-wrap gap-3">
                <span>
                  Planilha: <strong className="text-[var(--text-primary)]">{selectedEvent.roadbook?.tulipas.length || 0}</strong> refs ({selectedEvent.roadbook?.totalKm?.toFixed(2) || '0.00'} km)
                </span>
                <span>
                  PCs oficiais: <strong className="text-[var(--text-primary)]">{selectedEvent.pcs.length}</strong>
                </span>
                <span>
                  Duplas: <strong className="text-[var(--text-primary)]">{selectedEvent.teams.length}</strong>
                </span>
              </div>

              {onImportRaceFile && (
                <div className="pt-2 border-t border-[var(--border-color)] space-y-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pitstop,.json,.nbp,.tpl,.zip,.rbk,.bin,.txt,.xml,.csv"
                    onChange={handleRaceFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={importingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-strong)] text-xs font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-2"
                  >
                    <FolderUp className="w-4 h-4 text-amber-400" />
                    <span>
                      {importingFile
                        ? 'Importando arquivo offline...'
                        : 'Importar Prova (.pitstop / .nbp / .tpl)'}
                    </span>
                  </button>
                  {importFeedback && (
                    <div
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
                        importFeedback.ok
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      {importFeedback.text}
                    </div>
                  )}
                </div>
              )}
            </div>

            {hasAbcSpeeds && onChangeSpeedTierPref && (
              <div className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-amber-400" />
                    Média da Planilha Ativa
                  </span>
                  <span className="text-[11px] font-mono font-black text-amber-300">
                    Usando Média {effectiveTier}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'auto' as const, label: `Auto (${autoCategoryTier})` },
                      { id: 'A' as const, label: 'Média A' },
                      { id: 'B' as const, label: 'Média B' },
                      { id: 'C' as const, label: 'Média C' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSpeedTierPref(opt.id)}
                      className={`min-h-[34px] px-1.5 rounded-xl text-[11px] font-black border transition ${
                        speedTierPref === opt.id
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Card "Inscrição confirmada!" */}
            {identifiedTeam ? (
              <div className="p-4 rounded-2xl bg-emerald-500/12 border border-emerald-500/40 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                    <span className="text-sm font-black text-emerald-400">
                      Inscrição confirmada!
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-zinc-950 text-[11px] font-black uppercase">
                    {identifiedRole === 'pilot' ? 'Piloto · Espelho' : 'Navegador · Principal'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Piloto(a)
                    </div>
                    <div className="font-extrabold text-[var(--text-primary)] mt-0.5 truncate">
                      {identifiedTeam.pilotName}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Navegador(a)
                    </div>
                    <div className="font-extrabold text-[var(--text-primary)] mt-0.5 truncate">
                      {identifiedTeam.navigatorName}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Categoria · Nº
                    </div>
                    <div className="font-extrabold text-amber-300 mt-0.5">
                      {identifiedTeam.category} · #{identifiedTeam.carNumber}
                    </div>
                    {identifiedTeam.vehicle && (
                      <div className="text-[10px] text-[var(--text-secondary)] truncate mt-0.5">
                        {identifiedTeam.vehicle}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Largada Oficial
                    </div>
                    <div className="font-mono font-black text-[var(--text-primary)] mt-0.5">
                      {identifiedTeam.startTime}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-amber-400/40 space-y-2">
                <div className="flex items-center gap-2 text-amber-300 text-sm font-black">
                  <UserCheck className="w-4 h-4" />
                  Dupla não localizada para este e-mail
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Informe o e-mail de Piloto ou Navegador cadastrado no evento acima (ou
                  toque em <strong>Demo</strong> para testar como Navegador), ou use{' '}
                  <strong>Treino Livre</strong> para navegar sem inscrição.
                </p>
              </div>
            )}

            {/* Card expansível Datalogger */}
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] overflow-hidden">
              <button
                type="button"
                onClick={() => setDataloggerExpanded((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[var(--bg-elevated)]"
              >
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-[var(--text-primary)]">
                    Datalogger
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)] mt-0.5">
                    Sincronizado: {syncStats.synced} / {syncStats.total}
                    {syncStats.pending > 0 ? ` (${syncStats.pending} pendente)` : ''}
                  </div>
                </div>
                {dataloggerExpanded ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-secondary)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-secondary)]" />
                )}
              </button>
              {dataloggerExpanded && (
                <div className="px-4 pb-3 pt-1 border-t border-[var(--border-color)] space-y-2.5 text-xs">
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Durante a prova o sistema grava continuamente sua trilha GNSS em
                    resolução de 0.01s offline. Ao finalizar, o datalogger cruza cada PC
                    com precisão sub-tick e sincroniza com a apuração.
                  </p>
                  <button
                    type="button"
                    disabled={syncingNow}
                    onClick={handleSync}
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5"
                  >
                    {syncingNow ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    Sincronizar pendentes agora
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* CTA Inferior Grande "Iniciar Rally" */}
          <div className="shrink-0 p-3 bg-[var(--bg-surface)] border-t border-[var(--border-color)] flex gap-2">
            <button
              type="button"
              onClick={onStartRallyOfficial}
              className="flex-1 min-h-[52px] rounded-2xl bg-[#E10600] hover:bg-[#FF1A14] text-white font-black text-base uppercase tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-[#E10600]/25"
            >
              <Play className="w-5 h-5 fill-current" />
              Iniciar Rally
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0">
          <PostRaceResultsView
            event={selectedEvent}
            dataloggers={dataloggers}
            userEmail={competitorEmail}
            userTeamId={identifiedTeam?.teamId}
            canAuditAllTeams={canAuditSelectedEvent}
          />
        </div>
      )}

      {showCreatorModal && (
        <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] p-4 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-black text-amber-300">
                <Wrench className="w-4 h-4" />
                <span>Minhas Pistas · Criador Autorizado</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCreatorModal(false)}
                className="p-1.5 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {myOwnedEvents.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                  Abrir sua pista existente
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {myOwnedEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => {
                        setShowCreatorModal(false);
                        onSelectEvent(ev.id);
                        onOpenOrganizerSurvey(ev);
                      }}
                      className="w-full p-2.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] text-left flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                        {ev.name}
                      </span>
                      <span className="text-[11px] font-mono text-amber-300 shrink-0">
                        {ev.roadbook?.tulipas.length || 0} refs
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {onCreateOrganizerEvent && (
              <form onSubmit={handleCreateOwnTrack} className="space-y-2.5 pt-2 border-t border-[var(--border-color)]">
                <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                  Criar nova pista própria
                </div>
                <input
                  type="text"
                  required
                  value={newTrackName}
                  onChange={(e) => setNewTrackName(e.target.value)}
                  placeholder="Nome do evento / pista"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={newTrackDate}
                    onChange={(e) => setNewTrackDate(e.target.value)}
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="text"
                    value={newTrackLocation}
                    onChange={(e) => setNewTrackLocation(e.target.value)}
                    placeholder="Local / Cidade"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={creatingTrack}
                  className="w-full min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{creatingTrack ? 'Criando...' : 'Criar e Abrir Mapa de Levantamento'}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
