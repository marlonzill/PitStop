import type {
  DataloggerSubmission,
  EventCheckPoint,
  ParsedRoadbook,
  RallyCategory,
  RallyEvent,
  RoadbookTulipa,
  TeamMemberRole,
  TeamRegistration,
  TeamRegistrationStatus,
} from '../types/rally';
import { resolveApiBaseUrl } from './baseApi';
import {
  applyOfficialCbaDiscards,
  computeSurveyPcIdealTimeMs,
  normalizeDataloggerSubmissionCba,
} from './dataloggerEngine';
import { idbKvGet, idbKvSet } from './idbCache';
import {
  computeCbaTenthsPointsFromDeltaSec,
  DEFAULT_CATEGORY_SPEED_TIERS,
  getCategorySpeedTierForEvent,
  haversineMeters,
  recalculateRoadbookMultiSpeeds,
  roadbookSupportsAbcSpeeds,
} from './rallyEngine';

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

// Traçado real mapeado do Shakedown (Erechim / RS) em ordem [longitude, latitude]
const SHAKEDOWN_REAL_LON_LAT: [number, number][] = [
  [-52.3512, -27.67286],
  [-52.35249, -27.67231],
  [-52.35366, -27.67178],
  [-52.35439, -27.67149],
  [-52.3549, -27.67142],
  [-52.35562, -27.67137],
  [-52.35596, -27.67131],
  [-52.35678, -27.6711],
  [-52.35703, -27.67106],
  [-52.35764, -27.67106],
  [-52.35793, -27.67103],
  [-52.35913, -27.67084],
  [-52.35934, -27.67079],
  [-52.35941, -27.67075],
  [-52.35954, -27.67049],
  [-52.3596, -27.67043],
  [-52.3597, -27.67036],
  [-52.35992, -27.67028],
  [-52.36011, -27.67026],
  [-52.36033, -27.6703],
  [-52.36045, -27.67036],
  [-52.36082, -27.67066],
  [-52.36108, -27.67081],
  [-52.36125, -27.67087],
  [-52.36423, -27.67098],
  [-52.36499, -27.67097],
  [-52.365142, -27.670915],
  [-52.36524, -27.67088],
  [-52.36548, -27.67068],
  [-52.36612, -27.67022],
  [-52.3669, -27.66982],
  [-52.3673, -27.66954],
  [-52.36768, -27.66933],
  [-52.36803, -27.66918],
  [-52.36884, -27.66908],
  [-52.3699, -27.66909],
  [-52.37043, -27.66902],
  [-52.37073, -27.66909],
  [-52.37164, -27.66938],
  [-52.37242, -27.66959],
  [-52.37295, -27.66985],
  [-52.37357, -27.66999],
  [-52.37424, -27.67028],
  [-52.37446, -27.67041],
  [-52.37481, -27.67056],
  [-52.37535, -27.67086],
  [-52.37559, -27.67094],
  [-52.37623, -27.67103],
  [-52.37657, -27.67105],
  [-52.37892, -27.671062],
  [-52.38059, -27.67107],
  [-52.38074, -27.67108],
  [-52.38087, -27.67112],
  [-52.38067, -27.67149],
  [-52.38044, -27.67211],
  [-52.38002, -27.67264],
  [-52.37981, -27.673],
  [-52.37941, -27.6738],
  [-52.37903, -27.67445],
  [-52.37885, -27.67471],
  [-52.3787, -27.67486],
  [-52.37856, -27.67496],
  [-52.37815, -27.67516],
  [-52.37796, -27.67545],
  [-52.37775, -27.67586],
  [-52.37725, -27.67698],
  [-52.37651, -27.67908],
  [-52.37646, -27.67937],
  [-52.37633, -27.67959],
  [-52.37618, -27.67978],
  [-52.37595, -27.67992],
  [-52.37564, -27.67997],
  [-52.37511, -27.67998],
  [-52.37489, -27.68005],
  [-52.37468, -27.68016],
  [-52.37461, -27.68023],
  [-52.37457, -27.68031],
  [-52.37456, -27.6804],
];

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dl = toRad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

