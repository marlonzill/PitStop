import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  Crosshair,
  Flag,
  Gauge,
  Globe,
  Layers,
  Map as MapIcon,
  MapPin,
  Minimize2,
  Mountain,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Target,
  Trash2,
  TrendingUp,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  analyzeTrackCornersAndBraking,
  buildTrackSectors,
  computeDrivingPhaseProfile,
  computeMultiLapSectorComparison,
  computeRunSectorMetrics,
  computeSafeAverageSpeedKmh,
  computeSectorDrivingProfiles,
  detectTelemetryCriticalPoints,
  ensureTraceGForces,
  findNearestDistanceOnTraceM,
  formatStageDuration,
  getOrderedTrackTraps,
  inferRunTelemetryHz,
  interpolateSampleAtDist,
  interpolateSampleAtElapsedMs,
  isHighFreqGpsHz,
  type OptimalStageSummary,
  type RouteQuickNote,
  type RouteQuickNoteKind,
  type VelocityRun,
  type VelocitySample,
  type VelocityTrack,
} from '../utils/velocityEngine';
import { VelocityMapboxView } from './VelocityMapboxView';
export { VideoHudOverlayPanel } from './VideoHudOverlayPanel';

interface FuelTechAnalysisPanelProps {
  sessionTrack: VelocityTrack | null;
  sessionRuns: VelocityRun[];
  sessionOptimal: OptimalStageSummary;
  lap1: VelocityRun | null;
  lap2: VelocityRun | null;
  lap3: VelocityRun | null;
  lap1Samples: VelocitySample[];
  lap2Samples: VelocitySample[];
  lap3Samples: VelocitySample[];
  lapSelectorSlot?: React.ReactNode;
  onSelectRefRun?: (runId: string) => void;
  onDeleteSession?: () => void;
  onDeleteRun?: (runId: string) => void;
  routeNotes?: RouteQuickNote[];
  onAddRouteNote?: (note: RouteQuickNote) => void;
  onDeleteRouteNote?: (noteId: string) => void;
}

type MapLayerMode = 'laps' | 'speed' | 'accel' | 'delta';
type AnalysisTab = 'map' | 'charts';

function formatSectorSec(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '--.--s';
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatCompactMatrixTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '--';
  if (ms < 60000) return (ms / 1000).toFixed(2);
  const min = Math.floor(ms / 60000);
  const sec = ((ms % 60000) / 1000).toFixed(2).padStart(5, '0');
  return `${min}:${sec}`;
}

function formatCompactSignedSec(deltaSec: number | null): string {
  if (deltaSec === null || !Number.isFinite(deltaSec)) return '--';
  if (Math.abs(deltaSec) < 0.005) return '0.00';
  return `${deltaSec > 0 ? '+' : ''}${deltaSec.toFixed(2)}`;
}

function formatSignedSec(deltaSec: number | null): string {
  if (deltaSec === null || !Number.isFinite(deltaSec)) return '--';
  if (Math.abs(deltaSec) < 0.005) return '0.00s';
  return `${deltaSec > 0 ? '+' : ''}${deltaSec.toFixed(2)}s`;
}

function formatSignedKmh(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return '--';
  if (delta === 0) return '0';
  return `${delta > 0 ? '+' : ''}${delta}`;
}

