import type {
  AferMode,
  ParsedRoadbook,
  PassageRecord,
  PendingCandidate,
  RaceMilestoneKind,
  RallyCategory,
  RallyEvent,
  RoadbookSpeedMode,
  RoadbookTulipa,
  SpeedTier,
  TulipaType,
} from '../types/rally';

// Constantes do elipsoide WGS-84
const WGS84_A = 6378137.0; // Semi-eixo maior (m)
const WGS84_E2 = 0.00669437999014; // Primeira excentricidade ao quadrado

/**
 * Calcula a distância geodésica usando o raio de curvatura local WGS-84
 * para a latitude média do trecho. Muito mais preciso que raio esférico fixo (6371km).
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1Rad = toRad(lat1);
  const lat2Rad = toRad(lat2);
  const midLat = (lat1Rad + lat2Rad) * 0.5;

  const sinMid = Math.sin(midLat);
  const denom = Math.sqrt(1 - WGS84_E2 * sinMid * sinMid);

  // Raio meridional (M) e primeiro vertical (N)
  const M = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom);
  const N = WGS84_A / denom;

  const dLat = lat2Rad - lat1Rad;
  const dLon = toRad(lon2 - lon1);

  const dNorth = dLat * M;
  const dEast = dLon * N * Math.cos(midLat);

  return Math.hypot(dNorth, dEast);
}

/**
 * Converte coordenadas geográficas para plano tangente local (metros Norte/Leste)
 * relativo a um ponto de referência (alvo da tulipa).
 */
function toLocalMeters(
  lat: number,
  lon: number,
  refLat: number,
  refLon: number
): { x: number; y: number } {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const refLatRad = toRad(refLat);
  const sinLat = Math.sin(refLatRad);
  const denom = Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);

  const M = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom);
  const N = WGS84_A / denom;

  const x = toRad(lon - refLon) * N * Math.cos(refLatRad); // Leste (m)
  const y = toRad(lat - refLat) * M; // Norte (m)
  return { x, y };
}

/**
 * Interpolação Sub-Tick (Projeção Ortogonal no Segmento P1 -> P2):
 * Encontra o instante exato (ao milissegundo) e a coordenada exata em que o veículo
 * passou mais próximo do alvo entre dois pacotes consecutivos do GPS (ex: 10Hz).
 */
export function computeSubTickClosestApproach(
  prevFix: GpsFixInput,
  currFix: GpsFixInput,
  targetLat: number,
  targetLon: number
): {
  minDistanceM: number;
  bestTimestampMs: number;
  bestLat: number;
  bestLon: number;
} {
  const p1 = toLocalMeters(prevFix.lat, prevFix.lon, targetLat, targetLon);
  const p2 = toLocalMeters(currFix.lat, currFix.lon, targetLat, targetLon);

  const vx = p2.x - p1.x;
  const vy = p2.y - p1.y;
  const segLenSq = vx * vx + vy * vy;

  let alpha = 1.0; // Fração do segmento [0..1]
  if (segLenSq > 1e-6 && currFix.timestampMs > prevFix.timestampMs) {
    // Projeção de (0,0) - P1 sobre o vetor V = P2 - P1: alpha = -(P1 · V) / |V|^2
    const rawAlpha = -(p1.x * vx + p1.y * vy) / segLenSq;
    alpha = Math.max(0, Math.min(1, rawAlpha));
  }

  const closestX = p1.x + alpha * vx;
  const closestY = p1.y + alpha * vy;
  const minDistanceM = Math.hypot(closestX, closestY);

  const dt = currFix.timestampMs - prevFix.timestampMs;
  const bestTimestampMs = Math.round(prevFix.timestampMs + alpha * dt);
  const bestLat = prevFix.lat + alpha * (currFix.lat - prevFix.lat);
  const bestLon = prevFix.lon + alpha * (currFix.lon - prevFix.lon);

  return { minDistanceM, bestTimestampMs, bestLat, bestLon };
}

/**
 * Anchors a wall-clock time string (`HH:MM:SS`) to a race date (`YYYY-MM-DD`) in local time.
 */
export function parseRaceStartTimestampMs(dateStr: string, timeStr: string): number {
  const [year, month, day] = dateStr.split('-').map((n) => parseInt(n, 10));
  const [hour, min, sec] = timeStr.split(':').map((n) => parseInt(n, 10));
  const dt = new Date(
    year || new Date().getFullYear(),
    (month || 1) - 1,
    day || new Date().getDate(),
    hour || 0,
    min || 0,
    sec || 0,
    0
  );
  return dt.getTime();
}

export function formatClockMs(timestampMs: number, includeCentis = true): string {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  if (!includeCentis) return `${hh}:${mm}:${ss}`;
  const cc = String(Math.floor(d.getMilliseconds() / 10)).padStart(2, '0');
  return `${hh}:${mm}:${ss}.${cc}`;
}

