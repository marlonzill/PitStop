import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Flag,
  Gauge,
  Layers,
  Lock,
  Mail,
  MapPin,
  Package,
  Pencil,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  Trophy,
  Unlock,
  Upload,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type {
  DataloggerSubmission,
  ParsedRoadbook,
  RallyCategory,
  RallyEvent,
  RallyEventStage,
  SpeedTier,
  TeamRegistration,
} from '../types/rally';
import { normalizeDataloggerSubmissionCba } from '../utils/dataloggerEngine';
import {
  exportEntrantsListOfficialPdf,
  exportPitstopEventPackage,
  exportResultsOfficialPdf,
  exportRoadbookOfficialPdf,
  exportStartListOfficialPdf,
  generateSequentialStartTimes,
  parseUniversalRaceFile,
} from '../utils/officialExports';
import {
  calculateRoadbookIdealTimes,
  DEFAULT_CATEGORY_SPEED_TIERS,
  getCategorySpeedTierForEvent,
  haversineMeters,
  resolveEventCategories,
} from '../utils/rallyEngine';
import {
  getNextAvailableCarNumber,
  getTeamRegistrationStatus,
  isEventAcceptingRegistrations,
  isTeamConfirmed,
  normalizeEmail,
  RALLY_CATEGORIES,
} from '../utils/rallyEventsStorage';
import { PostRaceResultsView } from './PostRaceResultsView';

interface RegularityAdminPanelProps {
  events: RallyEvent[];
  dataloggers: DataloggerSubmission[];
  organizers: string[];
  initialEventId?: string;
  isSuperAdmin?: boolean;
  creatorEmail?: string;
  onSaveEvent: (updated: RallyEvent) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onOpenSurvey: (event: RallyEvent) => void;
  onAddOrganizer: (email: string) => Promise<void>;
  onRemoveOrganizer: (email: string) => Promise<void>;
  onRenameCategory?: (eventId: string, oldCat: string, newCat: string) => void;
  onBack: () => void;
}

type AdminSection = 'events' | 'teams' | 'start_order' | 'results' | 'documents' | 'creators';

const CATEGORY_COLOR_PALETTE = [
  {
    headerClass: 'bg-rose-500/12 border-rose-500/35 text-rose-400',
    badgeClass: 'bg-rose-500/20 text-rose-400',
  },
  {
    headerClass: 'bg-amber-400/12 border-amber-400/35 text-amber-300',
    badgeClass: 'bg-amber-400/20 text-amber-300',
  },
  {
    headerClass: 'bg-sky-500/12 border-sky-500/35 text-sky-400',
    badgeClass: 'bg-sky-500/20 text-sky-400',
  },
  {
    headerClass: 'bg-emerald-500/12 border-emerald-500/35 text-emerald-400',
    badgeClass: 'bg-emerald-500/20 text-emerald-400',
  },
];

function getCategoryGroupMeta(
  cat: string,
  index = 0
): { label: string; headerClass: string; badgeClass: string } {
  const norm = cat.trim().toLowerCase();
  const palette =
    norm === '4x4' || norm.includes('master')
      ? CATEGORY_COLOR_PALETTE[0]
      : norm.includes('gradu')
        ? CATEGORY_COLOR_PALETTE[1]
        : norm.includes('turis')
          ? CATEGORY_COLOR_PALETTE[2]
          : norm.includes('novat') || norm.includes('estrean')
            ? CATEGORY_COLOR_PALETTE[3]
            : CATEGORY_COLOR_PALETTE[Math.abs(index) % CATEGORY_COLOR_PALETTE.length];
  return {
    label: cat.toUpperCase(),
    ...palette,
  };
}

function resolveEventCategoryOrder(event: RallyEvent | null): RallyCategory[] {
  return resolveEventCategories(event);
}

function resolveEventStages(event: RallyEvent | null): RallyEventStage[] {
  if (!event) return [{ id: 'st_1', name: 'Prova 1', dayLabel: 'Dia 1' }];
  if (event.stages && event.stages.length > 0) return event.stages;
  const fromPcs = Array.from(new Set((event.pcs || []).map((p) => p.stageName).filter(Boolean)));
  if (fromPcs.length > 0) {
    return fromPcs.map((name, idx) => ({ id: `st_${idx + 1}`, name, dayLabel: 'Dia 1' }));
  }
  return [{ id: 'st_1', name: 'Prova 1', dayLabel: 'Dia 1' }];
}

