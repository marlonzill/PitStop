import type {
  DataloggerSubmission,
  EventCheckPoint,
  ParsedRoadbook,
  RallyCategory,
  RallyEvent,
  RoadbookTulipa,
  TeamMemberRole,
  TeamRegistration,
} from '../types/rally';
import { resolveApiBaseUrl } from './baseApi';
import { computeSurveyPcIdealTimeMs } from './dataloggerEngine';
import { idbKvGet, idbKvSet } from './idbCache';
import { recalculateRoadbookMultiSpeeds, roadbookSupportsAbcSpeeds } from './rallyEngine';

const EVENTS_KEY = 'pitstop_rally_events_v1';
const DATALOGGERS_KEY = 'pitstop_rally_dataloggers_v1';
const ACTIVE_EMAIL_KEY = 'pitstop_competitor_email_v1';
const ACTIVE_EVENT_ID_KEY = 'pitstop_active_event_id_v1';
const OFFLINE_CACHE_KEY = 'pitstop_offline_event_ids_v1';
const ORGANIZERS_KEY = 'pitstop_authorized_organizers_v1';

const EVENTS_UPDATED_EVENT = 'pitstop:rally-events-updated';

export interface IdentifiedCrewContext {
  event: RallyEvent;
  team: TeamRegistration;
  role: Exclude<TeamMemberRole, 'free'>;
  email: string;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function getSavedCompetitorEmail(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(ACTIVE_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

export function saveCompetitorEmail(email: string): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeEmail(email);
    if (normalized) {
      window.localStorage.setItem(ACTIVE_EMAIL_KEY, normalized);
    } else {
      window.localStorage.removeItem(ACTIVE_EMAIL_KEY);
    }
    window.dispatchEvent(new CustomEvent(EVENTS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function getSelectedEventId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(ACTIVE_EVENT_ID_KEY) || '';
  } catch {
    return '';
  }
}

export function setSelectedEventId(eventId: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (eventId) {
      window.localStorage.setItem(ACTIVE_EVENT_ID_KEY, eventId);
    } else {
      window.localStorage.removeItem(ACTIVE_EVENT_ID_KEY);
    }
    window.dispatchEvent(new CustomEvent(EVENTS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

function buildDemoRoadbook(): ParsedRoadbook {
  const rawTulipas: RoadbookTulipa[] = [
    {
      tulipa: 1,
      totalKm: 0.0,
      displayKm: 0.0,
      resetsOdometer: true,
      interKm: 0.0,
      lat: -27.6341,
      lon: -52.2738,
      cap: 325,
      idealTimeStr: '00:00:00.00',
      idealTimeMs: 0,
      type: 'D',
      section: 1,
      speedMode: 'abc',
      avgSpeedKmh: 40,
      avgSpeedKmhA: 40,
      avgSpeedKmhB: 36,
      avgSpeedKmhC: 32,
      tulipaIcon: 'start',
      tulipaComposition: {
        baseSymbol: 'start',
        stamps: [{ id: 's1', iconId: 'portico', x: 32, y: 20, scale: 0.95, rotation: 0 }],
      },
      notes: 'PÓRTICO DE LARGADA ERECHIM — ZERAR ODÔMETRO (DESLOCAMENTO)',
    },
    {
      tulipa: 2,
      totalKm: 0.65,
      displayKm: 0.65,
      isCalibrationMark: true,
      interKm: 0.65,
      lat: -27.6295,
      lon: -52.2775,
      cap: 332,
      idealTimeStr: '00:00:58.50',
      idealTimeMs: 58_500,
      type: 'V',
      section: 1,
      speedMode: 'abc',
      avgSpeedKmh: 48,
      avgSpeedKmhA: 48,
      avgSpeedKmhB: 42,
      avgSpeedKmhC: 36,
      tulipaIcon: 'right',
      tulipaComposition: {
        baseSymbol: 'right',
        stamps: [
          { id: 's2a', iconId: 'sign', x: 14, y: 45, scale: 0.9, rotation: 0 },
          { id: 's2b', iconId: 'pole_trafo', x: 50, y: 17, scale: 0.9, rotation: 0 },
        ],
      },
      notes: 'MARCA DE AFERIÇÃO / POSTE C/ TRAFO — INÍCIO PROVA 1',
    },
    {
      tulipa: 3,
      totalKm: 1.45,
      displayKm: 1.45,
      interKm: 0.8,
      lat: -27.6242,
      lon: -52.2819,
      cap: 318,
      idealTimeStr: '00:01:58.50',
      idealTimeMs: 118_500,
      type: 'V',
      section: 1,
      speedMode: 'abc',
      avgSpeedKmh: 54,
      avgSpeedKmhA: 54,
      avgSpeedKmhB: 46,
      avgSpeedKmhC: 40,
      dangerLevel: 1,
      tulipaIcon: 'bridge',
      tulipaComposition: {
        baseSymbol: 'bridge',
        stamps: [
          { id: 's3a', iconId: 'araucaria', x: 13, y: 22, scale: 0.95, rotation: 0 },
          { id: 's3b', iconId: 'bus_stop', x: 51, y: 44, scale: 0.85, rotation: 0 },
        ],
      },
      notes: 'PONTE ESTREITA APÓS ARAUCÁRIA — LOMBADA NA SAÍDA',
    },
    {
      tulipa: 4,
      totalKm: 2.35,
      displayKm: 2.35,
      interKm: 0.9,
      lat: -27.6178,
      lon: -52.2874,
      cap: 310,
      idealTimeStr: '00:02:58.50',
      idealTimeMs: 178_500,
      type: 'V',
      section: 1,
      speedMode: 'abc',
      avgSpeedKmh: 45,
      avgSpeedKmhA: 45,
      avgSpeedKmhB: 40,
      avgSpeedKmhC: 35,
      dangerLevel: 2,
      tulipaIcon: 'fork_left',
      tulipaComposition: {
        baseSymbol: 'fork_left',
        stamps: [
          { id: 's4a', iconId: 'cemetery', x: 50, y: 22, scale: 0.95, rotation: 0 },
          { id: 's4b', iconId: 'rocks_curve', x: 14, y: 18, scale: 0.9, rotation: 0 },
        ],
      },
      notes: 'BIFURCAÇÃO ESQ. AO LADO DO CEMITÉRIO — PEDRAS SOLTAS NA CURVA',
    },
    {
      tulipa: 5,
      totalKm: 3.1,
      displayKm: 3.1,
      resetsOdometer: true,
      interKm: 0.75,
      lat: -27.6122,
      lon: -52.2921,
      cap: 322,
      idealTimeStr: '00:03:58.50',
      idealTimeMs: 238_500,
      type: 'N',
      section: 2,
      speedMode: 'abc',
      avgSpeedKmh: 0,
      avgSpeedKmhA: 0,
      avgSpeedKmhB: 0,
      avgSpeedKmhC: 0,
      tdnMs: 90_000,
      tulipaIcon: 'neutral',
      tulipaComposition: {
        baseSymbol: 'neutral',
        stamps: [{ id: 's5a', iconId: 'church', x: 52, y: 16, scale: 0.85, rotation: 0 }],
      },
      notes: 'NEUTRO 01:30 — CAPELA LINHA GAURAMA / ZERAR PARCIAL',
    },
    {
      tulipa: 6,
      totalKm: 3.1,
      displayKm: 0.0,
      interKm: 0.0,
      lat: -27.6122,
      lon: -52.2921,
      cap: 325,
      idealTimeStr: '00:05:28.50',
      idealTimeMs: 328_500,
      type: 'V',
      section: 3,
      speedMode: 'abc',
      avgSpeedKmh: 52,
      avgSpeedKmhA: 52,
      avgSpeedKmhB: 46,
      avgSpeedKmhC: 40,
      tulipaIcon: 'straight',
      tulipaComposition: {
        baseSymbol: 'straight',
        stamps: [{ id: 's6a', iconId: 'speed_60', x: 50, y: 32, scale: 0.9, rotation: 0 }],
      },
      notes: 'RELARGADA PROVA 2 SENTIDO GAURAMA — SEGUIR PRINCIPAL',
    },
    {
      tulipa: 7,
      totalKm: 4.15,
      displayKm: 1.05,
      interKm: 1.05,
      lat: -27.6041,
      lon: -52.2988,
      cap: 305,
      idealTimeStr: '00:06:41.19',
      idealTimeMs: 401_192,
      type: 'V',
      section: 3,
      speedMode: 'abc',
      avgSpeedKmh: 48,
      avgSpeedKmhA: 48,
      avgSpeedKmhB: 42,
      avgSpeedKmhC: 36,
      dangerLevel: 3,
      tulipaIcon: 'cattle_guard',
      tulipaComposition: {
        baseSymbol: 'cattle_guard',
        stamps: [
          { id: 's7a', iconId: 'speed_bump', x: 32, y: 46, scale: 0.85, rotation: 0 },
          { id: 's7b', iconId: 'silo', x: 14, y: 18, scale: 0.9, rotation: 0 },
        ],
      },
      notes: 'MATA-BURRO + LOMBADA FORTE JUNTO AO SILO — ATENÇÃO MÁXIMA',
    },
    {
      tulipa: 8,
      totalKm: 5.1,
      displayKm: 2.0,
      interKm: 0.95,
      lat: -27.5962,
      lon: -52.3046,
      cap: 330,
      idealTimeStr: '00:07:52.44',
      idealTimeMs: 472_442,
      type: 'V',
      section: 4,
      speedMode: 'abc',
      avgSpeedKmh: 56,
      avgSpeedKmhA: 56,
      avgSpeedKmhB: 48,
      avgSpeedKmhC: 42,
      tulipaIcon: 'slight_right',
      tulipaComposition: {
        baseSymbol: 'slight_right',
        stamps: [{ id: 's8a', iconId: 'shed', x: 15, y: 44, scale: 0.9, rotation: 0 }],
      },
      notes: 'PROVA 3 — TRECHO RÁPIDO APÓS GALPÃO DE MÁQUINAS',
    },
    {
      tulipa: 9,
      totalKm: 6.1,
      displayKm: 3.0,
      interKm: 1.0,
      lat: -27.5885,
      lon: -52.3102,
      cap: 320,
      idealTimeStr: '00:08:56.73',
      idealTimeMs: 536_728,
      type: 'V',
      section: 4,
      speedMode: 'abc',
      avgSpeedKmh: 56,
      avgSpeedKmhA: 56,
      avgSpeedKmhB: 48,
      avgSpeedKmhC: 42,
      tulipaIcon: 'finish',
      tulipaComposition: {
        baseSymbol: 'finish',
        stamps: [{ id: 's9a', iconId: 'portico', x: 38, y: 46, scale: 0.9, rotation: 0 }],
      },
      notes: 'FIM DE PROVA 3 — CHEGADA PRAÇA GAURAMA / RS',
    },
  ];

  const tulipas = recalculateRoadbookMultiSpeeds(rawTulipas, 'abc');
  return {
    id: 'rb_pitstop_erechim_gaurama_2026',
    eventName: 'Copa PitStop Regularidade — Erechim / Gaurama (RS)',
    fileName: 'erechim_gaurama_2026.nbp',
    sourceFormat: 'SURVEY',
    speedMode: 'abc',
    tulipas,
    countV: tulipas.filter((t) => t.type === 'V').length,
    countD: tulipas.filter((t) => t.type === 'D').length,
    countN: tulipas.filter((t) => t.type === 'N').length,
    totalKm: 6.1,
  };
}

export function buildSeedEvents(): RallyEvent[] {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}-${mm}-${dd}`;
  const nowIso = today.toISOString();

  const demoRoadbook = buildDemoRoadbook();
  const rbTulipas = demoRoadbook.tulipas;
  const pcSpecs: Array<{
    id: string;
    number: number;
    stageName: string;
    km: number;
    lat: number;
    lon: number;
    discardable?: boolean;
  }> = [
    { id: 'pc1', number: 1, stageName: 'Prova 1', km: 0.65, lat: -27.6295, lon: -52.2775 },
    { id: 'pc2', number: 2, stageName: 'Prova 1', km: 1.45, lat: -27.6242, lon: -52.2819 },
    { id: 'pc3', number: 3, stageName: 'Prova 1', km: 2.35, lat: -27.6178, lon: -52.2874, discardable: true },
    { id: 'pc4', number: 4, stageName: 'Prova 2', km: 3.65, lat: -27.608, lon: -52.2956 },
    { id: 'pc5', number: 5, stageName: 'Prova 2', km: 4.15, lat: -27.6041, lon: -52.2988 },
    { id: 'pc6', number: 6, stageName: 'Prova 2', km: 4.65, lat: -27.6, lon: -52.3019 },
    { id: 'pc7', number: 7, stageName: 'Prova 3', km: 5.1, lat: -27.5962, lon: -52.3046 },
    { id: 'pc8', number: 8, stageName: 'Prova 3', km: 5.6, lat: -27.5924, lon: -52.3074 },
    { id: 'pc9', number: 9, stageName: 'Prova 3', km: 6.1, lat: -27.5885, lon: -52.3102 },
  ];

  const pcs: EventCheckPoint[] = pcSpecs.map((spec) => ({
    ...spec,
    radiusM: 15,
    idealTimeMs: computeSurveyPcIdealTimeMs(rbTulipas, spec.km, 'A'),
  }));

  const teams: TeamRegistration[] = [
    {
      teamId: 'PS-101',
      eventId: 'evt_pitstop_copa_2026',
      carNumber: '101',
      category: 'Graduado',
      vehicle: 'Troller T4 3.2',
      pilotName: 'Carlos Eduardo',
      pilotEmail: 'piloto@pitstop.com',
      navigatorName: 'Marlon Zill',
      navigatorEmail: 'marlon@infoviasistemas.com.br',
      startTime: '09:00:00',
    },
    {
      teamId: 'PS-102',
      eventId: 'evt_pitstop_copa_2026',
      carNumber: '102',
      category: 'Graduado',
      vehicle: 'Mitsubishi Pajero TR4',
      pilotName: 'Rafael Nogueira',
      pilotEmail: 'rafael@rally.com',
      navigatorName: 'Lucas Andrade',
      navigatorEmail: 'lucas@rally.com',
      startTime: '09:01:00',
    },
    {
      teamId: 'PS-205',
      eventId: 'evt_pitstop_copa_2026',
      carNumber: '205',
      category: '4x4',
      vehicle: 'Suzuki Jimny Sierra',
      pilotName: 'Fernanda Prado',
      pilotEmail: 'fernanda@4x4.com',
      navigatorName: 'Bruno Vasconcelos',
      navigatorEmail: 'bruno@4x4.com',
      startTime: '09:02:00',
    },
    {
      teamId: 'PS-310',
      eventId: 'evt_pitstop_copa_2026',
      carNumber: '310',
      category: 'Turismo',
      vehicle: 'VW Saveiro Cross',
      pilotName: 'Marcelo Teixeira',
      pilotEmail: 'marcelo@turismo.com',
      navigatorName: 'Juliana Costa',
      navigatorEmail: 'juliana@turismo.com',
      startTime: '09:03:00',
    },
    {
      teamId: 'PS-408',
      eventId: 'evt_pitstop_copa_2026',
      carNumber: '408',
      category: 'Novatos',
      vehicle: 'Fiat Strada Ranch',
      pilotName: 'Thiago Ribeiro',
      pilotEmail: 'thiago@novatos.com',
      navigatorName: 'Camila Duarte',
      navigatorEmail: 'camila@novatos.com',
      startTime: '09:04:00',
    },
  ];

  const officialTrack = [
    { lat: -27.6341, lon: -52.2738, km: 0.0, speedKmh: 40 },
    { lat: -27.6318, lon: -52.2756, km: 0.32, speedKmh: 40 },
    { lat: -27.6295, lon: -52.2775, km: 0.65, speedKmh: 48 },
    { lat: -27.6269, lon: -52.2797, km: 1.05, speedKmh: 48 },
    { lat: -27.6242, lon: -52.2819, km: 1.45, speedKmh: 54 },
    { lat: -27.621, lon: -52.2846, km: 1.9, speedKmh: 54 },
    { lat: -27.6178, lon: -52.2874, km: 2.35, speedKmh: 45 },
    { lat: -27.615, lon: -52.2898, km: 2.72, speedKmh: 45 },
    { lat: -27.6122, lon: -52.2921, km: 3.1, speedKmh: 52 },
    { lat: -27.608, lon: -52.2956, km: 3.65, speedKmh: 52 },
    { lat: -27.6041, lon: -52.2988, km: 4.15, speedKmh: 48 },
    { lat: -27.6, lon: -52.3019, km: 4.65, speedKmh: 48 },
    { lat: -27.5962, lon: -52.3046, km: 5.1, speedKmh: 56 },
    { lat: -27.5924, lon: -52.3074, km: 5.6, speedKmh: 56 },
    { lat: -27.5885, lon: -52.3102, km: 6.1, speedKmh: 56 },
  ];

  return [
    {
      id: 'evt_pitstop_copa_2026',
      name: 'Copa PitStop Regularidade — Erechim / Gaurama',
      date: dateStr,
      location: 'Erechim / Gaurama · RS',
      createdByEmail: 'marlon@infoviasistemas.com.br',
      defaultSpeedMode: 'abc',
      roadbookId: demoRoadbook.id,
      roadbook: demoRoadbook,
      officialTrack,
      pcs,
      teams,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      offlineCachedAtIso: nowIso,
    },
  ];
}

function buildSeedSubmissions(events: RallyEvent[]): DataloggerSubmission[] {
  const evt = events[0];
  if (!evt) return [];

  const rbTulipas = evt.roadbook?.tulipas || [];
  const mkRow = (
    pc: EventCheckPoint,
    teamCategory: RallyCategory,
    diffSec: number,
    discarded = false,
    speedOffset = 0
  ): DataloggerSubmission['pcPassages'][number] => {
    const absPts = Math.round(Math.abs(diffSec) * 10);
    const signedPoints = diffSec === 0 ? 0 : diffSec > 0 ? absPts : -absPts;
    const tier = teamCategory === 'Turismo' ? 'B' : teamCategory === 'Novatos' ? 'C' : 'A';
    const tierIdealMs =
      rbTulipas.length > 0 ? computeSurveyPcIdealTimeMs(rbTulipas, pc.km, tier) : pc.idealTimeMs;
    const totalMs = 9 * 3600_000 + tierIdealMs;
    const passMs = totalMs + Math.round(diffSec * 1000);
    const fmt = (ms: number) => {
      const sTot = Math.floor(ms / 1000);
      const hh = String(Math.floor(sTot / 3600) % 24).padStart(2, '0');
      const mm = String(Math.floor((sTot % 3600) / 60)).padStart(2, '0');
      const ss = String(sTot % 60).padStart(2, '0');
      const cc = String(Math.floor((ms % 1000) / 10)).padStart(2, '0');
      return `${hh}:${mm}:${ss}.${cc}`;
    };
    const baseSpd = pc.km < 1.4 ? 48 : pc.km < 3.1 ? 45 : pc.km < 5.0 ? 50 : 54;
    return {
      pcId: pc.id,
      pcNumber: pc.number,
      stageName: pc.stageName,
      km: pc.km,
      idealTimeMs: tierIdealMs,
      idealClockStr: fmt(totalMs),
      passageTimeMs: passMs,
      passageClockStr: fmt(passMs),
      diffSec,
      signedPoints,
      absPoints: absPts,
      discarded,
      status: 'PASSOU',
      minDistanceM: 2.1,
      speedKmh: Number((baseSpd + speedOffset - diffSec * 0.8).toFixed(1)),
    };
  };

  const baseTrack = evt.officialTrack || [];
  const buildTeamTrack = (diffs: number[], latJitter: number) => {
    const startTs = Date.now() - 600_000;
    return baseTrack.map((pt, idx) => {
      const diffIdx = Math.min(
        diffs.length - 1,
        Math.floor((idx / Math.max(1, baseTrack.length - 1)) * (diffs.length - 1))
      );
      const dSec = diffs[diffIdx] ?? 0.3;
      const offsetLon = Math.sin(idx * 0.9) * 0.00004 + latJitter;
      return {
        lat: Number((pt.lat + latJitter * 0.6).toFixed(6)),
        lon: Number((pt.lon + offsetLon).toFixed(6)),
        ts: startTs + Math.round(idx * 28_000 + dSec * 1000),
        odometerKm: pt.km,
        speedKmh: pt.speedKmh || 48,
        accuracyM: 2.4,
        deltaSec: dSec,
      };
    });
  };

  const makeTeamSub = (
    team: TeamRegistration,
    diffs: number[],
    discardIdx: number,
    jitter: number
  ): DataloggerSubmission => {
    const stageAccum: Record<string, number> = {};
    const pcPassages = evt.pcs.map((pc, idx) => {
      const diff = diffs[idx] ?? 0.4;
      const discarded = idx === discardIdx;
      const row = mkRow(pc, team.category, diff, discarded, jitter * 12000);
      const prev = stageAccum[pc.stageName] || 0;
      const eff = discarded ? 0 : row.absPoints;
      stageAccum[pc.stageName] = prev + eff;
      return {
        ...row,
        inPcPoints: row.absPoints,
        upToPcPoints: stageAccum[pc.stageName],
      };
    });
    const totalPoints = Object.values(stageAccum).reduce((acc, v) => acc + v, 0);
    const trackPoints = buildTeamTrack(diffs, jitter);
    return {
      id: `dl_${evt.id}_${team.teamId}`,
      eventId: evt.id,
      teamId: team.teamId,
      carNumber: team.carNumber,
      category: team.category,
      pilotName: team.pilotName,
      pilotEmail: team.pilotEmail,
      navigatorName: team.navigatorName,
      navigatorEmail: team.navigatorEmail,
      startTime: team.startTime,
      submittedAtIso: new Date().toISOString(),
      syncedToServer: true,
      trackPointsCount: trackPoints.length,
      trackPoints,
      pcPassages,
      stageTotals: stageAccum,
      totalPoints,
    };
  };

  const t101 = evt.teams[0];
  const t102 = evt.teams[1];
  const t205 = evt.teams[2];
  const t310 = evt.teams[3];
  const t408 = evt.teams[4];
  const subs: DataloggerSubmission[] = [];
  if (t101) subs.push(makeTeamSub(t101, [0.2, -0.1, 1.4, 0.0, 0.3, -0.2, 0.1, -0.3, 0.0], 2, 0.00001));
  if (t102) subs.push(makeTeamSub(t102, [0.5, -0.4, 2.2, 0.3, -0.6, 0.1, 0.4, -0.2, 0.3], 2, -0.00002));
  if (t205) subs.push(makeTeamSub(t205, [-0.3, 0.6, 1.8, -0.2, 0.4, 0.5, -0.1, 0.2, -0.3], 2, 0.00002));
  if (t310) subs.push(makeTeamSub(t310, [1.1, -0.8, 3.0, 0.6, -0.4, 0.9, -0.5, 0.7, 0.2], 2, -0.00003));
  if (t408) subs.push(makeTeamSub(t408, [1.8, 1.2, 4.1, -1.3, 0.9, 1.5, -0.8, 1.1, 0.6], 2, 0.00003));
  return subs;
}

export function loadLocalEvents(): RallyEvent[] {
  if (typeof window === 'undefined') return buildSeedEvents();
  try {
    const raw = window.localStorage.getItem(EVENTS_KEY);
    if (!raw) {
      const seed = buildSeedEvents();
      window.localStorage.setItem(EVENTS_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw) as RallyEvent[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const seed = buildSeedEvents();
      window.localStorage.setItem(EVENTS_KEY, JSON.stringify(seed));
      return seed;
    }

    // Migração segura do evento demo antigo (Morretes/Curitiba -> Erechim/Gaurama RS com Médias A/B/C)
    const demoIdx = parsed.findIndex((e) => e.id === 'evt_pitstop_copa_2026');
    if (demoIdx >= 0) {
      const existingDemo = parsed[demoIdx];
      const needsUpgrade =
        !existingDemo.location?.includes('Erechim') ||
        !roadbookSupportsAbcSpeeds(existingDemo.roadbook) ||
        !existingDemo.teams?.some((t) => Boolean(t.vehicle));
      if (needsUpgrade) {
        const freshDemo = buildSeedEvents()[0];
        const upgraded = parsed.map((e, i) => (i === demoIdx ? freshDemo : e));
        window.localStorage.setItem(EVENTS_KEY, JSON.stringify(upgraded));
        window.localStorage.setItem(DATALOGGERS_KEY, JSON.stringify(buildSeedSubmissions(upgraded)));
        return upgraded;
      }
    }

    return parsed;
  } catch {
    return buildSeedEvents();
  }
}

export function saveLocalEvents(events: RallyEvent[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EVENTS_KEY, JSON.stringify(events));
    idbKvSet(EVENTS_KEY, events).catch(() => {});
    window.dispatchEvent(new CustomEvent(EVENTS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function loadLocalDataloggers(): DataloggerSubmission[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DATALOGGERS_KEY);
    if (!raw) {
      const seedSubs = buildSeedSubmissions(loadLocalEvents());
      window.localStorage.setItem(DATALOGGERS_KEY, JSON.stringify(seedSubs));
      return seedSubs;
    }
    const parsed = JSON.parse(raw) as DataloggerSubmission[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalDataloggers(subs: DataloggerSubmission[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DATALOGGERS_KEY, JSON.stringify(subs));
    idbKvSet(DATALOGGERS_KEY, subs).catch(() => {});
    window.dispatchEvent(new CustomEvent(EVENTS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function loadAuthorizedOrganizers(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ORGANIZERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.map((item) => normalizeEmail(String(item || ''))).filter(Boolean))
    );
  } catch {
    return [];
  }
}

export function saveAuthorizedOrganizers(emails: string[]): string[] {
  const clean = Array.from(new Set(emails.map((e) => normalizeEmail(e)).filter(Boolean))).sort();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ORGANIZERS_KEY, JSON.stringify(clean));
      idbKvSet(ORGANIZERS_KEY, clean).catch(() => {});
      window.dispatchEvent(new CustomEvent(EVENTS_UPDATED_EVENT));
    } catch {
      // ignore
    }
  }
  return clean;
}

export function isAuthorizedOrganizerEmail(email: string, organizers?: string[]): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const list = organizers || loadAuthorizedOrganizers();
  return list.includes(normalized);
}

export async function addAuthorizedOrganizerEmail(email: string): Promise<string[]> {
  const normalized = normalizeEmail(email);
  if (!normalized || !normalized.includes('@')) return loadAuthorizedOrganizers();
  let next = saveAuthorizedOrganizers([...loadAuthorizedOrganizers(), normalized]);
  try {
    const base = resolveApiBaseUrl();
    const res = await fetch(`${base}/api/regularity/organizers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalized }),
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = (await res.json()) as { organizers?: string[] };
      if (Array.isArray(data.organizers)) {
        next = saveAuthorizedOrganizers(data.organizers);
      }
    }
  } catch {
    // kept locally
  }
  return next;
}

export async function removeAuthorizedOrganizerEmail(email: string): Promise<string[]> {
  const normalized = normalizeEmail(email);
  let next = saveAuthorizedOrganizers(
    loadAuthorizedOrganizers().filter((item) => item !== normalized)
  );
  try {
    const base = resolveApiBaseUrl();
    const res = await fetch(
      `${base}/api/regularity/organizers/${encodeURIComponent(normalized)}`,
      {
        method: 'DELETE',
        signal: AbortSignal.timeout(4500),
      }
    );
    if (res.ok) {
      const data = (await res.json()) as { organizers?: string[] };
      if (Array.isArray(data.organizers)) {
        next = saveAuthorizedOrganizers(data.organizers);
      }
    }
  } catch {
    // kept locally
  }
  return next;
}

export async function hydrateEventsFromIdbAndServer(): Promise<{
  events: RallyEvent[];
  dataloggers: DataloggerSubmission[];
  organizers: string[];
}> {
  let events = loadLocalEvents();
  let dataloggers = loadLocalDataloggers();
  let organizers = loadAuthorizedOrganizers();

  try {
    const [idbEvts, idbSubs, idbOrgs] = await Promise.all([
      idbKvGet<RallyEvent[]>(EVENTS_KEY),
      idbKvGet<DataloggerSubmission[]>(DATALOGGERS_KEY),
      idbKvGet<string[]>(ORGANIZERS_KEY),
    ]);
    if (Array.isArray(idbEvts) && idbEvts.length > 0 && events.length === 0) {
      events = idbEvts;
      saveLocalEvents(events);
    }
    if (Array.isArray(idbSubs) && idbSubs.length > 0 && dataloggers.length === 0) {
      dataloggers = idbSubs;
      saveLocalDataloggers(dataloggers);
    }
    if (Array.isArray(idbOrgs) && idbOrgs.length > 0 && organizers.length === 0) {
      organizers = saveAuthorizedOrganizers(idbOrgs);
    }
  } catch {
    // ignore IDB errors offline
  }

  try {
    const base = resolveApiBaseUrl();
    const res = await fetch(`${base}/api/events`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        events?: RallyEvent[];
        dataloggers?: DataloggerSubmission[];
        organizers?: string[];
      };
      if (data.ok && Array.isArray(data.events) && data.events.length > 0) {
        const mergedMap = new Map<string, RallyEvent>();
        for (const e of events) mergedMap.set(e.id, e);
        for (const e of data.events) {
          const prev = mergedMap.get(e.id);
          mergedMap.set(e.id, {
            ...e,
            offlineCachedAtIso: prev?.offlineCachedAtIso,
          });
        }
        events = Array.from(mergedMap.values());
        saveLocalEvents(events);
      }
      if (data.ok && Array.isArray(data.dataloggers) && data.dataloggers.length > 0) {
        const subMap = new Map<string, DataloggerSubmission>();
        for (const d of dataloggers) subMap.set(`${d.eventId}::${d.teamId}`, d);
        for (const d of data.dataloggers) {
          const key = `${d.eventId}::${d.teamId}`;
          const existing = subMap.get(key);
          if (!existing || existing.syncedToServer) {
            subMap.set(key, { ...d, syncedToServer: true });
          }
        }
        dataloggers = Array.from(subMap.values());
        saveLocalDataloggers(dataloggers);
      }
      if (data.ok && Array.isArray(data.organizers)) {
        organizers = saveAuthorizedOrganizers(data.organizers);
      }
    }
  } catch {
    // offline fallback stays intact
  }

