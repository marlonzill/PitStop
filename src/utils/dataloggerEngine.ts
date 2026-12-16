import type {
  DataloggerSubmission,
  DataloggerTrackPoint,
  DataloggerTrackSample,
  EventCheckPoint,
  PcPassageResult,
  RallyEvent,
  RoadbookTulipa,
  SpeedTier,
  TeamRegistration,
} from '../types/rally';
import {
  calculateRoadbookIdealTimes,
  computeCbaTenthsPointsFromDeltaSec,
  computeSubTickClosestApproach,
  formatClockMs,
  getCategorySpeedTierForEvent,
  getTodayLocalStartTimestampMs,
  getTulipaSpeedForTier,
  getTulipaTdnMsForTier,
  haversineMeters,
  parseRaceStartTimestampMs,
  roadbookSupportsAbcSpeeds,
} from './rallyEngine';

export const CBA_CEILING_PENALTY_POINTS = 6000;
export const CBA_CEILING_SECONDS = 600;
export const CBA_NX_MAX_POINTS = 1800; // 180,0s * 10 décimos
export const CBA_NI_MAX_POINTS = 10; // 1,0s * 10 décimos

export function applyOfficialCbaDiscards(passages: PcPassageResult[]): {
  pcPassages: PcPassageResult[];
  stageTotals: Record<string, number>;
  totalPoints: number;
} {
  // 1. Normaliza flags de teto (6000 pts / >= 600s / NAO_PASSOU) e limpa descartes anteriores
  const normalized: PcPassageResult[] = passages.map((row) => {
    const cleanSigned = row.signedPoints ?? 0;
    const cleanAbs = Math.abs(cleanSigned || row.absPoints || 0);
    const isMissedOrCeiling =
      row.status === 'NAO_PASSOU' ||
      row.discardReason === 'ceiling' ||
      cleanAbs >= CBA_CEILING_PENALTY_POINTS ||
      (row.diffSec !== null && Math.abs(row.diffSec) >= CBA_CEILING_SECONDS);

    if (isMissedOrCeiling) {
      return {
        ...row,
        absPoints: CBA_CEILING_PENALTY_POINTS,
        signedPoints: CBA_CEILING_PENALTY_POINTS,
        discarded: false,
        discardReason: 'ceiling',
      };
    }

    return {
      ...row,
      signedPoints: cleanSigned,
      absPoints: cleanAbs,
      discarded: false,
      discardReason: undefined,
    };
  });

  // 2. Agrupa por etapa (Prova 1, Prova 2, ...) mantendo a ordem original
  const stageIndices = new Map<string, number[]>();
  normalized.forEach((row, idx) => {
    const stage = row.stageName || 'Prova 1';
    const arr = stageIndices.get(stage) || [];
    arr.push(idx);
    stageIndices.set(stage, arr);
  });

  // 3. Aplica (N-x) e (N-i) por etapa sobre pcsValidos
  for (const indices of stageIndices.values()) {
    const validIndices = indices.filter((idx) => {
      const r = normalized[idx];
      return (
        r.status === 'PASSOU' &&
        r.discardReason !== 'ceiling' &&
        r.absPoints < CBA_CEILING_PENALTY_POINTS
      );
    });

    const pcsValidos = validIndices.length;
    if (pcsValidos === 0) continue;

    // (N-x): Descarte de Atraso -> Math.ceil(0.03 * pcsValidos) piores atrasados entre +1 e +1.800 pts
    const nxQuota = Math.ceil(0.03 * pcsValidos);
    const nxCandidates = validIndices
      .filter((idx) => {
        const r = normalized[idx];
        return r.signedPoints > 0 && r.absPoints >= 1 && r.absPoints <= CBA_NX_MAX_POINTS;
      })
      .sort((a, b) => {
        const diff = normalized[b].absPoints - normalized[a].absPoints;
        if (diff !== 0) return diff;
        return normalized[a].pcNumber - normalized[b].pcNumber;
      });

    for (let i = 0; i < Math.min(nxQuota, nxCandidates.length); i += 1) {
      const targetIdx = nxCandidates[i];
      normalized[targetIdx] = {
        ...normalized[targetIdx],
        discarded: true,
        discardReason: 'N-x',
      };
    }

    // (N-i): Descarte de Microvariações -> Math.ceil(0.03 * pcsValidos) piores PCs válidos com |erro| entre 1 e 10 pts
    const niQuota = Math.ceil(0.03 * pcsValidos);
    const niCandidates = validIndices
      .filter((idx) => {
        const r = normalized[idx];
        return !r.discarded && r.absPoints >= 1 && r.absPoints <= CBA_NI_MAX_POINTS;
      })
      .sort((a, b) => {
        const diff = normalized[b].absPoints - normalized[a].absPoints;
        if (diff !== 0) return diff;
        const aEarly = normalized[a].signedPoints < 0 ? 0 : 1;
        const bEarly = normalized[b].signedPoints < 0 ? 0 : 1;
        if (aEarly !== bEarly) return aEarly - bEarly;
        return normalized[a].pcNumber - normalized[b].pcNumber;
      });

    for (let i = 0; i < Math.min(niQuota, niCandidates.length); i += 1) {
      const targetIdx = niCandidates[i];
      normalized[targetIdx] = {
        ...normalized[targetIdx],
        discarded: true,
        discardReason: 'N-i',
      };
    }
  }

  // 4. Recalcula totais por etapa e acumulados PC a PC usando Math.abs(signedPoints) para não descartados
  const stageTotals: Record<string, number> = {};
  const pcPassages = normalized.map((row) => {
    const stage = row.stageName || 'Prova 1';
    const prev = stageTotals[stage] || 0;
    const pcAbs = Math.abs(row.signedPoints);
    const effective = row.discarded ? 0 : pcAbs;
    const nextAcc = prev + effective;
    stageTotals[stage] = nextAcc;
    return {
      ...row,
      absPoints: pcAbs,
      inPcPoints: pcAbs,
      upToPcPoints: nextAcc,
    };
  });

  const totalPoints = Object.values(stageTotals).reduce((sum, val) => sum + val, 0);
  return { pcPassages, stageTotals, totalPoints };
}

