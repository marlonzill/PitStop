import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Box,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  Download,
  Flag,
  Folder,
  Gauge,
  Layers,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Mountain,
  Navigation,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  Satellite,
  Settings2,
  ShieldAlert,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { useNavSettings } from '../utils/navSettings';
import type { GeoWaypoint } from '../utils/geoKmlParser';
import {
  areTracksMatchingFingerprintOrNameDist,
  bearingBetweenDeg,
  createGpsKalmanProcessor,
  dedupeTracksByFingerprint,
  ensureAutoTrapsFromBaseTrace,
  formatImportedTrackNamesList,
  generateTrackFingerprint,
  getCapacitorGpsWatchOptions,
  haversineMetersVel,
  parseTrackFileToGeoResult,
  WEB_GPS_WATCH_OPTIONS,
  type ParsedGeoImportResult,
  type VelocitySample,
  type VelocityTrack,
  type VelocityTrap,
} from '../utils/velocityEngine';
import { loadVelocityDatabase, persistVelocityTracks } from '../utils/velocityStorage';
import { idbKvDelete, idbKvGet, idbKvSet } from '../utils/idbCache';
import { VelocityMapboxView, type MapPolylineLayer } from './VelocityMapboxView';
import { uploadAllTracksToCloud } from '../services/cloudTracksService';

const VirtualRecce3D = lazy(() =>
  import('./VirtualRecce3D').then((m) => ({ default: m.VirtualRecce3D }))
);
const RallyOverviewMapModal = lazy(() =>
  import('./RallyOverviewMapModal').then((m) => ({ default: m.RallyOverviewMapModal }))
);
import {
  computeOsrmGuidanceFromRoute,
  downloadRallyOfflineBundle,
  fetchAndCacheLiveOsrmRoute,
  findBestCachedTransitRoute,
  findNearestOfflineRouteEntry,
  formatBytesCompact,
  loadOfflineRallyPacks,
  OFFLINE_MAPS_UPDATED_EVENT,
  type CachedTransitLane,
  type CachedTransitRoute,
  type OfflineDownloadProgress,
  type OfflineRallyPackMeta,
} from '../utils/offlineMapsService';

type DriveMode = 'gps' | 'simulator';

type ManeuverKind =
  | 'straight'
  | 'slight-left'
  | 'left'
  | 'slight-right'
  | 'right'
  | 'roundabout'
  | 'uturn'
  | 'finish';

interface WazeGuidance {
  kind: ManeuverKind;
  instruction: string;
  targetLabel: string;
  distToManeuverM: number;
  remainingTotalKm: number;
  progressPct: number;
  closestIdx: number;
}

interface ReccePrefs {
  enabled: boolean;
  speedLimitKmh: number;
  warningMarginKmh: number;
  soundEnabled: boolean;
}

const RECCE_PREFS_KEY = 'pitstop_recce_speed_prefs_v1';
const SURVEY_GEO_STORAGE_KEY = 'pitstop_survey_imported_geo_v1';

interface StoredSurveyGeo {
  geo: ParsedGeoImportResult;
  selectedTrackIdx: number;
}

function sanitizeStoredSurveyGeo(parsed: Partial<StoredSurveyGeo> | null | undefined): StoredSurveyGeo | null {
  if (
    !parsed?.geo ||
    !Array.isArray(parsed.geo.tracks) ||
    !Array.isArray(parsed.geo.waypoints)
  ) {
    return null;
  }
  const maxIdx = Math.max(0, parsed.geo.tracks.length - 1);
  const idx =
    typeof parsed.selectedTrackIdx === 'number' && parsed.selectedTrackIdx >= 0
      ? Math.min(maxIdx, Math.floor(parsed.selectedTrackIdx))
      : 0;
  return { geo: parsed.geo, selectedTrackIdx: idx };
}

const DEFAULT_RECCE_PREFS: ReccePrefs = {
  enabled: true,
  speedLimitKmh: 60,
  warningMarginKmh: 5,
  soundEnabled: true,
};

function loadReccePrefs(): ReccePrefs {
  try {
    const raw = localStorage.getItem(RECCE_PREFS_KEY);
    if (!raw) return DEFAULT_RECCE_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReccePrefs>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      speedLimitKmh:
        typeof parsed.speedLimitKmh === 'number' && parsed.speedLimitKmh >= 10
          ? Math.min(200, Math.round(parsed.speedLimitKmh))
          : 60,
      warningMarginKmh:
        typeof parsed.warningMarginKmh === 'number' && parsed.warningMarginKmh >= 1
          ? Math.min(30, Math.round(parsed.warningMarginKmh))
          : 5,
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
    };
  } catch {
    return DEFAULT_RECCE_PREFS;
  }
}

let sharedRecceAudioCtx: AudioContext | null = null;

function getRecceAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedRecceAudioCtx && sharedRecceAudioCtx.state !== 'closed') {
    if (sharedRecceAudioCtx.state === 'suspended') {
      sharedRecceAudioCtx.resume().catch(() => {});
    }
    return sharedRecceAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  sharedRecceAudioCtx = new AudioCtx();
  return sharedRecceAudioCtx;
}

function playRecceAlertTone(level: 'warning' | 'over') {
  try {
    const ctx = getRecceAudioContext();
    if (!ctx) return;

    const triggerPulse = (freq: number, startOffset: number, dur: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = level === 'over' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + dur + 0.02);
    };

    if (level === 'over') {
      triggerPulse(1320, 0, 0.14, 0.22);
      triggerPulse(980, 0.16, 0.14, 0.22);
    } else {
      triggerPulse(880, 0, 0.12, 0.14);
    }
  } catch {
    // Ignore audio context restriction
  }
}

function formatClockTime(tsMs: number): string {
  const d = new Date(tsMs);
  return [
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join(':');
}

const SurveyClockBadge: React.FC<{ clockOffsetMs: number }> = ({ clockOffsetMs }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="font-mono text-xs font-bold text-[var(--ps-muted)] tabular-nums">
      <Satellite className="mr-1 inline h-3.5 w-3.5 text-emerald-500" />
      {formatClockTime(nowMs + clockOffsetMs)}
    </span>
  );
};

function signedAngleDiffDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function classifyTurn(signedDeg: number): { kind: ManeuverKind; label: string } {
  const abs = Math.abs(signedDeg);
  if (abs >= 135) return { kind: 'uturn', label: 'Faça o retorno' };
  if (signedDeg <= -30) return { kind: 'left', label: 'Vire à esquerda' };
  if (signedDeg < -12) return { kind: 'slight-left', label: 'Mantenha à esquerda' };
  if (signedDeg >= 30) return { kind: 'right', label: 'Vire à direita' };
  if (signedDeg > 12) return { kind: 'slight-right', label: 'Mantenha à direita' };
  return { kind: 'straight', label: 'Siga em frente' };
}

function renderManeuverIcon(
  kind: ManeuverKind,
  sizeClass = 'h-5 w-5 text-white shrink-0',
  exitNumber?: number
) {
  switch (kind) {
    case 'left':
      return <CornerUpLeft className={sizeClass} />;
    case 'slight-left':
      return <ArrowUpLeft className={sizeClass} />;
    case 'right':
      return <CornerUpRight className={sizeClass} />;
    case 'slight-right':
      return <ArrowUpRight className={sizeClass} />;
    case 'roundabout':
      return (
        <span className={`relative inline-flex items-center justify-center shrink-0 ${sizeClass}`}>
          <RotateCw className="h-full w-full" />
          {typeof exitNumber === 'number' && exitNumber > 0 && (
            <span className="absolute inset-0 flex items-center justify-center font-mono text-[11px] font-black leading-none">
              {exitNumber}
            </span>
          )}
        </span>
      );
    case 'uturn':
      return <RotateCcw className={sizeClass} />;
    case 'finish':
      return <Flag className={sizeClass} />;
    default:
      return <ArrowUp className={sizeClass} />;
  }
}

function renderLaneIndicationArrow(indication: string, isValid: boolean) {
  const cls = `h-4 w-4 ${isValid ? 'text-white stroke-[2.75]' : 'text-white/30 stroke-[2]'}`;
  if (indication.includes('uturn')) return <RotateCcw className={cls} />;
  if (indication === 'sharp left' || indication === 'left') return <CornerUpLeft className={cls} />;
  if (indication === 'slight left') return <ArrowUpLeft className={cls} />;
  if (indication === 'sharp right' || indication === 'right') return <CornerUpRight className={cls} />;
  if (indication === 'slight right') return <ArrowUpRight className={cls} />;
  return <ArrowUp className={cls} />;
}

function buildDisplayLanes(
  nextKind: ManeuverKind,
  rawLanes?: CachedTransitLane[]
): CachedTransitLane[] {
  if (rawLanes && rawLanes.length > 0) return rawLanes;
  if (nextKind === 'left') {
    return [
      { indications: ['left'], valid: true },
      { indications: ['straight'], valid: false },
    ];
  }
  if (nextKind === 'slight-left') {
    return [
      { indications: ['slight left'], valid: true },
      { indications: ['straight'], valid: false },
    ];
  }
  if (nextKind === 'right') {
    return [
      { indications: ['straight'], valid: false },
      { indications: ['right'], valid: true },
    ];
  }
  if (nextKind === 'slight-right') {
    return [
      { indications: ['straight'], valid: false },
      { indications: ['slight right'], valid: true },
    ];
  }
  if (nextKind === 'uturn') {
    return [
      { indications: ['uturn'], valid: true },
      { indications: ['straight'], valid: false },
    ];
  }
  if (nextKind === 'roundabout') {
    return [
      { indications: ['left'], valid: false },
      { indications: ['straight'], valid: true },
      { indications: ['right'], valid: true },
    ];
  }
  return [];
}

interface SurveyGaugeVisibility {
  total: boolean;
  trip: boolean;
  speed: boolean;
  avgSpeed: boolean;
  maxSpeed: boolean;
  officialClock: boolean;
  altitude: boolean;
  gpsAccuracy: boolean;
  heading: boolean;
}

const SURVEY_GAUGE_PREFS_KEY = 'pitstop_survey_gauge_visibility_v1';

const DEFAULT_SURVEY_GAUGE_VISIBILITY: SurveyGaugeVisibility = {
  total: true,
  trip: true,
  speed: true,
  avgSpeed: true,
  maxSpeed: true,
  officialClock: true,
  altitude: true,
  gpsAccuracy: true,
  heading: true,
};

function loadSurveyGaugePrefs(): SurveyGaugeVisibility {
  try {
    const raw = localStorage.getItem(SURVEY_GAUGE_PREFS_KEY);
    if (!raw) return DEFAULT_SURVEY_GAUGE_VISIBILITY;
    return { ...DEFAULT_SURVEY_GAUGE_VISIBILITY, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SURVEY_GAUGE_VISIBILITY;
  }
}

const SurveyOfficialClockCard: React.FC<{ clockOffsetMs: number }> = ({ clockOffsetMs }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3 text-center">
      <p className="text-[10px] font-bold tracking-[0.02em] text-[var(--ps-muted)] uppercase leading-tight whitespace-nowrap">
        Horário Oficial (CH)
      </p>
      <p className="mt-1 font-mono text-[clamp(1.25rem,5.4vw,1.85rem)] leading-none font-black text-[var(--ps-emerald)] tabular-nums">
        {formatClockTime(nowMs + clockOffsetMs)}
      </p>
      <p className="mt-1 inline-flex items-center justify-center gap-1 font-mono text-[10px] text-[var(--ps-muted)]">
        <Clock className="h-3 w-3 text-[var(--ps-emerald)]" />
        <span>GPS SYNC</span>
      </p>
    </div>
  );
};

const SurveyFullscreenClockPill: React.FC<{ clockOffsetMs: number }> = ({ clockOffsetMs }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-2.5 py-1 text-white shadow-lg backdrop-blur-sm">
      <Clock className="h-3 w-3 shrink-0 text-[#6EE7B7]" />
      <span className="text-[9px] font-bold tracking-wider text-white/80 uppercase">
        Horário Oficial (CH)
      </span>
      <span className="font-mono text-xs font-black text-[#6EE7B7] tabular-nums">
        {formatClockTime(nowMs + clockOffsetMs)}
      </span>
    </div>
  );
};

interface SurveyCockpitProps {
  isActive?: boolean;
  externalTracks?: VelocityTrack[];
  externalWaypoints?: GeoWaypoint[];
  initialSelectedTrackId?: string;
  initialTransitTargetKey?: string;
  forceOpenNavToken?: number;
  onTracksUpdated?: () => void;
  onBack?: () => void;
}

type TransitTargetPointMode = 'free' | 'start' | 'finish' | 'custom-point';

const RECCE_3D_ENABLED = false;