function formatAuditTimestamp(iso?: string): string {
  if (!iso) return '--/-- --:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--/-- --:--:--';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}:${ss}`;
}

export const RegularityAdminPanel: React.FC<RegularityAdminPanelProps> = ({
  events,
  dataloggers,
  organizers,
  initialEventId,
  isSuperAdmin = false,
  creatorEmail = '',
  onSaveEvent,
  onDeleteEvent,
  onOpenSurvey,
  onAddOrganizer,
  onRemoveOrganizer,
  onRenameCategory,
  onBack,
}) => {
  const [activeSection, setActiveSection] = useState<AdminSection>('events');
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

  // Modal + Novo Evento / Editar Info
  const [showEventModal, setShowEventModal] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [evtName, setEvtName] = useState('');
  const [evtDate, setEvtDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evtLocation, setEvtLocation] = useState('');
  const [savingEvt, setSavingEvt] = useState(false);
  const [importingEvtFile, setImportingEvtFile] = useState(false);
  const [importEvtError, setImportEvtError] = useState<string | null>(null);
  const [importedEvtPayload, setImportedEvtPayload] = useState<{
    label: string;
    roadbook?: ParsedRoadbook;
    officialTrack?: RallyEvent['officialTrack'];
    pcs?: RallyEvent['pcs'];
    teams?: RallyEvent['teams'];
    stages?: RallyEvent['stages'];
    categoryOrder?: RallyEvent['categoryOrder'];
    categorySpeedTiers?: RallyEvent['categorySpeedTiers'];
    defaultSpeedMode?: RallyEvent['defaultSpeedMode'];
  } | null>(null);

  // Accordion recolhido por padrão: Categorias & Mapeamento de Média Travada
  const [showTierEditor, setShowTierEditor] = useState(false);
  const [editingCatName, setEditingCatName] = useState<string | null>(null);
  const [editingCatInput, setEditingCatInput] = useState('');
  const [newCatNameInput, setNewCatNameInput] = useState('');
  const [newCatTier, setNewCatTier] = useState<SpeedTier>('A');

  // Gestão de Dias / Provas do Evento
  const [newStageName, setNewStageName] = useState('');
  const [newStageDay, setNewStageDay] = useState('Dia 1');

  // Seção 2: Inscrições / Duplas
  const [teamSearch, setTeamSearch] = useState('');
  const [showTeamFormDrawer, setShowTeamFormDrawer] = useState(false);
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

  // Seção 3: Ordem de Largada
  const [genFirstStart, setGenFirstStart] = useState('09:00:00');
  const [genIntervalSec, setGenIntervalSec] = useState(60);
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  // Seção 4: Apuração & Dataloggers
  const [resultsSubView, setResultsSubView] = useState<'dataloggers' | 'standings'>('dataloggers');
  const [focusedPerfTeamId, setFocusedPerfTeamId] = useState<string>('');

  useEffect(() => {
    setFocusedPerfTeamId('');
  }, [selectedEventId]);

  const eventDataloggers = useMemo(
    () =>
      selectedEvent
        ? dataloggers
            .filter((d) => d.eventId === selectedEvent.id)
            .map((d) => normalizeDataloggerSubmissionCba(d))
        : [],
    [dataloggers, selectedEvent]
  );

  // Seção 5 (Super Admin only): Criadores de Pista
  const [creatorEmailInput, setCreatorEmailInput] = useState('');
  const [savingCreator, setSavingCreator] = useState(false);
  const [allowedEmailInput, setAllowedEmailInput] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3200);
  };

  const openNewEventModal = () => {
    setEditingEventId(null);
    setEvtName('');
    setEvtDate(new Date().toISOString().slice(0, 10));
    setEvtLocation('');
    setImportedEvtPayload(null);
    setImportEvtError(null);
    setImportingEvtFile(false);
    setShowEventModal(true);
  };

  const openEditEventModal = (evt: RallyEvent) => {
    setEditingEventId(evt.id);
    setEvtName(evt.name);
    setEvtDate(evt.date);
    setEvtLocation(evt.location || '');
    setImportedEvtPayload(null);
    setImportEvtError(null);
    setShowEventModal(true);
  };

  const handleImportNewEventFile = async (file: File) => {
    setImportingEvtFile(true);
    setImportEvtError(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseUniversalRaceFile(buffer, file.name);
      if (parsed.kind === 'event_package') {
        const pkg = parsed.event;
        if (!evtName.trim() && pkg.name) setEvtName(pkg.name);
        if (pkg.date) setEvtDate(pkg.date);
        if (!evtLocation.trim() && pkg.location) setEvtLocation(pkg.location);
        setImportedEvtPayload({
          label: `${file.name} (${pkg.roadbook?.tulipas.length || 0} tulipas · ${pkg.teams.length} duplas · ${pkg.pcs.length} PCs)`,
          roadbook: pkg.roadbook,
          officialTrack: pkg.officialTrack,
          pcs: pkg.pcs,
          teams: pkg.teams,
          stages: pkg.stages,
          categoryOrder: pkg.categoryOrder,
          categorySpeedTiers: pkg.categorySpeedTiers,
          defaultSpeedMode: pkg.defaultSpeedMode,
        });
      } else {
        const rb = parsed.roadbook;
        const speedMode = rb.speedMode || 'abc';
        const computedTulipas = calculateRoadbookIdealTimes(rb.tulipas, speedMode);
        const totalKm =
          computedTulipas.length > 0
            ? computedTulipas[computedTulipas.length - 1].totalKm
            : rb.totalKm;

        let track: RallyEvent['officialTrack'] = [];
        const geoCoords = rb.geoTracks?.flatMap((t) => t.coords) || [];
        if (geoCoords.length >= 2) {
          let accKm = 0;
          track = geoCoords.map((pt, idx) => {
            if (idx > 0) {
              accKm += haversineMeters(geoCoords[idx - 1].lat, geoCoords[idx - 1].lon, pt.lat, pt.lon) / 1000;
            }
            return { lat: pt.lat, lon: pt.lon, km: Number(accKm.toFixed(4)) };
          });
        } else {
          const ptsWithCoords = computedTulipas.filter(
            (t) => typeof t.lat === 'number' && typeof t.lon === 'number'
          );
          if (ptsWithCoords.length >= 2) {
            track = ptsWithCoords.map((t) => ({
              lat: t.lat as number,
              lon: t.lon as number,
              km: t.totalKm,
            }));
          }
        }

        if (!evtName.trim() && rb.eventName) {
          setEvtName(rb.eventName);
        }
        setImportedEvtPayload({
          label: `${file.name} (${computedTulipas.length} refs · ${totalKm.toFixed(2)} km · ${track.length} pts GPS)`,
          roadbook: {
            ...rb,
            speedMode,
            tulipas: computedTulipas,
            totalKm,
          },
          officialTrack: track,
          defaultSpeedMode: speedMode,
        });
      }
    } catch (err) {
      setImportEvtError(
        err instanceof Error ? err.message : 'Arquivo inválido ou formato não suportado.'
      );
    } finally {
      setImportingEvtFile(false);
    }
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
        const imp = importedEvtPayload;
        const baseRoadbook: ParsedRoadbook = imp?.roadbook
          ? {
              ...imp.roadbook,
              id: `rb_${newId}`,
              eventName: cleanName,
            }
          : {
              id: `rb_${newId}`,
              eventName: cleanName,
              fileName: `${cleanName.toLowerCase().replace(/\s+/g, '_')}.nbp`,
              tulipas: [],
              countV: 0,
              countD: 0,
              countN: 0,
              totalKm: 0,
            };
        const newEvent: RallyEvent = {
          id: newId,
          name: cleanName,
          date: evtDate || new Date().toISOString().slice(0, 10),
          location: evtLocation.trim(),
          createdByEmail: normalizeEmail(creatorEmail) || 'admin@pitstopsports.com',
          acceptingRegistrations: true,
          defaultSpeedMode: imp?.defaultSpeedMode || 'abc',
          categorySpeedTiers: imp?.categorySpeedTiers || { ...DEFAULT_CATEGORY_SPEED_TIERS },
          categoryOrder: imp?.categoryOrder || [...RALLY_CATEGORIES],
          stages: imp?.stages || [{ id: 'st_1', name: 'Prova 1', dayLabel: 'Dia 1' }],
          pcs: imp?.pcs || [],
          teams: (imp?.teams || []).map((t) => ({ ...t, eventId: newId })),
          officialTrack: imp?.officialTrack || [],
          roadbook: baseRoadbook,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        };
        await onSaveEvent(newEvent);
        setSelectedEventId(newId);
        showToast(imp ? 'Novo evento criado com traçado importado.' : 'Novo evento criado.');
      }
      setShowEventModal(false);
    } finally {
      setSavingEvt(false);
    }
  };

  const handleUpdateCategorySpeedTier = async (
    evt: RallyEvent,
    cat: RallyCategory,
    tier: SpeedTier
  ) => {
    const nextMap: Partial<Record<RallyCategory, SpeedTier>> = {
      ...DEFAULT_CATEGORY_SPEED_TIERS,
      ...(evt.categorySpeedTiers || {}),
      [cat]: tier,
    };
    await onSaveEvent({
      ...evt,
      categorySpeedTiers: nextMap,
      updatedAtIso: new Date().toISOString(),
    });
    showToast(`${cat} travada na Média ${tier}.`);
  };

  const categoryOrder = useMemo(
    () => resolveEventCategoryOrder(selectedEvent),
    [selectedEvent]
  );

  const handleRenameCategorySubmit = async (oldCat: string) => {
    if (!selectedEvent) return;
    const nextName = editingCatInput.trim();
    if (!nextName || nextName === oldCat) {
      setEditingCatName(null);
      return;
    }
    const duplicate = categoryOrder.some(
      (c) => c !== oldCat && c.trim().toLowerCase() === nextName.toLowerCase()
    );
    if (duplicate) {
      showToast(`Já existe uma categoria chamada "${nextName}".`);
      return;
    }

    const oldTier = getCategorySpeedTierForEvent(selectedEvent, oldCat);
    const nextTiers: Partial<Record<RallyCategory, SpeedTier>> = {
      ...(selectedEvent.categorySpeedTiers || {}),
    };
    delete nextTiers[oldCat];
    nextTiers[nextName] = oldTier;

    const nextOrder = categoryOrder.map((c) => (c === oldCat ? nextName : c));
    const nextTeams = selectedEvent.teams.map((t) =>
      t.category === oldCat ? { ...t, category: nextName } : t
    );

    await onSaveEvent({
      ...selectedEvent,
      categoryOrder: nextOrder,
      categorySpeedTiers: nextTiers,
      teams: nextTeams,
      updatedAtIso: new Date().toISOString(),
    });
    onRenameCategory?.(selectedEvent.id, oldCat, nextName);

    if (category === oldCat) {
      setCategory(nextName);
    }
    setEditingCatName(null);
    setEditingCatInput('');
    showToast(`Categoria "${oldCat}" renomeada para "${nextName}".`);
  };

  const handleAddCategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    const clean = newCatNameInput.trim();
    if (!clean) return;
    const exists = categoryOrder.some((c) => c.trim().toLowerCase() === clean.toLowerCase());
    if (exists) {
      showToast(`Categoria "${clean}" já existe neste evento.`);
      return;
    }
    const nextOrder = [...categoryOrder, clean];
    const nextTiers: Partial<Record<RallyCategory, SpeedTier>> = {
      ...(selectedEvent.categorySpeedTiers || {}),
      [clean]: newCatTier,
    };
    await onSaveEvent({
      ...selectedEvent,
      categoryOrder: nextOrder,
      categorySpeedTiers: nextTiers,
      updatedAtIso: new Date().toISOString(),
    });
    setNewCatNameInput('');
    showToast(`Categoria "${clean}" adicionada (Média ${newCatTier}).`);
  };

  const handleDeleteCategory = async (cat: string) => {
    if (!selectedEvent) return;
    if (categoryOrder.length <= 1) {
      showToast('O evento precisa manter pelo menos 1 categoria.');
      return;
    }
    const teamsCount = selectedEvent.teams.filter((t) => t.category === cat).length;
    const dlCount = eventDataloggers.filter((d) => d.category === cat).length;
    if (teamsCount > 0 || dlCount > 0) {
      showToast(`Remova ou mova as duplas de "${cat}" antes de excluir.`);
      return;
    }
    const nextOrder = categoryOrder.filter((c) => c !== cat);
    const nextTiers: Partial<Record<RallyCategory, SpeedTier>> = {
      ...(selectedEvent.categorySpeedTiers || {}),
    };
    delete nextTiers[cat];
    await onSaveEvent({
      ...selectedEvent,
      categoryOrder: nextOrder,
      categorySpeedTiers: nextTiers,
      updatedAtIso: new Date().toISOString(),
    });
    if (category === cat) {
      setCategory(nextOrder[0] || 'Graduado');
    }
    showToast(`Categoria "${cat}" excluída.`);
  };

  const eventStages = useMemo(() => resolveEventStages(selectedEvent), [selectedEvent]);

  const handleAddStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    const clean = newStageName.trim();
    if (!clean) return;
    const nextStages: RallyEventStage[] = [
      ...eventStages,
      {
        id: `st_${Date.now().toString(36)}`,
        name: clean,
        dayLabel: newStageDay.trim() || 'Dia 1',
      },
    ];
    await onSaveEvent({
      ...selectedEvent,
      stages: nextStages,
      updatedAtIso: new Date().toISOString(),
    });
    setNewStageName('');
    showToast(`Etapa "${clean}" adicionada.`);
  };

  const handleDeleteStage = async (stageId: string) => {
    if (!selectedEvent || eventStages.length <= 1) return;
    const nextStages = eventStages.filter((s) => s.id !== stageId);
    await onSaveEvent({
      ...selectedEvent,
      stages: nextStages,
      updatedAtIso: new Date().toISOString(),
    });
    showToast('Etapa removida.');
  };

  const resetTeamForm = () => {
    setEditingTeamId(null);
    setCarNumber('');
    setCategory(categoryOrder[0] || 'Graduado');
    setVehicle('');
    setPilotName('');
    setPilotEmail('');
    setNavigatorName('');
    setNavigatorEmail('');
    setStartTime('09:00:00');
  };

  const openNewTeamDrawer = () => {
    resetTeamForm();
    setShowTeamFormDrawer(true);
  };

  const handleEditTeam = (team: TeamRegistration) => {
    const suggestedCar =
      team.carNumber.trim() ||
      (selectedEvent ? getNextAvailableCarNumber(selectedEvent.teams) : '1');
    setEditingTeamId(team.teamId);
    setCarNumber(suggestedCar);
    setCategory(team.category);
    setVehicle(team.vehicle || '');
    setPilotName(team.pilotName);
    setPilotEmail(team.pilotEmail);
    setNavigatorName(team.navigatorName);
    setNavigatorEmail(team.navigatorEmail);
    setStartTime(!team.startTime || team.startTime === 'A definir' ? '09:00:00' : team.startTime);
    setShowTeamFormDrawer(true);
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
        registrationStatus: 'confirmed',
      };
      const nextTeams = editingTeamId
        ? selectedEvent.teams.map((t) => (t.teamId === editingTeamId ? teamData : t))
        : [...selectedEvent.teams, teamData];
      await onSaveEvent({
        ...selectedEvent,
        teams: nextTeams,
      });
      resetTeamForm();
      setShowTeamFormDrawer(false);
      showToast(editingTeamId ? 'Dupla confirmada e atualizada.' : 'Dupla cadastrada.');
    } finally {
      setSavingTeam(false);
    }
  };

  const handleToggleAcceptingRegistrations = async (evt: RallyEvent) => {
    const currentlyOpen = isEventAcceptingRegistrations(evt);
    await onSaveEvent({
      ...evt,
      acceptingRegistrations: !currentlyOpen,
      updatedAtIso: new Date().toISOString(),
    });
    showToast(
      !currentlyOpen
        ? 'Inscrições online abertas para este evento.'
        : 'Inscrições online encerradas para este evento.'
    );
  };

  const handleConfirmRegistration = async (team: TeamRegistration) => {
    if (!selectedEvent) return;
    const assignedCar =
      team.carNumber.trim() || getNextAvailableCarNumber(selectedEvent.teams);
    const assignedStart =
      !team.startTime || team.startTime === 'A definir' ? '09:00:00' : team.startTime;
    const nextTeams = selectedEvent.teams.map((t) =>
      t.teamId === team.teamId
        ? {
            ...t,
            carNumber: assignedCar,
            startTime: assignedStart,
            registrationStatus: 'confirmed' as const,
          }
        : t
    );
    await onSaveEvent({
      ...selectedEvent,
      teams: nextTeams,
      updatedAtIso: new Date().toISOString(),
    });
    showToast(`Inscrição confirmada · Carro #${assignedCar}!`);
  };

  const handleRejectRegistration = async (team: TeamRegistration) => {
    if (!selectedEvent) return;
    const nextTeams = selectedEvent.teams.map((t) =>
      t.teamId === team.teamId
        ? {
            ...t,
            registrationStatus: 'rejected' as const,
          }
        : t
    );
    await onSaveEvent({
      ...selectedEvent,
      teams: nextTeams,
      updatedAtIso: new Date().toISOString(),
    });
    showToast('Inscrição marcada como recusada.');
  };

  const handleMoveCategoryOrder = async (cat: RallyCategory, dir: -1 | 1) => {
    if (!selectedEvent) return;
    const current = [...categoryOrder];
    const idx = current.indexOf(cat);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= current.length) return;
    [current[idx], current[target]] = [current[target], current[idx]];
    await onSaveEvent({
      ...selectedEvent,
      categoryOrder: current,
      updatedAtIso: new Date().toISOString(),
    });
  };

  const handleMoveTeamInCategory = async (team: TeamRegistration, dir: -1 | 1) => {
    if (!selectedEvent) return;
    const catTeams = selectedEvent.teams.filter(
      (t) => isTeamConfirmed(t) && t.category === team.category
    );
    const idxInCat = catTeams.findIndex((t) => t.teamId === team.teamId);
    const swapIdx = idxInCat + dir;
    if (idxInCat < 0 || swapIdx < 0 || swapIdx >= catTeams.length) return;
    const reorderedCat = [...catTeams];
    [reorderedCat[idxInCat], reorderedCat[swapIdx]] = [
      reorderedCat[swapIdx],
      reorderedCat[idxInCat],
    ];
    let catPtr = 0;
    const nextTeams = selectedEvent.teams.map((item) =>
      isTeamConfirmed(item) && item.category === team.category ? reorderedCat[catPtr++] : item
    );
    await onSaveEvent({
      ...selectedEvent,
      teams: nextTeams,
      updatedAtIso: new Date().toISOString(),
    });
  };

  const handleGenerateStartOrder = async () => {
    if (!selectedEvent) return;
    const confirmedOnly = selectedEvent.teams.filter((t) => isTeamConfirmed(t));
    if (confirmedOnly.length === 0) return;
    const nonConfirmed = selectedEvent.teams.filter((t) => !isTeamConfirmed(t));
    const updatedConfirmed = generateSequentialStartTimes(
      confirmedOnly,
      genFirstStart,
      genIntervalSec,
      { categoryOrder, preserveOrder: true }
    );
    await onSaveEvent({
      ...selectedEvent,
      categoryOrder,
      teams: [...updatedConfirmed, ...nonConfirmed],
    });
    showToast(
      `Largada gerada na ordem selecionada (${updatedConfirmed.length} carros confirmados, intervalo ${genIntervalSec}s).`
    );
  };

  const runOfficialExport = async (
    kind: 'roadbook' | 'startlist' | 'entrants' | 'results' | 'pitstop',
    targetEvent: RallyEvent
  ) => {
    setExportingKind(`${targetEvent.id}_${kind}`);
    try {
      if (kind === 'roadbook') {
        await exportRoadbookOfficialPdf(targetEvent);
        showToast('PDF Livro de Bordo gerado!');
      } else if (kind === 'startlist') {
        await exportStartListOfficialPdf(targetEvent);
        showToast('PDF Ordem de Largada gerado!');
      } else if (kind === 'entrants') {
        await exportEntrantsListOfficialPdf(targetEvent);
        showToast('PDF Lista de Inscritos gerado!');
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
    if (editingTeamId === teamId) {
      resetTeamForm();
      setShowTeamFormDrawer(false);
    }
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

  const handleAddAllowedEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    const clean = normalizeEmail(allowedEmailInput);
    if (!clean || !clean.includes('@')) return;
    const existing = (selectedEvent.allowedEmails || []).map(normalizeEmail).filter(Boolean);
    if (existing.includes(clean)) {
      setAllowedEmailInput('');
      return;
    }
    await onSaveEvent({
      ...selectedEvent,
      allowedEmails: [...existing, clean],
      updatedAtIso: new Date().toISOString(),
    });
    setAllowedEmailInput('');
    showToast(`Evento liberado para ${clean}.`);
  };

  const handleRemoveAllowedEmail = async (emailToRemove: string) => {
    if (!selectedEvent) return;
    const target = normalizeEmail(emailToRemove);
    const nextAllowed = (selectedEvent.allowedEmails || []).filter(
      (item) => normalizeEmail(item) !== target
    );
    await onSaveEvent({
      ...selectedEvent,
      allowedEmails: nextAllowed,
      updatedAtIso: new Date().toISOString(),
    });
    showToast(`Acesso removido para ${target}.`);
  };

  const teamsForSelected = selectedEvent?.teams || [];
  const pendingTeams = useMemo(
    () => teamsForSelected.filter((t) => getTeamRegistrationStatus(t) === 'pending'),
    [teamsForSelected]
  );
  const rejectedTeams = useMemo(
    () => teamsForSelected.filter((t) => getTeamRegistrationStatus(t) === 'rejected'),
    [teamsForSelected]
  );
  const confirmedTeams = useMemo(
    () => teamsForSelected.filter((t) => isTeamConfirmed(t)),
    [teamsForSelected]
  );
  const teamsMissingEmailCount = useMemo(
    () =>
      confirmedTeams.filter(
        (t) => !normalizeEmail(t.pilotEmail || '') && !normalizeEmail(t.navigatorEmail || '')
      ).length,
    [confirmedTeams]
  );

  const filteredTeams = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return confirmedTeams;
    return confirmedTeams.filter((t) =>
      [
        t.carNumber,
        t.category,
        t.vehicle || '',
        t.pilotName,
        t.pilotEmail,
        t.navigatorName,
        t.navigatorEmail,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [teamSearch, confirmedTeams]);

  const groupedTeams = useMemo(() => {
    return categoryOrder.map((cat) => ({
      category: cat,
      teams: filteredTeams.filter((t) => t.category === cat),
    }));
  }, [categoryOrder, filteredTeams]);

  const orderedStartGroups = useMemo(() => {
    return categoryOrder.map((cat) => ({
      category: cat,
      teams: confirmedTeams.filter((t) => t.category === cat),
    }));
  }, [categoryOrder, confirmedTeams]);

  const eventDataloggerCount = useMemo(
    () => (selectedEvent ? dataloggers.filter((d) => d.eventId === selectedEvent.id).length : 0),
    [dataloggers, selectedEvent]
  );

  const tierSummaryLine = useMemo(() => {
    if (!selectedEvent) return '';
    return categoryOrder
      .map(
        (cat) => `${cat.toUpperCase()}=${getCategorySpeedTierForEvent(selectedEvent, cat)}`
      )
      .join(' · ');
  }, [categoryOrder, selectedEvent]);

  const sidebarItems: Array<{
    id: AdminSection;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
  }> = [
    {
      id: 'events',
      label: '1. Roteiro & PDF',
      shortLabel: 'Roteiro',
      icon: Flag,
      badge: selectedEvent?.roadbook?.tulipas.length || 0,
    },
    {
      id: 'teams',
      label: '2. Duplas (Inscrições)',
      shortLabel: 'Duplas',
      icon: Users,
      badge:
        pendingTeams.length > 0
          ? `${confirmedTeams.length} (+${pendingTeams.length})`
          : confirmedTeams.length,
    },
    {
      id: 'start_order',
      label: '3. Ordem de Largada',
      shortLabel: 'Largada',
      icon: Clock,
    },
    {
      id: 'results',
      label: '4. Apuração & Resultados',
      shortLabel: 'Apuração',
      icon: Trophy,
      badge: eventDataloggerCount,
    },
    {
      id: 'documents',
      label: '5. Documentos & PDFs',
      shortLabel: 'Docs/PDF',
      icon: Printer,
    },
    ...(isSuperAdmin
      ? [
          {
            id: 'creators' as const,
            label: 'Criadores de Pista',
            shortLabel: 'Criadores',
            icon: UserPlus,
            badge: organizers.length,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho Principal Diretor de Prova */}
      <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-3 py-2">
        <div className="w-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs sm:text-sm font-black text-amber-300 truncate">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Direção de Prova · Regularidade</span>
              </div>
              <div className="text-[10px] text-[var(--text-secondary)] truncate">
                {isSuperAdmin ? 'Super Administrador · Gestão Oficial CBA' : 'Organizador · Gestão de Etapa'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {feedback && (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-bold text-emerald-400">
                {feedback}
              </span>
            )}
            <button
              type="button"
              onClick={openNewEventModal}
              className="min-h-[40px] px-3 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Novo Evento</span>
              <span className="sm:hidden">Novo</span>
            </button>
          </div>
        </div>
      </div>

      {/* Seletor Único de Evento Ativo no Topo */}
      {selectedEvent && (
        <div className="shrink-0 bg-[var(--bg-card)] border-b border-[var(--border-color)] px-3 py-2">
          <div className="mx-auto w-full max-w-6xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <select
                value={selectedEvent.id}
                onChange={(e) => setSelectedEventId(e.target.value)}
                aria-label="Evento ativo"
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-extrabold text-[var(--text-primary)] max-w-sm w-full truncate"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => openEditEventModal(selectedEvent)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center shrink-0"
                title="Editar nome, data e cidade do evento"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              {events.length > 1 && (
                <button
                  type="button"
                  onClick={() => void onDeleteEvent(selectedEvent.id)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-400 hover:bg-rose-500/20 flex items-center justify-center shrink-0"
                  title="Excluir evento"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3 h-3 text-amber-400" />
                {selectedEvent.date}
              </span>
              {selectedEvent.location && (
                <span className="inline-flex items-center gap-1 font-sans">
                  <MapPin className="w-3 h-3 text-rose-400" />
                  {selectedEvent.location}
                </span>
              )}
              <span>
                <strong className="text-[var(--text-primary)]">{selectedEvent.roadbook?.tulipas.length || 0}</strong> tulipas
              </span>
              <span>
                <strong className="text-[var(--text-primary)]">{selectedEvent.pcs.length}</strong> PCs
              </span>
              <span>
                <strong className="text-[var(--text-primary)]">{selectedEvent.teams.length}</strong> duplas
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Navegação Mobile (Abas horizontais compactas) */}
      <div className="md:hidden shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] overflow-x-auto">
        <div className={`grid ${isSuperAdmin ? 'grid-cols-6 min-w-[450px]' : 'grid-cols-5 min-w-[380px]'}`}>
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`min-h-[46px] px-1 text-[10px] font-black uppercase tracking-wide flex flex-col items-center justify-center gap-0.5 border-b-2 whitespace-nowrap ${
                  active
                    ? 'border-amber-400 text-amber-300 bg-amber-400/10'
                    : 'border-transparent text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Corpo com Sidebar Fixa no Tablet/Desktop (md+) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside className="hidden md:flex md:w-64 shrink-0 flex-col bg-[var(--bg-surface)] border-r border-[var(--border-color)] p-3 gap-1.5">
          <div className="px-2 pb-1 text-[10px] font-black uppercase tracking-wider text-[var(--text-secondary)]">
            Fluxo da Prova
          </div>
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`w-full min-h-[44px] px-3 rounded-xl text-xs font-extrabold flex items-center justify-between gap-2 transition border whitespace-nowrap ${
                  active
                    ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                    : 'bg-transparent border-transparent text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[10px] font-mono tabular-nums font-bold text-[var(--text-secondary)] shrink-0">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        {/* Área de Conteúdo Principal */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {activeSection === 'events' && selectedEvent && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto w-full max-w-5xl space-y-4">
                {/* Cartão Principal da Pista com Destaque Máximo */}
                <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                        Pista & Planilha Oficial
                      </div>
                      <h2 className="text-base sm:text-lg font-black text-[var(--text-primary)] truncate mt-0.5">
                        {selectedEvent.name}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5 font-mono tabular-nums">
                        {selectedEvent.roadbook?.totalKm?.toFixed(3) || '0.000'} km totais ·{' '}
                        {selectedEvent.roadbook?.tulipas.length || 0} tulipas ·{' '}
                        {selectedEvent.pcs.length} PCs · {eventStages.length}{' '}
                        {eventStages.length === 1 ? 'etapa' : 'etapas'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleAcceptingRegistrations(selectedEvent)}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
                        isEventAcceptingRegistrations(selectedEvent)
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {isEventAcceptingRegistrations(selectedEvent) ? (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Inscrições Online: Abertas</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Inscrições Online: Encerradas</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Ações Primárias em Destaque */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenSurvey(selectedEvent)}
                      className="min-h-[50px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs sm:text-sm font-black uppercase tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-amber-400/20 whitespace-nowrap"
                    >
                      <Wrench className="w-4 h-4 shrink-0" />
                      <span>Levantar no Mapa</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKind === `${selectedEvent.id}_roadbook`}
                      onClick={() => void runOfficialExport('roadbook', selectedEvent)}
                      className="min-h-[50px] px-4 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-strong)] text-xs sm:text-sm font-black uppercase tracking-wide text-amber-300 flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-4 h-4 shrink-0" />
                      <span>PDF Livro de Bordo</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKind === `${selectedEvent.id}_pitstop`}
                      onClick={() => void runOfficialExport('pitstop', selectedEvent)}
                      className="min-h-[50px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-black uppercase tracking-wide text-white flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Package className="w-4 h-4 shrink-0" />
                      <span>Arquivo .pitstop</span>
                    </button>
                  </div>
                </div>

                {/* Barra Recolhida por Padrão: Categorias do Evento & Mapeamento de Média Travada */}
                <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] overflow-hidden">
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Gauge className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-bold text-[var(--text-secondary)] truncate">
                        Categorias &amp; Médias:{' '}
                        <strong className="text-[var(--text-primary)] font-mono">
                          {tierSummaryLine}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTierEditor((v) => !v)}
                      className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-amber-300 flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <span>{showTierEditor ? 'Ocultar categorias' : 'Editar categorias'}</span>
                      {showTierEditor ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {showTierEditor && (
                    <div className="px-4 pb-4 pt-3 border-t border-[var(--border-color)] space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {categoryOrder.map((cat) => {
                          const assignedTier = getCategorySpeedTierForEvent(selectedEvent, cat);
                          const isEditingThis = editingCatName === cat;
                          const teamsInCat = selectedEvent.teams.filter(
                            (t) => t.category === cat
                          ).length;
                          const dlInCat = eventDataloggers.filter(
                            (d) => d.category === cat
                          ).length;
                          const canDelete =
                            categoryOrder.length > 1 && teamsInCat === 0 && dlInCat === 0;

                          return (
                            <div
                              key={cat}
                              className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] space-y-2"
                            >
                              {isEditingThis ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    value={editingCatInput}
                                    onChange={(e) => setEditingCatInput(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void handleRenameCategorySubmit(cat);
                                      } else if (e.key === 'Escape') {
                                        setEditingCatName(null);
                                      }
                                    }}
                                    autoFocus
                                    className="flex-1 min-w-0 min-h-[32px] px-2 rounded-lg bg-[var(--bg-card)] border border-amber-400 text-xs font-bold text-[var(--text-primary)]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => void handleRenameCategorySubmit(cat)}
                                    className="min-h-[32px] px-2 rounded-lg bg-emerald-600 text-white text-[10px] font-black"
                                  >
                                    OK
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingCatName(null)}
                                    className="min-h-[32px] px-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)]"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-between gap-1">
                                  <div className="min-w-0 flex items-center gap-1.5">
                                    <span className="text-xs font-black uppercase text-[var(--text-primary)] truncate">
                                      {cat}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCatName(cat);
                                        setEditingCatInput(cat);
                                      }}
                                      className="p-1 rounded hover:bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-amber-300"
                                      title={`Renomear categoria ${cat}`}
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span className="text-[11px] font-mono font-black text-amber-300">
                                      Média {assignedTier}
                                    </span>
                                    {categoryOrder.length > 1 && (
                                      <button
                                        type="button"
                                        disabled={!canDelete}
                                        onClick={() => void handleDeleteCategory(cat)}
                                        title={
                                          canDelete
                                            ? `Excluir categoria ${cat}`
                                            : `Contém ${teamsInCat} dupla(s) / ${dlInCat} apuração(ões)`
                                        }
                                        className="p-1 rounded text-rose-400 hover:bg-rose-500/15 disabled:opacity-30 disabled:cursor-not-allowed"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                              <div className="grid grid-cols-3 gap-1">
                                {(['A', 'B', 'C'] as const).map((tier) => (
                                  <button
                                    key={tier}
                                    type="button"
                                    onClick={() =>
                                      void handleUpdateCategorySpeedTier(selectedEvent, cat, tier)
                                    }
                                    className={`min-h-[34px] rounded-lg text-xs font-black border transition ${
                                      assignedTier === tier
                                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                                        : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-color)] hover:opacity-85'
                                    }`}
                                  >
                                    {tier}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <form onSubmit={handleAddCategorySubmit} className="flex flex-wrap gap-2 pt-1">
                        <input
                          type="text"
                          value={newCatNameInput}
                          onChange={(e) => setNewCatNameInput(e.target.value)}
                          placeholder="Nova categoria (ex: Master, UTV, Estreantes)..."
                          className="flex-1 min-w-[180px] min-h-[38px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                        />
                        <select
                          value={newCatTier}
                          onChange={(e) => setNewCatTier(e.target.value as SpeedTier)}
                          className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-bold text-amber-300"
                        >
                          <option value="A">Média A</option>
                          <option value="B">Média B</option>
                          <option value="C">Média C</option>
                        </select>
                        <button
                          type="submit"
                          className="min-h-[38px] px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase whitespace-nowrap flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Adicionar Categoria</span>
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {/* Estrutura de Dias & Etapas (Provas) */}
                <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[var(--text-primary)]">
                      <Layers className="w-4 h-4 text-sky-400" />
                      <span>Etapas & Dias do Evento</span>
                    </div>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {eventStages.length === 1
                        ? 'Prova única (listagem contínua nos resultados)'
                        : `${eventStages.length} etapas (com subtotais por prova)`}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {eventStages.map((st) => (
                      <div
                        key={st.id}
                        className="px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] flex items-center gap-2 text-xs"
                      >
                        <span className="font-black text-[var(--text-primary)]">{st.name}</span>
                        {st.dayLabel && (
                          <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                            · {st.dayLabel}
                          </span>
                        )}
                        {eventStages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteStage(st.id)}
                            className="p-0.5 text-rose-400 hover:text-rose-300"
                            title="Remover etapa"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleAddStage} className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={newStageName}
                      onChange={(e) => setNewStageName(e.target.value)}
                      placeholder="Nova etapa (ex: Prova 4)"
                      className="flex-1 min-w-[160px] min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      value={newStageDay}
                      onChange={(e) => setNewStageDay(e.target.value)}
                      placeholder="Dia (ex: Dia 2)"
                      className="w-28 min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                    />
                    <button
                      type="submit"
                      className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-black uppercase text-white whitespace-nowrap"
                    >
                      + Adicionar Etapa
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {activeSection === 'teams' && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto w-full max-w-5xl space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Buscar Nº, piloto, navegador, veículo ou e-mail..."
                      className="w-full min-h-[42px] pl-8 pr-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                    />
                  </div>

                  {selectedEvent && (
                    <button
                      type="button"
                      onClick={() => void handleToggleAcceptingRegistrations(selectedEvent)}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap ${
                        isEventAcceptingRegistrations(selectedEvent)
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                          : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {isEventAcceptingRegistrations(selectedEvent) ? (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Inscrições: Abertas</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Inscrições: Encerradas</span>
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={openNewTeamDrawer}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Nova Dupla</span>
                  </button>
                </div>

                {/* Acesso Manual por E-mail (Liberar evento manualmente em 1 clique) */}
                {selectedEvent && (
                  <section className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-sky-400">
                        <Unlock className="w-4 h-4 shrink-0" />
                        <span>Acesso Manual por E-mail ({(selectedEvent.allowedEmails || []).length})</span>
                      </div>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        Libera o evento na lista mesmo sem dupla confirmada
                      </span>
                    </div>

                    <form onSubmit={handleAddAllowedEmail} className="flex flex-wrap sm:flex-nowrap gap-2">
                      <div className="relative flex-1 min-w-0">
                        <Mail className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          value={allowedEmailInput}
                          onChange={(e) => setAllowedEmailInput(e.target.value)}
                          placeholder="competidor@email.com"
                          className="w-full min-h-[40px] pl-8 pr-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                        />
                      </div>
                      <button
                        type="submit"
                        className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-black uppercase text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Liberar E-mail</span>
                      </button>
                    </form>

                    {(selectedEvent.allowedEmails || []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(selectedEvent.allowedEmails || []).map((allowed) => (
                          <div
                            key={allowed}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-mono text-[var(--text-primary)]"
                          >
                            <span>{allowed}</span>
                            <button
                              type="button"
                              onClick={() => void handleRemoveAllowedEmail(allowed)}
                              className="p-0.5 text-[var(--text-secondary)] hover:text-rose-400"
                              title="Revogar acesso deste e-mail"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {/* Fila de Inscrições Pendentes (Confirmação em 1 Clique) */}
                {pendingTeams.length > 0 && selectedEvent && (
                  <section className="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/50 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-amber-300">
                        <Clock className="w-4 h-4 shrink-0" />
                        <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">
                          Inscrições Pendentes ({pendingTeams.length})
                        </h3>
                      </div>
                      <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                        Confirme em 1 clique para liberar largada e nº automático
                      </span>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {pendingTeams.map((t) => {
                        const tier = getCategorySpeedTierForEvent(selectedEvent, t.category);
                        return (
                          <div
                            key={t.teamId}
                            className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-black uppercase text-amber-300">
                                  {t.category}
                                </span>
                                <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)]">
                                  · Média {tier}
                                </span>
                                <span className="text-[11px] font-mono font-bold text-[var(--text-primary)] tabular-nums">
                                  · {t.carNumber ? `Nº solicitado: #${t.carNumber}` : 'Nº automático'}
                                </span>
                              </div>
                              {t.vehicle && (
                                <span className="text-[11px] font-semibold text-[var(--text-secondary)] truncate">
                                  {t.vehicle}
                                </span>
                              )}
                            </div>

                            <div className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                              <div className="truncate">
                                Piloto:{' '}
                                <strong className="text-[var(--text-primary)]">{t.pilotName}</strong>{' '}
                                <span className="text-[var(--text-secondary)]">({t.pilotEmail})</span>
                              </div>
                              <div className="truncate">
                                Nav.:{' '}
                                <strong className="text-[var(--text-primary)]">
                                  {t.navigatorName}
                                </strong>{' '}
                                <span className="text-[var(--text-secondary)]">
                                  ({t.navigatorEmail})
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={() => void handleConfirmRegistration(t)}
                                className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-black text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
                              >
                                <Check className="w-4 h-4 shrink-0" />
                                <span>Confirmar Inscrição</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleEditTeam(t)}
                                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Editar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRejectRegistration(t)}
                                className="min-h-[40px] px-3 rounded-xl bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-bold text-rose-400"
                              >
                                Recusar
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {teamsMissingEmailCount > 0 && (
                  <div className="p-3 rounded-xl bg-amber-400/12 border border-amber-400/40 flex items-center gap-2.5 text-xs text-amber-300 font-bold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {teamsMissingEmailCount}{' '}
                      {teamsMissingEmailCount === 1
                        ? 'inscrição sem e-mail vinculado'
                        : 'inscrições sem e-mail vinculado'}{' '}
                      — toque na dupla para vincular o e-mail de Piloto/Navegador.
                    </span>
                  </div>
                )}

                {showTeamFormDrawer && selectedEvent && (
                  <form
                    onSubmit={handleSaveTeamForm}
                    className="p-4 rounded-2xl bg-[var(--bg-card)] border border-amber-400/50 space-y-3 shadow-lg"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
                        {editingTeamId
                          ? `Editar Dupla · Carro #${carNumber}`
                          : 'Nova Dupla (Piloto + Navegador)'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          resetTeamForm();
                          setShowTeamFormDrawer(false);
                        }}
                        className="p-1.5 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        required
                        value={carNumber}
                        onChange={(e) => setCarNumber(e.target.value)}
                        placeholder="Nº Carro"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value as RallyCategory)}
                        className="min-h-[42px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-bold text-[var(--text-primary)]"
                      >
                        {categoryOrder.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat} (Média {getCategorySpeedTierForEvent(selectedEvent, cat)})
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        placeholder="Largada HH:MM:SS"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                      <input
                        type="text"
                        value={vehicle}
                        onChange={(e) => setVehicle(e.target.value)}
                        placeholder="Veículo (ex: Troller T4)"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={pilotName}
                        onChange={(e) => setPilotName(e.target.value)}
                        placeholder="Nome do Piloto"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="email"
                        value={pilotEmail}
                        onChange={(e) => setPilotEmail(e.target.value)}
                        placeholder="E-mail do Piloto"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="text"
                        value={navigatorName}
                        onChange={(e) => setNavigatorName(e.target.value)}
                        placeholder="Nome do Navegador"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="email"
                        value={navigatorEmail}
                        onChange={(e) => setNavigatorEmail(e.target.value)}
                        placeholder="E-mail do Navegador"
                        className="min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        disabled={savingTeam}
                        className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-black uppercase text-white flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{editingTeamId ? 'Salvar Alterações da Dupla' : 'Cadastrar Dupla'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          resetTeamForm();
                          setShowTeamFormDrawer(false);
                        }}
                        className="min-h-[42px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)]"
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-4">
                  {groupedTeams.map((grp, catIdx) => {
                    const meta = getCategoryGroupMeta(grp.category, catIdx);
                    const tier = getCategorySpeedTierForEvent(selectedEvent, grp.category);
                    const isRenaming = editingCatName === grp.category;
                    return (
                      <div key={grp.category} className="space-y-2">
                        <div
                          className={`px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${meta.headerClass}`}
                        >
                          {isRenaming ? (
                            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                              <input
                                type="text"
                                value={editingCatInput}
                                onChange={(e) => setEditingCatInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleRenameCategorySubmit(grp.category);
                                  } else if (e.key === 'Escape') {
                                    setEditingCatName(null);
                                  }
                                }}
                                autoFocus
                                className="flex-1 min-w-0 min-h-[32px] px-2.5 rounded-lg bg-[var(--bg-card)] border border-amber-400 text-xs font-bold text-[var(--text-primary)]"
                              />
                              <button
                                type="button"
                                onClick={() => void handleRenameCategorySubmit(grp.category)}
                                className="min-h-[32px] px-3 rounded-lg bg-emerald-600 text-white text-[11px] font-black"
                              >
                                Salvar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatName(null)}
                                className="min-h-[32px] px-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)]"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-black uppercase tracking-wider">
                                {meta.label} ({grp.teams.length})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCatName(grp.category);
                                  setEditingCatInput(grp.category);
                                }}
                                className="p-1 rounded hover:bg-black/20 transition-colors"
                                title={`Renomear categoria ${grp.category}`}
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black ${meta.badgeClass}`}
                              >
                                Média {tier}
                              </span>
                            </div>
                          )}
                        </div>

                        {grp.teams.length === 0 ? (
                          <div className="px-3 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-[11px] text-[var(--text-secondary)]">
                            Nenhuma dupla nesta categoria.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                            {grp.teams.map((t) => {
                              const hasLinkedEmail = Boolean(
                                normalizeEmail(t.pilotEmail || '') ||
                                  normalizeEmail(t.navigatorEmail || '')
                              );
                              return (
                                <div
                                  key={t.teamId}
                                  onClick={() => handleEditTeam(t)}
                                  className="p-3 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] flex items-center justify-between gap-2 cursor-pointer transition"
                                >
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-black text-[var(--text-primary)]">
                                        Nº {t.carNumber}
                                      </span>
                                      <span className="text-[11px] font-mono font-black text-amber-300 tabular-nums">
                                        {t.startTime}
                                      </span>
                                      {t.vehicle && (
                                        <span className="text-[11px] text-[var(--text-secondary)] truncate">
                                          · {t.vehicle}
                                        </span>
                                      )}
                                      {hasLinkedEmail ? (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-400 inline-flex items-center gap-1">
                                          <Mail className="w-2.5 h-2.5" />
                                          E-mail vinculado ✓
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-[10px] font-bold text-rose-400 inline-flex items-center gap-1">
                                          <AlertTriangle className="w-2.5 h-2.5" />
                                          Sem e-mail
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                                      Piloto:{' '}
                                      <strong className="text-[var(--text-primary)]">{t.pilotName}</strong>{' '}
                                      ({t.pilotEmail || 'sem e-mail'})
                                    </div>
                                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                                      Nav.:{' '}
                                      <strong className="text-[var(--text-primary)]">
                                        {t.navigatorName}
                                      </strong>{' '}
                                      ({t.navigatorEmail || 'sem e-mail'})
                                    </div>
                                  </div>
                                  <div
                                    className="flex items-center gap-1.5 shrink-0"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => handleEditTeam(t)}
                                      className="min-h-[38px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] hover:opacity-90 text-xs font-bold text-[var(--text-primary)]"
                                      title="Editar dupla"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteTeam(t.teamId)}
                                      className="min-h-[38px] px-2.5 rounded-lg bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-bold text-rose-400"
                                      title="Remover dupla"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {rejectedTeams.length > 0 && (
                  <section className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5">
                    <div className="text-xs font-black uppercase tracking-wider text-rose-400">
                      Inscrições Recusadas ({rejectedTeams.length})
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                      {rejectedTeams.map((t) => (
                        <div
                          key={t.teamId}
                          className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[var(--text-primary)] truncate">
                              {t.pilotName} / {t.navigatorName} ({t.category})
                            </div>
                            <div className="text-[10px] text-[var(--text-secondary)] truncate">
                              {t.pilotEmail} · {t.navigatorEmail}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleConfirmRegistration(t)}
                              className="min-h-[34px] px-2.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-[11px] font-bold text-emerald-400"
                            >
                              Aprovar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTeam(t.teamId)}
                              className="min-h-[34px] px-2 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-400"
                              title="Excluir"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}

          {activeSection === 'start_order' && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto w-full max-w-5xl space-y-4">
                {selectedEvent ? (
                  <>
                    <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-emerald-400">
                          <Clock className="w-4 h-4" />
                          <span>Ordem de Largada Oficial</span>
                        </div>
                        <button
                          type="button"
                          disabled={exportingKind === `${selectedEvent.id}_startlist`}
                          onClick={() => void runOfficialExport('startlist', selectedEvent)}
                          className="min-h-[38px] px-3 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF Lista de Largada</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                        <div>
                          <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                            Largada Carro 1 (HH:MM:SS)
                          </label>
                          <input
                            type="text"
                            value={genFirstStart}
                            onChange={(e) => setGenFirstStart(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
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
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleGenerateStartOrder()}
                          disabled={confirmedTeams.length === 0}
                          className="min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-black uppercase text-white whitespace-nowrap"
                        >
                          Gerar Horários Automaticamente
                        </button>
                      </div>

                      <div className="pt-2 border-t border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--text-primary)]">
                            Permitir competidor editar Largada no cockpit
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            Quando desativado (padrão), o botão Largada fica travado com cadeado usando o horário oficial da dupla.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void onSaveEvent({
                              ...selectedEvent,
                              allowCompetitorStartTimeEdit: !selectedEvent.allowCompetitorStartTimeEdit,
                              updatedAtIso: new Date().toISOString(),
                            })
                          }
                          className={`min-h-[38px] px-3 rounded-xl border text-xs font-black flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
                            selectedEvent.allowCompetitorStartTimeEdit
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-amber-300'
                          }`}
                        >
                          {selectedEvent.allowCompetitorStartTimeEdit ? (
                            <>
                              <Unlock className="w-3.5 h-3.5" />
                              <span>Edição Liberada</span>
                            </>
                          ) : (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              <span>Travado (Oficial)</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Sequência de Categorias e Competidores antes de Gerar Horários */}
                    <div className="space-y-3">
                      {orderedStartGroups.map((grp, catIdx) => {
                        const meta = getCategoryGroupMeta(grp.category, catIdx);
                        return (
                          <div
                            key={grp.category}
                            className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] overflow-hidden"
                          >
                            <div
                              className={`px-3 py-2 border-b flex items-center justify-between gap-2 ${meta.headerClass}`}
                            >
                              <div className="flex items-center gap-2">
                                <span className="px-1.5 py-0.5 rounded bg-black/25 text-[10px] font-mono font-black">
                                  {catIdx + 1}º Bloco
                                </span>
                                <span className="text-xs font-black uppercase tracking-wider">
                                  {meta.label} ({grp.teams.length})
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={catIdx === 0}
                                  onClick={() => void handleMoveCategoryOrder(grp.category, -1)}
                                  className="min-h-[34px] min-w-[34px] rounded-lg bg-black/25 disabled:opacity-30 flex items-center justify-center"
                                  title="Subir categoria na ordem de largada"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={catIdx === orderedStartGroups.length - 1}
                                  onClick={() => void handleMoveCategoryOrder(grp.category, 1)}
                                  className="min-h-[34px] min-w-[34px] rounded-lg bg-black/25 disabled:opacity-30 flex items-center justify-center"
                                  title="Descer categoria na ordem de largada"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {grp.teams.length === 0 ? (
                              <div className="px-3 py-2.5 text-[11px] text-[var(--text-secondary)]">
                                Nenhuma dupla inscrita nesta categoria.
                              </div>
                            ) : (
                              <div className="divide-y divide-[var(--border-color)]">
                                {grp.teams.map((t, tIdx) => (
                                  <div
                                    key={t.teamId}
                                    className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[var(--bg-elevated)]"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <span className="font-mono font-black text-xs text-[var(--text-primary)] w-10 shrink-0">
                                        #{t.carNumber}
                                      </span>
                                      <span className="font-mono font-black text-xs text-amber-300 tabular-nums shrink-0">
                                        {t.startTime}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                                          {t.pilotName} / {t.navigatorName}
                                        </div>
                                        {t.vehicle && (
                                          <div className="text-[10px] text-[var(--text-secondary)] truncate">
                                            {t.vehicle}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        disabled={tIdx === 0}
                                        onClick={() => void handleMoveTeamInCategory(t, -1)}
                                        className="min-h-[36px] min-w-[36px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] disabled:opacity-30 flex items-center justify-center"
                                        title="Subir dupla"
                                      >
                                        <ArrowUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={tIdx === grp.teams.length - 1}
                                        onClick={() => void handleMoveTeamInCategory(t, 1)}
                                        className="min-h-[36px] min-w-[36px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] disabled:opacity-30 flex items-center justify-center"
                                        title="Descer dupla"
                                      >
                                        <ArrowDown className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                    Selecione um evento para gerenciar a ordem de largada.
                  </div>
                )}
              </div>
            </div>
          )}

          {activeSection === 'results' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="shrink-0 p-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-color)] space-y-2">
                <div className="mx-auto w-full max-w-6xl flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-black uppercase tracking-wider text-amber-300 block">
                        Apuração &amp; Dataloggers · {selectedEvent?.name || ''}
                      </span>
                    </div>
                    <div className="inline-flex rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setResultsSubView('dataloggers')}
                        className={`min-h-[32px] px-3 rounded-lg text-[11px] font-black uppercase tracking-wide transition-colors whitespace-nowrap ${
                          resultsSubView === 'dataloggers'
                            ? 'bg-amber-400 text-zinc-950'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Dataloggers ({eventDataloggers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setResultsSubView('standings')}
                        className={`min-h-[32px] px-3 rounded-lg text-[11px] font-black uppercase tracking-wide transition-colors whitespace-nowrap ${
                          resultsSubView === 'standings'
                            ? 'bg-amber-400 text-zinc-950'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Classificação &amp; Performance
                      </button>
                    </div>
                  </div>
                  {selectedEvent && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_results`}
                        onClick={() => void runOfficialExport('results', selectedEvent)}
                        className="min-h-[36px] px-3 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase flex items-center gap-1 whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>PDF Resultados</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_roadbook`}
                        onClick={() => void runOfficialExport('roadbook', selectedEvent)}
                        className="min-h-[36px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-amber-300" />
                        <span>PDF Bordo</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_pitstop`}
                        onClick={() => void runOfficialExport('pitstop', selectedEvent)}
                        className="min-h-[36px] px-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-bold text-emerald-400 flex items-center gap-1 whitespace-nowrap"
                      >
                        <Package className="w-3.5 h-3.5" />
                        <span>.pitstop</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {selectedEvent ? (
                resultsSubView === 'dataloggers' ? (
                  <div className="flex-1 overflow-y-auto p-3 sm:p-5">
                    <div className="mx-auto w-full max-w-6xl space-y-4">
                      {eventDataloggers.length === 0 ? (
                        <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] text-center space-y-1.5">
                          <Smartphone className="w-7 h-7 mx-auto text-[var(--text-secondary)] opacity-70" />
                          <p className="text-sm font-bold text-[var(--text-primary)]">
                            Nenhum datalogger recebido para este evento ainda.
                          </p>
                          <p className="text-xs text-[var(--text-secondary)]">
                            Assim que as duplas finalizarem a prova no cockpit, os logs GNSS aparecem agrupados por categoria aqui.
                          </p>
                        </div>
                      ) : (
                        resolveEventCategories(
                          selectedEvent,
                          eventDataloggers.map((d) => d.category)
                        ).map((cat, catIdx) => {
                          const catSubs = eventDataloggers
                            .filter((d) => d.category === cat)
                            .sort((a, b) => a.totalPoints - b.totalPoints);
                          if (catSubs.length === 0) return null;
                          const meta = getCategoryGroupMeta(cat, catIdx);
                          return (
                            <section
                              key={cat}
                              className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] overflow-hidden"
                            >
                              <div
                                className={`px-3.5 py-2.5 border-b flex items-center justify-between ${meta.headerClass}`}
                              >
                                <div className="flex items-center gap-2">
                                  <Award className="w-4 h-4 shrink-0" />
                                  <span className="text-xs font-black uppercase tracking-wider">
                                    Categoria {meta.label}
                                  </span>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tabular-nums ${meta.badgeClass}`}
                                >
                                  {catSubs.length} {catSubs.length === 1 ? 'datalogger' : 'dataloggers'}
                                </span>
                              </div>
                              <div className="divide-y divide-[var(--border-color)]">
                                {catSubs.map((sub, idx) => (
                                  <div
                                    key={sub.id}
                                    className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/45 transition-colors"
                                  >
                                    <div className="min-w-0 space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-black font-mono tabular-nums text-amber-300">
                                          #{sub.carNumber}
                                        </span>
                                        <span className="text-xs font-black text-[var(--text-secondary)] tabular-nums">
                                          {idx + 1}º prov.
                                        </span>
                                        <span className="text-sm font-black text-[var(--text-primary)] truncate">
                                          {sub.pilotName} / {sub.navigatorName}
                                        </span>
                                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-xs font-black font-mono tabular-nums text-emerald-400">
                                          Total: {Math.round(sub.totalPoints).toLocaleString('pt-BR')} pts
                                        </span>
                                      </div>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                                        <div className="flex items-center gap-1.5 tabular-nums">
                                          <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                          <span className="font-semibold text-[var(--text-primary)]">Criado:</span>
                                          <span>{formatAuditTimestamp(sub.createdAtIso || sub.submittedAtIso)}</span>
                                        </div>
                                        <div className="flex items-center gap-1.5 tabular-nums">
                                          <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                          <span className="font-semibold text-[var(--text-primary)]">Atualizado:</span>
                                          <span>{formatAuditTimestamp(sub.updatedAtIso || sub.submittedAtIso)}</span>
                                        </div>
                                        <div className="flex items-center gap-1.5 tabular-nums">
                                          <CheckCircle2
                                            className={`w-3.5 h-3.5 shrink-0 ${
                                              sub.syncedToServer ? 'text-emerald-400' : 'text-amber-300'
                                            }`}
                                          />
                                          <span className="font-semibold text-[var(--text-primary)]">Sincronizado:</span>
                                          <span>
                                            {sub.syncedToServer ? 'Sim' : 'Pendente'} ({sub.trackPointsCount} pts)
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1.5 truncate">
                                          <Smartphone className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                                          <span className="font-semibold text-[var(--text-primary)]">Aparelho:</span>
                                          <span className="truncate">{sub.deviceLabel || 'PitStop App GNSS'}</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="shrink-0 flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setFocusedPerfTeamId(sub.teamId);
                                          setResultsSubView('standings');
                                        }}
                                        className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase tracking-wide flex items-center gap-1.5 whitespace-nowrap shadow-sm hover:bg-amber-300 transition-colors"
                                      >
                                        <MapPin className="w-3.5 h-3.5" />
                                        <span>Performance + Mapa</span>
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </section>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0">
                    <PostRaceResultsView
                      key={`${selectedEvent.id}_${focusedPerfTeamId || 'all'}`}
                      event={selectedEvent}
                      dataloggers={dataloggers}
                      userEmail=""
                      isOrganizerMode
                      canAuditAllTeams
                      initialSubTab={focusedPerfTeamId ? 'performance' : 'resultados'}
                      initialTeamId={focusedPerfTeamId}
                    />
                  </div>
                )
              ) : (
                <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                  Nenhum evento cadastrado.
                </div>
              )}
            </div>
          )}

          {activeSection === 'documents' && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto w-full max-w-5xl space-y-4">
                {selectedEvent ? (
                  <>
                    <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                          Central Oficial de Documentos &amp; Arquivos
                        </div>
                        <h2 className="text-base sm:text-lg font-black text-[var(--text-primary)] truncate">
                          {selectedEvent.name}
                        </h2>
                        <p className="text-xs text-[var(--text-secondary)] font-mono tabular-nums mt-0.5">
                          {selectedEvent.roadbook?.tulipas.length || 0} tulipas ·{' '}
                          {confirmedTeams.length} duplas confirmadas ·{' '}
                          {eventDataloggers.length} dataloggers
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_roadbook`}
                        onClick={() => void runOfficialExport('roadbook', selectedEvent)}
                        className="p-4 rounded-2xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-amber-400/35 text-left flex flex-col justify-between gap-3 transition min-h-[144px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                            <FileSpreadsheet className="w-5 h-5 text-amber-300" />
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-amber-400/15 text-amber-300 text-[10px] font-black uppercase">
                            PDF Oficial
                          </span>
                        </div>
                        <div>
                          <div className="text-sm font-black text-[var(--text-primary)]">
                            PDF — Livro de Bordo Oficial
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-1">
                            Planilha completa com tulipas, distâncias, médias A/B/C, tempos ideais e observações.
                          </div>
                        </div>
                        <div className="text-xs font-black uppercase text-amber-300 flex items-center gap-1.5">
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {exportingKind === `${selectedEvent.id}_roadbook`
                              ? 'Gerando PDF...'
                              : 'Baixar / Imprimir'}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_startlist`}
                        onClick={() => void runOfficialExport('startlist', selectedEvent)}
                        className="p-4 rounded-2xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-sky-400/35 text-left flex flex-col justify-between gap-3 transition min-h-[144px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/40 flex items-center justify-center shrink-0">
                            <Clock className="w-5 h-5 text-sky-400" />
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 text-[10px] font-black uppercase">
                            PDF Oficial
                          </span>
                        </div>
                        <div>
                          <div className="text-sm font-black text-[var(--text-primary)]">
                            PDF — Ordem de Largada Oficial
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-1">
                            Relação oficial agrupada por categoria com horários de largada, carros e duplas.
                          </div>
                        </div>
                        <div className="text-xs font-black uppercase text-sky-400 flex items-center gap-1.5">
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {exportingKind === `${selectedEvent.id}_startlist`
                              ? 'Gerando PDF...'
                              : 'Baixar / Imprimir'}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_entrants`}
                        onClick={() => void runOfficialExport('entrants', selectedEvent)}
                        className="p-4 rounded-2xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-violet-400/35 text-left flex flex-col justify-between gap-3 transition min-h-[144px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/40 flex items-center justify-center shrink-0">
                            <Users className="w-5 h-5 text-violet-300" />
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-300 text-[10px] font-black uppercase">
                            PDF Oficial
                          </span>
                        </div>
                        <div>
                          <div className="text-sm font-black text-[var(--text-primary)]">
                            PDF — Lista Geral de Inscritos
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-1">
                            Listagem completa das duplas confirmadas e pendentes com categoria, veículo e contatos.
                          </div>
                        </div>
                        <div className="text-xs font-black uppercase text-violet-300 flex items-center gap-1.5">
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {exportingKind === `${selectedEvent.id}_entrants`
                              ? 'Gerando PDF...'
                              : 'Baixar / Imprimir'}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_results`}
                        onClick={() => void runOfficialExport('results', selectedEvent)}
                        className="p-4 rounded-2xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-rose-500/35 text-left flex flex-col justify-between gap-3 transition min-h-[144px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center shrink-0">
                            <Trophy className="w-5 h-5 text-rose-400" />
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-300 text-[10px] font-black uppercase">
                            PDF Oficial
                          </span>
                        </div>
                        <div>
                          <div className="text-sm font-black text-[var(--text-primary)]">
                            PDF — Resultados &amp; Classificação Oficial
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-1">
                            Classificação final por categoria com totais por etapa, descartes CBA e pontos perdidos.
                          </div>
                        </div>
                        <div className="text-xs font-black uppercase text-rose-400 flex items-center gap-1.5">
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {exportingKind === `${selectedEvent.id}_results`
                              ? 'Gerando PDF...'
                              : 'Baixar / Imprimir'}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={exportingKind === `${selectedEvent.id}_pitstop`}
                        onClick={() => void runOfficialExport('pitstop', selectedEvent)}
                        className="p-4 rounded-2xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-emerald-500/40 text-left flex flex-col justify-between gap-3 transition min-h-[144px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
                            <Package className="w-5 h-5 text-emerald-400" />
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 text-[10px] font-black uppercase">
                            Pacote Digital
                          </span>
                        </div>
                        <div>
                          <div className="text-sm font-black text-[var(--text-primary)]">
                            Exportar Arquivo Digital (.pitstop)
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-1">
                            Pacote offline completo da prova (planilha, traçado GPS, PCs e duplas) para distribuir.
                          </div>
                        </div>
                        <div className="text-xs font-black uppercase text-emerald-400 flex items-center gap-1.5">
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {exportingKind === `${selectedEvent.id}_pitstop`
                              ? 'Exportando...'
                              : 'Exportar .pitstop'}
                          </span>
                        </div>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                    Selecione ou crie um evento para baixar os documentos oficiais.
                  </div>
                )}
              </div>
            </div>
          )}

          {activeSection === 'creators' && isSuperAdmin && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="mx-auto w-full max-w-5xl space-y-4">
                <form
                  onSubmit={handleAddCreatorSubmit}
                  className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5"
                >
                  <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
                    Autorizar Criador de Pista por E-mail (Super Admin)
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    Usuários autorizados aqui verão o botão <strong>Organizador</strong> na tela
                    Pré-Largada quando entrarem com este e-mail, podendo levantar e auditar apenas
                    seus próprios eventos.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={creatorEmailInput}
                      onChange={(e) => setCreatorEmailInput(e.target.value)}
                      placeholder="organizador@clube.com.br"
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                    />
                    <button
                      type="submit"
                      disabled={savingCreator}
                      className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-black uppercase text-white shrink-0"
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
                          <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {email}
                          </div>
                          <div className="text-[10px] text-emerald-400 font-bold uppercase">
                            Organizador Autorizado
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onRemoveOrganizer(email)}
                          className="min-h-[36px] px-2.5 rounded-lg bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-bold text-rose-400"
                          title="Revogar permissão"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal Limpo: + Novo Evento / Editar Evento */}
      {showEventModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        >
          <form
            onSubmit={handleSaveEventForm}
            className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
              <h3 className="text-sm font-black uppercase text-amber-300">
                {editingEventId ? 'Editar Informações do Evento' : 'Novo Evento de Regularidade'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEventModal(false)}
                className="p-1.5 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Nome do Evento
                </label>
                <input
                  type="text"
                  required
                  value={evtName}
                  onChange={(e) => setEvtName(e.target.value)}
                  placeholder="Ex: Copa Sul de Regularidade 2026"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    value={evtDate}
                    onChange={(e) => setEvtDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Cidade / Região
                  </label>
                  <input
                    type="text"
                    value={evtLocation}
                    onChange={(e) => setEvtLocation(e.target.value)}
                    placeholder="Ex: Erechim · RS"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {!editingEventId && (
                <div className="pt-2 border-t border-[var(--border-color)] space-y-2">
                  <label className="w-full min-h-[48px] px-3 py-2.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-dashed border-amber-400/50 text-xs font-extrabold text-amber-300 flex items-center justify-center gap-2 cursor-pointer text-center">
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>
                      {importingEvtFile
                        ? 'Lendo arquivo da prova...'
                        : 'Importar Traçado / Prova (.KMZ, .KML, .GPX, .NBP, .TPL, .PITSTOP)'}
                    </span>
                    <input
                      type="file"
                      accept=".pitstop,.tpl,.nbp,.kmz,.kml,.gpx,.geojson,.json,.zip,.txt,.csv,.xml"
                      className="hidden"
                      disabled={importingEvtFile}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.currentTarget.value = '';
                        if (f) void handleImportNewEventFile(f);
                      }}
                    />
                  </label>
                  {importedEvtPayload && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-[11px] font-bold text-emerald-300 flex items-center justify-between gap-2">
                      <span className="truncate">{importedEvtPayload.label}</span>
                      <button
                        type="button"
                        onClick={() => setImportedEvtPayload(null)}
                        className="text-emerald-200 hover:text-white shrink-0"
                        title="Limpar arquivo importado"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {importEvtError && (
                    <div className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-[11px] font-bold text-rose-300">
                      {importEvtError}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="px-4 py-3 border-t border-[var(--border-color)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEventModal(false)}
                className="min-h-[42px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingEvt}
                className="min-h-[42px] px-4 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white"
              >
                {editingEventId ? 'Salvar Alterações' : 'Criar Evento'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