/**
 * Garante que submissões carregadas de armazenamento/servidor estejam estritamente
 * calculadas em décimos de segundo (Math.trunc(deltaSec * 10)), com teto 6.000 pts
 * e descartes oficiais CBA (N-x e N-i) consistentes.
 */
export function normalizeDataloggerSubmissionCba(
  sub: DataloggerSubmission
): DataloggerSubmission {
  if (!sub.pcPassages || sub.pcPassages.length === 0) return sub;

  const rescored = sub.pcPassages.map((row) => {
    if (row.status === 'NAO_PASSOU') {
      return {
        ...row,
        signedPoints: CBA_CEILING_PENALTY_POINTS,
        absPoints: CBA_CEILING_PENALTY_POINTS,
        discardReason: 'ceiling' as const,
      };
    }
    if (row.diffSec !== null && Number.isFinite(row.diffSec)) {
      if (Math.abs(row.diffSec) >= CBA_CEILING_SECONDS) {
        return {
          ...row,
          signedPoints: CBA_CEILING_PENALTY_POINTS,
          absPoints: CBA_CEILING_PENALTY_POINTS,
          discardReason: 'ceiling' as const,
        };
      }
      const { signedPoints, absPoints } = computeCbaTenthsPointsFromDeltaSec(row.diffSec);
      return {
        ...row,
        signedPoints,
        absPoints,
        discardReason: row.discardReason === 'ceiling' ? undefined : row.discardReason,
      };
    }
    return row;
  });

  const { pcPassages, stageTotals, totalPoints } = applyOfficialCbaDiscards(rescored);
  return {
    ...sub,
    pcPassages,
    stageTotals,
    totalPoints,
  };
}

/**
 * Calcula o Tempo Ideal acumulado (ms) em uma quilometragem qualquer
 * percorrendo a sequência de tulipas/médias e neutralizações levantadas.
 */