export const SurveyCockpit: React.FC<SurveyCockpitProps> = ({
  isActive = true,
  externalTracks,
  externalWaypoints,
  initialSelectedTrackId,
  initialTransitTargetKey,
  forceOpenNavToken,
  onTracksUpdated,
  onBack,
}) => {
  const [settings] = useNavSettings();
  const [surveySubTab, setSurveySubTab] = useState<'survey' | 'recce3d'>('survey');
  const [standaloneTracks, setStandaloneTracks] = useState<VelocityTrack[]>([]);
  const [source, setSource] = useState<DriveMode>('gps');
  const [totalKm, setTotalKm] = useState(0);
  const [tripKm, setTripKm] = useState(0);
  const [regressive, setRegressive] = useState(false);
  const [targetKm, setTargetKm] = useState(10.0);
  const [speedKmh, setSpeedKmh] = useState(0);
  const [avgSpeedKmh, setAvgSpeedKmh] = useState(0);
  const [maxSpeedKmh, setMaxSpeedKmh] = useState(0);
  const [simSpeedKmh, setSimSpeedKmh] = useState(50);
  const [simRunning, setSimRunning] = useState(false);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [isCounting, setIsCounting] = useState(true);
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetInput, setTargetInput] = useState('10.00');
  const [editingTotalOdo, setEditingTotalOdo] = useState(false);
  const [totalOdoInput, setTotalOdoInput] = useState('0');
  const [editingTripOdo, setEditingTripOdo] = useState(false);
  const [tripOdoInput, setTripOdoInput] = useState('0');
  const [odoEditUnit, setOdoEditUnit] = useState<'m' | 'km'>('m');
  const [showMapTripEditModal, setShowMapTripEditModal] = useState(false);
  const [mapTripEditInput, setMapTripEditInput] = useState('0,00');
  const [showSecondaryDrawer, setShowSecondaryDrawer] = useState(false);

  // Limite de Velocidade configurável com alerta visual e sonoro
  const [reccePrefs, setReccePrefs] = useState<ReccePrefs>(() => loadReccePrefs());
  const [recceOverCount, setRecceOverCount] = useState(0);
  const [reccePeakSpeedKmh, setReccePeakSpeedKmh] = useState(0);
  const lastRecceAlertTsRef = useRef<number>(0);
  const wasOverLimitRef = useRef<boolean>(false);

  // KML / KMZ & Waze Navigation State (persistido no IndexedDB)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importedGeo, setImportedGeo] = useState<ParsedGeoImportResult | null>(null);
  const [surveyGeoHydrated, setSurveyGeoHydrated] = useState(false);
  const [selectedTrackIdOverride, setSelectedTrackIdOverride] = useState<string | null>(
    initialSelectedTrackId ?? null
  );
  const [selectedTrackIdx, setSelectedTrackIdx] = useState<number>(0);
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null);
  const [targetPointMode, setTargetPointMode] = useState<TransitTargetPointMode>('free');
  const [customMapPoint, setCustomMapPoint] = useState<{
    lat: number;
    lon: number;
    label: string;
  } | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [wazeNavActive, setWazeNavActive] = useState(false);
  const [navSpeedFullscreen, setNavSpeedFullscreen] = useState(false);
  const [wazeVoiceEnabled, setWazeVoiceEnabled] = useState(true);
  const [drivingMapTheme, setDrivingMapTheme] = useState<'satellite' | 'dark' | 'light'>('dark');
  const [drivingHeadingUp, setDrivingHeadingUp] = useState(true);
  const [drivingMapUserPaused, setDrivingMapUserPaused] = useState(false);
  const [drivingRecenterTick, setDrivingRecenterTick] = useState(0);
  const [showDrivingSpeedLimitPopover, setShowDrivingSpeedLimitPopover] = useState(false);
  const [drivingClockNowMs, setDrivingClockNowMs] = useState(() => Date.now());
  const [showRallyOverviewModal, setShowRallyOverviewModal] = useState(false);
  const [currentPos, setCurrentPos] = useState<{ lat: number; lon: number } | null>(null);
  const [headingDeg, setHeadingDeg] = useState<number | null>(null);
  const [altitudeM, setAltitudeM] = useState<number | null>(null);
  const [showGaugeConfig, setShowGaugeConfig] = useState(false);
  const [gaugeVisibility, setGaugeVisibility] = useState<SurveyGaugeVisibility>(() =>
    loadSurveyGaugePrefs()
  );

  const kalmanRef = useRef(createGpsKalmanProcessor());
  const isCountingRef = useRef(isCounting);
  isCountingRef.current = isCounting;
  const simProgressKmRef = useRef(0);
  const lastSpokenStepKeyRef = useRef<string>('');
  const calFactorRef = useRef(settings.calibrationPct / 100);
  calFactorRef.current = settings.calibrationPct / 100;
  const avgSpeedSumRef = useRef(0);
  const avgSpeedCountRef = useRef(0);
  const totalKmRef = useRef(0);
  const tripKmRef = useRef(0);
  totalKmRef.current = totalKm;
  tripKmRef.current = tripKm;
  const speedKmhRef = useRef(0);
  speedKmhRef.current = speedKmh;
  const lastClosestRouteIdxRef = useRef<number>(-1);
  const lastClosestRouteTrackIdRef = useRef<string>('');

  // Mapas Offline + Rotas de Deslocamento OSRM pré-salvas
  const [offlinePacks, setOfflinePacks] = useState<OfflineRallyPackMeta[]>(() =>
    loadOfflineRallyPacks()
  );
  const [offlineDownloading, setOfflineDownloading] = useState(false);
  const [offlineProg, setOfflineProg] = useState<OfflineDownloadProgress | null>(null);
  const offlineAbortRef = useRef<AbortController | null>(null);
  const [activeOsrmRoute, setActiveOsrmRoute] = useState<CachedTransitRoute | null>(null);
  const [isRecalculatingRoute, setIsRecalculatingRoute] = useState(false);
  const lastOsrmFetchKeyRef = useRef<string>('');
  const lastRecalcAtMsRef = useRef<number>(0);

  useEffect(() => {
    if (!navSpeedFullscreen) return;
    setDrivingClockNowMs(Date.now());
    const id = window.setInterval(() => setDrivingClockNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [navSpeedFullscreen]);

  useEffect(() => {
    const syncPacks = () => setOfflinePacks(loadOfflineRallyPacks());
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener(OFFLINE_MAPS_UPDATED_EVENT, syncPacks);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener(OFFLINE_MAPS_UPDATED_EVENT, syncPacks);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    if (externalTracks) return;
    let alive = true;
    loadVelocityDatabase()
      .then(({ tracks }) => {
        if (alive) setStandaloneTracks(tracks);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [externalTracks]);

  useEffect(() => {
    if (!forceOpenNavToken) return;
    setSurveySubTab('survey');
    setTargetPointMode('start');
    if (initialTransitTargetKey?.startsWith('wp:')) {
      setSelectedPoiId(initialTransitTargetKey.slice(3));
    } else if (initialTransitTargetKey?.startsWith('ss:')) {
      setSelectedPoiId(null);
      setSelectedTrackIdOverride(initialTransitTargetKey.slice(3));
    } else if (initialSelectedTrackId) {
      setSelectedPoiId(null);
      setSelectedTrackIdOverride(initialSelectedTrackId);
    }
    setWazeNavActive(true);
    setNavSpeedFullscreen(true);
  }, [forceOpenNavToken, initialTransitTargetKey, initialSelectedTrackId]);

  useEffect(() => {
    try {
      localStorage.setItem(RECCE_PREFS_KEY, JSON.stringify(reccePrefs));
    } catch {
      // ignore storage errors
    }
  }, [reccePrefs]);

  useEffect(() => {
    try {
      localStorage.setItem(SURVEY_GAUGE_PREFS_KEY, JSON.stringify(gaugeVisibility));
    } catch {
      // ignore storage errors
    }
  }, [gaugeVisibility]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let saved = sanitizeStoredSurveyGeo(await idbKvGet<StoredSurveyGeo>(SURVEY_GEO_STORAGE_KEY));
        if (!saved && typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(SURVEY_GEO_STORAGE_KEY);
          if (raw) {
            saved = sanitizeStoredSurveyGeo(JSON.parse(raw) as Partial<StoredSurveyGeo>);
            if (saved) {
              await idbKvSet(SURVEY_GEO_STORAGE_KEY, saved);
            }
            localStorage.removeItem(SURVEY_GEO_STORAGE_KEY);
          }
        }
        if (alive && saved) {
          setImportedGeo(saved.geo);
          setSelectedTrackIdx(saved.selectedTrackIdx);
        }
      } catch {
        // ignore corrupt storage
      } finally {
        if (alive) setSurveyGeoHydrated(true);
      }
    })();
    return () => {
      alive = false;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!surveyGeoHydrated) return;
    if (!importedGeo) {
      void idbKvDelete(SURVEY_GEO_STORAGE_KEY);
      return;
    }
    const t = window.setTimeout(() => {
      void idbKvSet(SURVEY_GEO_STORAGE_KEY, { geo: importedGeo, selectedTrackIdx });
    }, 300);
    return () => window.clearTimeout(t);
  }, [importedGeo, selectedTrackIdx, surveyGeoHydrated]);

  const mergedTracks: VelocityTrack[] = useMemo(() => {
    const combined = [
      ...(externalTracks ?? standaloneTracks),
      ...(importedGeo?.tracks ?? []),
    ];
    return dedupeTracksByFingerprint(combined);
  }, [importedGeo, externalTracks, standaloneTracks]);

  const mergedWaypoints: GeoWaypoint[] = useMemo(() => {
    const byKey = new Map<string, GeoWaypoint>();
    for (const wp of externalWaypoints ?? []) {
      byKey.set(wp.name.trim().toLowerCase(), wp);
    }
    for (const tr of mergedTracks) {
      for (const wp of tr.waypoints ?? []) {
        byKey.set(wp.name.trim().toLowerCase(), wp);
      }
    }
    for (const wp of importedGeo?.waypoints ?? []) {
      byKey.set(wp.name.trim().toLowerCase(), wp);
    }
    return Array.from(byKey.values());
  }, [externalWaypoints, mergedTracks, importedGeo]);

  const loadedTrack: VelocityTrack | null = useMemo(() => {
    if (mergedTracks.length === 0) return null;
    if (selectedTrackIdOverride) {
      const matched = mergedTracks.find((t) => t.id === selectedTrackIdOverride);
      if (matched) return matched;
    }
    const clampedIdx = Math.min(selectedTrackIdx, mergedTracks.length - 1);
    return mergedTracks[clampedIdx] ?? mergedTracks[0] ?? null;
  }, [mergedTracks, selectedTrackIdOverride, selectedTrackIdx]);

  const activeTrackIndex = useMemo(() => {
    if (!loadedTrack) return 0;
    const idx = mergedTracks.findIndex((t) => t.id === loadedTrack.id);
    return idx >= 0 ? idx : 0;
  }, [mergedTracks, loadedTrack]);

  const multiTraces: MapPolylineLayer[] = useMemo(() => {
    if (mergedTracks.length === 0) return [];
    return mergedTracks
      .filter((tr) => tr.baseTrace && tr.baseTrace.length >= 2)
      .map((tr, idx) => ({
        id: tr.id,
        name: tr.name,
        description: tr.description,
        color: tr.color || '#0288D1',
        trace: tr.baseTrace ?? [],
        active: idx === activeTrackIndex,
      }));
  }, [mergedTracks, activeTrackIndex]);

  // Build ordered navigable points from KML/KMZ (either polyline trace or traps fallback)
  const routeSamples: VelocitySample[] = useMemo(() => {
    if (!loadedTrack) return [];
    if (loadedTrack.baseTrace && loadedTrack.baseTrace.length >= 2) {
      return loadedTrack.baseTrace;
    }
    if (loadedTrack.traps.length >= 2) {
      let accKm = 0;
      return loadedTrack.traps.map((t, idx) => {
        if (idx > 0) {
          const prev = loadedTrack.traps[idx - 1];
          accKm += haversineMetersVel(prev.lat, prev.lon, t.lat, t.lon) / 1000;
        }
        return {
          lat: t.lat,
          lon: t.lon,
          speedKmh: 0,
          accuracyM: 5,
          headingDeg: t.bearingDeg,
          altitudeM: null,
          timestampMs: loadedTrack.createdAtMs + idx * 1000,
          distKm: accKm,
          stageElapsedMs: idx * 1000,
        };
      });
    }
    return [];
  }, [loadedTrack]);

  const orderedTraps: VelocityTrap[] = useMemo(
    () => (loadedTrack ? loadedTrack.traps : []),
    [loadedTrack]
  );

  // Continuous High-Accuracy GPS watcher with 2D Kalman Filter + throttled UI flushes (~130ms)
  useEffect(() => {
    if (!isActive || source !== 'gps') return;
    let cancelled = false;
    let webWid: number | null = null;
    let capWid: string | null = null;
    let lastUiFlushMs = 0;
    let pendingMaxSpd = 0;
    let lastAcc: number | null = null;
    let lastPos: { lat: number; lon: number } | null = null;
    let lastHdg: number | null = null;
    let lastAlt: number | null = null;
    let lastSpd = 0;
    kalmanRef.current.reset();

    const flushGpsUi = (force = false) => {
      const now = performance.now();
      if (!force && now - lastUiFlushMs < 130) return;
      lastUiFlushMs = now;
      setGpsAccuracy(lastAcc);
      if (lastPos) setCurrentPos(lastPos);
      if (lastHdg !== null) setHeadingDeg(lastHdg);
      if (lastAlt !== null) setAltitudeM(lastAlt);
      setTotalKm(totalKmRef.current);
      setTripKm(tripKmRef.current);
      setSpeedKmh(lastSpd);
      if (pendingMaxSpd > 0) {
        const nextMax = pendingMaxSpd;
        setMaxSpeedKmh((m) => Math.max(m, nextMax));
      }
      if (avgSpeedCountRef.current > 0) {
        setAvgSpeedKmh(Math.round(avgSpeedSumRef.current / avgSpeedCountRef.current));
      }
    };

    const handlePos = (
      lat: number,
      lon: number,
      rawSpeedMs: number | null,
      rawHeading: number | null,
      accM: number | null,
      altM: number | null,
      ts: number
    ) => {
      if (cancelled) return;
      setGpsError(null);

      const filtered = kalmanRef.current.update({
        lat,
        lon,
        accuracyM: accM,
        rawSpeedMs,
        rawHeadingDeg: rawHeading,
        timestampMs: ts,
      });

      lastAcc = filtered.accuracyM;
      lastPos = { lat: filtered.lat, lon: filtered.lon };
      if (filtered.headingDeg !== null) lastHdg = filtered.headingDeg;
      if (altM !== null && Number.isFinite(altM)) lastAlt = Math.round(altM);

      if (isCountingRef.current && filtered.distStepM > 0) {
        const scaledKm = (filtered.distStepM / 1000) * calFactorRef.current;
        totalKmRef.current = Math.max(0, totalKmRef.current + scaledKm);
        tripKmRef.current = Math.max(0, tripKmRef.current + scaledKm);
      }

      const spdRounded = Math.round(filtered.speedKmh);
      lastSpd = spdRounded;
      if (isCountingRef.current && spdRounded >= 2) {
        pendingMaxSpd = Math.max(pendingMaxSpd, spdRounded);
        avgSpeedSumRef.current += spdRounded;
        avgSpeedCountRef.current += 1;
      }
      flushGpsUi(lastUiFlushMs === 0);
    };

    const start = async () => {
      if (Capacitor.isNativePlatform()) {
        try {
          await Geolocation.requestPermissions();
          if (cancelled) return;
          const wid = await Geolocation.watchPosition(
            getCapacitorGpsWatchOptions(),
            (pos, err) => {
              if (!cancelled && !err && pos) {
                handlePos(
                  pos.coords.latitude,
                  pos.coords.longitude,
                  pos.coords.speed ?? null,
                  pos.coords.heading ?? null,
                  pos.coords.accuracy ?? null,
                  pos.coords.altitude ?? null,
                  pos.timestamp || Date.now()
                );
              }
            }
          );
          if (cancelled) {
            Geolocation.clearWatch({ id: wid }).catch(() => {});
            return;
          }
          capWid = wid;
        } catch {
          if (!cancelled) setGpsError('Erro ao acessar GPS nativo.');
        }
      } else if ('geolocation' in navigator) {
        webWid = navigator.geolocation.watchPosition(
          (pos) =>
            handlePos(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.speed ?? null,
              pos.coords.heading ?? null,
              pos.coords.accuracy ?? null,
              pos.coords.altitude ?? null,
              pos.timestamp || Date.now()
            ),
          () => {
            if (!cancelled) setGpsError('GPS aguardando sinal (ou use o Simulador).');
          },
          WEB_GPS_WATCH_OPTIONS
        );
      } else {
        setGpsError('GPS indisponível neste dispositivo.');
      }
    };

    start();
    return () => {
      cancelled = true;
      if (webWid !== null && 'geolocation' in navigator) navigator.geolocation.clearWatch(webWid);
      if (capWid !== null) Geolocation.clearWatch({ id: capWid }).catch(() => {});
    };
  }, [isActive, source]);

  // Indoor Simulator (follows KML/KMZ route trace when imported!)
  useEffect(() => {
    if (source !== 'simulator' || !simRunning) return;
    const totalRouteKm =
      routeSamples.length > 1 ? routeSamples[routeSamples.length - 1].distKm : 0;

    const id = window.setInterval(() => {
      const kmTick = (simSpeedKmh / 3600) * 0.25 * calFactorRef.current;
      if (isCountingRef.current) {
        setTotalKm((v) => v + kmTick);
        setTripKm((v) => v + kmTick);
        if (simSpeedKmh >= 2) {
          setMaxSpeedKmh((m) => Math.max(m, simSpeedKmh));
          avgSpeedSumRef.current += simSpeedKmh;
          avgSpeedCountRef.current += 1;
          setAvgSpeedKmh(Math.round(avgSpeedSumRef.current / avgSpeedCountRef.current));
        }
      }
      setSpeedKmh(simSpeedKmh);

      if (routeSamples.length >= 2 && totalRouteKm > 0.005) {
        const nextDist = simProgressKmRef.current + kmTick;
        simProgressKmRef.current = nextDist > totalRouteKm ? 0 : nextDist;
        const d = simProgressKmRef.current;

        let segIdx = 0;
        for (let i = 1; i < routeSamples.length; i += 1) {
          if (routeSamples[i].distKm >= d) {
            segIdx = i - 1;
            break;
          }
        }
        const a = routeSamples[segIdx];
        const b = routeSamples[Math.min(routeSamples.length - 1, segIdx + 1)];
        const segSpanKm = Math.max(1e-6, b.distKm - a.distKm);
        const frac = Math.max(0, Math.min(1, (d - a.distKm) / segSpanKm));
        const lat = a.lat + (b.lat - a.lat) * frac;
        const lon = a.lon + (b.lon - a.lon) * frac;
        const brg = bearingBetweenDeg(a.lat, a.lon, b.lat, b.lon);
        setCurrentPos({ lat, lon });
        setHeadingDeg(brg);
      }
    }, 250);

    return () => window.clearInterval(id);
  }, [source, simRunning, simSpeedKmh, routeSamples]);

  // Modo Recce: Evaluate speed zone + trigger audible & haptic alerts
  const warnThresholdKmh = Math.max(1, reccePrefs.speedLimitKmh - reccePrefs.warningMarginKmh);
  const recceZone: 'off' | 'ok' | 'warning' | 'over' = !reccePrefs.enabled
    ? 'off'
    : speedKmh >= reccePrefs.speedLimitKmh
      ? 'over'
      : speedKmh >= warnThresholdKmh
        ? 'warning'
        : 'ok';

  useEffect(() => {
    if (!reccePrefs.enabled) {
      wasOverLimitRef.current = false;
      return;
    }

    if (speedKmh >= reccePrefs.speedLimitKmh) {
      setReccePeakSpeedKmh((p) => Math.max(p, speedKmh));
      if (!wasOverLimitRef.current) {
        wasOverLimitRef.current = true;
        setRecceOverCount((c) => c + 1);
      }
    } else {
      wasOverLimitRef.current = false;
    }

    if (!reccePrefs.soundEnabled) return;
    if (recceZone !== 'warning' && recceZone !== 'over') return;

    const now = Date.now();
    const minIntervalMs = recceZone === 'over' ? 750 : 1800;
    if (now - lastRecceAlertTsRef.current < minIntervalMs) return;
    lastRecceAlertTsRef.current = now;

    playRecceAlertTone(recceZone);
    if (recceZone === 'over' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([120, 60, 120]);
      } catch {
        // ignore vibration error
      }
    }
  }, [reccePrefs.enabled, reccePrefs.speedLimitKmh, reccePrefs.soundEnabled, recceZone, speedKmh]);

  // Compute Waze-style turn-by-turn guidance from current position + loaded KML/KMZ (sliding window search)
  const guidance: WazeGuidance | null = useMemo(() => {
    if (!loadedTrack || routeSamples.length < 2) return null;
    if (lastClosestRouteTrackIdRef.current !== loadedTrack.id) {
      lastClosestRouteTrackIdRef.current = loadedTrack.id;
      lastClosestRouteIdxRef.current = -1;
    }
    const totalRouteKm = routeSamples[routeSamples.length - 1].distKm;
    let closestIdx = 0;

    if (currentPos) {
      let bestDistM = Infinity;
      const hintIdx = lastClosestRouteIdxRef.current;
      if (hintIdx >= 0 && hintIdx < routeSamples.length) {
        const wStart = Math.max(0, hintIdx - 25);
        const wEnd = Math.min(routeSamples.length - 1, hintIdx + 80);
        for (let i = wStart; i <= wEnd; i += 1) {
          const dM = haversineMetersVel(
            currentPos.lat,
            currentPos.lon,
            routeSamples[i].lat,
            routeSamples[i].lon
          );
          if (dM < bestDistM) {
            bestDistM = dM;
            closestIdx = i;
          }
        }
      }
      if (hintIdx < 0 || bestDistM > 350) {
        bestDistM = Infinity;
        for (let i = 0; i < routeSamples.length; i += 1) {
          const dM = haversineMetersVel(
            currentPos.lat,
            currentPos.lon,
            routeSamples[i].lat,
            routeSamples[i].lon
          );
          if (dM < bestDistM) {
            bestDistM = dM;
            closestIdx = i;
          }
        }
      }
      lastClosestRouteIdxRef.current = closestIdx;
    }

    const currentSample = routeSamples[closestIdx];
    const remainingTotalKm = Math.max(0, totalRouteKm - currentSample.distKm);
    const progressPct =
      totalRouteKm > 0.001
        ? Math.min(100, Math.max(0, (currentSample.distKm / totalRouteKm) * 100))
        : 0;

    // Look ahead along vertices to find next significant bend (>= 14 deg) or route finish
    let turnIdx = routeSamples.length - 1;
    let maneuver: { kind: ManeuverKind; label: string } = {
      kind: 'finish',
      label: 'Chegada ao final do traçado',
    };

    for (let i = Math.max(1, closestIdx + 1); i < routeSamples.length - 1; i += 1) {
      const prev = routeSamples[i - 1];
      const curr = routeSamples[i];
      const next = routeSamples[i + 1];
      const b1 = bearingBetweenDeg(prev.lat, prev.lon, curr.lat, curr.lon);
      const b2 = bearingBetweenDeg(curr.lat, curr.lon, next.lat, next.lon);
      const signed = signedAngleDiffDeg(b1, b2);
      if (Math.abs(signed) >= 14) {
        turnIdx = i;
        maneuver = classifyTurn(signed);
        break;
      }
    }

    const turnPoint = routeSamples[turnIdx];
    const distToManeuverM = currentPos
      ? Math.max(0, Math.round((turnPoint.distKm - currentSample.distKm) * 1000))
      : Math.round(turnPoint.distKm * 1000);

    // Match nearest named KML/KMZ placemark near that turn or ahead on route
    let targetLabel = loadedTrack.name;
    let nearestTrapDistM = Infinity;
    for (const tr of orderedTraps) {
      const dToTurn = haversineMetersVel(turnPoint.lat, turnPoint.lon, tr.lat, tr.lon);
      if (dToTurn < nearestTrapDistM && dToTurn <= 180) {
        nearestTrapDistM = dToTurn;
        targetLabel = tr.name;
      }
    }
    if (nearestTrapDistM === Infinity && maneuver.kind !== 'finish') {
      targetLabel = `Ponto ${turnIdx + 1} do trajeto`;
    }

    return {
      kind: maneuver.kind,
      instruction: maneuver.label,
      targetLabel,
      distToManeuverM,
      remainingTotalKm,
      progressPct,
      closestIdx,
    };
  }, [loadedTrack, routeSamples, orderedTraps, currentPos]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportSummary(null);
    try {
      const result = await parseTrackFileToGeoResult(file);
      const preparedTracks = dedupeTracksByFingerprint(
        result.tracks.map((trk) => {
          const withTraps = ensureAutoTrapsFromBaseTrace(trk);
          const withWp =
            result.waypoints.length > 0 && !withTraps.waypoints
              ? { ...withTraps, waypoints: result.waypoints }
              : withTraps;
          return {
            ...withWp,
            fingerprint: generateTrackFingerprint(withWp),
          };
        })
      );

      let addedTracks: VelocityTrack[] = preparedTracks;
      let existingMatchedTrack: VelocityTrack | null = null;
      let skippedCount = 0;

      if (preparedTracks.length > 0) {
        const db = await loadVelocityDatabase();
        const existingDeduped = dedupeTracksByFingerprint(db.tracks);
        const genuinelyNew: VelocityTrack[] = [];

        for (const incoming of preparedTracks) {
          const dup = existingDeduped.find(
            (ex) =>
              ex.id === incoming.id ||
              (ex.cloudId && incoming.cloudId && ex.cloudId === incoming.cloudId) ||
              areTracksMatchingFingerprintOrNameDist(ex, incoming)
          );
          if (dup) {
            skippedCount += 1;
            if (!existingMatchedTrack) existingMatchedTrack = dup;
          } else {
            genuinelyNew.push(incoming);
          }
        }

        addedTracks = genuinelyNew;
        if (genuinelyNew.length > 0) {
          const nextTracks = dedupeTracksByFingerprint([...genuinelyNew, ...existingDeduped]);
          await persistVelocityTracks(nextTracks);
          setStandaloneTracks(nextTracks);
          window.dispatchEvent(new Event('pitstop:velocity-db-updated'));
          onTracksUpdated?.();
          void uploadAllTracksToCloud(genuinelyNew);
        }
      }

      const preparedResult: ParsedGeoImportResult = {
        ...result,
        tracks: addedTracks,
      };
      setImportedGeo(preparedResult);
      setSelectedTrackIdx(0);
      setSelectedTrackIdOverride(addedTracks[0]?.id ?? existingMatchedTrack?.id ?? null);
      setSelectedPoiId(null);
      simProgressKmRef.current = 0;

      if (preparedTracks.length > 0 && addedTracks.length === 0) {
        setImportSummary(
          preparedTracks.length === 1
            ? `Esta pista já está cadastrada ("${preparedTracks[0].name}").`
            : `Todas as ${preparedTracks.length} pistas deste arquivo já estão cadastradas.`
        );
      } else if (addedTracks.length >= 2) {
        const names = formatImportedTrackNamesList(addedTracks.map((t) => t.name));
        const wpSuffix =
          result.waypoints.length > 0
            ? ` + ${result.waypoints.length} ponto${result.waypoints.length > 1 ? 's' : ''} de apoio`
            : '';
        const skipSuffix =
          skippedCount > 0 ? ` (${skippedCount} já cadastrada(s) ignorada(s))` : '';
        setImportSummary(`${addedTracks.length} especiais importadas: ${names}${wpSuffix}${skipSuffix}.`);
      } else if (addedTracks.length === 1) {
        const t = addedTracks[0];
        const wpSuffix =
          result.waypoints.length > 0
            ? ` + ${result.waypoints.length} ponto${result.waypoints.length > 1 ? 's' : ''} no mapa`
            : '';
        const skipSuffix =
          skippedCount > 0 ? ` (${skippedCount} já cadastrada(s) ignorada(s))` : '';
        setImportSummary(`Especial "${t.name}" importada${wpSuffix}${skipSuffix}.`);
      } else if (result.waypoints.length > 0) {
        setImportSummary(`${result.waypoints.length} pontos de interesse carregados no mapa.`);
      }

      const firstTrack = addedTracks[0] ?? existingMatchedTrack;
      const firstPt =
        firstTrack?.baseTrace?.[0] ?? firstTrack?.traps[0] ?? result.waypoints[0];
      if (firstPt && source === 'simulator') {
        setCurrentPos({ lat: firstPt.lat, lon: firstPt.lon });
        if (firstTrack?.baseTrace && firstTrack.baseTrace.length >= 2) {
          setHeadingDeg(
            bearingBetweenDeg(
              firstTrack.baseTrace[0].lat,
              firstTrack.baseTrace[0].lon,
              firstTrack.baseTrace[1].lat,
              firstTrack.baseTrace[1].lon
            )
          );
        }
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Falha ao ler KML/KMZ.');
    } finally {
      e.target.value = '';
    }
  };

  const handleClearImportedGeo = () => {
    setImportedGeo(null);
    setSelectedTrackIdx(0);
    setSelectedTrackIdOverride(null);
    setSelectedPoiId(null);
    setImportSummary(null);
    setImportError(null);
    setWazeNavActive(false);
    setNavSpeedFullscreen(false);
    simProgressKmRef.current = 0;
    void idbKvDelete(SURVEY_GEO_STORAGE_KEY);
    try {
      localStorage.removeItem(SURVEY_GEO_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const applyOdometerKeyboardValue = (which: 'total' | 'trip', rawText: string) => {
    const num = Number(rawText.replace(',', '.'));
    if (Number.isFinite(num) && num >= 0) {
      const nextKm = odoEditUnit === 'm' ? num / 1000 : num;
      if (which === 'total') {
        totalKmRef.current = nextKm;
        setTotalKm(nextKm);
      } else {
        const resolved = regressive ? Math.max(0, targetKm - nextKm) : nextKm;
        tripKmRef.current = resolved;
        setTripKm(resolved);
      }
    }
    if (which === 'total') setEditingTotalOdo(false);
    else setEditingTripOdo(false);
  };

  const handleResetAllSurvey = () => {
    totalKmRef.current = 0;
    tripKmRef.current = 0;
    setTotalKm(0);
    setTripKm(0);
    setMaxSpeedKmh(0);
    avgSpeedSumRef.current = 0;
    avgSpeedCountRef.current = 0;
    setAvgSpeedKmh(0);
    setRecceOverCount(0);
    setReccePeakSpeedKmh(0);
    simProgressKmRef.current = 0;
  };

  const displayedTripKm = regressive ? Math.max(0, targetKm - tripKm) : tripKm;
  const totalMeters = Math.round(totalKm * 1000);
  const tripMeters = Math.round(displayedTripKm * 1000);

  const openMapTripEditModal = () => {
    setMapTripEditInput(displayedTripKm.toFixed(2).replace('.', ','));
    setShowMapTripEditModal(true);
  };

  const handleApplyMapTripKm = () => {
    const parsed = Number(mapTripEditInput.trim().replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) {
      const resolved = regressive ? Math.max(0, targetKm - parsed) : parsed;
      tripKmRef.current = resolved;
      setTripKm(resolved);
      setShowMapTripEditModal(false);
    }
  };

  const renderMapTelemetryRow = () => (
    <div className="grid grid-cols-[1.24fr_0.86fr_1.15fr] items-stretch gap-2 font-mono tabular-nums">
      <div className="flex min-w-0 flex-col justify-between pr-2 border-r border-white/15">
        <div className="flex items-center justify-between gap-1">
          <p className="text-[11px] font-extrabold tracking-wider text-amber-400 uppercase whitespace-nowrap">
            TRIP {regressive ? 'REG' : ''}
          </p>
          <button
            type="button"
            onClick={openMapTripEditModal}
            aria-label="Editar ou zerar Trip"
            className="inline-flex min-h-[26px] shrink-0 items-center justify-center gap-1 rounded-md border border-amber-400/55 bg-amber-500/20 px-2 text-[10px] font-black tracking-wide text-amber-300 uppercase hover:bg-amber-500/30 active:scale-95"
          >
            <Pencil className="h-2.5 w-2.5 shrink-0" />
            <span>EDITAR</span>
          </button>
        </div>
        <button
          type="button"
          onClick={openMapTripEditModal}
          title="Toque para editar ou zerar o KM do Trip"
          className="mt-1.5 text-left active:opacity-80"
        >
          <p className="whitespace-nowrap text-2xl sm:text-3xl font-bold text-amber-400 leading-none">
            {displayedTripKm.toFixed(2).replace('.', ',')}
            <span className="ml-1 text-xs sm:text-sm font-bold opacity-85">km</span>
          </p>
          <p className="mt-1 whitespace-nowrap text-xs font-bold text-amber-200/85">
            {tripMeters.toLocaleString('pt-BR')} m
          </p>
        </button>
      </div>

      <div className="flex min-w-0 flex-col justify-between text-center px-1 border-r border-white/15">
        <p className="text-[11px] font-extrabold tracking-wider text-white/80 uppercase whitespace-nowrap">
          Velocidade
        </p>
        <p
          className={`mt-1.5 whitespace-nowrap text-2xl sm:text-3xl font-bold leading-none ${
            recceZone === 'over'
              ? 'text-red-400'
              : recceZone === 'warning'
                ? 'text-amber-300'
                : 'text-white'
          }`}
        >
          {speedKmh}
          <span className="ml-0.5 text-[11px] sm:text-xs font-bold text-white/75">km/h</span>
        </p>
        <p className="mt-1 whitespace-nowrap text-xs font-extrabold text-[#6EE7B7]">
          Méd {avgSpeedKmh} km/h
        </p>
      </div>

      <div className="flex min-w-0 flex-col justify-between pl-1.5 text-right">
        <p className="text-[11px] font-extrabold tracking-wider text-white/80 uppercase whitespace-nowrap">
          Odôm. Total
        </p>
        <p className="mt-1.5 whitespace-nowrap text-2xl sm:text-3xl font-bold text-white leading-none">
          {totalKm.toFixed(2).replace('.', ',')}
          <span className="ml-1 text-xs sm:text-sm font-bold text-white/75">km</span>
        </p>
        <p className="mt-1 whitespace-nowrap text-xs font-bold text-emerald-300/90">
          {source === 'simulator'
            ? 'Simulador'
            : gpsAccuracy !== null
              ? `±${gpsAccuracy}m${altitudeM !== null ? ` · ${altitudeM}m` : ''}`
              : 'GPS --'}
        </p>
      </div>
    </div>
  );

  const transitDestination = useMemo(() => {
    if (targetPointMode === 'free') return null;
    if (targetPointMode === 'custom-point') {
      if (!customMapPoint) return null;
      const distM = currentPos
        ? haversineMetersVel(currentPos.lat, currentPos.lon, customMapPoint.lat, customMapPoint.lon)
        : null;
      const absBrg = currentPos
        ? bearingBetweenDeg(currentPos.lat, currentPos.lon, customMapPoint.lat, customMapPoint.lon)
        : 0;
      const relArrowDeg =
        headingDeg !== null ? (absBrg - headingDeg + 360) % 360 : absBrg;
      return {
        id: 'custom-map-point',
        name: customMapPoint.label,
        kind: 'poi' as const,
        lat: customMapPoint.lat,
        lon: customMapPoint.lon,
        color: '#0B57D0',
        distM,
        relArrowDeg,
      };
    }

    if (selectedPoiId && mergedWaypoints.length > 0) {
      const wp = mergedWaypoints.find((item) => item.id === selectedPoiId);
      if (wp) {
        const distM = currentPos
          ? haversineMetersVel(currentPos.lat, currentPos.lon, wp.lat, wp.lon)
          : null;
        const absBrg = currentPos
          ? bearingBetweenDeg(currentPos.lat, currentPos.lon, wp.lat, wp.lon)
          : 0;
        const relArrowDeg =
          headingDeg !== null ? (absBrg - headingDeg + 360) % 360 : absBrg;
        return {
          id: wp.id,
          name: wp.name,
          kind: 'poi' as const,
          lat: wp.lat,
          lon: wp.lon,
          color: wp.color || '#F59E0B',
          distM,
          relArrowDeg,
        };
      }
    }

    if (loadedTrack) {
      const isFinish = targetPointMode === 'finish';
      const targetTrap = isFinish
        ? (loadedTrack.traps.find((t) => t.kind === 'finish') ??
           loadedTrack.traps[loadedTrack.traps.length - 1])
        : (loadedTrack.traps.find((t) => t.kind === 'start' || t.kind === 'start_finish') ??
           loadedTrack.traps[0]);
      const fallbackTracePt = isFinish
        ? routeSamples[routeSamples.length - 1]
        : routeSamples[0];
      const pt = targetTrap
        ? { lat: targetTrap.lat, lon: targetTrap.lon }
        : fallbackTracePt
          ? { lat: fallbackTracePt.lat, lon: fallbackTracePt.lon }
          : null;
      if (pt) {
        const distM = currentPos
          ? haversineMetersVel(currentPos.lat, currentPos.lon, pt.lat, pt.lon)
          : null;
        const absBrg = currentPos
          ? bearingBetweenDeg(currentPos.lat, currentPos.lon, pt.lat, pt.lon)
          : 0;
        const relArrowDeg =
          headingDeg !== null ? (absBrg - headingDeg + 360) % 360 : absBrg;
        return {
          id: `${loadedTrack.id}:${isFinish ? 'finish' : 'start'}`,
          name: `${loadedTrack.name} · ${isFinish ? 'Chegada' : 'Largada'}`,
          kind: 'ss' as const,
          lat: pt.lat,
          lon: pt.lon,
          color: isFinish ? '#E10600' : loadedTrack.color || '#0B57D0',
          distM,
          relArrowDeg,
        };
      }
    }

    if (mergedWaypoints.length > 0) {
      const wp = mergedWaypoints[0];
      const distM = currentPos
        ? haversineMetersVel(currentPos.lat, currentPos.lon, wp.lat, wp.lon)
        : null;
      const absBrg = currentPos
        ? bearingBetweenDeg(currentPos.lat, currentPos.lon, wp.lat, wp.lon)
        : 0;
      const relArrowDeg =
        headingDeg !== null ? (absBrg - headingDeg + 360) % 360 : absBrg;
      return {
        id: wp.id,
        name: wp.name,
        kind: 'poi' as const,
        lat: wp.lat,
        lon: wp.lon,
        color: wp.color || '#F59E0B',
        distM,
        relArrowDeg,
      };
    }
    return null;
  }, [
    targetPointMode,
    customMapPoint,
    selectedPoiId,
    mergedWaypoints,
    loadedTrack,
    routeSamples,
    currentPos,
    headingDeg,
  ]);

  // Busca rota real pelas ruas/rodovias (OSRM online ou Cache Offline pré-salvo) sempre que houver destino e GPS
  useEffect(() => {
    if (!currentPos || !transitDestination) {
      setActiveOsrmRoute(null);
      return;
    }

    const cached = findBestCachedTransitRoute(
      currentPos.lat,
      currentPos.lon,
      transitDestination.lat,
      transitDestination.lon
    );
    if (cached) {
      const check = computeOsrmGuidanceFromRoute(
        cached,
        currentPos.lat,
        currentPos.lon,
        speedKmhRef.current
      );
      if (check.distanceFromRouteM <= 40 || !isOnline) {
        setActiveOsrmRoute(cached);
        return;
      }
    }

    if (!isOnline) {
      const offlineNearest = findNearestOfflineRouteEntry(
        currentPos.lat,
        currentPos.lon,
        transitDestination.lat,
        transitDestination.lon
      );
      setActiveOsrmRoute(offlineNearest);
      return;
    }

    const fetchKey = `${currentPos.lat.toFixed(2)},${currentPos.lon.toFixed(2)}->${transitDestination.lat.toFixed(4)},${transitDestination.lon.toFixed(4)}`;
    if (lastOsrmFetchKeyRef.current === fetchKey && activeOsrmRoute) return;
    lastOsrmFetchKeyRef.current = fetchKey;
    setActiveOsrmRoute(null);

    const ctrl = new AbortController();
    void fetchAndCacheLiveOsrmRoute(
      currentPos.lat,
      currentPos.lon,
      transitDestination.lat,
      transitDestination.lon,
      'Posição Atual',
      transitDestination.name,
      ctrl.signal
    ).then((route) => {
      if (ctrl.signal.aborted) return;
      if (route) {
        setActiveOsrmRoute(route);
      } else {
        const offlineNearest = findNearestOfflineRouteEntry(
          currentPos.lat,
          currentPos.lon,
          transitDestination.lat,
          transitDestination.lon
        );
        setActiveOsrmRoute(offlineNearest);
      }
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPos?.lat, currentPos?.lon, transitDestination?.id, transitDestination?.lat, transitDestination?.lon, isOnline]);

  const osrmGuidance = useMemo(() => {
    if (!activeOsrmRoute || !currentPos) return null;
    return computeOsrmGuidanceFromRoute(activeOsrmRoute, currentPos.lat, currentPos.lon, speedKmh);
  }, [activeOsrmRoute, currentPos, speedKmh]);

  // Recálculo automático se o veículo sair da rota planejada (> 40 metros)
  useEffect(() => {
    if (!currentPos || !transitDestination || !activeOsrmRoute || !osrmGuidance) return;
    if (osrmGuidance.distanceFromRouteM <= 40) return;

    const nowMs = Date.now();
    if (nowMs - lastRecalcAtMsRef.current < 6000) return;
    lastRecalcAtMsRef.current = nowMs;

    const ctrl = new AbortController();
    setIsRecalculatingRoute(true);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const nearestOffline = findNearestOfflineRouteEntry(
        currentPos.lat,
        currentPos.lon,
        transitDestination.lat,
        transitDestination.lon
      );
      if (nearestOffline && nearestOffline.id !== activeOsrmRoute.id) {
        setActiveOsrmRoute(nearestOffline);
      }
      setIsRecalculatingRoute(false);
      return () => ctrl.abort();
    }

    void fetchAndCacheLiveOsrmRoute(
      currentPos.lat,
      currentPos.lon,
      transitDestination.lat,
      transitDestination.lon,
      'Posição Atual',
      transitDestination.name,
      ctrl.signal
    ).then((recalculated) => {
      if (ctrl.signal.aborted) return;
      if (recalculated) {
        setActiveOsrmRoute(recalculated);
      } else {
        const nearestOffline = findNearestOfflineRouteEntry(
          currentPos.lat,
          currentPos.lon,
          transitDestination.lat,
          transitDestination.lon
        );
        if (nearestOffline && nearestOffline.id !== activeOsrmRoute.id) {
          setActiveOsrmRoute(nearestOffline);
        }
      }
      setIsRecalculatingRoute(false);
    });

    return () => ctrl.abort();
  }, [currentPos, transitDestination, activeOsrmRoute, osrmGuidance]);

  // Optional pt-BR Waze Voice Guidance (prioritizes OSRM turn-by-turn street instructions)
  useEffect(() => {
    if (!wazeNavActive || !wazeVoiceEnabled || targetPointMode === 'free') return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const dM = osrmGuidance ? osrmGuidance.distToManeuverM : guidance?.distToManeuverM;
    const rawInstr = osrmGuidance ? osrmGuidance.nextInstruction : guidance?.instruction;
    const rawTarget = osrmGuidance
      ? osrmGuidance.nextRoadName || transitDestination?.name || 'destino'
      : guidance?.targetLabel;
    const kindKey = osrmGuidance ? osrmGuidance.nextKind : guidance?.kind;

    if (dM === undefined || !rawInstr || !kindKey) return;
    const bucket = dM <= 45 ? 'now' : dM <= 180 ? '150m' : dM <= 500 ? '400m' : '';
    if (!bucket) return;
    const key = `${rawTarget}-${kindKey}-${bucket}`;
    if (lastSpokenStepKeyRef.current === key) return;
    lastSpokenStepKeyRef.current = key;

    const spokenText =
      bucket === 'now'
        ? rawInstr
        : `Em ${Math.round(dM / 10) * 10} metros, ${rawInstr.toLowerCase()}`;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spokenText);
      utter.lang = 'pt-BR';
      utter.rate = 1.08;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech errors
    }
  }, [wazeNavActive, wazeVoiceEnabled, targetPointMode, osrmGuidance, guidance, transitDestination]);

  const activeRallyFolderKey = useMemo(() => {
    const first = mergedTracks[0];
    if (first?.folderId) return `folder:${first.folderId}`;
    if (first?.folderName) return `name:${first.folderName.trim().toLowerCase()}`;
    if (importedGeo?.documentName) return `name:${importedGeo.documentName.trim().toLowerCase()}`;
    return 'rally-survey-default';
  }, [mergedTracks, importedGeo]);

  const activeRallyFolderName = useMemo(() => {
    return (
      mergedTracks[0]?.folderName ||
      importedGeo?.documentName ||
      loadedTrack?.name ||
      'Mapa da Prova'
    );
  }, [mergedTracks, importedGeo, loadedTrack]);

  const activeOfflinePack = useMemo(
    () => offlinePacks.find((p) => p.folderKey === activeRallyFolderKey) ?? null,
    [offlinePacks, activeRallyFolderKey]
  );

  const handleDownloadSurveyOfflineMap = async () => {
    if (offlineDownloading || (mergedTracks.length === 0 && mergedWaypoints.length === 0)) return;
    const ctrl = new AbortController();
    offlineAbortRef.current = ctrl;
    setOfflineDownloading(true);
    setOfflineProg({
      phase: 'tiles',
      completed: 0,
      total: 1,
      bytesDownloaded: 0,
      label: 'Preparando quadrantes...',
    });
    try {
      const meta = await downloadRallyOfflineBundle({
        folderKey: activeRallyFolderKey,
        folderName: activeRallyFolderName,
        tracks: mergedTracks,
        waypoints: mergedWaypoints,
        signal: ctrl.signal,
        onProgress: (p) => setOfflineProg(p),
      });
      setOfflinePacks(loadOfflineRallyPacks());
      if (!ctrl.signal.aborted) {
        setImportSummary(
          `✅ Mapa Offline pronto (${formatBytesCompact(meta.estimatedBytes)} · ${meta.tileCount} quadrantes · ${meta.routesCount} rotas).`
        );
      }
    } catch {
      setImportError('Falha parcial ao baixar mapa offline. Tente novamente com conexão estável.');
    } finally {
      offlineAbortRef.current = null;
      setOfflineDownloading(false);
      setOfflineProg(null);
    }
  };

  const acquireImmediateGpsIfMissing = () => {
    if (currentPos) return;
    if (Capacitor.isNativePlatform()) {
      void Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 4000,
        maximumAge: 5000,
      })
        .then((pos) => {
          setCurrentPos({ lat: pos.coords.latitude, lon: pos.coords.longitude });
          if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
            setHeadingDeg(pos.coords.heading);
          }
        })
        .catch(() => {});
    } else if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCurrentPos({ lat: pos.coords.latitude, lon: pos.coords.longitude });
          if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
            setHeadingDeg(pos.coords.heading);
          }
        },
        () => {},
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 5000 }
      );
    }
  };

  const isFree3dActive = targetPointMode === 'free' && wazeNavActive;

  const handleToggleFree3d = () => {
    if (isFree3dActive) {
      setWazeNavActive(false);
      return;
    }
    setSelectedPoiId(null);
    setTargetPointMode('free');
    setWazeNavActive(true);
    setDrivingHeadingUp(true);
    setDrivingMapUserPaused(false);
    setDrivingRecenterTick((t) => t + 1);
    acquireImmediateGpsIfMissing();
  };

  const startSpeedNavigation = () => {
    setWazeNavActive(true);
    setDrivingHeadingUp(true);
    setDrivingMapUserPaused(false);
    setShowDrivingSpeedLimitPopover(false);
    setDrivingRecenterTick((t) => t + 1);
    if (!currentPos && targetPointMode !== 'free' && routeSamples.length > 1) {
      setCurrentPos({ lat: routeSamples[0].lat, lon: routeSamples[0].lon });
      setHeadingDeg(
        bearingBetweenDeg(
          routeSamples[0].lat,
          routeSamples[0].lon,
          routeSamples[1].lat,
          routeSamples[1].lon
        )
      );
    } else {
      acquireImmediateGpsIfMissing();
    }
    setNavSpeedFullscreen(true);
  };

  const exitSpeedNavigation = () => {
    setNavSpeedFullscreen(false);
    setWazeNavActive(false);
    setShowDrivingSpeedLimitPopover(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore speech cancel errors
      }
    }
  };

  const speedPctOfLimit = Math.min(
    100,
    Math.max(0, (speedKmh / Math.max(1, reccePrefs.speedLimitKmh)) * 100)
  );

  return (
    <div
      className={`mx-auto max-w-5xl space-y-2 text-[var(--ps-text)] rounded-2xl transition-colors ${
        surveySubTab === 'survey' && recceZone === 'over'
          ? 'ring-2 ring-red-500 bg-red-950/20 p-1.5 shadow-[0_0_32px_rgba(239,68,68,0.45)]'
          : ''
      }`}
    >
      {/* BLOCO A: Cabeçalho Único Limpo (← LEVANTAMENTO + Levantamento | Reconhecimento + GPS • Offline) */}
      <header className="rounded-xl border border-[#2A2D35] bg-[#121316] px-2.5 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#2A2D35] bg-[#181A1F] px-3 text-sm font-extrabold tracking-wide text-white uppercase hover:border-white/25 active:scale-95 transition-colors"
              aria-label="Voltar para tela principal"
            >
              <ArrowLeft className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
              <span className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide">
                LEVANTAMENTO
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-2 px-1">
              <Compass className="h-4 w-4 shrink-0 text-[#38BDF8]" />
              <span className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-white uppercase">
                LEVANTAMENTO
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-1.5 border-t border-white/10 pt-2">
          <div className="inline-flex min-w-0 items-center rounded-lg border border-[#2A2D35] bg-[#181A1F] p-0.5">
            <button
              type="button"
              onClick={() => setSurveySubTab('survey')}
              className={`min-h-[30px] rounded-md px-2 text-[10px] sm:text-[11px] font-bold whitespace-nowrap transition-colors ${
                surveySubTab === 'survey' || !RECCE_3D_ENABLED
                  ? 'bg-[#262A34] text-white'
                  : 'text-[#8E95A5] hover:text-white'
              }`}
            >
              Levantamento
            </button>
            <button
              type="button"
              disabled={!RECCE_3D_ENABLED}
              aria-disabled={!RECCE_3D_ENABLED}
              title={
                RECCE_3D_ENABLED
                  ? 'Reconhecimento Virtual 3D'
                  : 'Reconhecimento 3D em ajuste (em breve)'
              }
              onClick={() => {
                if (!RECCE_3D_ENABLED) return;
                setNavSpeedFullscreen(false);
                setWazeNavActive(false);
                setSurveySubTab('recce3d');
              }}
              className={`min-h-[30px] inline-flex items-center gap-1 rounded-md px-1.5 sm:px-2 text-[10px] sm:text-[11px] font-bold whitespace-nowrap transition-colors ${
                !RECCE_3D_ENABLED
                  ? 'cursor-not-allowed text-[#8E95A5]/60 opacity-55'
                  : surveySubTab === 'recce3d'
                    ? 'bg-[#262A34] text-white'
                    : 'text-[#8E95A5] hover:text-white'
              }`}
            >
              <span>Reconhecimento</span>
              {!RECCE_3D_ENABLED && (
                <span className="rounded bg-white/10 px-1 py-0.5 text-[8px] font-extrabold tracking-tight text-amber-300/90 uppercase">
                  Em ajuste
                </span>
              )}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1 font-mono text-[10px] sm:text-[11px] font-bold text-[#8E95A5] tabular-nums whitespace-nowrap">
            <Satellite className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{gpsAccuracy !== null ? `GPS ±${gpsAccuracy}m` : 'GPS'}</span>
            <span className="text-white/25">•</span>
            <span className={activeOfflinePack || !isOnline ? 'text-sky-300' : 'text-[#8E95A5]'}>
              {!isOnline
                ? activeOfflinePack
                  ? 'Offline'
                  : 'Sem Rede'
                : activeOfflinePack
                  ? 'Offline'
                  : 'Online'}
            </span>
          </div>
        </div>
      </header>

      {RECCE_3D_ENABLED && surveySubTab === 'recce3d' ? (
        <Suspense
          fallback={
            <div className="rounded-2xl border border-[#2A2D35] bg-[#121316] p-8 text-center text-xs text-[#8E95A5]">
              Carregando motor 3D de terreno...
            </div>
          }
        >
          <VirtualRecce3D
            track={loadedTrack}
            availableTracks={mergedTracks}
            onSelectTrackId={(id) => {
              setSelectedTrackIdOverride(id);
              const idx = mergedTracks.findIndex((t) => t.id === id);
              if (idx >= 0) setSelectedTrackIdx(idx);
            }}
            waypoints={mergedWaypoints}
          />
        </Suspense>
      ) : (
        <>
      {importError && (
        <div className="rounded-xl border border-red-500/40 bg-red-950/30 px-3.5 py-2 text-xs text-red-400">
          {importError}
        </div>
      )}

      {importSummary && !importError && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300">
          {importSummary}
        </div>
      )}

      {gpsError && source === 'gps' && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-[var(--ps-amber)]">
          {gpsError}
        </div>
      )}

      {/* BLOCO B: Seleção Limpa de Destino (Estilo GPS) + Mapa + CTA Compacto */}
      <section className="rounded-2xl border border-[#2A2D35] bg-[#121316] p-3 space-y-2.5">
        <div className="space-y-2">
          <div className="min-w-0">
            <label
              htmlFor="survey-dest-select"
              className="block text-[10px] font-extrabold tracking-wider text-[#8E95A5] uppercase mb-1"
            >
              Pista / Ponto de Apoio
            </label>
            <select
              id="survey-dest-select"
              value={
                selectedPoiId
                  ? `wp:${selectedPoiId}`
                  : loadedTrack
                    ? `ss:${loadedTrack.id}`
                    : ''
              }
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                if (val.startsWith('wp:')) {
                  setSelectedPoiId(val.slice(3));
                  setTargetPointMode('start');
                  setWazeNavActive(false);
                  return;
                }
                if (val.startsWith('ss:')) {
                  const trId = val.slice(3);
                  setSelectedPoiId(null);
                  setSelectedTrackIdOverride(trId);
                  const idx = mergedTracks.findIndex((t) => t.id === trId);
                  if (idx >= 0) setSelectedTrackIdx(idx);
                  if (targetPointMode === 'free' || targetPointMode === 'custom-point') {
                    setTargetPointMode('start');
                  }
                  setWazeNavActive(false);
                  simProgressKmRef.current = 0;
                }
              }}
              className="min-h-[40px] w-full rounded-xl border border-[#2A2D35] bg-[#181A1F] px-3 text-sm font-bold text-white focus:border-[#0B57D0] focus:outline-none"
            >
              {mergedTracks.length === 0 && mergedWaypoints.length === 0 ? (
                <option value="" disabled>
                  Nenhuma pista ou ponto cadastrado
                </option>
              ) : (
                <>
                  {mergedTracks.map((tr) => (
                    <option key={tr.id} value={`ss:${tr.id}`}>
                      {tr.name} ({tr.referenceDistanceKm.toFixed(1).replace('.', ',')} km)
                    </option>
                  ))}
                  {mergedWaypoints.map((wp) => (
                    <option key={wp.id} value={`wp:${wp.id}`}>
                      POI · {wp.name}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          {/* 4 Modos Lado a Lado: Ir p/ Largada | Ir p/ Chegada | No Mapa | Livre 3D */}
          <div className="grid grid-cols-4 gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setSelectedPoiId(null);
                setTargetPointMode('start');
                setWazeNavActive(false);
              }}
              className={`inline-flex h-9 items-center justify-center rounded-lg border px-1 text-[10px] sm:text-xs font-bold whitespace-nowrap transition-colors ${
                targetPointMode === 'start' && !selectedPoiId && !wazeNavActive
                  ? 'border-[#0B57D0] bg-[#0B57D0] text-white shadow-sm'
                  : 'border-[#2A2D35] bg-[#181A1F] text-[#8E95A5] hover:text-white'
              }`}
            >
              Ir p/ Largada
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedPoiId(null);
                setTargetPointMode('finish');
                setWazeNavActive(false);
              }}
              className={`inline-flex h-9 items-center justify-center rounded-lg border px-1 text-[10px] sm:text-xs font-bold whitespace-nowrap transition-colors ${
                targetPointMode === 'finish' && !selectedPoiId && !wazeNavActive
                  ? 'border-[#E10600] bg-[#E10600] text-white shadow-sm'
                  : 'border-[#2A2D35] bg-[#181A1F] text-[#8E95A5] hover:text-white'
              }`}
            >
              Ir p/ Chegada
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedPoiId(null);
                setTargetPointMode('custom-point');
                setWazeNavActive(false);
              }}
              className={`inline-flex h-9 items-center justify-center gap-1 rounded-lg border px-1 text-[10px] sm:text-xs font-bold whitespace-nowrap transition-colors ${
                targetPointMode === 'custom-point'
                  ? 'border-sky-400/60 bg-[#262A34] text-sky-300'
                  : 'border-[#2A2D35] bg-[#181A1F] text-[#8E95A5] hover:text-white'
              }`}
            >
              <Crosshair className="h-3 w-3 shrink-0" />
              <span>No Mapa</span>
            </button>
            <button
              type="button"
              onClick={handleToggleFree3d}
              aria-pressed={isFree3dActive}
              className={`inline-flex h-9 items-center justify-center gap-1 rounded-lg border px-1 text-[10px] sm:text-xs font-bold whitespace-nowrap transition-colors ${
                isFree3dActive
                  ? 'border-emerald-400/75 bg-emerald-500/20 text-emerald-300 shadow-sm'
                  : 'border-[#2A2D35] bg-[#181A1F] text-[#8E95A5] hover:text-white'
              }`}
            >
              <Box className="h-3 w-3 shrink-0" />
              <span>Livre 3D</span>
            </button>
          </div>
        </div>

        {targetPointMode === 'custom-point' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
            <span className="font-semibold">
              {customMapPoint
                ? `Destino marcado: ${customMapPoint.lat.toFixed(5)}, ${customMapPoint.lon.toFixed(5)} (toque no mapa para mover)`
                : 'Toque em qualquer ponto no mapa abaixo para marcar o destino'}
            </span>
            {customMapPoint && (
              <button
                type="button"
                onClick={() => setCustomMapPoint(null)}
                className="text-[11px] font-bold text-white/80 underline hover:text-white"
              >
                Limpar ponto
              </button>
            )}
          </div>
        )}

        {/* Resumo limpo antes de iniciar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8E95A5]">
          <span className="truncate font-semibold text-white/90">
            {targetPointMode === 'free'
              ? isFree3dActive
                ? 'Navegação Livre 3D ativa · Acompanhando GPS'
                : 'Modo livre · Toque em Livre 3D ou escolha um alvo'
              : transitDestination
                ? `Destino: ${transitDestination.name}`
                : 'Selecione uma pista ou toque no mapa'}
          </span>
          <span className="font-mono font-bold tabular-nums text-sky-300">
            {targetPointMode === 'free'
              ? headingDeg !== null
                ? `Rumo ${Math.round(headingDeg)}°`
                : 'Sem destino fixo'
              : osrmGuidance
                ? `${osrmGuidance.remainingTotalKm.toFixed(1).replace('.', ',')} km · ~${osrmGuidance.etaMin} min`
                : transitDestination?.distM !== null && transitDestination?.distM !== undefined
                  ? `${(transitDestination.distM / 1000).toFixed(1).replace('.', ',')} km (${!isOnline ? 'Offline' : 'GPS'})`
                  : 'Aguardando GPS'}
          </span>
        </div>

        {/* CTA Fino e Compacto alinhado à escala dos botões do mapa */}
        <button
          type="button"
          onClick={startSpeedNavigation}
          className="pitstop-btn-red inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold tracking-wide uppercase active:scale-[0.99] transition-transform"
        >
          <Navigation className="h-3.5 w-3.5 shrink-0" />
          <span>INICIAR NAVEGAÇÃO 3D</span>
        </button>

        {/* Mapa Interativo Limpo */}
        <VelocityMapboxView
          trackId={
            loadedTrack?.id ??
            (importedGeo ? `geo-${importedGeo.documentName}` : 'levantamento-erechim')
          }
          editableTrace={routeSamples}
          traceColor={loadedTrack?.color}
          multiTraces={multiTraces.length > 0 ? multiTraces : undefined}
          waypoints={
            mergedWaypoints.length > 0 || (loadedTrack?.detectedSplitPoints?.length ?? 0) > 0
              ? [
                  ...mergedWaypoints,
                  ...(loadedTrack?.detectedSplitPoints ?? []).map((pt) => ({
                    id: pt.id,
                    name: pt.originalName,
                    lat: pt.lat,
                    lon: pt.lon,
                    color: '#F59E0B',
                  })),
                ]
              : undefined
          }
          orderedTraps={orderedTraps}
          postEditIdx={guidance ? guidance.closestIdx : 0}
          currentPos={currentPos}
          pickPointMode={targetPointMode === 'custom-point' && !navSpeedFullscreen}
          onMapPickPoint={(lat, lon) => {
            setSelectedPoiId(null);
            setTargetPointMode('custom-point');
            setCustomMapPoint({
              lat,
              lon,
              label: `Ponto (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
            });
          }}
          pickedPoint={customMapPoint}
          navigationMode={wazeNavActive || navSpeedFullscreen}
          driving3dMode={navSpeedFullscreen || wazeNavActive}
          headingUp={navSpeedFullscreen || wazeNavActive ? drivingHeadingUp : undefined}
          drivingTheme={navSpeedFullscreen ? drivingMapTheme : undefined}
          recenterTrigger={drivingRecenterTick}
          onUserPanChanged={setDrivingMapUserPaused}
          free3dActive={isFree3dActive}
          onToggleFree3d={handleToggleFree3d}
          hideBuiltInTopControls={navSpeedFullscreen}
          navHeadingDeg={headingDeg}
          transitRoute={
            transitDestination && currentPos
              ? {
                  toLat: transitDestination.lat,
                  toLon: transitDestination.lon,
                  label: transitDestination.name,
                  color: transitDestination.color,
                  routeLatLngs: osrmGuidance?.remainingGeometry ?? activeOsrmRoute?.geometryLatLng,
                }
              : null
          }
          onSelectWaypoint={(wp) => {
            setSelectedPoiId(wp.id);
            setTargetPointMode('start');
          }}
          forceFullscreen={navSpeedFullscreen ? true : undefined}
          onFullscreenToggle={navSpeedFullscreen ? exitSpeedNavigation : undefined}
          fullscreenTopOverlay={
            !navSpeedFullscreen ? (
              <SurveyFullscreenClockPill clockOffsetMs={settings.clockOffsetMs} />
            ) : undefined
          }
          fullscreenZoomBottomClass={
            navSpeedFullscreen ? 'bottom-[198px] sm:bottom-[210px]' : 'bottom-[148px] sm:bottom-[158px]'
          }
          fullscreenOverlayFullWidth
          fullscreenOverlay={
            !navSpeedFullscreen ? (
              <div className="rounded-2xl border border-white/20 bg-[#0A0D14]/92 px-3.5 py-4 text-white shadow-2xl backdrop-blur-md">
                {renderMapTelemetryRow()}
              </div>
            ) : undefined
          }
          fullscreenCanvasHud={
            navSpeedFullscreen
              ? (() => {
                  const isFreeNav = targetPointMode === 'free';
                  const scopedGuidance = isFreeNav || selectedPoiId || targetPointMode === 'custom-point' ? null : guidance;
                  const activeKind: ManeuverKind =
                    osrmGuidance?.nextKind ??
                    scopedGuidance?.kind ??
                    (transitDestination ? 'straight' : 'finish');
                  const distM = isFreeNav
                    ? null
                    : osrmGuidance?.distToManeuverM ??
                      scopedGuidance?.distToManeuverM ??
                      (transitDestination?.distM !== null && transitDestination?.distM !== undefined
                        ? Math.round(transitDestination.distM)
                        : null);
                  const formattedDist = isFreeNav
                    ? headingDeg !== null
                      ? `${Math.round(headingDeg)}°`
                      : '3D'
                    : distM === null
                      ? 'GPS'
                      : distM >= 1000
                        ? `${(distM / 1000).toFixed(1).replace('.', ',')} km`
                        : `${distM} m`;
                  const primaryHeadline = isFreeNav
                    ? 'Navegação Livre 3D'
                    : isRecalculatingRoute
                      ? 'Recalculando...'
                      : osrmGuidance?.nextRoadName
                        ? osrmGuidance.nextRoadName
                        : osrmGuidance
                          ? osrmGuidance.nextInstruction
                          : transitDestination?.name || scopedGuidance?.instruction || 'Siga pela rota';
                  const primarySubtitle = isFreeNav
                    ? 'Acompanhando GPS em tempo real'
                    : isRecalculatingRoute
                      ? 'Atualizando trajeto'
                      : osrmGuidance?.nextRoadName
                        ? osrmGuidance.nextInstruction
                        : transitDestination
                          ? `Rumo a ${transitDestination.name}`
                          : scopedGuidance?.targetLabel || '';

                  const displayLanes = isFreeNav
                    ? []
                    : buildDisplayLanes(activeKind, osrmGuidance?.nextLanes);
                  const hasFollowing = Boolean(
                    !isFreeNav &&
                      osrmGuidance?.followingKind &&
                      (osrmGuidance?.followingRoadName || osrmGuidance?.followingInstruction)
                  );
                  const followingDistLabel =
                    osrmGuidance?.followingDistM !== null &&
                    osrmGuidance?.followingDistM !== undefined
                      ? osrmGuidance.followingDistM >= 1000
                        ? `${(osrmGuidance.followingDistM / 1000).toFixed(1).replace('.', ',')} km`
                        : `${osrmGuidance.followingDistM} m`
                      : null;

                  const etaMinutes = isFreeNav
                    ? null
                    : osrmGuidance
                      ? osrmGuidance.etaMin
                      : transitDestination?.distM !== null && transitDestination?.distM !== undefined
                        ? Math.max(
                            1,
                            Math.round(
                              (transitDestination.distM / 1000 / Math.max(25, speedKmh || 50)) * 60
                            )
                          )
                        : scopedGuidance
                          ? Math.max(1, Math.round((scopedGuidance.remainingTotalKm / 50) * 60))
                          : null;
                  const remainingKmVal = isFreeNav
                    ? null
                    : osrmGuidance
                      ? osrmGuidance.remainingTotalKm
                      : transitDestination?.distM !== null && transitDestination?.distM !== undefined
                        ? transitDestination.distM / 1000
                        : scopedGuidance
                          ? scopedGuidance.remainingTotalKm
                          : null;
                  const progressPct = isFreeNav
                    ? 0
                    : osrmGuidance
                      ? osrmGuidance.progressPct
                      : scopedGuidance
                        ? scopedGuidance.progressPct
                        : 0;
                  const etaArrivalDate =
                    etaMinutes !== null
                      ? new Date(drivingClockNowMs + settings.clockOffsetMs + etaMinutes * 60_000)
                      : null;
                  const etaClockLabel = etaArrivalDate
                    ? `${String(etaArrivalDate.getHours()).padStart(2, '0')}:${String(
                        etaArrivalDate.getMinutes()
                      ).padStart(2, '0')}`
                    : '--:--';
                  const themeLabel =
                    drivingMapTheme === 'satellite'
                      ? 'Satélite'
                      : drivingMapTheme === 'dark'
                        ? 'Escuro'
                        : 'Claro';

                  return (
                    <>
                      {/* 1) CANTO SUPERIOR ESQUERDO — Bloco Azul Sygic + Barra de Faixas (Lanes) */}
                      <div className="pointer-events-auto absolute top-[max(10px,env(safe-area-inset-top))] left-2.5 z-50 max-w-[min(60vw,300px)] sm:max-w-[330px]">
                        <div
                          className={`flex items-center gap-2.5 px-3 py-2 text-white shadow-2xl border ${
                            isRecalculatingRoute
                              ? 'border-amber-300/60 bg-[#B45309]'
                              : 'border-white/20 bg-[#0B57D0]'
                          } ${displayLanes.length > 0 ? 'rounded-t-2xl' : 'rounded-2xl'}`}
                        >
                          <div className="flex shrink-0 items-center justify-center rounded-xl bg-black/20 p-2">
                            {isFreeNav ? (
                              <Navigation className="h-9 w-9 text-white" />
                            ) : osrmGuidance ? (
                              renderManeuverIcon(
                                osrmGuidance.nextKind,
                                'h-9 w-9 text-white',
                                osrmGuidance.nextExitNumber
                              )
                            ) : scopedGuidance ? (
                              renderManeuverIcon(scopedGuidance.kind, 'h-9 w-9 text-white')
                            ) : (
                              <ArrowUp
                                className="h-9 w-9 text-white transition-transform duration-200"
                                style={{
                                  transform: transitDestination
                                    ? `rotate(${Math.round(transitDestination.relArrowDeg)}deg)`
                                    : undefined,
                                }}
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1 leading-tight">
                            <p className="font-mono text-2xl sm:text-[28px] font-black leading-none tracking-tight text-white tabular-nums">
                              {formattedDist}
                            </p>
                            <p className="mt-0.5 truncate text-xs sm:text-sm font-extrabold text-white">
                              {primaryHeadline}
                            </p>
                            {primarySubtitle && (
                              <p className="truncate text-[10px] sm:text-[11px] font-semibold text-blue-100/90">
                                {primarySubtitle}
                              </p>
                            )}
                          </div>
                        </div>

                        {displayLanes.length > 0 && (
                          <div className="flex items-center justify-center rounded-b-xl border-x border-b border-white/15 bg-[#11151E]/95 px-2 py-1.5 shadow-xl">
                            {displayLanes.map((lane, idx) => (
                              <div
                                key={idx}
                                className={`flex items-center justify-center px-2 ${
                                  idx > 0 ? 'border-l border-dashed border-white/25' : ''
                                }`}
                              >
                                {renderLaneIndicationArrow(
                                  lane.indications[0] ?? 'straight',
                                  lane.valid
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 2) CANTO SUPERIOR DIREITO — Limite de Velocidade + Vel. Atual Sobreposta + Próxima Manobra + Sair */}
                      <div className="pointer-events-auto absolute top-[max(10px,env(safe-area-inset-top))] right-2.5 z-50 flex flex-col items-end gap-1.5">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center">
                            <button
                              type="button"
                              onClick={() => setShowDrivingSpeedLimitPopover((v) => !v)}
                              title="Toque para ajustar o limite de velocidade"
                              className="relative z-10 flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-full border-[3.5px] border-black bg-white text-black shadow-xl active:scale-95"
                            >
                              <span className="font-mono text-base font-black leading-none tabular-nums">
                                {reccePrefs.enabled ? reccePrefs.speedLimitKmh : 'Liv'}
                              </span>
                            </button>

                            <div
                              className={`-ml-3 flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full border-[3px] border-white bg-[#DC2626] text-white shadow-2xl ${
                                recceZone === 'over' ? 'animate-pulse ring-4 ring-red-400/75' : ''
                              }`}
                            >
                              <span className="font-mono text-2xl font-black leading-none tracking-tight tabular-nums">
                                {speedKmh}
                              </span>
                              <span className="text-[9px] font-bold uppercase opacity-90">
                                km/h
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={exitSpeedNavigation}
                            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/20 bg-[#0B0E14]/90 text-white shadow-xl hover:border-red-400 hover:bg-[#DC2626] active:scale-95 transition-colors"
                            aria-label="Sair da navegação 3D"
                            title="Sair da navegação"
                          >
                            <X className="h-5 w-5 stroke-[2.5]" />
                          </button>
                        </div>

                        {/* Mini Card Branco: Manobra Seguinte */}
                        {hasFollowing && osrmGuidance?.followingKind && (
                          <div className="inline-flex items-center gap-1.5 rounded-xl border border-black/15 bg-white px-2.5 py-1 text-slate-950 shadow-xl">
                            {renderManeuverIcon(
                              osrmGuidance.followingKind,
                              'h-4 w-4 text-slate-950',
                              osrmGuidance.followingExitNumber
                            )}
                            <span className="font-mono text-xs font-black tabular-nums">
                              {followingDistLabel || osrmGuidance.followingRoadName || ''}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* 3) Controles Discretos na Lateral Direita (Recentralizar, Camada, Voz) */}
                      <div className="pointer-events-auto absolute right-2.5 top-[44%] -translate-y-1/2 z-40 flex flex-col items-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setDrivingHeadingUp(true);
                            setDrivingMapUserPaused(false);
                            setDrivingRecenterTick((t) => t + 1);
                          }}
                          className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-extrabold shadow-xl transition-colors active:scale-95 ${
                            drivingMapUserPaused
                              ? 'border-sky-300 bg-sky-500 text-slate-950'
                              : 'border-white/20 bg-[#0D1118]/88 text-white/95 hover:border-white/40'
                          }`}
                          title="Recentralizar câmera 3D no carro"
                        >
                          <LocateFixed className="h-4 w-4 shrink-0" />
                          <span className="hidden sm:inline">Recentralizar</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setDrivingMapTheme((prev) =>
                              prev === 'satellite' ? 'dark' : prev === 'dark' ? 'light' : 'satellite'
                            )
                          }
                          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/20 bg-[#0D1118]/88 px-2.5 text-[11px] font-extrabold text-white shadow-xl transition-colors hover:border-white/40 active:scale-95"
                          title="Alternar camada do mapa (Satélite / Escuro / Claro)"
                        >
                          <Layers className="h-4 w-4 shrink-0 text-amber-400" />
                          <span>{themeLabel}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setWazeVoiceEnabled((prev) => {
                              const next = !prev;
                              if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                                try {
                                  window.speechSynthesis.cancel();
                                  if (next) {
                                    const utter = new SpeechSynthesisUtterance(
                                      'Instruções por voz ativadas'
                                    );
                                    utter.lang = 'pt-BR';
                                    utter.rate = 1.08;
                                    window.speechSynthesis.speak(utter);
                                  }
                                } catch {
                                  // ignore speech restrictions
                                }
                              }
                              return next;
                            });
                          }}
                          aria-label={wazeVoiceEnabled ? 'Silenciar voz' : 'Ativar voz'}
                          className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-extrabold shadow-xl transition-colors active:scale-95 ${
                            wazeVoiceEnabled
                              ? 'border-emerald-400/50 bg-[#0D1118]/88 text-emerald-300'
                              : 'border-white/20 bg-[#0D1118]/88 text-white/60'
                          }`}
                        >
                          {wazeVoiceEnabled ? (
                            <Volume2 className="h-4 w-4 shrink-0" />
                          ) : (
                            <VolumeX className="h-4 w-4 shrink-0" />
                          )}
                          <span>Voz</span>
                        </button>
                      </div>

                      {/* Popover Rápido de Limite de Velocidade */}
                      {showDrivingSpeedLimitPopover && (
                        <div className="pointer-events-auto absolute top-[86px] right-2.5 z-50 w-[min(86vw,290px)] rounded-2xl border border-white/20 bg-[#0B0E14]/95 px-3 py-2.5 text-white shadow-2xl">
                          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1.5">
                            <span className="text-[10px] font-extrabold tracking-wider text-white/85 uppercase">
                              Limite de Velocidade
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setReccePrefs((prev) => ({ ...prev, enabled: !prev.enabled }))
                              }
                              className={`rounded-md px-2 py-0.5 text-[10px] font-black uppercase ${
                                reccePrefs.enabled
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                                  : 'bg-white/10 text-white/60 border border-white/15'
                              }`}
                            >
                              {reccePrefs.enabled ? 'Ativo' : 'Off'}
                            </button>
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-1.5 font-mono tabular-nums">
                            <button
                              type="button"
                              onClick={() =>
                                setReccePrefs((prev) => ({
                                  ...prev,
                                  enabled: true,
                                  speedLimitKmh: Math.max(10, prev.speedLimitKmh - 5),
                                }))
                              }
                              className="inline-flex h-10 w-11 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-xs font-extrabold text-white active:scale-95"
                            >
                              -5
                            </button>
                            <div className="flex items-baseline justify-center gap-1 rounded-xl border border-white/20 bg-black/60 px-2.5 py-1">
                              <input
                                type="number"
                                inputMode="numeric"
                                min={10}
                                max={200}
                                value={reccePrefs.speedLimitKmh}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  if (Number.isFinite(val)) {
                                    setReccePrefs((prev) => ({
                                      ...prev,
                                      enabled: true,
                                      speedLimitKmh: Math.max(10, Math.min(200, Math.round(val))),
                                    }));
                                  }
                                }}
                                aria-label="Limite de Velocidade em km/h"
                                className="w-14 bg-transparent text-center font-mono text-lg font-black text-white focus:outline-none"
                              />
                              <span className="text-[10px] font-bold text-white/70 uppercase">km/h</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setReccePrefs((prev) => ({
                                  ...prev,
                                  enabled: true,
                                  speedLimitKmh: Math.min(200, prev.speedLimitKmh + 5),
                                }))
                              }
                              className="inline-flex h-10 w-11 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-xs font-extrabold text-white active:scale-95"
                            >
                              +5
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowDrivingSpeedLimitPopover(false)}
                              className="inline-flex h-10 items-center justify-center rounded-xl border border-white/20 bg-white/10 px-2.5 text-[11px] font-extrabold text-white uppercase active:scale-95"
                            >
                              OK
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 4) BARRA INFERIOR TRANSLÚCIDA AMPLIADA PARA USO NO CARRO (TRIP + VELOCIDADE + ODÔMETRO + ETA) */}
                      <div className="pointer-events-auto absolute bottom-[max(10px,env(safe-area-inset-bottom))] inset-x-2 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-[min(96vw,680px)] z-50 rounded-2xl border border-white/20 bg-[#0A0D14]/92 px-3.5 py-4 text-white shadow-2xl backdrop-blur-md">
                        {/* Barra de Progresso + Distância restante / Tempo / ETA (somente quando há destino ativo) */}
                        {!isFreeNav && (
                          <div className="pb-2.5 mb-2.5 border-b border-white/12 space-y-1.5">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                              <div
                                className="h-full rounded-full bg-[#38BDF8] transition-all duration-300"
                                style={{ width: `${Math.min(100, Math.max(4, Math.round(progressPct)))}%` }}
                              />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums leading-none">
                              <div className="flex items-baseline gap-2.5">
                                <span className="text-base sm:text-lg font-black text-white">
                                  {remainingKmVal !== null
                                    ? `${remainingKmVal.toFixed(1).replace('.', ',')} km`
                                    : '-- km'}
                                </span>
                                <span className="text-sm sm:text-base font-extrabold text-emerald-300">
                                  {etaMinutes !== null ? `${etaMinutes} min` : '-- min'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                {!isOnline && (
                                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-sky-300 uppercase">
                                    Offline
                                  </span>
                                )}
                                <span className="text-base sm:text-lg font-black text-white">
                                  ETA {etaClockLabel}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Linha Principal de Telemetria (TRIP | VELOCIDADE | ODÔM. TOTAL) */}
                        {renderMapTelemetryRow()}
                      </div>
                    </>
                  );
                })()
              : undefined
          }
          containerClassName="relative h-64 w-full overflow-hidden rounded-xl border border-[#2A2D35] bg-[#000000] sm:h-80"
        />
      </section>

      {/* BLOCO C: Grade Alinhada 2x2 de Ferramentas */}
      <section className="space-y-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".kml,.kmz,.gpx,.geojson,.json"
          onChange={handleImportFile}
          className="hidden"
        />
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#2A2D35] bg-[#121316] p-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#2A2D35] bg-[#181A1F] px-2.5 text-xs font-bold text-white/90 hover:border-white/25 transition-colors"
          >
            <Upload className="h-3.5 w-3.5 shrink-0 text-[#8E95A5]" />
            <span className="truncate">Importar KML/KMZ</span>
          </button>

          <button
            type="button"
            disabled={offlineDownloading || (mergedTracks.length === 0 && mergedWaypoints.length === 0)}
            onClick={() => {
              void handleDownloadSurveyOfflineMap();
            }}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#2A2D35] bg-[#181A1F] px-2.5 text-xs font-bold text-white/90 hover:border-white/25 disabled:opacity-45 transition-colors"
          >
            <Download className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="truncate">
              {activeOfflinePack
                ? `Offline (${formatBytesCompact(activeOfflinePack.estimatedBytes)})`
                : 'Baixar Mapa Offline'}
            </span>
          </button>

          <button
            type="button"
            disabled={mergedTracks.length === 0}
            onClick={() => setShowRallyOverviewModal(true)}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#2A2D35] bg-[#181A1F] px-2.5 text-xs font-bold text-white/90 hover:border-white/25 disabled:opacity-45 transition-colors"
          >
            <MapIcon className="h-3.5 w-3.5 shrink-0 text-[#8E95A5]" />
            <span className="truncate">Mapa da Prova</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSecondaryDrawer((v) => !v)}
            className={`inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition-colors ${
              showSecondaryDrawer
                ? 'border-white/25 bg-[#222630] text-white'
                : 'border-[#2A2D35] bg-[#181A1F] text-white/90 hover:border-white/25'
            }`}
          >
            <Wrench className="h-3.5 w-3.5 shrink-0 text-[#8E95A5]" />
            <span className="truncate">Odômetro / Trip</span>
            {showSecondaryDrawer ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
        </div>

        {importedGeo && showSecondaryDrawer && (
          <div className="flex justify-end px-1">
            <button
              type="button"
              onClick={handleClearImportedGeo}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#8E95A5] hover:text-white transition-colors"
            >
              <X className="h-3.5 w-3.5" />
              <span>Limpar KML/KMZ importado</span>
            </button>
          </div>
        )}

        {offlineDownloading && offlineProg && (
          <div className="rounded-xl border border-[#2A2D35] bg-[#121316] px-3 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className="truncate font-bold text-white">
                {offlineProg.label} ({formatBytesCompact(offlineProg.bytesDownloaded)})
              </span>
              <button
                type="button"
                onClick={() => offlineAbortRef.current?.abort()}
                className="shrink-0 rounded border border-[#2A2D35] bg-[#181A1F] px-2 py-0.5 text-[10px] font-bold text-[#8E95A5] hover:text-white uppercase"
              >
                Cancelar
              </button>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-150"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((offlineProg.completed / Math.max(1, offlineProg.total)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {showSecondaryDrawer && (
          <div className="space-y-3 rounded-2xl border border-[#2A2D35] bg-[#121316] p-3">
            {/* Sub-header Odômetro: Fonte GPS/Sim + Campos Visíveis */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A2D35] pb-2.5">
              <div className="inline-flex rounded-lg border border-[#2A2D35] bg-[#181A1F] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSource('gps');
                    setSimRunning(false);
                  }}
                  className={`min-h-[34px] rounded-md px-3 text-xs font-bold whitespace-nowrap transition-colors ${
                    source === 'gps' ? 'bg-[#262A34] text-white' : 'text-[#8E95A5] hover:text-white'
                  }`}
                >
                  GPS
                </button>
                <button
                  type="button"
                  onClick={() => setSource('simulator')}
                  className={`min-h-[34px] rounded-md px-3 text-xs font-bold whitespace-nowrap transition-colors ${
                    source === 'simulator'
                      ? 'bg-[#262A34] text-white'
                      : 'text-[#8E95A5] hover:text-white'
                  }`}
                >
                  Simulador
                </button>
              </div>

              <div className="flex items-center gap-2">
                <SurveyClockBadge clockOffsetMs={settings.clockOffsetMs} />
                <button
                  type="button"
                  onClick={() => setShowGaugeConfig((v) => !v)}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-xs font-bold whitespace-nowrap transition-colors ${
                    showGaugeConfig
                      ? 'border-white/25 bg-[#222630] text-white'
                      : 'border-[#2A2D35] bg-[#181A1F] text-[#8E95A5] hover:text-white'
                  }`}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>Campos</span>
                </button>
              </div>
            </div>

            {showGaugeConfig && (
              <div className="grid grid-cols-2 gap-1.5 text-[11px] sm:grid-cols-3">
                {(
                  [
                    ['total', 'Odômetro Total'],
                    ['trip', 'Hodômetro Trip'],
                    ['speed', 'Vel. Atual'],
                    ['avgSpeed', 'Vel. Média'],
                    ['maxSpeed', 'Vel. Máxima'],
                    ['officialClock', 'Horário CH (GPS)'],
                    ['altitude', 'Altitude'],
                    ['gpsAccuracy', 'Sinal GPS'],
                    ['heading', 'Rumo (CAP)'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center justify-between gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-2.5 py-1.5 text-[var(--ps-text)]"
                  >
                    <span className="truncate font-semibold">{label}</span>
                    <input
                      type="checkbox"
                      checked={gaugeVisibility[key]}
                      onChange={(e) =>
                        setGaugeVisibility((prev) => ({
                          ...prev,
                          [key]: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--ps-accent)]"
                    />
                  </label>
                ))}
              </div>
            )}

            {source === 'simulator' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[#181A1F] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSimRunning((v) => !v)}
                    className={`min-h-[38px] rounded-xl px-4 text-xs font-extrabold uppercase ${
                      simRunning
                        ? 'border border-[var(--ps-border-strong)] bg-[var(--ps-card)] text-[var(--ps-text)]'
                        : 'pitstop-btn-red'
                    }`}
                  >
                    {simRunning ? 'Pausar Simulador' : 'Iniciar Simulador'}
                  </button>
                  <span className="font-mono text-xs font-bold text-[var(--ps-amber)] tabular-nums">
                    {simSpeedKmh} km/h
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={140}
                  step={2}
                  value={simSpeedKmh}
                  onChange={(e) => setSimSpeedKmh(Number(e.target.value))}
                  className="flex-1 min-w-[160px] accent-[var(--ps-accent)]"
                  aria-label="Velocidade do simulador"
                />
              </div>
            )}

            {/* Primary Controls: PLAY / PAUSE & ZERAR */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsCounting((prev) => {
                    const next = !prev;
                    if (source === 'simulator') setSimRunning(next);
                    return next;
                  });
                }}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs sm:text-sm font-extrabold tracking-wider uppercase transition-colors ${
                  isCounting
                    ? 'border-white/25 bg-[#1E222B] text-white'
                    : 'border-[#2A2D35] bg-[#181A1F] text-[#8E95A5] hover:border-white/25 hover:text-white'
                }`}
              >
                {isCounting ? (
                  <>
                    <Pause className="h-4 w-4 fill-current shrink-0" />
                    <span className="truncate">Pausar Contagem</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current shrink-0" />
                    <span className="truncate">Play Contagem</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleResetAllSurvey}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#2A2D35] bg-[#181A1F] px-3 text-xs sm:text-sm font-extrabold tracking-wider text-white/90 uppercase hover:border-white/25 transition-colors"
              >
                <RotateCcw className="h-4 w-4 shrink-0 text-[#8E95A5]" />
                <span className="truncate">Zerar Tudo</span>
              </button>
            </div>

            {/* Unified Odometer Total & Trip Blocks (Meters + KM, Tap-to-Edit Keyboard Input) */}
            {(gaugeVisibility.total || gaugeVisibility.trip) && (
              <div
                className={`grid grid-cols-1 gap-3 ${
                  gaugeVisibility.total && gaugeVisibility.trip ? 'sm:grid-cols-2' : ''
                }`}
              >
                {gaugeVisibility.total && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <span className="ps-label">Odômetro Total</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTotalKm(0);
                          simProgressKmRef.current = 0;
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Zerar</span>
                      </button>
                    </div>

                    {editingTotalOdo ? (
                      <div className="my-2.5 space-y-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            autoFocus
                            value={totalOdoInput}
                            onChange={(e) => setTotalOdoInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') applyOdometerKeyboardValue('total', totalOdoInput);
                              if (e.key === 'Escape') setEditingTotalOdo(false);
                            }}
                            aria-label="Editar Odômetro Total"
                            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-card-deep)] px-3 text-center font-mono text-2xl font-black text-[var(--ps-text)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const nextUnit = odoEditUnit === 'm' ? 'km' : 'm';
                              setOdoEditUnit(nextUnit);
                              setTotalOdoInput(
                                nextUnit === 'm' ? String(totalMeters) : totalKm.toFixed(3)
                              );
                            }}
                            className="min-h-[44px] rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 font-mono text-xs font-extrabold text-[var(--ps-amber)] uppercase"
                          >
                            {odoEditUnit}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingTotalOdo(false)}
                            className="min-h-[38px] rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card)] text-xs font-bold text-[var(--ps-muted)]"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => applyOdometerKeyboardValue('total', totalOdoInput)}
                            className="pitstop-btn-red min-h-[38px] rounded-xl text-xs font-extrabold"
                          >
                            Confirmar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setTotalOdoInput(odoEditUnit === 'm' ? String(totalMeters) : totalKm.toFixed(3));
                          setEditingTotalOdo(true);
                        }}
                        title="Toque para digitar a metragem desejada"
                        className="group my-2 flex min-w-0 flex-col items-center justify-center rounded-xl border border-transparent py-1.5 transition-colors hover:border-[var(--ps-border-strong)] hover:bg-[var(--ps-card)]"
                      >
                        <span className="max-w-full truncate font-mono text-[clamp(1.75rem,8.5vw,3rem)] leading-none font-black tracking-tight text-[var(--ps-text)] tabular-nums">
                          {totalMeters.toLocaleString('pt-BR')}{' '}
                          <span className="text-base sm:text-lg font-bold text-[var(--ps-muted)]">m</span>
                        </span>
                        <span className="mt-1 inline-flex items-center gap-1.5 font-mono text-sm font-bold text-[var(--ps-muted)] tabular-nums">
                          <span>{totalKm.toFixed(2).replace('.', ',')} km</span>
                          <Pencil className="h-3 w-3 opacity-60 group-hover:text-[var(--ps-accent)]" />
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {gaugeVisibility.trip && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setRegressive((v) => !v)}
                        className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold uppercase ${
                          regressive
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-text)]'
                            : 'border-[var(--ps-border-strong)] bg-[var(--ps-card)] text-[var(--ps-amber)]'
                        }`}
                      >
                        Trip: {regressive ? 'Regressivo' : 'Progressivo'}
                      </button>

                      <div className="flex items-center gap-1.5">
                        {regressive &&
                          (editingTarget ? (
                            <input
                              type="number"
                              inputMode="decimal"
                              step="any"
                              autoFocus
                              value={targetInput}
                              onChange={(e) => setTargetInput(e.target.value)}
                              onBlur={() => {
                                const n = Number(targetInput.replace(',', '.'));
                                if (Number.isFinite(n) && n > 0) setTargetKm(n);
                                setEditingTarget(false);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const n = Number(targetInput.replace(',', '.'));
                                  if (Number.isFinite(n) && n > 0) setTargetKm(n);
                                  setEditingTarget(false);
                                }
                              }}
                              className="w-24 rounded-lg border border-[var(--ps-accent)] bg-[var(--ps-card-deep)] px-2 py-0.5 text-center font-mono text-xs font-bold text-[var(--ps-text)] focus:outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setTargetInput(targetKm.toFixed(2));
                                setEditingTarget(true);
                              }}
                              className="rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ps-muted)]"
                            >
                              Alvo: {targetKm.toFixed(2)} km
                            </button>
                          ))}

                        <button
                          type="button"
                          onClick={() => setTripKm(0)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Zerar Trip</span>
                        </button>
                      </div>
                    </div>

                    {editingTripOdo ? (
                      <div className="my-2.5 space-y-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            autoFocus
                            value={tripOdoInput}
                            onChange={(e) => setTripOdoInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') applyOdometerKeyboardValue('trip', tripOdoInput);
                              if (e.key === 'Escape') setEditingTripOdo(false);
                            }}
                            aria-label="Editar Trip Parcial"
                            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--ps-accent)] bg-[var(--ps-card-deep)] px-3 text-center font-mono text-2xl font-black text-[var(--ps-amber)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const nextUnit = odoEditUnit === 'm' ? 'km' : 'm';
                              setOdoEditUnit(nextUnit);
                              setTripOdoInput(
                                nextUnit === 'm' ? String(tripMeters) : displayedTripKm.toFixed(3)
                              );
                            }}
                            className="min-h-[44px] rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 font-mono text-xs font-extrabold text-[var(--ps-amber)] uppercase"
                          >
                            {odoEditUnit}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingTripOdo(false)}
                            className="min-h-[38px] rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card)] text-xs font-bold text-[var(--ps-muted)]"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => applyOdometerKeyboardValue('trip', tripOdoInput)}
                            className="pitstop-btn-red min-h-[38px] rounded-xl text-xs font-extrabold"
                          >
                            Confirmar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setTripOdoInput(
                            odoEditUnit === 'm' ? String(tripMeters) : displayedTripKm.toFixed(3)
                          );
                          setEditingTripOdo(true);
                        }}
                        title="Toque para digitar a metragem do Trip"
                        className="group my-2 flex min-w-0 flex-col items-center justify-center rounded-xl border border-transparent py-1.5 transition-colors hover:border-[var(--ps-border-strong)] hover:bg-[var(--ps-card)]"
                      >
                        <span className="max-w-full truncate font-mono text-[clamp(1.75rem,8.5vw,3rem)] leading-none font-black tracking-tight text-[var(--ps-amber)] tabular-nums">
                          {tripMeters.toLocaleString('pt-BR')}{' '}
                          <span className="text-base sm:text-lg font-bold opacity-75">m</span>
                        </span>
                        <span className="mt-1 inline-flex items-center gap-1.5 font-mono text-sm font-bold text-[var(--ps-amber)] opacity-85 tabular-nums">
                          <span>{displayedTripKm.toFixed(2).replace('.', ',')} km</span>
                          <Pencil className="h-3 w-3 opacity-60 group-hover:text-[var(--ps-accent)]" />
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Live Speed & Telemetry Cards */}
            {(gaugeVisibility.speed || gaugeVisibility.avgSpeed || gaugeVisibility.maxSpeed) && (
              <div className="grid grid-cols-3 gap-2 sm:gap-2.5 font-mono tabular-nums">
                {gaugeVisibility.speed && (
                  <div
                    className={`min-w-0 rounded-2xl border p-2.5 sm:p-3 text-center transition-colors ${
                      recceZone === 'over'
                        ? 'animate-pulse border-red-500 bg-red-950/80'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                    }`}
                  >
                    <p className="ps-label truncate">Vel. Atual</p>
                    <p
                      className={`mt-1 text-[clamp(1.6rem,7.2vw,2.35rem)] leading-none font-black ${
                        recceZone === 'over'
                          ? 'text-[#FF2A2A]'
                          : recceZone === 'warning'
                            ? 'text-[var(--ps-amber)]'
                            : 'text-[var(--ps-text)]'
                      }`}
                    >
                      {speedKmh}
                    </p>
                    <p className="mt-1 text-[10px] font-bold text-[var(--ps-accent)]">KM/H</p>
                  </div>
                )}

                {gaugeVisibility.avgSpeed && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3 text-center">
                    <p className="ps-label truncate">Vel. Média</p>
                    <p className="mt-1 text-[clamp(1.6rem,7.2vw,2.35rem)] leading-none font-black text-[var(--ps-emerald)]">
                      {avgSpeedKmh}
                    </p>
                    <p className="mt-1 text-[10px] text-[var(--ps-muted)]">KM/H</p>
                  </div>
                )}

                {gaugeVisibility.maxSpeed && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3 text-center">
                    <p className="ps-label truncate">Vel. Máxima</p>
                    <p className="mt-1 text-[clamp(1.6rem,7.2vw,2.35rem)] leading-none font-black text-[var(--ps-amber)]">
                      {maxSpeedKmh}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setMaxSpeedKmh(0);
                        avgSpeedSumRef.current = 0;
                        avgSpeedCountRef.current = 0;
                        setAvgSpeedKmh(0);
                      }}
                      className="mt-1 text-[10px] text-[var(--ps-muted)] hover:text-[var(--ps-text)] underline"
                    >
                      limpar
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Limite de Velocidade (em destaque logo abaixo dos cards de velocidade) */}
            <div
              className={`rounded-2xl border p-3 transition-colors ${
                recceZone === 'over'
                  ? 'border-red-500 bg-red-950/80 text-red-100'
                  : recceZone === 'warning'
                    ? 'border-amber-400 bg-amber-950/45'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {recceZone === 'over' || recceZone === 'warning' ? (
                    <AlertTriangle
                      className={`h-4 w-4 shrink-0 ${
                        recceZone === 'over' ? 'text-red-300' : 'text-[var(--ps-amber)]'
                      }`}
                    />
                  ) : (
                    <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                  )}
                  <span className="truncate text-xs font-extrabold tracking-wide uppercase">
                    Limite de Velocidade
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {reccePrefs.enabled && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setReccePrefs((p) => ({
                            ...p,
                            speedLimitKmh: Math.max(10, p.speedLimitKmh - 5),
                          }))
                        }
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] font-mono text-sm font-black text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                        aria-label="Diminuir limite em 5 km/h"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={10}
                        max={200}
                        step={5}
                        value={reccePrefs.speedLimitKmh}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isFinite(n)) {
                            setReccePrefs((p) => ({
                              ...p,
                              speedLimitKmh: Math.min(200, Math.max(10, Math.round(n))),
                            }));
                          }
                        }}
                        aria-label="Limite de velocidade em km/h"
                        className="h-8 w-14 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-center font-mono text-xs font-extrabold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setReccePrefs((p) => ({
                            ...p,
                            speedLimitKmh: Math.min(200, p.speedLimitKmh + 5),
                          }))
                        }
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] font-mono text-sm font-black text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                        aria-label="Aumentar limite em 5 km/h"
                      >
                        +
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setReccePrefs((p) => ({ ...p, soundEnabled: !p.soundEnabled }))
                    }
                    title={reccePrefs.soundEnabled ? 'Silenciar alerta' : 'Ativar alerta'}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                  >
                    {reccePrefs.soundEnabled ? (
                      <Volume2 className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setReccePrefs((p) => ({ ...p, enabled: !p.enabled }))
                    }
                    className={`h-8 rounded-lg px-2.5 text-[11px] font-extrabold uppercase ${
                      reccePrefs.enabled
                        ? 'pitstop-btn-red'
                        : 'border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                    }`}
                  >
                    {reccePrefs.enabled ? 'Ativo' : 'Off'}
                  </button>
                </div>
              </div>

              {reccePrefs.enabled && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--ps-card-deep)]">
                    <div
                      className={`h-full transition-all duration-150 ${
                        recceZone === 'over'
                          ? 'bg-[#FF2A2A]'
                          : recceZone === 'warning'
                            ? 'bg-amber-400'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${speedPctOfLimit}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                    <span>
                      {speedKmh} / {reccePrefs.speedLimitKmh} km/h
                    </span>
                    {recceOverCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecceOverCount(0);
                          setReccePeakSpeedKmh(0);
                        }}
                        className="text-red-400 underline hover:text-[var(--ps-text)]"
                      >
                        {recceOverCount}x acima (Pico {reccePeakSpeedKmh}) · limpar
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {(gaugeVisibility.officialClock ||
              gaugeVisibility.altitude ||
              gaugeVisibility.gpsAccuracy ||
              gaugeVisibility.heading) && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono tabular-nums">
                {gaugeVisibility.officialClock && (
                  <SurveyOfficialClockCard clockOffsetMs={settings.clockOffsetMs} />
                )}

                {gaugeVisibility.altitude && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3 text-center">
                    <p className="ps-label truncate">Altitude</p>
                    <p className="mt-1 text-[clamp(1.25rem,5.4vw,1.85rem)] leading-none font-black text-[var(--ps-text)]">
                      {altitudeM !== null ? `${altitudeM}m` : '--'}
                    </p>
                    <p className="mt-1 inline-flex items-center justify-center gap-1 text-[10px] text-[var(--ps-muted)]">
                      <Mountain className="h-3 w-3" />
                      <span>Elevação</span>
                    </p>
                  </div>
                )}

                {gaugeVisibility.gpsAccuracy && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3 text-center">
                    <p className="ps-label truncate">Sinal GPS</p>
                    <p className="mt-1 text-[clamp(1.25rem,5.4vw,1.85rem)] leading-none font-black text-[var(--ps-emerald)]">
                      {gpsAccuracy !== null ? `±${gpsAccuracy}m` : '--'}
                    </p>
                    <p className="mt-1 text-[10px] text-[var(--ps-muted)]">
                      {source === 'simulator' ? 'Simulador' : 'Receptor'}
                    </p>
                  </div>
                )}

                {gaugeVisibility.heading && (
                  <div className="min-w-0 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5 sm:p-3 text-center">
                    <p className="ps-label truncate">Rumo (CAP)</p>
                    <p className="mt-1 text-[clamp(1.25rem,5.4vw,1.85rem)] leading-none font-black text-[var(--ps-text)]">
                      {headingDeg !== null ? `${headingDeg}°` : '--'}
                    </p>
                    <p className="mt-1 text-[10px] text-[var(--ps-muted)]">Direção</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
        </>
      )}

      {(() => {
        const activeFolderId = loadedTrack?.folderId;
        const activeFolderName = loadedTrack?.folderName || importedGeo?.documentName;
        const folderTracks =
          activeFolderId || activeFolderName
            ? mergedTracks.filter(
                (t) =>
                  (activeFolderId && t.folderId === activeFolderId) ||
                  (activeFolderName && t.folderName === activeFolderName)
              )
            : mergedTracks;
        const overviewTracks = folderTracks.length > 0 ? folderTracks : mergedTracks;
        const folderWps =
          activeFolderId || activeFolderName
            ? mergedWaypoints.filter(
                (wp) =>
                  (activeFolderId && wp.folderId === activeFolderId) ||
                  (activeFolderName && wp.folderName === activeFolderName)
              )
            : mergedWaypoints;
        const overviewWps = folderWps.length > 0 ? folderWps : mergedWaypoints;
        return (
          <Suspense fallback={null}>
            <RallyOverviewMapModal
              isOpen={showRallyOverviewModal}
              rallyName={activeFolderName || 'Mapa da Prova'}
              tracks={overviewTracks}
              waypoints={overviewWps}
              activeTrackId={loadedTrack?.id}
              currentPos={currentPos}
              onClose={() => setShowRallyOverviewModal(false)}
              onSelectStage={(tr) => {
                setSelectedPoiId(null);
                setSelectedTrackIdOverride(tr.id);
                const idx = mergedTracks.findIndex((item) => item.id === tr.id);
                if (idx >= 0) setSelectedTrackIdx(idx);
                simProgressKmRef.current = 0;
                setShowRallyOverviewModal(false);
              }}
              onNavigateToStage={(tr) => {
                setSelectedPoiId(null);
                setSelectedTrackIdOverride(tr.id);
                const idx = mergedTracks.findIndex((item) => item.id === tr.id);
                if (idx >= 0) setSelectedTrackIdx(idx);
                simProgressKmRef.current = 0;
                setShowRallyOverviewModal(false);
                setWazeNavActive(true);
                setNavSpeedFullscreen(true);
              }}
              onNavigateToWaypoint={(wp) => {
                setSelectedPoiId(wp.id);
                setShowRallyOverviewModal(false);
                setWazeNavActive(true);
                setNavSpeedFullscreen(true);
              }}
            />
          </Suspense>
        );
      })()}

      {showMapTripEditModal && (
        <div
          className="fixed inset-0 z-[10010] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setShowMapTripEditModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/20 bg-[#12151C] p-4 text-white shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div>
                <p className="text-xs font-extrabold tracking-wider text-amber-400 uppercase">
                  Ajustar Trip (Roadbook)
                </p>
                <p className="text-[11px] text-white/65">
                  Atual: {displayedTripKm.toFixed(2).replace('.', ',')} km ({tripMeters.toLocaleString('pt-BR')} m)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMapTripEditModal(false)}
                aria-label="Fechar ajuste de Trip"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white/80 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="map-trip-edit-km-input"
                className="block text-[11px] font-bold tracking-wider text-white/80 uppercase"
              >
                Novo KM do Trip
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-amber-400/50 bg-black/50 px-3 py-2">
                <input
                  id="map-trip-edit-km-input"
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  value={mapTripEditInput}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setMapTripEditInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyMapTripKm();
                    if (e.key === 'Escape') setShowMapTripEditModal(false);
                  }}
                  placeholder="12,45"
                  className="min-w-0 flex-1 bg-transparent font-mono text-2xl font-bold text-amber-400 tabular-nums focus:outline-none"
                />
                <span className="font-mono text-sm font-bold text-white/70 uppercase">km</span>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={handleApplyMapTripKm}
                className="pitstop-btn-red flex min-h-[46px] w-full items-center justify-center rounded-xl text-sm font-extrabold tracking-wider uppercase active:scale-[0.99]"
              >
                APLICAR KM
              </button>

              <button
                type="button"
                onClick={() => {
                  tripKmRef.current = 0;
                  setTripKm(0);
                  setShowMapTripEditModal(false);
                }}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/60 bg-amber-500/20 text-sm font-extrabold tracking-wider text-amber-300 uppercase hover:bg-amber-500/30 active:scale-[0.99]"
              >
                <RotateCcw className="h-4 w-4 shrink-0" />
                <span>ZERAR TRIP (0,00 km)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