export function formatElapsedMs(ms: number): string {
  const sign = ms < 0 ? '-' : '';
  const abs = Math.abs(ms);
  const totalSec = Math.floor(abs / 1000);
  const hh = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}:${ss}`;
}

/**
 * Regra Oficial CBA (Décimos de Segundo):
 * - 1 ponto por cada décimo de segundo completo de diferença (10 pts/s).
 * - Diferenças entre -0,09s e +0,09s resultam em 0 pontos.
 * - Teto >= 600,0s (10 min): 6.000 pontos.
 */
export function computeCbaTenthsPointsFromDeltaSec(deltaSec: number): {
  signedPoints: number;
  absPoints: number;
} {
  const scaled = deltaSec * 10;
  const signed = Math.trunc(scaled + (scaled >= 0 ? 1e-9 : -1e-9)) || 0;
  return {
    signedPoints: signed,
    absPoints: Math.abs(signed),
  };
}

/**
 * Scoring rule:
 * - Only type === 'V' (Velocidade média) counts points.
 * - Types 'D' (Deslocamento) and 'N' (Neutralização) or blank always score 0 points.
 * - For 'V': 1 point per 0.1s complete (10 pts/s, Math.trunc(deltaSec * 10)), capped at 6.000 pts (>= 600s).
 */
export function computePassageScore(
  type: TulipaType,
  idealAbsoluteMs: number | null,
  actualTimestampMs: number
): { diffSec: number | null; points: number } {
  if (idealAbsoluteMs === null) {
    return { diffSec: null, points: 0 };
  }

  const deltaSegundos = (actualTimestampMs - idealAbsoluteMs) / 1000;
  const diffSec = Number(deltaSegundos.toFixed(3));
  if (type !== 'V') {
    return { diffSec, points: 0 };
  }

  if (Math.abs(deltaSegundos) >= 600) {
    return { diffSec, points: 6000 };
  }

  const { absPoints } = computeCbaTenthsPointsFromDeltaSec(deltaSegundos);
  return { diffSec, points: absPoints };
}

export function createInitialPassages(
  tulipas: RoadbookTulipa[],
  startTimestampMs: number
): PassageRecord[] {
  return tulipas.map((t) => {
    const idealAbsoluteMs =
      t.idealTimeMs !== null ? startTimestampMs + t.idealTimeMs : null;
    const isExempt = t.type !== 'V';
    return {
      tulipa: t.tulipa,
      type: t.type,
      section: t.section,
      totalKm: t.totalKm,
      idealTimeStr: t.idealTimeStr,
      idealTimeMs: t.idealTimeMs,
      idealAbsoluteMs,
      actualTimestampMs: null,
      actualLat: null,
      actualLon: null,
      actualAccuracyM: null,
      minDistanceM: null,
      diffSec: null,
      points: 0,
      status: isExempt ? 'NAO_PASSOU_ISENTO' : 'NAO_PASSOU',
    };
  });
}

function commitCandidate(
  passage: PassageRecord,
  candidate: PendingCandidate
): PassageRecord {
  const { diffSec, points } = computePassageScore(
    passage.type,
    passage.idealAbsoluteMs,
    candidate.bestTimestampMs
  );
  const isExempt = passage.type !== 'V';
  return {
    ...passage,
    actualTimestampMs: candidate.bestTimestampMs,
    actualLat: candidate.bestLat,
    actualLon: candidate.bestLon,
    actualAccuracyM: candidate.bestAccuracyM,
    minDistanceM: Number(candidate.minDistanceM.toFixed(2)),
    diffSec,
    points,
    status: isExempt ? 'PASSOU_ISENTO' : 'PASSOU',
  };
}

export interface GpsFixInput {
  lat: number;
  lon: number;
  accuracyM: number | null;
  timestampMs: number;
  speedMs?: number | null;
  headingDeg?: number | null;
}

export interface TrackerStepResult {
  passages: PassageRecord[];
  pending: Record<number, PendingCandidate>;
  nextExpectedIndex: number;
  newlyCommittedCount: number;
}

// Mantém o último fix válido em memória para interpolação sub-tick de alta precisão
let lastValidFix: GpsFixInput | null = null;

export function resetTrackerHistory(): void {
  lastValidFix = null;
}

/**
 * Closest-Point-of-Approach (CPA) GPS matcher com interpolação sub-tick (10Hz -> 1ms),
 * geodésia WGS-84 local e janela sequencial (+12 tulipas).
 */
export function processGpsFix(
  tulipas: RoadbookTulipa[],
  passages: PassageRecord[],
  pending: Record<number, PendingCandidate>,
  nextExpectedIndex: number,
  detectionRadiusM: number,
  fix: GpsFixInput
): TrackerStepResult {
  const updatedPassages = [...passages];
  const updatedPending: Record<number, PendingCandidate> = { ...pending };
  let updatedNextIdx = nextExpectedIndex;
  let newlyCommittedCount = 0;

  // Ignora pacotes fora de ordem temporal
  if (lastValidFix && fix.timestampMs < lastValidFix.timestampMs) {
    return {
      passages: updatedPassages,
      pending: updatedPending,
      nextExpectedIndex: updatedNextIdx,
      newlyCommittedCount: 0,
    };
  }

  // Rejeita fixes com precisão muito ruim (> 25m) se já tivermos histórico recente (< 3s)
  const isDegradedFix =
    fix.accuracyM !== null &&
    fix.accuracyM > 25 &&
    lastValidFix !== null &&
    fix.timestampMs - lastValidFix.timestampMs < 3000;

  if (isDegradedFix) {
    return {
      passages: updatedPassages,
      pending: updatedPending,
      nextExpectedIndex: updatedNextIdx,
      newlyCommittedCount: 0,
    };
  }

  const prevFix =
    lastValidFix && fix.timestampMs - lastValidFix.timestampMs <= 2000
      ? lastValidFix
      : fix;

  const windowEnd = Math.min(tulipas.length - 1, updatedNextIdx + 12);

  // 1. Atualiza candidatos pendentes com projeção sub-tick
  for (const key of Object.keys(updatedPending)) {
    const idx = Number(key);
    const cand = updatedPending[idx];
    const target = tulipas[idx];
    if (!target || updatedPassages[idx].actualTimestampMs !== null) {
      delete updatedPending[idx];
      continue;
    }

    const instantDist = haversineMeters(fix.lat, fix.lon, target.lat, target.lon);
    const subTick = computeSubTickClosestApproach(
      prevFix,
      fix,
      target.lat,
      target.lon
    );

    if (subTick.minDistanceM <= cand.minDistanceM) {
      updatedPending[idx] = {
        tulipaIndex: idx,
        minDistanceM: subTick.minDistanceM,
        bestTimestampMs: subTick.bestTimestampMs,
        bestLat: subTick.bestLat,
        bestLon: subTick.bestLon,
        bestAccuracyM: fix.accuracyM,
      };
    } else if (
      instantDist > detectionRadiusM ||
      instantDist > cand.minDistanceM + Math.max(6, detectionRadiusM * 0.35)
    ) {
      // Saiu do raio ou já afastou do ápice -> grava passagem com timestamp interpolado
      updatedPassages[idx] = commitCandidate(updatedPassages[idx], cand);
      delete updatedPending[idx];
      newlyCommittedCount += 1;
if (idx >= updatedNextIdx) {
updatedNextIdx = idx + 1;
}
}
}
// 2. Varre janela sequencial para entrada em nova tulipa
for (let idx = updatedNextIdx; idx <= windowEnd; idx++) {
if (updatedPassages[idx].actualTimestampMs !== null) continue;
if (updatedPending[idx]) continue;
const target = tulipas[idx];
const subTick = computeSubTickClosestApproach(
prevFix,
fix,
target.lat,
target.lon
);
if (subTick.minDistanceM <= detectionRadiusM) {
// Confirma candidatos anteriores pendentes antes de abrir o próximo
for (const pKey of Object.keys(updatedPending)) {
const pIdx = Number(pKey);
if (pIdx < idx) {
updatedPassages[pIdx] = commitCandidate(
updatedPassages[pIdx],
updatedPending[pIdx]
);
delete updatedPending[pIdx];
newlyCommittedCount += 1;
}
}
updatedPending[idx] = {
tulipaIndex: idx,
minDistanceM: subTick.minDistanceM,
bestTimestampMs: subTick.bestTimestampMs,
bestLat: subTick.bestLat,
bestLon: subTick.bestLon,
bestAccuracyM: fix.accuracyM,
};
break;
}
}
while (
updatedNextIdx < updatedPassages.length &&
updatedPassages[updatedNextIdx].actualTimestampMs !== null
) {
updatedNextIdx += 1;
}
lastValidFix = fix;
return {
passages: updatedPassages,
pending: updatedPending,
nextExpectedIndex: updatedNextIdx,
newlyCommittedCount,
};
}
/**
• Commits any still-pending candidates when the competitor finishes the rally inside a tulipa radius.
*/
export function finalizePendingPassages(
passages: PassageRecord[],
pending: Record<number, PendingCandidate>
): PassageRecord[] {
const finalized = [...passages];
for (const key of Object.keys(pending)) {
const idx = Number(key);
const cand = pending[idx];
if (cand && finalized[idx] && finalized[idx].actualTimestampMs === null) {
finalized[idx] = commitCandidate(finalized[idx], cand);
}
}
return finalized;
}

export const DEFAULT_RALLY_CATEGORIES: RallyCategory[] = [
  '4x4',
  'Graduado',
  'Turismo',
  'Novatos',
];

export const DEFAULT_CATEGORY_SPEED_TIERS: Record<string, SpeedTier> = {
  '4x4': 'A',
  Graduado: 'A',
  Turismo: 'B',
  Novatos: 'C',
};

export function resolveEventCategories(
  event?: Pick<RallyEvent, 'categoryOrder' | 'teams'> | null,
  extraCategories?: string[]
): RallyCategory[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const pushCat = (raw?: string | null) => {
    const clean = (raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(clean);
    }
  };

  if (event?.categoryOrder && event.categoryOrder.length > 0) {
    event.categoryOrder.forEach(pushCat);
  } else {
    DEFAULT_RALLY_CATEGORIES.forEach(pushCat);
  }

  (event?.teams || []).forEach((t) => pushCat(t.category));
  (extraCategories || []).forEach(pushCat);

  if (ordered.length === 0) {
    DEFAULT_RALLY_CATEGORIES.forEach(pushCat);
  }
  return ordered;
}

export function getSpeedTierForCategory(
  category?: RallyCategory | string | null,
  customMap?: Partial<Record<RallyCategory, SpeedTier>> | null
): SpeedTier {
  const norm = (category || '').trim().toLowerCase();
  if (customMap) {
    for (const [key, val] of Object.entries(customMap)) {
      if (key.trim().toLowerCase() === norm && (val === 'A' || val === 'B' || val === 'C')) {
        return val;
      }
      if (
        (norm === 'novato' || norm === 'novatos') &&
        key.trim().toLowerCase().startsWith('novat') &&
        (val === 'A' || val === 'B' || val === 'C')
      ) {
        return val;
      }
    }
  }
  if (norm.includes('turis')) return 'B';
  if (norm.includes('novat') || norm.includes('estrean') || norm.includes('inici')) return 'C';
  return 'A';
}

export function getCategorySpeedTierForEvent(
  event?: Pick<RallyEvent, 'categorySpeedTiers'> | null,
  category?: RallyCategory | string | null
): SpeedTier {
  return getSpeedTierForCategory(category, event?.categorySpeedTiers || null);
}

export function formatIdealCentisMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const hh = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  const cc = String(Math.floor((safe % 1000) / 10)).padStart(2, '0');
  return `${hh}:${mm}:${ss}.${cc}`;
}

/**
 * Formata tempo acumulado no padrão oficial Kraken / CBA (`0:00:00.00`).
 */
export function formatIdealSingleHourCentisMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const hh = String(Math.floor(totalSec / 3600));
  const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  const cc = String(Math.floor((safe % 1000) / 10)).padStart(2, '0');
  return `${hh}:${mm}:${ss}.${cc}`;
}

/**
 * Formata duração fixa de Deslocamento (D) ou Neutro (N) no padrão de planilha:
 * ex.: 360_000 -> "6'", 1_200_000 -> "20'", 30_000 -> "30s", 90_000 -> "1'30\"".
 */
export function formatTdnDurationLabel(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) {
    return '--';
  }
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (remSec === 0) {
    return `${mins}'`;
  }
  return `${mins}'${String(remSec).padStart(2, '0')}"`;
}