export function computeSurveyPcIdealTimeMs(
  tulipas: RoadbookTulipa[],
  targetKm: number,
  tier: SpeedTier = 'A'
): number {
  if (!tulipas || tulipas.length === 0) return 0;
  const hasPrecomputed = tulipas.every(
    (t) =>
      t.idealTimeMs !== null &&
      t.idealTimeMs !== undefined &&
      (tier === 'A' ||
        (tier === 'B' ? t.idealTimeMsB !== undefined : t.idealTimeMsC !== undefined))
  );
  const resolved = hasPrecomputed
    ? tulipas
    : calculateRoadbookIdealTimes(
        tulipas,
        roadbookSupportsAbcSpeeds({
          id: 'tmp',
          eventName: 'tmp',
          fileName: 'tmp',
          sourceFormat: 'SURVEY',
          tulipas,
          countV: 0,
          countD: 0,
          countN: 0,
          totalKm: tulipas[tulipas.length - 1]?.totalKm ?? 0,
        })
          ? 'abc'
          : 'single'
      );
  const sorted = [...resolved].sort((a, b) => a.totalKm - b.totalKm);

  let lastIdx = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i].totalKm <= targetKm) {
      lastIdx = i;
    } else {
      break;
    }
  }

  const pickIdealMs = (row: RoadbookTulipa): number | null => {
    const tierIdeal =
      tier === 'A'
        ? row.idealTimeMsA
        : tier === 'B'
          ? row.idealTimeMsB
          : row.idealTimeMsC;
    if (tierIdeal !== undefined && tierIdeal !== null && Number.isFinite(tierIdeal)) {
      return tierIdeal;
    }
    if (tier === 'A' && row.idealTimeMs !== null && Number.isFinite(row.idealTimeMs)) {
      return row.idealTimeMs;
    }
    return null;
  };

  let accMs = 0;
  for (let i = 0; i <= lastIdx; i += 1) {
    const curr = sorted[i];
    const explicitIdeal = pickIdealMs(curr);
    if (explicitIdeal !== null) {
      accMs = explicitIdeal;
    } else if (i > 0) {
      const prev = sorted[i - 1];
      const dKm = Math.max(0, curr.totalKm - prev.totalKm);
      const prevSpd = getTulipaSpeedForTier(prev, tier);
      const speed = prevSpd && prevSpd > 0 ? prevSpd : 40;
      if (dKm > 0) {
        accMs += (dKm / speed) * 3_600_000;
      }
      const prevTdn = getTulipaTdnMsForTier(prev, tier);
      if (prev.type === 'N' && prevTdn && prevTdn > 0) {
        accMs += prevTdn;
      }
    }
  }

  const anchor = sorted[lastIdx];
  const next = lastIdx + 1 < sorted.length ? sorted[lastIdx + 1] : null;
  const remainingKm = Math.max(0, targetKm - anchor.totalKm);
  if (remainingKm > 0) {
    const nextIdeal = next ? pickIdealMs(next) : null;
    if (
      next &&
      nextIdeal !== null &&
      next.totalKm > anchor.totalKm &&
      (anchor.type === 'D' || anchor.type === 'N')
    ) {
      const ratio = remainingKm / (next.totalKm - anchor.totalKm);
      accMs += ratio * (nextIdeal - accMs);
    } else {
      const anchorSpd = getTulipaSpeedForTier(anchor, tier);
      const fallbackSpd = sorted
        .map((t) => getTulipaSpeedForTier(t, tier))
        .find((s) => s && s > 0);
      const speed = anchorSpd && anchorSpd > 0 ? anchorSpd : fallbackSpd || 40;
      accMs += (remainingKm / speed) * 3_600_000;
      const anchorTdn = getTulipaTdnMsForTier(anchor, tier);
      if (anchor.type === 'N' && anchorTdn && anchorTdn > 0 && remainingKm > 0.002) {
        accMs += anchorTdn;
      }
    }
  }

  return Math.max(0, Math.round(accMs));
}

function interpolateSpeedAtTimestamp(
  trail: DataloggerTrackPoint[],
  targetTs: number
): number | null {
  if (trail.length === 0) return null;
  if (trail.length === 1) {
    return Number.isFinite(trail[0].speedKmh) ? Number(trail[0].speedKmh.toFixed(1)) : null;
  }
  for (let i = 1; i < trail.length; i += 1) {
    const a = trail[i - 1];
    const b = trail[i];
    if (targetTs >= a.ts && targetTs <= b.ts) {
      const span = Math.max(1, b.ts - a.ts);
      const ratio = (targetTs - a.ts) / span;
      const spd = a.speedKmh + (b.speedKmh - a.speedKmh) * ratio;
      return Number.isFinite(spd) ? Number(spd.toFixed(1)) : null;
    }
  }
  const nearest = Math.abs(targetTs - trail[0].ts) < Math.abs(targetTs - trail[trail.length - 1].ts)
    ? trail[0]
    : trail[trail.length - 1];
  return Number.isFinite(nearest.speedKmh) ? Number(nearest.speedKmh.toFixed(1)) : null;
}