function buildShakedownTrackPoints(): Array<{ lat: number; lon: number; km: number; speedKmh: number }> {
  let accKm = 0;
  return SHAKEDOWN_REAL_LON_LAT.map(([lon, lat], idx) => {
    if (idx > 0) {
      const [prevLon, prevLat] = SHAKEDOWN_REAL_LON_LAT[idx - 1];
      accKm += haversineMeters(prevLat, prevLon, lat, lon) / 1000;
    }
    const speedKmh =
      accKm < 0.48
        ? 40
        : accKm < 1.05
          ? 48
          : accKm < 1.65
            ? 54
            : accKm < 2.2
              ? 45
              : accKm < 3.1
                ? 52
                : accKm < 3.75
                  ? 48
                  : 56;
    return {
      lat,
      lon,
      km: Number(accKm.toFixed(3)),
      speedKmh,
    };
  });
}

function sampleShakedownPointAtKm(
  track: Array<{ lat: number; lon: number; km: number; speedKmh: number }>,
  targetKm: number
): { lat: number; lon: number; km: number; cap: number } {
  if (track.length === 0) {
    return { lat: -27.67286, lon: -52.3512, km: 0, cap: 295 };
  }
  if (targetKm <= 0) {
    const p0 = track[0];
    const p1 = track[1] || p0;
    return { lat: p0.lat, lon: p0.lon, km: 0, cap: computeBearingDeg(p0.lat, p0.lon, p1.lat, p1.lon) };
  }
  const last = track[track.length - 1];
  if (targetKm >= last.km) {
    const prev = track[Math.max(0, track.length - 2)];
    return {
      lat: last.lat,
      lon: last.lon,
      km: Number(last.km.toFixed(3)),
      cap: computeBearingDeg(prev.lat, prev.lon, last.lat, last.lon),
    };
  }
  for (let i = 1; i < track.length; i += 1) {
    const a = track[i - 1];
    const b = track[i];
    if (b.km >= targetKm) {
      const span = Math.max(1e-6, b.km - a.km);
      const frac = Math.max(0, Math.min(1, (targetKm - a.km) / span));
      return {
        lat: Number((a.lat + (b.lat - a.lat) * frac).toFixed(6)),
        lon: Number((a.lon + (b.lon - a.lon) * frac).toFixed(6)),
        km: Number(targetKm.toFixed(3)),
        cap: computeBearingDeg(a.lat, a.lon, b.lat, b.lon),
      };
    }
  }
  return { lat: last.lat, lon: last.lon, km: last.km, cap: 270 };
}