export function getTulipaSpeedForTier(
  t: RoadbookTulipa,
  tier: SpeedTier
): number | null {
  if (t.type === 'N') return 0;
  const rawTier =
    tier === 'A'
      ? t.avgSpeedKmhA
      : tier === 'B'
        ? t.avgSpeedKmhB
        : t.avgSpeedKmhC;
  if (rawTier !== undefined && rawTier !== null && Number.isFinite(rawTier)) {
    return rawTier;
  }
  return t.avgSpeedKmh ?? null;
}

export function getTulipaTdnMsForTier(
  t: RoadbookTulipa,
  tier: SpeedTier
): number | null {
  const rawTier =
    tier === 'A'
      ? t.tdnMsA
      : tier === 'B'
        ? t.tdnMsB
        : t.tdnMsC;
  if (rawTier !== undefined && rawTier !== null && Number.isFinite(rawTier) && rawTier > 0) {
    return rawTier;
  }
  return t.tdnMs !== undefined && t.tdnMs !== null && Number.isFinite(t.tdnMs) && t.tdnMs > 0
    ? t.tdnMs
    : null;
}

export function roadbookSupportsAbcSpeeds(rb?: ParsedRoadbook | null): boolean {
  if (!rb) return false;
  if (rb.speedMode === 'abc') return true;
  return rb.tulipas.some(
    (t) =>
      (t.avgSpeedKmhA !== undefined && t.avgSpeedKmhA !== null) ||
      (t.avgSpeedKmhB !== undefined && t.avgSpeedKmhB !== null) ||
      (t.avgSpeedKmhC !== undefined && t.avgSpeedKmhC !== null) ||
      (t.tdnMsA !== undefined && t.tdnMsA !== null) ||
      (t.tdnMsB !== undefined && t.tdnMsB !== null) ||
      (t.tdnMsC !== undefined && t.tdnMsC !== null)
  );
}

