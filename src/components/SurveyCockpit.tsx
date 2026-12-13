import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Box,
  Check,
  ChevronRight,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  Download,
  Eye,
  EyeOff,
  Flag,
  Folder,
  HardDrive,
  Layers,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Menu,
  Moon,
  MoreHorizontal,
  Mountain,
  Navigation,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  Route,
  Share2,
  ShieldAlert,
  Star,
  Sun,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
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
  isRemovedSerraVelhaTrack,
  minDistanceToTraceMeters,
  parseTrackFileToGeoResult,
  WEB_GPS_WATCH_OPTIONS,
  type ParsedGeoImportResult,
  type VelocitySample,
  type VelocityTrack,
  type VelocityTrap,
} from '../utils/velocityEngine';
import {
  loadRallyWaypointsShared,
  loadVelocityDatabase,
  mergeAndSaveRallyWaypointsShared,
  persistVelocityTracks,
  WAYPOINTS_UPDATED_EVENT,
} from '../utils/velocityStorage';
import { idbKvDelete, idbKvGet, idbKvSet } from '../utils/idbCache';
import {
  VelocityMapboxView,
  type MapPolylineLayer,
  type MapStagePin,
  type OfflineCoverageOverlayBox,
} from './VelocityMapboxView';
import { OfflineMapsCatalogModal } from './OfflineMapsCatalogModal';
import { uploadAllTracksToCloud } from '../services/cloudTracksService';
import {
  computeOsrmGuidanceFromRoute,
  fetchAndCacheLiveOsrmRoute,
  findBestCachedTransitRoute,
  findNearestOfflineRouteEntry,
  getOfflineMapsStorageSummary,
  loadOfflineRallyPacks,
  OFFLINE_MAPS_UPDATED_EVENT,
  resolveOfflinePackBounds,
  type CachedTransitLane,
  type CachedTransitRoute,
  type OfflineGeoBounds,
  type OfflineRallyPackMeta,
} from '../utils/offlineMapsService';

const RallyOverviewMapModal = lazy(() =>
  import('./RallyOverviewMapModal').then((m) => ({ default: m.RallyOverviewMapModal }))
);

type DriveMode = 'gps' | 'simulator';
type SurveyMainTab = 'map' | 'digital' | 'favorites';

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
const SURVEY_HIDDEN_TRACKS_KEY = 'pitstop_survey_hidden_track_ids_v1';
const SURVEY_ACTIVE_FOLDER_KEY = 'pitstop_survey_active_folder_v1';
const SURVEY_SHOW_TITLES_KEY = 'pitstop_survey_show_map_titles_v1';
const SURVEY_OFFLINE_BOUNDS_KEY = 'pitstop_survey_show_offline_bounds_v1';

const FOLDER_STAGE_PALETTE = [
  '#F97316', // Laranja vibrante
  '#EC4899', // Magenta
  '#3B82F6', // Azul
  '#10B981', // Verde esmeralda
  '#FACC15', // Amarelo
  '#06B6D4', // Ciano
  '#A855F7', // Roxo
  '#EF4444', // Vermelho
];

interface SelectedMapPinTarget {
  id: string;
  trackId?: string;
  trackName?: string;
  waypointId?: string;
  kind: 'start' | 'finish' | 'waypoint';
  title: string;
  subtitle?: string;
  lat: number;
  lon: number;
  color: string;
}

interface StoredSurveyGeo {
  geo: ParsedGeoImportResult;
  selectedTrackIdx: number;
}

function sanitizeStoredSurveyGeo(
  parsed: Partial<StoredSurveyGeo> | null | undefined
): StoredSurveyGeo | null {
  if (
    !parsed?.geo ||
    !Array.isArray(parsed.geo.tracks) ||
    !Array.isArray(parsed.geo.waypoints)
  ) {
    return null;
  }
  const filteredTracks = parsed.geo.tracks.filter((tr) => !isRemovedSerraVelhaTrack(tr));
  if (filteredTracks.length === 0 && parsed.geo.waypoints.length === 0) {
    return null;
  }
  const maxIdx = Math.max(0, filteredTracks.length - 1);
  const idx =
    typeof parsed.selectedTrackIdx === 'number' && parsed.selectedTrackIdx >= 0
      ? Math.min(maxIdx, Math.floor(parsed.selectedTrackIdx))
      : 0;
  return {
    geo: {
      ...parsed.geo,
      tracks: filteredTracks,
    },
    selectedTrackIdx: idx,
  };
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

function playStageStartBeep() {
  try {
    const ctx = getRecceAudioContext();
    if (!ctx) return;
    const pulse = (freq: number, offset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + offset);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.24, ctx.currentTime + offset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + dur + 0.02);
    };
    pulse(1760, 0, 0.11);
    pulse(2093, 0.14, 0.16);
  } catch {
    // Ignore audio context restriction
  }
}

function playStageFinishBeep() {
  try {
    const ctx = getRecceAudioContext();
    if (!ctx) return;
    const pulse = (freq: number, offset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + offset);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + dur + 0.02);
    };
    pulse(1046.5, 0, 0.1);
    pulse(1318.5, 0.12, 0.1);
    pulse(1568, 0.24, 0.24);
  } catch {
    // Ignore audio context restriction
  }
}

function playOffTrackBeep() {
  try {
    const ctx = getRecceAudioContext();
    if (!ctx) return;
    const pulse = (freq: number, offset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + offset);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + dur + 0.02);
    };
    pulse(920, 0, 0.13);
    pulse(740, 0.16, 0.15);
  } catch {
    // Ignore audio context restriction
  }
}

const EMPTY_TRAPS: VelocityTrap[] = [];
const EMPTY_SAMPLES: VelocitySample[] = [];

function getStageStartCoord(stage: VelocityTrack | null | undefined): { lat: number; lon: number } | null {
  if (!stage) return null;
  const startTrap =
    stage.traps.find((t) => t.kind === 'start' || t.kind === 'start_finish') ?? stage.traps[0];
  if (startTrap) return { lat: startTrap.lat, lon: startTrap.lon };
  if (stage.baseTrace && stage.baseTrace.length > 0) {
    return { lat: stage.baseTrace[0].lat, lon: stage.baseTrace[0].lon };
  }
  return null;
}

function getStageFinishCoord(stage: VelocityTrack | null | undefined): { lat: number; lon: number } | null {
  if (!stage) return null;
  const finishTrap =
    stage.traps.find((t) => t.kind === 'finish') ??
    (stage.traps.length > 1 ? stage.traps[stage.traps.length - 1] : undefined);
  if (finishTrap) return { lat: finishTrap.lat, lon: finishTrap.lon };
  if (stage.baseTrace && stage.baseTrace.length >= 2) {
    const last = stage.baseTrace[stage.baseTrace.length - 1];
    return { lat: last.lat, lon: last.lon };
  }
  return null;
}

