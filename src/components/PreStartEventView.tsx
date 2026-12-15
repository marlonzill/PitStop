import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  CloudUpload,
  Compass,
  FolderUp,
  Gauge,
  HardDriveDownload,
  Lock,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Unlock,
  UserCheck,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import type {
  DataloggerSubmission,
  RallyCategory,
  RallyEvent,
  SpeedTier,
  TeamMemberRole,
  TeamRegistration,
} from '../types/rally';
import {
  getCategorySpeedTierForEvent,
  resolveEventCategories,
  roadbookSupportsAbcSpeeds,
} from '../utils/rallyEngine';
import {
  getDataloggerSyncStats,
  getTeamRegistrationStatus,
  hasEventAccess,
  identifyCrewByEmail,
  isEventAcceptingRegistrations,
  isEventCachedOffline,
  isTeamConfirmed,
  normalizeEmail,
  type SelfRegistrationInput,
} from '../utils/rallyEventsStorage';
import { PostRaceResultsView } from './PostRaceResultsView';

interface PreStartEventViewProps {
  events: RallyEvent[];
  selectedEvent: RallyEvent;
  onSelectEvent: (eventId: string) => void;
  competitorEmail: string;
  onSaveEmail?: (email: string) => void;
  identifiedTeam: TeamRegistration | null;
  identifiedRole: TeamMemberRole;
  dataloggers: DataloggerSubmission[];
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
  onOpenAccountSettings?: () => void;
  onCreateOrganizerEvent?: (name: string, date: string, location: string) => Promise<RallyEvent | void>;
  onSubmitSelfRegistration?: (
    eventId: string,
    input: SelfRegistrationInput
  ) => Promise<{ event: RallyEvent; team: TeamRegistration }>;
}