interface DisplacementBlockMeta {
  blockStart: number;
  blockLast: number;
  blockExitIdx: number;
  kmTotalDeslocamento: number;
  durMsA: number;
  durMsB: number;
  durMsC: number;
  hasFixedTimeA: boolean;
  hasFixedTimeB: boolean;
  hasFixedTimeC: boolean;
}

function resolveRawTdnMsTriple(
  t: RoadbookTulipa,
  mode: RoadbookSpeedMode
): { a: number | null; b: number | null; c: number | null } {
  const baseA =
    t.tdnMsA !== undefined && t.tdnMsA !== null && Number.isFinite(t.tdnMsA) && t.tdnMsA > 0
      ? t.tdnMsA
      : t.tdnMs !== undefined && t.tdnMs !== null && Number.isFinite(t.tdnMs) && t.tdnMs > 0
        ? t.tdnMs
        : null;
  if (mode === 'single') {
    return { a: baseA, b: baseA, c: baseA };
  }
  const baseB =
    t.tdnMsB !== undefined && t.tdnMsB !== null && Number.isFinite(t.tdnMsB) && t.tdnMsB > 0
      ? t.tdnMsB
      : baseA;
  const baseC =
    t.tdnMsC !== undefined && t.tdnMsC !== null && Number.isFinite(t.tdnMsC) && t.tdnMsC > 0
      ? t.tdnMsC
      : baseA;
  return { a: baseA, b: baseB, c: baseC };
}