  return { events, dataloggers, organizers };
}

export async function upsertRallyEvent(event: RallyEvent): Promise<RallyEvent> {
  const stamped: RallyEvent = {
    ...event,
    updatedAtIso: new Date().toISOString(),
  };
  const current = loadLocalEvents();
  const idx = current.findIndex((e) => e.id === stamped.id);
  const next = idx >= 0 ? current.map((e, i) => (i === idx ? stamped : e)) : [stamped, ...current];
  saveLocalEvents(next);

  try {
    const base = resolveApiBaseUrl();
    await fetch(`${base}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stamped),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // kept locally even when offline
  }
  return stamped;
}

export async function deleteRallyEvent(eventId: string): Promise<RallyEvent[]> {
  const next = loadLocalEvents().filter((e) => e.id !== eventId);
  saveLocalEvents(next);
  const nextSubs = loadLocalDataloggers().filter((d) => d.eventId !== eventId);
  saveLocalDataloggers(nextSubs);

  try {
    const base = resolveApiBaseUrl();
    await fetch(`${base}/api/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // removed locally
  }
  return next;
}

export function markEventCachedOffline(eventId: string): RallyEvent[] {
  const nowIso = new Date().toISOString();
  const current = loadLocalEvents();
  const next = current.map((e) =>
    e.id === eventId ? { ...e, offlineCachedAtIso: nowIso } : e
  );
  saveLocalEvents(next);
  try {
    const rawIds = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    const ids = new Set<string>(rawIds ? (JSON.parse(rawIds) as string[]) : []);
    ids.add(eventId);
    window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore
  }
  return next;
}

export function isEventCachedOffline(event: RallyEvent | null | undefined): boolean {
  if (!event) return false;
  if (event.offlineCachedAtIso) return true;
  try {
    const rawIds = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!rawIds) return false;
    const ids = JSON.parse(rawIds) as string[];
    return Array.isArray(ids) && ids.includes(event.id);
  } catch {
    return false;
  }
}

