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
  computeSubTickClosestApproach,
  formatClockMs,
  getSpeedTierForCategory,
  getTulipaSpeedForTier,
  haversineMeters,
  parseRaceStartTimestampMs,
  roadbookSupportsAbcSpeeds,
} from './rallyEngine';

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
  const sorted = [...tulipas].sort((a, b) => a.totalKm - b.totalKm);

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
        accMs += Math.round((dKm / speed) * 3_600_000);
      }
      if (prev.type === 'N' && prev.tdnMs && prev.tdnMs > 0) {
        accMs += prev.tdnMs;
      }
    }
  }

  const anchor = sorted[lastIdx];
  const remainingKm = Math.max(0, targetKm - anchor.totalKm);
  if (remainingKm > 0) {
    const anchorSpd = getTulipaSpeedForTier(anchor, tier);
    const fallbackSpd = sorted
      .map((t) => getTulipaSpeedForTier(t, tier))
      .find((s) => s && s > 0);
    const speed = anchorSpd && anchorSpd > 0 ? anchorSpd : fallbackSpd || 40;
    accMs += Math.round((remainingKm / speed) * 3_600_000);
  }
  if (anchor.type === 'N' && anchor.tdnMs && anchor.tdnMs > 0 && remainingKm > 0.002) {
    accMs += anchor.tdnMs;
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
 * sobre a trilha gravada pelo Datalogger (resolução de 0.01s) e seleção automática
 * da Média A/B/C conforme a categoria da dupla.
 */
export function scoreDataloggerAgainstPcs(params: {
  trackPoints: DataloggerTrackPoint[];
  event: RallyEvent;
  team: TeamRegistration;
  raceDate?: string;
  missedPenaltyPoints?: number;
}): DataloggerSubmission {
  const { trackPoints, event, team, missedPenaltyPoints = 900 } = params;
  const raceDate = params.raceDate || event.date || new Date().toISOString().slice(0, 10);
  const startWallMs = parseRaceStartTimestampMs(raceDate, team.startTime || '08:00:00');

  const sortedPcs = [...(event.pcs || [])].sort((a, b) => a.number - b.number);
  const trail = [...trackPoints].sort((a, b) => a.ts - b.ts);
  const tulipas = event.roadbook?.tulipas || [];
  const tier = getSpeedTierForCategory(team.category);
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
        status: 'NAO_PASSOU',
        minDistanceM: Number.isFinite(bestDistM) ? Number(bestDistM.toFixed(2)) : null,
        speedKmh: null,
      };
    }

    const diffSec = Number(((bestTs - idealClockMs) / 1000).toFixed(2));
    const absPoints = Math.round(Math.abs(diffSec) * 10);
    const signedPoints = diffSec === 0 ? 0 : diffSec > 0 ? absPoints : -absPoints;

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
      discarded: Boolean(pc.discardable),
      status: 'PASSOU',
      minDistanceM: Number(bestDistM.toFixed(2)),
      speedKmh: interpolateSpeedAtTimestamp(trail, bestTs),
    };
  });

  const stageAccum: Record<string, number> = {};
  const pcPassages = rawPassages.map((row) => {
    const stage = row.stageName || 'Prova 1';
    const prev = stageAccum[stage] || 0;
    const effective = row.discarded ? 0 : row.absPoints;
    const nextAcc = prev + effective;
    stageAccum[stage] = nextAcc;
    return {
      ...row,
      inPcPoints: row.absPoints,
      upToPcPoints: nextAcc,
    };
  });

  const totalPoints = Object.values(stageAccum).reduce((sum, val) => sum + val, 0);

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
    submittedAtIso: new Date().toISOString(),
    syncedToServer: false,
    trackPointsCount: trail.length,
    trackPoints: sampledTrack,
    pcPassages,
    stageTotals: stageAccum,
    totalPoints,
  };
}