function formatClockTime(tsMs: number): string {
  const d = new Date(tsMs);
  return [
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join(':');
}

function headingToCardinalPtBr(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return '--';
  const dirs = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

function getTrackFolderKey(tr: VelocityTrack): string {
  return tr.folderId || (tr.folderName ? `fn:${tr.folderName}` : '__standalone__');
}

function escapeXmlChars(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildKmlFromTrack(track: VelocityTrack): string {
  const coordsList =
    track.baseTrace && track.baseTrace.length >= 2
      ? track.baseTrace.map((pt) => `${pt.lon.toFixed(6)},${pt.lat.toFixed(6)},0`)
      : track.traps.map((t) => `${t.lon.toFixed(6)},${t.lat.toFixed(6)},0`);
  const trapsKml = track.traps
    .map(
      (t) => `    <Placemark>
      <name>${escapeXmlChars(t.name)}</name>
      <Point><coordinates>${t.lon.toFixed(6)},${t.lat.toFixed(6)},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXmlChars(track.name)}</name>
    <Placemark>
      <name>${escapeXmlChars(track.name)}</name>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${coordsList.join(' ')}</coordinates>
      </LineString>
    </Placemark>
${trapsKml}
  </Document>
</kml>`;
}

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
type SpecialNavPhase =
  | 'none'
  | 'transit_to_start'
  | 'especial_phase1'
  | 'especial_phase2_armed'
  | 'especial_phase2_live';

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
  const [activeTab, setActiveTab] = useState<SurveyMainTab>('map');

  // Shared tracks + waypoints store (synced with VelocityCockpit)
  const [standaloneTracks, setStandaloneTracks] = useState<VelocityTrack[]>([]);
  const [standaloneWaypoints, setStandaloneWaypoints] = useState<GeoWaypoint[]>(() =>
    loadRallyWaypointsShared() as GeoWaypoint[]
  );

  // Telemetry state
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

  // Speed limit alert
  const [reccePrefs, setReccePrefs] = useState<ReccePrefs>(() => loadReccePrefs());
  const [recceOverCount, setRecceOverCount] = useState(0);
  const [reccePeakSpeedKmh, setReccePeakSpeedKmh] = useState(0);
  const lastRecceAlertTsRef = useRef<number>(0);
  const wasOverLimitRef = useRef<boolean>(false);

  // KML / KMZ & Navigation State
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importedGeo, setImportedGeo] = useState<ParsedGeoImportResult | null>(null);
  const [surveyGeoHydrated, setSurveyGeoHydrated] = useState(false);
  const [selectedFolderKey, setSelectedFolderKey] = useState<string>(() => {
    try {
      return localStorage.getItem(SURVEY_ACTIVE_FOLDER_KEY) || '';
    } catch {
      return '';
    }
  });
  const [selectedTrackIdOverride, setSelectedTrackIdOverride] = useState<string | null>(
    initialSelectedTrackId ?? null
  );
  const [selectedTrackIdx, setSelectedTrackIdx] = useState<number>(0);
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null);
  const [targetPointMode, setTargetPointMode] = useState<TransitTargetPointMode>('free');
  const [hiddenTrackIds, setHiddenTrackIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SURVEY_HIDDEN_TRACKS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [hideWaypointsLayer, setHideWaypointsLayer] = useState(false);
  const [showTitlesOnMap, setShowTitlesOnMap] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SURVEY_SHOW_TITLES_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [showLayerMenuPopover, setShowLayerMenuPopover] = useState(false);
  const [showRouteSheet, setShowRouteSheet] = useState(false);
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [favoritesFolderKey, setFavoritesFolderKey] = useState<string | null>(null);
  const [trackActionMenuId, setTrackActionMenuId] = useState<string | null>(null);
  const [editingTrackModal, setEditingTrackModal] = useState<{
    track: VelocityTrack;
    name: string;
    color: string;
  } | null>(null);
  const [confirmDeleteTrackId, setConfirmDeleteTrackId] = useState<string | null>(null);

  // Bottom slide-up MAPS.ME action cards (for tapped stage OR tapped waypoint/pin)
  const [inspectedStageId, setInspectedStageId] = useState<string | null>(null);
  const [inspectedMapPin, setInspectedMapPin] = useState<SelectedMapPinTarget | null>(null);
  const [activeNavPinTarget, setActiveNavPinTarget] = useState<SelectedMapPinTarget | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [wazeNavActive, setWazeNavActive] = useState(false);
  const [navSpeedFullscreen, setNavSpeedFullscreen] = useState(false);

  // Map appearance: Default clean MAPS.ME-style street map ('light'), Satellite on toggle ('satellite')
  const [drivingMapTheme, setDrivingMapTheme] = useState<'light' | 'satellite' | 'dark'>('light');
  const [drivingHeadingUp, setDrivingHeadingUp] = useState(false);
  const [drivingMapUserPaused, setDrivingMapUserPaused] = useState(false);
  const [drivingRecenterTick, setDrivingRecenterTick] = useState(0);
  const [showDrivingSpeedLimitPopover, setShowDrivingSpeedLimitPopover] = useState(false);
  const [drivingClockNowMs, setDrivingClockNowMs] = useState(() => Date.now());
  const [showRallyOverviewModal, setShowRallyOverviewModal] = useState(false);
  const [showOfflineCatalogModal, setShowOfflineCatalogModal] = useState(false);
  const [offlinePacks, setOfflinePacks] = useState<OfflineRallyPackMeta[]>(() =>
    loadOfflineRallyPacks()
  );
  const [showOfflineCoverageLayer, setShowOfflineCoverageLayer] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(SURVEY_OFFLINE_BOUNDS_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  });
  const [focusOfflineBounds, setFocusOfflineBounds] = useState<{
    id: string;
    bounds: OfflineGeoBounds;
    nonce: number;
  } | null>(null);

  const [currentPos, setCurrentPos] = useState<{ lat: number; lon: number } | null>(null);
  const [headingDeg, setHeadingDeg] = useState<number | null>(null);
  const [altitudeM, setAltitudeM] = useState<number | null>(null);

  const kalmanRef = useRef(createGpsKalmanProcessor());
  const isCountingRef = useRef(isCounting);
  isCountingRef.current = isCounting;
  const simProgressKmRef = useRef(0);
  const initialTransitDistMRef = useRef<number | null>(null);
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

  const [activeOsrmRoute, setActiveOsrmRoute] = useState<CachedTransitRoute | null>(null);
  const [isRecalculatingRoute, setIsRecalculatingRoute] = useState(false);
  const lastOsrmFetchKeyRef = useRef<string>('');
  const lastRecalcAtMsRef = useRef<number>(0);

  const [specialNavPhase, setSpecialNavPhase] = useState<SpecialNavPhase>('none');
  const [specialBanner, setSpecialBanner] = useState<{ kind: 'start' | 'finish'; text: string } | null>(null);
  const [offTrackMeters, setOffTrackMeters] = useState<number | null>(null);
  const [offTrackMuted, setOffTrackMuted] = useState(false);
  const hasLeftStartZoneRef = useRef(false);
  const specialBannerTimerRef = useRef<number | null>(null);

  const showQuickToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  const showTimedSpecialBanner = useCallback(
    (kind: 'start' | 'finish', text: string, durationMs: number) => {
      if (specialBannerTimerRef.current !== null) {
        window.clearTimeout(specialBannerTimerRef.current);
      }
      setSpecialBanner({ kind, text });
      specialBannerTimerRef.current = window.setTimeout(() => {
        setSpecialBanner(null);
        specialBannerTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (specialBannerTimerRef.current !== null) {
        window.clearTimeout(specialBannerTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (navSpeedFullscreen && activeTab === 'map') {
      document.body.classList.add('pitstop-map-fullscreen');
    } else {
      document.body.classList.remove('pitstop-map-fullscreen');
    }
    return () => {
      document.body.classList.remove('pitstop-map-fullscreen');
    };
  }, [navSpeedFullscreen, activeTab]);

  useEffect(() => {
    if (!toastMsg) return;
    const id = window.setTimeout(() => setToastMsg(null), 4200);
    return () => window.clearTimeout(id);
  }, [toastMsg]);

  useEffect(() => {
    if (!navSpeedFullscreen) return;
    setDrivingClockNowMs(Date.now());
    const id = window.setInterval(() => setDrivingClockNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [navSpeedFullscreen]);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SURVEY_OFFLINE_BOUNDS_KEY, showOfflineCoverageLayer ? 'true' : 'false');
    } catch {
      // Ignore storage write error
    }
  }, [showOfflineCoverageLayer]);

  useEffect(() => {
    let alive = true;
    const syncOfflinePacks = () => {
      getOfflineMapsStorageSummary()
        .then((summary) => {
          if (alive) setOfflinePacks(summary.packs);
        })
        .catch(() => {
          if (alive) setOfflinePacks(loadOfflineRallyPacks());
        });
    };
    syncOfflinePacks();
    window.addEventListener(OFFLINE_MAPS_UPDATED_EVENT, syncOfflinePacks);
    return () => {
      alive = false;
      window.removeEventListener(OFFLINE_MAPS_UPDATED_EVENT, syncOfflinePacks);
    };
  }, []);

  // Bidirectional sync with VelocityCockpit IndexedDB & Waypoints store
  useEffect(() => {
    let alive = true;
    const syncDb = () => {
      loadVelocityDatabase()
        .then(({ tracks }) => {
          if (alive) setStandaloneTracks(tracks);
        })
        .catch(() => {});
    };
    const syncWps = () => {
      if (!alive) return;
      setStandaloneWaypoints(loadRallyWaypointsShared() as GeoWaypoint[]);
    };
    syncDb();
    syncWps();
    window.addEventListener('pitstop:velocity-db-updated', syncDb);
    window.addEventListener(WAYPOINTS_UPDATED_EVENT, syncWps);
    return () => {
      alive = false;
      window.removeEventListener('pitstop:velocity-db-updated', syncDb);
      window.removeEventListener(WAYPOINTS_UPDATED_EVENT, syncWps);
    };
  }, []);

  useEffect(() => {
    if (!forceOpenNavToken) return;
    setActiveTab('map');
    setInspectedStageId(null);
    setInspectedMapPin(null);
    setActiveNavPinTarget(null);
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
    setDrivingHeadingUp(true);
  }, [forceOpenNavToken, initialTransitTargetKey, initialSelectedTrackId]);

  useEffect(() => {
    try {
      localStorage.setItem(SURVEY_HIDDEN_TRACKS_KEY, JSON.stringify(hiddenTrackIds));
    } catch {
      // ignore
    }
  }, [hiddenTrackIds]);

  useEffect(() => {
    try {
      localStorage.setItem(SURVEY_SHOW_TITLES_KEY, showTitlesOnMap ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, [showTitlesOnMap]);

  useEffect(() => {
    try {
      localStorage.setItem(RECCE_PREFS_KEY, JSON.stringify(reccePrefs));
    } catch {
      // ignore
    }
  }, [reccePrefs]);

  useEffect(() => {
    if (!selectedFolderKey) return;
    try {
      localStorage.setItem(SURVEY_ACTIVE_FOLDER_KEY, selectedFolderKey);
    } catch {
      // ignore
    }
  }, [selectedFolderKey]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let saved = sanitizeStoredSurveyGeo(
          await idbKvGet<StoredSurveyGeo>(SURVEY_GEO_STORAGE_KEY)
        );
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
      ...(externalTracks && externalTracks.length > 0 ? externalTracks : standaloneTracks),
      ...(importedGeo?.tracks ?? []),
    ].filter((tr) => !isRemovedSerraVelhaTrack(tr));
    return dedupeTracksByFingerprint(combined);
  }, [importedGeo, externalTracks, standaloneTracks]);

  const mergedWaypoints: GeoWaypoint[] = useMemo(() => {
    const byKey = new Map<string, GeoWaypoint>();
    for (const wp of standaloneWaypoints) {
      byKey.set(wp.name.trim().toLowerCase(), wp);
    }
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
  }, [standaloneWaypoints, externalWaypoints, mergedTracks, importedGeo]);

  // Folder grouping synchronized with VelocityCockpit
  const folderGroups = useMemo(() => {
    const groupsMap = new Map<
      string,
      { key: string; name: string; isFolder: boolean; tracks: VelocityTrack[] }
    >();
    for (const tr of mergedTracks) {
      const key = getTrackFolderKey(tr);
      const name = tr.folderName || 'Especiais Avulsas';
      const existing = groupsMap.get(key);
      if (existing) {
        existing.tracks.push(tr);
      } else {
        groupsMap.set(key, {
          key,
          name,
          isFolder: Boolean(tr.folderName || tr.folderId),
          tracks: [tr],
        });
      }
    }
    return Array.from(groupsMap.values());
  }, [mergedTracks]);

  // Ensure active folder key stays valid
  const effectiveFolderKey = useMemo(() => {
    if (selectedFolderKey === '__all__') return '__all__';
    if (selectedFolderKey && folderGroups.some((g) => g.key === selectedFolderKey)) {
      return selectedFolderKey;
    }
    if (initialSelectedTrackId) {
      const match = mergedTracks.find((t) => t.id === initialSelectedTrackId);
      if (match) return getTrackFolderKey(match);
    }
    return folderGroups[0]?.key ?? '__all__';
  }, [selectedFolderKey, folderGroups, initialSelectedTrackId, mergedTracks]);

  const activeFolderGroup = useMemo(
    () => folderGroups.find((g) => g.key === effectiveFolderKey) ?? null,
    [folderGroups, effectiveFolderKey]
  );

  const activeFolderTracks: VelocityTrack[] = useMemo(() => {
    if (effectiveFolderKey === '__all__' || !activeFolderGroup) return mergedTracks;
    return activeFolderGroup.tracks;
  }, [effectiveFolderKey, activeFolderGroup, mergedTracks]);

  const activeFolderWaypoints: GeoWaypoint[] = useMemo(() => {
    if (effectiveFolderKey === '__all__' || !activeFolderGroup) return mergedWaypoints;
    if (!activeFolderGroup.isFolder) {
      return mergedWaypoints.filter((wp) => !wp.folderId && !wp.folderName);
    }
    return mergedWaypoints.filter(
      (wp) =>
        (wp.folderId && activeFolderGroup.tracks.some((t) => t.folderId === wp.folderId)) ||
        (wp.folderName && wp.folderName === activeFolderGroup.name)
    );
  }, [effectiveFolderKey, activeFolderGroup, mergedWaypoints]);

  const shouldDisplayOfflineCoverage =
    showOfflineCoverageLayer || !isOnline || showOfflineCatalogModal;

  const offlineCoverageBoxes: OfflineCoverageOverlayBox[] = useMemo(() => {
    if (!shouldDisplayOfflineCoverage || offlinePacks.length === 0) return [];
    const boxes: OfflineCoverageOverlayBox[] = [];
    for (const pack of offlinePacks) {
      const bounds = resolveOfflinePackBounds(pack, mergedTracks, mergedWaypoints);
      if (!bounds) continue;
      boxes.push({
        id: pack.folderKey,
        name: pack.folderName,
        bounds,
      });
    }
    return boxes;
  }, [shouldDisplayOfflineCoverage, offlinePacks, mergedTracks, mergedWaypoints]);

  const hiddenTrackSet = useMemo(() => new Set(hiddenTrackIds), [hiddenTrackIds]);

  // All visible tracks across folders (supports multi-folder Eye toggles & "Mostrar todas as pistas no mapa")
  const visibleFolderTracks: VelocityTrack[] = useMemo(
    () => mergedTracks.filter((tr) => !hiddenTrackSet.has(tr.id)),
    [mergedTracks, hiddenTrackSet]
  );

  const visibleWaypoints: GeoWaypoint[] = useMemo(() => {
    if (hideWaypointsLayer) return [];
    const visibleFolderIds = new Set(
      visibleFolderTracks.map((t) => t.folderId).filter(Boolean) as string[]
    );
    const visibleFolderNames = new Set(
      visibleFolderTracks.map((t) => t.folderName).filter(Boolean) as string[]
    );
    const hasStandaloneVisible = visibleFolderTracks.some((t) => !t.folderId && !t.folderName);
    if (visibleFolderTracks.length === 0) return [];
    return mergedWaypoints.filter((wp) => {
      if (!wp.folderId && !wp.folderName) return hasStandaloneVisible || visibleFolderTracks.length > 0;
      return (
        (wp.folderId && visibleFolderIds.has(wp.folderId)) ||
        (wp.folderName && visibleFolderNames.has(wp.folderName))
      );
    });
  }, [hideWaypointsLayer, visibleFolderTracks, mergedWaypoints]);

  const visibleTrackSplitWaypoints: GeoWaypoint[] = useMemo(() => {
    if (hideWaypointsLayer) return [];
    const splits: GeoWaypoint[] = [];
    for (const tr of visibleFolderTracks) {
      for (const pt of tr.detectedSplitPoints ?? []) {
        splits.push({
          id: `${tr.id}:${pt.id}`,
          name: pt.originalName,
          lat: pt.lat,
          lon: pt.lon,
          color: '#F59E0B',
        });
      }
    }
    return splits;
  }, [visibleFolderTracks, hideWaypointsLayer]);

  const loadedTrack: VelocityTrack | null = useMemo(() => {
    if (visibleFolderTracks.length === 0) return activeFolderTracks[0] ?? mergedTracks[0] ?? null;
    if (selectedTrackIdOverride) {
      const matched = visibleFolderTracks.find((t) => t.id === selectedTrackIdOverride);
      if (matched) return matched;
    }
    const clampedIdx = Math.min(selectedTrackIdx, visibleFolderTracks.length - 1);
    return visibleFolderTracks[clampedIdx] ?? visibleFolderTracks[0] ?? null;
  }, [
    visibleFolderTracks,
    activeFolderTracks,
    mergedTracks,
    selectedTrackIdOverride,
    selectedTrackIdx,
  ]);

  const inspectedStage: VelocityTrack | null = useMemo(() => {
    if (!inspectedStageId) return null;
    return mergedTracks.find((t) => t.id === inspectedStageId) ?? null;
  }, [inspectedStageId, mergedTracks]);

  const stageColorMap = useMemo(() => {
    const map = new Map<string, string>();
    mergedTracks.forEach((tr, idx) => {
      const isGenericBlue =
        !tr.color || tr.color.toUpperCase() === '#0288D1' || tr.color.toUpperCase() === '#E10600';
      map.set(
        tr.id,
        !isGenericBlue && tr.color
          ? tr.color
          : FOLDER_STAGE_PALETTE[idx % FOLDER_STAGE_PALETTE.length]
      );
    });
    return map;
  }, [mergedTracks]);

  const multiTraces: MapPolylineLayer[] = useMemo(() => {
    if (visibleFolderTracks.length === 0) return [];
    return visibleFolderTracks
      .filter((tr) => tr.baseTrace && tr.baseTrace.length >= 2)
      .map((tr) => ({
        id: tr.id,
        name: tr.name,
        description: tr.description,
        color: stageColorMap.get(tr.id) || tr.color || '#F97316',
        trace: tr.baseTrace ?? [],
        active: tr.id === (inspectedStage?.id || loadedTrack?.id),
      }));
  }, [visibleFolderTracks, stageColorMap, inspectedStage?.id, loadedTrack?.id]);

  const stagePins: MapStagePin[] = useMemo(() => {
    const pins: MapStagePin[] = [];
    for (const tr of visibleFolderTracks) {
      const startTrap =
        tr.traps.find((t) => t.kind === 'start' || t.kind === 'start_finish') ?? tr.traps[0];
      const finishTrap =
        tr.traps.find((t) => t.kind === 'finish') ??
        (tr.traps.length > 1 ? tr.traps[tr.traps.length - 1] : undefined);
      const startCoord = startTrap
        ? { lat: startTrap.lat, lon: startTrap.lon }
        : tr.baseTrace && tr.baseTrace.length > 0
          ? { lat: tr.baseTrace[0].lat, lon: tr.baseTrace[0].lon }
          : null;
      const finishCoord = finishTrap
        ? { lat: finishTrap.lat, lon: finishTrap.lon }
        : tr.baseTrace && tr.baseTrace.length >= 2
          ? {
              lat: tr.baseTrace[tr.baseTrace.length - 1].lat,
              lon: tr.baseTrace[tr.baseTrace.length - 1].lon,
            }
          : null;

      const samePoint =
        startCoord &&
        finishCoord &&
        haversineMetersVel(startCoord.lat, startCoord.lon, finishCoord.lat, finishCoord.lon) < 15;

      if (startCoord) {
        pins.push({
          id: `${tr.id}::start`,
          trackId: tr.id,
          trackName: tr.name,
          kind: 'start',
          label: samePoint ? `L/C ${tr.name}` : `Largada ${tr.name}`,
          lat: startCoord.lat,
          lon: startCoord.lon,
          color: '#10B981',
        });
      }
      if (finishCoord && !samePoint) {
        pins.push({
          id: `${tr.id}::finish`,
          trackId: tr.id,
          trackName: tr.name,
          kind: 'finish',
          label: `Chegada ${tr.name}`,
          lat: finishCoord.lat,
          lon: finishCoord.lon,
          color: '#E10600',
        });
      }
    }
    return pins;
  }, [visibleFolderTracks]);

  const routeSamples: VelocitySample[] = useMemo(() => {
    if (!loadedTrack || hiddenTrackSet.has(loadedTrack.id)) return [];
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
  }, [loadedTrack, hiddenTrackSet]);

  const orderedTraps: VelocityTrap[] = useMemo(
    () => (loadedTrack && !hiddenTrackSet.has(loadedTrack.id) ? loadedTrack.traps : []),
    [loadedTrack, hiddenTrackSet]
  );

  // Continuous High-Accuracy GPS watcher with 2D Kalman Filter
  useEffect(() => {
    if (!isActive || source !== 'gps') return;
    let cancelled = false;
    let webWid: number | null = null;
    let capWid: string | null = null;
    let lastUiFlushMs = 0;
    let pendingMaxSpd = 0;
    let lastPos: { lat: number; lon: number } | null = null;
    let lastHdg: number | null = null;
    let lastAlt: number | null = null;
    let lastSpd = 0;
    kalmanRef.current.reset();

    const flushGpsUi = (force = false) => {
      const now = performance.now();
      if (!force && now - lastUiFlushMs < 130) return;
      lastUiFlushMs = now;
      if (lastPos) {
        const nextLat = lastPos.lat;
        const nextLon = lastPos.lon;
        setCurrentPos((prev) =>
          prev && Math.abs(prev.lat - nextLat) < 1e-7 && Math.abs(prev.lon - nextLon) < 1e-7
            ? prev
            : { lat: nextLat, lon: nextLon }
        );
      }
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

    void start();
    return () => {
      cancelled = true;
      if (webWid !== null && 'geolocation' in navigator) navigator.geolocation.clearWatch(webWid);
      if (capWid !== null) Geolocation.clearWatch({ id: capWid }).catch(() => {});
    };
  }, [isActive, source]);

  // Indoor Simulator (follows active KML/KMZ route trace when loaded)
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

  // Speed limit evaluation & audio/haptic alert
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

  // Turn-by-turn guidance along selected stage trace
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

    let turnIdx = routeSamples.length - 1;
    let maneuver: { kind: ManeuverKind; label: string } = {
      kind: 'finish',
      label: 'Chegada ao final da especial',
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
      targetLabel = `Curva · ${loadedTrack.name}`;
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
        let updatedFolderCount = 0;
        const folderUpdatedTracks: VelocityTrack[] = [];

        const workingList = existingDeduped.map((t) => ({ ...t }));

        for (const incoming of preparedTracks) {
          const dupIdx = workingList.findIndex(
            (ex) =>
              ex.id === incoming.id ||
              (ex.cloudId && incoming.cloudId && ex.cloudId === incoming.cloudId) ||
              areTracksMatchingFingerprintOrNameDist(ex, incoming)
          );
          if (dupIdx >= 0) {
            const ex = workingList[dupIdx];
            if (
              incoming.folderName &&
              (!ex.folderName || ex.folderName === 'Especiais Avulsas' || ex.folderName === 'Pistas Avulsas')
            ) {
              const updated = {
                ...ex,
                folderId: incoming.folderId,
                folderName: incoming.folderName,
                waypoints: incoming.waypoints ?? ex.waypoints,
              };
              workingList[dupIdx] = updated;
              updatedFolderCount += 1;
              folderUpdatedTracks.push(updated);
              if (!existingMatchedTrack) existingMatchedTrack = updated;
            } else {
              skippedCount += 1;
              if (!existingMatchedTrack) existingMatchedTrack = ex;
            }
          } else {
            genuinelyNew.push(incoming);
          }
        }

        addedTracks = genuinelyNew;
        if (genuinelyNew.length > 0 || updatedFolderCount > 0) {
          const nextTracks = dedupeTracksByFingerprint([...genuinelyNew, ...workingList]);
          await persistVelocityTracks(nextTracks);
          setStandaloneTracks(nextTracks);
          window.dispatchEvent(new Event('pitstop:velocity-db-updated'));
          onTracksUpdated?.();
          const toSyncCloud = [...genuinelyNew, ...folderUpdatedTracks];
          if (toSyncCloud.length > 0) {
            void uploadAllTracksToCloud(toSyncCloud);
          }
        }
      }

      if (result.waypoints.length > 0) {
        const mergedWps = mergeAndSaveRallyWaypointsShared(result.waypoints);
        setStandaloneWaypoints(mergedWps as GeoWaypoint[]);
      }

      setImportedGeo({
        ...result,
        tracks: addedTracks,
      });

      const targetTrack = addedTracks[0] ?? existingMatchedTrack;
      if (targetTrack) {
        setSelectedFolderKey(getTrackFolderKey(targetTrack));
        setSelectedTrackIdOverride(targetTrack.id);
      }
      setSelectedTrackIdx(0);
      setSelectedPoiId(null);
      simProgressKmRef.current = 0;

      if (preparedTracks.length > 0 && addedTracks.length === 0) {
        showQuickToast(
          preparedTracks.length === 1
            ? `Pista "${preparedTracks[0].name}" já cadastrada.`
            : `Todas as ${preparedTracks.length} especiais já estão cadastradas.`
        );
      } else if (addedTracks.length >= 2) {
        const names = formatImportedTrackNamesList(addedTracks.map((t) => t.name));
        showQuickToast(
          `${addedTracks.length} especiais carregadas: ${names}${
            skippedCount > 0 ? ` (${skippedCount} duplicadas ignoradas)` : ''
          }.`
        );
      } else if (addedTracks.length === 1) {
        showQuickToast(`Especial "${addedTracks[0].name}" importada para a prova.`);
      } else if (result.waypoints.length > 0) {
        showQuickToast(`${result.waypoints.length} pontos de apoio adicionados no mapa.`);
      }

      const firstPt =
        targetTrack?.baseTrace?.[0] ?? targetTrack?.traps[0] ?? result.waypoints[0];
      if (firstPt && source === 'simulator') {
        setCurrentPos({ lat: firstPt.lat, lon: firstPt.lon });
        if (targetTrack?.baseTrace && targetTrack.baseTrace.length >= 2) {
          setHeadingDeg(
            bearingBetweenDeg(
              targetTrack.baseTrace[0].lat,
              targetTrack.baseTrace[0].lon,
              targetTrack.baseTrace[1].lat,
              targetTrack.baseTrace[1].lon
            )
          );
        }
      }
    } catch (err) {
      showQuickToast(err instanceof Error ? err.message : 'Falha ao ler arquivo KML/KMZ.');
    } finally {
      e.target.value = '';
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

  // Preserved 3-Block Map Telemetry Footer (NO GPS accuracy indicator)
  const renderMapTelemetryRow = () => (
    <div className="grid grid-cols-[1.18fr_0.82fr_1.15fr] items-stretch gap-2 font-mono tabular-nums">
      <div className="flex min-w-0 flex-col justify-between pr-2 border-r border-[var(--border-color)]">
        <div className="flex items-center justify-between gap-1">
          <p className="text-[11px] font-bold tracking-wider text-amber-400 uppercase whitespace-nowrap">
            TRIP {regressive ? 'REG' : ''}
          </p>
          <button
            type="button"
            onClick={openMapTripEditModal}
            aria-label="Editar ou zerar Trip"
            className="inline-flex min-h-[28px] shrink-0 items-center justify-center gap-1 rounded-md border border-amber-400/50 bg-amber-500/20 px-2 text-[10px] font-extrabold tracking-wide text-amber-300 uppercase hover:bg-amber-500/30 active:scale-95"
          >
            <Pencil className="h-2.5 w-2.5 shrink-0" />
            <span>EDITAR</span>
          </button>
        </div>
        <button
          type="button"
          onClick={openMapTripEditModal}
          title="Toque para editar ou zerar o KM do Trip"
          className="mt-1 text-left active:opacity-80"
        >
          <p className="flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-none text-amber-400">
              {displayedTripKm.toFixed(2).replace('.', ',')}
            </span>
            <span className="text-xs font-semibold opacity-80 text-amber-300">km</span>
          </p>
          <p className="mt-0.5 whitespace-nowrap text-xs font-medium text-amber-300/80">
            {tripMeters.toLocaleString('pt-BR')} m
          </p>
        </button>
      </div>

      <div className="flex min-w-0 flex-col justify-between text-center px-1 border-r border-[var(--border-color)]">
        <p className="text-[11px] font-bold tracking-wider text-[var(--text-secondary)] uppercase whitespace-nowrap">
          VELOCIDADE
        </p>
        <p
          className={`mt-1 flex items-baseline justify-center gap-0.5 whitespace-nowrap ${
            recceZone === 'over'
              ? 'text-red-400'
              : recceZone === 'warning'
                ? 'text-amber-300'
                : 'text-[var(--text-primary)]'
          }`}
        >
          <span className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-none">
            {speedKmh}
          </span>
          <span className="text-xs font-semibold opacity-80">km/h</span>
        </p>
        <p className="mt-0.5 whitespace-nowrap text-xs font-medium text-emerald-400">
          Méd {avgSpeedKmh} km/h
        </p>
      </div>

      <div className="flex min-w-0 flex-col justify-between pl-1.5 text-right">
        <p className="text-[11px] font-bold tracking-wider text-[var(--text-secondary)] uppercase whitespace-nowrap">
          ODÔM. TOTAL
        </p>
        <p className="mt-1 flex items-baseline justify-end gap-1 whitespace-nowrap text-[var(--text-primary)]">
          <span className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-none">
            {totalKm.toFixed(2).replace('.', ',')}
          </span>
          <span className="text-xs font-semibold opacity-80">km</span>
        </p>
        <p className="mt-0.5 whitespace-nowrap text-xs font-medium text-[var(--text-secondary)]">
          {source === 'simulator'
            ? 'Simulador'
            : `${totalMeters.toLocaleString('pt-BR')} m`}
        </p>
      </div>
    </div>
  );

  const transitDestination = useMemo(() => {
    if (targetPointMode === 'free') return null;
    if (activeNavPinTarget) {
      const distM = currentPos
        ? haversineMetersVel(
            currentPos.lat,
            currentPos.lon,
            activeNavPinTarget.lat,
            activeNavPinTarget.lon
          )
        : null;
      const absBrg = currentPos
        ? bearingBetweenDeg(
            currentPos.lat,
            currentPos.lon,
            activeNavPinTarget.lat,
            activeNavPinTarget.lon
          )
        : 0;
      const relArrowDeg =
        headingDeg !== null ? (absBrg - headingDeg + 360) % 360 : absBrg;
      return {
        id: activeNavPinTarget.id,
        name: activeNavPinTarget.title,
        kind: activeNavPinTarget.kind === 'waypoint' ? ('poi' as const) : ('ss' as const),
        lat: activeNavPinTarget.lat,
        lon: activeNavPinTarget.lon,
        color: activeNavPinTarget.color,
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
          color: '#9333EA',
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
          color: isFinish ? '#E10600' : '#3B82F6',
          distM,
          relArrowDeg,
        };
      }
    }
    return null;
  }, [
    targetPointMode,
    activeNavPinTarget,
    selectedPoiId,
    mergedWaypoints,
    loadedTrack,
    routeSamples,
    currentPos,
    headingDeg,
  ]);

  // Real street/highway routing (OSRM online or pre-cached offline routes)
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

  // Automatic off-route recalculation (> 40 m)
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

  useEffect(() => {
    if (!transitDestination || transitDestination.distM === null) return;
    if (
      initialTransitDistMRef.current === null ||
      transitDestination.distM > initialTransitDistMRef.current
    ) {
      initialTransitDistMRef.current = Math.max(1, transitDestination.distM);
    }
  }, [transitDestination]);

  const acquireImmediateGpsIfMissing = useCallback(() => {
    if (Capacitor.isNativePlatform()) {
      void Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 4000,
        maximumAge: 5000,
      })
        .then((pos) => {
          setCurrentPos((prev) => prev ?? { lat: pos.coords.latitude, lon: pos.coords.longitude });
          if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
            setHeadingDeg((prev) => prev ?? pos.coords.heading);
          }
        })
        .catch(() => {});
    } else if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCurrentPos((prev) => prev ?? { lat: pos.coords.latitude, lon: pos.coords.longitude });
          if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
            setHeadingDeg((prev) => prev ?? pos.coords.heading);
          }
        },
        () => {},
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 5000 }
      );
    }
  }, []);

  const isFree3dActive = targetPointMode === 'free' && wazeNavActive && specialNavPhase === 'none';

  const handleToggleFree3d = useCallback(() => {
    setSpecialNavPhase('none');
    setOffTrackMeters(null);
    setOffTrackMuted(false);
    setWazeNavActive((prevWaze) => {
      if (targetPointMode === 'free' && prevWaze) {
        return false;
      }
      setActiveNavPinTarget(null);
      setSelectedPoiId(null);
      setInspectedStageId(null);
      setInspectedMapPin(null);
      setTargetPointMode('free');
      setDrivingHeadingUp(true);
      setDrivingMapUserPaused(false);
      setDrivingRecenterTick((t) => t + 1);
      acquireImmediateGpsIfMissing();
      return true;
    });
  }, [targetPointMode, acquireImmediateGpsIfMissing]);

  const handleToggleTrackVisibility = (trackId: string) => {
    setHiddenTrackIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [...prev, trackId]
    );
  };

  const handleToggleFolderVisibility = (folderTracks: VelocityTrack[]) => {
    const ids = folderTracks.map((t) => t.id);
    const idSet = new Set(ids);
    const anyVisible = ids.some((id) => !hiddenTrackSet.has(id));
    if (anyVisible) {
      setHiddenTrackIds((prev) => Array.from(new Set([...prev, ...ids])));
    } else {
      setHiddenTrackIds((prev) => prev.filter((id) => !idSet.has(id)));
      setHideWaypointsLayer(false);
    }
  };

  const allTracksVisibleOnMap =
    mergedTracks.length > 0 && mergedTracks.every((t) => !hiddenTrackSet.has(t.id));

  const handleToggleAllTracksOnMap = () => {
    if (allTracksVisibleOnMap) {
      setHiddenTrackIds(mergedTracks.map((t) => t.id));
    } else {
      setHiddenTrackIds([]);
      setHideWaypointsLayer(false);
    }
  };

  const handleSaveEditedTrack = async () => {
    if (!editingTrackModal) return;
    const trimmed = editingTrackModal.name.trim();
    if (!trimmed) return;
    const target = editingTrackModal.track;
    const nextColor = editingTrackModal.color;
    try {
      const db = await loadVelocityDatabase();
      const updatedTracks = db.tracks.map((tr) =>
        tr.id === target.id ? { ...tr, name: trimmed, color: nextColor } : tr
      );
      await persistVelocityTracks(updatedTracks);
      setStandaloneTracks(updatedTracks);
      setImportedGeo((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((tr) =>
            tr.id === target.id ? { ...tr, name: trimmed, color: nextColor } : tr
          ),
        };
      });
      setEditingTrackModal(null);
      window.dispatchEvent(new Event('pitstop:velocity-db-updated'));
      onTracksUpdated?.();
      showQuickToast(`Especial "${trimmed}" atualizada.`);
    } catch {
      showQuickToast('Erro ao salvar alterações da especial.');
    }
  };

  const handleShareTrackKml = async (track: VelocityTrack) => {
    try {
      const kmlContent = buildKmlFromTrack(track);
      const safeName =
        track.name
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'especial';
      const fileName = `${safeName}.kml`;
      const blob = new Blob([kmlContent], { type: 'application/vnd.google-earth.kml+xml' });

      if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && 'share' in navigator) {
        const file = new File([blob], fileName, {
          type: 'application/vnd.google-earth.kml+xml',
        });
        const canShareFiles =
          typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
        if (canShareFiles) {
          await navigator.share({
            title: track.name,
            text: `Especial ${track.name} (${track.referenceDistanceKm.toFixed(2)} km)`,
            files: [file],
          });
          return;
        }
      }

      if (Capacitor.isNativePlatform()) {
        await Share.share({
          title: track.name,
          text: `${track.name} (${track.referenceDistanceKm.toFixed(2)} km) — PitStop-Sports`,
          dialogTitle: `Compartilhar ${track.name}`,
        });
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showQuickToast(`Arquivo "${fileName}" exportado para compartilhamento.`);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        showQuickToast('Não foi possível compartilhar esta especial.');
      }
    }
  };

  const handleDeleteSurveyTrack = async (track: VelocityTrack) => {
    try {
      const db = await loadVelocityDatabase();
      const remaining = db.tracks.filter(
        (ex) =>
          ex.id !== track.id &&
          !(ex.cloudId && track.cloudId && ex.cloudId === track.cloudId) &&
          !areTracksMatchingFingerprintOrNameDist(ex, track)
      );
      if (remaining.length !== db.tracks.length) {
        await persistVelocityTracks(remaining);
        setStandaloneTracks(remaining);
      }
      setImportedGeo((prev) => {
        if (!prev) return prev;
        const filtered = prev.tracks.filter(
          (ex) =>
            ex.id !== track.id &&
            !areTracksMatchingFingerprintOrNameDist(ex, track)
        );
        if (filtered.length === 0 && prev.waypoints.length === 0) return null;
        return { ...prev, tracks: filtered };
      });
      setHiddenTrackIds((prev) => prev.filter((id) => id !== track.id));
      if (activeNavPinTarget?.trackId === track.id) {
        setActiveNavPinTarget(null);
        setTargetPointMode('free');
        setActiveOsrmRoute(null);
        setWazeNavActive(false);
      }
      if (inspectedStageId === track.id) setInspectedStageId(null);
      if (inspectedMapPin?.trackId === track.id) setInspectedMapPin(null);
      if (selectedTrackIdOverride === track.id) setSelectedTrackIdOverride(null);
      setConfirmDeleteTrackId(null);
      setTrackActionMenuId(null);
      window.dispatchEvent(new Event('pitstop:velocity-db-updated'));
      onTracksUpdated?.();
    } catch {
      showQuickToast('Não foi possível excluir esta especial.');
    }
  };

  const handleCancelActiveRoute = useCallback(() => {
    initialTransitDistMRef.current = null;
    hasLeftStartZoneRef.current = false;
    setSpecialNavPhase('none');
    setOffTrackMeters(null);
    setOffTrackMuted(false);
    setActiveNavPinTarget(null);
    setSelectedPoiId(null);
    setTargetPointMode('free');
    setActiveOsrmRoute(null);
    setWazeNavActive(false);
    setNavSpeedFullscreen(false);
    setInspectedMapPin(null);
    setInspectedStageId(null);
  }, []);

  const handleStartGuidanceToStageStart = (stage: VelocityTrack) => {
    const startCoord = getStageStartCoord(stage);

    setSelectedTrackIdOverride(stage.id);
    const idx = mergedTracks.findIndex((t) => t.id === stage.id);
    if (idx >= 0) setSelectedTrackIdx(idx);
    setHiddenTrackIds((prev) => prev.filter((id) => id !== stage.id));
    setSelectedPoiId(null);
    setInspectedStageId(null);
    setInspectedMapPin(null);
    setShowDrivingSpeedLimitPopover(false);
    setOffTrackMeters(null);
    setOffTrackMuted(false);
    hasLeftStartZoneRef.current = false;

    if (startCoord && currentPos) {
      const distStartM = haversineMetersVel(
        currentPos.lat,
        currentPos.lon,
        startCoord.lat,
        startCoord.lon
      );
      if (distStartM < 40) {
        playStageStartBeep();
        showQuickToast(`🏁 Você já está na largada de "${stage.name}"!`);
        setActiveNavPinTarget(null);
        setTargetPointMode('free');
        setSpecialNavPhase('none');
        setActiveOsrmRoute(null);
        setWazeNavActive(false);
        return;
      }
      initialTransitDistMRef.current = Math.max(1, distStartM);
    } else {
      initialTransitDistMRef.current = null;
    }

    if (startCoord) {
      setActiveNavPinTarget({
        id: `${stage.id}::start`,
        trackId: stage.id,
        trackName: stage.name,
        kind: 'start',
        title: `Largada · ${stage.name}`,
        lat: startCoord.lat,
        lon: startCoord.lon,
        color: '#10B981',
      });
    } else {
      setActiveNavPinTarget(null);
    }

    setSpecialNavPhase('transit_to_start');
    setTargetPointMode('start');
    setWazeNavActive(true);
    setDrivingHeadingUp(true);
    setDrivingMapUserPaused(false);
    setDrivingRecenterTick((t) => t + 1);
    acquireImmediateGpsIfMissing();
    showQuickToast(`Deslocamento para a largada de "${stage.name}"`);
  };

  const handleNavigateSpecialStage = (stage: VelocityTrack) => {
    const startCoord = getStageStartCoord(stage);
    const distToStartM =
      currentPos && startCoord
        ? haversineMetersVel(currentPos.lat, currentPos.lon, startCoord.lat, startCoord.lon)
        : null;

    setSelectedTrackIdOverride(stage.id);
    const idx = mergedTracks.findIndex((t) => t.id === stage.id);
    if (idx >= 0) setSelectedTrackIdx(idx);
    setHiddenTrackIds((prev) => prev.filter((id) => id !== stage.id));
    setSelectedPoiId(null);
    setInspectedStageId(null);
    setInspectedMapPin(null);
    setShowDrivingSpeedLimitPopover(false);
    setOffTrackMeters(null);
    setOffTrackMuted(false);
    hasLeftStartZoneRef.current = false;

    if (distToStartM !== null && distToStartM <= 60) {
      // FASE 2 direta (< 60m da Largada): limpa rota viária externa e acompanha só o traçado KML oficial
      initialTransitDistMRef.current = null;
      setActiveNavPinTarget(null);
      setActiveOsrmRoute(null);
      setTargetPointMode('free');
      setWazeNavActive(true);
      setNavSpeedFullscreen(true);
      setDrivingHeadingUp(true);
      setDrivingMapUserPaused(false);
      setDrivingRecenterTick((t) => t + 1);
      if (distToStartM < 35) {
        setSpecialNavPhase('especial_phase2_live');
        playStageStartBeep();
        showTimedSpecialBanner('start', '🏁 LARGADA — ESPECIAL INICIADA', 4000);
      } else {
        setSpecialNavPhase('especial_phase2_armed');
        showQuickToast(`Largada a ${Math.round(distToStartM)} m · Siga o traçado oficial`);
      }
    } else {
      // FASE 1 (> 60m da Largada): deslocamento viário até a Largada mantendo traçado da especial visível
      if (startCoord) {
        initialTransitDistMRef.current = distToStartM !== null ? Math.max(1, distToStartM) : null;
        setActiveNavPinTarget({
          id: `${stage.id}::start`,
          trackId: stage.id,
          trackName: stage.name,
          kind: 'start',
          title: `Largada · ${stage.name}`,
          lat: startCoord.lat,
          lon: startCoord.lon,
          color: '#10B981',
        });
      } else {
        setActiveNavPinTarget(null);
      }
      setSpecialNavPhase('especial_phase1');
      setTargetPointMode('start');
      setWazeNavActive(true);
      setNavSpeedFullscreen(true);
      setDrivingHeadingUp(true);
      setDrivingMapUserPaused(false);
      setDrivingRecenterTick((t) => t + 1);
      showQuickToast(`Fase 1: indo até a largada de "${stage.name}"`);
    }
    acquireImmediateGpsIfMissing();
  };

  const handleNavigateToPinTarget = (pin: SelectedMapPinTarget) => {
    if (pin.trackId) {
      setSelectedTrackIdOverride(pin.trackId);
      const idx = mergedTracks.findIndex((t) => t.id === pin.trackId);
      if (idx >= 0) setSelectedTrackIdx(idx);
      setHiddenTrackIds((prev) => prev.filter((id) => id !== pin.trackId));
    }
    if (pin.kind === 'waypoint' && pin.waypointId) {
      setSelectedPoiId(pin.waypointId);
    } else {
      setSelectedPoiId(null);
    }
    initialTransitDistMRef.current = currentPos
      ? Math.max(1, haversineMetersVel(currentPos.lat, currentPos.lon, pin.lat, pin.lon))
      : null;
    hasLeftStartZoneRef.current = false;
    setSpecialNavPhase('none');
    setOffTrackMeters(null);
    setOffTrackMuted(false);
    setTargetPointMode(pin.kind === 'finish' ? 'finish' : 'start');
    setActiveNavPinTarget(pin);
    setInspectedStageId(null);
    setInspectedMapPin(null);
    setShowDrivingSpeedLimitPopover(false);
    setWazeNavActive(true);
    setDrivingHeadingUp(true);
    setDrivingMapUserPaused(false);
    setDrivingRecenterTick((t) => t + 1);
    acquireImmediateGpsIfMissing();
  };

  // Monitoramento em tempo real do fluxo LARGADA / ESPECIAL (2 fases) e saída de rota (> 40m)
  useEffect(() => {
    if (!currentPos || specialNavPhase === 'none') return;
    const startCoord = getStageStartCoord(loadedTrack);
    const finishCoord = getStageFinishCoord(loadedTrack);

    if (specialNavPhase === 'transit_to_start') {
      const targetLat = activeNavPinTarget?.lat ?? startCoord?.lat;
      const targetLon = activeNavPinTarget?.lon ?? startCoord?.lon;
      if (targetLat !== undefined && targetLon !== undefined) {
        const distToStartM = haversineMetersVel(currentPos.lat, currentPos.lon, targetLat, targetLon);
        if (distToStartM < 40) {
          playStageStartBeep();
          showQuickToast('🏁 Chegada à Largada concluída!');
          handleCancelActiveRoute();
        }
      }
      return;
    }

    if (specialNavPhase === 'especial_phase1') {
      if (startCoord) {
        const distToStartM = haversineMetersVel(
          currentPos.lat,
          currentPos.lon,
          startCoord.lat,
          startCoord.lon
        );
        if (distToStartM < 60) {
          // Transição automática para FASE 2: limpa rota externa e segue apenas o traçado KML oficial
          initialTransitDistMRef.current = null;
          hasLeftStartZoneRef.current = false;
          setActiveNavPinTarget(null);
          setActiveOsrmRoute(null);
          setTargetPointMode('free');
          if (distToStartM < 35) {
            setSpecialNavPhase('especial_phase2_live');
            playStageStartBeep();
            showTimedSpecialBanner('start', '🏁 LARGADA — ESPECIAL INICIADA', 4000);
          } else {
            setSpecialNavPhase('especial_phase2_armed');
            showQuickToast('🏁 Largada próxima — Siga o traçado oficial');
          }
        }
      }
      return;
    }

    if (specialNavPhase === 'especial_phase2_armed') {
      if (startCoord) {
        const distToStartM = haversineMetersVel(
          currentPos.lat,
          currentPos.lon,
          startCoord.lat,
          startCoord.lon
        );
        if (distToStartM < 35) {
          hasLeftStartZoneRef.current = false;
          setSpecialNavPhase('especial_phase2_live');
          playStageStartBeep();
          showTimedSpecialBanner('start', '🏁 LARGADA — ESPECIAL INICIADA', 4000);
        }
      }
      return;
    }

    if (specialNavPhase === 'especial_phase2_live') {
      const startToFinishDist =
        startCoord && finishCoord
          ? haversineMetersVel(startCoord.lat, startCoord.lon, finishCoord.lat, finishCoord.lon)
          : 999;

      if (!hasLeftStartZoneRef.current) {
        const distFromStart = startCoord
          ? haversineMetersVel(currentPos.lat, currentPos.lon, startCoord.lat, startCoord.lon)
          : 999;
        if (startToFinishDist > 90 || distFromStart > 65) {
          hasLeftStartZoneRef.current = true;
        }
      }

      if (finishCoord && hasLeftStartZoneRef.current) {
        const distToFinishM = haversineMetersVel(
          currentPos.lat,
          currentPos.lon,
          finishCoord.lat,
          finishCoord.lon
        );
        if (distToFinishM < 35) {
          hasLeftStartZoneRef.current = false;
          setSpecialNavPhase('none');
          setOffTrackMeters(null);
          setOffTrackMuted(false);
          playStageFinishBeep();
          showTimedSpecialBanner('finish', '🏁 CHEGADA — FIM DA ESPECIAL', 5000);
          return;
        }
      }

      if (routeSamples.length >= 2) {
        const offDist = minDistanceToTraceMeters(currentPos.lat, currentPos.lon, routeSamples);
        if (Number.isFinite(offDist) && offDist > 40) {
          setOffTrackMeters(Math.round(offDist));
        } else {
          setOffTrackMeters(null);
        }
      } else {
        setOffTrackMeters(null);
      }
    }
  }, [
    currentPos,
    specialNavPhase,
    loadedTrack,
    routeSamples,
    activeNavPinTarget?.lat,
    activeNavPinTarget?.lon,
    handleCancelActiveRoute,
    showQuickToast,
    showTimedSpecialBanner,
  ]);

  const isOffTrackAlarmActive =
    specialNavPhase === 'especial_phase2_live' &&
    offTrackMeters !== null &&
    offTrackMeters > 40 &&
    !offTrackMuted;

  useEffect(() => {
    if (!isOffTrackAlarmActive) return;
    playOffTrackBeep();
    const id = window.setInterval(() => {
      playOffTrackBeep();
    }, 2000);
    return () => window.clearInterval(id);
  }, [isOffTrackAlarmActive]);

  const exitSpeedNavigation = useCallback(() => {
    setNavSpeedFullscreen(false);
    setShowDrivingSpeedLimitPopover(false);
  }, []);

  const handleToggleCompassMode = useCallback(() => {
    setDrivingHeadingUp((v) => !v);
  }, []);

  const handleCenterGpsClick = useCallback(() => {
    setDrivingMapUserPaused(false);
    setDrivingRecenterTick((t) => t + 1);
    acquireImmediateGpsIfMissing();
  }, [acquireImmediateGpsIfMissing]);

  const handleSelectMultiTrace = useCallback((trkId: string) => {
    setInspectedMapPin(null);
    setInspectedStageId(trkId);
    setSelectedTrackIdOverride(trkId);
  }, []);

  const handleSelectStagePin = useCallback((pin: MapStagePin) => {
    if (pin.trackId) {
      setInspectedMapPin(null);
      setInspectedStageId(pin.trackId);
      setSelectedTrackIdOverride(pin.trackId);
      return;
    }
    setInspectedStageId(null);
    setInspectedMapPin({
      id: pin.id,
      trackId: pin.trackId,
      trackName: pin.trackName,
      kind: pin.kind,
      title: `${pin.kind === 'start' ? 'Largada' : 'Chegada'} · ${pin.trackName}`,
      lat: pin.lat,
      lon: pin.lon,
      color: pin.kind === 'start' ? '#10B981' : '#E10600',
    });
  }, []);

  const handleSelectWaypoint = useCallback((wp: GeoWaypoint) => {
    setInspectedStageId(null);
    setInspectedMapPin({
      id: `wp:${wp.id}`,
      waypointId: wp.id,
      kind: 'waypoint',
      title: wp.name,
      subtitle: wp.description,
      lat: wp.lat,
      lon: wp.lon,
      color: '#9333EA',
    });
  }, []);

  const handleMapBackgroundClick = useCallback(() => {
    setInspectedStageId(null);
    setInspectedMapPin(null);
  }, []);

  const mergedVisibleWaypoints = useMemo(() => {
    if (visibleWaypoints.length === 0 && visibleTrackSplitWaypoints.length === 0) {
      return undefined;
    }
    return [...visibleWaypoints, ...visibleTrackSplitWaypoints];
  }, [visibleWaypoints, visibleTrackSplitWaypoints]);

  const stableEditableTrace = useMemo(
    () =>
      visibleFolderTracks.length > 0 && loadedTrack && !hiddenTrackSet.has(loadedTrack.id)
        ? routeSamples
        : EMPTY_SAMPLES,
    [visibleFolderTracks.length, loadedTrack, hiddenTrackSet, routeSamples]
  );

  const hasCurrentPosFix = Boolean(currentPos);
  const transitDestLat = transitDestination?.lat ?? null;
  const transitDestLon = transitDestination?.lon ?? null;
  const transitDestName = transitDestination?.name ?? '';
  const transitDestColor = transitDestination?.color ?? '#0B57D0';
  const transitRoadGeometry = activeOsrmRoute?.geometryLatLng;

  const memoTransitRoute = useMemo(() => {
    if (transitDestLat === null || transitDestLon === null || !hasCurrentPosFix) return null;
    return {
      toLat: transitDestLat,
      toLon: transitDestLon,
      label: transitDestName,
      color: transitDestColor,
      routeLatLngs: transitRoadGeometry,
    };
  }, [
    transitDestLat,
    transitDestLon,
    transitDestName,
    transitDestColor,
    transitRoadGeometry,
    hasCurrentPosFix,
  ]);

  const speedPctOfLimit = Math.min(
    100,
    Math.max(0, (speedKmh / Math.max(1, reccePrefs.speedLimitKmh)) * 100)
  );

  const activeFolderKey =
    effectiveFolderKey === '__all__' ? 'survey_all_folders' : effectiveFolderKey;

  const activeFolderLabel =
    effectiveFolderKey === '__all__'
      ? 'Todas as Pastas'
      : activeFolderGroup?.name || importedGeo?.documentName || 'Mapa da Prova';

  const activeFolderTracksCount = mergedTracks.length;

  const renderBottomNavBar = (translucent = false) => (
    <nav
      aria-label="Navegação do Levantamento"
      className={`grid grid-cols-5 border-t border-[var(--border-color)] pb-[env(safe-area-inset-bottom,0px)] ${
        translucent ? 'bg-[var(--bg-surface)]/80 backdrop-blur-md' : 'bg-[var(--bg-surface)]'
      }`}
    >
      <button
        type="button"
        onClick={() => {
          setShowRouteSheet(false);
          setShowMoreSheet(false);
          setActiveTab('map');
        }}
        className={`flex h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
          activeTab === 'map' && !showRouteSheet && !showMoreSheet
            ? 'text-sky-400'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <MapIcon className="h-4.5 w-4.5 shrink-0" />
        <span>Mapa</span>
      </button>

      <button
        type="button"
        onClick={() => {
          setShowRouteSheet(false);
          setShowMoreSheet(false);
          setShowLayerMenuPopover(false);
          setActiveTab('digital');
        }}
        className={`flex h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
          activeTab === 'digital' && !showRouteSheet && !showMoreSheet
            ? 'text-amber-400'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Compass className="h-4.5 w-4.5 shrink-0" />
        <span>Digital</span>
      </button>

      <button
        type="button"
        onClick={() => {
          setShowRouteSheet(false);
          setShowMoreSheet(false);
          setShowLayerMenuPopover(false);
          setTrackActionMenuId(null);
          setActiveTab('favorites');
        }}
        className={`flex h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
          activeTab === 'favorites' && !showRouteSheet && !showMoreSheet
            ? 'text-amber-400'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Star className="h-4.5 w-4.5 shrink-0" />
        <span>Favoritos</span>
      </button>

      <button
        type="button"
        onClick={() => {
          setShowMoreSheet(false);
          setShowLayerMenuPopover(false);
          setShowRouteSheet((v) => !v);
        }}
        className={`relative flex h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
          showRouteSheet
            ? 'text-emerald-400'
            : transitDestination
              ? 'text-sky-400'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <span className="relative">
          <Route className="h-4.5 w-4.5 shrink-0" />
          {transitDestination && (
            <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]" />
          )}
        </span>
        <span>Trajeto</span>
      </button>

      <button
        type="button"
        onClick={() => {
          setShowRouteSheet(false);
          setShowLayerMenuPopover(false);
          setShowMoreSheet((v) => !v);
        }}
        className={`flex h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
          showMoreSheet ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Menu className="h-4.5 w-4.5 shrink-0" />
        <span>Mais</span>
      </button>
    </nav>
  );

  if (!isActive) return null;

  return (
    <div
      className={`fixed inset-0 z-[9980] flex h-[100dvh] w-screen flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] ${
        recceZone === 'over' ? 'ring-2 ring-inset ring-red-500' : ''
      }`}
    >
      {/* Hidden KML/KMZ File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".kml,.kmz,.gpx,.geojson,.json"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* Floating Translucent Toast Notification */}
      {toastMsg && (
        <div className="pointer-events-auto fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[10025] flex max-w-[90vw] items-center gap-2 rounded-full border border-white/15 bg-slate-900/90 px-3.5 py-2 text-xs font-bold text-amber-300 shadow-2xl backdrop-blur-md">
          <span className="truncate">{toastMsg}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            aria-label="Fechar aviso"
            className="shrink-0 text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Special Start / Finish Event Banner (4s Start / 5s Finish) */}
      {specialBanner && (
        <div
          className={`pointer-events-none fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[10028] flex max-w-[92vw] items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs sm:text-sm font-black tracking-wide uppercase shadow-2xl backdrop-blur-md ${
            specialBanner.kind === 'start'
              ? 'border-emerald-300/60 bg-emerald-600/95 text-white'
              : 'border-amber-300/70 bg-slate-900/95 text-amber-300'
          }`}
        >
          <span className="truncate">{specialBanner.text}</span>
        </div>
      )}

      {/* Off-Track Alert Banner (> 40m during live Especial) with quick mute */}
      {specialNavPhase === 'especial_phase2_live' &&
        offTrackMeters !== null &&
        offTrackMeters > 40 && (
          <div className="pointer-events-auto fixed top-[max(3.85rem,calc(env(safe-area-inset-top)+3.25rem))] left-1/2 -translate-x-1/2 z-[10027] flex max-w-[92vw] items-center gap-2 rounded-2xl border border-red-300/70 bg-red-600/95 px-3 py-2 text-white shadow-2xl backdrop-blur-md">
            <AlertTriangle className="h-4.5 w-4.5 shrink-0 text-amber-200 animate-pulse" />
            <span className="font-mono text-xs sm:text-sm font-black tracking-wide uppercase tabular-nums whitespace-nowrap">
              ⚠️ FORA DO TRAÇADO ({offTrackMeters} m)
            </span>
            <button
              type="button"
              onClick={() => setOffTrackMuted((v) => !v)}
              aria-label={offTrackMuted ? 'Ativar bip de saída de rota' : 'Silenciar bip de saída de rota'}
              title={offTrackMuted ? 'Ativar áudio' : 'Silenciar áudio'}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-black/25 text-white active:scale-95"
            >
              {offTrackMuted ? (
                <VolumeX className="h-4 w-4 text-slate-300" />
              ) : (
                <Volume2 className="h-4 w-4 text-white" />
              )}
            </button>
          </div>
        )}

      {/* ===================================================================== */}
      {/* ABA 1: MAPA EM TELA CHEIA ESTILO MAPS.ME                              */}
      {/* ===================================================================== */}
      {activeTab === 'map' ? (
        <div
          className={
            navSpeedFullscreen
              ? 'fixed inset-0 z-[9995] h-[100dvh] w-screen overflow-hidden bg-[var(--bg-app)]'
              : 'relative flex-1 min-h-0 w-full overflow-hidden bg-[var(--bg-app)]'
          }
        >
          {/* Top-Left Compact Floating Controls: ← LEVANTAMENTO + Camada */}
          {!navSpeedFullscreen && (
            <div className="pointer-events-none absolute top-[max(0.625rem,env(safe-area-inset-top))] left-2.5 z-[425] flex flex-col items-start gap-2">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  className="pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-surface)]/85 px-3.5 text-xs font-extrabold tracking-wide text-[var(--text-primary)] uppercase shadow-lg backdrop-blur-md hover:opacity-90 active:scale-95"
                  aria-label="Voltar para tela principal"
                >
                  <ArrowLeft className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="font-['Barlow_Condensed'] text-base font-extrabold tracking-wide whitespace-nowrap">
                    LEVANTAMENTO
                  </span>
                </button>
              ) : (
                <div className="pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-surface)]/85 px-3.5 text-xs font-extrabold tracking-wide text-[var(--text-primary)] uppercase shadow-lg backdrop-blur-md">
                  <Compass className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="font-['Barlow_Condensed'] text-base font-extrabold tracking-wide whitespace-nowrap">
                    LEVANTAMENTO
                  </span>
                </div>
              )}

              {/* Compact Circular Layer Button + Quick Popover */}
              <div className="pointer-events-auto relative">
                <button
                  type="button"
                  onClick={() => setShowLayerMenuPopover((v) => !v)}
                  aria-label="Camadas do mapa"
                  title="Camadas do mapa (Claro, Escuro, Satélite, 2D/3D)"
                  className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md active:scale-95 transition-colors ${
                    showLayerMenuPopover || drivingMapTheme === 'satellite' || isFree3dActive
                      ? 'border-amber-400/60 bg-[var(--bg-surface)]/95 text-amber-300'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)]/85 text-[var(--text-primary)] hover:opacity-90'
                  }`}
                >
                  <Layers className="h-4.5 w-4.5" />
                </button>

                {showLayerMenuPopover && (
                  <div className="absolute left-0 top-12 w-44 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-1.5 text-[var(--text-primary)] shadow-2xl backdrop-blur-md space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setDrivingMapTheme('light');
                        setShowLayerMenuPopover(false);
                      }}
                      className={`flex min-h-[40px] w-full items-center gap-2 rounded-xl px-2.5 text-xs font-bold ${
                        drivingMapTheme === 'light'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <Sun className="h-4 w-4 shrink-0" />
                      <span>Ruas Claro</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDrivingMapTheme('dark');
                        setShowLayerMenuPopover(false);
                      }}
                      className={`flex min-h-[40px] w-full items-center gap-2 rounded-xl px-2.5 text-xs font-bold ${
                        drivingMapTheme === 'dark'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <Moon className="h-4 w-4 shrink-0" />
                      <span>Ruas Escuro</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDrivingMapTheme('satellite');
                        setShowLayerMenuPopover(false);
                      }}
                      className={`flex min-h-[40px] w-full items-center gap-2 rounded-xl px-2.5 text-xs font-bold ${
                        drivingMapTheme === 'satellite'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <MapIcon className="h-4 w-4 shrink-0" />
                      <span>Satélite</span>
                    </button>

                    <div className="my-1 border-t border-white/10" />

                    <button
                      type="button"
                      onClick={() => {
                        handleToggleFree3d();
                        setShowLayerMenuPopover(false);
                      }}
                      className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 text-xs font-bold ${
                        isFree3dActive
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Box className="h-4 w-4 shrink-0" />
                        <span>Modo 3D</span>
                      </span>
                      <span className="font-mono text-[10px] uppercase">
                        {isFree3dActive ? 'ON' : '2D'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowOfflineCoverageLayer((v) => !v);
                        setShowLayerMenuPopover(false);
                      }}
                      className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 text-xs font-bold ${
                        shouldDisplayOfflineCoverage && offlineCoverageBoxes.length > 0
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
                          : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <HardDrive className="h-4 w-4 shrink-0" />
                        <span className="truncate">Áreas Offline</span>
                      </span>
                      <span className="font-mono text-[10px] uppercase shrink-0 tabular-nums">
                        {!isOnline && !showOfflineCoverageLayer
                          ? `AUTO (${offlinePacks.length})`
                          : showOfflineCoverageLayer
                            ? `ON (${offlinePacks.length})`
                            : 'OFF'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Top-Right Compact Active Route / Live Especial Pill */}
          {!navSpeedFullscreen &&
            (transitDestination ||
              specialNavPhase === 'especial_phase2_armed' ||
              specialNavPhase === 'especial_phase2_live') &&
            !inspectedStage &&
            !inspectedMapPin && (
              <div className="pointer-events-auto absolute top-[max(0.625rem,env(safe-area-inset-top))] right-2.5 z-[425] flex max-w-[56vw] items-center gap-2 rounded-2xl border border-sky-400/35 bg-slate-900/75 px-2.5 py-1.5 shadow-xl backdrop-blur-md">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-extrabold text-white">
                    {transitDestination
                      ? transitDestination.name
                      : loadedTrack?.name || 'Especial Ativa'}
                  </p>
                  <p className="font-mono text-[10px] font-bold text-sky-300 tabular-nums truncate">
                    {transitDestination
                      ? osrmGuidance
                        ? `${osrmGuidance.remainingTotalKm.toFixed(1).replace('.', ',')} km · ~${osrmGuidance.etaMin} min`
                        : transitDestination.distM !== null
                          ? `${(transitDestination.distM / 1000).toFixed(1).replace('.', ',')} km`
                          : 'Guia ativo'
                      : specialNavPhase === 'especial_phase2_live'
                        ? `Especial ao vivo${guidance ? ` · ${guidance.remainingTotalKm.toFixed(1).replace('.', ',')} km` : ''}`
                        : 'Aguardando Largada'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNavSpeedFullscreen(true)}
                  className="min-h-[32px] shrink-0 rounded-lg bg-sky-500 px-2 text-[10px] font-extrabold uppercase text-slate-950"
                >
                  3D
                </button>
                <button
                  type="button"
                  onClick={handleCancelActiveRoute}
                  aria-label="Parar rota"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-red-400/40 bg-red-500/20 text-red-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

          {/* Fullscreen Interactive Map (Strict React.memo isolation from footer/clock/speed ticks) */}
          <VelocityMapboxView
            trackId={
              loadedTrack?.id ??
              (importedGeo ? `geo-${importedGeo.documentName}` : 'levantamento-erechim')
            }
            editableTrace={stableEditableTrace}
            traceColor={loadedTrack?.id ? stageColorMap.get(loadedTrack.id) : undefined}
            multiTraces={multiTraces.length > 0 ? multiTraces : undefined}
            showTraceLabels={showTitlesOnMap}
            offlineCoverageBoxes={offlineCoverageBoxes}
            focusBoundsRequest={focusOfflineBounds}
            stagePins={stagePins.length > 0 ? stagePins : undefined}
            waypoints={mergedVisibleWaypoints}
            suppressDefaultMarkerPopups
            hideMarkerLabels={!showTitlesOnMap}
            waypointColorOverride="#9333EA"
            orderedTraps={EMPTY_TRAPS}
            postEditIdx={0}
            currentPos={currentPos}
            navigationMode={wazeNavActive || navSpeedFullscreen || drivingHeadingUp}
            driving3dMode={navSpeedFullscreen || isFree3dActive}
            headingUp={wazeNavActive || navSpeedFullscreen || drivingHeadingUp ? drivingHeadingUp : undefined}
            drivingTheme={drivingMapTheme}
            defaultMapStyle="streets"
            recenterTrigger={drivingRecenterTick}
            onUserPanChanged={setDrivingMapUserPaused}
            free3dActive={isFree3dActive}
            onToggleFree3d={handleToggleFree3d}
            hideBuiltInTopControls
            mapsMeHudControls
            compassHeadingUp={drivingHeadingUp}
            onToggleCompassMode={handleToggleCompassMode}
            onCenterGpsClick={handleCenterGpsClick}
            navHeadingDeg={headingDeg}
            zoomControlsBottomClass={
              inspectedStage || inspectedMapPin
                ? 'bottom-[calc(286px+env(safe-area-inset-bottom,0px))]'
                : 'bottom-[calc(146px+env(safe-area-inset-bottom,0px))]'
            }
            fullscreenZoomBottomClass="bottom-[214px] sm:bottom-[228px]"
            transitRoute={memoTransitRoute}
            onSelectMultiTrace={handleSelectMultiTrace}
            onSelectStagePin={handleSelectStagePin}
            onSelectWaypoint={handleSelectWaypoint}
            onMapBackgroundClick={handleMapBackgroundClick}
            isExternalFullscreen={navSpeedFullscreen}
            onFullscreenToggle={navSpeedFullscreen ? exitSpeedNavigation : undefined}
            containerClassName="relative h-full w-full overflow-hidden bg-[var(--bg-app)]"
          />

          {/* Normal-mode floating Recentralizar button on mobile/desktop when auto-follow paused */}
          {!navSpeedFullscreen &&
            drivingMapUserPaused &&
            (wazeNavActive || drivingHeadingUp) && (
              <button
                type="button"
                onClick={handleCenterGpsClick}
                className="pointer-events-auto absolute left-2.5 bottom-[calc(148px+env(safe-area-inset-bottom,0px))] z-[435] inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-sky-300/75 bg-sky-500 px-3.5 text-xs font-extrabold uppercase text-slate-950 shadow-2xl active:scale-95"
              >
                <LocateFixed className="h-4 w-4 shrink-0" />
                <span>Recentralizar</span>
              </button>
            )}

          {/* Sibling MAPS.ME Slide-Up Action Cards (isolated outside VelocityMapboxView) */}
          {(inspectedStage || inspectedMapPin) && !navSpeedFullscreen && (() => {
            const pinDistM =
              inspectedMapPin && currentPos
                ? haversineMetersVel(
                    currentPos.lat,
                    currentPos.lon,
                    inspectedMapPin.lat,
                    inspectedMapPin.lon
                  )
                : null;
            const pinDistLabel =
              pinDistM === null
                ? 'Aguardando GPS para distância'
                : pinDistM >= 1000
                  ? `${(pinDistM / 1000).toFixed(1).replace('.', ',')} km em linha reta`
                  : `${Math.round(pinDistM)} m em linha reta`;

            return (
              <div className="pointer-events-none absolute inset-0 z-[445]">
                {/* MAPS.ME Slide-Up Stage Bottom Card */}
                {inspectedStage && (
                  <div className="pointer-events-auto absolute inset-x-2.5 bottom-[calc(142px+env(safe-area-inset-bottom,0px))] z-30 flex justify-center">
                    <div className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-3.5 text-[var(--text-primary)] shadow-2xl backdrop-blur-md space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-3 w-3 shrink-0 rounded-full border border-white/70"
                              style={{
                                backgroundColor:
                                  stageColorMap.get(inspectedStage.id) || '#F97316',
                              }}
                            />
                            <p className="truncate text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                              {inspectedStage.folderName || 'Especial Selecionada'}
                            </p>
                          </div>
                          <h3 className="mt-0.5 truncate text-base font-extrabold text-[var(--text-primary)]">
                            {inspectedStage.name}
                          </h3>
                          <p className="font-mono text-xs font-bold text-amber-400 tabular-nums">
                            Distância total: {inspectedStage.referenceDistanceKm.toFixed(2).replace('.', ',')} km
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInspectedStageId(null)}
                          aria-label="Fechar card da especial"
                          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <X className="h-5 w-5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleStartGuidanceToStageStart(inspectedStage)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3 text-xs font-extrabold uppercase text-slate-950 hover:bg-sky-400 active:scale-[0.98] whitespace-nowrap"
                        >
                          <Navigation className="h-4 w-4 shrink-0" />
                          <span>LARGADA</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleNavigateSpecialStage(inspectedStage)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold uppercase text-slate-950 hover:bg-emerald-400 active:scale-[0.98] whitespace-nowrap"
                        >
                          <Flag className="h-4 w-4 shrink-0" />
                          <span>ESPECIAL</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* MAPS.ME Slide-Up Waypoint Bottom Card */}
                {inspectedMapPin && !inspectedStage && (
                  <div className="pointer-events-auto absolute inset-x-2.5 bottom-[calc(142px+env(safe-area-inset-bottom,0px))] z-30 flex justify-center">
                    <div className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-3.5 text-[var(--text-primary)] shadow-2xl backdrop-blur-md space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold tracking-wider text-purple-400 uppercase">
                            Ponto de Apoio
                          </p>
                          <p className="mt-0.5 truncate text-base font-extrabold text-[var(--text-primary)]">
                            {inspectedMapPin.title}
                          </p>
                          <p className="font-mono text-xs font-semibold text-sky-400 tabular-nums">
                            {pinDistLabel}
                          </p>
                          {inspectedMapPin.subtitle && (
                            <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-secondary)]">
                              {inspectedMapPin.subtitle}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setInspectedMapPin(null)}
                          aria-label="Fechar popup do ponto"
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <X className="h-5 w-5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleNavigateToPinTarget(inspectedMapPin)}
                        className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-extrabold tracking-wide text-slate-950 uppercase hover:bg-amber-400 active:scale-[0.98]"
                      >
                        <Navigation className="h-4 w-4 shrink-0" />
                        <span>IR ATÉ ESTE PONTO</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Sibling Fullscreen 3D HUD (isolated outside VelocityMapboxView so speed/trip/clock never trigger map redraws) */}
          {navSpeedFullscreen && (() => {
            const isEspecialStagePhase =
              specialNavPhase === 'especial_phase2_armed' ||
              specialNavPhase === 'especial_phase2_live';
            const isFreeNav = targetPointMode === 'free' && !isEspecialStagePhase;
            const scopedGuidance = isFreeNav || selectedPoiId ? null : guidance;
            const activeKind: ManeuverKind = isEspecialStagePhase
              ? scopedGuidance?.kind ?? 'straight'
              : osrmGuidance?.nextKind ??
                scopedGuidance?.kind ??
                (transitDestination ? 'straight' : 'finish');
            const distM = isFreeNav
              ? null
              : isEspecialStagePhase
                ? scopedGuidance?.distToManeuverM ?? null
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
                ? '--'
                : distM >= 1000
                  ? `${(distM / 1000).toFixed(1).replace('.', ',')} km`
                  : `${distM} m`;
            const primaryHeadline = isFreeNav
              ? 'Navegação Livre 3D'
              : isEspecialStagePhase
                ? scopedGuidance?.instruction || loadedTrack?.name || 'Siga o traçado oficial'
                : isRecalculatingRoute
                  ? 'Recalculando...'
                  : osrmGuidance?.nextRoadName
                    ? osrmGuidance.nextRoadName
                    : osrmGuidance
                      ? osrmGuidance.nextInstruction
                      : scopedGuidance?.instruction ||
                        transitDestination?.name ||
                        'Siga pela especial';
            const primarySubtitle = isFreeNav
              ? 'Acompanhando GPS em tempo real'
              : isEspecialStagePhase
                ? specialNavPhase === 'especial_phase2_live'
                  ? `Especial ao vivo · ${loadedTrack?.name || 'Traçado oficial'}`
                  : `Aguardando Largada · ${loadedTrack?.name || 'Traçado oficial'}`
                : isRecalculatingRoute
                  ? 'Atualizando trajeto'
                  : osrmGuidance?.nextRoadName
                    ? osrmGuidance.nextInstruction
                    : scopedGuidance?.targetLabel ||
                      (isOnline ? 'Guia por azimute' : 'Modo Offline');

            const displayLanes =
              isFreeNav || isEspecialStagePhase
                ? []
                : buildDisplayLanes(activeKind, osrmGuidance?.nextLanes);
            const hasFollowing = Boolean(
              !isFreeNav &&
                !isEspecialStagePhase &&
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
              : !isEspecialStagePhase && osrmGuidance
                ? osrmGuidance.etaMin
                : !isEspecialStagePhase &&
                    transitDestination?.distM !== null &&
                    transitDestination?.distM !== undefined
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
              : !isEspecialStagePhase && osrmGuidance
                ? osrmGuidance.remainingTotalKm
                : scopedGuidance
                  ? scopedGuidance.remainingTotalKm
                  : transitDestination?.distM !== null && transitDestination?.distM !== undefined
                    ? transitDestination.distM / 1000
                    : null;
            const directStartM = initialTransitDistMRef.current;
            const directProgressPct =
              directStartM &&
              transitDestination?.distM !== null &&
              transitDestination?.distM !== undefined
                ? Math.min(
                    100,
                    Math.max(
                      0,
                      ((directStartM - transitDestination.distM) / directStartM) * 100
                    )
                  )
                : 0;
            const progressPct = isFreeNav
              ? 0
              : !isEspecialStagePhase && osrmGuidance
                ? osrmGuidance.progressPct
                : scopedGuidance
                  ? scopedGuidance.progressPct
                  : directProgressPct;
            const etaArrivalDate =
              etaMinutes !== null
                ? new Date(drivingClockNowMs + settings.clockOffsetMs + etaMinutes * 60_000)
                : null;
            const etaClockLabel = etaArrivalDate
              ? `${String(etaArrivalDate.getHours()).padStart(2, '0')}:${String(
                  etaArrivalDate.getMinutes()
                ).padStart(2, '0')}`
              : '--:--';
            const themeLabel = drivingMapTheme === 'satellite' ? 'Satélite' : 'Ruas';

            return (
              <div className="pointer-events-none absolute inset-0 z-[430] overflow-hidden">
                {/* Top Left: Sygic-style Turn Banner + Lanes */}
                <div className="pointer-events-auto absolute top-[max(10px,env(safe-area-inset-top))] left-2.5 z-50 max-w-[min(60vw,310px)] sm:max-w-[340px]">
                  <div
                    className={`flex items-center gap-2.5 px-3 py-2 text-white shadow-2xl border ${
                      isEspecialStagePhase
                        ? 'border-emerald-300/60 bg-emerald-700'
                        : isRecalculatingRoute
                          ? 'border-amber-300/60 bg-[#B45309]'
                          : 'border-white/20 bg-[#0B57D0]'
                    } ${displayLanes.length > 0 ? 'rounded-t-2xl' : 'rounded-2xl'}`}
                  >
                    <div className="flex shrink-0 items-center justify-center rounded-xl bg-black/20 p-2">
                      {isFreeNav ? (
                        <Navigation className="h-8 w-8 text-white" />
                      ) : !isEspecialStagePhase && osrmGuidance ? (
                        renderManeuverIcon(
                          osrmGuidance.nextKind,
                          'h-8 w-8 text-white',
                          osrmGuidance.nextExitNumber
                        )
                      ) : scopedGuidance ? (
                        renderManeuverIcon(scopedGuidance.kind, 'h-8 w-8 text-white')
                      ) : (
                        <ArrowUp
                          className="h-8 w-8 text-white transition-transform duration-200"
                          style={{
                            transform: transitDestination
                              ? `rotate(${Math.round(transitDestination.relArrowDeg)}deg)`
                              : undefined,
                          }}
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="font-mono text-2xl font-black leading-none tracking-tight text-white tabular-nums">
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

                {/* Top Right: Speed Limit + Current Speed + Close 3D HUD */}
                <div className="pointer-events-auto absolute top-[max(10px,env(safe-area-inset-top))] right-2.5 z-50 flex flex-col items-end gap-1.5">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center">
                      <button
                        type="button"
                        onClick={() => setShowDrivingSpeedLimitPopover((v) => !v)}
                        title="Toque para ajustar limite de velocidade"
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
                        <span className="text-[9px] font-bold uppercase opacity-90">km/h</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={exitSpeedNavigation}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/20 bg-[#0B0F17]/90 text-white shadow-xl hover:border-red-400 hover:bg-[#DC2626] active:scale-95"
                      aria-label="Sair da navegação 3D"
                    >
                      <X className="h-5 w-5 stroke-[2.5]" />
                    </button>
                  </div>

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

                {/* Right Middle: Recenter & Layer Toggle */}
                <div className="pointer-events-auto absolute right-2.5 top-[44%] -translate-y-1/2 z-40 flex flex-col items-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDrivingHeadingUp(true);
                      setDrivingMapUserPaused(false);
                      setDrivingRecenterTick((t) => t + 1);
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-extrabold shadow-xl active:scale-95 ${
                      drivingMapUserPaused
                        ? 'border-sky-300 bg-sky-500 text-slate-950'
                        : 'border-white/20 bg-[#0B0F17]/90 text-white'
                    }`}
                  >
                    <LocateFixed className="h-4 w-4 shrink-0" />
                    <span className={drivingMapUserPaused ? 'inline' : 'hidden sm:inline'}>
                      Recentralizar
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setDrivingMapTheme((prev) =>
                        prev === 'satellite' ? 'light' : 'satellite'
                      )
                    }
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/20 bg-[#0B0F17]/90 px-3 text-xs font-extrabold text-white shadow-xl active:scale-95"
                  >
                    <Layers className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>{themeLabel}</span>
                  </button>
                </div>

                {/* Speed Limit Quick Popover */}
                {showDrivingSpeedLimitPopover && (
                  <div className="pointer-events-auto absolute top-[86px] right-2.5 z-50 w-[min(86vw,290px)] rounded-2xl border border-white/20 bg-[#0B0F17]/95 px-3 py-3 text-white shadow-2xl">
                    <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                      <span className="text-[11px] font-extrabold tracking-wider uppercase">
                        Limite de Velocidade
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setReccePrefs((prev) => ({ ...prev, enabled: !prev.enabled }))
                        }
                        className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-black uppercase ${
                          reccePrefs.enabled
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                            : 'bg-white/10 text-white/60 border border-white/15'
                        }`}
                      >
                        {reccePrefs.enabled ? 'Ativo' : 'Off'}
                      </button>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-1.5 font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() =>
                          setReccePrefs((prev) => ({
                            ...prev,
                            enabled: true,
                            speedLimitKmh: Math.max(10, prev.speedLimitKmh - 5),
                          }))
                        }
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/20 bg-[#131A26] text-xs font-extrabold text-white"
                      >
                        -5
                      </button>
                      <div className="flex items-baseline justify-center gap-1 rounded-xl border border-white/20 bg-black/50 px-2.5 py-2">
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
                          className="w-12 bg-transparent text-center font-mono text-lg font-black text-white focus:outline-none"
                        />
                        <span className="text-[10px] font-bold text-slate-400 uppercase">
                          km/h
                        </span>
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
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/20 bg-[#131A26] text-xs font-extrabold text-white"
                      >
                        +5
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowDrivingSpeedLimitPopover(false)}
                        className="inline-flex h-11 items-center justify-center rounded-xl bg-amber-500 px-3 text-xs font-extrabold text-slate-950 uppercase"
                      >
                        OK
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom Translucent Telemetry + Progress in Fullscreen 3D HUD */}
                <div className="pointer-events-auto absolute bottom-[max(10px,env(safe-area-inset-bottom))] inset-x-2 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-[min(96vw,680px)] z-50 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 px-3 py-3.5 text-[var(--text-primary)] shadow-2xl backdrop-blur-md">
                  {!isFreeNav && (
                    <div className="pb-2.5 mb-2.5 border-b border-[var(--border-color)] space-y-1.5">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-color)]">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isEspecialStagePhase ? 'bg-emerald-400' : 'bg-sky-400'
                          }`}
                          style={{
                            width: `${Math.min(100, Math.max(4, Math.round(progressPct)))}%`,
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums leading-none">
                        <div className="flex items-baseline gap-2.5">
                          <span className="text-base font-black text-[var(--text-primary)]">
                            {remainingKmVal !== null
                              ? `${remainingKmVal.toFixed(1).replace('.', ',')} km`
                              : '-- km'}
                          </span>
                          <span className="text-sm font-extrabold text-emerald-400">
                            {etaMinutes !== null ? `${etaMinutes} min` : '-- min'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-base font-black text-[var(--text-primary)]">
                            ETA {etaClockLabel}
                          </span>
                          <button
                            type="button"
                            onClick={handleCancelActiveRoute}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-400/50 bg-red-500/20 px-2.5 text-[11px] font-extrabold text-red-400 uppercase"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Cancelar</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  {renderMapTelemetryRow()}
                </div>
              </div>
            );
          })()}

          {/* Translucent Instrument Strip + MAPS.ME Bottom Navigation Bar */}
          {!navSpeedFullscreen && (
            <div className="pointer-events-auto absolute inset-x-0 bottom-0 z-[430] border-t border-[var(--border-color)] bg-[var(--bg-surface)]/85 backdrop-blur-md">
              <div className="px-3 pt-2 pb-1.5">{renderMapTelemetryRow()}</div>
              {renderBottomNavBar(true)}
            </div>
          )}
        </div>
      ) : activeTab === 'favorites' ? (
        /* ===================================================================== */
        /* ABA 3: FAVORITOS ESTILO MAPS.ME (PASTAS + OLHO + PISTAS + MENU •••)   */
        /* ===================================================================== */
        (() => {
          const activeFavGroup =
            favoritesFolderKey !== null
              ? folderGroups.find((g) => g.key === favoritesFolderKey) ?? null
              : null;

          return (
            <div className="flex flex-1 min-h-0 flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
              {/* Clean Compact Header */}
              <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
                {activeFavGroup ? (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFavoritesFolderKey(null);
                          setTrackActionMenuId(null);
                          setConfirmDeleteTrackId(null);
                        }}
                        aria-label="Voltar para pastas de Favoritos"
                        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-primary)] active:scale-95"
                      >
                        <ArrowLeft className="h-4.5 w-4.5" />
                      </button>
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-extrabold text-[var(--text-primary)]">
                          {activeFavGroup.name}
                        </h2>
                        <p className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {activeFavGroup.tracks.length}{' '}
                          {activeFavGroup.tracks.length === 1 ? 'pista' : 'pistas'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleFolderVisibility(activeFavGroup.tracks)}
                      aria-label="Mostrar ou ocultar todas as pistas da pasta"
                      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        activeFavGroup.tracks.some((t) => !hiddenTrackSet.has(t.id))
                          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                          : 'border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {activeFavGroup.tracks.some((t) => !hiddenTrackSet.has(t.id)) ? (
                        <Eye className="h-4.5 w-4.5" />
                      ) : (
                        <EyeOff className="h-4.5 w-4.5" />
                      )}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      {onBack && (
                        <button
                          type="button"
                          onClick={onBack}
                          aria-label="Voltar"
                          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] text-amber-400 active:scale-95"
                        >
                          <ArrowLeft className="h-4.5 w-4.5" />
                        </button>
                      )}
                      <div>
                        <h2 className="text-lg font-extrabold text-[var(--text-primary)]">Favoritos</h2>
                        <p className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {folderGroups.length} {folderGroups.length === 1 ? 'pasta' : 'pastas'} ·{' '}
                          {activeFolderTracksCount} pistas
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-extrabold text-amber-300 uppercase active:scale-95"
                    >
                      <Upload className="h-3.5 w-3.5 shrink-0" />
                      <span>KML/KMZ</span>
                    </button>
                  </>
                )}
              </div>

              {/* Scrollable List Body */}
              <div
                className="flex-1 overflow-y-auto px-3 py-3 space-y-2"
                onClick={() => setTrackActionMenuId(null)}
              >
                {!activeFavGroup ? (
                  folderGroups.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[var(--border-color)] bg-[var(--bg-card)] p-6 text-center space-y-3">
                      <Star className="mx-auto h-8 w-8 text-amber-400/70" />
                      <div>
                        <p className="text-sm font-extrabold text-[var(--text-primary)]">
                          Nenhuma pasta ou especial importada
                        </p>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Importe um arquivo KML ou KMZ para visualizar as especiais no mapa.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-extrabold uppercase text-slate-950"
                      >
                        <Upload className="h-4 w-4" />
                        <span>Importar KML / KMZ</span>
                      </button>
                    </div>
                  ) : (
                    folderGroups.map((grp) => {
                      const folderVisible = grp.tracks.some((t) => !hiddenTrackSet.has(t.id));
                      const wpCount = grp.isFolder
                        ? mergedWaypoints.filter(
                            (wp) =>
                              (wp.folderId && grp.tracks.some((t) => t.folderId === wp.folderId)) ||
                              (wp.folderName && wp.folderName === grp.name)
                          ).length
                        : mergedWaypoints.filter((wp) => !wp.folderId && !wp.folderName).length;

                      return (
                        <div
                          key={grp.key}
                          className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] px-3 py-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFolderKey(grp.key);
                              setFavoritesFolderKey(grp.key);
                              setTrackActionMenuId(null);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left py-0.5"
                          >
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                              <Folder className="h-5 w-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-extrabold text-[var(--text-primary)]">
                                {grp.name}
                              </p>
                              <p className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                                {grp.tracks.length}{' '}
                                {grp.tracks.length === 1 ? 'pista' : 'pistas'}
                                {wpCount > 0 ? ` · ${wpCount} marcos` : ''}
                              </p>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleFolderVisibility(grp.tracks)}
                            aria-label={
                              folderVisible
                                ? `Ocultar pasta ${grp.name} no mapa`
                                : `Mostrar pasta ${grp.name} no mapa`
                            }
                            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors ${
                              folderVisible
                                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                                : 'border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {folderVisible ? (
                              <Eye className="h-5 w-5" />
                            ) : (
                              <EyeOff className="h-5 w-5" />
                            )}
                          </button>
                        </div>
                      );
                    })
                  )
                ) : (
                  activeFavGroup.tracks.map((tr) => {
                    const col = stageColorMap.get(tr.id) || '#F97316';
                    const isHidden = hiddenTrackSet.has(tr.id);
                    const isMenuOpen = trackActionMenuId === tr.id;
                    const isConfirmDelete = confirmDeleteTrackId === tr.id;

                    return (
                      <div
                        key={tr.id}
                        className={`relative flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 ${
                          isHidden
                            ? 'border-[var(--border-color)] bg-[var(--bg-elevated)] opacity-65'
                            : 'border-[var(--border-color)] bg-[var(--bg-card)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setHiddenTrackIds((prev) => prev.filter((id) => id !== tr.id));
                            setSelectedTrackIdOverride(tr.id);
                            setInspectedStageId(tr.id);
                            setInspectedMapPin(null);
                            setActiveTab('map');
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left py-0.5"
                        >
                          <span
                            className="h-4 w-4 shrink-0 rounded-full border-2 border-white/80 shadow-xs"
                            style={{ backgroundColor: col }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-extrabold text-[var(--text-primary)] break-words">
                              {tr.name}
                            </p>
                            <p className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                              {tr.referenceDistanceKm.toFixed(2).replace('.', ',')} km
                              {isHidden ? ' · Oculta no mapa' : ''}
                            </p>
                          </div>
                        </button>

                        <div
                          className="relative flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleToggleTrackVisibility(tr.id)}
                            aria-label={isHidden ? `Mostrar ${tr.name}` : `Ocultar ${tr.name}`}
                            className={`inline-flex h-10 w-10 items-center justify-center rounded-full ${
                              isHidden ? 'text-[var(--text-secondary)]' : 'text-emerald-400'
                            }`}
                          >
                            {isHidden ? (
                              <EyeOff className="h-4.5 w-4.5" />
                            ) : (
                              <Eye className="h-4.5 w-4.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteTrackId(null);
                              setTrackActionMenuId((prev) => (prev === tr.id ? null : tr.id));
                            }}
                            aria-label={`Mais ações para ${tr.name}`}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <MoreHorizontal className="h-5 w-5" />
                          </button>

                          {isMenuOpen && (
                            <div className="absolute right-0 top-12 z-50 w-56 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-primary)] shadow-2xl space-y-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setTrackActionMenuId(null);
                                  setActiveTab('map');
                                  handleStartGuidanceToStageStart(tr);
                                }}
                                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-extrabold uppercase text-sky-400 hover:bg-[var(--bg-elevated)] text-left"
                              >
                                <Navigation className="h-4 w-4 shrink-0" />
                                <span>LARGADA</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setTrackActionMenuId(null);
                                  setActiveTab('map');
                                  handleNavigateSpecialStage(tr);
                                }}
                                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-extrabold uppercase text-emerald-400 hover:bg-[var(--bg-elevated)] text-left"
                              >
                                <Flag className="h-4 w-4 shrink-0" />
                                <span>ESPECIAL</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setTrackActionMenuId(null);
                                  setEditingTrackModal({
                                    track: tr,
                                    name: tr.name,
                                    color: col,
                                  });
                                }}
                                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] text-left"
                              >
                                <Pencil className="h-4 w-4 shrink-0 text-amber-400" />
                                <span>Editar</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setTrackActionMenuId(null);
                                  void handleShareTrackKml(tr);
                                }}
                                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] text-left"
                              >
                                <Share2 className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                                <span>Compartilhar</span>
                              </button>

                              <div className="border-t border-[var(--border-color)] my-1" />

                              {isConfirmDelete ? (
                                <div className="flex items-center gap-1.5 px-1.5 py-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSurveyTrack(tr)}
                                    className="flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-xl bg-red-600 text-xs font-extrabold text-white uppercase"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    <span>Confirmar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTrackId(null)}
                                    className="min-h-[38px] rounded-xl border border-[var(--border-color)] px-2.5 text-xs font-bold text-[var(--text-secondary)]"
                                  >
                                    Não
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTrackId(tr.id)}
                                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-bold text-red-400 hover:bg-red-500/15 text-left"
                                >
                                  <Trash2 className="h-4 w-4 shrink-0" />
                                  <span>Apagar</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Bottom MAPS.ME Toggles on Favorites Folder Screen */}
              {!activeFavGroup && (
                <div className="shrink-0 border-t border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-2.5 space-y-2.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allTracksVisibleOnMap}
                    onClick={handleToggleAllTracksOnMap}
                    className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left"
                  >
                    <span className="text-sm font-bold text-[var(--text-primary)]">
                      Mostrar todas as pistas no mapa
                    </span>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        allTracksVisibleOnMap ? 'bg-emerald-500' : 'bg-zinc-600'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          allTracksVisibleOnMap ? 'translate-x-5' : 'translate-x-0.5'
                        }`}
                      />
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={showTitlesOnMap}
                    onClick={() => setShowTitlesOnMap((v) => !v)}
                    className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left"
                  >
                    <span className="text-sm font-bold text-[var(--text-primary)]">
                      Mostrar títulos no mapa
                    </span>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        showTitlesOnMap ? 'bg-amber-500' : 'bg-zinc-600'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          showTitlesOnMap ? 'translate-x-5' : 'translate-x-0.5'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              )}

              {renderBottomNavBar(false)}
            </div>
          );
        })()
      ) : (
        /* ===================================================================== */
        /* ABA 2: PAINEL DIGITAL (Clean Cockpit Hierarchy + Bottom Nav Bar)      */
        /* ===================================================================== */
        <div className="flex flex-1 min-h-0 flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
          <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] px-3 text-xs font-extrabold tracking-wide text-[var(--text-primary)] uppercase active:scale-95"
              >
                <ArrowLeft className="h-4 w-4 text-amber-400" />
                <span>LEVANTAMENTO</span>
              </button>
            ) : (
              <span className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--text-primary)] uppercase">
                PAINEL DIGITAL
              </span>
            )}
            <span className="text-xs font-extrabold tracking-wider text-amber-400 uppercase">
              Instrumentos
            </span>
          </div>
          <div className="flex-1 overflow-y-auto px-3 py-3">
          <div className="mx-auto max-w-4xl space-y-2.5">
            {/* Compact Top Control Bar: GPS/Simulator + PAUSAR + ZERAR TUDO */}
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSource('gps');
                      setSimRunning(false);
                    }}
                    className={`min-h-[44px] rounded-lg px-4 text-xs font-extrabold uppercase whitespace-nowrap transition-colors ${
                      source === 'gps'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    GPS
                  </button>
                  <button
                    type="button"
                    onClick={() => setSource('simulator')}
                    className={`min-h-[44px] rounded-lg px-4 text-xs font-extrabold uppercase whitespace-nowrap transition-colors ${
                      source === 'simulator'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Simulador
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCounting((prev) => {
                        const next = !prev;
                        if (source === 'simulator') setSimRunning(next);
                        return next;
                      });
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-extrabold uppercase whitespace-nowrap transition-colors ${
                      isCounting
                        ? 'border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'border-emerald-400/50 bg-emerald-500/20 text-emerald-400'
                    }`}
                  >
                    {isCounting ? (
                      <>
                        <Pause className="h-4 w-4 fill-current shrink-0" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current shrink-0" />
                        <span>Retomar</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleResetAllSurvey}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/15 px-3.5 text-xs font-extrabold text-red-400 uppercase whitespace-nowrap hover:bg-red-500/25"
                  >
                    <RotateCcw className="h-4 w-4 shrink-0" />
                    <span>Zerar Tudo</span>
                  </button>
                </div>
              </div>

              {source === 'simulator' && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] px-3 py-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSimRunning((v) => !v)}
                      className={`min-h-[44px] rounded-xl px-4 text-xs font-extrabold uppercase whitespace-nowrap ${
                        simRunning
                          ? 'border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]'
                          : 'bg-amber-500 text-slate-950'
                      }`}
                    >
                      {simRunning ? 'Pausar Sim' : 'Iniciar Sim'}
                    </button>
                    <span className="font-mono text-sm font-extrabold text-amber-400 tabular-nums whitespace-nowrap">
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
                    className="flex-1 min-w-[160px] accent-amber-500"
                    aria-label="Velocidade do simulador"
                  />
                </div>
              )}
            </div>

            {/* Primary Odometers Grid: ODÔMETRO TOTAL & TRIP */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* Total Odometer */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold tracking-widest text-[var(--text-secondary)] uppercase">
                    ODÔMETRO TOTAL
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      totalKmRef.current = 0;
                      setTotalKm(0);
                      simProgressKmRef.current = 0;
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] px-3 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Zerar</span>
                  </button>
                </div>

                {editingTotalOdo ? (
                  <div className="my-2.5 space-y-2">
                    <div className="flex items-center gap-2">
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
                        className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-amber-500 bg-[var(--bg-elevated)] px-3 text-center font-mono text-2xl font-black text-[var(--text-primary)] tabular-nums focus:outline-none"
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
                        className="min-h-[48px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 font-mono text-xs font-extrabold text-amber-400 uppercase"
                      >
                        {odoEditUnit}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingTotalOdo(false)}
                        className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)]"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => applyOdometerKeyboardValue('total', totalOdoInput)}
                        className="min-h-[44px] rounded-xl bg-amber-500 text-xs font-extrabold text-slate-950 uppercase"
                      >
                        Aplicar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTotalOdoInput(
                        odoEditUnit === 'm' ? String(totalMeters) : totalKm.toFixed(3)
                      );
                      setEditingTotalOdo(true);
                    }}
                    className="group my-2 flex flex-col items-center justify-center rounded-xl py-2 hover:bg-[var(--bg-elevated)]"
                  >
                    <span className="font-mono text-[clamp(2rem,8.5vw,3.15rem)] leading-none font-black tracking-tight text-[var(--text-primary)] tabular-nums">
                      {totalKm.toFixed(2).replace('.', ',')}{' '}
                      <span className="text-lg font-bold text-[var(--text-secondary)]">km</span>
                    </span>
                    <span className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-sm font-bold text-[var(--text-secondary)] tabular-nums">
                      <span>{totalMeters.toLocaleString('pt-BR')} m</span>
                      <Pencil className="h-3.5 w-3.5 opacity-60 group-hover:text-amber-400" />
                    </span>
                  </button>
                )}
              </div>

              {/* Trip Progressive / Regressive */}
              <div className="flex flex-col justify-between rounded-2xl border border-amber-500/35 bg-[var(--bg-card)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setRegressive((v) => !v)}
                    className={`min-h-[38px] rounded-xl border px-3 font-mono text-[11px] font-extrabold uppercase whitespace-nowrap ${
                      regressive
                        ? 'border-amber-400 bg-amber-500 text-slate-950'
                        : 'border-amber-500/40 bg-[var(--bg-elevated)] text-amber-400'
                    }`}
                  >
                    TRIP: {regressive ? 'REGRESSIVO' : 'PROGRESSIVO'}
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
                          className="min-h-[38px] w-24 rounded-xl border border-amber-500 bg-[var(--bg-elevated)] px-2 text-center font-mono text-xs font-bold text-[var(--text-primary)] focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setTargetInput(targetKm.toFixed(2));
                            setEditingTarget(true);
                          }}
                          className="min-h-[38px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] px-2.5 font-mono text-[11px] font-bold text-[var(--text-primary)]"
                        >
                          Alvo {targetKm.toFixed(2)} km
                        </button>
                      ))}

                    <button
                      type="button"
                      onClick={() => {
                        tripKmRef.current = 0;
                        setTripKm(0);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-amber-500/35 bg-[var(--bg-elevated)] px-3 text-[11px] font-bold text-amber-400 hover:bg-amber-500/15"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Zerar</span>
                    </button>
                  </div>
                </div>

                {editingTripOdo ? (
                  <div className="my-2.5 space-y-2">
                    <div className="flex items-center gap-2">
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
                        aria-label="Editar Trip"
                        className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-amber-500 bg-[var(--bg-elevated)] px-3 text-center font-mono text-2xl font-black text-amber-400 tabular-nums focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextUnit = odoEditUnit === 'm' ? 'km' : 'm';
                          setOdoEditUnit(nextUnit);
                          setTripOdoInput(
                            nextUnit === 'm'
                              ? String(tripMeters)
                              : displayedTripKm.toFixed(3)
                          );
                        }}
                        className="min-h-[48px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 font-mono text-xs font-extrabold text-amber-400 uppercase"
                      >
                        {odoEditUnit}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingTripOdo(false)}
                        className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)]"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => applyOdometerKeyboardValue('trip', tripOdoInput)}
                        className="min-h-[44px] rounded-xl bg-amber-500 text-xs font-extrabold text-slate-950 uppercase"
                      >
                        Aplicar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTripOdoInput(
                        odoEditUnit === 'm'
                          ? String(tripMeters)
                          : displayedTripKm.toFixed(3)
                      );
                      setEditingTripOdo(true);
                    }}
                    className="group my-2 flex flex-col items-center justify-center rounded-xl py-2 hover:bg-amber-500/[0.06]"
                  >
                    <span className="font-mono text-[clamp(2rem,8.5vw,3.15rem)] leading-none font-black tracking-tight text-amber-400 tabular-nums">
                      {displayedTripKm.toFixed(2).replace('.', ',')}{' '}
                      <span className="text-lg font-bold text-amber-400/80">km</span>
                    </span>
                    <span className="mt-1.5 inline-flex items-center gap-1.5 font-mono text-sm font-bold text-amber-300/80 tabular-nums">
                      <span>{tripMeters.toLocaleString('pt-BR')} m</span>
                      <Pencil className="h-3.5 w-3.5 opacity-60 group-hover:text-amber-400" />
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* 3-Column Speed Row: VEL. ATUAL | VEL. MÉDIA | VEL. MÁXIMA */}
            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
              <div
                className={`min-w-0 rounded-2xl border p-3 text-center transition-colors ${
                  recceZone === 'over'
                    ? 'animate-pulse border-red-500 bg-red-950/75'
                    : recceZone === 'warning'
                      ? 'border-amber-400 bg-amber-500/15'
                      : 'border-[var(--border-color)] bg-[var(--bg-card)]'
                }`}
              >
                <p className="text-[10px] font-bold tracking-wider text-[var(--text-secondary)] uppercase truncate">
                  VEL. ATUAL
                </p>
                <p
                  className={`mt-1 text-[clamp(1.75rem,7.5vw,2.5rem)] leading-none font-black ${
                    recceZone === 'over'
                      ? 'text-red-400'
                      : recceZone === 'warning'
                        ? 'text-amber-400'
                        : 'text-[var(--text-primary)]'
                  }`}
                >
                  {speedKmh}
                </p>
                <p className="mt-1 text-[10px] font-bold text-[var(--text-secondary)]">KM/H</p>
              </div>

              <div className="min-w-0 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 text-center">
                <p className="text-[10px] font-bold tracking-wider text-[var(--text-secondary)] uppercase truncate">
                  VEL. MÉDIA
                </p>
                <p className="mt-1 text-[clamp(1.75rem,7.5vw,2.5rem)] leading-none font-black text-emerald-400">
                  {avgSpeedKmh}
                </p>
                <p className="mt-1 text-[10px] font-bold text-[var(--text-secondary)]">KM/H</p>
              </div>

              <div className="min-w-0 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 text-center flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-bold tracking-wider text-[var(--text-secondary)] uppercase truncate">
                    VEL. MÁXIMA
                  </p>
                  <p className="mt-1 text-[clamp(1.75rem,7.5vw,2.5rem)] leading-none font-black text-amber-400">
                    {maxSpeedKmh}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMaxSpeedKmh(0);
                    avgSpeedSumRef.current = 0;
                    avgSpeedCountRef.current = 0;
                    setAvgSpeedKmh(0);
                  }}
                  className="mt-1 text-[10px] font-bold text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
                >
                  Zerar Máx
                </button>
              </div>
            </div>

            {/* Dedicated LIMITE DE VELOCIDADE Bar */}
            <div
              className={`rounded-2xl border p-3.5 transition-colors ${
                recceZone === 'over'
                  ? 'border-red-500 bg-red-950/75 text-red-100'
                  : recceZone === 'warning'
                    ? 'border-amber-400 bg-amber-500/15'
                    : 'border-[var(--border-color)] bg-[var(--bg-card)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {recceZone === 'over' || recceZone === 'warning' ? (
                    <AlertTriangle
                      className={`h-4 w-4 shrink-0 ${
                        recceZone === 'over' ? 'text-red-300' : 'text-amber-400'
                      }`}
                    />
                  ) : (
                    <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
                  )}
                  <span className="truncate text-xs font-extrabold tracking-wide uppercase">
                    Limite de Velocidade
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {reccePrefs.enabled && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setReccePrefs((p) => ({
                            ...p,
                            speedLimitKmh: Math.max(10, p.speedLimitKmh - 5),
                          }))
                        }
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] font-mono text-sm font-black text-[var(--text-primary)] hover:border-amber-400"
                        aria-label="Diminuir limite em 5 km/h"
                      >
                        -5
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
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
                        className="h-11 w-16 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-center font-mono text-sm font-extrabold text-[var(--text-primary)] tabular-nums focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setReccePrefs((p) => ({
                            ...p,
                            speedLimitKmh: Math.min(200, p.speedLimitKmh + 5),
                          }))
                        }
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] font-mono text-sm font-black text-[var(--text-primary)] hover:border-amber-400"
                        aria-label="Aumentar limite em 5 km/h"
                      >
                        +5
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setReccePrefs((p) => ({ ...p, soundEnabled: !p.soundEnabled }))
                    }
                    title={reccePrefs.soundEnabled ? 'Silenciar alerta sonoro' : 'Ativar alerta sonoro'}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  >
                    {reccePrefs.soundEnabled ? (
                      <Volume2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <VolumeX className="h-4 w-4 text-[var(--text-secondary)]" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setReccePrefs((p) => ({ ...p, enabled: !p.enabled }))
                    }
                    className={`min-h-[44px] rounded-xl px-3.5 text-xs font-extrabold uppercase whitespace-nowrap ${
                      reccePrefs.enabled
                        ? 'bg-emerald-500 text-slate-950'
                        : 'border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {reccePrefs.enabled ? 'Ativo' : 'Off'}
                  </button>
                </div>
              </div>

              {reccePrefs.enabled && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--border-color)]">
                    <div
                      className={`h-full transition-all duration-150 ${
                        recceZone === 'over'
                          ? 'bg-red-500'
                          : recceZone === 'warning'
                            ? 'bg-amber-400'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${speedPctOfLimit}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-xs text-[var(--text-secondary)] tabular-nums">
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
                        className="text-red-400 underline hover:text-red-300"
                      >
                        {recceOverCount}x acima (Pico {reccePeakSpeedKmh}) · limpar
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Discrete Telemetry Footer: ALTITUDE & RUMO (NO GPS accuracy card) */}
            <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-3">
                <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <Mountain className="h-4 w-4 shrink-0 text-sky-400" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">Altitude</span>
                </div>
                <span className="text-xl font-black text-[var(--text-primary)]">
                  {altitudeM !== null ? `${altitudeM} m` : '--'}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-3">
                <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <Compass className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">Rumo (CAP)</span>
                </div>
                <span className="text-xl font-black text-[var(--text-primary)]">
                  {headingDeg !== null
                    ? `${Math.round(headingDeg)}° ${headingToCardinalPtBr(headingDeg)}`
                    : '--'}
                </span>
              </div>
            </div>

            {/* Quick Tools Strip: KML/KMZ + Offline Catalog + Mapa da Prova */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-2 text-xs font-bold text-[var(--text-primary)] hover:border-amber-400/50 whitespace-nowrap"
              >
                <Upload className="h-4 w-4 shrink-0 text-amber-400" />
                <span className="truncate">Importar KML</span>
              </button>

              <button
                type="button"
                onClick={() => setShowOfflineCatalogModal(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-2 text-xs font-bold text-[var(--text-primary)] hover:border-sky-400/50 whitespace-nowrap"
              >
                <Download className="h-4 w-4 shrink-0 text-sky-400" />
                <span className="truncate">Mapa Offline</span>
              </button>

              <button
                type="button"
                disabled={mergedTracks.length === 0}
                onClick={() => setShowRallyOverviewModal(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-2 text-xs font-bold text-[var(--text-primary)] hover:border-emerald-400/50 disabled:opacity-45 whitespace-nowrap"
              >
                <MapIcon className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate">Mapa Prova</span>
              </button>
            </div>
          </div>
        </div>
          {renderBottomNavBar(false)}
        </div>
      )}

      {/* TRAJETO QUICK SHEET (Rota / Especiais / Parar Rota) */}
      {showRouteSheet && !navSpeedFullscreen && (
        <div
          className="fixed inset-0 z-[9990] flex items-end justify-center bg-black/60 backdrop-blur-xs"
          onClick={() => setShowRouteSheet(false)}
        >
          <div
            className="w-full max-w-xl rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] text-[var(--text-primary)] shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
              <div className="flex items-center gap-2">
                <Route className="h-4.5 w-4.5 text-emerald-400" />
                <h3 className="text-base font-extrabold">Trajeto &amp; Navegação</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRouteSheet(false)}
                aria-label="Fechar Trajeto"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {transitDestination && (
              <div className="rounded-2xl border border-sky-400/40 bg-sky-500/10 p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                    Rota ativa
                  </p>
                  <p className="truncate text-sm font-extrabold text-[var(--text-primary)]">
                    {transitDestination.name}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowRouteSheet(false);
                      setActiveTab('map');
                      setNavSpeedFullscreen(true);
                    }}
                    className="min-h-[38px] rounded-xl bg-sky-500 px-3 text-xs font-extrabold uppercase text-slate-950"
                  >
                    3D HUD
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleCancelActiveRoute();
                      setShowRouteSheet(false);
                    }}
                    className="min-h-[38px] rounded-xl border border-red-400/45 bg-red-500/20 px-3 text-xs font-extrabold uppercase text-red-400"
                  >
                    Parar
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setShowRouteSheet(false);
                setActiveTab('map');
                handleToggleFree3d();
              }}
              className={`flex min-h-[46px] w-full items-center justify-between rounded-2xl border px-3.5 text-xs font-extrabold uppercase ${
                isFree3dActive
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-400'
                  : 'border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-primary)]'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Box className="h-4 w-4 text-emerald-400" />
                <span>Navegação Livre 3D</span>
              </span>
              <span>{isFree3dActive ? 'Ativa' : 'Ativar'}</span>
            </button>

            <div className="max-h-[42dvh] overflow-y-auto space-y-2 pr-0.5">
              {mergedTracks.map((tr) => (
                <div
                  key={tr.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2.5"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2.5">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/70"
                      style={{ backgroundColor: stageColorMap.get(tr.id) || '#F97316' }}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-[var(--text-primary)]">{tr.name}</p>
                      <p className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {tr.referenceDistanceKm.toFixed(2).replace('.', ',')} km
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowRouteSheet(false);
                        setActiveTab('map');
                        handleStartGuidanceToStageStart(tr);
                      }}
                      className="min-h-[38px] rounded-xl bg-sky-500 px-2.5 text-[11px] font-extrabold uppercase text-slate-950"
                    >
                      Largada
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRouteSheet(false);
                        setActiveTab('map');
                        handleNavigateSpecialStage(tr);
                      }}
                      className="min-h-[38px] rounded-xl bg-emerald-500 px-2.5 text-[11px] font-extrabold uppercase text-slate-950"
                    >
                      Especial
                    </button>
                  </div>
                </div>
              ))}

              {mergedWaypoints.length > 0 && (
                <div className="pt-2 space-y-2 border-t border-[var(--border-color)]">
                  <p className="px-1 text-[10px] font-extrabold uppercase tracking-wider text-purple-400">
                    Pontos de Apoio ({mergedWaypoints.length})
                  </p>
                  {mergedWaypoints.map((wp) => (
                    <div
                      key={wp.id}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2.5"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2.5">
                        <span className="h-3 w-3 shrink-0 rounded-full border border-white/70 bg-purple-500" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-extrabold text-[var(--text-primary)]">{wp.name}</p>
                          {wp.folderName && (
                            <p className="truncate text-[10px] text-[var(--text-secondary)]">{wp.folderName}</p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowRouteSheet(false);
                          setActiveTab('map');
                          handleNavigateToPinTarget({
                            id: `wp::${wp.id}`,
                            waypointId: wp.id,
                            kind: 'waypoint',
                            title: wp.name,
                            subtitle: wp.folderName || 'Ponto de Apoio',
                            lat: wp.lat,
                            lon: wp.lon,
                            color: '#A855F7',
                          });
                        }}
                        className="min-h-[38px] shrink-0 rounded-xl bg-purple-500 px-3 text-[11px] font-extrabold uppercase text-white"
                      >
                        Ir até
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MAIS SHEET (Importar KML/KMZ, Offline, Mapa Prova, Simulador, Hodômetro) */}
      {showMoreSheet && !navSpeedFullscreen && (
        <div
          className="fixed inset-0 z-[9990] flex items-end justify-center bg-black/60 backdrop-blur-xs"
          onClick={() => setShowMoreSheet(false)}
        >
          <div
            className="w-full max-w-xl rounded-t-3xl border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] text-[var(--text-primary)] shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
              <div className="flex items-center gap-2">
                <Menu className="h-4.5 w-4.5 text-amber-400" />
                <h3 className="text-base font-extrabold">Mais Opções</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreSheet(false)}
                aria-label="Fechar Mais Opções"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowMoreSheet(false);
                  fileInputRef.current?.click();
                }}
                className="flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2 text-xs font-bold text-[var(--text-primary)] hover:border-amber-400/50"
              >
                <Upload className="h-5 w-5 text-amber-400" />
                <span className="text-center leading-tight">Importar KML/KMZ</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreSheet(false);
                  setShowOfflineCatalogModal(true);
                }}
                className="flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2 text-xs font-bold text-[var(--text-primary)] hover:border-sky-400/50"
              >
                <Download className="h-5 w-5 text-sky-400" />
                <span className="text-center leading-tight">Mapas Offline</span>
              </button>

              <button
                type="button"
                disabled={mergedTracks.length === 0}
                onClick={() => {
                  setShowMoreSheet(false);
                  setShowRallyOverviewModal(true);
                }}
                className="flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2 text-xs font-bold text-[var(--text-primary)] hover:border-emerald-400/50 disabled:opacity-45"
              >
                <MapIcon className="h-5 w-5 text-emerald-400" />
                <span className="text-center leading-tight">Mapa da Prova</span>
              </button>
            </div>

            {/* Fonte GPS / Simulador + Hodômetro */}
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                  Fonte de Posição
                </span>
                <div className="inline-flex rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSource('gps');
                      setSimRunning(false);
                    }}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-extrabold uppercase ${
                      source === 'gps' ? 'bg-emerald-500 text-slate-950' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    GPS
                  </button>
                  <button
                    type="button"
                    onClick={() => setSource('simulator')}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-extrabold uppercase ${
                      source === 'simulator' ? 'bg-amber-500 text-slate-950' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Simulador
                  </button>
                </div>
              </div>

              {source === 'gps' && gpsError && (
                <p className="text-[11px] font-semibold text-amber-400">{gpsError}</p>
              )}

              {source === 'simulator' && (
                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSimRunning((v) => !v)}
                    className={`min-h-[38px] shrink-0 rounded-xl px-3 text-xs font-extrabold uppercase ${
                      simRunning
                        ? 'border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'bg-amber-500 text-slate-950'
                    }`}
                  >
                    {simRunning ? 'Pausar Sim' : 'Iniciar Sim'}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={140}
                    step={2}
                    value={simSpeedKmh}
                    onChange={(e) => setSimSpeedKmh(Number(e.target.value))}
                    className="flex-1 accent-amber-500"
                    aria-label="Velocidade do simulador"
                  />
                  <span className="font-mono text-xs font-extrabold text-amber-400 tabular-nums whitespace-nowrap">
                    {simSpeedKmh} km/h
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() =>
                    setIsCounting((prev) => {
                      const next = !prev;
                      if (source === 'simulator') setSimRunning(next);
                      return next;
                    })
                  }
                  className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-extrabold uppercase ${
                    isCounting
                      ? 'border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'border-emerald-400/50 bg-emerald-500/20 text-emerald-400'
                  }`}
                >
                  {isCounting ? (
                    <>
                      <Pause className="h-4 w-4" />
                      <span>Pausar Odôm.</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" />
                      <span>Retomar Odôm.</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleResetAllSurvey();
                    setShowMoreSheet(false);
                    showQuickToast('Hodômetros zerados.');
                  }}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/15 text-xs font-extrabold uppercase text-red-400"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Zerar Tudo</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDITAR PISTA MODAL (Nome e Cor no Mapa) */}
      {editingTrackModal && (
        <div
          className="fixed inset-0 z-[10015] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setEditingTrackModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-[var(--text-primary)] shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-amber-400">
                Editar Especial
              </h3>
              <button
                type="button"
                onClick={() => setEditingTrackModal(null)}
                aria-label="Fechar edição"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="edit-survey-track-name"
                className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Nome da Especial
              </label>
              <input
                id="edit-survey-track-name"
                type="text"
                value={editingTrackModal.name}
                onChange={(e) =>
                  setEditingTrackModal((prev) =>
                    prev ? { ...prev, name: e.target.value } : null
                  )
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-sm font-bold text-[var(--text-primary)] focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Cor no Mapa
              </span>
              <div className="flex flex-wrap gap-2">
                {FOLDER_STAGE_PALETTE.map((hex) => {
                  const selected = editingTrackModal.color.toUpperCase() === hex.toUpperCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        setEditingTrackModal((prev) => (prev ? { ...prev, color: hex } : null))
                      }
                      aria-label={`Selecionar cor ${hex}`}
                      className={`h-9 w-9 rounded-full border-2 transition-transform ${
                        selected ? 'scale-110 border-white ring-2 ring-amber-400' : 'border-white/30'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingTrackModal(null)}
                className="min-h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEditedTrack()}
                className="min-h-[44px] rounded-xl bg-amber-500 text-xs font-extrabold uppercase text-slate-950"
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MAPS.ME-Style Offline Map Downloader Modal */}
      <OfflineMapsCatalogModal
        open={showOfflineCatalogModal}
        onClose={() => setShowOfflineCatalogModal(false)}
        activeFolderKey={activeFolderKey}
        activeFolderName={activeFolderLabel}
        activeTracks={activeFolderTracks}
        activeWaypoints={activeFolderWaypoints}
        onToast={showQuickToast}
        onViewPackOnMap={(pack) => {
          const resolved = resolveOfflinePackBounds(pack, mergedTracks, mergedWaypoints);
          setShowOfflineCatalogModal(false);
          if (!resolved) {
            showQuickToast(`Área geográfica indisponível para "${pack.folderName}".`);
            return;
          }
          setActiveTab('map');
          setNavSpeedFullscreen(false);
          setWazeNavActive(false);
          setDrivingHeadingUp(false);
          setDrivingMapUserPaused(true);
          setShowOfflineCoverageLayer(true);
          setFocusOfflineBounds({
            id: pack.folderKey,
            bounds: resolved,
            nonce: Date.now(),
          });
          showQuickToast(`Área offline no mapa: ${pack.folderName}`);
        }}
      />

      {/* Mapa da Prova Fullscreen Modal */}
      <Suspense fallback={null}>
        <RallyOverviewMapModal
          isOpen={showRallyOverviewModal}
          rallyName={activeFolderLabel}
          tracks={activeFolderTracks.length > 0 ? activeFolderTracks : mergedTracks}
          waypoints={activeFolderWaypoints.length > 0 ? activeFolderWaypoints : mergedWaypoints}
          activeTrackId={loadedTrack?.id}
          currentPos={currentPos}
          onClose={() => setShowRallyOverviewModal(false)}
          onSelectStage={(tr) => {
            setSelectedPoiId(null);
            setSelectedTrackIdOverride(tr.id);
            const idx = mergedTracks.findIndex((item) => item.id === tr.id);
            if (idx >= 0) setSelectedTrackIdx(idx);
            setInspectedStageId(tr.id);
            setActiveTab('map');
            setShowRallyOverviewModal(false);
          }}
          onNavigateToStage={(tr) => {
            setShowRallyOverviewModal(false);
            setActiveTab('map');
            handleNavigateSpecialStage(tr);
          }}
          onNavigateToWaypoint={(wp) => {
            setShowRallyOverviewModal(false);
            setActiveTab('map');
            handleNavigateToPinTarget({
              id: `wp:${wp.id}`,
              waypointId: wp.id,
              kind: 'waypoint',
              title: wp.name,
              subtitle: wp.description,
              lat: wp.lat,
              lon: wp.lon,
              color: '#9333EA',
            });
          }}
        />
      </Suspense>

      {/* Roadbook Trip Quick Edit Modal */}
      {showMapTripEditModal && (
        <div
          className="fixed inset-0 z-[10010] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setShowMapTripEditModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-[var(--text-primary)] shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
              <div>
                <p className="text-xs font-extrabold tracking-wider text-amber-400 uppercase">
                  Ajustar Trip (Roadbook)
                </p>
                <p className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                  Atual: {displayedTripKm.toFixed(2).replace('.', ',')} km ({tripMeters.toLocaleString('pt-BR')} m)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMapTripEditModal(false)}
                aria-label="Fechar ajuste de Trip"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="map-trip-edit-km-input"
                className="block text-[11px] font-bold tracking-wider text-[var(--text-secondary)] uppercase"
              >
                Novo KM do Trip
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-amber-400/50 bg-[var(--bg-elevated)] px-3 py-2">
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
                <span className="font-mono text-sm font-bold text-[var(--text-secondary)] uppercase">km</span>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={handleApplyMapTripKm}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-amber-500 text-sm font-extrabold tracking-wider text-slate-950 uppercase hover:bg-amber-400"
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
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 text-sm font-extrabold tracking-wider text-amber-400 uppercase hover:bg-amber-500/25"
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