export function identifyCrewByEmail(
  events: RallyEvent[],
  email: string,
  preferredEventId?: string
): IdentifiedCrewContext | null {
  const target = normalizeEmail(email);
  if (!target) return null;

  const orderedEvents = preferredEventId
    ? [...events].sort((a, b) => (a.id === preferredEventId ? -1 : b.id === preferredEventId ? 1 : 0))
    : events;

  for (const event of orderedEvents) {
    for (const team of event.teams || []) {
      const navEmail = normalizeEmail(team.navigatorEmail || '');
      const pilEmail = normalizeEmail(team.pilotEmail || '');
      if (navEmail === target) {
        return { event, team, role: 'navigator', email: target };
      }
      if (pilEmail === target) {
        return { event, team, role: 'pilot', email: target };
      }
    }
  }
  return null;
}

export async function submitDataloggerToEvent(
  submission: DataloggerSubmission
): Promise<DataloggerSubmission> {
  const localSubs = loadLocalDataloggers();
  const keyMatch = (d: DataloggerSubmission) =>
    d.eventId === submission.eventId && d.teamId === submission.teamId;

  let persisted: DataloggerSubmission = { ...submission, syncedToServer: false };

  try {
    const base = resolveApiBaseUrl();
    const res = await fetch(
      `${base}/api/events/${encodeURIComponent(submission.eventId)}/datalogger`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submission),
        signal: AbortSignal.timeout(6000),
      }
    );
    if (res.ok) {
      const data = (await res.json()) as { ok?: boolean; submission?: DataloggerSubmission };
      persisted = {
        ...(data.submission || submission),
        syncedToServer: true,
      };
    }
  } catch {
    // Keep offline pending sync
  }

  const idx = localSubs.findIndex(keyMatch);
  const next =
    idx >= 0 ? localSubs.map((d, i) => (i === idx ? persisted : d)) : [persisted, ...localSubs];
  saveLocalDataloggers(next);
  return persisted;
}