/**
 * Motor Único de Cálculo de Tempos Ideais (padrão Kraken / CBA):
 * - Referência 0 inicia sempre em 0:00:00.00 nas 3 médias (A, B e C).
 * - Regime V: deltaTempoSeg = (deltaKm / velocidadeKmh) * 3600 por categoria.
 * - Regime D: rateia tempo fixo (minutos * 60s) proporcionalmente à distância total do bloco de deslocamento.
 * - Regime N: soma exatamente neutroSeg[A, B, C] até a referência seguinte (mesmo quando deltaKm === 0).
 * - Zeragem (0.000): referencia com resetsOdometer exibe o KM acumulado encerrado e a seguinte reinicia do parcial,
 *   nunca zerando o relógio acumulado.
 */
export function calculateRoadbookIdealTimes(
  tulipas: RoadbookTulipa[],
  mode: RoadbookSpeedMode = 'abc'
): RoadbookTulipa[] {
  if (tulipas.length === 0) return [];

  // 1. Pré-resolução de tipos, velocidades V e blocos contínuos de Deslocamento (D)
  const resolvedTypes: Array<'V' | 'D' | 'N'> = tulipas.map((t) =>
    t.type === 'D' || t.type === 'N' || t.type === 'V' ? t.type : 'V'
  );

  const dBlockByIdx = new Array<DisplacementBlockMeta | null>(tulipas.length).fill(null);
  let scan = 0;
  while (scan < tulipas.length) {
    if (resolvedTypes[scan] !== 'D') {
      scan += 1;
      continue;
    }
    const blockStart = scan;
    const headTdn = resolveRawTdnMsTriple(tulipas[blockStart], mode);
    let blockLast = scan;
    while (blockLast + 1 < tulipas.length && resolvedTypes[blockLast + 1] === 'D') {
      const nextTdn = resolveRawTdnMsTriple(tulipas[blockLast + 1], mode);
      const nextHasExplicitDiff =
        nextTdn.a !== null &&
        headTdn.a !== null &&
        (Math.round(nextTdn.a) !== Math.round(headTdn.a) ||
          Math.round(nextTdn.b ?? nextTdn.a) !== Math.round(headTdn.b ?? headTdn.a) ||
          Math.round(nextTdn.c ?? nextTdn.a) !== Math.round(headTdn.c ?? headTdn.a));
      if (nextHasExplicitDiff) {
        break;
      }
      blockLast += 1;
    }

    const blockExitIdx = blockLast + 1 < tulipas.length ? blockLast + 1 : blockLast;
    const kmTotalDeslocamento = Math.max(
      0,
      tulipas[blockExitIdx].totalKm - tulipas[blockStart].totalKm
    );

    const headRow = tulipas[blockStart];
    const hasFixedTimeA = headTdn.a !== null && headTdn.a > 0;
    const hasFixedTimeB = headTdn.b !== null && headTdn.b > 0;
    const hasFixedTimeC = headTdn.c !== null && headTdn.c > 0;

    // Fallback para deslocamentos legados salvos apenas com km/h quando não houver tempo fixo (tdnMs)
    const legacySpdA = headRow.avgSpeedKmhA ?? headRow.avgSpeedKmh ?? 0;
    const legacySpdB = mode === 'single' ? legacySpdA : headRow.avgSpeedKmhB ?? legacySpdA;
    const legacySpdC = mode === 'single' ? legacySpdA : headRow.avgSpeedKmhC ?? legacySpdA;

    const durMsA = hasFixedTimeA
      ? (headTdn.a as number)
      : kmTotalDeslocamento > 0 && legacySpdA > 0
        ? (kmTotalDeslocamento / legacySpdA) * 3_600_000
        : 0;
    const durMsB = hasFixedTimeB
      ? (headTdn.b as number)
      : kmTotalDeslocamento > 0 && legacySpdB > 0
        ? (kmTotalDeslocamento / legacySpdB) * 3_600_000
        : durMsA;
    const durMsC = hasFixedTimeC
      ? (headTdn.c as number)
      : kmTotalDeslocamento > 0 && legacySpdC > 0
        ? (kmTotalDeslocamento / legacySpdC) * 3_600_000
        : durMsA;

    const meta: DisplacementBlockMeta = {
      blockStart,
      blockLast,
      blockExitIdx,
      kmTotalDeslocamento,
      durMsA,
      durMsB,
      durMsC,
      hasFixedTimeA,
      hasFixedTimeB,
      hasFixedTimeC,
    };
    for (let k = blockStart; k <= blockLast; k += 1) {
      dBlockByIdx[k] = meta;
    }
    scan = blockLast + 1;
  }

  // 2. Acumulação sequencial exata (relógio em 0:00:00.00 no índice 0)
  let accA = 0;
  let accB = 0;
  let accC = 0;
  let currentSection = 1;
  let lastPartialResetKm = tulipas[0].totalKm || 0;
  let lastSpdA = 45;
  let lastSpdB = mode === 'single' ? 45 : 40;
  let lastSpdC = mode === 'single' ? 45 : 35;

  const computedRows: RoadbookTulipa[] = tulipas.map((curr, idx) => {
    const currType = resolvedTypes[idx];
    const resolvedAfer: AferMode =
      curr.aferMode || (curr.isCalibrationMark ? 'checkpoint' : 'none');
    const isAferStart = resolvedAfer === 'start';
    const isAferEnd = resolvedAfer === 'end';
    const isReset = isAferEnd || Boolean(curr.resetsOdometer || curr.resetOdometer);
    const currTdn = resolveRawTdnMsTriple(curr, mode);
    const currDBlock = dBlockByIdx[idx];

    let currSpdA = 0;
    let currSpdB = 0;
    let currSpdC = 0;
    let effTdnA: number | null = null;
    let effTdnB: number | null = null;
    let effTdnC: number | null = null;

    if (currType === 'N') {
      currSpdA = 0;
      currSpdB = 0;
      currSpdC = 0;
      effTdnA = currTdn.a ?? 60_000;
      effTdnB = mode === 'single' ? effTdnA : currTdn.b ?? effTdnA;
      effTdnC = mode === 'single' ? effTdnA : currTdn.c ?? effTdnA;
    } else if (currType === 'D' && currDBlock) {
      effTdnA = currDBlock.hasFixedTimeA ? Math.round(currDBlock.durMsA) : currTdn.a;
      effTdnB = currDBlock.hasFixedTimeB ? Math.round(currDBlock.durMsB) : currTdn.b;
      effTdnC = currDBlock.hasFixedTimeC ? Math.round(currDBlock.durMsC) : currTdn.c;
      if (currDBlock.kmTotalDeslocamento > 0) {
        currSpdA =
          currDBlock.durMsA > 0
            ? Number(((currDBlock.kmTotalDeslocamento / currDBlock.durMsA) * 3_600_000).toFixed(2))
            : curr.avgSpeedKmhA ?? curr.avgSpeedKmh ?? 0;
        currSpdB =
          currDBlock.durMsB > 0
            ? Number(((currDBlock.kmTotalDeslocamento / currDBlock.durMsB) * 3_600_000).toFixed(2))
            : curr.avgSpeedKmhB ?? currSpdA;
        currSpdC =
          currDBlock.durMsC > 0
            ? Number(((currDBlock.kmTotalDeslocamento / currDBlock.durMsC) * 3_600_000).toFixed(2))
            : curr.avgSpeedKmhC ?? currSpdA;
      } else {
        currSpdA = curr.avgSpeedKmhA ?? curr.avgSpeedKmh ?? 0;
        currSpdB = mode === 'single' ? currSpdA : curr.avgSpeedKmhB ?? currSpdA;
        currSpdC = mode === 'single' ? currSpdA : curr.avgSpeedKmhC ?? currSpdA;
      }
    } else {
      currSpdA = curr.avgSpeedKmhA ?? curr.avgSpeedKmh ?? lastSpdA;
      currSpdB =
        mode === 'single'
          ? currSpdA
          : curr.avgSpeedKmhB ?? Math.max(20, currSpdA - 5);
      currSpdC =
        mode === 'single'
          ? currSpdA
          : curr.avgSpeedKmhC ?? Math.max(15, currSpdA - 10);
      lastSpdA = currSpdA;
      lastSpdB = currSpdB;
      lastSpdC = currSpdC;
    }

    if (idx === 0) {
      lastPartialResetKm = curr.totalKm || 0;
      const zeroStr = formatIdealSingleHourCentisMs(0);
      return {
        ...curr,
        tulipa: 1,
        type: currType,
        section: 1,
        interKm: 0,
        displayKm: isAferStart || isReset ? 0 : Number((curr.totalKm - lastPartialResetKm).toFixed(3)),
        resetsOdometer: isReset,
        resetOdometer: isReset,
        aferMode: resolvedAfer,
        isCalibrationMark: resolvedAfer === 'checkpoint',
        speedMode: mode,
        avgSpeedKmh: currSpdA,
        avgSpeedKmhA: currSpdA,
        avgSpeedKmhB: currSpdB,
        avgSpeedKmhC: currSpdC,
        tdnMs: effTdnA,
        tdnMsA: effTdnA,
        tdnMsB: effTdnB,
        tdnMsC: effTdnC,
        idealTimeMs: 0,
        idealTimeStr: zeroStr,
        idealTimeMsA: 0,
        idealTimeMsB: 0,
        idealTimeMsC: 0,
        idealTimeStrA: zeroStr,
        idealTimeStrB: zeroStr,
        idealTimeStrC: zeroStr,
      };
    }

    const prev = tulipas[idx - 1];
    const prevType = resolvedTypes[idx - 1];
    const dKm = Math.max(0, curr.totalKm - prev.totalKm);

    if (prevType === 'N') {
      const prevTdn = resolveRawTdnMsTriple(prev, mode);
      const nA = prevTdn.a ?? 60_000;
      const nB = mode === 'single' ? nA : prevTdn.b ?? nA;
      const nC = mode === 'single' ? nA : prevTdn.c ?? nA;
      accA += nA;
      accB += nB;
      accC += nC;
    } else if (prevType === 'D') {
      const prevBlk = dBlockByIdx[idx - 1];
      if (prevBlk) {
        if (prevBlk.kmTotalDeslocamento > 0 && dKm > 0) {
          const ratio = dKm / prevBlk.kmTotalDeslocamento;
          accA += ratio * prevBlk.durMsA;
          accB += ratio * prevBlk.durMsB;
          accC += ratio * prevBlk.durMsC;
        } else if (prevBlk.kmTotalDeslocamento <= 0 && idx === prevBlk.blockExitIdx) {
          accA += prevBlk.durMsA;
          accB += prevBlk.durMsB;
          accC += prevBlk.durMsC;
        }
      }
    } else if (dKm > 0) {
      const prevRowSpdA = prev.avgSpeedKmhA ?? prev.avgSpeedKmh ?? lastSpdA;
      const prevRowSpdB =
        mode === 'single'
          ? prevRowSpdA
          : prev.avgSpeedKmhB ?? Math.max(20, prevRowSpdA - 5);
      const prevRowSpdC =
        mode === 'single'
          ? prevRowSpdA
          : prev.avgSpeedKmhC ?? Math.max(15, prevRowSpdA - 10);

      if (prevRowSpdA > 0) accA += (dKm / prevRowSpdA) * 3_600_000;
      if (prevRowSpdB > 0) accB += (dKm / prevRowSpdB) * 3_600_000;
      if (prevRowSpdC > 0) accC += (dKm / prevRowSpdC) * 3_600_000;
    }

    // Regra oficial de numeração de trechos (section):
    // Incrementa na troca de regime (D/V/N), em cada Neutro (N), na saída do Neutro,
    // na troca de velocidades de V ou quando inicia um novo bloco de Deslocamento (D).
    const typeChanged = currType !== prevType;
    const neutralTrigger = currType === 'N' || prevType === 'N';
    const prevRowSpdA = prev.avgSpeedKmhA ?? prev.avgSpeedKmh ?? currSpdA;
    const prevRowSpdB =
      mode === 'single' ? prevRowSpdA : prev.avgSpeedKmhB ?? Math.max(20, prevRowSpdA - 5);
    const prevRowSpdC =
      mode === 'single' ? prevRowSpdA : prev.avgSpeedKmhC ?? Math.max(15, prevRowSpdA - 10);
    const vSpeedChanged =
      currType === 'V' &&
      prevType === 'V' &&
      (Math.round(currSpdA) !== Math.round(prevRowSpdA) ||
        (mode === 'abc' &&
          (Math.round(currSpdB) !== Math.round(prevRowSpdB) ||
            Math.round(currSpdC) !== Math.round(prevRowSpdC))));
    const dBlockChanged =
      currType === 'D' &&
      prevType === 'D' &&
      dBlockByIdx[idx]?.blockStart !== dBlockByIdx[idx - 1]?.blockStart;

    if (typeChanged || neutralTrigger || vSpeedChanged || dBlockChanged) {
      currentSection += 1;
    }

    // Zeragem de Odômetro & Aferição:
    // - Início de Aferição ('start'): força KM TOTAL = 0.000 nesta linha e inicia contagem a partir dela
    // - Fim de Aferição ('end'): mantém KM medido (ex: 3.000) nesta linha e ativa 0.000 para a próxima
    const displayKm = isAferStart
      ? 0
      : Number(Math.max(0, curr.totalKm - lastPartialResetKm).toFixed(3));
    if (isAferStart || isReset) {
      lastPartialResetKm = curr.totalKm;
    }

    const msA = Math.round(accA);
    const msB = Math.round(accB);
    const msC = Math.round(accC);

    return {
      ...curr,
      tulipa: idx + 1,
      type: currType,
      section: currentSection,
      interKm: Number(dKm.toFixed(3)),
      displayKm,
      resetsOdometer: isReset,
      resetOdometer: isReset,
      aferMode: resolvedAfer,
      isCalibrationMark: resolvedAfer === 'checkpoint',
      speedMode: mode,
      avgSpeedKmh: currSpdA,
      avgSpeedKmhA: currSpdA,
      avgSpeedKmhB: currSpdB,
      avgSpeedKmhC: currSpdC,
      tdnMs: effTdnA,
      tdnMsA: effTdnA,
      tdnMsB: effTdnB,
      tdnMsC: effTdnC,
      idealTimeMs: msA,
      idealTimeStr: formatIdealSingleHourCentisMs(msA),
      idealTimeMsA: msA,
      idealTimeMsB: msB,
      idealTimeMsC: msC,
      idealTimeStrA: formatIdealSingleHourCentisMs(msA),
      idealTimeStrB: formatIdealSingleHourCentisMs(msB),
      idealTimeStrC: formatIdealSingleHourCentisMs(msC),
    };
  });

  // 3. Preenchimento dos tempos de início/fim de cada trecho (sectionStartTimeMs / sectionEndTimeMs)
  const sectionBounds = new Map<number, { startMs: number; endMs: number }>();
  for (let i = 0; i < computedRows.length; i += 1) {
    const sec = computedRows[i].section ?? 1;
    const tMs = computedRows[i].idealTimeMs ?? 0;
    const nextMs = i + 1 < computedRows.length ? computedRows[i + 1].idealTimeMs ?? tMs : tMs;
    const existing = sectionBounds.get(sec);
    if (!existing) {
      sectionBounds.set(sec, { startMs: tMs, endMs: nextMs });
    } else {
      existing.endMs = nextMs;
    }
  }

  return computedRows.map((row) => {
    const bounds = sectionBounds.get(row.section ?? 1);
    if (!bounds) return row;
    return {
      ...row,
      sectionStartTimeMs: bounds.startMs,
      sectionEndTimeMs: bounds.endMs,
      sectionDurationMs: Math.max(0, bounds.endMs - bounds.startMs),
    };
  });
}