/**
 * Gera a apuração completa de passagem PC a PC usando projeção ortogonal sub-tick
 * sobre a trilha gravada pelo Datalogger (resolução de 0.01s), seleção travada
 * da Média A/B/C conforme o mapeamento do evento e descartes oficiais CBA.
 */
export function scoreDataloggerAgainstPcs(params: {
  trackPoints: DataloggerTrackPoint[];
  event: RallyEvent;
  team: TeamRegistration;
  raceDate?: string;
  missedPenaltyPoints?: number;
  deviceLabel?: string;
}): DataloggerSubmission {
  const { trackPoints, event, team, missedPenaltyPoints = CBA_CEILING_PENALTY_POINTS } = params;
  const sortedPcs = [...(event.pcs || [])].sort((a, b) => a.number - b.number);
  const trail = [...trackPoints].sort((a, b) => a.ts - b.ts);
  const referenceTrackMs =
    trail.length > 0 && Number.isFinite(trail[0].ts) ? trail[0].ts : Date.now();
  const raceDate = params.raceDate || new Date(referenceTrackMs).toISOString().slice(0, 10);
  let startWallMs =
    getTodayLocalStartTimestampMs(team.startTime || '08:00:00', referenceTrackMs) ??
    parseRaceStartTimestampMs(raceDate, team.startTime || '08:00:00');
  if (trail.length > 0 && Number.isFinite(trail[0].ts)) {
    const firstTs = trail[0].ts;
    if (startWallMs - firstTs > 43_200_000) {
      startWallMs -= 86_400_000;
    } else if (firstTs - startWallMs > 43_200_000) {
      startWallMs += 86_400_000;
    }
  }

  const tulipas = event.roadbook?.tulipas || [];
  const tier = getCategorySpeedTierForEvent(event, team.category);
  const hasAbc = roadbookSupportsAbcSpeeds(event.roadbook);

  const rawPassages: PcPassageResult[] = sortedPcs.map((pc: EventCheckPoint) => {
    const effectiveIdealMs =
      hasAbc && tulipas.length > 0
        ? computeSurveyPcIdealTimeMs(tulipas, pc.km, tier)
        : pc.idealTimeMs;
    const idealClockMs = startWallMs + effectiveIdealMs;
    const idealClockStr = formatClockMs(idealClockMs, true);
    const radius = pc.radiusM > 0 ? pc.radiusM : 15;

    let bestDistM = Number.POSITIVE_INFINITY;
    let bestTs: number | null = null;

    if (trail.length === 1) {
      const p = trail[0];
      const d = haversineMeters(p.lat, p.lon, pc.lat, pc.lon);
      if (d <= radius) {
        bestDistM = d;
        bestTs = p.ts;
      }
    } else {
      for (let i = 1; i < trail.length; i += 1) {
        const p1 = trail[i - 1];
        const p2 = trail[i];
        const quickDist = haversineMeters(p2.lat, p2.lon, pc.lat, pc.lon);
        if (quickDist > Math.max(250, radius * 6)) continue;

        const cpa = computeSubTickClosestApproach(
          {
            lat: p1.lat,
            lon: p1.lon,
            timestampMs: p1.ts,
            accuracyM: p1.accuracyM,
          },
          {
            lat: p2.lat,
            lon: p2.lon,
            timestampMs: p2.ts,
            accuracyM: p2.accuracyM,
          },
          pc.lat,
          pc.lon
        );

        if (cpa.minDistanceM <= radius && cpa.minDistanceM < bestDistM) {
          bestDistM = cpa.minDistanceM;
          bestTs = cpa.bestTimestampMs;
        }
      }
    }

    if (bestTs === null) {
      return {
        pcId: pc.id,
        pcNumber: pc.number,
        stageName: pc.stageName || 'Prova 1',
        km: pc.km,
        idealTimeMs: effectiveIdealMs,
        idealClockStr,
        passageTimeMs: null,
        passageClockStr: '--:--:--.--',
        diffSec: null,
        signedPoints: missedPenaltyPoints,
        absPoints: missedPenaltyPoints,
        discarded: false,
        discardReason: 'ceiling',
        status: 'NAO_PASSOU',
        minDistanceM: Number.isFinite(bestDistM) ? Number(bestDistM.toFixed(2)) : null,
        speedKmh: null,
      };
    }

    const deltaSegundos = (bestTs - idealClockMs) / 1000;
    const diffSec = Number(deltaSegundos.toFixed(3));
    if (Math.abs(deltaSegundos) >= CBA_CEILING_SECONDS) {
      return {
        pcId: pc.id,
        pcNumber: pc.number,
        stageName: pc.stageName || 'Prova 1',
        km: pc.km,
        idealTimeMs: effectiveIdealMs,
        idealClockStr,
        passageTimeMs: bestTs,
        passageClockStr: formatClockMs(bestTs, true),
        diffSec,
        signedPoints: missedPenaltyPoints,
        absPoints: missedPenaltyPoints,
        discarded: false,
        discardReason: 'ceiling',
        status: 'PASSOU',
        minDistanceM: Number(bestDistM.toFixed(2)),
        speedKmh: interpolateSpeedAtTimestamp(trail, bestTs),
      };
    }

    const { signedPoints, absPoints } = computeCbaTenthsPointsFromDeltaSec(deltaSegundos);

    return {
      pcId: pc.id,
      pcNumber: pc.number,
      stageName: pc.stageName || 'Prova 1',
      km: pc.km,
      idealTimeMs: effectiveIdealMs,
      idealClockStr,
      passageTimeMs: bestTs,
      passageClockStr: formatClockMs(bestTs, true),
      diffSec,
      signedPoints,
      absPoints,
      discarded: false,
      status: 'PASSOU',
      minDistanceM: Number(bestDistM.toFixed(2)),
      speedKmh: interpolateSpeedAtTimestamp(trail, bestTs),
    };
  });

  const { pcPassages, stageTotals, totalPoints } = applyOfficialCbaDiscards(rawPassages);

  // Amostragem decimada do traçado (~450 pontos máx) para visualização comparativa no mapa
  const maxSamples = 450;
  const step = trail.length > maxSamples ? Math.ceil(trail.length / maxSamples) : 1;
  const sampledTrack: DataloggerTrackSample[] = [];
  for (let i = 0; i < trail.length; i += step) {
    const pt = trail[i];
    const idealMs = tulipas.length > 0 ? computeSurveyPcIdealTimeMs(tulipas, pt.odometerKm, tier) : 0;
    const deltaSec =
      tulipas.length > 0
        ? Number(((pt.ts - (startWallMs + idealMs)) / 1000).toFixed(2))
        : 0;
    sampledTrack.push({
      ...pt,
      deltaSec,
    });
  }
  if (trail.length > 1 && (trail.length - 1) % step !== 0) {
    const last = trail[trail.length - 1];
    const idealMs = tulipas.length > 0 ? computeSurveyPcIdealTimeMs(tulipas, last.odometerKm, tier) : 0;
    sampledTrack.push({
      ...last,
      deltaSec:
        tulipas.length > 0
          ? Number(((last.ts - (startWallMs + idealMs)) / 1000).toFixed(2))
          : 0,
    });
  }

  const nowIso = new Date().toISOString();
  const firstTrackIso =
    trail.length > 0 && Number.isFinite(trail[0].ts)
      ? new Date(trail[0].ts).toISOString()
      : nowIso;

  return {
    id: `dl_${event.id}_${team.teamId}`,
    eventId: event.id,
    teamId: team.teamId,
    carNumber: team.carNumber,
    category: team.category,
    pilotName: team.pilotName,
    pilotEmail: team.pilotEmail,
    navigatorName: team.navigatorName,
    navigatorEmail: team.navigatorEmail,
    startTime: team.startTime,
    submittedAtIso: nowIso,
    createdAtIso: firstTrackIso,
    updatedAtIso: nowIso,
    deviceLabel: params.deviceLabel || 'PitStop App GNSS',
    syncedToServer: false,
    trackPointsCount: trail.length,
    trackPoints: sampledTrack,
    pcPassages,
    stageTotals,
    totalPoints,
  };
}