export async function syncPendingDataloggers(): Promise<DataloggerSubmission[]> {
  const all = loadLocalDataloggers();
  const pending = all.filter((d) => !d.syncedToServer);
  if (pending.length === 0) return all;

  const base = resolveApiBaseUrl();
  const updated = [...all];
  for (let i = 0; i < updated.length; i += 1) {
    const item = updated[i];
    if (item.syncedToServer) continue;
    try {
      const res = await fetch(
        `${base}/api/events/${encodeURIComponent(item.eventId)}/datalogger`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item),
          signal: AbortSignal.timeout(4500),
        }
      );
      if (res.ok) {
        updated[i] = { ...item, syncedToServer: true };
      }
    } catch {
      // keep pending
    }
  }
  saveLocalDataloggers(updated);
  return updated;
}

export function getDataloggerSyncStats(
  dataloggers: DataloggerSubmission[],
  eventId: string,
  teamId?: string
): { total: number; synced: number; pending: number } {
  const scoped = dataloggers.filter(
    (d) => d.eventId === eventId && (!teamId || d.teamId === teamId)
  );
  const synced = scoped.filter((d) => d.syncedToServer).length;
  return {
    total: scoped.length,
    synced,
    pending: Math.max(0, scoped.length - synced),
  };
}

export function subscribeRallyEventsUpdates(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => cb();
  window.addEventListener(EVENTS_UPDATED_EVENT, handler);
  return () => window.removeEventListener(EVENTS_UPDATED_EVENT, handler);
}

export const RALLY_CATEGORIES: RallyCategory[] = ['4x4', 'Graduado', 'Turismo', 'Novatos'];