export function recalculateRoadbookMultiSpeeds(
  tulipas: RoadbookTulipa[],
  mode: RoadbookSpeedMode = 'abc'
): RoadbookTulipa[] {
  return calculateRoadbookIdealTimes(tulipas, mode);
}

/**
 * Projeta uma planilha A/B/C para o motor de navegação usar a velocidade, TDN (D/N) e os
 * tempos ideais exatos da letra selecionada (ou da categoria da dupla).
 */
export function projectRoadbookForTier(
  roadbook: ParsedRoadbook,
  tier: SpeedTier,
  options?: { includeHiddenSecretPcs?: boolean }
): ParsedRoadbook {
  const baseCalculated = calculateRoadbookIdealTimes(
    roadbook.tulipas,
    roadbook.speedMode || 'abc'
  );
  const supportsAbc = roadbookSupportsAbcSpeeds(roadbook);
  const visibleOnly = options?.includeHiddenSecretPcs
    ? baseCalculated
    : baseCalculated.filter((t) => !t.isHiddenSecretPc);

  const sectionBounds = new Map<number, { startMs: number; endMs: number }>();
  const projectedBase = visibleOnly.map((t, idx) => {
    const prevVisible = idx > 0 ? visibleOnly[idx - 1] : null;
    const interKm = prevVisible
      ? Number(Math.max(0, t.totalKm - prevVisible.totalKm).toFixed(3))
      : 0;
    const speed = supportsAbc ? getTulipaSpeedForTier(t, tier) : t.avgSpeedKmh ?? null;
    const tdnMs = supportsAbc ? getTulipaTdnMsForTier(t, tier) : t.tdnMs ?? null;
    const idealMs = !supportsAbc
      ? t.idealTimeMs
      : tier === 'A'
        ? t.idealTimeMsA ?? t.idealTimeMs
        : tier === 'B'
          ? t.idealTimeMsB ?? t.idealTimeMs
          : t.idealTimeMsC ?? t.idealTimeMs;
    const idealStr =
      idealMs !== null && idealMs !== undefined
        ? formatIdealSingleHourCentisMs(idealMs)
        : t.idealTimeStr;
    return {
      ...t,
      tulipa: idx + 1,
      interKm,
      avgSpeedKmh: speed,
      tdnMs,
      idealTimeMs: idealMs ?? null,
      idealTimeStr: idealStr,
    };
  });

  for (let i = 0; i < projectedBase.length; i += 1) {
    const sec = projectedBase[i].section ?? 1;
    const tMs = projectedBase[i].idealTimeMs ?? 0;
    const nextMs =
      i + 1 < projectedBase.length ? projectedBase[i + 1].idealTimeMs ?? tMs : tMs;
    const existing = sectionBounds.get(sec);
    if (!existing) {
      sectionBounds.set(sec, { startMs: tMs, endMs: nextMs });
    } else {
      existing.endMs = nextMs;
    }
  }

  const projected = projectedBase.map((row) => {
    const bounds = sectionBounds.get(row.section ?? 1);
    if (!bounds) return row;
    return {
      ...row,
      sectionStartTimeMs: bounds.startMs,
      sectionEndTimeMs: bounds.endMs,
      sectionDurationMs: Math.max(0, bounds.endMs - bounds.startMs),
    };
  });

  return {
    ...roadbook,
    tulipas: projected,
  };
}

