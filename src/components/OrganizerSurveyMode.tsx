import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Crosshair,
  FileSpreadsheet,
  FileText,
  Flag,
  Layers,
  Map as MapIcon,
  MapPin,
  Package,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AferMode,
  CustomTulipaVectorData,
  DataloggerSubmission,
  EventCheckPoint,
  ParsedRoadbook,
  RaceMilestoneKind,
  RallyCategory,
  RallyEvent,
  RoadbookSpeedMode,
  RoadbookTulipa,
  TeamRegistration,
  TulipaComposition,
  TulipaIconKind,
} from '../types/rally';
import { computeSurveyPcIdealTimeMs } from '../utils/dataloggerEngine';
import { GnssHybridProcessor } from '../utils/gnssHybridEngine';
import { createPitStopOfflineTileLayer } from '../utils/leafletOfflineLayer';
import {
  exportEntrantsListOfficialPdf,
  exportPitstopEventPackage,
  exportResultsOfficialPdf,
  exportRoadbookOfficialPdf,
  exportStartListOfficialPdf,
} from '../utils/officialExports';
import {
  calculateRoadbookIdealTimes,
  formatIdealSingleHourCentisMs,
  formatTdnDurationLabel,
  getAferBannerLabel,
  getRaceMilestoneLabel,
  getTulipaTdnMsForTier,
  haversineMeters,
  resolveEventCategories,
  resolveTulipaAferMode,
  roadbookSupportsAbcSpeeds,
} from '../utils/rallyEngine';
import { backgroundGpsService } from '../services/BackgroundGpsService';
import { playToneBeep } from '../utils/voiceAlertEngine';
import {
  DangerSkullsBadge,
  TULIPA_CATALOG,
  TulipaComposerModal,
  TulipaDiagram,
  inferTulipaIconFromRow,
} from './TulipaDiagram';

interface OrganizerSurveyModeProps {
  event: RallyEvent;
  calibrationPct: number;
  creatorEmail?: string;
  dataloggers?: DataloggerSubmission[];
  onSaveEvent: (updated: RallyEvent) => Promise<void>;
  onTestInCockpit: (event: RallyEvent) => void;
  onBack: () => void;
}

const DEFAULT_STAGE_FALLBACK = 'Prova 1';

const osrmRouteCache = new Map<string, Array<{ lat: number; lon: number }>>();

async function fetchOsrmRoadRoute(
  p1: { lat: number; lon: number },
  p2: { lat: number; lon: number }
): Promise<Array<{ lat: number; lon: number }>> {
  const straight = [
    { lat: Number(p1.lat.toFixed(6)), lon: Number(p1.lon.toFixed(6)) },
    { lat: Number(p2.lat.toFixed(6)), lon: Number(p2.lon.toFixed(6)) },
  ];
  const distM = haversineMeters(p1.lat, p1.lon, p2.lat, p2.lon);
  if (!Number.isFinite(distM) || distM < 15 || distM > 250_000) {
    return straight;
  }
  const key = `${p1.lat.toFixed(5)},${p1.lon.toFixed(5)}->${p2.lat.toFixed(5)},${p2.lon.toFixed(5)}`;
  const cached = osrmRouteCache.get(key);
  if (cached) return cached;

  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 2500);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${p1.lon},${p1.lat};${p2.lon},${p2.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return straight;
    const json = (await res.json()) as {
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
    };
    const coords = json?.routes?.[0]?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return straight;
    const mapped = coords.map(([lon, lat]) => ({
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
    }));
    mapped[0] = straight[0];
    mapped[mapped.length - 1] = straight[1];
    osrmRouteCache.set(key, mapped);
    return mapped;
  } catch {
    return straight;
  } finally {
    window.clearTimeout(timer);
  }
}

function recalculateTrackDistances(
  pts: Array<{ lat: number; lon: number; km?: number; speedKmh?: number }>
): Array<{ lat: number; lon: number; km: number; speedKmh?: number }> {
  let accKm = 0;
  return pts.map((pt, i) => {
    if (i > 0) {
      accKm += haversineMeters(pts[i - 1].lat, pts[i - 1].lon, pt.lat, pt.lon) / 1000;
    }
    return {
      lat: Number(pt.lat.toFixed(6)),
      lon: Number(pt.lon.toFixed(6)),
      km: Number(accKm.toFixed(3)),
      speedKmh: pt.speedKmh,
    };
  });
}

function findNearestTrackIndexMonotonic(
  track: Array<{ lat: number; lon: number; km: number }>,
  lat: number,
  lon: number,
  minIdx = 0
): number {
  if (track.length === 0) return -1;
  let bestIdx = Math.min(Math.max(0, minIdx), track.length - 1);
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = bestIdx; i < track.length; i++) {
    const d = haversineMeters(lat, lon, track[i].lat, track[i].lon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

interface TrackProjectionResult {
  segIdx: number;
  t: number;
  projLat: number;
  projLon: number;
  km: number;
  distM: number;
  totalTrackKm: number;
}

function projectPointOntoTrack(
  track: Array<{ lat: number; lon: number; km?: number }>,
  lat: number,
  lon: number
): TrackProjectionResult | null {
  if (track.length < 2) return null;
  const withKm = recalculateTrackDistances(track);
  const totalTrackKm = withKm[withKm.length - 1]?.km ?? 0;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));

  let bestSegIdx = 0;
  let bestT = 0;
  let bestProjLat = withKm[0].lat;
  let bestProjLon = withKm[0].lon;
  let bestDistM = Number.POSITIVE_INFINITY;
  let bestKm = 0;

  for (let i = 0; i < withKm.length - 1; i++) {
    const a = withKm[i];
    const b = withKm[i + 1];
    const ax = a.lon * cosLat;
    const ay = a.lat;
    const bx = b.lon * cosLat;
    const by = b.lat;
    const px = lon * cosLat;
    const py = lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq > 1e-14 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const projLat = a.lat + t * (b.lat - a.lat);
    const projLon = a.lon + t * (b.lon - a.lon);
    const distM = haversineMeters(lat, lon, projLat, projLon);
    if (distM < bestDistM) {
      bestDistM = distM;
      bestSegIdx = i;
      bestT = t;
      bestProjLat = projLat;
      bestProjLon = projLon;
      const segKm = (haversineMeters(a.lat, a.lon, b.lat, b.lon) / 1000) * t;
      bestKm = Number((a.km + segKm).toFixed(3));
    }
  }

  return {
    segIdx: bestSegIdx,
    t: bestT,
    projLat: Number(bestProjLat.toFixed(6)),
    projLon: Number(bestProjLon.toFixed(6)),
    km: bestKm,
    distM: bestDistM,
    totalTrackKm,
  };
}

function interpolateCoordAtKm(
  track: Array<{ lat: number; lon: number; km?: number }>,
  targetKm: number
): { lat: number; lon: number; segIdx: number } | null {
  if (track.length < 2) return null;
  const withKm = recalculateTrackDistances(track);
  for (let i = 0; i < withKm.length - 1; i++) {
    const a = withKm[i];
    const b = withKm[i + 1];
    if (targetKm >= a.km - 0.0005 && targetKm <= b.km + 0.0005) {
      const span = Math.max(1e-6, b.km - a.km);
      const t = Math.max(0, Math.min(1, (targetKm - a.km) / span));
      return {
        lat: Number((a.lat + t * (b.lat - a.lat)).toFixed(6)),
        lon: Number((a.lon + t * (b.lon - a.lon)).toFixed(6)),
        segIdx: i,
      };
    }
  }
  const last = withKm[withKm.length - 1];
  return { lat: last.lat, lon: last.lon, segIdx: Math.max(0, withKm.length - 2) };
}

function findBestInsertionSegmentIndex(
  polyPoints: Array<[number, number]>,
  lat: number,
  lon: number
): number {
  if (polyPoints.length < 2) return 0;
  let bestIdx = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i < polyPoints.length - 1; i++) {
    const a = polyPoints[i];
    const b = polyPoints[i + 1];
    const ax = a[1] * cosLat;
    const ay = a[0];
    const bx = b[1] * cosLat;
    const by = b[0];
    const px = lon * cosLat;
    const py = lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const projX = ax + t * dx;
    const projY = ay + t * dy;
    const dist = Math.hypot(px - projX, py - projY);
    if (dist < bestScore) {
      bestScore = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function computeRoadNormalSegment(
  lat: number,
  lon: number,
  polyPoints: Array<[number, number]>,
  halfWidthMeters = 19,
  angleOffsetDeg = 0
): [[number, number], [number, number]] {
  // Find segment bearing nearest to (lat, lon)
  let bearingLat = 1;
  let bearingLon = 0;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));

  if (polyPoints.length >= 2) {
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < polyPoints.length - 1; i++) {
      const a = polyPoints[i];
      const b = polyPoints[i + 1];
      const midLat = (a[0] + b[0]) / 2;
      const midLon = (a[1] + b[1]) / 2;
      const d = haversineMeters(lat, lon, midLat, midLon);
      if (d < bestDist) {
        const dLat = b[0] - a[0];
        const dLon = (b[1] - a[1]) * cosLat;
        const len = Math.hypot(dLat, dLon);
        if (len > 1e-7) {
          bestDist = d;
          bearingLat = dLat / len;
          bearingLon = dLon / len;
        }
      }
    }
  }

  // Normal vector perpendicular to road bearing rotated by angleOffsetDeg
  const rad = (angleOffsetDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const baseNormLat = -bearingLon;
  const baseNormLon = bearingLat;
  const normLat = baseNormLat * cosA - baseNormLon * sinA;
  const normLon = baseNormLat * sinA + baseNormLon * cosA;
  const metersPerDegLat = 111320;
  const dLatDeg = (normLat * halfWidthMeters) / metersPerDegLat;
  const dLonDeg = (normLon * halfWidthMeters) / (metersPerDegLat * cosLat);
  return [
    [lat - dLatDeg, lon - dLonDeg],
    [lat + dLatDeg, lon + dLonDeg],
  ];
}

function mergeLegacyPcsIntoTulipas(
  rawTulipas: RoadbookTulipa[],
  rawPcs: EventCheckPoint[],
  mode: RoadbookSpeedMode
): RoadbookTulipa[] {
  const list = rawTulipas.map((t) => ({ ...t }));
  const pcs = rawPcs || [];

  pcs.forEach((pc) => {
    // 1) Already explicitly linked by sourceTulipaIndex
    if (
      typeof pc.sourceTulipaIndex === 'number' &&
      list[pc.sourceTulipaIndex] &&
      Math.abs(list[pc.sourceTulipaIndex].totalKm - pc.km) < 0.05
    ) {
      list[pc.sourceTulipaIndex] = {
        ...list[pc.sourceTulipaIndex],
        isPc: true,
        isHiddenSecretPc:
          list[pc.sourceTulipaIndex].isHiddenSecretPc ?? Boolean(pc.hiddenFromRoadbook),
        pcStageName: list[pc.sourceTulipaIndex].pcStageName || pc.stageName,
        pcRadiusM: list[pc.sourceTulipaIndex].pcRadiusM || pc.radiusM || 15,
        pcDiscardable: list[pc.sourceTulipaIndex].pcDiscardable ?? Boolean(pc.discardable),
        pcLineAngleDeg: list[pc.sourceTulipaIndex].pcLineAngleDeg ?? pc.lineAngleDeg ?? 0,
      };
      return;
    }

    // 2) Match nearest existing tulipa within 20m / 0.020km
    let matchIdx = -1;
    let bestDelta = Number.POSITIVE_INFINITY;
    list.forEach((t, idx) => {
      const kmDelta = Math.abs(t.totalKm - pc.km);
      const geoDist =
        t.lat && t.lon && pc.lat && pc.lon ? haversineMeters(t.lat, t.lon, pc.lat, pc.lon) : 9999;
      if ((kmDelta <= 0.015 || geoDist <= 18) && !t.isPc && kmDelta < bestDelta) {
        bestDelta = kmDelta;
        matchIdx = idx;
      }
    });

    if (matchIdx >= 0) {
      list[matchIdx] = {
        ...list[matchIdx],
        isPc: true,
        isHiddenSecretPc: list[matchIdx].isHiddenSecretPc ?? Boolean(pc.hiddenFromRoadbook),
        pcStageName: list[matchIdx].pcStageName || pc.stageName,
        pcRadiusM: list[matchIdx].pcRadiusM || pc.radiusM || 15,
        pcDiscardable: list[matchIdx].pcDiscardable ?? Boolean(pc.discardable),
        pcLineAngleDeg: list[matchIdx].pcLineAngleDeg ?? pc.lineAngleDeg ?? 0,
      };
      return;
    }

    // 3) Insert standalone PC as a unified reference at its exact KM
    let refPrev: RoadbookTulipa | undefined;
    for (const t of list) {
      if (t.totalKm <= pc.km) refPrev = t;
    }
    const inserted: RoadbookTulipa = {
      tulipa: list.length + 1,
      totalKm: Number(pc.km.toFixed(3)),
      displayKm: Number(pc.km.toFixed(3)),
      interKm: 0,
      lat: pc.lat,
      lon: pc.lon,
      cap: null,
      idealTimeStr: formatIdealSingleHourCentisMs(pc.idealTimeMs),
      idealTimeMs: pc.idealTimeMs,
      type: refPrev?.type === 'N' ? 'V' : refPrev?.type || 'V',
      section: refPrev?.section || 1,
      speedMode: mode,
      avgSpeedKmh: refPrev?.avgSpeedKmhA ?? refPrev?.avgSpeedKmh ?? 45,
      avgSpeedKmhA: refPrev?.avgSpeedKmhA ?? refPrev?.avgSpeedKmh ?? 45,
      avgSpeedKmhB: refPrev?.avgSpeedKmhB ?? refPrev?.avgSpeedKmh ?? 40,
      avgSpeedKmhC: refPrev?.avgSpeedKmhC ?? refPrev?.avgSpeedKmh ?? 35,
      tulipaIcon: 'straight',
      notes: pc.hiddenFromRoadbook ? `PC Secreto ${pc.number}` : `PC ${pc.number} · ${pc.stageName}`,
      isPc: true,
      isHiddenSecretPc: Boolean(pc.hiddenFromRoadbook),
      pcStageName: pc.stageName,
      pcRadiusM: pc.radiusM || 15,
      pcDiscardable: Boolean(pc.discardable),
      pcLineAngleDeg: pc.lineAngleDeg ?? 0,
    };
    list.push(inserted);
  });

  list.sort((a, b) => a.totalKm - b.totalKm);
  return calculateRoadbookIdealTimes(list, mode);
}