function extractSampleAltitudeM(sample: VelocitySample | null | undefined): number | null {
  if (!sample) return null;
  const raw = sample as VelocitySample & { altitude?: unknown; ele?: unknown };
  for (const candidate of [raw.altitudeM, raw.altitude, raw.ele]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Gera polígonos bicolores separados acima (positivo = verde) e abaixo (negativo = vermelho)
 * da linha central neutra (midY), interpolando cruzamentos em zero.
 */
function buildBicolorAreaPolygons(
  points: Array<{ x: number; val: number }>,
  yAtVal: (v: number) => number,
  midY: number
): { posPoly: string; negPoly: string; linePts: string } {
  if (points.length < 2) {
    return { posPoly: '', negPoly: '', linePts: '' };
  }

  const mapped = points.map((p) => ({
    x: p.x,
    y: yAtVal(p.val),
    val: p.val,
  }));

  const linePts = mapped.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const posCoords: string[] = [`${mapped[0].x.toFixed(1)},${midY.toFixed(1)}`];
  const negCoords: string[] = [`${mapped[0].x.toFixed(1)},${midY.toFixed(1)}`];

  for (let i = 0; i < mapped.length; i += 1) {
    const curr = mapped[i];
    if (i > 0) {
      const prev = mapped[i - 1];
      if ((prev.val > 0 && curr.val < 0) || (prev.val < 0 && curr.val > 0)) {
        const t = Math.abs(prev.val) / (Math.abs(prev.val) + Math.abs(curr.val));
        const crossX = (prev.x + (curr.x - prev.x) * t).toFixed(1);
        const midStr = midY.toFixed(1);
        posCoords.push(`${crossX},${midStr}`);
        negCoords.push(`${crossX},${midStr}`);
      }
    }

    const xStr = curr.x.toFixed(1);
    const yStr = curr.y.toFixed(1);
    const midStr = midY.toFixed(1);

    if (curr.val >= 0) {
      posCoords.push(`${xStr},${yStr}`);
      negCoords.push(`${xStr},${midStr}`);
    } else {
      posCoords.push(`${xStr},${midStr}`);
      negCoords.push(`${xStr},${yStr}`);
    }
  }

  const lastX = mapped[mapped.length - 1].x.toFixed(1);
  posCoords.push(`${lastX},${midY.toFixed(1)}`);
  negCoords.push(`${lastX},${midY.toFixed(1)}`);

  return {
    posPoly: posCoords.join(' '),
    negPoly: negCoords.join(' '),
    linePts,
  };
}

function sampleSeriesInWindow(
  rawSamples: VelocitySample[],
  startM: number,
  endM: number,
  steps = 120
): VelocitySample[] {
  const samples = ensureTraceGForces(rawSamples);
  if (samples.length < 2) return [];
  const maxM = samples[samples.length - 1].distKm * 1000;
  const clampedStart = Math.max(0, Math.min(startM, maxM));
  const clampedEnd = Math.max(clampedStart + 5, Math.min(endM, maxM));
  if (clampedEnd <= clampedStart) return [];

  const out: VelocitySample[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const distKm = (clampedStart + (i / steps) * (clampedEnd - clampedStart)) / 1000;
    const s = interpolateSampleAtDist(samples, distKm);
    if (s) out.push(s);
  }
  return out;
}

export const FuelTechAnalysisPanel: React.FC<FuelTechAnalysisPanelProps> = React.memo(({
  sessionTrack,
  sessionRuns,
  lap1,
  lap2,
  lap3,
  lap1Samples,
  lap2Samples,
  lap3Samples,
  lapSelectorSlot,
  onSelectRefRun,
  onDeleteRun,
  routeNotes = [],
  onAddRouteNote,
  onDeleteRouteNote,
}) => {
  const panel1Ref = useRef<SVGSVGElement | null>(null);
  const panelTimeSlipRef = useRef<SVGSVGElement | null>(null);
  const panel2Ref = useRef<SVGSVGElement | null>(null);
  const panel3Ref = useRef<SVGSVGElement | null>(null);
  const fsPanelRef = useRef<SVGSVGElement | null>(null);
  const fsTimeSlipRef = useRef<SVGSVGElement | null>(null);
  const mapSectionRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  const showLap2 = Boolean(lap2 && lap2Samples.length > 1 && lap2.id !== lap1?.id);
  const showLap3 = Boolean(
    lap3 && lap3Samples.length > 1 && lap3.id !== lap1?.id && lap3.id !== lap2?.id
  );

  const sessionGpsHz = useMemo(() => {
    const candidates = [lap1, showLap2 ? lap2 : null, showLap3 ? lap3 : null].filter(
      (r): r is VelocityRun => Boolean(r)
    );
    if (candidates.length === 0) return 1;
    const hzValues = candidates.map((r) => {
      const samples =
        r.id === lap1?.id
          ? lap1Samples
          : r.id === lap2?.id
            ? lap2Samples
            : r.id === lap3?.id
              ? lap3Samples
              : r.samples;
      return inferRunTelemetryHz(r, samples);
    });
    return Math.max(...hzValues);
  }, [lap1, lap2, lap3, showLap2, showLap3, lap1Samples, lap2Samples, lap3Samples]);

  const hasAdvancedGpsMetrics = isHighFreqGpsHz(sessionGpsHz);

  const maxDist1 =
    lap1Samples.length > 0 ? lap1Samples[lap1Samples.length - 1].distKm * 1000 : 0;
  const maxDist2 =
    showLap2 && lap2Samples.length > 0
      ? lap2Samples[lap2Samples.length - 1].distKm * 1000
      : 0;
  const maxDist3 =
    showLap3 && lap3Samples.length > 0
      ? lap3Samples[lap3Samples.length - 1].distKm * 1000
      : 0;
  const maxDistM = Math.max(200, maxDist1, maxDist2, maxDist3);

  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('map');
  const [zoomSectorIdx, setZoomSectorIdx] = useState<number | null>(null);
  const [scrubDistM, setScrubDistM] = useState<number>(() => Math.round(maxDistM * 0.35));
  const [mapLayerMode, setMapLayerMode] = useState<MapLayerMode>('laps');
  const [showMapSplits, setShowMapSplits] = useState(false);
  const [focusBoundsReq, setFocusBoundsReq] = useState<{
    id: string;
    bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
    maxZoom?: number;
    nonce: number;
  } | null>(null);
  const [quickPinMenu, setQuickPinMenu] = useState<{
    lat: number;
    lon: number;
    relX: number;
    relY: number;
    snappedLat: number;
    snappedLon: number;
    distMeters: number;
  } | null>(null);
  const [selectedRouteNote, setSelectedRouteNote] = useState<RouteQuickNote | null>(null);
  const [confirmDeleteRunId, setConfirmDeleteRunId] = useState<string | null>(null);
  const [matrixSplitMode, setMatrixSplitMode] = useState<'sectors' | 'cumulative'>('sectors');
  const [cornerSortMode, setCornerSortMode] = useState<'impact' | 'distance'>('impact');
  const [proFullscreen, setProFullscreen] = useState(false);
  const [proReplayPlaying, setProReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<0.25 | 0.5 | 1 | 2>(1);
  const [replayElapsedMs, setReplayElapsedMs] = useState<number | null>(null);
  const [cornerLoopRange, setCornerLoopRange] = useState<{
    startMs: number;
    endMs: number;
    label?: string;
  } | null>(null);
  const cornerLoopRangeRef = useRef(cornerLoopRange);
  cornerLoopRangeRef.current = cornerLoopRange;
  const replaySpeedRef = useRef(replaySpeed);
  replaySpeedRef.current = replaySpeed;
  const replayElapsedRef = useRef<number | null>(null);
  replayElapsedRef.current = replayElapsedMs;
  const [analysisMapSatellite, setAnalysisMapSatellite] = useState(false);
  const [replayAutoFollow, setReplayAutoFollow] = useState(true);

  const hasValidSessionAltitude = useMemo(() => {
    let validCount = 0;
    let hasNonZero = false;
    for (const s of lap1Samples) {
      const alt = extractSampleAltitudeM(s);
      if (alt !== null) {
        validCount += 1;
        if (Math.abs(alt) > 0.05) {
          hasNonZero = true;
        }
      }
    }
    return validCount >= 2 && hasNonZero;
  }, [lap1Samples]);

  const lap1DurationMs =
    lap1Samples.length > 0
      ? Math.max(lap1?.totalMs || 0, lap1Samples[lap1Samples.length - 1].stageElapsedMs)
      : 0;
  const lap2DurationMs =
    showLap2 && lap2Samples.length > 0
      ? Math.max(lap2?.totalMs || 0, lap2Samples[lap2Samples.length - 1].stageElapsedMs)
      : 0;
  const lap3DurationMs =
    showLap3 && lap3Samples.length > 0
      ? Math.max(lap3?.totalMs || 0, lap3Samples[lap3Samples.length - 1].stageElapsedMs)
      : 0;
  const maxReplayElapsedMs = Math.max(200, lap1DurationMs, lap2DurationMs, lap3DurationMs);

  const activeSectorLaps = useMemo(() => {
    const list: Array<{ slot: 1 | 2 | 3; run: VelocityRun }> = [];
    if (lap1) list.push({ slot: 1, run: lap1 });
    if (showLap2 && lap2) list.push({ slot: 2, run: lap2 });
    if (showLap3 && lap3) list.push({ slot: 3, run: lap3 });
    return list;
  }, [lap1, lap2, lap3, showLap2, showLap3]);

  const sectorComparison = useMemo(
    () => computeMultiLapSectorComparison(sessionTrack, activeSectorLaps),
    [sessionTrack, activeSectorLaps]
  );

  // Active zoom window [viewStartM, viewEndM]
  const { viewStartM, viewEndM } = useMemo(() => {
    if (zoomSectorIdx !== null) {
      const target = sectorComparison.rows.find((r) => r.index === zoomSectorIdx);
      if (target && target.toDistM > target.fromDistM) {
        const span = target.toDistM - target.fromDistM;
        const pad = Math.max(15, Math.round(span * 0.04));
        return {
          viewStartM: Math.max(0, target.fromDistM - pad),
          viewEndM: Math.min(maxDistM, target.toDistM + pad),
        };
      }
    }
    return { viewStartM: 0, viewEndM: maxDistM };
  }, [zoomSectorIdx, sectorComparison.rows, maxDistM]);

  const viewSpanM = Math.max(20, viewEndM - viewStartM);

  useEffect(() => {
    setZoomSectorIdx(null);
    setProReplayPlaying(false);
    setReplayElapsedMs(null);
    setCornerLoopRange(null);
  }, [lap1?.id, lap2?.id, lap3?.id]);

  useEffect(() => {
    if (replayElapsedMs !== null) return;
    setScrubDistM((prev) => {
      if (prev < viewStartM || prev > viewEndM) {
        return Math.round((viewStartM + viewEndM) / 2);
      }
      return prev;
    });
  }, [viewStartM, viewEndM, replayElapsedMs]);

  useEffect(() => {
    if (!proFullscreen) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [proFullscreen]);

  // Replay sincronizado pelo mesmo TEMPO REAL DECORRIDO (t em ms) com multiplicador 0.25x / 0.5x / 1x / 2x
  useEffect(() => {
    if (!proReplayPlaying) return;
    const activeLoop = cornerLoopRange;
    const startWindowMs = activeLoop
      ? activeLoop.startMs
      : zoomSectorIdx !== null
        ? (interpolateSampleAtDist(lap1Samples, viewStartM / 1000)?.stageElapsedMs ?? 0)
        : 0;
    const endWindowMs = activeLoop
      ? Math.max(startWindowMs + 350, activeLoop.endMs)
      : zoomSectorIdx !== null
        ? Math.max(
            startWindowMs + 200,
            interpolateSampleAtDist(lap1Samples, viewEndM / 1000)?.stageElapsedMs ??
              maxReplayElapsedMs
          )
        : maxReplayElapsedMs;

    let currentSimMs = replayElapsedRef.current ?? startWindowMs;
    if (currentSimMs < startWindowMs || currentSimMs >= endWindowMs) {
      currentSimMs = startWindowMs;
    }

    let lastPerfMs = performance.now();
    let rafId = 0;

    const tick = (nowPerfMs: number) => {
      const dtRealMs = Math.min(120, Math.max(0, nowPerfMs - lastPerfMs));
      lastPerfMs = nowPerfMs;
      currentSimMs = Math.min(endWindowMs, currentSimMs + dtRealMs * replaySpeedRef.current);
      if (currentSimMs >= endWindowMs) {
        if (cornerLoopRangeRef.current) {
          currentSimMs = startWindowMs;
        } else {
          setReplayElapsedMs(endWindowMs);
          const v1End = interpolateSampleAtElapsedMs(lap1Samples, endWindowMs);
          if (v1End) setScrubDistM(Math.round(v1End.distKm * 1000));
          setProReplayPlaying(false);
          return;
        }
      }
      setReplayElapsedMs(currentSimMs);
      const v1AtT = interpolateSampleAtElapsedMs(lap1Samples, currentSimMs);
      if (v1AtT) {
        setScrubDistM(Math.round(v1AtT.distKm * 1000));
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    proReplayPlaying,
    cornerLoopRange,
    zoomSectorIdx,
    viewStartM,
    viewEndM,
    maxReplayElapsedMs,
    lap1Samples,
  ]);

  // Matriz completa de voltas & parciais (Referência selecionável pelo piloto ou Melhor Volta)
  const raceChronoMatrix = useMemo(() => {
    const orderedRuns = [...sessionRuns].sort((a, b) => a.runNumber - b.runNumber);
    const sectors = buildTrackSectors(sessionTrack, orderedRuns);
    const validRuns = orderedRuns.filter((r) => r.totalMs > 0);
    const bestRun =
      validRuns.length > 0
        ? [...validRuns].sort((a, b) => a.totalMs - b.totalMs)[0]
        : orderedRuns.length > 0
          ? [...orderedRuns].sort((a, b) => a.totalMs - b.totalMs)[0]
          : null;

    const refRun =
      (lap1 ? orderedRuns.find((r) => r.id === lap1.id) : null) ?? bestRun;

    const perRunMetrics = orderedRuns.map((run) => {
      const metrics = computeRunSectorMetrics(run, sectors);
      let runningCumMs = 0;
      let cumValid = true;
      const cumulativeMsList: Array<number | null> = metrics.map((m, secIdx) => {
        const sec = sectors[secIdx];
        if (sec?.isTrapBased && sec.toTrapId) {
          const isLast = secIdx === sectors.length - 1;
          const trapTime = isLast
            ? run.splitTimesMs[sec.toTrapId] ?? (run.totalMs > 0 ? run.totalMs : null)
            : typeof run.splitTimesMs[sec.toTrapId] === 'number'
              ? run.splitTimesMs[sec.toTrapId]
              : null;
          if (typeof trapTime === 'number' && trapTime > 0) {
            runningCumMs = trapTime;
            return trapTime;
          }
        }
        if (cumValid && typeof m.durationMs === 'number' && m.durationMs > 0) {
          runningCumMs += m.durationMs;
          return runningCumMs;
        }
        cumValid = false;
        return null;
      });
      return {
        run,
        metrics,
        cumulativeMsList,
      };
    });

    const bestRunMetrics =
      bestRun
        ? perRunMetrics.find((item) => item.run.id === bestRun.id)?.metrics ?? []
        : [];
    const refRunEntry = refRun
      ? perRunMetrics.find((item) => item.run.id === refRun.id) ?? null
      : null;
    const refRunMetrics = refRunEntry?.metrics ?? [];
    const refCumulativeMsList = refRunEntry?.cumulativeMsList ?? [];

    const bestSectorMsList: Array<number | null> = sectors.map((_, secIdx) => {
      let best: number | null = null;
      for (const item of perRunMetrics) {
        const d = item.metrics[secIdx]?.durationMs;
        if (typeof d === 'number' && d > 0 && (best === null || d < best)) {
          best = d;
        }
      }
      return best;
    });

    const bestCumulativeMsList: Array<number | null> = sectors.map((_, secIdx) => {
      let best: number | null = null;
      for (const item of perRunMetrics) {
        const c = item.cumulativeMsList[secIdx];
        if (typeof c === 'number' && c > 0 && (best === null || c < best)) {
          best = c;
        }
      }
      return best;
    });

    const hasCompleteTheoretical =
      bestSectorMsList.length > 0 &&
      bestSectorMsList.every((ms): ms is number => typeof ms === 'number' && ms > 0);
    const theoreticalBestMs = hasCompleteTheoretical
      ? bestSectorMsList.reduce((acc, ms) => acc + ms, 0)
      : bestRun?.totalMs ?? null;
    const potentialGainSec =
      theoreticalBestMs !== null && bestRun && bestRun.totalMs > 0
        ? Number(((theoreticalBestMs - bestRun.totalMs) / 1000).toFixed(2))
        : null;

    let consistencyPct: number | null = null;
    if (validRuns.length === 1) {
      consistencyPct = 100;
    } else if (validRuns.length >= 2) {
      const mean = validRuns.reduce((sum, r) => sum + r.totalMs, 0) / validRuns.length;
      if (mean > 0) {
        const variance =
          validRuns.reduce((sum, r) => sum + (r.totalMs - mean) ** 2, 0) / validRuns.length;
        const stdDev = Math.sqrt(variance);
        consistencyPct = Math.max(0, Math.min(100, Math.round((1 - stdDev / mean) * 100)));
      }
    }

    return {
      sectors,
      orderedRuns: perRunMetrics,
      bestRun,
      refRun,
      bestRunMetrics,
      refRunMetrics,
      refCumulativeMsList,
      bestSectorMsList,
      bestCumulativeMsList,
      theoreticalBestMs,
      potentialGainSec,
      consistencyPct,
    };
  }, [sessionRuns, sessionTrack, lap1]);

  const jumpToSectorStart = (fromDistKm: number) => {
    const targetM = Math.max(0, Math.min(Math.round(maxDistM), Math.round(fromDistKm * 1000)));
    setProReplayPlaying(false);
    setCornerLoopRange(null);
    setReplayElapsedMs(null);
    setZoomSectorIdx(null);
    setScrubDistM(targetM);
  };

  // Resample traces cleanly across the active zoom window [viewStartM, viewEndM]
  const winSamples1 = useMemo(
    () => sampleSeriesInWindow(lap1Samples, viewStartM, viewEndM, 130),
    [lap1Samples, viewStartM, viewEndM]
  );
  const winSamples2 = useMemo(
    () => (showLap2 ? sampleSeriesInWindow(lap2Samples, viewStartM, viewEndM, 130) : []),
    [showLap2, lap2Samples, viewStartM, viewEndM]
  );
  const winSamples3 = useMemo(
    () => (showLap3 ? sampleSeriesInWindow(lap3Samples, viewStartM, viewEndM, 130) : []),
    [showLap3, lap3Samples, viewStartM, viewEndM]
  );

  // Critical points inside active zoom window (TOP = Peak Straight, MIN = Corner Apex)
  const criticalMarkers = useMemo(() => {
    const rawPts = detectTelemetryCriticalPoints(lap1Samples);
    const inView = rawPts
      .filter((p) => (p.type === 'TOP' || p.type === 'APEX') && p.distM >= viewStartM && p.distM <= viewEndM)
      .map((p) => ({
        ...p,
        badge: p.type === 'TOP' ? ('TOP' as const) : ('MIN' as const),
      }));

    // Ensure at least local TOP and MIN when zoomed into a partial
    if (zoomSectorIdx !== null && winSamples1.length >= 4) {
      let localMax = winSamples1[0];
      let localMin = winSamples1[0];
      for (const s of winSamples1) {
        if (s.speedKmh > localMax.speedKmh) localMax = s;
        if (s.speedKmh < localMin.speedKmh) localMin = s;
      }
      if (!inView.some((p) => p.badge === 'TOP') && localMax.speedKmh >= 20) {
        inView.push({
          type: 'TOP',
          badge: 'TOP',
          distM: Math.round(localMax.distKm * 1000),
          speedKmh: Math.round(localMax.speedKmh),
          longG: Number((localMax.accelLongG ?? 0).toFixed(2)),
        });
      }
      if (
        !inView.some((p) => p.badge === 'MIN') &&
        localMax.speedKmh - localMin.speedKmh >= 10
      ) {
        inView.push({
          type: 'APEX',
          badge: 'MIN',
          distM: Math.round(localMin.distKm * 1000),
          speedKmh: Math.round(localMin.speedKmh),
          longG: Number((localMin.accelLongG ?? 0).toFixed(2)),
        });
      }
    }

    return inView;
  }, [lap1Samples, viewStartM, viewEndM, zoomSectorIdx, winSamples1]);

  // Shared SVG geometry for all 3 synchronized AiM/MoTeC panels
  const chartW = 640;
  const padL = 44;
  const padR = 14;
  const plotW = chartW - padL - padR;

  // Panel 1: Speed (km/h) + Accel/Brake zones
  const p1H = 180;
  const p1Top = 20;
  const p1PlotH = 132;
  const p1Bottom = p1Top + p1PlotH;
  const zoneStripY = p1Bottom + 4;
  const zoneStripH = 7;

  // Panel Time Slip (ΔT contínuo em segundos vs REF)
  const pTsH = 124;
  const pTsTop = 16;
  const pTsPlotH = 86;
  const pTsMidY = pTsTop + pTsPlotH / 2;
  const pTsBottom = pTsTop + pTsPlotH;

  // Panel 2: Virtual Pedal (+G Accel / -G Brake)
  const p2H = 130;
  const p2Top = 16;
  const p2PlotH = 92;
  const p2MidY = p2Top + p2PlotH / 2;
  const p2Bottom = p2Top + p2PlotH;

  // Panel 3: Lateral G
  const p3H = 132;
  const p3Top = 16;
  const p3PlotH = 88;
  const p3MidY = p3Top + p3PlotH / 2;
  const p3Bottom = p3Top + p3PlotH;

  const maxSpd = useMemo(() => {
    const peak = Math.max(
      90,
      ...winSamples1.map((s) => s.speedKmh || 0),
      ...winSamples2.map((s) => s.speedKmh || 0),
      ...winSamples3.map((s) => s.speedKmh || 0)
    );
    return Math.ceil(peak / 20) * 20;
  }, [winSamples1, winSamples2, winSamples3]);

  const maxLongGScale = useMemo(() => {
    const peakG = Math.max(
      0.8,
      ...winSamples1.map((s) => Math.abs(s.accelLongG ?? 0)),
      ...winSamples2.map((s) => Math.abs(s.accelLongG ?? 0)),
      ...winSamples3.map((s) => Math.abs(s.accelLongG ?? 0))
    );
    return Math.min(2.5, Math.ceil(peakG * 2) / 2);
  }, [winSamples1, winSamples2, winSamples3]);

  const maxLatGScale = useMemo(() => {
    const peakG = Math.max(
      0.8,
      ...winSamples1.map((s) => Math.abs(s.accelLatG ?? 0)),
      ...winSamples2.map((s) => Math.abs(s.accelLatG ?? 0)),
      ...winSamples3.map((s) => Math.abs(s.accelLatG ?? 0))
    );
    return Math.min(2.5, Math.ceil(peakG * 2) / 2);
  }, [winSamples1, winSamples2, winSamples3]);

  const xAtM = (distM: number) =>
    padL + Math.max(0, Math.min(1, (distM - viewStartM) / viewSpanM)) * plotW;

  const yAtKmh = (kmh: number) =>
    p1Top + p1PlotH - Math.max(0, Math.min(1, kmh / maxSpd)) * p1PlotH;

  const yAtLongG = (gVal: number) => {
    const clamped = Math.max(-maxLongGScale, Math.min(maxLongGScale, gVal));
    return p2MidY - (clamped / maxLongGScale) * (p2PlotH / 2);
  };

  const yAtLatG = (gVal: number) => {
    const clamped = Math.max(-maxLatGScale, Math.min(maxLatGScale, gVal));
    return p3MidY - (clamped / maxLatGScale) * (p3PlotH / 2);
  };

  // Panel 1: V1 has translucent area + solid 2.5px line; V2 solid red 2px; V3 dashed cyan 1.8px
  const { speedLine1, speedArea1 } = useMemo(() => {
    if (winSamples1.length < 2) return { speedLine1: '', speedArea1: '' };
    const pts = winSamples1.map(
      (s) => `${xAtM(s.distKm * 1000).toFixed(1)},${yAtKmh(s.speedKmh).toFixed(1)}`
    );
    const firstX = xAtM(winSamples1[0].distKm * 1000).toFixed(1);
    const lastX = xAtM(winSamples1[winSamples1.length - 1].distKm * 1000).toFixed(1);
    const baseStr = p1Bottom.toFixed(1);
    return {
      speedLine1: pts.join(' '),
      speedArea1: `${firstX},${baseStr} ${pts.join(' ')} ${lastX},${baseStr}`,
    };
  }, [winSamples1, viewStartM, viewEndM, maxSpd]);

  const speedLine2 = useMemo(
    () =>
      winSamples2
        .map((s) => `${xAtM(s.distKm * 1000).toFixed(1)},${yAtKmh(s.speedKmh).toFixed(1)}`)
        .join(' '),
    [winSamples2, viewStartM, viewEndM, maxSpd]
  );

  const speedLine3 = useMemo(
    () =>
      winSamples3
        .map((s) => `${xAtM(s.distKm * 1000).toFixed(1)},${yAtKmh(s.speedKmh).toFixed(1)}`)
        .join(' '),
    [winSamples3, viewStartM, viewEndM, maxSpd]
  );

  // V1 throttle/brake zone segments along bottom of Panel 1
  const v1ZoneSegments = useMemo(() => {
    if (winSamples1.length < 2) return [];
    const segs: Array<{ x1: number; x2: number; kind: 'accel' | 'brake' }> = [];
    for (let i = 0; i < winSamples1.length - 1; i += 1) {
      const s = winSamples1[i];
      const next = winSamples1[i + 1];
      const g = s.accelLongG ?? 0;
      if (g > 0.08 || g < -0.15) {
        segs.push({
          x1: xAtM(s.distKm * 1000),
          x2: xAtM(next.distKm * 1000),
          kind: g > 0.08 ? 'accel' : 'brake',
        });
      }
    }
    return segs;
  }, [winSamples1, viewStartM, viewEndM]);

  // Panel 2: Virtual Pedal (+G Green / -G Red)
  const pedal1 = useMemo(
    () =>
      buildBicolorAreaPolygons(
        winSamples1.map((s) => ({ x: xAtM(s.distKm * 1000), val: s.accelLongG ?? 0 })),
        yAtLongG,
        p2MidY
      ),
    [winSamples1, viewStartM, viewEndM, maxLongGScale]
  );

  const pedalLine2 = useMemo(
    () =>
      winSamples2
        .map(
          (s) =>
            `${xAtM(s.distKm * 1000).toFixed(1)},${yAtLongG(s.accelLongG ?? 0).toFixed(1)}`
        )
        .join(' '),
    [winSamples2, viewStartM, viewEndM, maxLongGScale]
  );

  const pedalLine3 = useMemo(
    () =>
      winSamples3
        .map(
          (s) =>
            `${xAtM(s.distKm * 1000).toFixed(1)},${yAtLongG(s.accelLongG ?? 0).toFixed(1)}`
        )
        .join(' '),
    [winSamples3, viewStartM, viewEndM, maxLongGScale]
  );

  // Time Slip / Delta de Tempo Contínuo (ΔT em segundos): negativo = mais rápido que REF (verde), positivo = mais lento (vermelho)
  const timeSlip2Pts = useMemo(() => {
    if (!showLap2 || winSamples1.length < 2 || winSamples2.length < 2) return [];
    const commonMaxM = Math.min(maxDist1, maxDist2);
    const pts: Array<{ distM: number; deltaSec: number }> = [];
    const len = Math.min(winSamples1.length, winSamples2.length);
    for (let i = 0; i < len; i += 1) {
      const s1 = winSamples1[i];
      const s2 = winSamples2[i];
      const dM = s1.distKm * 1000;
      if (dM > commonMaxM + 5) break;
      pts.push({
        distM: dM,
        deltaSec: Number(((s2.stageElapsedMs - s1.stageElapsedMs) / 1000).toFixed(3)),
      });
    }
    return pts;
  }, [showLap2, winSamples1, winSamples2, maxDist1, maxDist2]);

  const timeSlip3Pts = useMemo(() => {
    if (!showLap3 || winSamples1.length < 2 || winSamples3.length < 2) return [];
    const commonMaxM = Math.min(maxDist1, maxDist3);
    const pts: Array<{ distM: number; deltaSec: number }> = [];
    const len = Math.min(winSamples1.length, winSamples3.length);
    for (let i = 0; i < len; i += 1) {
      const s1 = winSamples1[i];
      const s3 = winSamples3[i];
      const dM = s1.distKm * 1000;
      if (dM > commonMaxM + 5) break;
      pts.push({
        distM: dM,
        deltaSec: Number(((s3.stageElapsedMs - s1.stageElapsedMs) / 1000).toFixed(3)),
      });
    }
    return pts;
  }, [showLap3, winSamples1, winSamples3, maxDist1, maxDist3]);

  const primaryTimeSlipPts = showLap2 ? timeSlip2Pts : timeSlip3Pts;
  const maxTimeSlipScaleSec = useMemo(() => {
    const peak = Math.max(
      0.5,
      ...timeSlip2Pts.map((p) => Math.abs(p.deltaSec)),
      ...timeSlip3Pts.map((p) => Math.abs(p.deltaSec))
    );
    return Math.min(15, Math.ceil(peak * 2) / 2);
  }, [timeSlip2Pts, timeSlip3Pts]);

  // Convenção visual RaceChrono/Racemator: mais rápido (-ΔT) sobe acima da linha 0.00s (verde), mais lento (+ΔT) desce abaixo (vermelho)
  const yAtTimeSlip = (deltaSec: number) => {
    const clamped = Math.max(-maxTimeSlipScaleSec, Math.min(maxTimeSlipScaleSec, -deltaSec));
    return pTsMidY - (clamped / maxTimeSlipScaleSec) * (pTsPlotH / 2);
  };

  const primaryTimeSlipPolys = useMemo(
    () =>
      buildBicolorAreaPolygons(
        primaryTimeSlipPts.map((p) => ({ x: xAtM(p.distM), val: -p.deltaSec })),
        (gainVal) => yAtTimeSlip(-gainVal),
        pTsMidY
      ),
    [primaryTimeSlipPts, viewStartM, viewEndM, maxTimeSlipScaleSec]
  );

  const timeSlipLine3 = useMemo(() => {
    if (!showLap2 || timeSlip3Pts.length < 2) return '';
    return timeSlip3Pts
      .map((p) => `${xAtM(p.distM).toFixed(1)},${yAtTimeSlip(p.deltaSec).toFixed(1)}`)
      .join(' ');
  }, [showLap2, timeSlip3Pts, viewStartM, viewEndM, maxTimeSlipScaleSec]);

  // Panel 3: Lateral G
  const { latLine1, latArea1 } = useMemo(() => {
    if (winSamples1.length < 2) return { latLine1: '', latArea1: '' };
    const pts = winSamples1.map(
      (s) => `${xAtM(s.distKm * 1000).toFixed(1)},${yAtLatG(s.accelLatG ?? 0).toFixed(1)}`
    );
    const firstX = xAtM(winSamples1[0].distKm * 1000).toFixed(1);
    const lastX = xAtM(winSamples1[winSamples1.length - 1].distKm * 1000).toFixed(1);
    const midStr = p3MidY.toFixed(1);
    return {
      latLine1: pts.join(' '),
      latArea1: `${firstX},${midStr} ${pts.join(' ')} ${lastX},${midStr}`,
    };
  }, [winSamples1, viewStartM, viewEndM, maxLatGScale]);

  const latLine2 = useMemo(
    () =>
      winSamples2
        .map(
          (s) =>
            `${xAtM(s.distKm * 1000).toFixed(1)},${yAtLatG(s.accelLatG ?? 0).toFixed(1)}`
        )
        .join(' '),
    [winSamples2, viewStartM, viewEndM, maxLatGScale]
  );

  const latLine3 = useMemo(
    () =>
      winSamples3
        .map(
          (s) =>
            `${xAtM(s.distKm * 1000).toFixed(1)},${yAtLatG(s.accelLatG ?? 0).toFixed(1)}`
        )
        .join(' '),
    [winSamples3, viewStartM, viewEndM, maxLatGScale]
  );

  // Cursor telemetry summary (Time-synchronized during Replay; Distance-aligned during manual scrub)
  const scrubPoint = useMemo(() => {
    const isTimeReplay = replayElapsedMs !== null;
    const s1 = isTimeReplay
      ? interpolateSampleAtElapsedMs(lap1Samples, replayElapsedMs)
      : interpolateSampleAtDist(lap1Samples, scrubDistM / 1000);
    const activeDistM = isTimeReplay && s1 ? Math.round(s1.distKm * 1000) : Math.round(scrubDistM);
    const activeDistKm = activeDistM / 1000;

    const s2 = showLap2
      ? isTimeReplay
        ? interpolateSampleAtElapsedMs(lap2Samples, replayElapsedMs)
        : interpolateSampleAtDist(lap2Samples, activeDistKm)
      : null;
    const s3 = showLap3
      ? isTimeReplay
        ? interpolateSampleAtElapsedMs(lap3Samples, replayElapsedMs)
        : interpolateSampleAtDist(lap3Samples, activeDistKm)
      : null;

    const s2AtDist = showLap2 ? interpolateSampleAtDist(lap2Samples, activeDistKm) : null;
    const s3AtDist = showLap3 ? interpolateSampleAtDist(lap3Samples, activeDistKm) : null;

    const speed1 = s1 ? Math.round(s1.speedKmh) : null;
    const speed2 = s2 ? Math.round(s2.speedKmh) : null;
    const speed3 = s3 ? Math.round(s3.speedKmh) : null;

    const speedDelta2vs1 =
      speed2 !== null && speed1 !== null ? speed2 - speed1 : null;
    const speedDelta3vs1 =
      speed3 !== null && speed1 !== null ? speed3 - speed1 : null;

    const longG1 = s1 && typeof s1.accelLongG === 'number' ? s1.accelLongG : 0;
    const longG2 = s2 && typeof s2.accelLongG === 'number' ? s2.accelLongG : 0;
    const longG3 = s3 && typeof s3.accelLongG === 'number' ? s3.accelLongG : 0;

    const latG1 = s1 && typeof s1.accelLatG === 'number' ? s1.accelLatG : 0;
    const latG2 = s2 && typeof s2.accelLatG === 'number' ? s2.accelLatG : 0;
    const latG3 = s3 && typeof s3.accelLatG === 'number' ? s3.accelLatG : 0;

    const timeDelta2vs1Sec =
      s2AtDist && s1
        ? Number(((s2AtDist.stageElapsedMs - s1.stageElapsedMs) / 1000).toFixed(2))
        : null;
    const timeDelta3vs1Sec =
      s3AtDist && s1
        ? Number(((s3AtDist.stageElapsedMs - s1.stageElapsedMs) / 1000).toFixed(2))
        : null;

    let altitudeM: number | null = null;
    let slopePct: number | null = null;
    if (hasValidSessionAltitude) {
      const currAlt = extractSampleAltitudeM(s1);
      if (currAlt !== null) {
        altitudeM = Math.round(currAlt);
        if (activeDistKm > 0.005) {
          const prevTargetKm = Math.max(0, activeDistKm - 0.025);
          const sPrev = interpolateSampleAtDist(lap1Samples, prevTargetKm);
          const prevAlt = extractSampleAltitudeM(sPrev);
          const deltaDistM = s1 && sPrev ? (s1.distKm - sPrev.distKm) * 1000 : 0;
          if (prevAlt !== null && deltaDistM >= 5) {
            const rawSlope = ((currAlt - prevAlt) / deltaDistM) * 100;
            slopePct = Math.max(-45, Math.min(45, Math.round(rawSlope)));
          }
        }
      }
    }

    return {
      distM: activeDistM,
      distKmStr: (activeDistM / 1000).toFixed(3),
      s1,
      s2,
      s3,
      speed1,
      speed2,
      speed3,
      speedDelta2vs1,
      speedDelta3vs1,
      timeDelta2vs1Sec,
      timeDelta3vs1Sec,
      longG1,
      longG2,
      longG3,
      latG1,
      latG2,
      latG3,
      altitudeM,
      slopePct,
    };
  }, [replayElapsedMs, scrubDistM, lap1Samples, lap2Samples, lap3Samples, showLap2, showLap3, hasValidSessionAltitude]);

  const scrubByManualDist = (targetM: number) => {
    setProReplayPlaying(false);
    setCornerLoopRange(null);
    setReplayElapsedMs(null);
    setScrubDistM(Math.max(Math.round(viewStartM), Math.min(Math.round(viewEndM), Math.round(targetM))));
  };

  const handleInspectCornerOnMap = (
    apexDistM: number,
    cornerKey?: string,
    cornerLabel?: string
  ) => {
    const approachDistM = Math.max(0, Math.min(Math.round(maxDistM), Math.round(apexDistM - 50)));
    const exitLoopDistM = Math.min(Math.round(maxDistM), Math.round(apexDistM + 65));
    const startMs =
      interpolateSampleAtDist(lap1Samples, approachDistM / 1000)?.stageElapsedMs ?? 0;
    const endMs = Math.max(
      startMs + 600,
      interpolateSampleAtDist(lap1Samples, exitLoopDistM / 1000)?.stageElapsedMs ??
        maxReplayElapsedMs
    );

    setAnalysisTab('map');
    setZoomSectorIdx(null);
    setReplayAutoFollow(false);
    setReplaySpeed(0.5);
    setScrubDistM(approachDistM);
    setReplayElapsedMs(startMs);
    setCornerLoopRange({ startMs, endMs, label: cornerLabel });
    setProReplayPlaying(true);

    if (lap1Samples.length >= 2) {
      const fromKm = Math.max(0, (apexDistM - 85) / 1000);
      const toKm = Math.min(maxDist1 / 1000, (apexDistM + 85) / 1000);
      const pts: VelocitySample[] = [];
      const pStart = interpolateSampleAtDist(lap1Samples, fromKm);
      const pMid = interpolateSampleAtDist(lap1Samples, Math.min(maxDist1 / 1000, apexDistM / 1000));
      const pEnd = interpolateSampleAtDist(lap1Samples, toKm);
      if (pStart) pts.push(pStart);
      for (const s of lap1Samples) {
        if (s.distKm >= fromKm && s.distKm <= toKm) pts.push(s);
      }
      if (pMid) pts.push(pMid);
      if (pEnd) pts.push(pEnd);

      if (pts.length > 0) {
        let minLat = Infinity;
        let maxLat = -Infinity;
        let minLon = Infinity;
        let maxLon = -Infinity;
        for (const p of pts) {
          if (p.lat < minLat) minLat = p.lat;
          if (p.lat > maxLat) maxLat = p.lat;
          if (p.lon < minLon) minLon = p.lon;
          if (p.lon > maxLon) maxLon = p.lon;
        }
        const padLat = Math.max(0.0004, (maxLat - minLat) * 0.25);
        const padLon = Math.max(0.0004, (maxLon - minLon) * 0.25);
        setFocusBoundsReq({
          id: cornerKey || `corner_${apexDistM}`,
          bounds: {
            minLat: minLat - padLat,
            maxLat: maxLat + padLat,
            minLon: minLon - padLon,
            maxLon: maxLon + padLon,
          },
          maxZoom: 17.5,
          nonce: Date.now(),
        });
      }
    }

    window.setTimeout(() => {
      mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const handleMapRouteContextMenu = (pos: {
    lat: number;
    lon: number;
    relX: number;
    relY: number;
  }) => {
    if (!onAddRouteNote) return;
    const snapped = findNearestDistanceOnTraceM(lap1Samples, pos.lat, pos.lon);
    setSelectedRouteNote(null);
    setQuickPinMenu({
      lat: pos.lat,
      lon: pos.lon,
      relX: pos.relX,
      relY: pos.relY,
      snappedLat: snapped.snappedLat,
      snappedLon: snapped.snappedLon,
      distMeters: snapped.distMeters,
    });
  };

  const handleCreateQuickRouteNote = (kind: RouteQuickNoteKind, label: string) => {
    if (!quickPinMenu || !onAddRouteNote) return;
    const note: RouteQuickNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      trackId: sessionTrack?.id || '',
      kind,
      label,
      lat: quickPinMenu.snappedLat,
      lon: quickPinMenu.snappedLon,
      distMeters: quickPinMenu.distMeters,
      createdAtMs: Date.now(),
    };
    onAddRouteNote(note);
    scrubByManualDist(note.distMeters);
    setQuickPinMenu(null);
    setSelectedRouteNote(note);
  };

  const handleSelectRouteNotePin = (note: RouteQuickNote) => {
    setQuickPinMenu(null);
    setSelectedRouteNote(note);
    scrubByManualDist(note.distMeters);
  };

  const renderMapFloatingOverlay = () => {
    if (!quickPinMenu && !selectedRouteNote) return null;
    return (
      <>
        {quickPinMenu && (
          <div
            className="pointer-events-auto absolute z-20 w-[208px] rounded-xl border border-[#EF233C]/70 bg-[#0B0D12]/96 p-2 text-white shadow-2xl backdrop-blur-md"
            style={{
              left: `clamp(8px, ${Math.round(quickPinMenu.relX - 104)}px, calc(100% - 216px))`,
              top: `clamp(8px, ${Math.round(quickPinMenu.relY - 14)}px, calc(100% - 176px))`,
            }}
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-white/10 pb-1 font-mono text-[10px]">
              <span className="inline-flex items-center gap-1 font-black text-amber-300 uppercase">
                <MapPin className="h-3 w-3 shrink-0" />
                <span>Pin · {quickPinMenu.distMeters}m</span>
              </span>
              <button
                type="button"
                onClick={() => setQuickPinMenu(null)}
                aria-label="Fechar menu de pin"
                className="inline-flex h-6 w-6 items-center justify-center rounded bg-white/10 text-slate-300 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1 font-mono text-[11px] font-extrabold">
              <button
                type="button"
                onClick={() => handleCreateQuickRouteNote('brake', 'Frenagem')}
                className="flex min-h-[38px] w-full items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 text-left text-red-200 hover:bg-red-500/25 active:scale-95"
              >
                <Flag className="h-3.5 w-3.5 shrink-0 text-[#FF2A2A]" />
                <span>Frenagem</span>
              </button>
              <button
                type="button"
                onClick={() => handleCreateQuickRouteNote('danger', 'Atenção / Valeta')}
                className="flex min-h-[38px] w-full items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 text-left text-amber-200 hover:bg-amber-500/25 active:scale-95"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                <span>Atenção / Valeta</span>
              </button>
              <button
                type="button"
                onClick={() => handleCreateQuickRouteNote('cut', 'Corte')}
                className="flex min-h-[38px] w-full items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 text-left text-sky-200 hover:bg-sky-500/25 active:scale-95"
              >
                <Scissors className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                <span>Corte</span>
              </button>
            </div>
          </div>
        )}

        {selectedRouteNote && !quickPinMenu && (
          <div className="pointer-events-auto absolute bottom-2.5 left-2.5 z-10 flex max-w-[270px] items-center gap-2 rounded-xl border border-white/15 bg-[#0B0D12]/94 px-2.5 py-1.5 font-mono text-[10px] text-white shadow-xl backdrop-blur-md">
            <MapPin
              className={`h-3.5 w-3.5 shrink-0 ${
                selectedRouteNote.kind === 'brake'
                  ? 'text-[#FF2A2A]'
                  : selectedRouteNote.kind === 'danger'
                    ? 'text-[#F59E0B]'
                    : 'text-[#38BDF8]'
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-black">{selectedRouteNote.label}</p>
              <p className="text-[9px] font-bold text-slate-300 tabular-nums">
                Cursor em {selectedRouteNote.distMeters}m
              </p>
            </div>
            {onDeleteRouteNote && (
              <button
                type="button"
                onClick={() => {
                  onDeleteRouteNote(selectedRouteNote.id);
                  setSelectedRouteNote(null);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-red-500/40 bg-red-500/15 px-2 text-[9px] font-black text-red-300 hover:bg-red-500/25"
                title="Remover pin"
              >
                <Trash2 className="h-3 w-3" />
                <span>Remover</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedRouteNote(null)}
              aria-label="Fechar aviso de pin"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </>
    );
  };

  const handleToggleReplay = () => {
    if (proReplayPlaying) {
      setProReplayPlaying(false);
      setCornerLoopRange(null);
      return;
    }
    const activeLoop = cornerLoopRange;
    const startWindowMs = activeLoop
      ? activeLoop.startMs
      : zoomSectorIdx !== null
        ? (interpolateSampleAtDist(lap1Samples, viewStartM / 1000)?.stageElapsedMs ?? 0)
        : 0;
    const endWindowMs = activeLoop
      ? Math.max(startWindowMs + 350, activeLoop.endMs)
      : zoomSectorIdx !== null
        ? Math.max(
            startWindowMs + 200,
            interpolateSampleAtDist(lap1Samples, viewEndM / 1000)?.stageElapsedMs ??
              maxReplayElapsedMs
          )
        : maxReplayElapsedMs;
    const currentElapsed =
      replayElapsedMs !== null
        ? replayElapsedMs
        : (interpolateSampleAtDist(lap1Samples, scrubDistM / 1000)?.stageElapsedMs ??
          startWindowMs);
    if (currentElapsed >= endWindowMs - 80 || currentElapsed < startWindowMs) {
      setReplayElapsedMs(startWindowMs);
      const v1Start = interpolateSampleAtElapsedMs(lap1Samples, startWindowMs);
      if (v1Start) setScrubDistM(Math.round(v1Start.distKm * 1000));
    } else {
      setReplayElapsedMs(currentElapsed);
    }
    setProReplayPlaying(true);
  };

  const updateScrubFromSvg = (svg: SVGSVGElement | null, clientX: number) => {
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * chartW;
    const ratio = Math.max(0, Math.min(1, (svgX - padL) / plotW));
    scrubByManualDist(viewStartM + ratio * viewSpanM);
  };

  const yTicksKmh = [maxSpd, Math.round(maxSpd * 0.5), 0];
  const xTicksM = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(viewStartM + viewSpanM * f));
  const scrubX = xAtM(scrubPoint.distM);

  const visibleSectorDividers = useMemo(
    () =>
      sectorComparison.sectors
        .map((sec) => ({
          shortLabel: sec.shortLabel,
          toM: Math.round(sec.toDistKm * 1000),
          midM: Math.round(((sec.fromDistKm + sec.toDistKm) / 2) * 1000),
        }))
        .filter((s) => s.toM > viewStartM && s.toM < viewEndM),
    [sectorComparison.sectors, viewStartM, viewEndM]
  );

  const renderReplayControlBar = (isFullscreenBar: boolean) => (
    <div
      className={
        isFullscreenBar
          ? 'space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2'
          : 'space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[11px] tabular-nums">
        <div className="flex flex-wrap items-center gap-1.5">
          <Crosshair className="h-3.5 w-3.5 shrink-0 text-[var(--ps-amber)]" />
          <span className="font-extrabold text-[var(--ps-text)]">
            {scrubPoint.distKmStr} km · {scrubPoint.distM}m
          </span>
          {scrubPoint.speed1 !== null && (
            <span className="rounded border border-[#EF233C]/40 bg-[#EF233C]/20 px-1.5 py-0.5 text-[10.5px] font-black text-white">
              {scrubPoint.speed1} km/h
            </span>
          )}
          {hasValidSessionAltitude && scrubPoint.altitudeM !== null && (
            <span
              className="inline-flex items-center gap-1 rounded border border-white/15 bg-[var(--ps-card-deep)] px-1.5 py-0.5 text-[10.5px] font-extrabold text-slate-200"
              title="Altitude GPS atual"
            >
              <Mountain className="h-3 w-3 shrink-0 text-slate-300" />
              <span>{scrubPoint.altitudeM}m</span>
            </span>
          )}
          {hasValidSessionAltitude && scrubPoint.slopePct !== null && (
            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-black ${
                scrubPoint.slopePct >= 1
                  ? scrubPoint.slopePct >= 8
                    ? 'border-[#EF233C]/55 bg-[#EF233C]/20 text-[#FF6B6B]'
                    : 'border-amber-500/50 bg-amber-500/18 text-amber-300'
                  : scrubPoint.slopePct <= -1
                    ? 'border-sky-500/50 bg-sky-500/18 text-sky-300'
                    : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
              }`}
              title="Inclinação percentual da rampa"
            >
              {scrubPoint.slopePct >= 1
                ? `↗ +${scrubPoint.slopePct}%`
                : scrubPoint.slopePct <= -1
                  ? `↘ ${scrubPoint.slopePct}%`
                  : '→ 0%'}
            </span>
          )}
        </div>
        {replayElapsedMs !== null && (
          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-black text-[var(--ps-emerald)]">
            {cornerLoopRange?.label ? `Loop ${cornerLoopRange.label} · ` : 't '}
            {(replayElapsedMs / 1000).toFixed(2)}s
          </span>
        )}
      </div>

      <input
        type="range"
        aria-label="Posição da distância na volta"
        min={Math.round(viewStartM)}
        max={Math.round(viewEndM)}
        value={Math.max(Math.round(viewStartM), Math.min(Math.round(viewEndM), scrubPoint.distM))}
        onChange={(e) => scrubByManualDist(Number(e.target.value))}
        className={`${isFullscreenBar ? 'h-1.5' : 'h-2'} block w-full accent-[var(--ps-emerald)]`}
      />

      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-extrabold">
        <button
          type="button"
          onClick={handleToggleReplay}
          className={`pitstop-btn-red flex min-w-[92px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 font-black active:scale-95 ${
            isFullscreenBar ? 'min-h-[30px]' : 'min-h-[36px]'
          }`}
        >
          {proReplayPlaying ? (
            <>
              <Pause className="h-3.5 w-3.5 shrink-0" />
              <span>Pausar</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
              <span>Replay</span>
            </>
          )}
        </button>

        <div
          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-0.5"
          role="group"
          aria-label="Velocidade de reprodução do replay"
        >
          {([0.25, 0.5, 1, 2] as const).map((spd) => {
            const activeSpd = replaySpeed === spd;
            return (
              <button
                key={`spd_${spd}`}
                type="button"
                onClick={() => setReplaySpeed(spd)}
                className={`rounded-md px-2 text-[10px] font-black transition-colors active:scale-95 ${
                  isFullscreenBar ? 'min-h-[26px]' : 'min-h-[30px]'
                } ${
                  activeSpd
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                    : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {spd}x
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1 font-mono text-[11px] font-extrabold">
        <button
          type="button"
          onClick={() => scrubByManualDist(scrubPoint.distM - 50)}
          className={`flex items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] active:scale-95 ${
            isFullscreenBar ? 'min-h-[28px]' : 'min-h-[34px]'
          }`}
        >
          -50m
        </button>
        <button
          type="button"
          onClick={() => scrubByManualDist(scrubPoint.distM - 10)}
          className={`flex items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] active:scale-95 ${
            isFullscreenBar ? 'min-h-[28px]' : 'min-h-[34px]'
          }`}
        >
          -10m
        </button>
        <button
          type="button"
          onClick={() => scrubByManualDist(scrubPoint.distM + 10)}
          className={`flex items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] active:scale-95 ${
            isFullscreenBar ? 'min-h-[28px]' : 'min-h-[34px]'
          }`}
        >
          +10m
        </button>
        <button
          type="button"
          onClick={() => scrubByManualDist(scrubPoint.distM + 50)}
          className={`flex items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] active:scale-95 ${
            isFullscreenBar ? 'min-h-[28px]' : 'min-h-[34px]'
          }`}
        >
          +50m
        </button>
      </div>
    </div>
  );

  const renderSectorZoomButtons = () => {
    if (sectorComparison.rows.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
          <ZoomIn className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
          <span>Zoom:</span>
        </span>
        <button
          type="button"
          onClick={() => {
            setProReplayPlaying(false);
            setCornerLoopRange(null);
            setReplayElapsedMs(null);
            setZoomSectorIdx(null);
          }}
          className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-extrabold uppercase transition-colors ${
            zoomSectorIdx === null
              ? 'border-[var(--ps-emerald)] bg-emerald-500/15 text-[var(--ps-emerald)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-card)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          Pista Inteira
        </button>
        {sectorComparison.rows.map((row) => (
          <button
            key={`zoom_btn_${row.index}`}
            type="button"
            onClick={() => {
              setProReplayPlaying(false);
              setCornerLoopRange(null);
              setReplayElapsedMs(null);
              setZoomSectorIdx(row.index);
            }}
            className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-extrabold uppercase transition-colors ${
              zoomSectorIdx === row.index
                ? 'border-[var(--ps-amber)] bg-amber-500/15 text-[var(--ps-amber)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-card)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            Parcial {row.index} (P{row.index})
          </button>
        ))}
      </div>
    );
  };

  const cornerAnalysis = useMemo(() => {
    const laps: Array<{ slot: 1 | 2 | 3; runNumber: number; samples: VelocitySample[] }> = [];
    if (lap1 && lap1Samples.length >= 6) {
      laps.push({ slot: 1, runNumber: lap1.runNumber, samples: lap1Samples });
    }
    if (showLap2 && lap2 && lap2Samples.length >= 6) {
      laps.push({ slot: 2, runNumber: lap2.runNumber, samples: lap2Samples });
    }
    if (showLap3 && lap3 && lap3Samples.length >= 6) {
      laps.push({ slot: 3, runNumber: lap3.runNumber, samples: lap3Samples });
    }
    if (laps.length === 0) return [];
    return analyzeTrackCornersAndBraking(laps);
  }, [lap1, lap1Samples, showLap2, lap2, lap2Samples, showLap3, lap3, lap3Samples]);

  const drivingDynamics = useMemo(() => {
    const laps: Array<{ slot: 1 | 2 | 3; runNumber: number; run: VelocityRun; samples: VelocitySample[] }> = [];
    if (lap1 && lap1Samples.length >= 4) {
      laps.push({ slot: 1, runNumber: lap1.runNumber, run: lap1, samples: lap1Samples });
    }
    if (showLap2 && lap2 && lap2Samples.length >= 4) {
      laps.push({ slot: 2, runNumber: lap2.runNumber, run: lap2, samples: lap2Samples });
    }
    if (showLap3 && lap3 && lap3Samples.length >= 4) {
      laps.push({ slot: 3, runNumber: lap3.runNumber, run: lap3, samples: lap3Samples });
    }

    const lapProfiles = laps.map((l) => ({
      slot: l.slot,
      runNumber: l.runNumber,
      profile: computeDrivingPhaseProfile(l.samples),
      sectorProfiles: computeSectorDrivingProfiles(
        { ...l.run, samples: l.samples },
        sectorComparison.sectors
      ),
    }));

    return lapProfiles;
  }, [lap1, lap1Samples, showLap2, lap2, lap2Samples, showLap3, lap3, lap3Samples, sectorComparison.sectors]);

  const sortedCornerAnalysis = useMemo(() => {
    const list = [...cornerAnalysis];
    const hasComparison = showLap2 || showLap3;
    if (cornerSortMode === 'impact' && hasComparison) {
      list.sort((a, b) => {
        const aImpact = a.entries.reduce(
          (best, e) => (e.slot > 1 && e.timeDeltaSec !== null ? Math.max(best, Math.abs(e.timeDeltaSec)) : best),
          0
        );
        const bImpact = b.entries.reduce(
          (best, e) => (e.slot > 1 && e.timeDeltaSec !== null ? Math.max(best, Math.abs(e.timeDeltaSec)) : best),
          0
        );
        if (Math.abs(bImpact - aImpact) >= 0.01) return bImpact - aImpact;
        return a.refApexDistM - b.refApexDistM;
      });
    } else if (cornerSortMode === 'impact' && !hasComparison) {
      list.sort((a, b) => b.speedDropKmh - a.speedDropKmh || a.refApexDistM - b.refApexDistM);
    }
    return list;
  }, [cornerAnalysis, cornerSortMode, showLap2, showLap3]);

  const timeImpactSummary = useMemo(() => {
    const refDyn = drivingDynamics.find((d) => d.slot === 1) ?? null;
    const primaryCmpSlot: 2 | 3 | null = showLap2 ? 2 : showLap3 ? 3 : null;
    const primaryCmpRun = primaryCmpSlot === 2 ? lap2 : primaryCmpSlot === 3 ? lap3 : null;
    const cmpDyn = primaryCmpSlot
      ? drivingDynamics.find((d) => d.slot === primaryCmpSlot) ?? null
      : null;

    if (!refDyn) return null;

    if (primaryCmpSlot && primaryCmpRun && lap1 && cmpDyn) {
      const totalDeltaSec = Number(((primaryCmpRun.totalMs - lap1.totalMs) / 1000).toFixed(2));
      const cornerItems = cornerAnalysis
        .map((c) => {
          const entry = c.entries.find((e) => e.slot === primaryCmpSlot);
          if (!entry || entry.timeDeltaSec === null) return null;
          return {
            cornerIndex: c.cornerIndex,
            label: c.label,
            refApexDistM: c.refApexDistM,
            refBrakeStartM: c.refBrakeStartM,
            timeDeltaSec: entry.timeDeltaSec,
            brakeShiftM: entry.brakeShiftM,
            deltaApexKmh: entry.deltaApexKmh,
            deltaExitKmh: entry.deltaExitKmh,
            causeLabel: entry.causeLabel,
            apexSpeedKmh: entry.apexSpeedKmh,
            exitSpeedKmh: entry.exitSpeedKmh,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const cornersDeltaSumSec = Number(
        cornerItems.reduce((acc, item) => acc + item.timeDeltaSec, 0).toFixed(2)
      );
      const straightsDeltaSec = Number((totalDeltaSec - cornersDeltaSumSec).toFixed(2));
      const coastDeltaPct = cmpDyn.profile.coastPct - refDyn.profile.coastPct;
      const brakeGDelta = Number((cmpDyn.profile.peakBrakeG - refDyn.profile.peakBrakeG).toFixed(2));

      const losses = [...cornerItems]
        .filter((i) => i.timeDeltaSec > 0.02)
        .sort((a, b) => b.timeDeltaSec - a.timeDeltaSec);
      const gains = [...cornerItems]
        .filter((i) => i.timeDeltaSec < -0.02)
        .sort((a, b) => a.timeDeltaSec - b.timeDeltaSec);

      const rankedCorners = (losses.length > 0 ? losses : [...cornerItems].sort((a, b) => Math.abs(b.timeDeltaSec) - Math.abs(a.timeDeltaSec))).slice(0, 3);

      let worstSector: { index: number; deltaSec: number } | null = null;
      for (const row of sectorComparison.rows) {
        const e = row.entries.find((item) => item.slot === primaryCmpSlot);
        if (e && e.timeDeltaSec !== null) {
          if (!worstSector || e.timeDeltaSec > worstSector.deltaSec) {
            worstSector = { index: row.index, deltaSec: e.timeDeltaSec };
          }
        }
      }

      return {
        mode: 'compare' as const,
        cmpSlot: primaryCmpSlot,
        cmpRunNumber: primaryCmpRun.runNumber,
        refRunNumber: lap1.runNumber,
        totalDeltaSec,
        cornersDeltaSumSec,
        straightsDeltaSec,
        coastDeltaPct,
        brakeGDelta,
        rankedCorners,
        topGain: gains[0] ?? null,
        worstSector,
      };
    }

    // Modo 1 volta selecionada: aponta zonas mais exigentes e tempo neutro (coast)
    const hardestCorners = [...cornerAnalysis]
      .sort((a, b) => b.speedDropKmh - a.speedDropKmh)
      .slice(0, 3)
      .map((c) => {
        const refEntry = c.entries[0];
        return {
          cornerIndex: c.cornerIndex,
          label: c.label,
          refApexDistM: c.refApexDistM,
          refBrakeStartM: c.refBrakeStartM,
          speedDropKmh: c.speedDropKmh,
          apexSpeedKmh: refEntry?.apexSpeedKmh ?? 0,
          peakBrakeG: refEntry?.peakBrakeG ?? 0,
          peakLatG: refEntry?.peakLatG ?? 0,
        };
      });

    return {
      mode: 'single' as const,
      refRunNumber: lap1?.runNumber ?? 1,
      profile: refDyn.profile,
      hardestCorners,
    };
  }, [drivingDynamics, showLap2, showLap3, lap1, lap2, lap3, cornerAnalysis, sectorComparison.rows]);

  const lapSlotColorClass = (slot: 1 | 2 | 3) =>
    slot === 1
      ? 'text-[var(--ps-emerald)]'
      : slot === 2
        ? 'text-[#FF2A2A]'
        : 'text-[#38BDF8]';

  const topOpportunities = useMemo(() => {
    if (cornerAnalysis.length === 0) {
      return { mode: 'none' as const, items: [] as never[] };
    }
    const primaryCmpSlot: 2 | 3 | null = showLap2 ? 2 : showLap3 ? 3 : null;
    if (primaryCmpSlot) {
      const mapped = cornerAnalysis
        .map((c) => {
          const entry = c.entries.find((e) => e.slot === primaryCmpSlot);
          if (!entry || entry.timeDeltaSec === null) return null;
          return {
            cornerIndex: c.cornerIndex,
            label: c.label,
            refApexDistM: c.refApexDistM,
            timeDeltaSec: entry.timeDeltaSec,
            entrySpeedKmh: entry.entrySpeedKmh,
            apexSpeedKmh: entry.apexSpeedKmh,
            exitSpeedKmh: entry.exitSpeedKmh,
            deltaApexKmh: entry.deltaApexKmh,
            deltaExitKmh: entry.deltaExitKmh,
            brakeShiftM: entry.brakeShiftM,
            peakLatG: entry.peakLatG,
            causeLabel: entry.causeLabel,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const losses = mapped
        .filter((m) => m.timeDeltaSec > 0.01)
        .sort((a, b) => b.timeDeltaSec - a.timeDeltaSec);
      const others = mapped
        .filter((m) => m.timeDeltaSec <= 0.01)
        .sort((a, b) => b.timeDeltaSec - a.timeDeltaSec);
      const top3 = [...losses, ...others].slice(0, 3);
      return { mode: 'compare' as const, cmpSlot: primaryCmpSlot, items: top3 };
    }

    const singleTop3 = [...cornerAnalysis]
      .sort((a, b) => b.speedDropKmh - a.speedDropKmh)
      .slice(0, 3)
      .map((c) => {
        const ref = c.entries[0];
        return {
          cornerIndex: c.cornerIndex,
          label: c.label,
          refApexDistM: c.refApexDistM,
          speedDropKmh: c.speedDropKmh,
          entrySpeedKmh: ref?.entrySpeedKmh ?? 0,
          apexSpeedKmh: ref?.apexSpeedKmh ?? 0,
          exitSpeedKmh: ref?.exitSpeedKmh ?? 0,
          peakLatG: ref?.peakLatG ?? 0,
        };
      });
    return { mode: 'single' as const, cmpSlot: null, items: singleTop3 };
  }, [cornerAnalysis, showLap2, showLap3]);

  const renderTop3OpportunitiesCard = () => {
    if (topOpportunities.mode === 'none' || topOpportunities.items.length === 0) return null;
    return (
      <div className="rounded-2xl border border-[#EF233C]/45 bg-[var(--ps-surface)] p-3 text-[var(--ps-text)] space-y-2 font-mono tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-black tracking-wide text-[var(--ps-text)] uppercase">
            <Target className="h-4 w-4 text-[#EF233C]" />
            <span>Top 3 Oportunidades</span>
          </span>
          <span className="text-[10px] font-bold text-[var(--ps-muted)]">
            Toque p/ loop 0.5x na curva
          </span>
        </div>

        <div className="divide-y divide-[var(--ps-border)] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] overflow-hidden">
          {topOpportunities.mode === 'compare'
            ? topOpportunities.items.map((item, idx) => {
                const isLoss = item.timeDeltaSec > 0.01;
                const isGain = item.timeDeltaSec < -0.01;
                return (
                  <button
                    key={`top3_cmp_${item.cornerIndex}`}
                    type="button"
                    onClick={() =>
                      handleInspectCornerOnMap(
                        item.refApexDistM,
                        `top3_${item.cornerIndex}`,
                        item.label
                      )
                    }
                    className="flex min-h-[54px] w-full items-center justify-between gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--ps-surface)] active:scale-[0.99]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black ${
                          isLoss
                            ? 'bg-red-500/20 text-[#FF2A2A] border border-red-500/40'
                            : isGain
                              ? 'bg-emerald-500/20 text-[var(--ps-emerald)] border border-emerald-500/40'
                              : 'bg-[var(--ps-surface)] text-[var(--ps-muted)] border border-[var(--ps-border)]'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="font-black text-[var(--ps-text)]">{item.label}</span>
                          <span className="text-[10px] font-bold text-[var(--ps-muted)]">
                            {item.refApexDistM}m
                          </span>
                          <span
                            className={`text-[10px] font-extrabold uppercase ${
                              isGain ? 'text-[var(--ps-emerald)]' : 'text-[var(--ps-amber)]'
                            }`}
                          >
                            · {item.causeLabel}
                          </span>
                        </div>
                        <p className="truncate text-[10px] font-bold text-[var(--ps-muted)]">
                          Ent {item.entrySpeedKmh} · Ápice {item.apexSpeedKmh}
                          {item.deltaApexKmh !== null ? ` (${formatSignedKmh(item.deltaApexKmh)})` : ''} · Saí{' '}
                          {item.exitSpeedKmh} km/h
                          {hasAdvancedGpsMetrics &&
                          item.brakeShiftM !== null &&
                          Math.abs(item.brakeShiftM) >= 3
                            ? ` · Fr ${item.brakeShiftM > 0 ? `+${item.brakeShiftM}m` : `${item.brakeShiftM}m`}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`text-base font-black ${
                          isLoss
                            ? 'text-[#FF2A2A]'
                            : isGain
                              ? 'text-[var(--ps-emerald)]'
                              : 'text-[var(--ps-muted)]'
                        }`}
                      >
                        {formatSignedSec(item.timeDeltaSec)}
                      </span>
                      <ArrowUpRight className="h-4 w-4 text-[var(--ps-muted)]" />
                    </div>
                  </button>
                );
              })
            : topOpportunities.items.map((item, idx) => (
                <button
                  key={`top3_solo_${item.cornerIndex}`}
                  type="button"
                  onClick={() =>
                    handleInspectCornerOnMap(
                      item.refApexDistM,
                      `top3_solo_${item.cornerIndex}`,
                      item.label
                    )
                  }
                  className="flex min-h-[54px] w-full items-center justify-between gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--ps-surface)] active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 text-xs font-black text-[var(--ps-amber)]">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-black text-[var(--ps-text)]">{item.label}</span>
                        <span className="text-[10px] font-bold text-[var(--ps-muted)]">
                          {item.refApexDistM}m
                        </span>
                      </div>
                      <p className="truncate text-[10px] font-bold text-[var(--ps-muted)]">
                        Ent {item.entrySpeedKmh} · Ápice {item.apexSpeedKmh} · Saída {item.exitSpeedKmh} km/h
                        {hasAdvancedGpsMetrics && item.peakLatG > 0.05
                          ? ` · Lat ${item.peakLatG.toFixed(1)}G`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="text-sm font-black text-[var(--ps-amber)]">
                      -{item.speedDropKmh} km/h
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-[var(--ps-muted)]" />
                  </div>
                </button>
              ))}
        </div>
      </div>
    );
  };

  const renderSectorComparisonCards = (compact: boolean) => {
    if (drivingDynamics.length === 0) return null;
    const refSectorProfiles = drivingDynamics.find((d) => d.slot === 1)?.sectorProfiles ?? [];
    const primaryCmpSlot: 2 | 3 | null = showLap2 ? 2 : showLap3 ? 3 : null;
    const cmpSectorProfiles = primaryCmpSlot
      ? drivingDynamics.find((d) => d.slot === primaryCmpSlot)?.sectorProfiles ?? []
      : [];

    return (
      <div
        className={`rounded-xl border border-[var(--ps-border)] ${
          compact ? 'bg-[var(--ps-surface)] p-2.5' : 'bg-[var(--ps-card-deep)] p-3'
        } space-y-2.5 font-mono tabular-nums`}
      >
        {/* 1. Assinatura / DNA de Pilotagem */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
            <Gauge className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
            <span>DNA de Pilotagem &amp; Eficiência</span>
          </span>
          <span className="text-[9px] font-bold text-[var(--ps-muted)]">
            <strong className="text-[var(--ps-emerald)]">Acel</strong> ·{' '}
            <strong className="text-[var(--ps-amber)]">Neutro</strong> ·{' '}
            <strong className="text-[#FF2A2A]">Freio</strong>
          </span>
        </div>

        <div className="divide-y divide-[var(--ps-border)] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]">
          {drivingDynamics.map((item) => (
            <div key={`dna_lap_${item.slot}`} className="px-2.5 py-2 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                <div className="flex items-center gap-2">
                  <span className={`font-black ${lapSlotColorClass(item.slot)}`}>
                    V{item.slot} #{item.runNumber}
                  </span>
                  <span className="font-bold text-[var(--ps-text)]">
                    Acel {item.profile.accelPct}% · Neutro {item.profile.coastPct}% · Freio{' '}
                    {item.profile.brakePct}%
                  </span>
                </div>
                {hasAdvancedGpsMetrics ? (
                  <div className="flex items-center gap-2 text-[9px] font-bold text-[var(--ps-muted)]">
                    <span>
                      Fr <strong className="text-[var(--ps-text)]">{item.profile.peakBrakeG.toFixed(2)}G</strong>
                    </span>
                    <span>
                      Lat <strong className="text-[var(--ps-text)]">{item.profile.peakLatG.toFixed(2)}G</strong>
                    </span>
                    <span>
                      TB <strong className="text-[var(--ps-amber)]">{item.profile.trailBrakingPct}%</strong>
                    </span>
                  </div>
                ) : (
                  <span className="text-[9px] font-bold text-[var(--ps-muted)]">
                    GPS {sessionGpsHz}Hz
                  </span>
                )}
              </div>

              <div className="flex h-1.5 w-full overflow-hidden rounded-sm bg-[var(--ps-card-deep)]">
                <div
                  style={{ width: `${item.profile.accelPct}%` }}
                  className="bg-[#10B981]"
                  title={`Aceleração: ${item.profile.accelPct}%`}
                />
                <div
                  style={{ width: `${item.profile.coastPct}%` }}
                  className="bg-[#F59E0B]"
                  title={`Neutro/Embalado: ${item.profile.coastPct}%`}
                />
                <div
                  style={{ width: `${item.profile.brakePct}%` }}
                  className="bg-[#FF2A2A]"
                  title={`Frenagem: ${item.profile.brakePct}%`}
                />
              </div>
            </div>
          ))}
        </div>

        {/* 2. Dinâmica por Setor (Tabela compacta sem duplicar tempos totais) */}
        {sectorComparison.rows.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[9px] font-bold text-[var(--ps-muted)] uppercase">
              <span>Dinâmica por Setor (Toque p/ Zoom)</span>
              <span>
                {primaryCmpSlot ? `Comparando V${primaryCmpSlot} vs V1` : 'Métricas V1'}
              </span>
            </div>
            <div className="overflow-x-auto rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]">
              <table className="w-full min-w-[300px] border-collapse text-left text-[10px]">
                <thead>
                  <tr className="border-b border-[var(--ps-border)] text-[8px] font-bold text-[var(--ps-muted)] uppercase">
                    <th className="px-2 py-1.5">Setor</th>
                    <th className="px-1.5 py-1.5 text-right">{primaryCmpSlot ? 'Δt' : 'Tempo'}</th>
                    <th className="px-1.5 py-1.5 text-right">V.Méd</th>
                    <th className="px-1.5 py-1.5 text-right">Acel/Neu/Fre</th>
                    {hasAdvancedGpsMetrics && <th className="px-2 py-1.5 text-right">Fr / Lat</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ps-border)]">
                  {sectorComparison.rows.map((row, rIdx) => {
                    const refEntry = row.entries[0];
                    const cmpEntry = primaryCmpSlot
                      ? row.entries.find((e) => e.slot === primaryCmpSlot) ?? null
                      : null;
                    const activeProf =
                      (primaryCmpSlot ? cmpSectorProfiles[rIdx] : refSectorProfiles[rIdx]) ?? null;
                    const isZoomed = zoomSectorIdx === row.index;
                    const deltaSec = cmpEntry?.timeDeltaSec ?? null;
                    const deltaCls =
                      deltaSec === null || Math.abs(deltaSec) < 0.01
                        ? 'text-[var(--ps-muted)]'
                        : deltaSec < 0
                          ? 'text-[var(--ps-emerald)]'
                          : 'text-[#FF2A2A]';

                    const activeAvg = cmpEntry?.metrics.avgSpeedKmh ?? refEntry?.metrics.avgSpeedKmh ?? null;
                    const avgDelta = cmpEntry?.avgSpeedDeltaKmh ?? null;

                    return (
                      <tr
                        key={`sec_dyn_${row.index}`}
                        onClick={() => {
                          setProReplayPlaying(false);
                          setReplayElapsedMs(null);
                          setZoomSectorIdx((prev) => (prev === row.index ? null : row.index));
                        }}
                        className={`cursor-pointer transition-colors ${
                          isZoomed
                            ? 'bg-amber-500/12'
                            : 'hover:bg-[var(--ps-card-deep)]/60'
                        }`}
                      >
                        <td className="px-2 py-2 whitespace-nowrap">
                          <span className="font-black text-[var(--ps-amber)]">S{row.index}</span>
                          <span className="ml-1 text-[9px] text-[var(--ps-muted)]">
                            {row.fromDistM}–{row.toDistM}m
                          </span>
                        </td>
                        <td className={`px-1.5 py-2 text-right font-black whitespace-nowrap ${deltaCls}`}>
                          {cmpEntry
                            ? formatSignedSec(deltaSec)
                            : formatSectorSec(refEntry?.metrics.durationMs ?? null)}
                        </td>
                        <td className="px-1.5 py-2 text-right whitespace-nowrap">
                          <span className="font-extrabold text-[var(--ps-text)]">
                            {activeAvg ?? '--'}
                          </span>
                          {avgDelta !== null && avgDelta !== 0 && (
                            <span
                              className={`ml-0.5 text-[9px] font-bold ${
                                avgDelta > 0 ? 'text-[var(--ps-emerald)]' : 'text-[#FF2A2A]'
                              }`}
                            >
                              ({avgDelta > 0 ? '+' : ''}{avgDelta})
                            </span>
                          )}
                        </td>
                        <td className="px-1.5 py-2 text-right font-bold whitespace-nowrap">
                          {activeProf ? (
                            <span>
                              <span className="text-[var(--ps-emerald)]">{activeProf.accelPct}</span>
                              <span className="text-[var(--ps-muted)]">/</span>
                              <span className="text-[var(--ps-amber)]">{activeProf.coastPct}</span>
                              <span className="text-[var(--ps-muted)]">/</span>
                              <span className="text-[#FF2A2A]">{activeProf.brakePct}%</span>
                            </span>
                          ) : (
                            '--'
                          )}
                        </td>
                        {hasAdvancedGpsMetrics && (
                          <td className="px-2 py-2 text-right text-[9px] font-bold text-[var(--ps-muted)] whitespace-nowrap">
                            {activeProf
                              ? `${activeProf.peakBrakeG.toFixed(2)} / ${activeProf.peakLatG.toFixed(2)}G`
                              : '--'}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderImprovementDiagnosticCard = (compact: boolean) => {
    if (!timeImpactSummary) return null;

    if (timeImpactSummary.mode === 'single') {
      return (
        <div
          className={`rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] ${
            compact ? 'p-2.5' : 'p-3'
          } space-y-2 font-mono tabular-nums`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-[var(--ps-amber)] uppercase">
              <TrendingUp className="h-3.5 w-3.5 shrink-0" />
              <span>Diagnóstico da Volta #{timeImpactSummary.refRunNumber}</span>
            </span>
            {hasAdvancedGpsMetrics ? (
              <span className="text-[9px] font-bold text-[var(--ps-muted)]">
                G-G Máx {timeImpactSummary.profile.peakCombinedG.toFixed(2)}G
              </span>
            ) : (
              <span className="text-[9px] font-bold text-[var(--ps-muted)]">
                GPS {sessionGpsHz}Hz
              </span>
            )}
          </div>

          <p className="text-[11px] font-extrabold leading-snug text-[var(--ps-text)]">
            Tempo em <span className="text-[var(--ps-amber)]">Neutro/Embalado: {timeImpactSummary.profile.coastPct}%</span>
            {hasAdvancedGpsMetrics && (
              <>
                {' '}· Trail-Braking em curva:{' '}
                <span className="text-[var(--ps-emerald)]">{timeImpactSummary.profile.trailBrakingPct}%</span>
              </>
            )}
            .
            <span className="font-semibold text-[var(--ps-muted)]">
              {' '}Selecione V2 ou V3 para calcular o Δt exato por curva.
            </span>
          </p>

          {timeImpactSummary.hardestCorners.length > 0 && (
            <div className="divide-y divide-[var(--ps-border)] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)]">
              {timeImpactSummary.hardestCorners.map((c, idx) => (
                <button
                  key={`solo_hard_${c.cornerIndex}`}
                  type="button"
                  onClick={() => handleInspectCornerOnMap(c.refApexDistM, `diag_solo_${c.cornerIndex}`)}
                  className="flex min-h-[42px] w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--ps-surface)]"
                >
                  <div className="min-w-0">
                    <span className="text-[11px] font-black text-[var(--ps-text)]">
                      #{idx + 1} {c.label}
                    </span>
                    <span className="ml-1.5 text-[9px] font-bold text-[var(--ps-muted)]">
                      {c.refApexDistM}m · Ápice {c.apexSpeedKmh} km/h
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-[10px] font-black">
                    {hasAdvancedGpsMetrics ? (
                      <>
                        <span className="text-[#FF2A2A]">{c.peakBrakeG.toFixed(2)}G</span>
                        <span className="text-[var(--ps-amber)]">Lat {c.peakLatG.toFixed(2)}G</span>
                      </>
                    ) : (
                      <span className="text-[var(--ps-amber)]">-{c.speedDropKmh} km/h</span>
                    )}
                    <ArrowUpRight className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      );
    }

    const isOverallGain = timeImpactSummary.totalDeltaSec < 0;
    const toneBorder = isOverallGain
      ? 'border-emerald-500/45 bg-emerald-500/8'
      : 'border-red-500/45 bg-red-500/8';
    const headlineColor = isOverallGain ? 'text-[var(--ps-emerald)]' : 'text-[#FF2A2A]';

    return (
      <div
        className={`rounded-xl border ${toneBorder} ${
          compact ? 'p-2.5' : 'p-3'
        } space-y-2 font-mono tabular-nums`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`inline-flex items-center gap-1.5 text-[10px] font-black uppercase ${headlineColor}`}>
            <TrendingUp className="h-3.5 w-3.5 shrink-0" />
            <span>
              Onde Está o Tempo · V{timeImpactSummary.cmpSlot} (#{timeImpactSummary.cmpRunNumber}) vs V1 (#
              {timeImpactSummary.refRunNumber})
            </span>
          </span>
          <span className={`text-xs font-black ${headlineColor}`}>
            {formatSignedSec(timeImpactSummary.totalDeltaSec)}
          </span>
        </div>

        {/* Decomposição Curvas vs Retas + Coasting */}
        <div className="grid grid-cols-3 gap-1.5 text-[10px]">
          <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1.5">
            <p className="text-[8px] font-bold text-[var(--ps-muted)] uppercase">Em Curvas</p>
            <p
              className={`font-black ${
                timeImpactSummary.cornersDeltaSumSec <= 0
                  ? 'text-[var(--ps-emerald)]'
                  : 'text-[#FF2A2A]'
              }`}
            >
              {formatSignedSec(timeImpactSummary.cornersDeltaSumSec)}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1.5">
            <p className="text-[8px] font-bold text-[var(--ps-muted)] uppercase">Retas / Retom.</p>
            <p
              className={`font-black ${
                timeImpactSummary.straightsDeltaSec <= 0
                  ? 'text-[var(--ps-emerald)]'
                  : 'text-[#FF2A2A]'
              }`}
            >
              {formatSignedSec(timeImpactSummary.straightsDeltaSec)}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1.5">
            <p className="text-[8px] font-bold text-[var(--ps-muted)] uppercase">Δ Neutro/Coast</p>
            <p
              className={`font-black ${
                timeImpactSummary.coastDeltaPct <= 0
                  ? 'text-[var(--ps-emerald)]'
                  : 'text-[var(--ps-amber)]'
              }`}
            >
              {timeImpactSummary.coastDeltaPct > 0 ? '+' : ''}
              {timeImpactSummary.coastDeltaPct}%
            </p>
          </div>
        </div>

        {/* Top 3 Curvas por Impacto Real em Segundos */}
        {timeImpactSummary.rankedCorners.length > 0 && (
          <div className="divide-y divide-[var(--ps-border)] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]">
            {timeImpactSummary.rankedCorners.map((item, idx) => {
              const itemGain = item.timeDeltaSec < 0;
              return (
                <button
                  key={`impact_${item.cornerIndex}`}
                  type="button"
                  onClick={() => handleInspectCornerOnMap(item.refApexDistM, `diag_${item.cornerIndex}`)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--ps-card-deep)]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-black text-[var(--ps-text)]">
                        #{idx + 1} {item.label}
                      </span>
                      <span className="text-[9px] font-bold text-[var(--ps-muted)]">
                        {item.refApexDistM}m
                      </span>
                      <span
                        className={`text-[9px] font-extrabold uppercase ${
                          itemGain ? 'text-[var(--ps-emerald)]' : 'text-[var(--ps-amber)]'
                        }`}
                      >
                        · {item.causeLabel}
                      </span>
                    </div>
                    <p className="text-[9px] font-bold text-[var(--ps-muted)] truncate">
                      Ápice {item.apexSpeedKmh}
                      {item.deltaApexKmh !== null ? ` (${formatSignedKmh(item.deltaApexKmh)})` : ''} · Saída{' '}
                      {item.exitSpeedKmh}
                      {item.deltaExitKmh !== null ? ` (${formatSignedKmh(item.deltaExitKmh)}) km/h` : ' km/h'}
                      {hasAdvancedGpsMetrics &&
                      item.brakeShiftM !== null &&
                      Math.abs(item.brakeShiftM) >= 3
                        ? ` · Freio ${item.brakeShiftM > 0 ? `+${item.brakeShiftM}m tarde` : `${item.brakeShiftM}m antes`}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`text-xs font-black ${
                        itemGain ? 'text-[var(--ps-emerald)]' : 'text-[#FF2A2A]'
                      }`}
                    >
                      {formatSignedSec(item.timeDeltaSec)}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderCriticalCornersComparison = (compact: boolean) => {
    if (lap1Samples.length < 6) return null;
    return (
      <div
        className={`rounded-xl border border-[var(--ps-border)] ${
          compact ? 'bg-[var(--ps-surface)] p-2.5' : 'bg-[var(--ps-card-deep)] p-3'
        } space-y-2 font-mono tabular-nums`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
            <Target className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
            <span>
              {hasAdvancedGpsMetrics
                ? 'Curvas & Frenagem (ΔTempo · Ponto de Freio · G)'
                : 'Curvas & Velocidades (Entrada · Ápice · Saída · Δt)'}
            </span>
          </span>

          <div
            className="inline-flex shrink-0 items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5 text-[9px] font-black uppercase"
            role="group"
            aria-label="Ordenar análise de curvas"
          >
            <button
              type="button"
              onClick={() => setCornerSortMode('impact')}
              className={`rounded px-2 py-0.5 transition-colors ${
                cornerSortMode === 'impact'
                  ? 'bg-[var(--ps-amber)] text-[#050608]'
                  : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Impacto (Δt)
            </button>
            <button
              type="button"
              onClick={() => setCornerSortMode('distance')}
              className={`rounded px-2 py-0.5 transition-colors ${
                cornerSortMode === 'distance'
                  ? 'bg-[var(--ps-emerald)] text-[#050608]'
                  : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Ordem Pista
            </button>
          </div>
        </div>

        {sortedCornerAnalysis.length === 0 ? (
          <p className="py-2 text-center text-[10px] text-[var(--ps-muted)]">
            Nenhuma curva com desaceleração acentuada detectada neste traçado.
          </p>
        ) : (
          <div className="space-y-2">
            {sortedCornerAnalysis.map((corner) => {
              const primaryCmp =
                corner.entries.find((e) => e.slot === 2) ??
                corner.entries.find((e) => e.slot === 3) ??
                null;
              const headlineDelta = primaryCmp?.timeDeltaSec ?? null;
              const headlineCls =
                headlineDelta === null || Math.abs(headlineDelta) < 0.01
                  ? 'text-[var(--ps-muted)]'
                  : headlineDelta < 0
                    ? 'text-[var(--ps-emerald)]'
                    : 'text-[#FF2A2A]';

              return (
                <button
                  key={`corner_${corner.cornerIndex}`}
                  type="button"
                  onClick={() =>
                    handleInspectCornerOnMap(
                      corner.refApexDistM,
                      `list_${corner.cornerIndex}`,
                      corner.label
                    )
                  }
                  title={`Ver ${corner.label} (${corner.refApexDistM}m) em loop 0.5x no mapa`}
                  className="block min-h-[54px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 text-left transition-colors hover:border-[var(--ps-accent)]/60 hover:bg-[var(--ps-card-deep)]/65"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-black text-[var(--ps-text)]">{corner.label}</span>
                      <span className="text-[9px] font-bold text-[var(--ps-muted)]">
                        Ápice {corner.refApexDistM}m
                        {hasAdvancedGpsMetrics ? ` · Freio ${corner.refBrakeStartM}m` : ''}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                      {primaryCmp && (
                        <span className="text-[9px] font-bold text-[var(--ps-amber)] uppercase">
                          {primaryCmp.causeLabel}
                        </span>
                      )}
                      {headlineDelta !== null ? (
                        <span className={`text-xs font-black ${headlineCls}`}>
                          {formatSignedSec(headlineDelta)}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-[var(--ps-muted)]">
                          -{corner.speedDropKmh} km/h
                        </span>
                      )}
                      <ArrowUpRight className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                    </div>
                  </div>

                  {/* Mini-grid de 3 colunas: ENTRADA / ÁPICE / SAÍDA */}
                  <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-1.5 py-1.5">
                      <p className="text-[8.5px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                        Entrada
                      </p>
                      <div className="mt-1 space-y-0.5 text-[10.5px]">
                        {corner.entries.map((entry) => (
                          <div
                            key={`c_${corner.cornerIndex}_ent_${entry.slot}`}
                            className="flex items-center justify-center gap-1"
                          >
                            <span className={`text-[9px] font-black ${lapSlotColorClass(entry.slot)}`}>
                              V{entry.slot}
                            </span>
                            <span className="font-extrabold text-[var(--ps-text)]">
                              {entry.entrySpeedKmh}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg border border-amber-500/35 bg-amber-500/8 px-1.5 py-1.5">
                      <p className="text-[8.5px] font-extrabold tracking-wider text-[var(--ps-amber)] uppercase">
                        Ápice
                      </p>
                      <div className="mt-1 space-y-0.5 text-[10.5px]">
                        {corner.entries.map((entry) => (
                          <div
                            key={`c_${corner.cornerIndex}_apx_${entry.slot}`}
                            className="flex items-center justify-center gap-1"
                          >
                            <span className={`text-[9px] font-black ${lapSlotColorClass(entry.slot)}`}>
                              V{entry.slot}
                            </span>
                            <span className="font-black text-[var(--ps-text)]">
                              {entry.apexSpeedKmh}
                            </span>
                            {entry.slot > 1 &&
                              entry.deltaApexKmh !== null &&
                              entry.deltaApexKmh !== 0 && (
                                <span
                                  className={`text-[9px] font-black ${
                                    entry.deltaApexKmh > 0
                                      ? 'text-[var(--ps-emerald)]'
                                      : 'text-[#FF2A2A]'
                                  }`}
                                >
                                  {formatSignedKmh(entry.deltaApexKmh)}
                                </span>
                              )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-1.5 py-1.5">
                      <p className="text-[8.5px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                        Saída
                      </p>
                      <div className="mt-1 space-y-0.5 text-[10.5px]">
                        {corner.entries.map((entry) => (
                          <div
                            key={`c_${corner.cornerIndex}_sai_${entry.slot}`}
                            className="flex items-center justify-center gap-1"
                          >
                            <span className={`text-[9px] font-black ${lapSlotColorClass(entry.slot)}`}>
                              V{entry.slot}
                            </span>
                            <span className="font-extrabold text-[var(--ps-text)]">
                              {entry.exitSpeedKmh}
                            </span>
                            {entry.slot > 1 &&
                              entry.deltaExitKmh !== null &&
                              entry.deltaExitKmh !== 0 && (
                                <span
                                  className={`text-[9px] font-black ${
                                    entry.deltaExitKmh > 0
                                      ? 'text-[var(--ps-emerald)]'
                                      : 'text-[#FF2A2A]'
                                  }`}
                                >
                                  {formatSignedKmh(entry.deltaExitKmh)}
                                </span>
                              )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {hasAdvancedGpsMetrics && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[9px] font-bold text-[var(--ps-muted)]">
                      {corner.entries.map((entry) => {
                        const isRef = entry.slot === 1;
                        const brakeShiftLabel = isRef
                          ? `${entry.brakeStartDistM}m`
                          : entry.brakeShiftM === null || Math.abs(entry.brakeShiftM) < 2
                            ? '0m'
                            : entry.brakeShiftM > 0
                              ? `+${entry.brakeShiftM}m`
                              : `${entry.brakeShiftM}m`;
                        return (
                          <span key={`c_${corner.cornerIndex}_adv_${entry.slot}`}>
                            <strong className={lapSlotColorClass(entry.slot)}>V{entry.slot}</strong>{' '}
                            Fr {brakeShiftLabel} · {entry.peakBrakeG.toFixed(1)}/{entry.peakLatG.toFixed(1)}G
                          </span>
                        );
                      })}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* 1. MELHOR VOLTA & MATRIZ GERAL DE VOLTAS & PARCIAIS NO TOPO */}
      <div className="space-y-2.5">
        <div className="rounded-2xl border border-[#10B981]/50 bg-[var(--ps-surface)] p-3 text-[var(--ps-text)] shadow-sm space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-full border-2 border-[#10B981] bg-[#10B981]/15 font-mono">
                <Award className="h-4 w-4 text-[var(--ps-emerald)]" />
                <span className="text-[9px] font-black text-[var(--ps-emerald)]">
                  {raceChronoMatrix.bestRun ? `#${raceChronoMatrix.bestRun.runNumber}` : '--'}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold tracking-wider text-[var(--ps-emerald)] uppercase">
                  Melhor Volta · Referência da Sessão
                </p>
                <p className="font-mono text-2xl font-black leading-tight text-[var(--ps-text)] tabular-nums sm:text-3xl truncate">
                  {formatStageDuration(raceChronoMatrix.bestRun?.totalMs ?? null)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
              <div>
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Vel. Máx</p>
                <p className="font-extrabold text-[var(--ps-text)]">
                  {raceChronoMatrix.bestRun ? `${raceChronoMatrix.bestRun.maxSpeedKmh} km/h` : '--'}
                </p>
              </div>
              <div>
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Vel. Méd</p>
                <p className="font-extrabold text-[var(--ps-emerald)]">
                  {raceChronoMatrix.bestRun
                    ? `${computeSafeAverageSpeedKmh({
                        distanceKm: raceChronoMatrix.bestRun.distanceKm,
                        totalMs: raceChronoMatrix.bestRun.totalMs,
                        maxSpeedKmh: raceChronoMatrix.bestRun.maxSpeedKmh,
                        samples: raceChronoMatrix.bestRun.samples,
                        storedAvgSpeedKmh: raceChronoMatrix.bestRun.avgSpeedKmh,
                      })} km/h`
                    : '--'}
                </p>
              </div>
              <div>
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Distância</p>
                <p className="font-extrabold text-[var(--ps-text)]">
                  {raceChronoMatrix.bestRun ? `${raceChronoMatrix.bestRun.distanceKm.toFixed(2)} km` : '--'}
                </p>
              </div>
              <div>
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Voltas</p>
                <p className="font-extrabold text-[var(--ps-emerald)]">
                  {raceChronoMatrix.orderedRuns.length}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2 font-mono text-[11px] tabular-nums">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                Volta Ideal:
              </span>
              <span className="font-black text-[var(--ps-text)]">
                {formatStageDuration(raceChronoMatrix.theoreticalBestMs)}
              </span>
              {raceChronoMatrix.potentialGainSec !== null && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
                    raceChronoMatrix.potentialGainSec < 0
                      ? 'bg-emerald-500/15 text-[var(--ps-emerald)]'
                      : 'bg-[var(--ps-card)] text-[var(--ps-muted)]'
                  }`}
                >
                  {formatSignedSec(raceChronoMatrix.potentialGainSec)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                Consistência:
              </span>
              <span className="rounded bg-[var(--ps-card)] px-1.5 py-0.5 text-[11px] font-black text-[var(--ps-amber)]">
                {raceChronoMatrix.consistencyPct !== null ? `${raceChronoMatrix.consistencyPct}%` : '--'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2. MATRIZ GERAL DE VOLTAS & PARCIAIS COMPLETA (SEMPRE VISÍVEL NO TOPO) */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 text-[var(--ps-text)] space-y-2 sm:p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-['Barlow_Condensed'] text-base font-bold tracking-wide uppercase sm:text-lg">
            Matriz Geral de Voltas &amp; Parciais
          </h3>

          {raceChronoMatrix.sectors.length > 0 && (
            <div
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-0.5 font-mono text-[10px] font-bold"
              role="tablist"
              aria-label="Modo de exibição das parciais"
            >
              <button
                type="button"
                role="tab"
                aria-selected={matrixSplitMode === 'sectors'}
                onClick={() => setMatrixSplitMode('sectors')}
                className={`rounded-md px-2 py-1 whitespace-nowrap transition-colors ${
                  matrixSplitMode === 'sectors'
                    ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-sm'
                    : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                Parciais
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={matrixSplitMode === 'cumulative'}
                onClick={() => setMatrixSplitMode('cumulative')}
                className={`rounded-md px-2 py-1 whitespace-nowrap transition-colors ${
                  matrixSplitMode === 'cumulative'
                    ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-sm'
                    : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                Acumulado
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)]">
          <table className="w-full border-collapse font-mono tabular-nums text-[11px] sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--ps-border)] bg-[var(--ps-surface)]/80 text-[10px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase sm:text-[11px]">
                <th className="px-2 py-2 text-left whitespace-nowrap sm:px-3">Volta</th>
                <th className="px-1.5 py-2 text-right whitespace-nowrap sm:px-3">Total</th>
                <th className="px-1.5 py-2 text-right whitespace-nowrap sm:px-3">Diff</th>
                {raceChronoMatrix.sectors.map((sec, idx) => (
                  <th
                    key={`mtx_h_${sec.index ?? idx}`}
                    className="px-1.5 py-2 text-right whitespace-nowrap sm:px-3"
                  >
                    P{sec.index ?? idx + 1}
                  </th>
                ))}
                {onDeleteRun && (
                  <th className="w-8 px-1 py-2 text-right whitespace-nowrap sm:px-2.5">
                    <span className="sr-only">Excluir</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ps-border)]/70">
              {raceChronoMatrix.orderedRuns.length >= 2 &&
                raceChronoMatrix.theoreticalBestMs !== null && (
                  <tr className="bg-emerald-500/18 text-[var(--ps-emerald)]">
                    <td className="px-2 py-2 text-left font-black whitespace-nowrap sm:px-3">
                      Ideal
                    </td>
                    <td className="px-1.5 py-2 text-right font-black whitespace-nowrap sm:px-3">
                      {formatStageDuration(raceChronoMatrix.theoreticalBestMs)}
                    </td>
                    <td className="px-1.5 py-2 text-right font-extrabold whitespace-nowrap sm:px-3">
                      {formatCompactSignedSec(raceChronoMatrix.potentialGainSec)}
                    </td>
                    {raceChronoMatrix.sectors.map((sec, idx) => {
                      let optValMs: number | null = null;
                      if (matrixSplitMode === 'sectors') {
                        optValMs = raceChronoMatrix.bestSectorMsList[idx] ?? null;
                      } else {
                        const slice = raceChronoMatrix.bestSectorMsList.slice(0, idx + 1);
                        if (slice.every((v): v is number => typeof v === 'number' && v > 0)) {
                          optValMs = slice.reduce((a, b) => a + b, 0);
                        } else {
                          optValMs = raceChronoMatrix.bestCumulativeMsList[idx] ?? null;
                        }
                      }
                      return (
                        <td
                          key={`mtx_opt_${sec.index ?? idx}`}
                          className="px-1.5 py-2 text-right font-black whitespace-nowrap sm:px-3"
                        >
                          {formatCompactMatrixTime(optValMs)}
                        </td>
                      );
                    })}
                    {onDeleteRun && <td className="px-1 py-2 sm:px-2.5" />}
                  </tr>
                )}

              {raceChronoMatrix.orderedRuns.map(({ run, metrics, cumulativeMsList }) => {
                const isBestLap = raceChronoMatrix.bestRun?.id === run.id;
                const isRefLap = raceChronoMatrix.refRun?.id === run.id;
                const deltaVsRefSec =
                  raceChronoMatrix.refRun && run.totalMs > 0 && raceChronoMatrix.refRun.totalMs > 0
                    ? Number(((run.totalMs - raceChronoMatrix.refRun.totalMs) / 1000).toFixed(2))
                    : null;
                const canDelete = Boolean(onDeleteRun) && !run.id.startsWith('live_snapshot_');
                const isConfirming = confirmDeleteRunId === run.id;

                const totalCellTone =
                  isBestLap || isRefLap
                    ? 'bg-emerald-500/20 text-[var(--ps-emerald)] font-black'
                    : deltaVsRefSec !== null && deltaVsRefSec < -0.005
                      ? 'bg-emerald-500/18 text-[var(--ps-emerald)] font-extrabold'
                      : deltaVsRefSec !== null && deltaVsRefSec > 0.005
                        ? 'bg-red-500/16 text-[#DC2626] dark:text-[#FF5555] font-extrabold'
                        : 'text-[var(--ps-text)] font-bold';

                return (
                  <tr
                    key={`mtx_${run.id}`}
                    className={`transition-colors ${
                      isRefLap ? 'bg-emerald-500/8' : 'hover:bg-[var(--ps-surface)]/45'
                    }`}
                  >
                    <td className="px-2 py-1 text-left align-middle whitespace-nowrap sm:px-3">
                      <button
                        type="button"
                        onClick={() => onSelectRefRun?.(run.id)}
                        title={
                          isRefLap
                            ? `Volta #${run.runNumber} fixada como Referência (REF)`
                            : `Toque para fixar Volta #${run.runNumber} como Referência (REF)`
                        }
                        className={`inline-flex min-h-[36px] items-center gap-1 text-left transition-colors ${
                          isRefLap
                            ? 'font-black text-[var(--ps-emerald)]'
                            : 'font-bold text-[var(--ps-text)] hover:text-[var(--ps-emerald)]'
                        }`}
                      >
                        <span>#{run.runNumber}</span>
                        {isRefLap && (
                          <span className="text-[9px] font-black tracking-tight text-[var(--ps-emerald)] uppercase">
                            REF
                          </span>
                        )}
                        {isBestLap && !isRefLap && (
                          <span
                            className="text-[10px] font-black text-[var(--ps-amber)]"
                            title="Melhor volta"
                          >
                            ★
                          </span>
                        )}
                      </button>
                    </td>

                    <td
                      className={`px-1.5 py-1 text-right align-middle whitespace-nowrap sm:px-3 ${totalCellTone}`}
                    >
                      {formatStageDuration(run.totalMs)}
                    </td>

                    <td
                      className={`px-1.5 py-1 text-right align-middle whitespace-nowrap sm:px-3 ${totalCellTone}`}
                    >
                      {deltaVsRefSec === null
                        ? '--'
                        : isRefLap
                          ? '0.00'
                          : formatCompactSignedSec(deltaVsRefSec)}
                    </td>

                    {metrics.map((m, idx) => {
                      const sec = raceChronoMatrix.sectors[idx];
                      const label = `P${sec ? sec.index : idx + 1}`;
                      const valueMs =
                        matrixSplitMode === 'sectors'
                          ? m.durationMs
                          : cumulativeMsList[idx] ?? null;
                      const bestValMs =
                        matrixSplitMode === 'sectors'
                          ? raceChronoMatrix.bestSectorMsList[idx] ?? null
                          : raceChronoMatrix.bestCumulativeMsList[idx] ?? null;
                      const refValMs =
                        matrixSplitMode === 'sectors'
                          ? raceChronoMatrix.refRunMetrics[idx]?.durationMs ?? null
                          : raceChronoMatrix.refCumulativeMsList[idx] ?? null;

                      const isRecord =
                        valueMs !== null &&
                        bestValMs !== null &&
                        Math.abs(valueMs - bestValMs) <= 15;
                      const deltaSec =
                        valueMs !== null && refValMs !== null
                          ? Number(((valueMs - refValMs) / 1000).toFixed(2))
                          : null;

                      const cellTone = isRecord
                        ? 'bg-emerald-500/24 text-[var(--ps-emerald)] font-black'
                        : deltaSec !== null && deltaSec < -0.015
                          ? 'bg-emerald-500/18 text-[var(--ps-emerald)] font-extrabold'
                          : deltaSec !== null && deltaSec > 0.015
                            ? 'bg-red-500/18 text-[#DC2626] dark:text-[#FF5555] font-extrabold'
                            : isRefLap
                              ? 'bg-emerald-500/12 text-[var(--ps-text)] font-bold'
                              : 'text-[var(--ps-text)] font-semibold';

                      const formatted = formatCompactMatrixTime(valueMs);

                      return (
                        <td
                          key={`mtx_${run.id}_p_${idx}`}
                          className={`px-1.5 py-1 text-right align-middle whitespace-nowrap transition-colors sm:px-3 ${cellTone}`}
                        >
                          {sec ? (
                            <button
                              type="button"
                              onClick={() => jumpToSectorStart(sec.fromDistKm)}
                              title={`Ir para início de ${label} (${formatted})`}
                              className="inline-flex min-h-[36px] w-full items-center justify-end text-right hover:underline"
                            >
                              {formatted}
                            </button>
                          ) : (
                            formatted
                          )}
                        </td>
                      );
                    })}

                    {onDeleteRun && (
                      <td className="px-1 py-1 text-right align-middle whitespace-nowrap sm:px-2.5">
                        {canDelete ? (
                          isConfirming ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteRunId(null);
                                  onDeleteRun(run.id);
                                }}
                                className="inline-flex min-h-[30px] items-center rounded bg-red-600 px-2 text-[10px] font-extrabold text-white hover:bg-red-500"
                              >
                                Excluir
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRunId(null)}
                                className="inline-flex min-h-[30px] items-center rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 text-[10px] font-bold text-[var(--ps-muted)]"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRunId(run.id)}
                              aria-label={`Excluir Volta #${run.runNumber}`}
                              title={`Excluir Volta #${run.runNumber}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--ps-muted)] transition-colors hover:bg-red-500/15 hover:text-[#FF2A2A]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )
                        ) : null}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. SELETORES DE VOLTAS FIXOS LOGO ABAIXO DA MATRIZ */}
      {lapSelectorSlot}

      {/* 4. SEGMENTED CONTROL FINO LOGO ACIMA DO MAPA / GRÁFICOS */}
      <div
        className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1"
        role="tablist"
        aria-label="Visualização da análise de telemetria"
      >
        <button
          type="button"
          role="tab"
          aria-selected={analysisTab === 'map'}
          onClick={() => setAnalysisTab('map')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold whitespace-nowrap transition-colors ${
            analysisTab === 'map'
              ? 'pitstop-btn-red shadow-sm'
              : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <MapIcon className="h-3.5 w-3.5 shrink-0" />
          <span>Mapa &amp; Pista</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={analysisTab === 'charts'}
          onClick={() => setAnalysisTab('charts')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold whitespace-nowrap transition-colors ${
            analysisTab === 'charts'
              ? 'pitstop-btn-red shadow-sm'
              : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
          }`}
        >
          <TrendingUp className="h-3.5 w-3.5 shrink-0" />
          <span>Gráficos &amp; Curvas</span>
        </button>
      </div>

      {analysisTab === 'map' ? (
        <div ref={mapSectionRef} className="space-y-3">
          {/* MAPA INTERATIVO + CONTROLES DE REPLAY + PLACAR NO CURSOR */}
          {lap1Samples.length > 1 && (
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 text-[var(--ps-text)] space-y-2 sm:p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-['Barlow_Condensed'] text-base font-bold tracking-wide uppercase">
                    Traçado &amp; Telemetria ao Vivo
                  </h3>
                  <span className="font-mono text-[10px] font-bold text-[var(--ps-muted)]">
                    GPS {sessionGpsHz}Hz {hasAdvancedGpsMetrics ? '· Pro' : '· Básico'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px]">
                  <span className="inline-flex items-center gap-1 font-bold text-[var(--ps-emerald)]">
                    <span className="inline-block h-[2.5px] w-3 bg-[#10B981]" />
                    V1 #{lap1?.runNumber ?? 1}
                  </span>
                  {showLap2 && (
                    <span className="inline-flex items-center gap-1 font-bold text-[#FF2A2A]">
                      <span className="inline-block h-[2.5px] w-3 bg-[#FF2A2A]" />
                      V2 #{lap2?.runNumber ?? 2}
                    </span>
                  )}
                  {showLap3 && (
                    <span className="inline-flex items-center gap-1 font-bold text-[#38BDF8]">
                      <span className="inline-block w-3 border-t-2 border-dashed border-[#38BDF8]" />
                      V3 #{lap3?.runNumber ?? 3}
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)]">
                <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--ps-border)] px-2 py-2 font-mono text-[10px] tabular-nums">
                  <div className="flex flex-wrap items-center gap-1">
                    <div
                      className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5"
                      role="tablist"
                      aria-label="Camada visual do traçado no mapa"
                    >
                      {(
                        [
                          { id: 'laps', label: 'Voltas' },
                          { id: 'speed', label: 'Vel.' },
                          { id: 'accel', label: 'Freio/Acel' },
                          { id: 'delta', label: 'Delta' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={mapLayerMode === opt.id}
                          onClick={() => setMapLayerMode(opt.id)}
                          className={`min-h-[30px] rounded-md px-2 py-1 text-[10px] font-extrabold whitespace-nowrap transition-colors ${
                            mapLayerMode === opt.id
                              ? 'pitstop-btn-red'
                              : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      aria-pressed={showMapSplits}
                      onClick={() => setShowMapSplits((v) => !v)}
                      className={`min-h-[30px] rounded-lg border px-2 py-1 text-[10px] font-extrabold whitespace-nowrap transition-colors ${
                        showMapSplits
                          ? 'border-sky-500/70 bg-sky-500/15 text-sky-400'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      Parciais
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] font-bold">
                    {mapLayerMode === 'delta' ? (
                      <>
                        <span className="text-[#10B981]">■ V2 Ganhou</span>
                        <span className="text-[#FF2A2A]">■ V2 Perdeu</span>
                      </>
                    ) : mapLayerMode === 'laps' ? (
                      <>
                        <span className="text-[#10B981]">━ V1</span>
                        {showLap2 && <span className="text-[#FF2A2A]">━ V2</span>}
                        {showLap3 && <span className="text-[#38BDF8]">━ V3</span>}
                      </>
                    ) : mapLayerMode === 'speed' ? (
                      <>
                        <span className="text-[#0EA5E9]">■ Baixa</span>
                        <span className="text-[#FACC15]">■ Média</span>
                        <span className="text-[#FF2A2A]">■ Máx</span>
                      </>
                    ) : (
                      <>
                        <span className="text-[#10B981]">■ Acel</span>
                        <span className="text-[#FF2A2A]">■ Freio</span>
                      </>
                    )}
                    {onAddRouteNote && (
                      <span className="hidden text-[var(--ps-muted)] sm:inline">
                        · Segure no traçado p/ pin
                      </span>
                    )}
                  </div>
                </div>

                <VelocityMapboxView
                  trackId={`${sessionTrack?.id || 'session'}_cockpit`}
                  editableTrace={lap1Samples}
                  ghostTrace={showLap2 ? lap2Samples : undefined}
                  thirdTrace={showLap3 ? lap3Samples : undefined}
                  offsetGhostTrace={showLap2 || showLap3}
                  orderedTraps={showMapSplits && sessionTrack ? getOrderedTrackTraps(sessionTrack) : []}
                  postEditIdx={0}
                  vehicleStyle="lap1"
                  currentPos={
                    scrubPoint.s1
                      ? { lat: scrubPoint.s1.lat, lon: scrubPoint.s1.lon }
                      : null
                  }
                  currentSpeedKmh={scrubPoint.speed1}
                  navHeadingDeg={scrubPoint.s1?.headingDeg ?? null}
                  ghostCar={
                    showLap2 && scrubPoint.s2
                      ? {
                          lat: scrubPoint.s2.lat,
                          lon: scrubPoint.s2.lon,
                          headingDeg: scrubPoint.s2.headingDeg,
                          speedKmh: scrubPoint.speed2,
                        }
                      : null
                  }
                  thirdCar={
                    showLap3 && scrubPoint.s3
                      ? {
                          lat: scrubPoint.s3.lat,
                          lon: scrubPoint.s3.lon,
                          headingDeg: scrubPoint.s3.headingDeg,
                          speedKmh: scrubPoint.speed3,
                        }
                      : null
                  }
                  heatmapMode={mapLayerMode}
                  showSpeedBadges={false}
                  compactCarMarkers={true}
                  autoFollowCar={replayAutoFollow}
                  onToggleAutoFollow={() => setReplayAutoFollow((v) => !v)}
                  onAutoFollowPausedByUser={() => setReplayAutoFollow(false)}
                  focusBoundsRequest={focusBoundsReq}
                  routeNotes={routeNotes}
                  onMapRouteContextMenu={onAddRouteNote ? handleMapRouteContextMenu : undefined}
                  onSelectRouteNote={handleSelectRouteNotePin}
                  mapFloatingOverlay={renderMapFloatingOverlay()}
                  mapStyleIndex={analysisMapSatellite ? 2 : 0}
                  showQuickSatelliteToggle={true}
                  onToggleSatellite={() => setAnalysisMapSatellite((v) => !v)}
                  onCycleMapStyle={() => setAnalysisMapSatellite((v) => !v)}
                  onFullscreenToggle={() => {
                    setReplayAutoFollow(true);
                    setProFullscreen(true);
                  }}
                  containerClassName="relative h-[450px] min-h-[55vh] w-full overflow-hidden bg-[#000000] sm:h-[540px]"
                />
              </div>

              {/* CONTROLES DE REPLAY INTACTOS LOGO ABAIXO DO MAPA */}
              {renderReplayControlBar(false)}

              {/* GRANDE PLACAR DE TELEMETRIA NO CURSOR (V1 VERDE · V2 VERMELHO · DELTA CURSOR) */}
              {(() => {
                const cmpActive = showLap2 || showLap3;
                const cmpLabel = showLap2
                  ? `V2 #${lap2?.runNumber ?? 2}`
                  : showLap3
                    ? `V3 #${lap3?.runNumber ?? 3}`
                    : 'V2 COMP.';
                const cmpSpeed = showLap2
                  ? scrubPoint.speed2
                  : showLap3
                    ? scrubPoint.speed3
                    : null;
                const cmpDeltaSec = showLap2
                  ? scrubPoint.timeDelta2vs1Sec
                  : showLap3
                    ? scrubPoint.timeDelta3vs1Sec
                    : null;
                const cmpDeltaKmh = showLap2
                  ? scrubPoint.speedDelta2vs1
                  : showLap3
                    ? scrubPoint.speedDelta3vs1
                    : null;

                const deltaTimeCls =
                  cmpDeltaSec === null || Math.abs(cmpDeltaSec) < 0.01
                    ? 'text-[var(--ps-muted)]'
                    : cmpDeltaSec < 0
                      ? 'text-[var(--ps-emerald)]'
                      : 'text-[#FF2A2A]';
                const deltaSpdCls =
                  cmpDeltaKmh === null || cmpDeltaKmh === 0
                    ? 'text-[var(--ps-muted)]'
                    : cmpDeltaKmh > 0
                      ? 'text-[var(--ps-emerald)]'
                      : 'text-[#FF2A2A]';

                return (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5 font-mono tabular-nums space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <span className="font-black tracking-wider text-[var(--ps-muted)] uppercase">
                        Placar no Cursor ·{' '}
                        <strong className="text-[var(--ps-amber)]">
                          {scrubPoint.distKmStr} km ({scrubPoint.distM}m)
                        </strong>
                      </span>
                      {replayElapsedMs !== null && (
                        <span className="font-black text-[var(--ps-emerald)]">
                          REPLAY {replaySpeed}x · {(replayElapsedMs / 1000).toFixed(2)}s
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-500/45 bg-emerald-500/12 px-2 py-2.5 text-center">
                        <span className="text-[10px] font-black tracking-wide text-[var(--ps-emerald)] uppercase">
                          V1 #{lap1?.runNumber ?? 1}
                        </span>
                        <span className="mt-0.5 text-2xl font-black leading-none text-[var(--ps-emerald)] sm:text-4xl">
                          {scrubPoint.speed1 !== null ? scrubPoint.speed1 : '--'}
                        </span>
                        <span className="mt-0.5 text-[10px] font-bold text-[var(--ps-muted)]">
                          km/h
                        </span>
                      </div>

                      <div
                        className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center ${
                          cmpActive && cmpSpeed !== null
                            ? showLap2
                              ? 'border-red-500/45 bg-red-500/12'
                              : 'border-sky-500/45 bg-sky-500/12'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)]/50'
                        }`}
                      >
                        <span
                          className={`text-[10px] font-black tracking-wide uppercase ${
                            cmpActive
                              ? showLap2
                                ? 'text-[#FF2A2A]'
                                : 'text-[#38BDF8]'
                              : 'text-[var(--ps-muted)]'
                          }`}
                        >
                          {cmpLabel}
                        </span>
                        <span
                          className={`mt-0.5 text-2xl font-black leading-none sm:text-4xl ${
                            cmpActive && cmpSpeed !== null
                              ? showLap2
                                ? 'text-[#FF2A2A]'
                                : 'text-[#38BDF8]'
                              : 'text-[var(--ps-muted)]/60'
                          }`}
                        >
                          {cmpSpeed !== null ? cmpSpeed : '--'}
                        </span>
                        <span className="mt-0.5 text-[10px] font-bold text-[var(--ps-muted)]">
                          km/h
                        </span>
                      </div>

                      <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2 py-2.5 text-center">
                        <span className="text-[10px] font-black tracking-wide text-[var(--ps-muted)] uppercase">
                          Delta Cursor
                        </span>
                        <span className={`mt-0.5 text-xl font-black leading-none sm:text-3xl ${deltaTimeCls}`}>
                          {cmpActive && cmpDeltaSec !== null ? formatSignedSec(cmpDeltaSec) : '--'}
                        </span>
                        <span className={`mt-1 text-xs font-extrabold leading-none sm:text-sm ${deltaSpdCls}`}>
                          {cmpActive && cmpDeltaKmh !== null
                            ? `${formatSignedKmh(cmpDeltaKmh)} km/h`
                            : '-- km/h'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TOP 3 OPORTUNIDADES (LOOP AUTOMÁTICO 0.5x NA CURVA AO TOCAR) */}
          {renderTop3OpportunitiesCard()}

          {/* DNA DE PILOTAGEM & SETORES */}
          {lap1Samples.length > 1 && renderSectorComparisonCards(false)}
        </div>
      ) : (
        <div className="space-y-3">
          {/* ABA GRÁFICOS & CURVAS: 4 PAINÉIS DE TELEMETRIA + LISTA COMPLETA DE TODAS AS CURVAS */}
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-[var(--ps-text)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-['Barlow_Condensed'] text-base font-bold tracking-wide uppercase sm:text-lg">
                  Gráficos de Telemetria ({sessionGpsHz}Hz)
                </h3>
                <p className="font-mono text-[10px] text-[var(--ps-muted)]">
                  {hasAdvancedGpsMetrics
                    ? 'Velocidade, Time Slip, Pedal Virtual, Lat G e Curvas completos'
                    : 'GPS <= 2Hz detectado: Lat G, TB% e Frenagem em m ocultos para evitar ruído'}
                </p>
              </div>
              {lap1Samples.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setReplayAutoFollow(true);
                    setProFullscreen(true);
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 font-mono text-[10px] font-extrabold text-[var(--ps-text)] hover:border-[#EF233C]"
                >
                  <span>Tela Cheia Pro</span>
                </button>
              )}
            </div>

            {lap1Samples.length > 1 && renderReplayControlBar(false)}
            {renderSectorZoomButtons()}

        {/* PAINÉIS SINCRONIZADOS (1: Velocidade, 2: Time Slip, 3: Pedal Virtual, 4: Força Lateral) */}
        {lap1Samples.length > 1 ? (
          <div className="touch-pan-y space-y-2">
            {/* PAINEL 1 — VELOCIDADE (km/h) + ZONAS ACEL/FREIO + TOP/MIN */}
            <div className="touch-pan-y rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1.5">
              <div className="mb-0.5 flex flex-wrap items-center justify-between gap-1 px-1 font-mono text-[9px] text-[var(--ps-muted)]">
                <span className="font-bold uppercase">
                  Painel 1 · Velocidade (km/h) &amp; Zonas Acel/Frenagem
                </span>
                <span>TOP = Máxima · MIN = Ápice da Curva</span>
              </div>
              <svg
                ref={panel1Ref}
                viewBox={`0 0 ${chartW} ${p1H}`}
                className="h-44 w-full touch-pan-y select-none cursor-crosshair sm:h-48"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse') {
                    isDraggingRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                  updateScrubFromSvg(panel1Ref.current, e.clientX);
                }}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse' && (isDraggingRef.current || e.buttons === 1)) {
                    updateScrubFromSvg(panel1Ref.current, e.clientX);
                  }
                }}
                onPointerUp={(e) => {
                  isDraggingRef.current = false;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  isDraggingRef.current = false;
                }}
              >
                {yTicksKmh.map((val) => {
                  const y = yAtKmh(val);
                  return (
                    <g key={`p1_y_${val}`}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke="var(--ps-border-strong)"
                        strokeOpacity="0.65"
                        strokeDasharray={val === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padL - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill="var(--ps-muted)"
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}

                {visibleSectorDividers.map((sec, idx) => (
                  <line
                    key={`p1_sec_${idx}`}
                    x1={xAtM(sec.toM)}
                    y1={p1Top}
                    x2={xAtM(sec.toM)}
                    y2={p1Bottom}
                    stroke="var(--ps-muted)"
                    strokeOpacity="0.45"
                    strokeWidth="1"
                    strokeDasharray="4 4"
                  />
                ))}

                {/* Zonas de Aceleração / Frenagem na pista (faixa inferior) */}
                <rect
                  x={padL}
                  y={zoneStripY}
                  width={plotW}
                  height={zoneStripH}
                  rx="2"
                  fill="var(--ps-surface)"
                />
                {v1ZoneSegments.map((seg, idx) => (
                  <rect
                    key={`zone_${idx}`}
                    x={seg.x1}
                    y={zoneStripY}
                    width={Math.max(1.5, seg.x2 - seg.x1)}
                    height={zoneStripH}
                    fill={seg.kind === 'accel' ? '#10B981' : '#FF2A2A'}
                    fillOpacity="0.82"
                  />
                ))}

                {/* V1 (Ref): Área translúcida verde esmeralda + linha sólida 2.5px */}
                {speedArea1 && (
                  <polygon fill="rgba(16, 185, 129, 0.14)" points={speedArea1} />
                )}
                {speedLine1 && (
                  <polyline
                    fill="none"
                    stroke="#10B981"
                    strokeWidth="2.5"
                    points={speedLine1}
                  />
                )}

                {/* V2 (Comp.A): Linha sólida nítida vermelha 2px sem preenchimento */}
                {showLap2 && speedLine2 && (
                  <polyline
                    fill="none"
                    stroke="#FF2A2A"
                    strokeWidth="2"
                    points={speedLine2}
                  />
                )}

                {/* V3 (Opcional): Linha tracejada ciano 1.8px */}
                {showLap3 && speedLine3 && (
                  <polyline
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="1.8"
                    strokeDasharray="5 3"
                    points={speedLine3}
                  />
                )}

                {/* Marcadores TOP e MIN sobre a curva */}
                {criticalMarkers.map((pt, idx) => {
                  const cx = xAtM(pt.distM);
                  const cy = yAtKmh(pt.speedKmh);
                  const isMin = pt.badge === 'MIN';
                  const badgeW = 26;
                  const badgeH = 12;
                  const bx = Math.max(padL + 2, Math.min(chartW - padR - badgeW - 2, cx - badgeW / 2));
                  const by = Math.max(
                    p1Top + 1,
                    Math.min(p1Bottom - badgeH - 1, isMin ? cy + 7 : cy - badgeH - 7)
                  );
                  const bg = isMin ? '#10B981' : '#F59E0B';
                  const fg = isMin ? '#FFFFFF' : '#050608';
                  return (
                    <g key={`p1_crit_${pt.badge}_${pt.distM}_${idx}`} className="pointer-events-none">
                      <line
                        x1={cx}
                        y1={cy}
                        x2={cx}
                        y2={isMin ? by : by + badgeH}
                        stroke={bg}
                        strokeWidth="1"
                      />
                      <circle cx={cx} cy={cy} r="2.8" fill={bg} stroke="#FFFFFF" strokeWidth="0.9" />
                      <rect x={bx} y={by} width={badgeW} height={badgeH} rx="3" fill={bg} />
                      <text
                        x={bx + badgeW / 2}
                        y={by + 8.8}
                        textAnchor="middle"
                        fill={fg}
                        fontSize="7.5"
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        {pt.badge}
                      </text>
                    </g>
                  );
                })}

                {xTicksM.map((mVal, i) => (
                  <text
                    key={`p1_x_${mVal}_${i}`}
                    x={xAtM(mVal)}
                    y={p1H - 4}
                    textAnchor={
                      i === 0 ? 'start' : i === xTicksM.length - 1 ? 'end' : 'middle'
                    }
                    fill="var(--ps-muted)"
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {mVal >= 1000 ? `${(mVal / 1000).toFixed(2)}km` : `${mVal}m`}
                  </text>
                ))}

                {/* Crosshair sincronizado vermelho */}
                <line
                  x1={scrubX}
                  y1={p1Top}
                  x2={scrubX}
                  y2={p1Bottom}
                  stroke="#FF2A2A"
                  strokeWidth="1.8"
                />
                {scrubPoint.speed1 !== null && (
                  <circle
                    cx={scrubX}
                    cy={yAtKmh(scrubPoint.speed1)}
                    r="4"
                    fill="#10B981"
                    stroke="#FFFFFF"
                    strokeWidth="1.4"
                  />
                )}
                {showLap2 && scrubPoint.speed2 !== null && (
                  <circle
                    cx={scrubX}
                    cy={yAtKmh(scrubPoint.speed2)}
                    r="3.5"
                    fill="#FF2A2A"
                    stroke="#FFFFFF"
                    strokeWidth="1.2"
                  />
                )}
                {showLap3 && scrubPoint.speed3 !== null && (
                  <circle
                    cx={scrubX}
                    cy={yAtKmh(scrubPoint.speed3)}
                    r="3.5"
                    fill="#38BDF8"
                    stroke="#FFFFFF"
                    strokeWidth="1.2"
                  />
                )}
              </svg>
            </div>

            {/* PAINEL 2 — TIME SLIP / DELTA DE TEMPO CONTÍNUO (ΔT vs REF) */}
            <div className="touch-pan-y rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1.5">
              <div className="mb-0.5 flex flex-wrap items-center justify-between gap-1 px-1 font-mono text-[9px] text-[var(--ps-muted)]">
                <span className="font-bold uppercase">
                  Painel 2 · Time Slip / Delta de Tempo Contínuo (ΔT vs VOLTA 1)
                </span>
                <span>
                  <strong className="text-[var(--ps-emerald)]">Verde (-s) = Mais Rápido</strong> ·{' '}
                  <strong className="text-[#FF2A2A]">Vermelho (+s) = Mais Lento</strong>
                  {showLap2 && showLap3 ? ' · Tracejado Ciano = VOLTA 3' : ''}
                </span>
              </div>
              {showLap2 || showLap3 ? (
                <svg
                  ref={panelTimeSlipRef}
                  viewBox={`0 0 ${chartW} ${pTsH}`}
                  className="h-28 w-full touch-pan-y select-none cursor-crosshair sm:h-32"
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse') {
                      isDraggingRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }
                    updateScrubFromSvg(panelTimeSlipRef.current, e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (e.pointerType === 'mouse' && (isDraggingRef.current || e.buttons === 1)) {
                      updateScrubFromSvg(panelTimeSlipRef.current, e.clientX);
                    }
                  }}
                  onPointerUp={(e) => {
                    isDraggingRef.current = false;
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  }}
                  onPointerCancel={() => {
                    isDraggingRef.current = false;
                  }}
                >
                  <defs>
                    <clipPath id="ts-clip-gain">
                      <rect x={padL} y={pTsTop - 4} width={plotW} height={pTsMidY - pTsTop + 4} />
                    </clipPath>
                    <clipPath id="ts-clip-loss">
                      <rect x={padL} y={pTsMidY} width={plotW} height={pTsBottom - pTsMidY + 4} />
                    </clipPath>
                  </defs>

                  {[-maxTimeSlipScaleSec, 0, maxTimeSlipScaleSec].map((dTick) => {
                    const y = yAtTimeSlip(dTick);
                    return (
                      <g key={`ts_y_${dTick}`}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke={dTick === 0 ? 'var(--ps-muted)' : 'var(--ps-border)'}
                          strokeOpacity={dTick === 0 ? '0.65' : '0.8'}
                          strokeDasharray={dTick === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={padL - 5}
                          y={y + 3}
                          textAnchor="end"
                          fill={
                            dTick < 0 ? '#10B981' : dTick > 0 ? '#FF2A2A' : 'var(--ps-text)'
                          }
                          fontSize="8.5"
                          fontFamily="monospace"
                        >
                          {dTick === 0
                            ? '0.0s'
                            : `${dTick > 0 ? '+' : ''}${dTick.toFixed(1)}s`}
                        </text>
                      </g>
                    );
                  })}

                  {visibleSectorDividers.map((sec, idx) => (
                    <line
                      key={`ts_sec_${idx}`}
                      x1={xAtM(sec.toM)}
                      y1={pTsTop}
                      x2={xAtM(sec.toM)}
                      y2={pTsBottom}
                      stroke="var(--ps-muted)"
                      strokeOpacity="0.45"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                  ))}

                  {primaryTimeSlipPolys.posPoly && (
                    <polygon fill="#10B981" fillOpacity="0.28" points={primaryTimeSlipPolys.posPoly} />
                  )}
                  {primaryTimeSlipPolys.negPoly && (
                    <polygon fill="#FF2A2A" fillOpacity="0.28" points={primaryTimeSlipPolys.negPoly} />
                  )}
                  {primaryTimeSlipPolys.linePts && (
                    <>
                      <polyline
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="2.2"
                        clipPath="url(#ts-clip-gain)"
                        points={primaryTimeSlipPolys.linePts}
                      />
                      <polyline
                        fill="none"
                        stroke="#FF2A2A"
                        strokeWidth="2.2"
                        clipPath="url(#ts-clip-loss)"
                        points={primaryTimeSlipPolys.linePts}
                      />
                    </>
                  )}

                  {showLap2 && timeSlipLine3 && (
                    <polyline
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                      points={timeSlipLine3}
                    />
                  )}

                  <line
                    x1={scrubX}
                    y1={pTsTop}
                    x2={scrubX}
                    y2={pTsBottom}
                    stroke="#FF2A2A"
                    strokeWidth="1.6"
                  />
                  {(showLap2 ? scrubPoint.timeDelta2vs1Sec : scrubPoint.timeDelta3vs1Sec) !==
                    null && (() => {
                    const activeDelta = showLap2
                      ? scrubPoint.timeDelta2vs1Sec!
                      : scrubPoint.timeDelta3vs1Sec!;
                    return (
                      <circle
                        cx={scrubX}
                        cy={yAtTimeSlip(activeDelta)}
                        r="3.8"
                        fill={activeDelta <= 0 ? '#10B981' : '#FF2A2A'}
                        stroke="#FFFFFF"
                        strokeWidth="1.3"
                      />
                    );
                  })()}
                  {showLap2 && showLap3 && scrubPoint.timeDelta3vs1Sec !== null && (
                    <circle
                      cx={scrubX}
                      cy={yAtTimeSlip(scrubPoint.timeDelta3vs1Sec)}
                      r="3"
                      fill="#38BDF8"
                      stroke="#FFFFFF"
                      strokeWidth="1"
                    />
                  )}
                </svg>
              ) : (
                <p className="py-5 text-center font-mono text-[10px] text-[var(--ps-muted)]">
                  Selecione <strong className="text-[#FF2A2A]">Volta 2</strong> ou{' '}
                  <strong className="text-[#38BDF8]">Volta 3</strong> acima para visualizar o Delta
                  de Tempo contínuo (ΔT).
                </p>
              )}
            </div>

            {/* PAINEL 3 — PEDAL VIRTUAL (+G ACELERAÇÃO vs. -G FRENAGEM) */}
            <div className="touch-pan-y rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1.5">
              <div className="mb-0.5 flex flex-wrap items-center justify-between gap-1 px-1 font-mono text-[9px] text-[var(--ps-muted)]">
                <span className="font-bold uppercase">
                  Painel 3 · Pedal Virtual (Aceleração +G vs. Frenagem -G)
                </span>
                <span>
                  <strong className="text-[var(--ps-emerald)]">Verde = Acel</strong> ·{' '}
                  <strong className="text-[#FF2A2A]">Vermelho = Freio</strong>
                  {showLap2 ? ' · Linha Âmbar = VOLTA 2' : ''}
                </span>
              </div>
              <svg
                ref={panel2Ref}
                viewBox={`0 0 ${chartW} ${p2H}`}
                className="h-32 w-full touch-pan-y select-none cursor-crosshair sm:h-36"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse') {
                    isDraggingRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                  updateScrubFromSvg(panel2Ref.current, e.clientX);
                }}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse' && (isDraggingRef.current || e.buttons === 1)) {
                    updateScrubFromSvg(panel2Ref.current, e.clientX);
                  }
                }}
                onPointerUp={(e) => {
                  isDraggingRef.current = false;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  isDraggingRef.current = false;
                }}
              >
                {[maxLongGScale, 0, -maxLongGScale].map((gTick) => {
                  const y = yAtLongG(gTick);
                  return (
                    <g key={`p2_y_${gTick}`}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke={gTick === 0 ? 'var(--ps-muted)' : 'var(--ps-border)'}
                        strokeOpacity={gTick === 0 ? '0.6' : '0.8'}
                        strokeDasharray={gTick === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padL - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill={
                          gTick > 0 ? '#10B981' : gTick < 0 ? '#FF2A2A' : 'var(--ps-text)'
                        }
                        fontSize="8.5"
                        fontFamily="monospace"
                      >
                        {gTick > 0 ? `+${gTick.toFixed(1)}` : gTick.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {visibleSectorDividers.map((sec, idx) => (
                  <line
                    key={`p2_sec_${idx}`}
                    x1={xAtM(sec.toM)}
                    y1={p2Top}
                    x2={xAtM(sec.toM)}
                    y2={p2Bottom}
                    stroke="var(--ps-muted)"
                    strokeOpacity="0.45"
                    strokeWidth="1"
                    strokeDasharray="4 4"
                  />
                ))}

                {/* Área Bicolor V1 (+G Verde Aceleração / -G Vermelho Frenagem) */}
                {pedal1.posPoly && (
                  <polygon fill="#10B981" fillOpacity="0.34" points={pedal1.posPoly} />
                )}
                {pedal1.negPoly && (
                  <polygon fill="#FF2A2A" fillOpacity="0.38" points={pedal1.negPoly} />
                )}
                {pedal1.linePts && (
                  <polyline
                    fill="none"
                    stroke="var(--ps-text)"
                    strokeWidth="1.6"
                    strokeOpacity="0.82"
                    points={pedal1.linePts}
                  />
                )}

                {/* V2 sobreposto para comparar freada/retomada */}
                {showLap2 && pedalLine2 && (
                  <polyline
                    fill="none"
                    stroke="#FBBF24"
                    strokeWidth="2"
                    points={pedalLine2}
                  />
                )}

                {/* V3 tracejado */}
                {showLap3 && pedalLine3 && (
                  <polyline
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                    points={pedalLine3}
                  />
                )}

                <line
                  x1={scrubX}
                  y1={p2Top}
                  x2={scrubX}
                  y2={p2Bottom}
                  stroke="#FF2A2A"
                  strokeWidth="1.6"
                />
                <circle
                  cx={scrubX}
                  cy={yAtLongG(scrubPoint.longG1)}
                  r="3.5"
                  fill={scrubPoint.longG1 >= 0 ? '#10B981' : '#FF2A2A'}
                  stroke="#FFFFFF"
                  strokeWidth="1.2"
                />
                {showLap2 && (
                  <circle
                    cx={scrubX}
                    cy={yAtLongG(scrubPoint.longG2)}
                    r="3.2"
                    fill="#FBBF24"
                    stroke="#050608"
                    strokeWidth="1"
                  />
                )}
                {showLap3 && (
                  <circle
                    cx={scrubX}
                    cy={yAtLongG(scrubPoint.longG3)}
                    r="3"
                    fill="#38BDF8"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                  />
                )}
              </svg>
            </div>

            {/* PAINEL 4 — FORÇA LATERAL EM CURVA (LAT G) */}
            <div className="touch-pan-y rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1.5">
              <div className="mb-0.5 flex flex-wrap items-center justify-between gap-1 px-1 font-mono text-[9px] text-[var(--ps-muted)]">
                <span className="font-bold uppercase">
                  Painel 4 · Força Lateral em Curva (Lat G)
                </span>
                <span>Aderência lateral (+Esq / -Dir)</span>
              </div>
              <svg
                ref={panel3Ref}
                viewBox={`0 0 ${chartW} ${p3H}`}
                className="h-32 w-full touch-pan-y select-none cursor-crosshair sm:h-36"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse') {
                    isDraggingRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                  updateScrubFromSvg(panel3Ref.current, e.clientX);
                }}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse' && (isDraggingRef.current || e.buttons === 1)) {
                    updateScrubFromSvg(panel3Ref.current, e.clientX);
                  }
                }}
                onPointerUp={(e) => {
                  isDraggingRef.current = false;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  isDraggingRef.current = false;
                }}
              >
                {[maxLatGScale, 0, -maxLatGScale].map((gTick) => {
                  const y = yAtLatG(gTick);
                  return (
                    <g key={`p3_y_${gTick}`}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke={gTick === 0 ? 'var(--ps-muted)' : 'var(--ps-border)'}
                        strokeOpacity={gTick === 0 ? '0.6' : '0.8'}
                        strokeDasharray={gTick === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padL - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill="var(--ps-muted)"
                        fontSize="8.5"
                        fontFamily="monospace"
                      >
                        {gTick > 0 ? `+${gTick.toFixed(1)}` : gTick.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {visibleSectorDividers.map((sec, idx) => (
                  <line
                    key={`p3_sec_${idx}`}
                    x1={xAtM(sec.toM)}
                    y1={p3Top}
                    x2={xAtM(sec.toM)}
                    y2={p3Bottom}
                    stroke="var(--ps-muted)"
                    strokeOpacity="0.45"
                    strokeWidth="1"
                    strokeDasharray="4 4"
                  />
                ))}

                {latArea1 && <polygon fill="rgba(16, 185, 129, 0.14)" points={latArea1} />}
                {latLine1 && (
                  <polyline fill="none" stroke="#10B981" strokeWidth="2.2" points={latLine1} />
                )}
                {showLap2 && latLine2 && (
                  <polyline fill="none" stroke="#FF2A2A" strokeWidth="1.9" points={latLine2} />
                )}
                {showLap3 && latLine3 && (
                  <polyline
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="1.7"
                    strokeDasharray="5 3"
                    points={latLine3}
                  />
                )}

                {xTicksM.map((mVal, i) => (
                  <text
                    key={`p3_x_${mVal}_${i}`}
                    x={xAtM(mVal)}
                    y={p3H - 4}
                    textAnchor={
                      i === 0 ? 'start' : i === xTicksM.length - 1 ? 'end' : 'middle'
                    }
                    fill="var(--ps-muted)"
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {mVal >= 1000 ? `${(mVal / 1000).toFixed(2)}km` : `${mVal}m`}
                  </text>
                ))}

                <line
                  x1={scrubX}
                  y1={p3Top}
                  x2={scrubX}
                  y2={p3Bottom}
                  stroke="#FF2A2A"
                  strokeWidth="1.6"
                />
                <circle
                  cx={scrubX}
                  cy={yAtLatG(scrubPoint.latG1)}
                  r="3.5"
                  fill="#10B981"
                  stroke="#FFFFFF"
                  strokeWidth="1.2"
                />
                {showLap2 && (
                  <circle
                    cx={scrubX}
                    cy={yAtLatG(scrubPoint.latG2)}
                    r="3.2"
                    fill="#FF2A2A"
                    stroke="#FFFFFF"
                    strokeWidth="1.1"
                  />
                )}
                {showLap3 && (
                  <circle
                    cx={scrubX}
                    cy={yAtLatG(scrubPoint.latG3)}
                    r="3"
                    fill="#38BDF8"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                  />
                )}
              </svg>
            </div>
          </div>
        ) : (
          <p className="py-12 text-center font-mono text-xs text-[var(--ps-muted)]">
            Dados insuficientes para gerar as curvas de telemetria.
          </p>
        )}
          </div>

          {/* LISTA COMPLETA DE TODAS AS CURVAS (3 COLUNAS ENTRADA / ÁPICE / SAÍDA) */}
          {lap1Samples.length > 1 && (
            <div className="space-y-2">
              {renderImprovementDiagnosticCard(false)}
              {renderCriticalCornersComparison(false)}
            </div>
          )}
        </div>
      )}

      {/* MODO ANÁLISE PRO EM TELA CHEIA (Portal direto no document.body) */}
      {proFullscreen && lap1Samples.length > 1 && typeof document !== 'undefined' && (() => {
        return createPortal(
          <div
            className="fixed inset-0 z-[9999] flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#090A0D] text-[var(--ps-text)]"
            role="dialog"
            aria-modal="true"
            aria-label="Análise Pro em Tela Cheia"
          >
            {/* Barra Única Superior (Esquerda: Voltas/Vel/Freio/Delta/Picos/Parciais/Satélite | Direita: Sair Tela Cheia) */}
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#11141B] px-2.5 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap font-mono text-[10px] font-bold [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {(
                  [
                    { id: 'laps', label: 'Voltas' },
                    { id: 'speed', label: 'Vel.' },
                    { id: 'accel', label: 'Freio/Acel' },
                    { id: 'delta', label: 'Delta' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={`fs_layer_${opt.id}`}
                    type="button"
                    onClick={() => setMapLayerMode(opt.id)}
                    className={`shrink-0 rounded-md px-2 py-1.5 font-extrabold transition-colors ${
                      mapLayerMode === opt.id
                        ? 'pitstop-btn-red'
                        : 'bg-white/5 text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <span className="mx-0.5 h-3.5 w-px shrink-0 bg-white/15" />
                <button
                  type="button"
                  aria-pressed={showMapSplits}
                  onClick={() => setShowMapSplits((v) => !v)}
                  className={`shrink-0 rounded-md px-2 py-1.5 font-extrabold transition-colors ${
                    showMapSplits
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-white/5 text-slate-300 hover:text-white'
                  }`}
                >
                  Parciais
                </button>
                <span className="mx-0.5 h-3.5 w-px shrink-0 bg-white/15" />
                <button
                  type="button"
                  aria-pressed={analysisMapSatellite}
                  onClick={() => setAnalysisMapSatellite((v) => !v)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 font-extrabold transition-colors ${
                    analysisMapSatellite
                      ? 'border border-amber-400/40 bg-amber-500/15 text-amber-300'
                      : 'bg-white/5 text-white hover:bg-white/10'
                  }`}
                  aria-label="Alternar entre Mapa Claro e Satélite"
                >
                  {analysisMapSatellite ? (
                    <>
                      <Layers className="h-3 w-3 text-amber-300" />
                      <span>Mapa</span>
                    </>
                  ) : (
                    <>
                      <Globe className="h-3 w-3 text-sky-400" />
                      <span>Satélite</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={replayAutoFollow}
                  onClick={() => setReplayAutoFollow((v) => !v)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 font-extrabold transition-colors ${
                    replayAutoFollow
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                      : 'bg-white/5 text-slate-300 hover:text-white'
                  }`}
                  aria-label="Alternar seguir carro ou ver pista inteira"
                >
                  <span>{replayAutoFollow ? 'Seguir Carro' : 'Pista Inteira'}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setProFullscreen(false);
                  setProReplayPlaying(false);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-[#1B1F2A] px-2.5 text-[11px] font-extrabold text-white hover:border-[#E10600]"
                aria-label="Sair da tela cheia"
              >
                <Minimize2 className="h-3.5 w-3.5 text-[#E10600]" />
                <span>Sair Tela Cheia</span>
              </button>
            </header>

            {/* Mapa Interativo em Destaque (68vh) */}
            <div className="relative h-[68vh] supports-[height:68dvh]:h-[68dvh] w-full shrink-0 overflow-hidden border-b border-white/10 bg-[#000000]">
              <VelocityMapboxView
                trackId={`${sessionTrack?.id || 'session'}_pro_fs`}
                editableTrace={lap1Samples}
                ghostTrace={showLap2 ? lap2Samples : undefined}
                thirdTrace={showLap3 ? lap3Samples : undefined}
                offsetGhostTrace={showLap2 || showLap3}
                orderedTraps={showMapSplits && sessionTrack ? getOrderedTrackTraps(sessionTrack) : []}
                postEditIdx={0}
                vehicleStyle="lap1"
                currentPos={
                  scrubPoint.s1
                    ? { lat: scrubPoint.s1.lat, lon: scrubPoint.s1.lon }
                    : null
                }
                currentSpeedKmh={scrubPoint.speed1}
                navHeadingDeg={scrubPoint.s1?.headingDeg ?? null}
                ghostCar={
                  showLap2 && scrubPoint.s2
                    ? {
                        lat: scrubPoint.s2.lat,
                        lon: scrubPoint.s2.lon,
                        headingDeg: scrubPoint.s2.headingDeg,
                        speedKmh: scrubPoint.speed2,
                      }
                    : null
                }
                thirdCar={
                  showLap3 && scrubPoint.s3
                    ? {
                        lat: scrubPoint.s3.lat,
                        lon: scrubPoint.s3.lon,
                        headingDeg: scrubPoint.s3.headingDeg,
                        speedKmh: scrubPoint.speed3,
                      }
                    : null
                }
                heatmapMode={mapLayerMode}
                showSpeedBadges={false}
                compactCarMarkers={true}
                focusBoundsRequest={focusBoundsReq}
                routeNotes={routeNotes}
                onMapRouteContextMenu={onAddRouteNote ? handleMapRouteContextMenu : undefined}
                onSelectRouteNote={handleSelectRouteNotePin}
                mapFloatingOverlay={renderMapFloatingOverlay()}
                autoFollowCar={replayAutoFollow}
                onToggleAutoFollow={() => setReplayAutoFollow((v) => !v)}
                onAutoFollowPausedByUser={() => setReplayAutoFollow(false)}
                isExternalFullscreen={true}
                mapStyleIndex={analysisMapSatellite ? 2 : 0}
                showQuickSatelliteToggle={true}
                onToggleSatellite={() => setAnalysisMapSatellite((v) => !v)}
                onCycleMapStyle={() => setAnalysisMapSatellite((v) => !v)}
                containerClassName="relative h-full w-full overflow-hidden bg-[#000000]"
              />
            </div>

            {/* Metade Inferior Compacta: Barra de Replay + Zoom por Setor + 3 Cards V1/V2/V3 + Gráficos */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090A0D]">
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden p-2 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
                {/* Barra de Controle de Replay Compacta */}
                {renderReplayControlBar(true)}

                {/* Botões Rápidos de Zoom por Setor em Tela Cheia */}
                {renderSectorZoomButtons()}

                {/* Distância Atual em Destaque + Elevação + Velocidades V1/V2/V3 em linha única */}
                <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 font-mono text-xs tabular-nums">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                        Distância:
                      </span>
                      <span className="text-sm font-black text-[var(--ps-amber)]">
                        {scrubPoint.distKmStr} km
                      </span>
                      <span className="text-[11px] font-bold text-[var(--ps-muted)]">
                        ({scrubPoint.distM}m)
                      </span>
                      {hasValidSessionAltitude && scrubPoint.altitudeM !== null && (
                        <span className="inline-flex items-center gap-1 rounded border border-white/15 bg-[var(--ps-card-deep)] px-1.5 py-0.5 text-[10px] font-extrabold text-slate-200">
                          <Mountain className="h-3 w-3 text-slate-300" />
                          <span>{scrubPoint.altitudeM}m</span>
                        </span>
                      )}
                      {hasValidSessionAltitude && scrubPoint.slopePct !== null && (
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-black ${
                            scrubPoint.slopePct >= 1
                              ? scrubPoint.slopePct >= 8
                                ? 'border-[#EF233C]/55 bg-[#EF233C]/20 text-[#FF6B6B]'
                                : 'border-amber-500/50 bg-amber-500/18 text-amber-300'
                              : scrubPoint.slopePct <= -1
                                ? 'border-sky-500/50 bg-sky-500/18 text-sky-300'
                                : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                          }`}
                        >
                          {scrubPoint.slopePct >= 1
                            ? `↗ +${scrubPoint.slopePct}%`
                            : scrubPoint.slopePct <= -1
                              ? `↘ ${scrubPoint.slopePct}%`
                              : '→ 0%'}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => scrubByManualDist(viewStartM)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-card)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Início</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="flex items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-1 text-[11px] font-black text-[var(--ps-emerald)] whitespace-nowrap sm:text-xs">
                      {scrubPoint.speed1 !== null ? `V1 ${scrubPoint.speed1} km/h` : 'V1 --'}
                    </div>
                    {showLap2 && scrubPoint.speed2 !== null ? (
                      <div className="flex items-center justify-center rounded-md border border-red-500/40 bg-red-500/15 px-1.5 py-1 text-[11px] font-black text-[#FF2A2A] whitespace-nowrap sm:text-xs">
                        {`V2 ${scrubPoint.speed2} km/h`}
                      </div>
                    ) : (
                      <div className="flex items-center justify-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-card-deep)]/60 px-1.5 py-1 text-[11px] font-bold text-[var(--ps-muted)]/60 whitespace-nowrap sm:text-xs">
                        V2 --
                      </div>
                    )}
                    {showLap3 && scrubPoint.speed3 !== null ? (
                      <div className="flex items-center justify-center rounded-md border border-sky-500/40 bg-sky-500/15 px-1.5 py-1 text-[11px] font-black text-[#38BDF8] whitespace-nowrap sm:text-xs">
                        {`V3 ${scrubPoint.speed3} km/h`}
                      </div>
                    ) : (
                      <div className="flex items-center justify-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-card-deep)]/60 px-1.5 py-1 text-[11px] font-bold text-[var(--ps-muted)]/60 whitespace-nowrap sm:text-xs">
                        V3 --
                      </div>
                    )}
                  </div>
                </div>

                {/* Diagnóstico de Impacto + DNA/Setores + Curvas & Frenagem */}
                {renderImprovementDiagnosticCard(true)}
                {renderSectorComparisonCards(true)}
                {renderCriticalCornersComparison(true)}

                {/* Gráfico de Velocidade & Zonas Acel/Frenagem sincronizado */}
                <div className="touch-pan-y rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1 px-1 font-mono text-[9px] text-[var(--ps-muted)]">
                    <span className="font-bold uppercase">
                      Velocidade (km/h) &amp; Zonas Acel/Frenagem (Toque)
                    </span>
                    <span className="flex items-center gap-2 font-bold">
                      <span className="text-[var(--ps-emerald)]">VOLTA 1</span>
                      {showLap2 && <span className="text-[#FF2A2A]">VOLTA 2</span>}
                      {showLap3 && <span className="text-[#38BDF8]">VOLTA 3</span>}
                    </span>
                  </div>
                  <svg
                    ref={fsPanelRef}
                    viewBox={`0 0 ${chartW} ${p1H}`}
                    className="h-[148px] min-h-[140px] w-full touch-pan-y select-none cursor-crosshair sm:h-52"
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse') {
                        isDraggingRef.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }
                      updateScrubFromSvg(fsPanelRef.current, e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (e.pointerType === 'mouse' && (isDraggingRef.current || e.buttons === 1)) {
                        updateScrubFromSvg(fsPanelRef.current, e.clientX);
                      }
                    }}
                    onPointerUp={(e) => {
                      isDraggingRef.current = false;
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    onPointerCancel={() => {
                      isDraggingRef.current = false;
                    }}
                  >
                  {yTicksKmh.map((val) => {
                    const y = yAtKmh(val);
                    return (
                      <g key={`fs_p1_y_${val}`}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke="var(--ps-border-strong)"
                          strokeOpacity="0.65"
                          strokeDasharray={val === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={padL - 5}
                          y={y + 3}
                          textAnchor="end"
                          fill="var(--ps-muted)"
                          fontSize="9"
                          fontFamily="monospace"
                        >
                          {val}
                        </text>
                      </g>
                    );
                  })}

                  <rect
                    x={padL}
                    y={zoneStripY}
                    width={plotW}
                    height={zoneStripH}
                    rx="2"
                    fill="var(--ps-card-deep)"
                  />
                  {v1ZoneSegments.map((seg, idx) => (
                    <rect
                      key={`fs_zone_${idx}`}
                      x={seg.x1}
                      y={zoneStripY}
                      width={Math.max(1.5, seg.x2 - seg.x1)}
                      height={zoneStripH}
                      fill={seg.kind === 'accel' ? '#10B981' : '#FF2A2A'}
                      fillOpacity="0.82"
                    />
                  ))}

                  {speedArea1 && (
                    <polygon fill="rgba(16, 185, 129, 0.14)" points={speedArea1} />
                  )}
                  {speedLine1 && (
                    <polyline
                      fill="none"
                      stroke="#10B981"
                      strokeWidth="2.5"
                      points={speedLine1}
                    />
                  )}
                  {showLap2 && speedLine2 && (
                    <polyline
                      fill="none"
                      stroke="#FF2A2A"
                      strokeWidth="2"
                      points={speedLine2}
                    />
                  )}
                  {showLap3 && speedLine3 && (
                    <polyline
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth="1.8"
                      strokeDasharray="5 3"
                      points={speedLine3}
                    />
                  )}

                  {criticalMarkers.map((pt, idx) => {
                    const cx = xAtM(pt.distM);
                    const cy = yAtKmh(pt.speedKmh);
                    const isMin = pt.badge === 'MIN';
                    const badgeW = 26;
                    const badgeH = 12;
                    const bx = Math.max(
                      padL + 2,
                      Math.min(chartW - padR - badgeW - 2, cx - badgeW / 2)
                    );
                    const by = Math.max(
                      p1Top + 1,
                      Math.min(p1Bottom - badgeH - 1, isMin ? cy + 7 : cy - badgeH - 7)
                    );
                    const bg = isMin ? '#10B981' : '#F59E0B';
                    const fg = isMin ? '#FFFFFF' : '#050608';
                    return (
                      <g
                        key={`fs_crit_${pt.badge}_${pt.distM}_${idx}`}
                        className="pointer-events-none"
                      >
                        <line
                          x1={cx}
                          y1={cy}
                          x2={cx}
                          y2={isMin ? by : by + badgeH}
                          stroke={bg}
                          strokeWidth="1"
                        />
                        <circle
                          cx={cx}
                          cy={cy}
                          r="2.8"
                          fill={bg}
                          stroke="#FFFFFF"
                          strokeWidth="0.9"
                        />
                        <rect x={bx} y={by} width={badgeW} height={badgeH} rx="3" fill={bg} />
                        <text
                          x={bx + badgeW / 2}
                          y={by + 8.8}
                          textAnchor="middle"
                          fill={fg}
                          fontSize="7.5"
                          fontWeight="bold"
                          fontFamily="monospace"
                        >
                          {pt.badge}
                        </text>
                      </g>
                    );
                  })}

                  {xTicksM.map((mVal, i) => (
                    <text
                      key={`fs_x_${mVal}_${i}`}
                      x={xAtM(mVal)}
                      y={p1H - 4}
                      textAnchor={
                        i === 0 ? 'start' : i === xTicksM.length - 1 ? 'end' : 'middle'
                      }
                      fill="var(--ps-muted)"
                      fontSize="8.5"
                      fontFamily="monospace"
                    >
                      {mVal >= 1000 ? `${(mVal / 1000).toFixed(2)}km` : `${mVal}m`}
                    </text>
                  ))}

                  <line
                    x1={scrubX}
                    y1={p1Top}
                    x2={scrubX}
                    y2={p1Bottom}
                    stroke="#FF2A2A"
                    strokeWidth="2"
                  />
                  {scrubPoint.speed1 !== null && (
                    <circle
                      cx={scrubX}
                      cy={yAtKmh(scrubPoint.speed1)}
                      r="4.2"
                      fill="#10B981"
                      stroke="#FFFFFF"
                      strokeWidth="1.4"
                    />
                  )}
                  {showLap2 && scrubPoint.speed2 !== null && (
                    <circle
                      cx={scrubX}
                      cy={yAtKmh(scrubPoint.speed2)}
                      r="3.8"
                      fill="#FF2A2A"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                    />
                  )}
                  {showLap3 && scrubPoint.speed3 !== null && (
                    <circle
                      cx={scrubX}
                      cy={yAtKmh(scrubPoint.speed3)}
                      r="3.8"
                      fill="#38BDF8"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                    />
                  )}
                </svg>
              </div>

              {(showLap2 || showLap3) && (
                <div className="touch-pan-y rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1 px-1 font-mono text-[9px] text-[var(--ps-muted)]">
                    <span className="font-bold uppercase">
                      Time Slip · Delta de Tempo (ΔT vs VOLTA 1)
                    </span>
                    <span>
                      <strong className="text-[var(--ps-emerald)]">Verde = Mais Rápido</strong> ·{' '}
                      <strong className="text-[#FF2A2A]">Vermelho = Mais Lento</strong>
                    </span>
                  </div>
                  <svg
                    ref={fsTimeSlipRef}
                    viewBox={`0 0 ${chartW} ${pTsH}`}
                    className="h-[140px] min-h-[140px] w-full touch-pan-y select-none cursor-crosshair sm:h-40"
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse') {
                        isDraggingRef.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }
                      updateScrubFromSvg(fsTimeSlipRef.current, e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (e.pointerType === 'mouse' && (isDraggingRef.current || e.buttons === 1)) {
                        updateScrubFromSvg(fsTimeSlipRef.current, e.clientX);
                      }
                    }}
                    onPointerUp={(e) => {
                      isDraggingRef.current = false;
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    onPointerCancel={() => {
                      isDraggingRef.current = false;
                    }}
                  >
                    <defs>
                      <clipPath id="fs-ts-clip-gain">
                        <rect x={padL} y={pTsTop - 4} width={plotW} height={pTsMidY - pTsTop + 4} />
                      </clipPath>
                      <clipPath id="fs-ts-clip-loss">
                        <rect x={padL} y={pTsMidY} width={plotW} height={pTsBottom - pTsMidY + 4} />
                      </clipPath>
                    </defs>

                    {[-maxTimeSlipScaleSec, 0, maxTimeSlipScaleSec].map((dTick) => {
                      const y = yAtTimeSlip(dTick);
                      return (
                        <g key={`fs_ts_y_${dTick}`}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={chartW - padR}
                            y2={y}
                            stroke={dTick === 0 ? 'var(--ps-muted)' : 'var(--ps-border)'}
                            strokeOpacity={dTick === 0 ? '0.65' : '0.8'}
                            strokeDasharray={dTick === 0 ? undefined : '3 3'}
                          />
                          <text
                            x={padL - 5}
                            y={y + 3}
                            textAnchor="end"
                            fill={
                              dTick < 0 ? '#10B981' : dTick > 0 ? '#FF2A2A' : 'var(--ps-text)'
                            }
                            fontSize="8.5"
                            fontFamily="monospace"
                          >
                            {dTick === 0
                              ? '0.0s'
                              : `${dTick > 0 ? '+' : ''}${dTick.toFixed(1)}s`}
                          </text>
                        </g>
                      );
                    })}

                    {primaryTimeSlipPolys.posPoly && (
                      <polygon fill="#10B981" fillOpacity="0.28" points={primaryTimeSlipPolys.posPoly} />
                    )}
                    {primaryTimeSlipPolys.negPoly && (
                      <polygon fill="#FF2A2A" fillOpacity="0.28" points={primaryTimeSlipPolys.negPoly} />
                    )}
                    {primaryTimeSlipPolys.linePts && (
                      <>
                        <polyline
                          fill="none"
                          stroke="#10B981"
                          strokeWidth="2.2"
                          clipPath="url(#fs-ts-clip-gain)"
                          points={primaryTimeSlipPolys.linePts}
                        />
                        <polyline
                          fill="none"
                          stroke="#FF2A2A"
                          strokeWidth="2.2"
                          clipPath="url(#fs-ts-clip-loss)"
                          points={primaryTimeSlipPolys.linePts}
                        />
                      </>
                    )}
                    {showLap2 && timeSlipLine3 && (
                      <polyline
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth="1.6"
                        strokeDasharray="4 3"
                        points={timeSlipLine3}
                      />
                    )}
                    <line
                      x1={scrubX}
                      y1={pTsTop}
                      x2={scrubX}
                      y2={pTsBottom}
                      stroke="#FF2A2A"
                      strokeWidth="1.8"
                    />
                    {(showLap2 ? scrubPoint.timeDelta2vs1Sec : scrubPoint.timeDelta3vs1Sec) !==
                      null && (() => {
                      const activeDelta = showLap2
                        ? scrubPoint.timeDelta2vs1Sec!
                        : scrubPoint.timeDelta3vs1Sec!;
                      return (
                        <circle
                          cx={scrubX}
                          cy={yAtTimeSlip(activeDelta)}
                          r="3.8"
                          fill={activeDelta <= 0 ? '#10B981' : '#FF2A2A'}
                          stroke="#FFFFFF"
                          strokeWidth="1.3"
                        />
                      );
                    })()}
                  </svg>
                </div>
              )}
              </div>
            </div>
          </div>,
          document.body
        );
      })()}
    </div>
  );
});