function buildDemoRoadbook(
  shakedownTrack: Array<{ lat: number; lon: number; km: number; speedKmh: number }>
): ParsedRoadbook {
  const totalTrackKm = shakedownTrack[shakedownTrack.length - 1]?.km || 4.4;
  const p = (km: number) => sampleShakedownPointAtKm(shakedownTrack, km);
  const pt0 = p(0);
  const pt1 = p(0.48);
  const pt2 = p(1.05);
  const pt3 = p(1.65);
  const pt4 = p(2.2);
  const pt5 = p(2.2);
  const pt6 = p(3.1);
  const pt7 = p(3.75);
  const pt8 = p(totalTrackKm);

  const rawTulipas: RoadbookTulipa[] = [
    {
      tulipa: 1,
      totalKm: pt0.km,
      displayKm: 0.0,
      resetsOdometer: true,
      interKm: 0.0,
      lat: pt0.lat,
      lon: pt0.lon,
      cap: pt0.cap,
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
      notes: 'PÓRTICO LARGADA SHAKEDOWN ERECHIM — ZERAR ODÔMETRO (DESLOCAMENTO)',
    },
    {
      tulipa: 2,
      totalKm: pt1.km,
      displayKm: pt1.km,
      isCalibrationMark: true,
      interKm: pt1.km,
      lat: pt1.lat,
      lon: pt1.lon,
      cap: pt1.cap,
      idealTimeStr: '00:00:43.20',
      idealTimeMs: 43_200,
      type: 'V',
      section: 2,
      speedMode: 'abc',
      avgSpeedKmh: 48,
      avgSpeedKmhA: 48,
      avgSpeedKmhB: 42,
      avgSpeedKmhC: 36,
      tulipaIcon: 'straight',
      tulipaComposition: {
        baseSymbol: 'straight',
        stamps: [
          { id: 's2a', iconId: 'sign', x: 14, y: 45, scale: 0.9, rotation: 0 },
          { id: 's2b', iconId: 'pole_trafo', x: 50, y: 17, scale: 0.9, rotation: 0 },
        ],
      },
      notes: 'MARCA DE AFERIÇÃO / POSTE C/ TRAFO — INÍCIO PROVA 1',
    },
    {
      tulipa: 3,
      totalKm: pt2.km,
      displayKm: pt2.km,
      interKm: Number((pt2.km - pt1.km).toFixed(3)),
      lat: pt2.lat,
      lon: pt2.lon,
      cap: pt2.cap,
      idealTimeStr: '00:01:25.95',
      idealTimeMs: 85_950,
      type: 'V',
      section: 3,
      speedMode: 'abc',
      avgSpeedKmh: 54,
      avgSpeedKmhA: 54,
      avgSpeedKmhB: 46,
      avgSpeedKmhC: 40,
      dangerLevel: 1,
      tulipaIcon: 's_right',
      tulipaComposition: {
        baseSymbol: 's_right',
        stamps: [
          { id: 's3a', iconId: 'araucaria', x: 13, y: 22, scale: 0.95, rotation: 0 },
          { id: 's3b', iconId: 'bus_stop', x: 51, y: 44, scale: 0.85, rotation: 0 },
        ],
      },
      notes: 'CURVA EM S APÓS ARAUCÁRIA — ENTRADA TRECHO DE TERRA',
    },
    {
      tulipa: 4,
      totalKm: pt3.km,
      displayKm: pt3.km,
      interKm: Number((pt3.km - pt2.km).toFixed(3)),
      lat: pt3.lat,
      lon: pt3.lon,
      cap: pt3.cap,
      idealTimeStr: '00:02:05.95',
      idealTimeMs: 125_950,
      type: 'V',
      section: 4,
      speedMode: 'abc',
      avgSpeedKmh: 45,
      avgSpeedKmhA: 45,
      avgSpeedKmhB: 40,
      avgSpeedKmhC: 35,
      dangerLevel: 2,
      tulipaIcon: 'slight_right',
      tulipaComposition: {
        baseSymbol: 'slight_right',
        stamps: [
          { id: 's4a', iconId: 'fence', x: 50, y: 22, scale: 0.95, rotation: 0 },
          { id: 's4b', iconId: 'rocks_curve', x: 14, y: 18, scale: 0.9, rotation: 0 },
        ],
      },
      notes: 'ACESSO À DIREITA JUNTO À CERCA — PEDRAS SOLTAS NA CURVA',
    },
    {
      tulipa: 5,
      totalKm: pt4.km,
      displayKm: pt4.km,
      resetsOdometer: true,
      interKm: Number((pt4.km - pt3.km).toFixed(3)),
      lat: pt4.lat,
      lon: pt4.lon,
      cap: pt4.cap,
      idealTimeStr: '00:02:49.95',
      idealTimeMs: 169_950,
      type: 'N',
      section: 5,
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
      notes: 'NEUTRO 01:30 — CAPELA DO SHAKEDOWN / ZERAR PARCIAL',
    },
    {
      tulipa: 6,
      totalKm: pt5.km,
      displayKm: 0.0,
      interKm: 0.0,
      lat: pt5.lat,
      lon: pt5.lon,
      cap: pt5.cap,
      idealTimeStr: '00:04:19.95',
      idealTimeMs: 259_950,
      type: 'V',
      section: 6,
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
      notes: 'RELARGADA PROVA 2 — RETA PRINCIPAL SENTIDO P2',
    },
    {
      tulipa: 7,
      totalKm: pt6.km,
      displayKm: Number((pt6.km - pt5.km).toFixed(3)),
      interKm: Number((pt6.km - pt5.km).toFixed(3)),
      lat: pt6.lat,
      lon: pt6.lon,
      cap: pt6.cap,
      idealTimeStr: '00:05:22.26',
      idealTimeMs: 322_258,
      type: 'V',
      section: 7,
      speedMode: 'abc',
      avgSpeedKmh: 48,
      avgSpeedKmhA: 48,
      avgSpeedKmhB: 42,
      avgSpeedKmhC: 36,
      dangerLevel: 3,
      tulipaIcon: 'left',
      tulipaComposition: {
        baseSymbol: 'left',
        stamps: [
          { id: 's7a', iconId: 'speed_bump', x: 32, y: 46, scale: 0.85, rotation: 0 },
          { id: 's7b', iconId: 'silo', x: 14, y: 18, scale: 0.9, rotation: 0 },
        ],
      },
      notes: 'COTOVELO ESQ. PÓS-P2 + LOMBADA FORTE JUNTO AO SILO — ATENÇÃO',
    },
    {
      tulipa: 8,
      totalKm: pt7.km,
      displayKm: Number((pt7.km - pt5.km).toFixed(3)),
      interKm: Number((pt7.km - pt6.km).toFixed(3)),
      lat: pt7.lat,
      lon: pt7.lon,
      cap: pt7.cap,
      idealTimeStr: '00:06:11.01',
      idealTimeMs: 371_008,
      type: 'V',
      section: 8,
      speedMode: 'abc',
      avgSpeedKmh: 56,
      avgSpeedKmhA: 56,
      avgSpeedKmhB: 48,
      avgSpeedKmhC: 42,
      tulipaIcon: 'slight_left',
      tulipaComposition: {
        baseSymbol: 'slight_left',
        stamps: [{ id: 's8a', iconId: 'shed', x: 15, y: 44, scale: 0.9, rotation: 0 }],
      },
      notes: 'PROVA 3 — TRECHO FINAL APÓS GALPÃO DE MÁQUINAS',
    },
    {
      tulipa: 9,
      totalKm: pt8.km,
      displayKm: Number((pt8.km - pt5.km).toFixed(3)),
      interKm: Number((pt8.km - pt7.km).toFixed(3)),
      lat: pt8.lat,
      lon: pt8.lon,
      cap: pt8.cap,
      idealTimeStr: '00:06:52.79',
      idealTimeMs: 412_794,
      type: 'V',
      section: 8,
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
      notes: 'FIM DE PROVA 3 — CHEGADA OFICIAL SHAKEDOWN ERECHIM / RS',
    },
  ];

  const tulipas = recalculateRoadbookMultiSpeeds(rawTulipas, 'abc');
  return {
    id: 'rb_pitstop_shakedown_v3',
    eventName: 'Copa PitStop Regularidade — Shakedown Erechim (RS)',
    fileName: 'shakedown_erechim_2026.nbp',
    sourceFormat: 'SURVEY',
    speedMode: 'abc',
    tulipas,
    countV: tulipas.filter((t) => t.type === 'V').length,
    countD: tulipas.filter((t) => t.type === 'D').length,
    countN: tulipas.filter((t) => t.type === 'N').length,
    totalKm: Number(totalTrackKm.toFixed(3)),
  };
}