export const PreStartEventView: React.FC<PreStartEventViewProps> = ({
  events,
  selectedEvent,
  onSelectEvent,
  competitorEmail,
  identifiedTeam,
  identifiedRole,
  dataloggers,
  isSuperAdmin = false,
  isAuthorizedCreator = false,
  canAuditSelectedEvent = false,
  onCacheEventOffline,
  onSyncPendingDataloggers,
  onImportRaceFile,
  onStartRallyOfficial,
  onStartFreePractice,
  onOpenOrganizerSurvey,
  onOpenAccountSettings,
  onCreateOrganizerEvent,
  onSubmitSelfRegistration,
}) => {
  const [viewStep, setViewStep] = useState<'list' | 'detail'>('list');
  const [activeTab, setActiveTab] = useState<'informacoes' | 'resultados'>('informacoes');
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

  // Fluxo de Auto-Inscrição (3 Passos)
  const [showRegModal, setShowRegModal] = useState(false);
  const [regStep, setRegStep] = useState<1 | 2 | 3>(1);
  const [regEventId, setRegEventId] = useState<string>('');
  const [regCategory, setRegCategory] = useState<RallyCategory>('Graduado');
  const [regPilotName, setRegPilotName] = useState('');
  const [regPilotEmail, setRegPilotEmail] = useState('');
  const [regNavigatorName, setRegNavigatorName] = useState('');
  const [regNavigatorEmail, setRegNavigatorEmail] = useState('');
  const [regVehicle, setRegVehicle] = useState('');
  const [regDesiredCar, setRegDesiredCar] = useState('');
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regSubmittedTeam, setRegSubmittedTeam] = useState<TeamRegistration | null>(null);

  const openEventsForRegistration = useMemo(
    () => events.filter((ev) => isEventAcceptingRegistrations(ev)),
    [events]
  );

  const regTargetEvent = useMemo(
    () => openEventsForRegistration.find((ev) => ev.id === regEventId) || openEventsForRegistration[0] || null,
    [openEventsForRegistration, regEventId]
  );

  const regTargetCategories = useMemo(
    () => resolveEventCategories(regTargetEvent),
    [regTargetEvent]
  );

  const openSelfRegistrationModal = (preselectEventId?: string, directStep2 = false) => {
    const preferred =
      preselectEventId && openEventsForRegistration.some((ev) => ev.id === preselectEventId)
        ? preselectEventId
        : isEventAcceptingRegistrations(selectedEvent)
          ? selectedEvent.id
          : openEventsForRegistration[0]?.id || '';
    const targetEvt = openEventsForRegistration.find((ev) => ev.id === preferred) || openEventsForRegistration[0];
    const cats = resolveEventCategories(targetEvt);
    setRegEventId(targetEvt?.id || '');
    setRegCategory(cats[0] || 'Graduado');
    setRegPilotName('');
    setRegPilotEmail('');
    setRegNavigatorName('');
    setRegNavigatorEmail(competitorEmail || '');
    setRegVehicle('');
    setRegDesiredCar('');
    setRegError(null);
    setRegSubmittedTeam(null);
    setRegStep(directStep2 && targetEvt ? 2 : 1);
    setShowRegModal(true);
  };

  const handleSelectRegEvent = (evt: RallyEvent) => {
    const cats = resolveEventCategories(evt);
    setRegEventId(evt.id);
    setRegCategory(cats[0] || 'Graduado');
    setRegError(null);
    setRegStep(2);
  };

  const handleSelfRegistrationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSubmitSelfRegistration || !regTargetEvent) return;
    setRegError(null);
    setRegSubmitting(true);
    try {
      const result = await onSubmitSelfRegistration(regTargetEvent.id, {
        category: regCategory,
        pilotName: regPilotName,
        pilotEmail: regPilotEmail,
        navigatorName: regNavigatorName,
        navigatorEmail: regNavigatorEmail,
        vehicle: regVehicle,
        desiredCarNumber: regDesiredCar,
      });
      setRegSubmittedTeam(result.team);
      setRegStep(3);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Não foi possível enviar a inscrição.');
    } finally {
      setRegSubmitting(false);
    }
  };

  const hasAbcSpeeds = roadbookSupportsAbcSpeeds(selectedEvent.roadbook);
  const effectiveTier: SpeedTier = getCategorySpeedTierForEvent(
    selectedEvent,
    identifiedTeam?.category
  );
  const identifiedStatus = identifiedTeam ? getTeamRegistrationStatus(identifiedTeam) : null;
  const confirmedTeamsCount = useMemo(
    () => (selectedEvent.teams || []).filter((t) => isTeamConfirmed(t)).length,
    [selectedEvent.teams]
  );
  const pendingTeamsCount = useMemo(
    () =>
      (selectedEvent.teams || []).filter(
        (t) => getTeamRegistrationStatus(t) === 'pending'
      ).length,
    [selectedEvent.teams]
  );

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
  const hasSelectedEventAccess = hasEventAccess(selectedEvent, competitorEmail, isSuperAdmin);
  const syncStats = getDataloggerSyncStats(
    dataloggers,
    selectedEvent.id,
    identifiedTeam?.teamId
  );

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

  if (viewStep === 'list') {
    return (
      <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
        {/* Cabeçalho limpo da Lista de Eventos */}
        <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-3 sm:px-4 py-3">
          <div className="mx-auto w-full max-w-4xl flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-black tracking-tight text-[var(--text-primary)] truncate">
                Escolha o evento
              </h1>
              {normalizedEmail && (
                <p className="text-[11px] text-[var(--text-secondary)] truncate">
                  {normalizedEmail}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onStartFreePractice}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5 whitespace-nowrap"
                title="Navegar sem evento ou em modo simulação"
              >
                <Compass className="w-4 h-4 text-sky-400" />
                <span>Treino Livre</span>
              </button>
              {onSubmitSelfRegistration && openEventsForRegistration.length > 0 && (
                <button
                  type="button"
                  onClick={() => openSelfRegistrationModal(selectedEvent?.id, false)}
                  className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-black text-white flex items-center gap-1.5 whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Inscrever-se</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Lista Vertical Limpa de Eventos */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
          <div className="mx-auto w-full max-w-4xl space-y-2.5">
            {!normalizedEmail && (
              <div className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--text-secondary)]">
                  Entre com o e-mail da sua inscrição em{' '}
                  <strong className="text-[var(--text-primary)]">Config. &gt; Perfil &amp; Licença</strong>{' '}
                  para desbloquear suas provas.
                </span>
                {onOpenAccountSettings && (
                  <button
                    type="button"
                    onClick={onOpenAccountSettings}
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-extrabold text-[var(--text-primary)] whitespace-nowrap"
                  >
                    Configurar Conta
                  </button>
                )}
              </div>
            )}

            {events.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] text-center text-xs text-[var(--text-secondary)]">
                Nenhum evento cadastrado no momento. Use <strong>Treino Livre</strong> para navegar com planilha avulsa.
              </div>
            ) : (
              events.map((ev) => {
                const unlocked = hasEventAccess(ev, competitorEmail, isSuperAdmin);
                const evCrew = identifyCrewByEmail([ev], competitorEmail, ev.id);
                const evStatus = evCrew?.team ? getTeamRegistrationStatus(evCrew.team) : null;
                const canOpenDetail = unlocked || evStatus === 'pending' || evStatus === 'rejected';
                const canRegister = !unlocked && isEventAcceptingRegistrations(ev) && Boolean(onSubmitSelfRegistration);

                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      if (canOpenDetail) {
                        onSelectEvent(ev.id);
                        setActiveTab('informacoes');
                        setViewStep('detail');
                      } else if (canRegister) {
                        openSelfRegistrationModal(ev.id, true);
                      } else {
                        onSelectEvent(ev.id);
                        setActiveTab('informacoes');
                        setViewStep('detail');
                      }
                    }}
                    className={`w-full min-h-[72px] px-4 py-3.5 rounded-2xl border text-left transition flex items-center justify-between gap-3 ${
                      unlocked
                        ? 'bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border-[var(--border-color)] hover:border-emerald-500/45'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-card)] border-[var(--border-color)] opacity-90'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm sm:text-base font-black text-[var(--text-primary)] truncate">
                        {ev.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                        {ev.location && <span className="truncate">{ev.location}</span>}
                        {ev.location && <span>·</span>}
                        <span className="font-mono tabular-nums">{ev.date}</span>
                        {unlocked && evCrew?.team && isTeamConfirmed(evCrew.team) && (
                          <>
                            <span>·</span>
                            <span className="font-bold text-emerald-400">
                              #{evCrew.team.carNumber} {evCrew.team.category}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-2">
                      {unlocked ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-400">
                          <Unlock className="w-4 h-4" />
                          <ChevronRight className="w-4 h-4 text-[var(--text-secondary)]" />
                        </span>
                      ) : evStatus === 'pending' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
                          <Clock className="w-4 h-4" />
                          <span>Pendente</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]">
                          <Lock className="w-4 h-4" />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho compacto da Etapa Selecionada */}
      <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-3 py-2">
        <div className="mx-auto w-full max-w-5xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setViewStep('list')}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1 shrink-0 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Eventos</span>
            </button>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-[var(--text-primary)] truncate">
                {selectedEvent.name}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate">
                {selectedEvent.location ? `${selectedEvent.location} · ` : ''}
                {selectedEvent.date}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onStartFreePractice}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1.5 whitespace-nowrap"
              title="Navegar com planilha solta ou simulação"
            >
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden sm:inline">Treino Livre</span>
            </button>
            {(isSuperAdmin || canEditSelectedEvent) && (
              <button
                type="button"
                onClick={handleOrganizerClick}
                className="min-h-[44px] px-3 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Levantamento</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Abas principais: Informações | Resultados */}
      <div className="shrink-0 bg-[var(--bg-card)] border-b border-[var(--border-color)]">
        <div className="mx-auto w-full max-w-5xl grid grid-cols-2">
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
      </div>

      {activeTab === 'informacoes' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-3 sm:p-4">
            <div className="mx-auto w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
              {/* Coluna 1: Evento + Médias */}
              <div className="space-y-3">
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
                  className={`shrink-0 min-h-[40px] px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1 ${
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
              <div className="text-[11px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-color)] flex flex-wrap gap-3 tabular-nums">
                <span>
                  Planilha: <strong className="text-[var(--text-primary)]">{selectedEvent.roadbook?.tulipas.length || 0}</strong> refs ({selectedEvent.roadbook?.totalKm?.toFixed(2) || '0.00'} km)
                </span>
                <span>
                  PCs oficiais: <strong className="text-[var(--text-primary)]">{selectedEvent.pcs.length}</strong>
                </span>
                <span>
                  Duplas confirmadas: <strong className="text-[var(--text-primary)]">{confirmedTeamsCount}</strong>
                  {pendingTeamsCount > 0 ? ` (+${pendingTeamsCount} pendente)` : ''}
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
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-strong)] text-xs font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-2"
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

            {(hasAbcSpeeds || identifiedTeam) && (
              <div className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center shrink-0">
                    <Gauge className="w-4 h-4 text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-black uppercase tracking-wider text-[var(--text-secondary)]">
                      Média Oficial da Prova
                    </div>
                    <div className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                      Categoria: {(identifiedTeam?.category || 'Graduado').toUpperCase()} · Média{' '}
                      {effectiveTier}
                    </div>
                  </div>
                </div>
                <span
                  aria-label={`Média ${effectiveTier} travada pelo organizador`}
                  className="px-2.5 py-1 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-amber-300 flex items-center gap-1.5 select-none shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  <span>Travada pelo Organizador</span>
                </span>
              </div>
            )}
              </div>

              {/* Coluna 2: Inscrição da Dupla + Datalogger */}
              <div className="space-y-3">

            {/* Card de Status da Dupla (Confirmada | Pendente | Recusada | Não Localizada) */}
            {identifiedTeam && identifiedStatus === 'pending' ? (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Clock className="w-5 h-5 text-amber-400 shrink-0" />
                    <span className="text-sm font-black text-amber-300 leading-tight">
                      Inscrição Enviada — Aguardando Confirmação da Organização
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[11px] font-black uppercase shrink-0">
                    {identifiedRole === 'pilot' ? 'Piloto · Pendente' : 'Navegador · Pendente'}
                  </span>
                </div>

                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Seus dados já estão na fila do Diretor de Prova. Assim que a organização confirmar sua
                  inscrição, o botão <strong>Iniciar Rally</strong> e o horário oficial serão liberados automaticamente.
                </p>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Piloto(a)
                    </div>
                    <div className="font-extrabold text-[var(--text-primary)] mt-0.5 truncate">
                      {identifiedTeam.pilotName}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] truncate">
                      {identifiedTeam.pilotEmail}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Navegador(a)
                    </div>
                    <div className="font-extrabold text-[var(--text-primary)] mt-0.5 truncate">
                      {identifiedTeam.navigatorName}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] truncate">
                      {identifiedTeam.navigatorEmail}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Categoria · Nº
                    </div>
                    <div className="font-extrabold text-amber-300 mt-0.5 tabular-nums">
                      {identifiedTeam.category} ·{' '}
                      {identifiedTeam.carNumber ? `#${identifiedTeam.carNumber} (solicitado)` : 'Nº a definir'}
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
                    <div className="font-mono font-bold text-amber-300 mt-0.5">
                      Aguardando aprovação
                    </div>
                  </div>
                </div>
              </div>
            ) : identifiedTeam && identifiedStatus === 'rejected' ? (
              <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/45 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
                    <span className="text-sm font-black text-rose-300">
                      Inscrição Não Confirmada pela Organização
                    </span>
                  </div>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  A inscrição de <strong>{identifiedTeam.pilotName} / {identifiedTeam.navigatorName}</strong> ({identifiedTeam.category}) não foi aprovada para esta prova. Entre em contato com a direção de prova ou inscreva-se em outro evento.
                </p>
                {onSubmitSelfRegistration && (
                  <button
                    type="button"
                    onClick={() => openSelfRegistrationModal()}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Nova Inscrição</span>
                  </button>
                )}
              </div>
            ) : identifiedTeam ? (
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
                    <div className="font-extrabold text-amber-300 mt-0.5 tabular-nums">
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
                    <div className="font-mono font-black text-[var(--text-primary)] mt-0.5 tabular-nums">
                      {identifiedTeam.startTime}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-amber-400/40 space-y-3">
                <div className="flex items-center gap-2 text-amber-300 text-sm font-black">
                  <UserCheck className="w-4 h-4" />
                  Dupla não localizada para este e-mail
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Informe o e-mail de Piloto ou Navegador cadastrado acima, faça sua{' '}
                  <strong>auto-inscrição</strong> no evento ou use <strong>Treino Livre</strong>.
                </p>
                {onSubmitSelfRegistration && (
                  <button
                    type="button"
                    onClick={() => openSelfRegistrationModal(selectedEvent.id)}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-black uppercase text-white flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Inscrever-se em um Evento</span>
                  </button>
                )}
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
            </div>
          </div>

          {/* CTA Inferior Grande "Iniciar Rally" (bloqueado se inscrição pendente/recusada ou evento fechado para conta) */}
          <div className="shrink-0 p-3 bg-[var(--bg-surface)] border-t border-[var(--border-color)]">
            <div className="mx-auto w-full max-w-5xl flex gap-2">
              {identifiedStatus === 'pending' ? (
                <button
                  type="button"
                  disabled
                  className="flex-1 min-h-[52px] px-4 rounded-2xl bg-[var(--bg-elevated)] border border-amber-400/45 text-amber-300 font-black text-xs sm:text-sm uppercase tracking-wide flex items-center justify-center gap-2 cursor-not-allowed opacity-90"
                >
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>Aguardando Confirmação da Organização</span>
                </button>
              ) : identifiedStatus === 'rejected' ? (
                <button
                  type="button"
                  disabled
                  className="flex-1 min-h-[52px] px-4 rounded-2xl bg-[var(--bg-elevated)] border border-rose-500/40 text-rose-400 font-black text-xs sm:text-sm uppercase tracking-wide flex items-center justify-center gap-2 cursor-not-allowed opacity-90"
                >
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>Inscrição Não Confirmada</span>
                </button>
              ) : !hasSelectedEventAccess ? (
                onSubmitSelfRegistration && isEventAcceptingRegistrations(selectedEvent) ? (
                  <button
                    type="button"
                    onClick={() => openSelfRegistrationModal(selectedEvent.id, true)}
                    className="flex-1 min-h-[52px] px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm uppercase tracking-wide flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-5 h-5" />
                    <span>Solicitar Inscrição para Liberar</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="flex-1 min-h-[52px] px-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-secondary)] font-black text-xs sm:text-sm uppercase tracking-wide flex items-center justify-center gap-2 cursor-not-allowed opacity-90"
                  >
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>Evento Bloqueado · Sem Inscrição Confirmada</span>
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={onStartRallyOfficial}
                  className="flex-1 min-h-[52px] rounded-2xl bg-[#E10600] hover:bg-[#FF1A14] text-white font-black text-base uppercase tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-[#E10600]/25"
                >
                  <Play className="w-5 h-5 fill-current" />
                  Iniciar Rally
                </button>
              )}
            </div>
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
        <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-2xl">
            <div className="shrink-0 px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-black text-amber-300">
                <Wrench className="w-4 h-4" />
                <span>Minhas Pistas · Criador Autorizado</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCreatorModal(false)}
                className="p-2 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {myOwnedEvents.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                    Abrir sua pista existente
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {myOwnedEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          setShowCreatorModal(false);
                          onSelectEvent(ev.id);
                          onOpenOrganizerSurvey(ev);
                        }}
                        className="w-full min-h-[44px] p-2.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] text-left flex items-center justify-between gap-2"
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
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="date"
                      value={newTrackDate}
                      onChange={(e) => setNewTrackDate(e.target.value)}
                      className="min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      value={newTrackLocation}
                      onChange={(e) => setNewTrackLocation(e.target.value)}
                      placeholder="Local / Cidade"
                      className="min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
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
        </div>
      )}
      {/* Modal de Auto-Inscrição (3 Passos) */}
      {showRegModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        >
          <div className="w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl">
            <div className="shrink-0 px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-black text-emerald-400">
                  <UserPlus className="w-4 h-4 shrink-0" />
                  <span className="truncate">Auto-Inscrição de Dupla</span>
                </div>
                <div className="text-[11px] font-bold text-[var(--text-secondary)] mt-0.5 tabular-nums">
                  Passo {regStep} de 3 ·{' '}
                  {regStep === 1
                    ? 'Selecionar Evento'
                    : regStep === 2
                      ? 'Dados da Dupla'
                      : 'Confirmação de Envio'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRegModal(false)}
                className="min-h-[40px] min-w-[40px] rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {regStep === 1 && (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  Escolha o evento aberto para enviar a inscrição de Piloto e Navegador:
                </p>
                {openEventsForRegistration.length === 0 ? (
                  <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] text-center space-y-1.5">
                    <Lock className="w-6 h-6 mx-auto text-amber-400" />
                    <div className="text-sm font-black text-[var(--text-primary)]">
                      Nenhum evento com inscrições abertas no momento
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Consulte o Diretor de Prova para liberar as inscrições online da etapa.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {openEventsForRegistration.map((ev) => {
                      const evCats = resolveEventCategories(ev);
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => handleSelectRegEvent(ev)}
                          className="w-full p-3.5 rounded-2xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] hover:border-emerald-400/50 text-left transition flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1.5">
                            <div className="text-sm font-black text-[var(--text-primary)] truncate">
                              {ev.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Calendar className="w-3 h-3 text-amber-400" />
                                {ev.date}
                              </span>
                              {ev.location && (
                                <span className="inline-flex items-center gap-1 truncate">
                                  <MapPin className="w-3 h-3 text-rose-400" />
                                  {ev.location}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-bold text-emerald-400 truncate">
                              Categorias: {evCats.join(' · ')}
                            </div>
                          </div>
                          <ChevronRight className="w-5 h-5 text-[var(--text-secondary)] shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {regStep === 2 && regTargetEvent && (
              <form
                onSubmit={handleSelfRegistrationSubmit}
                className="flex-1 min-h-0 flex flex-col overflow-hidden"
              >
                <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                  <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase text-emerald-400">
                        Evento Selecionado
                      </div>
                      <div className="text-xs font-black text-[var(--text-primary)] truncate">
                        {regTargetEvent.name}
                      </div>
                    </div>
                    {openEventsForRegistration.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRegStep(1)}
                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1 shrink-0"
                      >
                        <ArrowLeft className="w-3 h-3" />
                        <span>Trocar</span>
                      </button>
                    )}
                  </div>

                  {regError && (
                    <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs font-bold text-rose-300">
                      {regError}
                    </div>
                  )}

                  <div>
                    <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                      Categoria Oficial *
                    </label>
                    <select
                      value={regCategory}
                      onChange={(e) => setRegCategory(e.target.value as RallyCategory)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs font-extrabold text-[var(--text-primary)]"
                    >
                      {regTargetCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat} (Média {getCategorySpeedTierForEvent(regTargetEvent, cat)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                        Nome Completo do Piloto *
                      </label>
                      <input
                        type="text"
                        required
                        value={regPilotName}
                        onChange={(e) => setRegPilotName(e.target.value)}
                        placeholder="Ex: João Silva"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                        E-mail do Piloto *
                      </label>
                      <input
                        type="email"
                        required
                        value={regPilotEmail}
                        onChange={(e) => setRegPilotEmail(e.target.value)}
                        placeholder="piloto@email.com"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                        Nome Completo do Navegador *
                      </label>
                      <input
                        type="text"
                        required
                        value={regNavigatorName}
                        onChange={(e) => setRegNavigatorName(e.target.value)}
                        placeholder="Ex: Maria Souza"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                        E-mail do Navegador *
                      </label>
                      <input
                        type="email"
                        required
                        value={regNavigatorEmail}
                        onChange={(e) => setRegNavigatorEmail(e.target.value)}
                        placeholder="navegador@email.com"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                        Veículo (Modelo / Marca)
                      </label>
                      <input
                        type="text"
                        value={regVehicle}
                        onChange={(e) => setRegVehicle(e.target.value)}
                        placeholder="Ex: Troller T4, Suzuki Jimny..."
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                        Nº Carro (opcional)
                      </label>
                      <input
                        type="text"
                        value={regDesiredCar}
                        onChange={(e) => setRegDesiredCar(e.target.value)}
                        placeholder="Ex: 27"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                </div>

                <div className="shrink-0 px-4 py-3 border-t border-[var(--border-color)] flex items-center justify-between gap-2 bg-[var(--bg-surface)]">
                  <button
                    type="button"
                    onClick={() => setRegStep(1)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Voltar</span>
                  </button>
                  <button
                    type="submit"
                    disabled={regSubmitting}
                    className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black uppercase text-white flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{regSubmitting ? 'Enviando...' : 'Enviar Inscrição'}</span>
                  </button>
                </div>
              </form>
            )}

            {regStep === 3 && regSubmittedTeam && regTargetEvent && (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
                <div className="p-4 rounded-2xl bg-amber-500/12 border border-amber-400/50 space-y-2.5 text-center">
                  <Clock className="w-8 h-8 mx-auto text-amber-400" />
                  <h3 className="text-sm sm:text-base font-black text-amber-300">
                    Inscrição Enviada — Aguardando Confirmação da Organização
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Recebemos a inscrição da sua dupla para <strong>{regTargetEvent.name}</strong>.
                    Assim que o Diretor de Prova confirmar, o evento será liberado automaticamente
                    para o Piloto e o Navegador.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">Categoria:</span>
                    <strong className="text-amber-300">{regSubmittedTeam.category}</strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">Piloto:</span>
                    <strong className="text-[var(--text-primary)] truncate">
                      {regSubmittedTeam.pilotName} ({regSubmittedTeam.pilotEmail})
                    </strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">Navegador:</span>
                    <strong className="text-[var(--text-primary)] truncate">
                      {regSubmittedTeam.navigatorName} ({regSubmittedTeam.navigatorEmail})
                    </strong>
                  </div>
                  {regSubmittedTeam.vehicle && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Veículo:</span>
                      <strong className="text-[var(--text-primary)]">{regSubmittedTeam.vehicle}</strong>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">Nº do Carro:</span>
                    <strong className="font-mono text-[var(--text-primary)]">
                      {regSubmittedTeam.carNumber
                        ? `#${regSubmittedTeam.carNumber} (solicitado)`
                        : 'A definir na confirmação'}
                    </strong>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowRegModal(false)}
                  className="w-full min-h-[46px] rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-black uppercase text-white"
                >
                  Concluir e Acompanhar na Tela Inicial
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
