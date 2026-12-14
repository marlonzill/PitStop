import type {
  ParsedRoadbook,
  PassageRecord,
  PendingCandidate,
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
 * Scoring rule:
 * - Only type === 'V' (Velocidade média) counts points.
 * - Types 'D' (Deslocamento) and 'N' (Neutralização) or blank always score 0 points.
 * - For 'V': 1 point per second early OR late (Math.round(Math.abs(diffSec))).
 */
export function computePassageScore(
  type: TulipaType,
  idealAbsoluteMs: number | null,
  actualTimestampMs: number
): { diffSec: number | null; points: number } {
  if (idealAbsoluteMs === null) {
    return { diffSec: null, points: 0 };
  }

  const diffSec = Number(((actualTimestampMs - idealAbsoluteMs) / 1000).toFixed(3));
  if (type !== 'V') {
    return { diffSec, points: 0 };
  }

  const points = Math.round(Math.abs(diffSec));
  return { diffSec, points };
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

export function roadbookSupportsAbcSpeeds(rb?: ParsedRoadbook | null): boolean {
  if (!rb) return false;
  if (rb.speedMode === 'abc') return true;
  return rb.tulipas.some(
    (t) =>
      (t.avgSpeedKmhA !== undefined && t.avgSpeedKmhA !== null) ||
      (t.avgSpeedKmhB !== undefined && t.avgSpeedKmhB !== null) ||
      (t.avgSpeedKmhC !== undefined && t.avgSpeedKmhC !== null)
  );
}

/**
 * Recalcula os tempos ideais acumulados (A, B e C) e a coluna de parcial/displayKm
 * ao longo de todas as tulipas da planilha, respeitando neutralizações (tdnMs)
 * e marcas 0.000 de zeramento do odômetro parcial.
 */
export function recalculateRoadbookMultiSpeeds(
  tulipas: RoadbookTulipa[],
  mode: RoadbookSpeedMode = 'abc'
): RoadbookTulipa[] {
  if (tulipas.length === 0) return [];
  let accA = 0;
  let accB = 0;
  let accC = 0;
  let currentSection = 1;
  let lastPartialResetKm = tulipas[0].totalKm || 0;

  return tulipas.map((curr, idx) => {
    if (idx === 0) {
      lastPartialResetKm = curr.totalKm || 0;
      const spdA = curr.type === 'N' ? 0 : curr.avgSpeedKmhA ?? curr.avgSpeedKmh ?? 45;
      const spdB =
        mode === 'single'
          ? spdA
          : curr.type === 'N'
            ? 0
            : curr.avgSpeedKmhB ?? Math.max(20, spdA - 5);
      const spdC =
        mode === 'single'
          ? spdA
          : curr.type === 'N'
            ? 0
            : curr.avgSpeedKmhC ?? Math.max(15, spdA - 10);
      return {
        ...curr,
        tulipa: 1,
        section: 1,
        interKm: 0,
        displayKm: curr.resetsOdometer ? 0 : Number((curr.totalKm - lastPartialResetKm).toFixed(3)),
        speedMode: mode,
        avgSpeedKmh: curr.type === 'N' ? 0 : spdA,
        avgSpeedKmhA: curr.type === 'N' ? 0 : spdA,
        avgSpeedKmhB: curr.type === 'N' ? 0 : spdB,
        avgSpeedKmhC: curr.type === 'N' ? 0 : spdC,
        idealTimeMs: 0,
        idealTimeStr: formatIdealCentisMs(0),
        idealTimeMsA: 0,
        idealTimeMsB: 0,
        idealTimeMsC: 0,
        idealTimeStrA: formatIdealCentisMs(0),
        idealTimeStrB: formatIdealCentisMs(0),
        idealTimeStrC: formatIdealCentisMs(0),
      };
    }

    const prev = tulipas[idx - 1];
    const dKm = Math.max(0, curr.totalKm - prev.totalKm);

    const prevSpdA = prev.type === 'N' ? 0 : prev.avgSpeedKmhA ?? prev.avgSpeedKmh ?? 45;
    const prevSpdB =
      mode === 'single'
        ? prevSpdA
        : prev.type === 'N'
          ? 0
          : prev.avgSpeedKmhB ?? Math.max(20, prevSpdA - 5);
    const prevSpdC =
      mode === 'single'
        ? prevSpdA
        : prev.type === 'N'
          ? 0
          : prev.avgSpeedKmhC ?? Math.max(15, prevSpdA - 10);

    if (prev.type === 'N' && prev.tdnMs && prev.tdnMs > 0) {
      accA += prev.tdnMs;
      accB += prev.tdnMs;
      accC += prev.tdnMs;
    }

    if (dKm > 0) {
      if (prevSpdA > 0) accA += Math.round((dKm / prevSpdA) * 3_600_000);
      if (prevSpdB > 0) accB += Math.round((dKm / prevSpdB) * 3_600_000);
      if (prevSpdC > 0) accC += Math.round((dKm / prevSpdC) * 3_600_000);
    }

    const currSpdA = curr.type === 'N' ? 0 : curr.avgSpeedKmhA ?? curr.avgSpeedKmh ?? prevSpdA;
    const currSpdB =
      mode === 'single'
        ? currSpdA
        : curr.type === 'N'
          ? 0
          : curr.avgSpeedKmhB ?? Math.max(20, currSpdA - 5);
    const currSpdC =
      mode === 'single'
        ? currSpdA
        : curr.type === 'N'
          ? 0
          : curr.avgSpeedKmhC ?? Math.max(15, currSpdA - 10);

    // Regra oficial: qualquer mudança de regime (início de D, início de N, saída de N,
    // entrada em V ou troca de média V/D) incrementa automaticamente (+1) o número do trecho.
    const currTypeNorm = curr.type || 'V';
    const prevTypeNorm = prev.type || 'V';
    const typeChanged = currTypeNorm !== prevTypeNorm;
    const neutralTrigger = currTypeNorm === 'N' || prevTypeNorm === 'N';
    const speedChanged =
      currTypeNorm !== 'N' &&
      (Math.round(currSpdA) !== Math.round(prevSpdA) ||
        (mode === 'abc' &&
          (Math.round(currSpdB) !== Math.round(prevSpdB) ||
            Math.round(currSpdC) !== Math.round(prevSpdC))));
    if (typeChanged || neutralTrigger || speedChanged) {
      currentSection += 1;
    }

    const displayKm = Number(Math.max(0, curr.totalKm - lastPartialResetKm).toFixed(3));
    if (curr.resetsOdometer) {
      lastPartialResetKm = curr.totalKm;
    }

    return {
      ...curr,
      tulipa: idx + 1,
      section: currentSection,
      interKm: Number(dKm.toFixed(3)),
      displayKm,
      speedMode: mode,
      avgSpeedKmh: curr.type === 'N' ? 0 : currSpdA,
      avgSpeedKmhA: curr.type === 'N' ? 0 : currSpdA,
      avgSpeedKmhB: curr.type === 'N' ? 0 : currSpdB,
      avgSpeedKmhC: curr.type === 'N' ? 0 : currSpdC,
      idealTimeMs: accA,
      idealTimeStr: formatIdealCentisMs(accA),
      idealTimeMsA: accA,
      idealTimeMsB: accB,
      idealTimeMsC: accC,
      idealTimeStrA: formatIdealCentisMs(accA),
      idealTimeStrB: formatIdealCentisMs(accB),
      idealTimeStrC: formatIdealCentisMs(accC),
    };
  });
}

/**
 * Projeta uma planilha A/B/C para o motor de navegação usar a velocidade e os
 * tempos ideais exatos da letra selecionada (ou da categoria da dupla).
 */
export function projectRoadbookForTier(
  roadbook: ParsedRoadbook,
  tier: SpeedTier,
  options?: { includeHiddenSecretPcs?: boolean }
): ParsedRoadbook {
  const baseCalculated = recalculateRoadbookMultiSpeeds(
    roadbook.tulipas,
    roadbook.speedMode || 'abc'
  );
  const supportsAbc = roadbookSupportsAbcSpeeds(roadbook);
  const visibleOnly = options?.includeHiddenSecretPcs
    ? baseCalculated
    : baseCalculated.filter((t) => !t.isHiddenSecretPc);

  const projected = visibleOnly.map((t, idx) => {
    const prevVisible = idx > 0 ? visibleOnly[idx - 1] : null;
    const interKm = prevVisible
      ? Number(Math.max(0, t.totalKm - prevVisible.totalKm).toFixed(3))
      : 0;
    const speed = supportsAbc ? getTulipaSpeedForTier(t, tier) : t.avgSpeedKmh ?? null;
    const idealMs = !supportsAbc
      ? t.idealTimeMs
      : tier === 'A'
        ? t.idealTimeMsA ?? t.idealTimeMs
        : tier === 'B'
          ? t.idealTimeMsB ?? t.idealTimeMs
          : t.idealTimeMsC ?? t.idealTimeMs;
    const idealStr =
      idealMs !== null && idealMs !== undefined
        ? formatIdealCentisMs(idealMs)
        : t.idealTimeStr;
    return {
      ...t,
      tulipa: idx + 1,
      interKm,
      avgSpeedKmh: speed,
      idealTimeMs: idealMs ?? null,
      idealTimeStr: idealStr,
    };
  });

  return {
    ...roadbook,
    tulipas: projected,
  };
}

