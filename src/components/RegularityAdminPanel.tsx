import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Flag,
  MapPin,
  Package,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import type {
  DataloggerSubmission,
  RallyCategory,
  RallyEvent,
  TeamRegistration,
} from '../types/rally';
import {
  exportPitstopEventPackage,
  exportResultsOfficialPdf,
  exportRoadbookOfficialPdf,
  exportStartListOfficialPdf,
  generateSequentialStartTimes,
} from '../utils/officialExports';
import { normalizeEmail, RALLY_CATEGORIES } from '../utils/rallyEventsStorage';
import { PostRaceResultsView } from './PostRaceResultsView';

interface RegularityAdminPanelProps {
  events: RallyEvent[];
  dataloggers: DataloggerSubmission[];
  organizers: string[];
  initialEventId?: string;
  onSaveEvent: (updated: RallyEvent) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onOpenSurvey: (event: RallyEvent) => void;
  onAddOrganizer: (email: string) => Promise<void>;
  onRemoveOrganizer: (email: string) => Promise<void>;
  onBack: () => void;
}

type AdminTab = 'events' | 'teams' | 'results' | 'creators';

export const RegularityAdminPanel: React.FC<RegularityAdminPanelProps> = ({
  events,
  dataloggers,
  organizers,
  initialEventId,
  onSaveEvent,
  onDeleteEvent,
  onOpenSurvey,
  onAddOrganizer,
  onRemoveOrganizer,
  onBack,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('events');
  const [selectedEventId, setSelectedEventId] = useState<string>(
    () => initialEventId || events[0]?.id || ''
  );

  useEffect(() => {
    if (!events.some((e) => e.id === selectedEventId)) {
      setSelectedEventId(events[0]?.id || '');
    }
  }, [events, selectedEventId]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || events[0] || null,
    [events, selectedEventId]
  );

  // Tab 1: Eventos & Pistas
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [evtName, setEvtName] = useState('');
  const [evtDate, setEvtDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evtLocation, setEvtLocation] = useState('');
  const [savingEvt, setSavingEvt] = useState(false);

  // Tab 2: Duplas
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [carNumber, setCarNumber] = useState('');
  const [category, setCategory] = useState<RallyCategory>('Graduado');
  const [vehicle, setVehicle] = useState('');
  const [pilotName, setPilotName] = useState('');
  const [pilotEmail, setPilotEmail] = useState('');
  const [navigatorName, setNavigatorName] = useState('');
  const [navigatorEmail, setNavigatorEmail] = useState('');
  const [startTime, setStartTime] = useState('09:00:00');
  const [savingTeam, setSavingTeam] = useState(false);

  // Gerador Automático de Ordem de Largada
  const [genFirstStart, setGenFirstStart] = useState('09:00:00');
  const [genIntervalSec, setGenIntervalSec] = useState(60);
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  // Tab 4: Criadores de Pista
  const [creatorEmailInput, setCreatorEmailInput] = useState('');
  const [savingCreator, setSavingCreator] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3000);
  };

  const resetEventForm = () => {
    setEditingEventId(null);
    setEvtName('');
    setEvtDate(new Date().toISOString().slice(0, 10));
    setEvtLocation('');
  };

  const handleSaveEventForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = evtName.trim();
    if (!cleanName) return;
    setSavingEvt(true);
    try {
      const nowIso = new Date().toISOString();
      if (editingEventId) {
        const target = events.find((ev) => ev.id === editingEventId);
        if (target) {
          await onSaveEvent({
            ...target,
            name: cleanName,
            date: evtDate || target.date,
            location: evtLocation.trim(),
            updatedAtIso: nowIso,
          });
          showToast('Evento atualizado.');
        }
      } else {
        const newId = `evt_${Date.now()}`;
        const newEvent: RallyEvent = {
          id: newId,
          name: cleanName,
          date: evtDate || new Date().toISOString().slice(0, 10),
          location: evtLocation.trim(),
          createdByEmail: 'admin@pitstopsports.com',
          pcs: [],
          teams: [],
          officialTrack: [],
          roadbook: {
            id: `rb_${newId}`,
            eventName: cleanName,
            fileName: `${cleanName.toLowerCase().replace(/\s+/g, '_')}.nbp`,
            tulipas: [],
            countV: 0,
            countD: 0,
            countN: 0,
            totalKm: 0,
          },
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        };
        await onSaveEvent(newEvent);
        setSelectedEventId(newId);
        showToast('Novo evento criado.');
      }
      resetEventForm();
    } finally {
      setSavingEvt(false);
    }
  };

  const startEditEvent = (evt: RallyEvent) => {
    setEditingEventId(evt.id);
    setEvtName(evt.name);
    setEvtDate(evt.date);
    setEvtLocation(evt.location || '');
  };

  const resetTeamForm = () => {
    setEditingTeamId(null);
    setCarNumber('');
    setCategory('Graduado');
    setVehicle('');
    setPilotName('');
    setPilotEmail('');
    setNavigatorName('');
    setNavigatorEmail('');
    setStartTime('09:00:00');
  };

  const handleSaveTeamForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    const cleanCar = carNumber.trim();
    if (!cleanCar) return;
    setSavingTeam(true);
    try {
      const teamData: TeamRegistration = {
        teamId: editingTeamId || `PS-${cleanCar}-${Date.now().toString().slice(-4)}`,
        eventId: selectedEvent.id,
        carNumber: cleanCar,
        category,
        vehicle: vehicle.trim() || undefined,
        pilotName: pilotName.trim() || `Piloto #${cleanCar}`,
        pilotEmail: normalizeEmail(pilotEmail),
        navigatorName: navigatorName.trim() || `Navegador #${cleanCar}`,
        navigatorEmail: normalizeEmail(navigatorEmail),
        startTime: startTime.trim() || '09:00:00',
      };
      const nextTeams = editingTeamId
        ? selectedEvent.teams.map((t) => (t.teamId === editingTeamId ? teamData : t))
        : [...selectedEvent.teams, teamData];
      await onSaveEvent({
        ...selectedEvent,
        teams: nextTeams,
      });
      resetTeamForm();
      showToast(editingTeamId ? 'Dupla atualizada.' : 'Dupla cadastrada.');
    } finally {
      setSavingTeam(false);
    }
  };

  const handleEditTeam = (team: TeamRegistration) => {
    setEditingTeamId(team.teamId);
    setCarNumber(team.carNumber);
    setCategory(team.category);
    setVehicle(team.vehicle || '');
    setPilotName(team.pilotName);
    setPilotEmail(team.pilotEmail);
    setNavigatorName(team.navigatorName);
    setNavigatorEmail(team.navigatorEmail);
    setStartTime(team.startTime);
  };

  const handleGenerateStartOrder = async () => {
    if (!selectedEvent || selectedEvent.teams.length === 0) return;
    const updatedTeams = generateSequentialStartTimes(
      selectedEvent.teams,
      genFirstStart,
      genIntervalSec
    );
    await onSaveEvent({
      ...selectedEvent,
      teams: updatedTeams,
    });
    showToast(`Ordem de largada gerada (${updatedTeams.length} carros, intervalo ${genIntervalSec}s).`);
  };

  const runOfficialExport = async (
    kind: 'roadbook' | 'startlist' | 'results' | 'pitstop',
    targetEvent: RallyEvent
  ) => {
    setExportingKind(`${targetEvent.id}_${kind}`);
    try {
      if (kind === 'roadbook') {
        await exportRoadbookOfficialPdf(targetEvent);
        showToast('PDF Livro de Bordo gerado!');
      } else if (kind === 'startlist') {
        await exportStartListOfficialPdf(targetEvent);
        showToast('PDF Lista de Largada gerado!');
      } else if (kind === 'results') {
        await exportResultsOfficialPdf(targetEvent, dataloggers);
        showToast('PDF Classificação gerado!');
      } else {
        await exportPitstopEventPackage(targetEvent);
        showToast('Pacote .pitstop exportado!');
      }
    } finally {
      setExportingKind(null);
    }
  };

  const handleDeleteTeam = async (teamId: string) => {
    if (!selectedEvent) return;
    await onSaveEvent({
      ...selectedEvent,
      teams: selectedEvent.teams.filter((t) => t.teamId !== teamId),
    });
    if (editingTeamId === teamId) resetTeamForm();
    showToast('Dupla removida.');
  };

  const handleAddCreatorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeEmail(creatorEmailInput);
    if (!clean || !clean.includes('@')) return;
    setSavingCreator(true);
    try {
      await onAddOrganizer(clean);
      setCreatorEmailInput('');
      showToast(`Criador autorizado: ${clean}`);
    } finally {
      setSavingCreator(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho Super Admin Regularidade */}
      <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs sm:text-sm font-black text-amber-300 truncate">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Painel Administrativo · Regularidade</span>
            </div>
            <div className="text-[10px] text-[var(--text-secondary)]">
              Super Administrador (Controle Centralizado)
            </div>
          </div>
        </div>
        {feedback && (
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-bold text-emerald-300 shrink-0">
            {feedback}
          </span>
        )}
      </div>

      {/* 4 Abas */}
      <div className="shrink-0 grid grid-cols-4 bg-[var(--bg-card)] border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setActiveTab('events')}
          className={`min-h-[44px] px-1 text-[10px] sm:text-xs font-black uppercase tracking-wide flex flex-col sm:flex-row items-center justify-center gap-1 border-b-2 ${
            activeTab === 'events'
              ? 'border-amber-400 text-amber-300 bg-amber-400/5'
              : 'border-transparent text-[var(--text-secondary)]'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          <span className="truncate">Eventos</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('teams')}
          className={`min-h-[44px] px-1 text-[10px] sm:text-xs font-black uppercase tracking-wide flex flex-col sm:flex-row items-center justify-center gap-1 border-b-2 ${
            activeTab === 'teams'
              ? 'border-amber-400 text-amber-300 bg-amber-400/5'
              : 'border-transparent text-[var(--text-secondary)]'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span className="truncate">Duplas</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('results')}
          className={`min-h-[44px] px-1 text-[10px] sm:text-xs font-black uppercase tracking-wide flex flex-col sm:flex-row items-center justify-center gap-1 border-b-2 ${
            activeTab === 'results'
              ? 'border-amber-400 text-amber-300 bg-amber-400/5'
              : 'border-transparent text-[var(--text-secondary)]'
          }`}
        >
          <Trophy className="w-3.5 h-3.5" />
          <span className="truncate">Auditoria</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('creators')}
          className={`min-h-[44px] px-1 text-[10px] sm:text-xs font-black uppercase tracking-wide flex flex-col sm:flex-row items-center justify-center gap-1 border-b-2 ${
            activeTab === 'creators'
              ? 'border-amber-400 text-amber-300 bg-amber-400/5'
              : 'border-transparent text-[var(--text-secondary)]'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span className="truncate">Criadores</span>
        </button>
      </div>

      {/* Conteúdo das Abas */}
      {activeTab === 'events' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <form
            onSubmit={handleSaveEventForm}
            className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
                {editingEventId ? 'Editar Evento' : 'Criar Novo Evento / Pista'}
              </h3>
              {editingEventId && (
                <button
                  type="button"
                  onClick={resetEventForm}
                  className="text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Cancelar edição
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={evtName}
                onChange={(e) => setEvtName(e.target.value)}
                placeholder="Nome da etapa (ex: Copa Sul 2026)"
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="date"
                value={evtDate}
                onChange={(e) => setEvtDate(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="text"
                value={evtLocation}
                onChange={(e) => setEvtLocation(e.target.value)}
                placeholder="Cidade / Região"
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
            </div>
            <button
              type="submit"
              disabled={savingEvt}
              className="min-h-[42px] px-4 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>{editingEventId ? 'Salvar Alterações' : 'Criar Evento'}</span>
            </button>
          </form>

          <div className="space-y-2.5">
            {events.map((evt) => (
              <div
                key={evt.id}
                className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-black text-[var(--text-primary)] truncate">{evt.name}</div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-amber-400" />
                      {evt.date}
                    </span>
                    {evt.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-rose-400" />
                        {evt.location}
                      </span>
                    )}
                    <span>{evt.roadbook?.tulipas.length || 0} tulipas</span>
                    <span>{evt.pcs.length} PCs</span>
                    <span>{evt.teams.length} duplas</span>
                    {evt.createdByEmail && (
                      <span className="text-sky-300">Criador: {evt.createdByEmail}</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenSurvey(evt)}
                    className="min-h-[38px] px-3 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black flex items-center gap-1"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Levantar no Mapa</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingKind === `${evt.id}_roadbook`}
                    onClick={() => void runOfficialExport('roadbook', evt)}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-amber-300 flex items-center gap-1"
                    title="Exportar PDF Livro de Bordo Oficial"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>PDF Bordo</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingKind === `${evt.id}_pitstop`}
                    onClick={() => void runOfficialExport('pitstop', evt)}
                    className="min-h-[38px] px-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-bold text-emerald-300 flex items-center gap-1"
                    title="Exportar Pacote Digital da Prova (.pitstop)"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>.pitstop</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditEvent(evt)}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Info</span>
                  </button>
                  {events.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        void onDeleteEvent(evt.id);
                      }}
                      className="min-h-[38px] px-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-bold text-rose-400 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'teams' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-[var(--text-secondary)] shrink-0">Evento:</label>
            <select
              value={selectedEvent?.id || ''}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-bold text-[var(--text-primary)]"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>

          {selectedEvent && (
            <>
              <form
                onSubmit={handleSaveTeamForm}
                className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
                    {editingTeamId ? 'Editar Dupla' : 'Cadastrar Dupla (Piloto + Navegador)'}
                  </h3>
                  {editingTeamId && (
                    <button
                      type="button"
                      onClick={resetTeamForm}
                      className="text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      Cancelar
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={carNumber}
                    onChange={(e) => setCarNumber(e.target.value)}
                    placeholder="Nº Carro"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                  />
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as RallyCategory)}
                    className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-bold text-[var(--text-primary)]"
                  >
                    {RALLY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    placeholder="HH:MM:SS"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={vehicle}
                    onChange={(e) => setVehicle(e.target.value)}
                    placeholder="Veículo (ex: Troller T4 3.2)"
                    className="sm:col-span-2 min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="text"
                    value={pilotName}
                    onChange={(e) => setPilotName(e.target.value)}
                    placeholder="Nome do Piloto"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="email"
                    value={pilotEmail}
                    onChange={(e) => setPilotEmail(e.target.value)}
                    placeholder="E-mail do Piloto"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="text"
                    value={navigatorName}
                    onChange={(e) => setNavigatorName(e.target.value)}
                    placeholder="Nome do Navegador"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="email"
                    value={navigatorEmail}
                    onChange={(e) => setNavigatorEmail(e.target.value)}
                    placeholder="E-mail do Navegador"
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingTeam}
                  className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-black uppercase text-white flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{editingTeamId ? 'Atualizar Dupla' : 'Adicionar Dupla'}</span>
                </button>
              </form>

              {/* Gerador Automático de Ordem de Largada + Exportação Lista de Largada */}
              <div className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-emerald-300">
                    <Clock className="w-4 h-4" />
                    <span>Ordem de Largada Automática</span>
                  </div>
                  <button
                    type="button"
                    disabled={exportingKind === `${selectedEvent.id}_startlist`}
                    onClick={() => void runOfficialExport('startlist', selectedEvent)}
                    className="min-h-[34px] px-3 rounded-xl bg-amber-400 text-zinc-950 text-[11px] font-black uppercase flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF Lista de Largada</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                      Largada Carro 1 (HH:MM:SS)
                    </label>
                    <input
                      type="text"
                      value={genFirstStart}
                      onChange={(e) => setGenFirstStart(e.target.value)}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                      Intervalo (segundos)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={600}
                      value={genIntervalSec}
                      onChange={(e) => setGenIntervalSec(Number(e.target.value) || 60)}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleGenerateStartOrder()}
                    disabled={selectedEvent.teams.length === 0}
                    className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-black uppercase text-white"
                  >
                    Gerar Horários Automaticamente
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {selectedEvent.teams.map((t) => (
                  <div
                    key={t.teamId}
                    className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-black text-[var(--text-primary)] truncate">
                        Nº {t.carNumber} · {t.category} · Largada{' '}
                        <span className="font-mono text-amber-300">{t.startTime}</span>
                        {t.vehicle ? ` · ${t.vehicle}` : ''}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        Piloto: {t.pilotName} ({t.pilotEmail || 'sem e-mail'}) · Nav:{' '}
                        {t.navigatorName} ({t.navigatorEmail || 'sem e-mail'})
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditTeam(t)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] hover:opacity-90 text-xs font-bold text-[var(--text-primary)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void handleDeleteTeam(t.teamId);
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-bold text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'results' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="shrink-0 p-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex flex-wrap items-center gap-2">
            <label className="text-xs font-bold text-[var(--text-secondary)] shrink-0">Auditar Evento:</label>
            <select
              value={selectedEvent?.id || ''}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="flex-1 min-w-[160px] min-h-[38px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-bold text-[var(--text-primary)]"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
            {selectedEvent && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={exportingKind === `${selectedEvent.id}_results`}
                  onClick={() => void runOfficialExport('results', selectedEvent)}
                  className="min-h-[38px] px-3 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF Resultados</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === `${selectedEvent.id}_roadbook`}
                  onClick={() => void runOfficialExport('roadbook', selectedEvent)}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-amber-300" />
                  <span>PDF Bordo</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === `${selectedEvent.id}_pitstop`}
                  onClick={() => void runOfficialExport('pitstop', selectedEvent)}
                  className="min-h-[38px] px-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-bold text-emerald-300 flex items-center gap-1"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>.pitstop</span>
                </button>
              </div>
            )}
          </div>
          {selectedEvent ? (
            <div className="flex-1 min-h-0">
              <PostRaceResultsView
                event={selectedEvent}
                dataloggers={dataloggers}
                userEmail=""
                isOrganizerMode
                canAuditAllTeams
              />
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
              Nenhum evento cadastrado.
            </div>
          )}
        </div>
      )}

      {activeTab === 'creators' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <form
            onSubmit={handleAddCreatorSubmit}
            className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5"
          >
            <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
              Autorizar Criador de Pista por E-mail
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              Usuários autorizados aqui verão o botão <strong>Organizador</strong> na tela
              Pré-Largada quando entrarem com este e-mail, podendo levantar e auditar apenas
              seus próprios eventos. Competidores comuns nunca veem este botão.
            </p>
            <div className="flex gap-2">
              <input
                type="email"
                required
                value={creatorEmailInput}
                onChange={(e) => setCreatorEmailInput(e.target.value)}
                placeholder="organizador@clube.com.br"
                className="flex-1 min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={savingCreator}
                className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-black uppercase text-white shrink-0"
              >
                Autorizar
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {organizers.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--text-secondary)] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                Nenhum criador de pista autorizado além do Super Administrador.
              </div>
            ) : (
              organizers.map((email) => (
                <div
                  key={email}
                  className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text-primary)] truncate">{email}</div>
                    <div className="text-[10px] text-emerald-400 font-bold uppercase">
                      Organizador Autorizado
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void onRemoveOrganizer(email);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-bold text-rose-400"
                    title="Revogar permissão"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