export function buildSeedEvents(): RallyEvent[] {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}-${mm}-${dd}`;
  const nowIso = today.toISOString();

  const officialTrack = buildShakedownTrackPoints();
  const totalTrackKm = officialTrack[officialTrack.length - 1]?.km || 4.4;
  const demoRoadbook = buildDemoRoadbook(officialTrack);
  const rbTulipas = demoRoadbook.tulipas;

  const pcDistances: Array<{
    number: number;
    stageName: string;
    km: number;
    discardable?: boolean;
    hiddenFromRoadbook?: boolean;
  }> = [
    { number: 1, stageName: 'Prova 1', km: 0.48 },
    { number: 2, stageName: 'Prova 1', km: 1.05 },
    { number: 3, stageName: 'Prova 1', km: 1.65, discardable: true },
    { number: 4, stageName: 'Prova 1', km: 2.55 },
    { number: 5, stageName: 'Prova 1', km: 2.95, hiddenFromRoadbook: true },
    { number: 6, stageName: 'Prova 1', km: 3.35 },
    { number: 7, stageName: 'Prova 1', km: 3.75 },
    { number: 8, stageName: 'Prova 1', km: 4.08 },
    { number: 9, stageName: 'Prova 1', km: totalTrackKm },
  ];

  const pcs: EventCheckPoint[] = pcDistances.map((spec) => {
    const coord = sampleShakedownPointAtKm(officialTrack, spec.km);
    return {
      id: `pc${spec.number}`,
      number: spec.number,
      stageName: spec.stageName,
      km: coord.km,
      lat: coord.lat,
      lon: coord.lon,
      radiusM: 15,
      idealTimeMs: computeSurveyPcIdealTimeMs(rbTulipas, coord.km, 'A'),
      discardable: spec.discardable,
      hiddenFromRoadbook: Boolean(spec.hiddenFromRoadbook),
    };
  });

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
      registrationStatus: 'confirmed',
    },
  ];

  return [
    {
      id: 'evt_pitstop_copa_2026',
      name: 'Copa PitStop Regularidade — Shakedown Erechim',
      date: dateStr,
      location: 'Erechim · RS (Traçado Shakedown)',
      createdByEmail: 'marlon@infoviasistemas.com.br',
      acceptingRegistrations: true,
      defaultSpeedMode: 'abc',
      categorySpeedTiers: { ...DEFAULT_CATEGORY_SPEED_TIERS },
      categoryOrder: [...RALLY_CATEGORIES],
      stages: [{ id: 'st_1', name: 'Prova 1', dayLabel: 'Dia 1' }],
      roadbookId: demoRoadbook.id,
      roadbook: demoRoadbook,
      officialTrack,
      pcs,
      teams: teams.map((t) => ({ ...t, registrationStatus: 'confirmed' })),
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
    speedOffset = 0
  ): DataloggerSubmission['pcPassages'][number] => {
    const { signedPoints, absPoints: absPts } = computeCbaTenthsPointsFromDeltaSec(diffSec);
    const tier = getCategorySpeedTierForEvent(evt, teamCategory);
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
      discarded: false,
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
    jitter: number,
    deviceLabel: string
  ): DataloggerSubmission => {
    const rawPassages = evt.pcs.map((pc, idx) => {
      const diff = diffs[idx] ?? 0.4;
      return mkRow(pc, team.category, diff, jitter * 12000);
    });
    const { pcPassages, stageTotals, totalPoints } = applyOfficialCbaDiscards(rawPassages);
    const trackPoints = buildTeamTrack(diffs, jitter);
    const nowIso = new Date().toISOString();
    const createdIso = new Date(Date.now() - 25 * 60_000).toISOString();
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
      submittedAtIso: nowIso,
      createdAtIso: createdIso,
      updatedAtIso: nowIso,
      deviceLabel,
      syncedToServer: true,
      trackPointsCount: trackPoints.length,
      trackPoints,
      pcPassages,
      stageTotals,
      totalPoints,
    };
  };

  const t101 = evt.teams[0];
  const t102 = evt.teams[1];
  const t205 = evt.teams[2];
  const t310 = evt.teams[3];
  const t408 = evt.teams[4];
  const subs: DataloggerSubmission[] = [];
  if (t101)
    subs.push(
      makeTeamSub(t101, [0.2, -0.1, 1.4, 0.0, 0.3, -0.2, 0.1, -0.3, 0.0], 0.00001, 'Garmin GLO 2 · 10Hz Android')
    );
  if (t102)
    subs.push(
      makeTeamSub(t102, [0.5, -0.4, 2.2, 0.3, -0.6, 0.1, 0.4, -0.2, 0.3], -0.00002, 'Android GNSS Interno')
    );
  if (t205)
    subs.push(
      makeTeamSub(t205, [-0.3, 0.6, 1.8, -0.2, 0.4, 0.5, -0.1, 0.2, -0.3], 0.00002, 'Garmin GLO 2 · 10Hz iPad')
    );
  if (t310)
    subs.push(
      makeTeamSub(t310, [1.1, -0.8, 3.0, 0.6, -0.4, 0.9, -0.5, 0.7, 0.2], -0.00003, 'Mobile Web GNSS')
    );
  if (t408)
    subs.push(
      makeTeamSub(t408, [1.8, 1.2, 4.1, -1.3, 0.9, 1.5, -0.8, 1.1, 0.6], 0.00003, 'Android GNSS Interno')
    );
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

    // Migração segura do evento demo antigo -> traçado real Shakedown + numeração sequencial
    const demoIdx = parsed.findIndex((e) => e.id === 'evt_pitstop_copa_2026');
    if (demoIdx >= 0) {
      const existingDemo = parsed[demoIdx];
      const needsUpgrade =
        !existingDemo.location?.includes('Erechim') ||
        !roadbookSupportsAbcSpeeds(existingDemo.roadbook) ||
        !existingDemo.teams?.some((t) => Boolean(t.vehicle)) ||
        !existingDemo.categorySpeedTiers ||
        existingDemo.roadbook?.id !== 'rb_pitstop_shakedown_v3';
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
    return Array.isArray(parsed)
      ? parsed.map((sub) => normalizeDataloggerSubmissionCba(sub))
      : [];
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

export function hasEventAccess(
  event: RallyEvent | null | undefined,
  email: string,
  isSuperAdmin = false
): boolean {
  if (!event) return false;
  if (isSuperAdmin) return true;
  const target = normalizeEmail(email);
  if (!target) return false;
  if (normalizeEmail(event.createdByEmail || '') === target) return true;
  if ((event.allowedEmails || []).some((allowed) => normalizeEmail(allowed) === target)) {
    return true;
  }
  return (event.teams || []).some(
    (team) =>
      isTeamConfirmed(team) &&
      (normalizeEmail(team.navigatorEmail || '') === target ||
        normalizeEmail(team.pilotEmail || '') === target)
  );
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

export function renameDataloggerCategoryForEvent(
  eventId: string,
  oldCategory: string,
  newCategory: string
): DataloggerSubmission[] {
  const all = loadLocalDataloggers();
  const next = all.map((d) =>
    d.eventId === eventId && d.category === oldCategory
      ? { ...d, category: newCategory, updatedAtIso: new Date().toISOString() }
      : d
  );
  saveLocalDataloggers(next);
  return next;
}

export function getTeamRegistrationStatus(
  team: Pick<TeamRegistration, 'registrationStatus'> | null | undefined
): TeamRegistrationStatus {
  if (!team?.registrationStatus) return 'confirmed';
  return team.registrationStatus;
}

export function isTeamConfirmed(
  team: Pick<TeamRegistration, 'registrationStatus'> | null | undefined
): boolean {
  return getTeamRegistrationStatus(team) === 'confirmed';
}

export function isEventAcceptingRegistrations(
  event: Pick<RallyEvent, 'acceptingRegistrations'> | null | undefined
): boolean {
  return Boolean(event) && event?.acceptingRegistrations !== false;
}

export function getNextAvailableCarNumber(teams: TeamRegistration[]): string {
  const used = new Set<string>();
  for (const t of teams) {
    const clean = (t.carNumber || '').trim();
    if (clean) used.add(clean);
  }
  let candidate = 1;
  while (used.has(String(candidate))) {
    candidate += 1;
  }
  return String(candidate);
}

export interface SelfRegistrationInput {
  category: RallyCategory;
  pilotName: string;
  pilotEmail: string;
  navigatorName: string;
  navigatorEmail: string;
  vehicle?: string;
  desiredCarNumber?: string;
}

export async function submitTeamSelfRegistration(
  eventId: string,
  input: SelfRegistrationInput
): Promise<{ event: RallyEvent; team: TeamRegistration }> {
  const currentEvents = loadLocalEvents();
  const targetEvent = currentEvents.find((e) => e.id === eventId);
  if (!targetEvent) {
    throw new Error('Evento não encontrado.');
  }
  if (!isEventAcceptingRegistrations(targetEvent)) {
    throw new Error('As inscrições online para este evento estão encerradas.');
  }

  const pilotEmailClean = normalizeEmail(input.pilotEmail);
  const navEmailClean = normalizeEmail(input.navigatorEmail);
  if (!input.pilotName.trim() || !pilotEmailClean) {
    throw new Error('Informe o nome completo e e-mail do Piloto.');
  }
  if (!input.navigatorName.trim() || !navEmailClean) {
    throw new Error('Informe o nome completo e e-mail do Navegador.');
  }

  const desiredCar = (input.desiredCarNumber || '').trim();
  const newTeam: TeamRegistration = {
    teamId: `REG-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    eventId: targetEvent.id,
    carNumber: desiredCar,
    category: input.category,
    vehicle: input.vehicle?.trim() || undefined,
    pilotName: input.pilotName.trim(),
    pilotEmail: pilotEmailClean,
    navigatorName: input.navigatorName.trim(),
    navigatorEmail: navEmailClean,
    startTime: 'A definir',
    registrationStatus: 'pending',
  };

  const updatedEvent = await upsertRallyEvent({
    ...targetEvent,
    teams: [...(targetEvent.teams || []), newTeam],
  });

  return { event: updatedEvent, team: newTeam };
}

export const RALLY_CATEGORIES: RallyCategory[] = ['4x4', 'Graduado', 'Turismo', 'Novatos'];