function derivePcsFromTulipas(
  list: RoadbookTulipa[],
  defaultStageName: string
): EventCheckPoint[] {
  const result: EventCheckPoint[] = [];
  list.forEach((t, idx) => {
    if (!t.isPc) return;
    const number = result.length + 1;
    result.push({
      id: `pc_ref_${idx}_${Math.round(t.totalKm * 1000)}`,
      number,
      stageName: t.pcStageName || defaultStageName,
      km: Number(t.totalKm.toFixed(3)),
      lat: t.lat,
      lon: t.lon,
      radiusM: t.pcRadiusM && t.pcRadiusM > 0 ? t.pcRadiusM : 15,
      idealTimeMs: computeSurveyPcIdealTimeMs(list, t.totalKm, 'A'),
      discardable: Boolean(t.pcDiscardable),
      hiddenFromRoadbook: Boolean(t.isHiddenSecretPc),
      sourceTulipaIndex: idx,
      lineAngleDeg: t.pcLineAngleDeg ?? 0,
    });
  });
  return result;
}

export const OrganizerSurveyMode: React.FC<OrganizerSurveyModeProps> = ({
  event,
  calibrationPct,
  creatorEmail,
  dataloggers = [],
  onSaveEvent,
  onTestInCockpit,
  onBack,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'levantamento' | 'duplas'>('levantamento');
  const [mobilePane, setMobilePane] = useState<'map' | 'roadbook'>('map');
  const [roadbookFilter, setRoadbookFilter] = useState<'all' | 'pcs'>('all');
  const [isVerifyingRoadbook, setIsVerifyingRoadbook] = useState(false);
  const [verifyIdx, setVerifyIdx] = useState(0);
  const [verifyAutoLap, setVerifyAutoLap] = useState(false);
  const verifyClosestGeoMRef = useRef<{ idx: number; minGeoM: number } | null>(null);
  const verifyRowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const initialMode: RoadbookSpeedMode =
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'abc');

  const [eventName, setEventName] = useState(event.name);
  const [eventDate, setEventDate] = useState(event.date);
  const [eventLocation, setEventLocation] = useState(event.location || '');
  const [tulipas, setTulipas] = useState<RoadbookTulipa[]>(() =>
    mergeLegacyPcsIntoTulipas(event.roadbook?.tulipas || [], event.pcs || [], initialMode)
  );
  const [teams, setTeams] = useState<TeamRegistration[]>(() => event.teams || []);
  const [officialTrack, setOfficialTrack] = useState<
    Array<{ lat: number; lon: number; km: number; speedKmh?: number }>
  >(() => event.officialTrack || []);

  const availableStages = useMemo(() => {
    if (event.stages && event.stages.length > 0) {
      return event.stages.map((s) => s.name);
    }
    const existing = Array.from(
      new Set([
        ...(event.pcs || []).map((p) => p.stageName).filter(Boolean),
        ...tulipas.map((t) => t.pcStageName || '').filter(Boolean),
      ])
    );
    return existing.length > 0 ? existing : [DEFAULT_STAGE_FALLBACK];
  }, [event.stages, event.pcs, tulipas]);

  const pcs = useMemo(
    () => derivePcsFromTulipas(tulipas, availableStages[0] || DEFAULT_STAGE_FALLBACK),
    [tulipas, availableStages]
  );

  // Odômetro de levantamento WGS-84
  const processorRef = useRef(new GnssHybridProcessor(calibrationPct));
  const [gpsRunning, setGpsRunning] = useState(false);
  const [odoKm, setOdoKm] = useState(() => {
    const lastT = event.roadbook?.tulipas?.[event.roadbook.tulipas.length - 1];
    return lastT ? lastT.totalKm : 0;
  });
  const [speedKmh, setSpeedKmh] = useState(0);
  const [lastCoord, setLastCoord] = useState<{ lat: number; lon: number }>(() => {
    const first =
      event.officialTrack?.[0] ||
      event.roadbook?.tulipas?.[0] ||
      event.pcs?.[0];
    return first
      ? { lat: first.lat, lon: first.lon }
      : { lat: -27.67286, lon: -52.3512 };
  });
  const [hzMode, setHzMode] = useState<'internal_1hz' | 'external_10hz'>('internal_1hz');
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState('');

  // Estado interativo do Mapa
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayersRef = useRef<{ streets: L.GridLayer; satellite: L.GridLayer } | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const carMarkerRef = useRef<L.CircleMarker | null>(null);

  const [mapStyle, setMapStyle] = useState<'streets' | 'satellite'>('satellite');
  const [autoFollow, setAutoFollow] = useState(true);
  const [tapMapToPlace, setTapMapToPlace] = useState(false);
  const [tappedCoord, setTappedCoord] = useState<{ lat: number; lon: number } | null>(null);

  // Parâmetros rápidos de inserção de Tulipa (suporte Médias A/B/C ou Única)
  const [speedMode] = useState<RoadbookSpeedMode>(() =>
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'abc')
  );
  const [tAvg] = useState(48);
  const [tAvgB] = useState(42);
  const [tAvgC] = useState(36);
  const [tDispMinA] = useState(6);
  const [tDispMinB] = useState(10);
  const [tDispMinC] = useState(15);
  const [tType] = useState<'V' | 'D' | 'N'>('V');
  const [tNeutralSec] = useState(90);
  const [tNeutralSecB] = useState(90);
  const [tNeutralSecC] = useState(90);
  const [tNote, setTNote] = useState('');
  const routeSeqRef = useRef(0);
  const pinnedHandleKeysRef = useRef<Set<string>>(new Set());
  const reopenPcPopupIdxRef = useRef<number | null>(null);

  // Compositor Interativo de Tulipas CBA
  const [showComposerModal, setShowComposerModal] = useState(false);
  const [editingTulipaIdx, setEditingTulipaIdx] = useState<number | null>(null);

  // Modal + PC Unificado
  const [showPcModal, setShowPcModal] = useState(false);
  const [pcStage, setPcStage] = useState(() => availableStages[0] || DEFAULT_STAGE_FALLBACK);
  const [pcRadius, setPcRadius] = useState(15);
  const [pcDiscardable, setPcDiscardable] = useState(false);
  const [pcSecretHidden, setPcSecretHidden] = useState(false);
  const [pcLineAngleDeg, setPcLineAngleDeg] = useState(0);

  const eventCategories = useMemo(() => resolveEventCategories(event), [event]);

  // Nova Dupla
  const [newTeam, setNewTeam] = useState<{
    carNumber: string;
    category: RallyCategory;
    vehicle: string;
    pilotName: string;
    pilotEmail: string;
    navigatorName: string;
    navigatorEmail: string;
    startTime: string;
  }>({
    carNumber: '',
    category: eventCategories[0] || 'Graduado',
    vehicle: '',
    pilotName: '',
    pilotEmail: '',
    navigatorName: '',
    navigatorEmail: '',
    startTime: '09:05:00',
  });
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  useEffect(() => {
    processorRef.current.setCalibrationPct(calibrationPct);
  }, [calibrationPct]);

  // GPS live watcher via Foreground Service (BackgroundGpsService) + gravação automática do officialTrack
  useEffect(() => {
    if (!gpsRunning) return;
    let active = true;
    let handleRef: { stop: () => Promise<void> } | null = null;

    void backgroundGpsService
      .startWatcher({
        backgroundTitle: 'PitStop Levantamento · GPS Ativo',
        backgroundMessage: 'Gravando pista oficial e referências em segundo plano.',
        distanceFilterM: 0,
        onFix: (fix) => {
          if (!active) return;
          const snap = processorRef.current.ingestFix({
            lat: fix.lat,
            lon: fix.lon,
            timestampMs: fix.timestampMs,
            accuracyM: fix.accuracyM,
            speedMs: fix.speedMs,
            source: 'internal',
          });
          setOdoKm(snap.odometerKm);
          setSpeedKmh(snap.speedKmh);
          setHzMode(snap.hzMode);
          if (snap.lastLat !== null && snap.lastLon !== null) {
            const coord = { lat: snap.lastLat, lon: snap.lastLon };
            setLastCoord(coord);
            setOfficialTrack((prev) => {
              const last = prev[prev.length - 1];
              if (
                !last ||
                Math.abs(snap.odometerKm - last.km) >= 0.003 ||
                haversineMeters(last.lat, last.lon, coord.lat, coord.lon) >= 4
              ) {
                return [
                  ...prev,
                  {
                    lat: Number(coord.lat.toFixed(6)),
                    lon: Number(coord.lon.toFixed(6)),
                    km: Number(snap.odometerKm.toFixed(3)),
                    speedKmh: Number(snap.speedKmh.toFixed(1)),
                  },
                ];
              }
              return prev;
            });
          }
        },
      })
      .then((handle) => {
        if (!active) {
          void handle.stop();
          return;
        }
        handleRef = handle;
      });

    const drTimer = window.setInterval(() => {
      const snap = processorRef.current.stepDeadReckoning(Date.now(), true);
      setOdoKm(snap.odometerKm);
      setSpeedKmh(snap.speedKmh);
    }, 50);

    return () => {
      active = false;
      window.clearInterval(drTimer);
      if (handleRef) {
        void handleRef.stop();
      }
    };
  }, [gpsRunning]);

  // Inicializa Leaflet Map quando na aba Levantamento
  useEffect(() => {
    if (activeSubTab !== 'levantamento') return;
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [lastCoord.lat, lastCoord.lon],
      zoom: 16,
      zoomControl: false,
      attributionControl: false,
    });

    const streets = createPitStopOfflineTileLayer('streets', 18);
    const satellite = createPitStopOfflineTileLayer('satellite', 18);
    baseLayersRef.current = { streets, satellite };
    if (mapStyle === 'satellite') {
      satellite.addTo(map);
    } else {
      streets.addTo(map);
    }

    const overlay = L.layerGroup().addTo(map);
    overlayLayerRef.current = overlay;

    const car = L.circleMarker([lastCoord.lat, lastCoord.lon], {
      radius: 8,
      color: '#FFFFFF',
      weight: 3,
      fillColor: '#10B981',
      fillOpacity: 1,
    }).addTo(map);
    carMarkerRef.current = car;

    map.on('dragstart', () => {
      setAutoFollow(false);
    });

    map.on('click', (ev: L.LeafletMouseEvent) => {
      setTappedCoord({
        lat: Number(ev.latlng.lat.toFixed(6)),
        lon: Number(ev.latlng.lng.toFixed(6)),
      });
    });

    const allLatLngs: [number, number][] = [
      ...officialTrack.map((p) => [p.lat, p.lon] as [number, number]),
      ...tulipas.filter((t) => t.lat && t.lon).map((t) => [t.lat, t.lon] as [number, number]),
      ...pcs.map((p) => [p.lat, p.lon] as [number, number]),
    ];
    if (allLatLngs.length >= 2) {
      map.fitBounds(L.latLngBounds(allLatLngs), { padding: [36, 36], maxZoom: 17 });
      setAutoFollow(false);
    }

    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      baseLayersRef.current = null;
      overlayLayerRef.current = null;
      carMarkerRef.current = null;
    };
  }, [activeSubTab]);

  // Recalcula tamanho do mapa ao alternar aba no celular
  useEffect(() => {
    if (activeSubTab === 'levantamento' && mobilePane === 'map' && mapRef.current) {
      const t = window.setTimeout(() => mapRef.current?.invalidateSize(), 120);
      return () => window.clearTimeout(t);
    }
  }, [activeSubTab, mobilePane]);

  // Alterna camada Satélite / Ruas
  useEffect(() => {
    const map = mapRef.current;
    const layers = baseLayersRef.current;
    if (!map || !layers) return;
    if (mapStyle === 'satellite') {
      if (map.hasLayer(layers.streets)) map.removeLayer(layers.streets);
      if (!map.hasLayer(layers.satellite)) layers.satellite.addTo(map);
    } else {
      if (map.hasLayer(layers.satellite)) map.removeLayer(layers.satellite);
      if (!map.hasLayer(layers.streets)) layers.streets.addTo(map);
    }
  }, [mapStyle]);

  // Atualiza marcador do carro & auto-follow
  useEffect(() => {
    const map = mapRef.current;
    const car = carMarkerRef.current;
    if (!map || !car) return;
    car.setLatLng([lastCoord.lat, lastCoord.lon]);
    if (autoFollow) {
      map.panTo([lastCoord.lat, lastCoord.lon], { animate: true, duration: 0.25 });
    }
  }, [lastCoord, autoFollow]);

  const applyTrackReshapeAndCascade = (
    nextTrackRaw: Array<{ lat: number; lon: number; km?: number; speedKmh?: number }>,
    currentTulipas: RoadbookTulipa[],
    toastMsg?: string
  ) => {
    const recalculatedTrack = recalculateTrackDistances(nextTrackRaw);
    setOfficialTrack(recalculatedTrack);

    if (currentTulipas.length > 0 && recalculatedTrack.length >= 2) {
      let minIdx = 0;
      const mapped = currentTulipas.map((t, ti) => {
        if (ti === 0) {
          minIdx = Math.max(0, findNearestTrackIndexMonotonic(recalculatedTrack, t.lat, t.lon, 0));
          return { ...t, totalKm: 0 };
        }
        const matchedIdx = findNearestTrackIndexMonotonic(recalculatedTrack, t.lat, t.lon, minIdx);
        minIdx = Math.max(minIdx, matchedIdx);
        const kmAtPoint = recalculatedTrack[matchedIdx]?.km ?? t.totalKm;
        return {
          ...t,
          totalKm: Number(kmAtPoint.toFixed(3)),
        };
      });
      const cascaded = calculateRoadbookIdealTimes(mapped, speedMode);
      setTulipas(cascaded);
      if (cascaded.length > 0) {
        setOdoKm(cascaded[cascaded.length - 1].totalKm);
      }
    }
    if (toastMsg) {
      setSavedToast(toastMsg);
      window.setTimeout(() => setSavedToast(''), 2000);
    }
  };

  const getBaseTrackForEdit = (): Array<{ lat: number; lon: number; km: number; speedKmh?: number }> => {
    if (officialTrack.length >= 2) return officialTrack;
    return tulipas
      .filter((t) => t.lat && t.lon)
      .map((t) => ({
        lat: t.lat,
        lon: t.lon,
        km: t.totalKm,
        speedKmh: (t.avgSpeedKmhA ?? t.avgSpeedKmh) ?? undefined,
      }));
  };

  // Recálculo instantâneo em cascata (polilinha pelas estradas OSRM, WGS-84 e tempos A/B/C + PCs) ao arrastar pino
  const handleDragTulipaPin = (idx: number, newLat: number, newLon: number) => {
    const fixedLat = Number(newLat.toFixed(6));
    const fixedLon = Number(newLon.toFixed(6));
    const oldT = tulipas[idx];
    if (!oldT) return;

    const updatedCoords = tulipas.map((item, i) =>
      i === idx ? { ...item, lat: fixedLat, lon: fixedLon } : { ...item }
    );

    const rebuilt: RoadbookTulipa[] = [];
    let runningKm = 0;
    for (let i = 0; i < updatedCoords.length; i++) {
      const curr = updatedCoords[i];
      if (i === 0) {
        runningKm = 0;
      } else {
        const prev = updatedCoords[i - 1];
        const origCurr = tulipas[i];
        const origPrev = tulipas[i - 1];
        const touched = i === idx || i === idx + 1;
        if (touched || officialTrack.length <= updatedCoords.length + 3) {
          const segKm =
            curr.lat && curr.lon && prev.lat && prev.lon
              ? haversineMeters(prev.lat, prev.lon, curr.lat, curr.lon) / 1000
              : Math.max(0, (origCurr?.totalKm ?? 0) - (origPrev?.totalKm ?? 0));
          runningKm += segKm;
        } else {
          const origSegKm = Math.max(0, (origCurr?.totalKm ?? 0) - (origPrev?.totalKm ?? 0));
          runningKm += origSegKm;
        }
      }
      rebuilt.push({
        ...curr,
        totalKm: Number(runningKm.toFixed(3)),
      });
    }

    const immediateCascaded = calculateRoadbookIdealTimes(rebuilt, speedMode);
    setTulipas(immediateCascaded);

    const baseTrack = getBaseTrackForEdit();
    let bestTrackIdx = -1;
    let bestDist = Number.POSITIVE_INFINITY;
    baseTrack.forEach((pt, ti) => {
      const d = haversineMeters(oldT.lat, oldT.lon, pt.lat, pt.lon);
      if (d < bestDist) {
        bestDist = d;
        bestTrackIdx = ti;
      }
    });

    const editedTrack =
      bestTrackIdx >= 0
        ? recalculateTrackDistances(
            baseTrack.map((pt, ti) =>
              ti === bestTrackIdx ? { ...pt, lat: fixedLat, lon: fixedLon } : pt
            )
          )
        : recalculateTrackDistances(
            immediateCascaded
              .filter((t) => t.lat && t.lon)
              .map((t) => ({
                lat: t.lat,
                lon: t.lon,
                km: t.totalKm,
                speedKmh: (t.avgSpeedKmhA ?? t.avgSpeedKmh) ?? undefined,
              }))
          );
    setOfficialTrack(editedTrack);
    if (immediateCascaded.length > 0) {
      setOdoKm(immediateCascaded[immediateCascaded.length - 1].totalKm);
    }
    setSavedToast(
      `Ref #${immediateCascaded[idx]?.tulipa || idx + 1} movida · Recalculando rota na estrada...`
    );

    const reqId = ++routeSeqRef.current;
    const prevT = idx > 0 ? updatedCoords[idx - 1] : null;
    const movedT = updatedCoords[idx];
    const nextT = idx < updatedCoords.length - 1 ? updatedCoords[idx + 1] : null;

    void (async () => {
      const [segBefore, segAfter] = await Promise.all([
        prevT && prevT.lat && prevT.lon ? fetchOsrmRoadRoute(prevT, movedT) : Promise.resolve(null),
        nextT && nextT.lat && nextT.lon ? fetchOsrmRoadRoute(movedT, nextT) : Promise.resolve(null),
      ]);
      if (routeSeqRef.current !== reqId) return;

      const prevAnchorIdx = prevT
        ? findNearestTrackIndexMonotonic(editedTrack, prevT.lat, prevT.lon, 0)
        : 0;
      const movedAnchorIdx = findNearestTrackIndexMonotonic(
        editedTrack,
        movedT.lat,
        movedT.lon,
        prevAnchorIdx
      );
      const nextAnchorIdx = nextT
        ? findNearestTrackIndexMonotonic(editedTrack, nextT.lat, nextT.lon, movedAnchorIdx)
        : editedTrack.length - 1;

      const stitched: Array<{ lat: number; lon: number; speedKmh?: number }> = [];
      if (prevT && segBefore && segBefore.length >= 2) {
        stitched.push(...editedTrack.slice(0, prevAnchorIdx));
        stitched.push(...segBefore.slice(0, -1));
      } else {
        stitched.push(...editedTrack.slice(0, movedAnchorIdx));
      }
      stitched.push({ lat: movedT.lat, lon: movedT.lon });
      if (nextT && segAfter && segAfter.length >= 2) {
        stitched.push(...segAfter.slice(1));
        stitched.push(...editedTrack.slice(nextAnchorIdx + 1));
      } else {
        stitched.push(...editedTrack.slice(movedAnchorIdx + 1));
      }

      applyTrackReshapeAndCascade(
        stitched,
        updatedCoords,
        `Ref #${updatedCoords[idx]?.tulipa || idx + 1} ajustada pela via!`
      );
    })();
  };

  // Renderiza polilinha azul puxável pelas vias, vértices arrastáveis, pinos numerados e linha transversal vermelha dos PCs
  useEffect(() => {
    const overlay = overlayLayerRef.current;
    if (!overlay) return;
    overlay.clearLayers();

    const baseTrack =
      officialTrack.length >= 2
        ? officialTrack
        : tulipas
            .filter((t) => t.lat && t.lon)
            .map((t) => ({
              lat: t.lat,
              lon: t.lon,
              km: t.totalKm,
              speedKmh: (t.avgSpeedKmhA ?? t.avgSpeedKmh) ?? undefined,
            }));

    const polyPoints: [number, number][] = baseTrack.map((p) => [p.lat, p.lon]);

    if (polyPoints.length >= 2) {
      const routeLine = L.polyline(polyPoints, {
        color: '#38BDF8',
        weight: 5,
        opacity: 0.92,
      }).addTo(overlay);

      // Segurar e arrastar (ou clicar) na linha azul cria um ponto branco intermediário e puxa o traçado ao vivo
      routeLine.on('mousedown', (ev: L.LeafletMouseEvent) => {
        if (ev.originalEvent) {
          L.DomEvent.stopPropagation(ev.originalEvent);
          L.DomEvent.preventDefault(ev.originalEvent);
        }
        const map = mapRef.current;
        const segIdx = findBestInsertionSegmentIndex(polyPoints, ev.latlng.lat, ev.latlng.lng);

        if (!map) {
          const fixedLat = Number(ev.latlng.lat.toFixed(6));
          const fixedLon = Number(ev.latlng.lng.toFixed(6));
          pinnedHandleKeysRef.current.add(`${fixedLat.toFixed(5)},${fixedLon.toFixed(5)}`);
          const inserted = [
            ...baseTrack.slice(0, segIdx + 1),
            { lat: fixedLat, lon: fixedLon, km: 0 },
            ...baseTrack.slice(segIdx + 1),
          ];
          applyTrackReshapeAndCascade(
            inserted,
            tulipas,
            'Ponto branco criado na linha azul!'
          );
          return;
        }

        map.dragging.disable();
        const startPt = polyPoints[segIdx];
        const endPt = polyPoints[segIdx + 1];
        const previewLine = L.polyline(
          [startPt, [ev.latlng.lat, ev.latlng.lng], endPt],
          {
            color: '#FBBF24',
            weight: 4,
            dashArray: '6 4',
            opacity: 0.95,
          }
        ).addTo(overlay);
        const previewDot = L.marker([ev.latlng.lat, ev.latlng.lng], {
          interactive: false,
          zIndexOffset: 650,
          icon: L.divIcon({
            html: '<div style="width:15px;height:15px;border-radius:9999px;background:#FFFFFF;border:3px solid #0284C7;box-shadow:0 2px 6px rgba(0,0,0,0.75);"></div>',
            className: '',
            iconSize: [15, 15],
            iconAnchor: [7, 7],
          }),
        }).addTo(overlay);

        let moved = false;
        let lastLatLng = ev.latlng;

        const onMove = (moveEv: L.LeafletMouseEvent) => {
          moved = true;
          lastLatLng = moveEv.latlng;
          previewLine.setLatLngs([startPt, [lastLatLng.lat, lastLatLng.lng], endPt]);
          previewDot.setLatLng(lastLatLng);
        };

        const cleanup = () => {
          map.off('mousemove', onMove);
          map.off('mouseup', onUp);
          window.removeEventListener('mouseup', onWinUp);
          map.dragging.enable();
          if (overlay.hasLayer(previewLine)) overlay.removeLayer(previewLine);
          if (overlay.hasLayer(previewDot)) overlay.removeLayer(previewDot);
        };

        const commitPoint = () => {
          cleanup();
          const fixedLat = Number(lastLatLng.lat.toFixed(6));
          const fixedLon = Number(lastLatLng.lng.toFixed(6));
          pinnedHandleKeysRef.current.add(`${fixedLat.toFixed(5)},${fixedLon.toFixed(5)}`);
          const inserted = [
            ...baseTrack.slice(0, segIdx + 1),
            { lat: fixedLat, lon: fixedLon, km: 0 },
            ...baseTrack.slice(segIdx + 1),
          ];
          applyTrackReshapeAndCascade(
            inserted,
            tulipas,
            moved
              ? 'Ponto branco criado e traçado ajustado · KM recalculado!'
              : 'Ponto branco criado na linha azul — arraste para ajustar a curva!'
          );
        };

        const onUp = () => commitPoint();
        const onWinUp = () => commitPoint();

        map.on('mousemove', onMove);
        map.on('mouseup', onUp);
        window.addEventListener('mouseup', onWinUp, { once: true });
      });

      // Pontos arrastáveis na linha azul (vértices intermediários + pontos criados + pontos médios, sem duplicar pinos de tulipa)
      const isNearAnyTulipa = (lat: number, lon: number) =>
        tulipas.some(
          (t) =>
            Number.isFinite(t.lat) &&
            Number.isFinite(t.lon) &&
            haversineMeters(lat, lon, t.lat, t.lon) < 18
        );

      const handleCandidates: Array<{
        kind: 'vertex' | 'midpoint';
        trackIdx: number;
        lat: number;
        lon: number;
      }> = [];
      const seenHandleIdx = new Set<number>();

      // Garante que todo ponto branco criado manualmente apareça para arrastar
      for (let i = 1; i < baseTrack.length - 1; i++) {
        const pt = baseTrack[i];
        const key = `${pt.lat.toFixed(5)},${pt.lon.toFixed(5)}`;
        if (pinnedHandleKeysRef.current.has(key) && !isNearAnyTulipa(pt.lat, pt.lon)) {
          seenHandleIdx.add(i);
          handleCandidates.push({ kind: 'vertex', trackIdx: i, lat: pt.lat, lon: pt.lon });
        }
      }

      const step = Math.max(1, Math.floor(baseTrack.length / 22));
      for (let i = 1; i < baseTrack.length - 1; i += step) {
        if (seenHandleIdx.has(i)) continue;
        const pt = baseTrack[i];
        if (!isNearAnyTulipa(pt.lat, pt.lon)) {
          seenHandleIdx.add(i);
          handleCandidates.push({ kind: 'vertex', trackIdx: i, lat: pt.lat, lon: pt.lon });
        }
      }
      if (handleCandidates.length < 18) {
        const midStep = Math.max(1, Math.floor((baseTrack.length - 1) / 14));
        for (let i = 0; i < baseTrack.length - 1; i += midStep) {
          const a = baseTrack[i];
          const b = baseTrack[i + 1];
          const midLat = Number(((a.lat + b.lat) / 2).toFixed(6));
          const midLon = Number(((a.lon + b.lon) / 2).toFixed(6));
          if (haversineMeters(a.lat, a.lon, b.lat, b.lon) >= 25 && !isNearAnyTulipa(midLat, midLon)) {
            handleCandidates.push({ kind: 'midpoint', trackIdx: i, lat: midLat, lon: midLon });
          }
        }
      }

      handleCandidates.forEach((h) => {
        const isMid = h.kind === 'midpoint';
        const handleIcon = L.divIcon({
          html: `<div style="width:${isMid ? 11 : 13}px;height:${isMid ? 11 : 13}px;border-radius:9999px;background:${isMid ? 'rgba(255,255,255,0.88)' : '#FFFFFF'};border:2.5px solid #0284C7;box-shadow:0 1px 4px rgba(0,0,0,0.65);cursor:grab;"></div>`,
          className: '',
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        const handleMarker = L.marker([h.lat, h.lon], {
          draggable: true,
          icon: handleIcon,
          zIndexOffset: 200,
        }).addTo(overlay);

        // Popup rápido no ponto branco: Converter em Tulipa / Referência ou Remover
        const whitePopup = document.createElement('div');
        whitePopup.style.cssText = 'font-family:sans-serif;min-width:195px;display:flex;flex-direction:column;gap:6px;padding:2px;';
        const whiteTitle = document.createElement('div');
        whiteTitle.style.cssText = 'font-size:11px;font-weight:800;color:#0f172a;';
        whiteTitle.textContent = 'Ponto Intermediário da Rota';
        whitePopup.appendChild(whiteTitle);

        const convertBtn = document.createElement('button');
        convertBtn.type = 'button';
        convertBtn.textContent = '📍 Converter em Tulipa / Referência';
        convertBtn.style.cssText =
          'width:100%;padding:7px 10px;border-radius:8px;border:none;background:#FBBF24;color:#090A0D;font-size:11px;font-weight:900;cursor:pointer;text-align:left;';
        convertBtn.onclick = (ev) => {
          ev.stopPropagation();
          handleMarker.closePopup();
          const fixedLat = Number(h.lat.toFixed(6));
          const fixedLon = Number(h.lon.toFixed(6));
          pinnedHandleKeysRef.current.delete(`${fixedLat.toFixed(5)},${fixedLon.toFixed(5)}`);
          setGpsRunning(false);
          setTapMapToPlace(true);
          setTappedCoord({ lat: fixedLat, lon: fixedLon });
          setEditingTulipaIdx(null);
          setShowComposerModal(true);
        };
        whitePopup.appendChild(convertBtn);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.textContent = '🗑️ Remover Ponto Branco';
        removeBtn.style.cssText =
          'width:100%;padding:6px 10px;border-radius:8px;border:1px solid #FECACA;background:#FEF2F2;color:#B91C1C;font-size:11px;font-weight:800;cursor:pointer;text-align:left;';
        removeBtn.onclick = (ev) => {
          ev.stopPropagation();
          handleMarker.closePopup();
          if (h.kind === 'vertex' && baseTrack.length > 2) {
            const oldPt = baseTrack[h.trackIdx];
            if (oldPt) {
              pinnedHandleKeysRef.current.delete(`${oldPt.lat.toFixed(5)},${oldPt.lon.toFixed(5)}`);
            }
            const nextTrack = baseTrack.filter((_, ti) => ti !== h.trackIdx);
            applyTrackReshapeAndCascade(
              nextTrack,
              tulipas,
              'Ponto branco removido · Traçado recalculado!'
            );
          } else {
            setSavedToast('Ponto intermediário dispensado.');
            window.setTimeout(() => setSavedToast(''), 1600);
          }
        };
        whitePopup.appendChild(removeBtn);

        handleMarker.bindPopup(whitePopup, { closeButton: true, minWidth: 200 });
        handleMarker.on('dragstart', () => {
          handleMarker.closePopup();
        });

        handleMarker.on('dragend', () => {
          const pos = handleMarker.getLatLng();
          const fixedLat = Number(pos.lat.toFixed(6));
          const fixedLon = Number(pos.lng.toFixed(6));
          if (h.kind === 'vertex') {
            const oldPt = baseTrack[h.trackIdx];
            if (oldPt) {
              pinnedHandleKeysRef.current.delete(`${oldPt.lat.toFixed(5)},${oldPt.lon.toFixed(5)}`);
            }
          }
          pinnedHandleKeysRef.current.add(`${fixedLat.toFixed(5)},${fixedLon.toFixed(5)}`);
          const nextTrack =
            h.kind === 'vertex'
              ? baseTrack.map((pt, ti) =>
                  ti === h.trackIdx ? { ...pt, lat: fixedLat, lon: fixedLon } : pt
                )
              : [
                  ...baseTrack.slice(0, h.trackIdx + 1),
                  { lat: fixedLat, lon: fixedLon, km: 0 },
                  ...baseTrack.slice(h.trackIdx + 1),
                ];
          applyTrackReshapeAndCascade(
            nextTrack,
            tulipas,
            'Traçado ajustado na linha azul · KM recalculado!'
          );
        });
      });
    }

    // Mapeia índice da tulipa -> número do PC
    const pcNumberByIndex = new Map<number, EventCheckPoint>();
    pcs.forEach((pc) => {
      if (typeof pc.sourceTulipaIndex === 'number') {
        pcNumberByIndex.set(pc.sourceTulipaIndex, pc);
      }
    });

    // Pinos numerados (1, 2, 3...) + Linha transversal vermelha nos PCs
    tulipas.forEach((t, idx) => {
      if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon) || (t.lat === 0 && t.lon === 0)) {
        return;
      }
      const pcInfo = pcNumberByIndex.get(idx);

      if (pcInfo) {
        const radius = pcInfo.radiusM > 0 ? pcInfo.radiusM : 15;
        L.circle([t.lat, t.lon], {
          radius,
          color: '#EF4444',
          weight: 1.5,
          fillColor: '#EF4444',
          fillOpacity: 0.14,
        }).addTo(overlay);

        const crossSeg = computeRoadNormalSegment(
          t.lat,
          t.lon,
          polyPoints,
          19,
          pcInfo.lineAngleDeg ?? t.pcLineAngleDeg ?? 0
        );
        L.polyline(crossSeg, {
          color: '#EF4444',
          weight: 5,
          opacity: 0.96,
        }).addTo(overlay);
      }

      const badgeTags: string[] = [];
      if (pcInfo) {
        badgeTags.push(
          `<span style="background:#DC2626;color:#FFFFFF;padding:1px 4px;border-radius:4px;font-size:8px;font-weight:900;border:1px solid #FFFFFF;">PC ${pcInfo.number}${t.isHiddenSecretPc ? '·SEC' : ''}</span>`
        );
      }
      if (t.resetsOdometer) {
        badgeTags.push(
          '<span style="background:#090A0D;color:#FFFFFF;padding:1px 4px;border-radius:4px;font-size:8px;font-weight:900;border:1px solid #FBBF24;">0.000</span>'
        );
      }
      if (t.isCalibrationMark) {
        badgeTags.push(
          '<span style="background:#090A0D;color:#FBBF24;padding:1px 4px;border-radius:4px;font-size:8px;font-weight:900;border:1px solid #FBBF24;">AFER</span>'
        );
      }
      const pinBg = pcInfo
        ? '#DC2626'
        : t.type === 'N'
          ? '#0EA5E9'
          : t.type === 'D'
            ? '#E5E7EB'
            : '#FBBF24';
      const pinColor = pcInfo || t.type === 'N' ? '#FFFFFF' : '#090A0D';

      const iconHtml = `
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
          <div style="display:flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:0 5px;border-radius:9999px;background:${pinBg};color:${pinColor};font-family:monospace;font-size:11px;font-weight:900;border:2px solid #090A0D;box-shadow:0 2px 6px rgba(0,0,0,0.7);">
            ${t.tulipa}
          </div>
          ${badgeTags.length > 0 ? `<div style="display:flex;gap:2px;white-space:nowrap;">${badgeTags.join('')}</div>` : ''}
        </div>
      `;

      const marker = L.marker([t.lat, t.lon], {
        draggable: true,
        zIndexOffset: 500,
        icon: L.divIcon({
          html: iconHtml,
          className: '',
          iconSize: [72, badgeTags.length > 0 ? 40 : 26],
          iconAnchor: [36, 13],
        }),
      }).addTo(overlay);

      if (pcInfo) {
        const currentAngle = pcInfo.lineAngleDeg ?? t.pcLineAngleDeg ?? 0;
        const pcPopup = document.createElement('div');
        pcPopup.style.cssText = 'font-family:sans-serif;font-size:12px;min-width:225px;color:#0f172a;';

        const headerEl = document.createElement('div');
        headerEl.style.cssText = 'font-weight:900;font-size:12px;margin-bottom:2px;';
        headerEl.textContent = `#${t.tulipa} · ${t.type || 'V'} ${t.section ?? 1} · PC ${pcInfo.number} (${t.totalKm.toFixed(3)} km)`;
        pcPopup.appendChild(headerEl);

        const notesEl = document.createElement('div');
        notesEl.style.cssText = 'font-size:11px;color:#475569;margin-bottom:3px;';
        notesEl.textContent = t.notes || 'Sem observação';
        pcPopup.appendChild(notesEl);

        const idealEl = document.createElement('div');
        idealEl.style.cssText = 'font-size:11px;font-weight:800;color:#DC2626;margin-bottom:6px;';
        idealEl.textContent = `Ideal PC: ${formatIdealSingleHourCentisMs(pcInfo.idealTimeMs)}${
          t.isHiddenSecretPc ? ' · PC SECRETO' : ''
        }`;
        pcPopup.appendChild(idealEl);

        const angleBox = document.createElement('div');
        angleBox.style.cssText =
          'border-top:1px solid #E2E8F0;padding-top:6px;display:flex;flex-direction:column;gap:4px;';

        const angleLabel = document.createElement('div');
        angleLabel.style.cssText = 'font-size:10px;font-weight:800;text-transform:uppercase;color:#334155;display:flex;justify-content:space-between;';
        angleLabel.innerHTML = `<span>Linha Vermelha</span><span style="font-family:monospace;color:#DC2626;">${currentAngle}°</span>`;
        angleBox.appendChild(angleLabel);

        const btnRow = document.createElement('div');
        btnRow.style.cssText = 'display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:3px;';

        const normalizeAngle = (deg: number): number => {
          let a = Math.round(deg);
          while (a > 90) a -= 180;
          while (a < -90) a += 180;
          return a;
        };

        const applyAngle = (nextAngle: number) => {
          reopenPcPopupIdxRef.current = idx;
          setTulipas((curr) =>
            curr.map((row, ri) => (ri === idx ? { ...row, pcLineAngleDeg: nextAngle } : row))
          );
        };

        const rotButtons: Array<{ label: string; onPick: () => void }> = [
          { label: '↺ -15°', onPick: () => applyAngle(normalizeAngle(currentAngle - 15)) },
          { label: '-5°', onPick: () => applyAngle(normalizeAngle(currentAngle - 5)) },
          { label: '+5°', onPick: () => applyAngle(normalizeAngle(currentAngle + 5)) },
          { label: '+15° ↻', onPick: () => applyAngle(normalizeAngle(currentAngle + 15)) },
          { label: '90°', onPick: () => applyAngle(currentAngle === 90 ? 0 : 90) },
        ];

        rotButtons.forEach((cfg) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = cfg.label;
          btn.style.cssText =
            'padding:5px 2px;border-radius:6px;border:1px solid #CBD5E1;background:#F8FAFC;color:#0F172A;font-family:monospace;font-size:10px;font-weight:900;cursor:pointer;white-space:nowrap;';
          btn.onclick = (ev) => {
            ev.stopPropagation();
            cfg.onPick();
          };
          btnRow.appendChild(btn);
        });

        angleBox.appendChild(btnRow);
        pcPopup.appendChild(angleBox);
        marker.bindPopup(pcPopup, { minWidth: 235 });
        if (reopenPcPopupIdxRef.current === idx) {
          reopenPcPopupIdxRef.current = null;
          marker.openPopup();
        }
      } else {
        marker.bindPopup(
          `<div style="font-family:sans-serif;font-size:12px;">
            <strong>#${t.tulipa} · ${t.type || 'V'} ${t.section ?? 1}</strong> (${t.totalKm.toFixed(3)} km)<br/>
            <span>${t.notes || 'Sem observação'}</span><br/>
            <small>Arraste o pino ou a linha azul na estrada para recalcular distâncias e tempos.</small>
          </div>`
        );
      }

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        handleDragTulipaPin(idx, pos.lat, pos.lng);
      });
    });

    if (tapMapToPlace && tappedCoord) {
      L.circleMarker([tappedCoord.lat, tappedCoord.lon], {
        radius: 9,
        color: '#F59E0B',
        weight: 3,
        fillColor: '#FEF08A',
        fillOpacity: 0.7,
      }).addTo(overlay);
    }
  }, [officialTrack, tulipas, pcs, tapMapToPlace, tappedCoord, speedMode]);

  const activeInsertCoord = tapMapToPlace && tappedCoord ? tappedCoord : lastCoord;

  const cursorProjection = useMemo(() => {
    if (!tapMapToPlace || !tappedCoord || gpsRunning) return null;
    const baseTrack =
      officialTrack.length >= 2
        ? officialTrack
        : tulipas
            .filter((t) => t.lat && t.lon)
            .map((t) => ({
              lat: t.lat,
              lon: t.lon,
              km: t.totalKm,
              speedKmh: (t.avgSpeedKmhA ?? t.avgSpeedKmh) ?? undefined,
            }));
    const proj = projectPointOntoTrack(baseTrack, tappedCoord.lat, tappedCoord.lon);
    if (!proj) return null;
    const isMidRouteInsertion =
      tulipas.length >= 2 &&
      proj.totalTrackKm > 0.03 &&
      proj.distM <= 250 &&
      proj.km < proj.totalTrackKm - 0.015;
    return {
      ...proj,
      isMidRouteInsertion,
    };
  }, [tapMapToPlace, tappedCoord, gpsRunning, officialTrack, tulipas]);

  const effectiveModalInsertKm = useMemo(() => {
    if (cursorProjection?.isMidRouteInsertion) {
      return cursorProjection.km;
    }
    if (tapMapToPlace && tappedCoord && !gpsRunning && tulipas.length > 0) {
      const prev = tulipas[tulipas.length - 1];
      const distKm = haversineMeters(prev.lat, prev.lon, tappedCoord.lat, tappedCoord.lon) / 1000;
      return Number((prev.totalKm + distKm).toFixed(3));
    }
    return Number(odoKm.toFixed(3));
  }, [cursorProjection, tapMapToPlace, tappedCoord, gpsRunning, tulipas, odoKm]);

  const effectivePrevTulipaForInsert = useMemo(() => {
    if (tulipas.length === 0) return null;
    if (cursorProjection?.isMidRouteInsertion) {
      let best: RoadbookTulipa = tulipas[0];
      for (const t of tulipas) {
        if (t.totalKm <= cursorProjection.km + 0.0005) {
          best = t;
        }
      }
      return best;
    }
    return tulipas[tulipas.length - 1];
  }, [tulipas, cursorProjection]);

  const insertQuickTulipa = (
    iconKind: TulipaIconKind,
    customSvg?: CustomTulipaVectorData,
    composition?: TulipaComposition,
    overrideMeta?: {
      notes?: string;
      type?: 'V' | 'D' | 'N';
      avgSpeedKmh?: number;
      avgSpeedKmhA?: number;
      avgSpeedKmhB?: number;
      avgSpeedKmhC?: number;
      neutralSec?: number;
      neutralSecA?: number;
      neutralSecB?: number;
      neutralSecC?: number;
      tdnMs?: number | null;
      tdnMsA?: number | null;
      tdnMsB?: number | null;
      tdnMsC?: number | null;
      resetsOdometer?: boolean;
      isCalibrationMark?: boolean;
      aferMode?: AferMode;
      raceMilestone?: RaceMilestoneKind;
      dangerLevel?: 0 | 1 | 2 | 3;
      isPc?: boolean;
      isHiddenSecretPc?: boolean;
      pcStageName?: string;
      pcRadiusM?: number;
      pcDiscardable?: boolean;
      pcLineAngleDeg?: number;
      totalKmOverride?: number;
    }
  ) => {
    const baseTrack = getBaseTrackForEdit();
    const lastExistingKm = tulipas.length > 0 ? tulipas[tulipas.length - 1].totalKm : 0;
    const proj =
      tapMapToPlace && tappedCoord && !gpsRunning && baseTrack.length >= 2
        ? projectPointOntoTrack(baseTrack, tappedCoord.lat, tappedCoord.lon)
        : null;

    const mapMidRoute =
      typeof overrideMeta?.totalKmOverride !== 'number' &&
      Boolean(proj) &&
      tulipas.length >= 2 &&
      (proj?.totalTrackKm ?? 0) > 0.03 &&
      (proj?.distM ?? Number.POSITIVE_INFINITY) <= 250 &&
      (proj?.km ?? 0) < (proj?.totalTrackKm ?? 0) - 0.015;

    const manualMidRoute =
      typeof overrideMeta?.totalKmOverride === 'number' &&
      tulipas.length >= 2 &&
      overrideMeta.totalKmOverride < lastExistingKm - 0.015;

    const isMidRoute = mapMidRoute || manualMidRoute;

    let targetKm = Number(odoKm.toFixed(3));
    let insertLat = activeInsertCoord.lat;
    let insertLon = activeInsertCoord.lon;
    let insertSegIdx = Math.max(0, baseTrack.length - 2);

    if (mapMidRoute && proj) {
      targetKm = proj.km;
      insertSegIdx = proj.segIdx;
      insertLat = proj.distM <= 45 ? proj.projLat : activeInsertCoord.lat;
      insertLon = proj.distM <= 45 ? proj.projLon : activeInsertCoord.lon;
    } else if (manualMidRoute && typeof overrideMeta?.totalKmOverride === 'number') {
      targetKm = Number(Math.max(0, overrideMeta.totalKmOverride).toFixed(3));
      if (tapMapToPlace && tappedCoord && proj && proj.distM <= 250) {
        insertSegIdx = proj.segIdx;
        insertLat = proj.distM <= 45 ? proj.projLat : tappedCoord.lat;
        insertLon = proj.distM <= 45 ? proj.projLon : tappedCoord.lon;
      } else if (baseTrack.length >= 2) {
        const interp = interpolateCoordAtKm(baseTrack, targetKm);
        if (interp) {
          insertLat = interp.lat;
          insertLon = interp.lon;
          insertSegIdx = interp.segIdx;
        }
      }
    } else if (typeof overrideMeta?.totalKmOverride === 'number') {
      targetKm = Number(Math.max(lastExistingKm, overrideMeta.totalKmOverride).toFixed(3));
      setOdoKm(targetKm);
    } else if (tapMapToPlace && tappedCoord && tulipas.length > 0 && !gpsRunning) {
      const lastRef = tulipas[tulipas.length - 1];
      const distKm = haversineMeters(lastRef.lat, lastRef.lon, tappedCoord.lat, tappedCoord.lon) / 1000;
      targetKm = Number((lastRef.totalKm + distKm).toFixed(3));
      setOdoKm(targetKm);
    }

    // Referência imediatamente anterior na ordem cronológica do KM
    let prev: RoadbookTulipa | undefined = tulipas[tulipas.length - 1];
    if (isMidRoute) {
      prev = tulipas[0];
      for (const item of tulipas) {
        if (item.totalKm <= targetKm + 0.0005) {
          prev = item;
        }
      }
    }

    const interKm = prev ? Number(Math.max(0, targetKm - prev.totalKm).toFixed(3)) : targetKm;
    const idealTimeMs = computeSurveyPcIdealTimeMs(tulipas, targetKm, 'A');
    const catalogMeta = TULIPA_CATALOG.find((c) => c.kind === iconKind);
    const effectiveType: 'V' | 'D' | 'N' =
      overrideMeta?.type ||
      (iconKind === 'neutral'
        ? 'N'
        : isMidRoute && prev && (prev.type === 'V' || prev.type === 'D')
          ? prev.type
          : tType);
    const effectiveAvgA =
      overrideMeta?.avgSpeedKmhA ??
      overrideMeta?.avgSpeedKmh ??
      (isMidRoute && prev?.avgSpeedKmhA ? prev.avgSpeedKmhA : prev?.avgSpeedKmh ?? tAvg);
    const effectiveAvgB =
      speedMode === 'single'
        ? effectiveAvgA
        : overrideMeta?.avgSpeedKmhB ?? (isMidRoute && prev?.avgSpeedKmhB ? prev.avgSpeedKmhB : tAvgB);
    const effectiveAvgC =
      speedMode === 'single'
        ? effectiveAvgA
        : overrideMeta?.avgSpeedKmhC ?? (isMidRoute && prev?.avgSpeedKmhC ? prev.avgSpeedKmhC : tAvgC);

    const effectiveNeuA = overrideMeta?.neutralSecA ?? overrideMeta?.neutralSec ?? tNeutralSec;
    const effectiveNeuB =
      speedMode === 'single'
        ? effectiveNeuA
        : overrideMeta?.neutralSecB ?? overrideMeta?.neutralSec ?? tNeutralSecB;
    const effectiveNeuC =
      speedMode === 'single'
        ? effectiveNeuA
        : overrideMeta?.neutralSecC ?? overrideMeta?.neutralSec ?? tNeutralSecC;

    const tdnMsA =
      overrideMeta?.tdnMsA !== undefined
        ? overrideMeta.tdnMsA
        : effectiveType === 'N'
          ? Math.max(0, Math.round(effectiveNeuA * 1000))
          : effectiveType === 'D'
            ? Math.max(0, Math.round(tDispMinA * 60_000))
            : null;
    const tdnMsB =
      overrideMeta?.tdnMsB !== undefined
        ? overrideMeta.tdnMsB
        : effectiveType === 'N'
          ? Math.max(0, Math.round(effectiveNeuB * 1000))
          : effectiveType === 'D'
            ? speedMode === 'single'
              ? tdnMsA
              : Math.max(0, Math.round(tDispMinB * 60_000))
            : null;
    const tdnMsC =
      overrideMeta?.tdnMsC !== undefined
        ? overrideMeta.tdnMsC
        : effectiveType === 'N'
          ? Math.max(0, Math.round(effectiveNeuC * 1000))
          : effectiveType === 'D'
            ? speedMode === 'single'
              ? tdnMsA
              : Math.max(0, Math.round(tDispMinC * 60_000))
            : null;

    const tentativeNum = tulipas.length + 1;
    const noteFinal =
      overrideMeta?.notes?.trim() ||
      tNote.trim() ||
      (overrideMeta?.isPc
        ? overrideMeta.isHiddenSecretPc
          ? `PC Secreto ${pcs.length + 1}`
          : `PC ${pcs.length + 1}`
        : `${catalogMeta?.label || 'Referência'} #${tentativeNum}`);

    const effAferMode =
      overrideMeta?.aferMode ??
      (overrideMeta?.isCalibrationMark ? (overrideMeta?.resetsOdometer ? 'end' : 'checkpoint') : 'none');

    const nextTulipa: RoadbookTulipa = {
      tulipa: tentativeNum,
      totalKm: targetKm,
      displayKm: targetKm,
      interKm,
      lat: insertLat,
      lon: insertLon,
      cap: null,
      idealTimeStr: formatIdealSingleHourCentisMs(idealTimeMs),
      idealTimeMs,
      type: effectiveType,
      section: prev?.section || 1,
      speedMode,
      avgSpeedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
      avgSpeedKmhA: effectiveType === 'N' ? 0 : effectiveAvgA,
      avgSpeedKmhB: effectiveType === 'N' ? 0 : effectiveAvgB,
      avgSpeedKmhC: effectiveType === 'N' ? 0 : effectiveAvgC,
      tdnMs: tdnMsA,
      tdnMsA,
      tdnMsB,
      tdnMsC,
      resetsOdometer:
        effAferMode === 'end' ? true : effAferMode === 'start' ? false : Boolean(overrideMeta?.resetsOdometer),
      isCalibrationMark: effAferMode !== 'none' || Boolean(overrideMeta?.isCalibrationMark),
      aferMode: effAferMode,
      raceMilestone: overrideMeta?.raceMilestone || 'none',
      dangerLevel: overrideMeta?.dangerLevel ?? 0,
      tulipaIcon: iconKind,
      customTulipaSvg: customSvg,
      tulipaComposition: composition || { baseSymbol: iconKind, stamps: [] },
      notes: noteFinal,
      isPc: Boolean(overrideMeta?.isPc),
      isHiddenSecretPc: Boolean(overrideMeta?.isPc && overrideMeta?.isHiddenSecretPc),
      pcStageName: overrideMeta?.pcStageName || prev?.pcStageName || availableStages[0] || DEFAULT_STAGE_FALLBACK,
      pcRadiusM: overrideMeta?.pcRadiusM || 15,
      pcDiscardable: Boolean(overrideMeta?.pcDiscardable),
      pcLineAngleDeg: overrideMeta?.pcLineAngleDeg ?? 0,
    };

    const mergedRaw = isMidRoute
      ? [...tulipas, nextTulipa].sort((a, b) => a.totalKm - b.totalKm)
      : [...tulipas, nextTulipa];
    const nextList = calculateRoadbookIdealTimes(mergedRaw, speedMode);
    setTulipas(nextList);

    if (isMidRoute) {
      // Insere vértice projetado no segmento existente SEM puxar o final da pista para trás
      const trackVertexLat = proj ? proj.projLat : insertLat;
      const trackVertexLon = proj ? proj.projLon : insertLon;
      const midInsertedTrack =
        baseTrack.length >= 2
          ? recalculateTrackDistances([
              ...baseTrack.slice(0, insertSegIdx + 1),
              {
                lat: trackVertexLat,
                lon: trackVertexLon,
                km: targetKm,
                speedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
              },
              ...baseTrack.slice(insertSegIdx + 1),
            ])
          : baseTrack;
      setOfficialTrack(midInsertedTrack);
      if (nextList.length > 0) {
        setOdoKm(nextList[nextList.length - 1].totalKm);
      }
      setTNote('');
      setSavedToast(
        overrideMeta?.isPc
          ? `PC inserido na rota em ${targetKm.toFixed(3)} km (ordem cronológica preservada)!`
          : `Ref inserida na rota em ${targetKm.toFixed(3)} km!`
      );
      window.setTimeout(() => setSavedToast(''), 2200);
      return;
    }

    const appendedTrack = recalculateTrackDistances([
      ...baseTrack,
      {
        lat: insertLat,
        lon: insertLon,
        km: targetKm,
        speedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
      },
    ]);
    setOfficialTrack(appendedTrack);
    setTNote('');
    setSavedToast(
      overrideMeta?.isPc
        ? `PC ${pcs.length + 1} inserido na Ref #${tentativeNum} (${targetKm.toFixed(3)} km)!`
        : `Ref #${tentativeNum} inserida em ${targetKm.toFixed(3)} km!`
    );
    window.setTimeout(() => setSavedToast(''), 1800);

    // Quando não estiver gravando por GPS contínuo, traça automaticamente pelas estradas reais (OSRM)
    if (!gpsRunning && prev && prev.lat && prev.lon) {
      const destCoord = { lat: insertLat, lon: insertLon };
      const reqId = ++routeSeqRef.current;
      void fetchOsrmRoadRoute(prev, destCoord).then((roadPts) => {
        if (routeSeqRef.current !== reqId || roadPts.length <= 2) return;
        const stitched = [
          ...baseTrack,
          ...roadPts.slice(1).map((pt) => ({
            lat: pt.lat,
            lon: pt.lon,
            speedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
          })),
        ];
        applyTrackReshapeAndCascade(stitched, nextList);
      });
    }
  };

  const handleAddPc = () => {
    const number = pcs.length + 1;
    insertQuickTulipa('straight', undefined, undefined, {
      type: tType === 'N' ? 'V' : tType,
      notes:
        tNote.trim() ||
        (pcSecretHidden ? `PC Secreto ${number} (${pcStage})` : `PC ${number} · ${pcStage}`),
      isPc: true,
      isHiddenSecretPc: pcSecretHidden,
      pcStageName: pcStage,
      pcRadiusM: Math.max(5, Math.min(200, pcRadius)),
      pcDiscardable,
      pcLineAngleDeg,
    });
    setShowPcModal(false);
    setPcSecretHidden(false);
    setPcLineAngleDeg(0);
  };

  const handleAddTeam = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeam.carNumber.trim() || !newTeam.pilotName.trim() || !newTeam.navigatorName.trim()) {
      return;
    }
    const cleanCar = newTeam.carNumber.trim();
    const created: TeamRegistration = {
      teamId: `PS-${cleanCar.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`,
      eventId: event.id,
      carNumber: cleanCar,
      category: newTeam.category,
      vehicle: newTeam.vehicle.trim() || undefined,
      pilotName: newTeam.pilotName.trim(),
      pilotEmail: newTeam.pilotEmail.trim().toLowerCase(),
      navigatorName: newTeam.navigatorName.trim(),
      navigatorEmail: newTeam.navigatorEmail.trim().toLowerCase(),
      startTime: newTeam.startTime.trim() || '09:00:00',
      registrationStatus: 'confirmed',
    };
    setTeams((curr) => [...curr, created]);
    setNewTeam((prev) => ({
      ...prev,
      carNumber: '',
      vehicle: '',
      pilotName: '',
      pilotEmail: '',
      navigatorName: '',
      navigatorEmail: '',
    }));
  };

  const buildUpdatedEvent = (): RallyEvent => {
    const syncedTulipas = calculateRoadbookIdealTimes(tulipas, speedMode);
    const totalKm =
      syncedTulipas.length > 0 ? syncedTulipas[syncedTulipas.length - 1].totalKm : odoKm;
    const roadbook: ParsedRoadbook = {
      id: event.roadbook?.id || `rb_${event.id}`,
      eventName: eventName.trim() || event.name,
      fileName: event.roadbook?.fileName || `${event.id}.nbp`,
      sourceFormat: 'SURVEY',
      speedMode,
      tulipas: syncedTulipas,
      countV: syncedTulipas.filter((t) => t.type === 'V').length,
      countD: syncedTulipas.filter((t) => t.type === 'D').length,
      countN: syncedTulipas.filter((t) => t.type === 'N').length,
      totalKm: Number(totalKm.toFixed(3)),
    };
    return {
      ...event,
      name: eventName.trim() || event.name,
      date: eventDate,
      location: eventLocation.trim() || event.location,
      createdByEmail: event.createdByEmail || creatorEmail,
      defaultSpeedMode: speedMode,
      roadbookId: roadbook.id,
      roadbook,
      officialTrack,
      pcs,
      teams,
      updatedAtIso: new Date().toISOString(),
    };
  };

  const handleExportOfficial = async (
    kind: 'roadbook' | 'startlist' | 'entrants' | 'results' | 'pitstop'
  ) => {
    setExportingKind(kind);
    try {
      const snapshot = buildUpdatedEvent();
      if (kind === 'roadbook') {
        await exportRoadbookOfficialPdf(snapshot, { speedMode });
        setSavedToast('PDF do Livro de Bordo Oficial gerado!');
      } else if (kind === 'startlist') {
        await exportStartListOfficialPdf(snapshot);
        setSavedToast('PDF da Lista de Largada Oficial gerado!');
      } else if (kind === 'entrants') {
        await exportEntrantsListOfficialPdf(snapshot);
        setSavedToast('PDF da Lista Geral de Inscritos gerado!');
      } else if (kind === 'results') {
        await exportResultsOfficialPdf(snapshot, dataloggers);
        setSavedToast('PDF da Classificação Oficial gerado!');
      } else {
        await exportPitstopEventPackage(snapshot);
        setSavedToast('Pacote Digital .pitstop exportado!');
      }
      window.setTimeout(() => setSavedToast(''), 2500);
    } finally {
      setExportingKind(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = buildUpdatedEvent();
      await onSaveEvent(updated);
      setSavedToast('Evento, mapa, planilha, PCs e duplas salvos!');
      window.setTimeout(() => setSavedToast(''), 2500);
    } finally {
      setSaving(false);
    }
  };

  const idealAtCursor = useMemo(
    () => formatIdealSingleHourCentisMs(computeSurveyPcIdealTimeMs(tulipas, odoKm)),
    [tulipas, odoKm]
  );

  const verifyTarget = isVerifyingRoadbook ? tulipas[verifyIdx] ?? null : null;
  const verifyMetrics = useMemo(() => {
    if (!verifyTarget) {
      return { odoDiffM: 0, geoDistM: null as number | null, signedDeltaM: 0, inWindow: false };
    }
    const odoDiffM = Math.round((odoKm - verifyTarget.totalKm) * 1000);
    const hasCoords = Boolean(verifyTarget.lat && verifyTarget.lon);
    const geoDistM = hasCoords
      ? Math.round(
          haversineMeters(lastCoord.lat, lastCoord.lon, verifyTarget.lat, verifyTarget.lon)
        )
      : null;

    if (odoDiffM >= -50 && odoDiffM <= 20) {
      return { odoDiffM, geoDistM, signedDeltaM: odoDiffM, inWindow: true };
    }
    if (geoDistM !== null && geoDistM <= 50) {
      const signed =
        odoKm >= verifyTarget.totalKm ? Math.min(20, geoDistM) : -Math.min(50, geoDistM);
      return { odoDiffM, geoDistM, signedDeltaM: signed, inWindow: true };
    }
    return { odoDiffM, geoDistM, signedDeltaM: odoDiffM, inWindow: false };
  }, [lastCoord.lat, lastCoord.lon, odoKm, verifyTarget]);

  const confirmVerifyTulipa = (targetIndex: number, deltaMeters: number) => {
    const target = tulipas[targetIndex];
    if (!target) return;
    const nowIso = new Date().toISOString();
    setTulipas((prev) =>
      prev.map((item, i) =>
        i === targetIndex
          ? { ...item, verifiedDeltaM: deltaMeters, verifiedAtIso: nowIso }
          : item
      )
    );
    playToneBeep(1180, 0.14, 0.28, 'triangle');
    setSavedToast(
      `Tulipa #${target.tulipa} conferida (${deltaMeters > 0 ? `+${deltaMeters}` : deltaMeters}m)`
    );
    window.setTimeout(() => setSavedToast(''), 2000);
    verifyClosestGeoMRef.current = null;
    setVerifyIdx((curr) => Math.min(Math.max(0, tulipas.length - 1), curr + 1));
  };

  useEffect(() => {
    if (!isVerifyingRoadbook || !verifyAutoLap || !gpsRunning || !verifyTarget) return;
    if (
      verifyTarget.verifiedDeltaM !== undefined &&
      verifyTarget.verifiedDeltaM !== null
    ) {
      return;
    }

    // 1) Cruzou 0m pelo odômetro dentro da janela [0..+20m]
    if (verifyMetrics.odoDiffM >= 0 && verifyMetrics.odoDiffM <= 20) {
      confirmVerifyTulipa(verifyIdx, verifyMetrics.odoDiffM);
      return;
    }

    // 2) Cruzou ponto de máxima aproximação GNSS dentro de 18m
    if (verifyMetrics.geoDistM !== null && verifyMetrics.geoDistM <= 25) {
      const prev = verifyClosestGeoMRef.current;
      if (!prev || prev.idx !== verifyIdx) {
        verifyClosestGeoMRef.current = { idx: verifyIdx, minGeoM: verifyMetrics.geoDistM };
      } else if (verifyMetrics.geoDistM < prev.minGeoM) {
        prev.minGeoM = verifyMetrics.geoDistM;
      } else if (prev.minGeoM <= 15 && verifyMetrics.geoDistM >= prev.minGeoM + 3) {
        confirmVerifyTulipa(verifyIdx, verifyMetrics.signedDeltaM);
      }
    }
  }, [gpsRunning, isVerifyingRoadbook, verifyAutoLap, verifyIdx, verifyMetrics, verifyTarget]);

  useEffect(() => {
    if (!isVerifyingRoadbook) return;
    const rowEl = verifyRowRefs.current.get(verifyIdx);
    rowEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [isVerifyingRoadbook, verifyIdx]);

  const verifiedCount = useMemo(
    () =>
      tulipas.filter(
        (t) => t.verifiedDeltaM !== undefined && t.verifiedDeltaM !== null
      ).length,
    [tulipas]
  );

  const toggleVerificationMode = () => {
    if (isVerifyingRoadbook) {
      setIsVerifyingRoadbook(false);
      verifyClosestGeoMRef.current = null;
      return;
    }
    setActiveSubTab('levantamento');
    const firstPending = tulipas.findIndex(
      (t) => t.verifiedDeltaM === undefined || t.verifiedDeltaM === null
    );
    const startIdx = firstPending >= 0 ? firstPending : 0;
    setVerifyIdx(startIdx);
    verifyClosestGeoMRef.current = null;
    setIsVerifyingRoadbook(true);
    setGpsRunning(true);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho Organizador */}
      <div className="shrink-0 px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)]">
        <div className="mx-auto w-full max-w-7xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Voltar
            </button>
            <div className="min-w-0">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                Levantamento de Pista · Regularidade
              </div>
              <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                {eventName}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={tulipas.length === 0}
              onClick={toggleVerificationMode}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold flex items-center gap-1 whitespace-nowrap border transition ${
                isVerifyingRoadbook
                  ? 'bg-amber-400 text-zinc-950 border-amber-300'
                  : 'bg-[var(--bg-elevated)] hover:border-emerald-400 text-emerald-300 border-emerald-500/40'
              } disabled:opacity-40`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isVerifyingRoadbook ? 'Sair Conferência' : 'Conferir Planilha'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-extrabold text-white flex items-center gap-1 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" /> Salvar
            </button>
            <button
              type="button"
              onClick={() => onTestInCockpit(buildUpdatedEvent())}
              className="min-h-[40px] px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-extrabold text-white flex items-center gap-1 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" /> Testar
            </button>
          </div>
        </div>
      </div>

      {savedToast && (
        <div className="shrink-0 bg-emerald-600/20 border-b border-emerald-500/40 px-3 py-1.5 text-xs font-bold text-emerald-300">
          <div className="mx-auto w-full max-w-7xl flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="truncate">{savedToast}</span>
          </div>
        </div>
      )}

      {/* Abas Levantamento | Duplas */}
      <div className="shrink-0 bg-[var(--bg-card)] border-b border-[var(--border-color)]">
        <div className="mx-auto w-full max-w-7xl grid grid-cols-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('levantamento')}
            className={`min-h-[42px] text-xs font-black uppercase tracking-wider border-b-2 ${
              activeSubTab === 'levantamento'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-[var(--text-secondary)]'
            }`}
          >
            Mapa & Livro de Bordo ({tulipas.length} · {pcs.length} PCs)
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('duplas')}
            className={`min-h-[42px] text-xs font-black uppercase tracking-wider border-b-2 flex items-center justify-center gap-1.5 ${
              activeSubTab === 'duplas'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-[var(--text-secondary)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" /> Duplas & PDFs ({teams.length})
          </button>
        </div>
      </div>

      {activeSubTab === 'levantamento' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Toggle Mobile: Mapa | Livro de Bordo */}
          <div className="md:hidden shrink-0 grid grid-cols-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)]">
            <button
              type="button"
              onClick={() => setMobilePane('map')}
              className={`min-h-[40px] text-[11px] font-black uppercase flex items-center justify-center gap-1.5 border-b-2 ${
                mobilePane === 'map'
                  ? 'border-sky-400 text-sky-400 bg-sky-500/10'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" /> Mapa Satélite
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('roadbook')}
              className={`min-h-[40px] text-[11px] font-black uppercase flex items-center justify-center gap-1.5 border-b-2 ${
                mobilePane === 'roadbook'
                  ? 'border-amber-400 text-amber-300 bg-amber-400/10'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Livro de Bordo ({tulipas.length})
            </button>
          </div>

          {/* Banner Ativo de Conferência de Planilha (-50m a +20m + AutoLap) */}
          {isVerifyingRoadbook && verifyTarget && (
            <div className="shrink-0 bg-emerald-950/85 border-b border-emerald-500/45 px-3 py-2 text-white">
              <div className="mx-auto w-full max-w-7xl flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        verifyClosestGeoMRef.current = null;
                        setVerifyIdx((i) => Math.max(0, i - 1));
                      }}
                      className="min-h-[34px] px-2 rounded-lg bg-black/40 border border-white/20 text-xs font-black"
                      title="Referência anterior"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        verifyClosestGeoMRef.current = null;
                        setVerifyIdx((i) => Math.min(Math.max(0, tulipas.length - 1), i + 1));
                      }}
                      className="min-h-[34px] px-2 rounded-lg bg-black/40 border border-white/20 text-xs font-black"
                      title="Próxima referência"
                    >
                      ›
                    </button>
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-zinc-950 font-mono text-[10px] font-black uppercase">
                        Conferindo #{verifyTarget.tulipa}
                      </span>
                      <span className="font-mono text-xs font-black text-amber-300 tabular-nums">
                        KM {verifyTarget.totalKm.toFixed(3)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-black tabular-nums ${
                          verifyMetrics.inWindow
                            ? 'bg-emerald-500 text-zinc-950 animate-pulse'
                            : 'bg-black/45 text-zinc-200 border border-white/15'
                        }`}
                      >
                        {verifyMetrics.signedDeltaM === 0
                          ? 'NO PONTO (0m)'
                          : verifyMetrics.signedDeltaM < 0
                            ? `${verifyMetrics.signedDeltaM}m (Faltam ${Math.abs(verifyMetrics.signedDeltaM)}m)`
                            : `+${verifyMetrics.signedDeltaM}m após`}
                      </span>
                    </div>
                    <div className="text-[11px] text-emerald-100/85 truncate">
                      {verifyTarget.notes || 'Sem observação'} · Conferidas: {verifiedCount}/{tulipas.length}
                      {verifyMetrics.geoDistM !== null ? ` · Dist GPS ${verifyMetrics.geoDistM}m` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      processorRef.current.setOdometerKm(verifyTarget.totalKm);
                      setOdoKm(verifyTarget.totalKm);
                      setSavedToast(`Odômetro sincronizado na #${verifyTarget.tulipa} (${verifyTarget.totalKm.toFixed(3)} km)`);
                      window.setTimeout(() => setSavedToast(''), 2000);
                    }}
                    className="min-h-[36px] px-2.5 rounded-xl bg-black/45 border border-white/20 text-[11px] font-bold text-white"
                    title="Ajustar odômetro do carro exatamente ao KM desta referência"
                  >
                    Sinc. Odo
                  </button>

                  <button
                    type="button"
                    onClick={() => setVerifyAutoLap((v) => !v)}
                    className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-black uppercase border ${
                      verifyAutoLap
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-black/45 text-zinc-200 border-white/20'
                    }`}
                  >
                    AutoLap: {verifyAutoLap ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={() => confirmVerifyTulipa(verifyIdx, verifyMetrics.signedDeltaM)}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-black uppercase shadow-md ${
                      verifyMetrics.inWindow
                        ? 'bg-emerald-400 text-zinc-950 ring-2 ring-white'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    Conferir ({verifyMetrics.signedDeltaM > 0 ? `+${verifyMetrics.signedDeltaM}` : verifyMetrics.signedDeltaM}m)
                  </button>

                  {verifiedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTulipas((prev) =>
                          prev.map((item) => ({
                            ...item,
                            verifiedDeltaM: null,
                            verifiedAtIso: undefined,
                          }))
                        )
                      }
                      className="min-h-[36px] px-2.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-[11px] font-bold text-rose-200"
                    >
                      Limpar
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Split-Screen Principal (Mapa à Esquerda | Livro de Bordo Vivo à Direita) */}
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1.15fr_0.85fr] overflow-hidden">
            {/* PAINEL ESQUERDO: Mapa Satélite Interativo */}
            <div
              className={`relative min-h-0 flex-col overflow-hidden border-r border-[var(--border-color)] ${
                mobilePane === 'map' ? 'flex' : 'hidden md:flex'
              }`}
            >
              <div ref={mapContainerRef} className="absolute inset-0 z-0 bg-[var(--bg-app)]" />

              {/* HUD Superior do Mapa */}
              <div className="relative z-10 p-2 pointer-events-none space-y-1.5">
                <div className="pointer-events-auto rounded-2xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] px-3 py-2 shadow-xl flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div>
                      <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        KM WGS-84 ({hzMode === 'external_10hz' ? '10Hz' : '1Hz'})
                      </div>
                      <div className="text-lg font-mono tabular-nums font-black text-[var(--text-primary)] leading-none">
                        {odoKm.toFixed(3)}{' '}
                        <span className="text-[11px] text-[var(--text-secondary)]">km</span>
                      </div>
                    </div>
                    <div className="h-6 w-px bg-[var(--border-color)]" />
                    <div>
                      <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        Vel.
                      </div>
                      <div className="text-base font-mono tabular-nums font-black text-amber-300 leading-none">
                        {Math.round(speedKmh)}{' '}
                        <span className="text-[10px] text-[var(--text-secondary)]">km/h</span>
                      </div>
                    </div>
                    <div className="hidden sm:block h-6 w-px bg-[var(--border-color)]" />
                    <div className="hidden sm:block">
                      <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        Ideal
                      </div>
                      <div className="text-xs font-mono tabular-nums font-bold text-emerald-300 leading-none">
                        {idealAtCursor}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setGpsRunning((r) => !r)}
                      className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-black uppercase flex items-center gap-1 ${
                        gpsRunning ? 'bg-amber-400 text-zinc-950' : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {gpsRunning ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      {gpsRunning ? 'Pausar' : 'GPS'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        processorRef.current.resetAll(0);
                        setOdoKm(0);
                      }}
                      className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]"
                      title="Zerar odômetro do GPS"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setMapStyle((s) => (s === 'satellite' ? 'streets' : 'satellite'))
                      }
                      className="min-h-[36px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1"
                    >
                      <Layers className="w-3.5 h-3.5 text-sky-400" />
                      <span className="hidden sm:inline">
                        {mapStyle === 'satellite' ? 'Satélite' : 'Ruas'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => mapRef.current?.zoomIn()}
                      className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]"
                      title="Aproximar mapa"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => mapRef.current?.zoomOut()}
                      className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]"
                      title="Afastar mapa"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFollow(true);
                        mapRef.current?.setView([lastCoord.lat, lastCoord.lon], 17, {
                          animate: true,
                        });
                      }}
                      className={`min-h-[36px] px-2 rounded-xl text-[11px] font-bold border ${
                        autoFollow
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                      title="Centralizar no carro"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTapMapToPlace((v) => !v)}
                  className={`pointer-events-auto min-h-[34px] px-3 rounded-xl text-[11px] font-bold border shadow-lg backdrop-blur-md flex items-center gap-1.5 max-w-full truncate ${
                    tapMapToPlace
                      ? 'bg-amber-400 text-zinc-950 border-amber-300'
                      : 'bg-[var(--bg-surface)]/90 text-[var(--text-primary)] border-[var(--border-color)]'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {tapMapToPlace
                      ? tappedCoord
                        ? `Marcando no mapa: ${tappedCoord.lat.toFixed(4)}, ${tappedCoord.lon.toFixed(4)}`
                        : 'Toque em qualquer ponto do mapa para inserir'
                      : 'Inserir pelo GPS · Ativar toque no mapa'}
                  </span>
                </button>
              </div>
            </div>

            {/* PAINEL DIREITO: Livro de Bordo Vivo em Tempo Real */}
            <div
              className={`min-h-0 flex-col bg-[var(--bg-app)] overflow-hidden ${
                mobilePane === 'roadbook' ? 'flex' : 'hidden md:flex'
              }`}
            >
              <div className="shrink-0 px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-300">
                  <BookOpen className="w-4 h-4" />
                  <span>Livro de Bordo & PCs</span>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: `Todas (${tulipas.length})` },
                      { id: 'pcs', label: `Só PCs (${pcs.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRoadbookFilter(tab.id)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase border ${
                        roadbookFilter === tab.id
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-color)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
                {(() => {
                  const pcByIdx = new Map<number, EventCheckPoint>();
                  pcs.forEach((pc) => {
                    if (typeof pc.sourceTulipaIndex === 'number') {
                      pcByIdx.set(pc.sourceTulipaIndex, pc);
                    }
                  });
                  const visibleEntries = tulipas
                    .map((t, idx) => ({ t, idx, pc: pcByIdx.get(idx) }))
                    .filter((entry) => (roadbookFilter === 'pcs' ? Boolean(entry.pc) : true));

                  if (visibleEntries.length === 0) {
                    return (
                      <div className="p-6 text-center text-xs text-[var(--text-secondary)] rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                        {roadbookFilter === 'pcs'
                          ? 'Nenhum PC marcado ainda. Use + PC ou marque "É Posto de Controle (PC)" dentro de qualquer referência.'
                          : 'Nenhuma referência inserida. Use os botões abaixo ou toque no mapa para montar a planilha.'}
                      </div>
                    );
                  }

                  return visibleEntries.map(({ t, idx, pc }) => {
                    const interVal = t.interKm ?? 0;
                    const displayTotalVal = t.displayKm ?? t.totalKm ?? 0;
                    const spdA = Math.round(t.avgSpeedKmhA ?? t.avgSpeedKmh ?? 0);
                    const spdB = Math.round(t.avgSpeedKmhB ?? t.avgSpeedKmh ?? 0);
                    const spdC = Math.round(t.avgSpeedKmhC ?? t.avgSpeedKmh ?? 0);
                    const tdnA = getTulipaTdnMsForTier(t, 'A');
                    const tdnB = getTulipaTdnMsForTier(t, 'B');
                    const tdnC = getTulipaTdnMsForTier(t, 'C');
                    const tA = formatIdealSingleHourCentisMs(t.idealTimeMsA ?? t.idealTimeMs ?? 0);
                    const tB = formatIdealSingleHourCentisMs(t.idealTimeMsB ?? t.idealTimeMs ?? 0);
                    const tC = formatIdealSingleHourCentisMs(t.idealTimeMsC ?? t.idealTimeMs ?? 0);

                    const isVerifyTargetRow = isVerifyingRoadbook && verifyIdx === idx;
                    const hasVerified =
                      t.verifiedDeltaM !== undefined && t.verifiedDeltaM !== null;
                    const vDelta = hasVerified ? Number(t.verifiedDeltaM) : 0;
                    const milestoneLabel = getRaceMilestoneLabel(t.raceMilestone);
                    const rowAferMode = resolveTulipaAferMode(t);
                    const aferBanner = getAferBannerLabel(rowAferMode);

                    return (
                      <div
                        key={`${t.tulipa}-${idx}`}
                        ref={(el) => {
                          if (el) verifyRowRefs.current.set(idx, el);
                          else verifyRowRefs.current.delete(idx);
                        }}
                        onClick={() => {
                          if (isVerifyingRoadbook) {
                            verifyClosestGeoMRef.current = null;
                            setVerifyIdx(idx);
                          }
                          setAutoFollow(false);
                          mapRef.current?.setView([t.lat, t.lon], 17, { animate: true });
                        }}
                        className={`rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border p-2 flex items-center gap-2.5 cursor-pointer transition ${
                          isVerifyTargetRow
                            ? 'border-emerald-400 ring-2 ring-emerald-400/70 bg-emerald-500/10'
                            : pc
                              ? 'border-rose-500/45'
                              : 'border-[var(--border-color)]'
                        }`}
                      >
                        {/* Coluna KM Parcial (topo) + KM Total Trecho (grande) + 0.000/AFER */}
                        <div className="w-16 shrink-0 flex flex-col items-center text-center border-r border-[var(--border-color)] pr-2">
                          <span className="text-[10px] font-mono tabular-nums font-bold text-[var(--text-secondary)]">
                            {interVal.toFixed(3)}
                          </span>
                          <span className="text-sm font-mono tabular-nums font-black text-[var(--text-primary)] leading-tight">
                            {displayTotalVal.toFixed(3)}
                          </span>
                          {t.resetsOdometer && (
                            <span className="mt-0.5 px-1 py-0.5 rounded bg-zinc-950 text-white border border-amber-400/60 font-mono text-[8px] font-black leading-none">
                              0.000
                            </span>
                          )}
                          {(rowAferMode !== 'none' || t.isCalibrationMark) && (
                            <span className="mt-0.5 px-1 py-0.5 rounded bg-zinc-950 text-amber-300 border border-amber-400/60 text-[8px] font-black leading-none">
                              AFER
                            </span>
                          )}
                        </div>

                        {/* Diagrama da Tulipa */}
                        <div className="shrink-0 relative">
                          <TulipaDiagram
                            icon={inferTulipaIconFromRow(t)}
                            customSvg={t.customTulipaSvg}
                            composition={t.tulipaComposition}
                            size={46}
                          />
                          <span className="absolute -bottom-1 -right-1 px-1 rounded bg-zinc-950 text-white font-mono text-[9px] font-black border border-white/25">
                            #{t.tulipa}
                          </span>
                        </div>

                        {/* Código Sequencial, PC, Médias/Tempos & Notas */}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          {(milestoneLabel || aferBanner) && (
                            <div className="flex flex-wrap gap-1">
                              {milestoneLabel && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 text-[9px] font-black uppercase">
                                  {milestoneLabel}
                                </span>
                              )}
                              {aferBanner && (
                                <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-amber-300 border border-amber-400/60 text-[9px] font-black uppercase">
                                  {aferBanner}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1">
                            {hasVerified && (
                              <span
                                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-black border ${
                                  Math.abs(vDelta) <= 5
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                                    : Math.abs(vDelta) <= 15
                                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                                      : 'bg-rose-500/20 text-rose-300 border-rose-500/50'
                                }`}
                              >
                                ✓ {vDelta > 0 ? `+${vDelta}` : vDelta}m
                              </span>
                            )}
                            {pc && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-mono text-[10px] font-black">
                                PC {pc.number}
                              </span>
                            )}
                            {pc && t.isHiddenSecretPc && (
                              <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-rose-300 border border-rose-500/60 text-[9px] font-black uppercase">
                                Secreto
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black ${
                                t.type === 'N'
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : t.type === 'D'
                                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-color)]'
                                    : 'bg-amber-400/20 text-amber-300'
                              }`}
                            >
                              {t.type || 'V'} {t.section ?? 1}
                            </span>
                            {t.type === 'N' ? (
                              <span className="text-[10px] font-mono font-bold text-sky-300">
                                {speedMode === 'abc' &&
                                (tdnA !== tdnB || tdnB !== tdnC)
                                  ? `${formatTdnDurationLabel(tdnA)}/${formatTdnDurationLabel(tdnB)}/${formatTdnDurationLabel(tdnC)}`
                                  : formatTdnDurationLabel(tdnA)}
                              </span>
                            ) : t.type === 'D' ? (
                              <span className="text-[10px] font-mono font-bold text-sky-300">
                                {tdnA && tdnA > 0
                                  ? speedMode === 'abc'
                                    ? `${formatTdnDurationLabel(tdnA)}/${formatTdnDurationLabel(tdnB)}/${formatTdnDurationLabel(tdnC)}`
                                    : formatTdnDurationLabel(tdnA)
                                  : speedMode === 'abc'
                                    ? `${spdA}/${spdB}/${spdC} km/h`
                                    : `${spdA} km/h`}
                              </span>
                            ) : speedMode === 'abc' ? (
                              <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)]">
                                {spdA}/{spdB}/{spdC} km/h
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)]">
                                {spdA} km/h
                              </span>
                            )}
                            {(t.dangerLevel || 0) > 0 && (
                              <DangerSkullsBadge level={t.dangerLevel} size={12} />
                            )}
                          </div>
                          <div className="text-[11px] font-semibold text-[var(--text-primary)] line-clamp-2 leading-snug">
                            {t.notes}
                          </div>
                          <div className="text-[9px] font-mono tabular-nums text-emerald-300/90 truncate">
                            {speedMode === 'abc' ? `A ${tA} · B ${tB} · C ${tC}` : `Tempo ${tA}`}
                          </div>
                          {pc && (
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-rose-300">
                              <span>
                                Ideal PC: {formatIdealSingleHourCentisMs(pc.idealTimeMs)} · {pc.stageName} · Raio {pc.radiusM}m
                              </span>
                              <div
                                className="flex items-center gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTulipas((curr) =>
                                      curr.map((row, ri) =>
                                        ri === idx
                                          ? { ...row, pcLineAngleDeg: ((row.pcLineAngleDeg ?? 0) - 15) }
                                          : row
                                      )
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[9px] font-black text-[var(--text-primary)] hover:border-rose-400"
                                  title="Girar linha vermelha do PC -15°"
                                >
                                  ↺ -15°
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTulipas((curr) =>
                                      curr.map((row, ri) =>
                                        ri === idx ? { ...row, pcLineAngleDeg: 0 } : row
                                      )
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[9px] font-bold text-amber-300"
                                  title="Resetar ângulo perpendicular (0°)"
                                >
                                  {pc.lineAngleDeg ?? 0}°
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTulipas((curr) =>
                                      curr.map((row, ri) =>
                                        ri === idx
                                          ? { ...row, pcLineAngleDeg: ((row.pcLineAngleDeg ?? 0) + 15) }
                                          : row
                                      )
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[9px] font-black text-[var(--text-primary)] hover:border-rose-400"
                                  title="Girar linha vermelha do PC +15°"
                                >
                                  ↻ +15°
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Ações Diretas: Editar / Excluir */}
                        <div
                          className="flex flex-col gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTulipaIdx(idx);
                              setShowComposerModal(true);
                            }}
                            className="p-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300"
                            title="Editar referência / PC"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTulipas((curr) =>
                                calculateRoadbookIdealTimes(
                                  curr.filter((_, i) => i !== idx),
                                  speedMode
                                )
                              )
                            }
                            className="p-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-400"
                            title="Excluir referência"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>

          {/* BARRA INFERIOR COMPACTA: 2 BOTÕES */}
          <div className="shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-color)] p-1.5 sm:p-2">
            <div className="mx-auto max-w-4xl grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTulipaIdx(null);
                  setShowComposerModal(true);
                }}
                className="py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-sm font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow active:scale-[0.99] transition"
              >
                <Plus className="w-4 h-4 shrink-0" /> + TULIPA / REF
              </button>

              <button
                type="button"
                onClick={() => {
                  setPcSecretHidden(true);
                  setShowPcModal(true);
                }}
                className="py-2.5 px-3 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-white text-sm font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow active:scale-[0.99] transition"
              >
                <Flag className="w-4 h-4 shrink-0" /> + PC SECRETO
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Aba Gestão de Duplas Inscritas por E-mail + Metadados + PDFs */
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          <div className="mx-auto w-full max-w-5xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)]">
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Nome do Evento
                </label>
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Data do Evento
                </label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Local / Cidade
                </label>
                <input
                  type="text"
                  value={eventLocation}
                  onChange={(e) => setEventLocation(e.target.value)}
                  placeholder="Ex: Erechim / RS"
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-black uppercase tracking-wider text-emerald-300">
                Exportar Documentos & Arquivos da Prova
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  disabled={exportingKind === 'roadbook'}
                  onClick={() => void handleExportOfficial('roadbook')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-amber-300 flex items-center justify-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                  <span>PDF Livro de Bordo</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'startlist'}
                  onClick={() => void handleExportOfficial('startlist')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                  <span>PDF Lista de Largada</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'entrants'}
                  onClick={() => void handleExportOfficial('entrants')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                  <span>PDF Lista Inscritos</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'results'}
                  onClick={() => void handleExportOfficial('results')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                  <span>PDF Resultados</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'pitstop'}
                  onClick={() => void handleExportOfficial('pitstop')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-[11px] font-black text-white flex items-center justify-center gap-1.5 col-span-2 sm:col-span-1"
                >
                  <Package className="w-3.5 h-3.5 shrink-0" />
                  <span>Exportar .pitstop</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={handleAddTeam}
              className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2"
            >
              <div className="text-xs font-black uppercase text-amber-300">
                + Cadastrar Dupla (Vínculo por E-mail)
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Nº Carro"
                  value={newTeam.carNumber}
                  onChange={(e) => setNewTeam({ ...newTeam, carNumber: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <select
                  value={newTeam.category}
                  onChange={(e) =>
                    setNewTeam({ ...newTeam, category: e.target.value as RallyCategory })
                  }
                  className="min-h-[38px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                >
                  {eventCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Largada HH:MM:SS"
                  value={newTeam.startTime}
                  onChange={(e) => setNewTeam({ ...newTeam, startTime: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                />
              </div>
              <input
                type="text"
                placeholder="Veículo (ex: Troller T4 3.2)"
                value={newTeam.vehicle}
                onChange={(e) => setNewTeam({ ...newTeam, vehicle: e.target.value })}
                className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Nome Piloto(a)"
                  value={newTeam.pilotName}
                  onChange={(e) => setNewTeam({ ...newTeam, pilotName: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <input
                  type="email"
                  placeholder="E-mail Piloto(a)"
                  value={newTeam.pilotEmail}
                  onChange={(e) => setNewTeam({ ...newTeam, pilotEmail: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  placeholder="Nome Navegador(a)"
                  value={newTeam.navigatorName}
                  onChange={(e) => setNewTeam({ ...newTeam, navigatorName: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <input
                  type="email"
                  placeholder="E-mail Navegador(a)"
                  value={newTeam.navigatorEmail}
                  onChange={(e) => setNewTeam({ ...newTeam, navigatorEmail: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[40px] rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase"
              >
                Adicionar Dupla ao Evento
              </button>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {teams.map((t) => (
                <div
                  key={t.teamId}
                  className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-black text-[var(--text-primary)]">
                      Nº {t.carNumber} · {t.category} · Largada {t.startTime}
                      {t.vehicle ? ` · ${t.vehicle}` : ''}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      Piloto: {t.pilotName} ({t.pilotEmail || 'sem e-mail'})
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      Nav: {t.navigatorName} ({t.navigatorEmail || 'sem e-mail'})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTeams((curr) => curr.filter((x) => x.teamId !== t.teamId))}
                    className="p-2 text-rose-400 hover:text-rose-300 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Compositor Interativo de Tulipas CBA */}
      <TulipaComposerModal
        open={showComposerModal}
        speedMode={speedMode}
        title={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]
            ? `Editar Tulipa #${tulipas[editingTulipaIdx].tulipa}`
            : `Compor Nova Tulipa #${tulipas.length + 1}`
        }
        initialComposition={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.tulipaComposition : undefined
        }
        initialIcon={
          editingTulipaIdx !== null
            ? inferTulipaIconFromRow(tulipas[editingTulipaIdx])
            : 'straight'
        }
        initialCustomSvg={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.customTulipaSvg : undefined
        }
        initialNotes={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.notes || '' : tNote
        }
        initialType={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.type || 'V' : tType
        }
        initialAvgSpeedKmh={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.avgSpeedKmh ?? tAvg : tAvg
        }
        initialAvgSpeedKmhA={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.avgSpeedKmhA ??
              tulipas[editingTulipaIdx]?.avgSpeedKmh ??
              tAvg
            : tAvg
        }
        initialAvgSpeedKmhB={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.avgSpeedKmhB ?? tAvgB : tAvgB
        }
        initialAvgSpeedKmhC={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.avgSpeedKmhC ?? tAvgC : tAvgC
        }
        initialNeutralSec={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'A') ?? 60_000) / 1000)
            : tNeutralSec
        }
        initialNeutralSecA={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'A') ?? 60_000) / 1000)
            : tNeutralSec
        }
        initialNeutralSecB={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'B') ?? 60_000) / 1000)
            : tNeutralSecB
        }
        initialNeutralSecC={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'C') ?? 60_000) / 1000)
            : tNeutralSecC
        }
        initialDispMinA={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'D'
            ? Number((((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'A') ?? 600_000) / 60_000)).toFixed(2))
            : tDispMinA
        }
        initialDispMinB={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'D'
            ? Number((((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'B') ?? 600_000) / 60_000)).toFixed(2))
            : tDispMinB
        }
        initialDispMinC={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'D'
            ? Number((((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'C') ?? 600_000) / 60_000)).toFixed(2))
            : tDispMinC
        }
        initialResetsOdometer={
          editingTulipaIdx !== null
            ? Boolean(tulipas[editingTulipaIdx]?.resetsOdometer)
            : false
        }
        initialIsCalibrationMark={
          editingTulipaIdx !== null
            ? Boolean(tulipas[editingTulipaIdx]?.isCalibrationMark)
            : false
        }
        initialAferMode={
          editingTulipaIdx !== null
            ? resolveTulipaAferMode(tulipas[editingTulipaIdx])
            : 'none'
        }
        initialRaceMilestone={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.raceMilestone || 'none'
            : 'none'
        }
        initialDangerLevel={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.dangerLevel ?? 0 : 0
        }
        initialIsPc={
          editingTulipaIdx !== null ? Boolean(tulipas[editingTulipaIdx]?.isPc) : false
        }
        initialIsHiddenSecretPc={
          editingTulipaIdx !== null ? Boolean(tulipas[editingTulipaIdx]?.isHiddenSecretPc) : false
        }
        initialPcStageName={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.pcStageName || availableStages[0] || DEFAULT_STAGE_FALLBACK
            : availableStages[0] || DEFAULT_STAGE_FALLBACK
        }
        initialPcRadiusM={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.pcRadiusM || 15 : 15
        }
        initialPcLineAngleDeg={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.pcLineAngleDeg ?? 0 : 0
        }
        enableDistanceEdit
        prevTotalKm={
          editingTulipaIdx !== null
            ? editingTulipaIdx > 0
              ? tulipas[editingTulipaIdx - 1]?.totalKm ?? 0
              : 0
            : effectivePrevTulipaForInsert?.totalKm ?? 0
        }
        initialTotalKm={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.totalKm ?? 0
            : effectiveModalInsertKm
        }
        initialInterKm={
          editingTulipaIdx !== null
            ? editingTulipaIdx > 0
              ? Number(
                  Math.max(
                    0,
                    (tulipas[editingTulipaIdx]?.totalKm ?? 0) -
                      (tulipas[editingTulipaIdx - 1]?.totalKm ?? 0)
                  ).toFixed(3)
                )
              : tulipas[editingTulipaIdx]?.totalKm ?? 0
            : effectivePrevTulipaForInsert
              ? Number(Math.max(0, effectiveModalInsertKm - effectivePrevTulipaForInsert.totalKm).toFixed(3))
              : effectiveModalInsertKm
        }
        availableStages={availableStages}
        onSave={(res) => {
          if (editingTulipaIdx !== null && tulipas[editingTulipaIdx]) {
            const targetIdx = editingTulipaIdx;
            const prevRowKm = targetIdx > 0 ? tulipas[targetIdx - 1]?.totalKm ?? 0 : 0;
            const oldTotalKm = tulipas[targetIdx].totalKm;
            const nextTotalKm =
              typeof res.totalKm === 'number'
                ? Number(Math.max(prevRowKm, res.totalKm).toFixed(3))
                : oldTotalKm;
            const deltaKm = Number((nextTotalKm - oldTotalKm).toFixed(3));

            setTulipas((curr) => {
              const updatedList = curr.map((item, i) => {
                if (i === targetIdx) {
                  return {
                    ...item,
                    tulipaIcon: res.tulipaIcon,
                    customTulipaSvg: res.customTulipaSvg,
                    tulipaComposition: res.tulipaComposition,
                    type: res.type,
                    speedMode,
                    totalKm: nextTotalKm,
                    interKm: Number(Math.max(0, nextTotalKm - prevRowKm).toFixed(3)),
                    avgSpeedKmh: res.type === 'N' ? 0 : res.avgSpeedKmh,
                    avgSpeedKmhA: res.type === 'N' ? 0 : res.avgSpeedKmhA,
                    avgSpeedKmhB: res.type === 'N' ? 0 : res.avgSpeedKmhB,
                    avgSpeedKmhC: res.type === 'N' ? 0 : res.avgSpeedKmhC,
                    tdnMs: res.tdnMs,
                    tdnMsA: res.tdnMsA,
                    tdnMsB: res.tdnMsB,
                    tdnMsC: res.tdnMsC,
                    resetsOdometer: res.resetsOdometer,
                    resetOdometer: res.resetsOdometer,
                    isCalibrationMark: res.isCalibrationMark,
                    aferMode: res.aferMode,
                    raceMilestone: res.raceMilestone,
                    dangerLevel: res.dangerLevel,
                    isPc: res.isPc,
                    isHiddenSecretPc: res.isPc ? res.isHiddenSecretPc : false,
                    pcStageName: res.pcStageName,
                    pcRadiusM: res.pcRadiusM,
                    pcLineAngleDeg: res.pcLineAngleDeg ?? 0,
                    notes: res.notes || item.notes,
                  };
                }
                if (i > targetIdx && deltaKm !== 0) {
                  const shifted = Number(Math.max(prevRowKm, item.totalKm + deltaKm).toFixed(3));
                  return {
                    ...item,
                    totalKm: shifted,
                  };
                }
                return item;
              });
              const cascaded = calculateRoadbookIdealTimes(updatedList, speedMode);
              if (deltaKm !== 0 && cascaded.length > 0) {
                setOdoKm(cascaded[cascaded.length - 1].totalKm);
              }
              return cascaded;
            });
            setSavedToast(`Tulipa #${tulipas[targetIdx].tulipa} atualizada!`);
            window.setTimeout(() => setSavedToast(''), 1800);
          } else {
            insertQuickTulipa(res.tulipaIcon, res.customTulipaSvg, res.tulipaComposition, {
              notes: res.notes,
              type: res.type,
              avgSpeedKmh: res.avgSpeedKmh,
              avgSpeedKmhA: res.avgSpeedKmhA,
              avgSpeedKmhB: res.avgSpeedKmhB,
              avgSpeedKmhC: res.avgSpeedKmhC,
              neutralSec: res.neutralSec,
              neutralSecA: res.neutralSecA,
              neutralSecB: res.neutralSecB,
              neutralSecC: res.neutralSecC,
              tdnMs: res.tdnMs,
              tdnMsA: res.tdnMsA,
              tdnMsB: res.tdnMsB,
              tdnMsC: res.tdnMsC,
              resetsOdometer: res.resetsOdometer,
              isCalibrationMark: res.isCalibrationMark,
              aferMode: res.aferMode,
              raceMilestone: res.raceMilestone,
              dangerLevel: res.dangerLevel,
              isPc: res.isPc,
              isHiddenSecretPc: res.isHiddenSecretPc,
              pcStageName: res.pcStageName,
              pcRadiusM: res.pcRadiusM,
              pcLineAngleDeg: res.pcLineAngleDeg,
              totalKmOverride: cursorProjection?.isMidRouteInsertion ? undefined : res.totalKm,
            });
          }
          setShowComposerModal(false);
          setEditingTulipaIdx(null);
        }}
        onClose={() => {
          setShowComposerModal(false);
          setEditingTulipaIdx(null);
        }}
      />

      {/* Modal + PC Unificado */}
      {showPcModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="w-full max-w-sm max-h-[92dvh] flex flex-col overflow-hidden bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl shadow-2xl">
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)]">
              <h4 className="text-sm font-black uppercase text-[var(--text-primary)] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-rose-400" /> Marcar PC {pcs.length + 1} na Planilha
              </h4>
              <button
                type="button"
                onClick={() => setShowPcModal(false)}
                className="p-2 text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              <div className="text-xs font-mono text-amber-300 bg-[var(--bg-card)] p-2.5 rounded-xl border border-[var(--border-color)]">
                KM: {effectiveModalInsertKm.toFixed(3)} · Tempo Ideal:{' '}
                {formatIdealSingleHourCentisMs(
                  computeSurveyPcIdealTimeMs(tulipas, effectiveModalInsertKm)
                )}
                {cursorProjection?.isMidRouteInsertion && (
                  <div className="text-[10px] font-sans font-bold text-emerald-400 mt-0.5">
                    ✓ Inserção cronológica no meio da rota (sem puxar o final)
                  </div>
                )}
                <div className="text-[10px] text-[var(--text-secondary)] mt-0.5">
                  Coord: {activeInsertCoord.lat.toFixed(5)}, {activeInsertCoord.lon.toFixed(5)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Etapa
                  </label>
                  <select
                    value={pcStage}
                    onChange={(e) => setPcStage(e.target.value)}
                    className="w-full min-h-[44px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  >
                    {availableStages.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Raio (metros)
                  </label>
                  <input
                    type="number"
                    value={pcRadius}
                    onChange={(e) => setPcRadius(Number(e.target.value) || 15)}
                    className="w-full min-h-[44px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                  <span>Ângulo da Linha Vermelha</span>
                  <span className="font-mono text-rose-300">{pcLineAngleDeg}°</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPcLineAngleDeg((d) => Math.max(-90, d - 15))}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-black"
                  >
                    -15°
                  </button>
                  <input
                    type="range"
                    min={-90}
                    max={90}
                    step={5}
                    value={pcLineAngleDeg}
                    onChange={(e) => setPcLineAngleDeg(Number(e.target.value))}
                    className="flex-1 accent-rose-500"
                  />
                  <button
                    type="button"
                    onClick={() => setPcLineAngleDeg((d) => Math.min(90, d + 15))}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-black"
                  >
                    +15°
                  </button>
                  <button
                    type="button"
                    onClick={() => setPcLineAngleDeg(0)}
                    className="min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-bold text-amber-300"
                  >
                    Auto
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] cursor-pointer">
                <span>Ocultar no Livro Impresso e Digital (PC Secreto)</span>
                <input
                  type="checkbox"
                  checked={pcSecretHidden}
                  onChange={(e) => setPcSecretHidden(e.target.checked)}
                  className="w-4 h-4 accent-red-500 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] cursor-pointer">
                <span>PC descartável</span>
                <input
                  type="checkbox"
                  checked={pcDiscardable}
                  onChange={(e) => setPcDiscardable(e.target.checked)}
                  className="w-4 h-4 accent-amber-400 shrink-0"
                />
              </label>
            </div>

            <div className="shrink-0 px-4 py-3 border-t border-[var(--border-color)]">
              <button
                type="button"
                onClick={handleAddPc}
                className="w-full min-h-[46px] rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white"
              >
                Gravar PC {pcs.length + 1} na Planilha
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