/**
 * Ancora o horário de largada HH:MM:SS estritamente na data local de HOJE do dispositivo,
 * ignorando event.date / raceDate antigos para garantir T.NAV e contagem regressiva exatos no dia da prova.
 */
export function getTodayLocalStartTimestampMs(
  startTimeStr: string,
  referenceNowMs = Date.now()
): number | null {
  const parts = String(startTimeStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!parts) return null;
  const hh = Number(parts[1]);
  const mm = Number(parts[2]);
  const ss = parts[3] ? Number(parts[3]) : 0;
  if (
    !Number.isFinite(hh) ||
    !Number.isFinite(mm) ||
    !Number.isFinite(ss) ||
    hh < 0 ||
    hh > 23 ||
    mm < 0 ||
    mm > 59 ||
    ss < 0 ||
    ss > 59
  ) {
    return null;
  }
  const today = new Date(referenceNowMs);
  today.setHours(hh, mm, ss, 0);
  return today.getTime();
}

export function resolveTulipaAferMode(tulipa?: Partial<RoadbookTulipa> | null): AferMode {
  if (!tulipa) return 'none';
  if (tulipa.aferMode) return tulipa.aferMode;
  return tulipa.isCalibrationMark ? 'checkpoint' : 'none';
}

export function getRaceMilestoneLabel(milestone?: RaceMilestoneKind | null): string | null {
  switch (milestone) {
    case 'official_start':
      return 'LARGADA OFICIAL';
    case 'official_finish':
      return 'FIM DE PROVA';
    case 'disp_start':
      return 'INÍCIO DE DESLOCAMENTO';
    case 'disp_end':
      return 'FIM DE DESLOCAMENTO';
    case 'neutral_start':
      return 'INÍCIO DE NEUTRO';
    case 'neutral_end':
      return 'FIM DE NEUTRO';
    default:
      return null;
  }
}

export function getAferBannerLabel(mode?: AferMode | null): string | null {
  switch (mode) {
    case 'start':
      return 'INÍCIO DE AFERIÇÃO';
    case 'end':
      return 'FIM DE AFERIÇÃO - ZERAR ODÔMETRO';
    case 'checkpoint':
      return 'AFER';
    default:
      return null;
  }
}



