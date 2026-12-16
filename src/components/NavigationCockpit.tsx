import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  Bluetooth,
  Check,
  Clock,
  Compass,
  Crosshair,
  EyeOff,
  Flag,
  LayoutGrid,
  LocateFixed,
  Lock,
  LogOut,
  Moon,
  MoreVertical,
  Navigation,
  Palette,
  Pause,
  Pencil,
  Play,
  Radio,
  RotateCcw,
  Satellite,
  Send,
  Settings,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sun,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  DataloggerSubmission,
  DataloggerTrackPoint,
  ParsedRoadbook,
  RallyEvent,
  RoadbookTulipa,
  SpeedTier,
} from '../types/rally';
import { useAdminLicenseSession } from '../services/deviceLicenseService';
import { useAuthSession } from '../utils/authSubscription';
import { scoreDataloggerAgainstPcs } from '../utils/dataloggerEngine';
import { subscribeExternalGpsFixes, useExternalGpsBle } from '../utils/externalGpsBle';
import {
  GnssHybridProcessor,
  startNativeSppNmeaGps,
  type NativeSppNmeaState,
} from '../utils/gnssHybridEngine';
import { shutterAllGoPro, useGoProFleet } from '../utils/goproBle';
import { extractDesenhoSquare, extractObservationRectangle } from '../utils/imageCrop';
import {
  APP_THEME_OPTIONS,
  calibrationPctFromWValue,
  useNavSettings,
  wValueFromCalibrationPct,
  type HighlightTheme,
} from '../utils/navSettings';
import {
  parseUniversalRaceFile,
} from '../utils/officialExports';
import {
  connectPairingRoom,
  isNativeBluetoothSppAvailable,
  listBondedBluetoothDevices,
  normalizeRoomCode,
  playPairingBell,
  type BondedBluetoothDevice,
  type PairingAlertCue,
  type PairingConnection,
  type PairingPresenceState,
  type PairingTelemetryPayload,
} from '../utils/pairingClient';
import {
  formatTdnDurationLabel,
  getCategorySpeedTierForEvent,
  getTodayLocalStartTimestampMs,
  haversineMeters,
  projectRoadbookForTier,
  roadbookSupportsAbcSpeeds,
} from '../utils/rallyEngine';
import {
  addAuthorizedOrganizerEmail,
  deleteRallyEvent,
  getSavedCompetitorEmail,
  getSelectedEventId,
  hydrateEventsFromIdbAndServer,
  identifyCrewByEmail,
  isAuthorizedOrganizerEmail,
  isTeamConfirmed,
  loadAuthorizedOrganizers,
  loadLocalDataloggers,
  loadLocalEvents,
  markEventCachedOffline,
  normalizeEmail,
  removeAuthorizedOrganizerEmail,
  renameDataloggerCategoryForEvent,
  saveCompetitorEmail,
  setSelectedEventId,
  submitDataloggerToEvent,
  submitTeamSelfRegistration,
  subscribeRallyEventsUpdates,
  syncPendingDataloggers,
  upsertRallyEvent,
} from '../utils/rallyEventsStorage';
import {
  loadRegularityLayoutsStore,
  saveRegularityLayoutsStore,
  subscribeRegularityLayouts,
  type LayoutSlotKey,
  type RegularityLayoutsStore,
} from '../utils/regularityLayout';
import { parseNavigationBuffer } from '../utils/roadbookFormats';
import {
  getLastActiveRoadbook,
  listSavedRoadbooks,
  saveConvertedRoadbook,
  setLastActiveRoadbookId,
} from '../utils/roadbookStorage';
import { listMarkingsForRoadbook, type TulipaMarkup } from '../utils/tulipaMarkings';
import { parseStartTimeClock } from '../utils/velocityEngine';
import { audioAlertService } from '../services/AudioAlertService';
import {
  backgroundGpsService,
  type GpsHealthSnapshot,
} from '../services/BackgroundGpsService';
import {
  permissionManager,
  type AndroidPermissionSnapshot,
} from '../services/PermissionManagerService';
import {
  HighContrastWorkCockpit,
  type WorkCockpitSurfaceTheme,
} from './HighContrastWorkCockpit';
import { OrganizerSurveyMode } from './OrganizerSurveyMode';
import { PermissionFlowModal } from './PermissionFlowModal';
import { PreStartEventView } from './PreStartEventView';
import { RegularityAdminPanel } from './RegularityAdminPanel';
import { RegularityLayoutEditor } from './RegularityLayoutEditor';
import type { RegularityTelemetryLiveState } from './RegularityWidgets';
import { StartTimeCalculatorModal } from './StartTimeCalculatorModal';
import { TulipaMarkupModal } from './TulipaMarkupModal';

const WGS84_A = 6378137.0;
const WGS84_E2 = 0.00669437999014;

type FloatingBarSize = 'compact' | 'medium' | 'large';
type FloatingBarOpacity = 'light' | 'medium' | 'solid';

interface FloatingOdoBarPrefs {
  size: FloatingBarSize;
  opacity: FloatingBarOpacity;
  hidden: boolean;
}

const FLOATING_ODO_BAR_STORAGE_KEY = 'pitstop_floating_odo_bar_v1';

function loadFloatingOdoBarPrefs(): FloatingOdoBarPrefs {
  const defaults: FloatingOdoBarPrefs = { size: 'medium', opacity: 'medium', hidden: false };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(FLOATING_ODO_BAR_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<FloatingOdoBarPrefs>;
    return {
      size:
        parsed.size === 'compact' || parsed.size === 'large' || parsed.size === 'medium'
          ? parsed.size
          : 'medium',
      opacity:
        parsed.opacity === 'light' || parsed.opacity === 'solid' || parsed.opacity === 'medium'
          ? parsed.opacity
          : 'medium',
      hidden: Boolean(parsed.hidden),
    };
  } catch {
    return defaults;
  }
}

/**
 * Geodésia WGS-84 com raios de curvatura locais (M meridional e N primeiro vertical)
 * para cálculo de passo do hodômetro em alta frequência (10 Hz / GPS interno).
 */
export function computeWgs84StepMeters(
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
  const M = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom);
  const N = WGS84_A / denom;
  const dNorth = (lat2Rad - lat1Rad) * M;
  const dEast = toRad(lon2 - lon1) * N * Math.cos(midLat);
  return Math.hypot(dNorth, dEast);
}

/**
 * Formata o delta TNAV com precisão de centésimos de segundo:
 * - Menor que 60s: -0.14s / 0.00s / +1.28s
 * - A partir de 60s: MM:SS.cc (ou HH:MM:SS.cc)
 */
export function formatTnavReadout(deltaSec: number | null): string {
  if (deltaSec === null || !Number.isFinite(deltaSec)) return '--.--s';
  const totalCenti = Math.round(deltaSec * 100);
  const sign = totalCenti > 0 ? '+' : totalCenti < 0 ? '-' : '';
  const absCenti = Math.abs(totalCenti);
  const cc = absCenti % 100;
  const totalSec = Math.floor(absCenti / 100);
  if (totalSec < 60) {
    return `${sign}${totalSec}.${String(cc).padStart(2, '0')}s`;
  }
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  if (hh > 0) {
    return `${sign}${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cc).padStart(2, '0')}`;
  }
  return `${sign}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cc).padStart(2, '0')}`;
}

function computeTnavBarGeometry(deltaSec: number | null): {
  isOnTime: boolean;
  isEarly: boolean;
  isLate: boolean;
  fillPct: number;
  cursorLeftPct: number;
} {
  if (deltaSec === null || !Number.isFinite(deltaSec)) {
    return {
      isOnTime: false,
      isEarly: false,
      isLate: false,
      fillPct: 0,
      cursorLeftPct: 50,
    };
  }
  const isOnTime = Math.abs(deltaSec) <= 0.1;
  const isEarly = deltaSec < -0.1;
  const isLate = deltaSec > 0.1;
  const absSec = Math.abs(deltaSec);
  // Zona Fina (-1.00s..+1.00s) ocupa os 50% centrais (25% para cada lado);
  // Zona Estendida (±1.00s..±15.00s) ocupa os 25% externos de cada lado.
  // Esquerda = Atrasado (+s), Direita = Adiantado (-s).
  const magPct =
    absSec <= 1.0
      ? (absSec / 1.0) * 25
      : 25 + Math.min(1, (absSec - 1.0) / 14.0) * 25;
  const fillPct = isOnTime ? 0 : Math.min(50, magPct);
  const rawLeft = deltaSec > 0 ? 50 - magPct : 50 + magPct;
  const cursorLeftPct = Math.max(1.5, Math.min(98.5, rawLeft));
  return { isOnTime, isEarly, isLate, fillPct, cursorLeftPct };
}

function clockMsToSecondsSinceMidnight(tsMs: number): number {
  const d = new Date(tsMs);
  return (
    d.getHours() * 3600 +
    d.getMinutes() * 60 +
    d.getSeconds() +
    d.getMilliseconds() / 1000
  );
}

function startTimeStrToSecondsSinceMidnight(startTimeStr: string): number {
  const parsed = parseStartTimeClock(startTimeStr);
  if (!parsed) return 8 * 3600;
  return parsed.hh * 3600 + parsed.mm * 60 + parsed.ss;
}

function formatClockHhMmSs(tsMs: number): string {
  const d = new Date(tsMs);
  return [
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join(':');
}

function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--:--';
  const sign = ms < 0 ? '-' : '';
  const totalSec = Math.floor(Math.abs(ms) / 1000);
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  if (hh > 0) {
    return `${sign}${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }
  return `${sign}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function formatElapsedCentisMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--:--.--';
  const totalCenti = Math.round(ms / 10);
  const sign = totalCenti < 0 ? '-' : '';
  const absCenti = Math.abs(totalCenti);
  const cc = absCenti % 100;
  const totalSec = Math.floor(absCenti / 100);
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  if (hh > 0) {
    return `${sign}${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cc).padStart(2, '0')}`;
  }
  return `${sign}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cc).padStart(2, '0')}`;
}

function computePercentile(samples: number[], percentile: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const rank = (percentile / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  const frac = rank - low;
  return sorted[low] + frac * (sorted[high] - sorted[low]);
}

function resolveIdealTimeAtOdometerMs(
  tulipas: RoadbookTulipa[],
  activeIdx: number,
  odometerKm: number
): { idealMs: number | null; targetSpeedKmh: number | null } {
  if (tulipas.length === 0) return { idealMs: null, targetSpeedKmh: null };

  // Localiza trecho correspondente ao odômetro atual
  let segIdx = Math.max(0, Math.min(tulipas.length - 1, activeIdx));
  if (odometerKm < tulipas[0].totalKm) {
    segIdx = 0;
  } else {
    for (let i = 0; i < tulipas.length - 1; i += 1) {
      if (odometerKm >= tulipas[i].totalKm && odometerKm < tulipas[i + 1].totalKm) {
        segIdx = i;
        break;
      }
      if (i === tulipas.length - 2 && odometerKm >= tulipas[i + 1].totalKm) {
        segIdx = i + 1;
      }
    }
  }

  const curr = tulipas[segIdx];
  const next = segIdx + 1 < tulipas.length ? tulipas[segIdx + 1] : null;
  const targetSpeedKmh =
    curr.avgSpeedKmh && curr.avgSpeedKmh > 0
      ? curr.avgSpeedKmh
      : next && next.avgSpeedKmh && next.avgSpeedKmh > 0
        ? next.avgSpeedKmh
        : null;

  if (curr.idealTimeMs === null) {
    return { idealMs: null, targetSpeedKmh };
  }

  // Trecho neutralizado (N) ou deslocamento com tempo fixo (D): interpolação proporcional no bloco
  if ((curr.type === 'N' || (curr.type === 'D' && curr.tdnMs && curr.tdnMs > 0)) && next && next.idealTimeMs !== null) {
    const dk = next.totalKm - curr.totalKm;
    if (dk <= 0.0001) {
      return {
        idealMs: curr.idealTimeMs,
        targetSpeedKmh: curr.type === 'N' ? 0 : targetSpeedKmh,
      };
    }
    const dtMs = next.idealTimeMs - curr.idealTimeMs;
    const ratio = Math.max(0, Math.min(1.5, (odometerKm - curr.totalKm) / dk));
    const impliedSpd =
      dtMs > 0 ? Number(((dk / dtMs) * 3_600_000).toFixed(1)) : targetSpeedKmh;
    return {
      idealMs: Math.max(0, curr.idealTimeMs + ratio * dtMs),
      targetSpeedKmh: curr.type === 'N' ? 0 : impliedSpd,
    };
  }

  // Cálculo direto pela PMM do trecho quando disponível
  if (targetSpeedKmh && targetSpeedKmh > 0) {
    const deltaKm = odometerKm - curr.totalKm;
    const travelMs = (deltaKm / targetSpeedKmh) * 3_600_000;
    return {
      idealMs: Math.max(0, curr.idealTimeMs + travelMs),
      targetSpeedKmh,
    };
  }

  // Interpolação linear entre tulipas se ambas possuem idealTimeMs
  if (next && next.idealTimeMs !== null && next.totalKm > curr.totalKm) {
    const ratio = (odometerKm - curr.totalKm) / (next.totalKm - curr.totalKm);
    return {
      idealMs: Math.max(0, curr.idealTimeMs + ratio * (next.idealTimeMs - curr.idealTimeMs)),
      targetSpeedKmh:
        next.idealTimeMs > curr.idealTimeMs
          ? Number(
              (((next.totalKm - curr.totalKm) / (next.idealTimeMs - curr.idealTimeMs)) * 3_600_000).toFixed(1)
            )
          : null,
    };
  }

  return { idealMs: curr.idealTimeMs, targetSpeedKmh };
}

function getHighlightClasses(theme: HighlightTheme, isActive: boolean, isPassed: boolean): string {
  if (isActive) {
    if (theme === 'blue') {
      return 'border-sky-400 bg-sky-500/16 ring-2 ring-sky-400/60';
    }
    if (theme === 'green') {
      return 'border-emerald-400 bg-emerald-500/16 ring-2 ring-emerald-400/60';
    }
    return 'border-amber-400 bg-amber-400/15 ring-2 ring-amber-400/70';
  }
  if (isPassed) {
    return 'border-[var(--ps-border)] bg-[var(--ps-card-deep)]/55 opacity-55';
  }
  return 'border-[var(--ps-border)] bg-[var(--ps-card)] hover:border-[var(--ps-border-strong)] hover:bg-[var(--ps-card-deep)]';
}

function formatRoadbookKm(km: number): string {
  const rounded = Math.round(km * 1000) / 1000;
  const decimals = Math.round(rounded * 1000) % 10 !== 0 ? 3 : 2;
  return rounded.toFixed(decimals).replace('.', ',');
}

function getSectionTypeLabel(type: RoadbookTulipa['type']): string {
  if (type === 'N') return 'NEUTRO';
  if (type === 'D') return 'DESLOCAMENTO';
  return 'VELOCIDADE';
}

const CroppedTulipaThumb: React.FC<{
  tulipa: RoadbookTulipa;
  mode: 'desenho' | 'obs';
  className?: string;
}> = React.memo(({ tulipa, mode, className = '' }) => {
  const [src, setSrc] = useState<string | undefined>(
    mode === 'desenho' ? tulipa.imageDataUrl : tulipa.notesImageDataUrl
  );

  useEffect(() => {
    let active = true;
    if (mode === 'desenho') {
      const raw = tulipa.imageDataUrl;
      if (!raw) {
        setSrc(undefined);
        return;
      }
      if (tulipa.imageIsComposite) {
        extractDesenhoSquare(raw).then((out) => {
          if (active) setSrc(out);
        });
      } else {
        setSrc(raw);
      }
    } else {
      const rawObs =
        tulipa.notesImageDataUrl || (tulipa.imageIsComposite ? tulipa.imageDataUrl : undefined);
      if (!rawObs) {
        setSrc(undefined);
        return;
      }
      extractObservationRectangle(rawObs).then((out) => {
        if (active) setSrc(out);
      });
    }
    return () => {
      active = false;
    };
  }, [tulipa.imageDataUrl, tulipa.notesImageDataUrl, tulipa.imageIsComposite, mode]);

  if (!src) return null;
  return (
    <img
      src={src}
      alt={mode === 'desenho' ? `Desenho tulipa ${tulipa.tulipa}` : `Obs tulipa ${tulipa.tulipa}`}
      className={`[filter:var(--ps-drawing-filter)] ${className}`}
      loading="lazy"
    />
  );
});

const QUICK_PRESET_IDS = [
  'kraken_default',
  'gufo_side_by_side',
  'pitstop_pilot_giant',
  'gufo_giant_roadbook',
  'pitstop_nav_day',
  'pitstop_enduro_utv',
] as const;

const PresetSchematicIcon: React.FC<{ presetId: string }> = ({ presetId }) => {
  if (presetId === 'gufo_side_by_side') {
    return (
      <svg viewBox="0 0 38 26" className="h-6 w-9 shrink-0 rounded border border-white/15 bg-zinc-950 p-0.5">
        <rect x="2" y="2" width="14" height="5" rx="1" fill="#64748B" />
        <rect x="2" y="8.5" width="14" height="5" rx="1" fill="#10B981" />
        <rect x="2" y="15" width="14" height="4" rx="1" fill="#475569" />
        <rect x="2" y="20.5" width="14" height="3.5" rx="1" fill="#475569" />
        <rect x="18" y="2" width="18" height="22" rx="1.5" fill="#FBBF24" fillOpacity="0.28" stroke="#FBBF24" strokeWidth="1" />
        <line x1="20.5" y1="6.5" x2="33.5" y2="6.5" stroke="#FDE68A" strokeWidth="1.2" />
        <line x1="20.5" y1="11.5" x2="33.5" y2="11.5" stroke="#FDE68A" strokeWidth="1.2" />
        <line x1="20.5" y1="16.5" x2="31" y2="16.5" stroke="#FDE68A" strokeWidth="1.2" />
      </svg>
    );
  }
  if (presetId === 'pitstop_pilot_giant') {
    return (
      <svg viewBox="0 0 38 26" className="h-6 w-9 shrink-0 rounded border border-white/15 bg-zinc-950 p-0.5">
        <rect x="2" y="2" width="16" height="10" rx="1.2" fill="#94A3B8" />
        <rect x="20" y="2" width="16" height="10" rx="1.2" fill="#10B981" />
        <rect x="2" y="14" width="16" height="10" rx="1.2" fill="#FBBF24" />
        <rect x="20" y="14" width="16" height="10" rx="1.2" fill="#38BDF8" />
      </svg>
    );
  }
  if (presetId === 'gufo_giant_roadbook') {
    return (
      <svg viewBox="0 0 38 26" className="h-6 w-9 shrink-0 rounded border border-white/15 bg-zinc-950 p-0.5">
        <rect x="2" y="2" width="16" height="4.5" rx="1" fill="#64748B" />
        <rect x="20" y="2" width="16" height="4.5" rx="1" fill="#10B981" />
        <rect x="2" y="8" width="34" height="16" rx="1.5" fill="#FBBF24" fillOpacity="0.28" stroke="#FBBF24" strokeWidth="1" />
        <line x1="5" y1="12" x2="33" y2="12" stroke="#FDE68A" strokeWidth="1.3" />
        <line x1="5" y1="16" x2="33" y2="16" stroke="#FDE68A" strokeWidth="1.3" />
        <line x1="5" y1="20" x2="27" y2="20" stroke="#FDE68A" strokeWidth="1.3" />
      </svg>
    );
  }
  if (presetId === 'pitstop_nav_day') {
    return (
      <svg viewBox="0 0 38 26" className="h-6 w-9 shrink-0 rounded border border-slate-400 bg-white p-0.5">
        <rect x="2" y="2" width="16" height="5" rx="1" fill="#0F172A" />
        <rect x="20" y="2" width="16" height="5" rx="1" fill="#16A34A" />
        <rect x="2" y="8.5" width="34" height="15.5" rx="1.2" fill="#E2E8F0" stroke="#0F172A" strokeWidth="1" />
        <line x1="5" y1="13" x2="33" y2="13" stroke="#0F172A" strokeWidth="1.3" />
        <line x1="5" y1="18" x2="29" y2="18" stroke="#0F172A" strokeWidth="1.3" />
      </svg>
    );
  }
  if (presetId === 'pitstop_enduro_utv') {
    return (
      <svg viewBox="0 0 38 26" className="h-6 w-9 shrink-0 rounded border border-white/15 bg-zinc-950 p-0.5">
        <rect x="2" y="2" width="16" height="4.5" rx="1" fill="#64748B" />
        <rect x="20" y="2" width="16" height="4.5" rx="1" fill="#10B981" />
        <rect x="2" y="8" width="34" height="10.5" rx="1.2" fill="#FBBF24" fillOpacity="0.24" stroke="#FBBF24" strokeWidth="1" />
        <rect x="2" y="20" width="10" height="4" rx="1" fill="#E10600" />
        <rect x="14" y="20" width="10" height="4" rx="1" fill="#FBBF24" />
        <rect x="26" y="20" width="10" height="4" rx="1" fill="#E10600" />
      </svg>
    );
  }
  // Padrão: Livro Abaixo
  return (
    <svg viewBox="0 0 38 26" className="h-6 w-9 shrink-0 rounded border border-white/15 bg-zinc-950 p-0.5">
      <rect x="2" y="2" width="16" height="4.5" rx="1" fill="#64748B" />
      <rect x="20" y="2" width="16" height="4.5" rx="1" fill="#10B981" />
      <rect x="2" y="7.5" width="10" height="3.2" rx="0.8" fill="#475569" />
      <rect x="14" y="7.5" width="10" height="3.2" rx="0.8" fill="#475569" />
      <rect x="26" y="7.5" width="10" height="3.2" rx="0.8" fill="#475569" />
      <rect x="2" y="12" width="34" height="12" rx="1.2" fill="#FBBF24" fillOpacity="0.28" stroke="#FBBF24" strokeWidth="1" />
      <line x1="5" y1="16" x2="33" y2="16" stroke="#FDE68A" strokeWidth="1.2" />
      <line x1="5" y1="20" x2="28" y2="20" stroke="#FDE68A" strokeWidth="1.2" />
    </svg>
  );
};

interface NavigationCockpitProps {
  onOpenRoadbookSettings?: () => void;
  onFullscreenChange?: (isFullscreen: boolean) => void;
  requestedView?: { view: 'pre_start' | 'regularity_admin' | 'organizer_survey'; nonce: number } | null;
  onScreenModeChange?: (mode: 'pre_start' | 'cockpit' | 'organizer_survey' | 'regularity_admin') => void;
  onOpenSettingsMenu?: (menu: 'theme' | 'alerts' | 'calibration' | 'clock' | 'pilot' | 'system') => void;
}

export const NavigationCockpit: React.FC<NavigationCockpitProps> = ({
  onOpenRoadbookSettings,
  onFullscreenChange,
  requestedView,
  onScreenModeChange,
  onOpenSettingsMenu,
}) => {
  const [settings, updateSettings] = useNavSettings();
  const authSession = useAuthSession();
  const adminSession = useAdminLicenseSession();
  const extGps = useExternalGpsBle();
  const goproFleet = useGoProFleet();

  // Fluxo Kraken Rally: Pré-Largada | Cockpit Editável | Organizador | Painel Super Admin
  const [screenMode, setScreenMode] = useState<
    'pre_start' | 'cockpit' | 'organizer_survey' | 'regularity_admin'
  >('pre_start');
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const [isLandscape, setIsLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  );
  const [orientationOverride, setOrientationOverride] = useState<'auto' | 'portrait' | 'landscape'>(
    'auto'
  );
  const effectiveIsLandscape =
    orientationOverride === 'auto' ? isLandscape : orientationOverride === 'landscape';
  const [batteryPct, setBatteryPct] = useState<number | null>(null);

  // Eventos, Duplas vinculadas por E-mail, Organizadores Autorizados e Datalogger
  const [events, setEvents] = useState<RallyEvent[]>(() => loadLocalEvents());
  const [dataloggers, setDataloggers] = useState<DataloggerSubmission[]>(() =>
    loadLocalDataloggers()
  );
  const [organizers, setOrganizers] = useState<string[]>(() => loadAuthorizedOrganizers());
  const [selectedEventId, setSelectedEventIdState] = useState<string>(() => {
    const saved = getSelectedEventId();
    const list = loadLocalEvents();
    return list.some((e) => e.id === saved) ? saved : list[0]?.id || '';
  });
  const [competitorEmail, setCompetitorEmail] = useState<string>(
    () => getSavedCompetitorEmail() || authSession.user?.email || ''
  );
  const [isOfficialRaceRun, setIsOfficialRaceRun] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [submittingDatalogger, setSubmittingDatalogger] = useState(false);

  // Garmin GLO 2 / GPS NMEA Bluetooth Clássico SPP (Android)
  const [sppNmeaState, setSppNmeaState] = useState<NativeSppNmeaState | null>(null);
  const [sppBondedDevices, setSppBondedDevices] = useState<BondedBluetoothDevice[]>([]);
  const [showSppPicker, setShowSppPicker] = useState(false);
  const [sppPickerError, setSppPickerError] = useState<string | null>(null);
  const sppSessionRef = useRef<{ disconnect: () => Promise<void> } | null>(null);

  // Roadbooks & active state
  const [roadbooks, setRoadbooks] = useState<ParsedRoadbook[]>([]);
  const [activeRoadbook, setActiveRoadbook] = useState<ParsedRoadbook | null>(null);
  const [loadingRoadbook, setLoadingRoadbook] = useState(true);
  const [activeIdx, setActiveIdx] = useState(0);

  // Drive source & race execution
  const [driveMode, setDriveMode] = useState<'gps' | 'simulator'>('gps');
  const [isRunning, setIsRunning] = useState(false);
  const [simSpeedKmh, setSimSpeedKmh] = useState(45);
  const [speedKmh, setSpeedKmh] = useState(0);
  const [odometerKm, setOdometerKm] = useState(0);
  const [partialKm, setPartialKm] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const [gpsSourceLabel, setGpsSourceLabel] = useState<string>('GPS Interno');
  const [gnssHzMode, setGnssHzMode] = useState<'internal_1hz' | 'external_10hz'>('internal_1hz');
  const [gnssSignalLost, setGnssSignalLost] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsSyncFeedback, setGpsSyncFeedback] = useState<string | null>(null);
  const [manualKmInput, setManualKmInput] = useState('');
  const [measuredKmInput, setMeasuredKmInput] = useState('');
  const [manualWInput, setManualWInput] = useState('');
  const [odoAdjustError, setOdoAdjustError] = useState<string | null>(null);
  const [showOdoAdjustModal, setShowOdoAdjustModal] = useState(false);
  const [floatingBarPrefs, setFloatingBarPrefs] = useState<FloatingOdoBarPrefs>(() =>
    loadFloatingOdoBarPrefs()
  );
  const [showFloatingBarMenu, setShowFloatingBarMenu] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [cockpitViewStyle, setCockpitViewStyle] = useState<'work_high_contrast' | 'custom_layout'>(
    'work_high_contrast'
  );
  const [workTheme, setWorkTheme] = useState<WorkCockpitSurfaceTheme>('black');
  const [rhythmicBeepsEnabled, setRhythmicBeepsEnabled] = useState(true);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [permissionSnapshot, setPermissionSnapshot] = useState<AndroidPermissionSnapshot | null>(
    null
  );
  const [gpsHealth, setGpsHealth] = useState<GpsHealthSnapshot>({
    state: 'waiting',
    lastValidFixMs: null,
    secondsSinceLastValidFix: null,
    accuracyM: null,
    foregroundServiceActive: false,
  });

  // Markings & Modals
  const [markingsMap, setMarkingsMap] = useState<Map<number, TulipaMarkup>>(new Map());
  const [markupTargetTulipa, setMarkupTargetTulipa] = useState<RoadbookTulipa | null>(null);
  const [showStartTimeModal, setShowStartTimeModal] = useState(false);
  const [showPlanilhasModal, setShowPlanilhasModal] = useState(false);
  const [showMenuDrawer, setShowMenuDrawer] = useState(false);
  const [showThemePickerModal, setShowThemePickerModal] = useState(false);
  const [importingNbp, setImportingNbp] = useState(false);
  const [nbpImportError, setNbpImportError] = useState<string | null>(null);
  const [nbpImportSuccess, setNbpImportSuccess] = useState<string | null>(null);
  const [repositionIdx, setRepositionIdx] = useState<number | null>(null);
  const [longPressProgress, setLongPressProgress] = useState<{
    idx: number;
    stage: 'reposition_arming' | 'reposition_ready' | 'marking';
    pct: number;
  } | null>(null);
  const [odoHoldPct, setOdoHoldPct] = useState<number | null>(null);
  const [barHoldPct, setBarHoldPct] = useState<number | null>(null);

  // Pairing, Layout Profile & Pilot Role preview
  const [cockpitRoleView, setCockpitRoleView] = useState<'navigator' | 'pilot'>(
    settings.pairing.role === 'pilot' ? 'pilot' : 'navigator'
  );
  const [layoutsStore, setLayoutsStore] = useState<RegularityLayoutsStore>(() =>
    loadRegularityLayoutsStore()
  );
  useEffect(() => {
    return subscribeRegularityLayouts(setLayoutsStore);
  }, []);
  const activeLayoutProfile =
    layoutsStore.profiles.find((p) => p.id === layoutsStore.activeProfileId) ||
    layoutsStore.profiles[0];
  const [pairingPresence, setPairingPresence] = useState<PairingPresenceState>({
    status: 'disconnected',
    navigators: 0,
    pilots: 0,
    transport: 'none',
  });
  const [remotePilotTelemetry, setRemotePilotTelemetry] =
    useState<PairingTelemetryPayload | null>(null);

  // Refs críticas de precisão Float64 + Motor Híbrido GNSS + Trilha Datalogger
  const gnssProcessorRef = useRef<GnssHybridProcessor>(
    new GnssHybridProcessor(settings.calibrationPct)
  );
  const dataloggerTrailRef = useRef<DataloggerTrackPoint[]>([]);
  const odometerMetersRef = useRef<number>(0);
  const partialZeroMetersRef = useRef<number>(0);
  const lastGpsPosRef = useRef<{ lat: number; lon: number; ts: number } | null>(null);
  const gpsClockDiffSamplesRef = useRef<number[]>([]);
  const lastTelemetrySendMsRef = useRef<number>(0);
  const pairingConnRef = useRef<PairingConnection | null>(null);
  const alertCueSeqRef = useRef<number>(0);
  const pendingAlertCueRef = useRef<PairingAlertCue | undefined>(undefined);
  const spokenThresholdsRef = useRef<Set<string>>(new Set());
  const spokenObsRef = useRef<Set<number>>(new Set());
  const lastStartCountdownSecRef = useRef<number | null>(null);
  const prevElapsedMsRef = useRef<number | null>(null);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const longPressRafRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{
    idx: number;
    startMs: number;
    startX: number;
    startY: number;
    tulipa: RoadbookTulipa;
    vibratedLevel1: boolean;
  } | null>(null);
  const tripleTapRef = useRef<{
    idx: number;
    count: number;
    lastTapMs: number;
    startX: number;
    startY: number;
  } | null>(null);
  const odoLongPressRafRef = useRef<number | null>(null);
  const odoLongPressOriginRef = useRef<{
    startMs: number;
    startX: number;
    startY: number;
  } | null>(null);
  const odoLongPressTriggeredRef = useRef<boolean>(false);
  const barLongPressRafRef = useRef<number | null>(null);
  const barLongPressOriginRef = useRef<{
    startMs: number;
    startX: number;
    startY: number;
  } | null>(null);
  const barLongPressTriggeredRef = useRef<boolean>(false);
  const simStartClockSecRef = useRef<number | null>(null);
  const simPausedElapsedMsRef = useRef<number | null>(null);

  const effectiveIsRunning = driveMode === 'gps' || isRunning;
  const isRunningRef = useRef(effectiveIsRunning);
  isRunningRef.current = effectiveIsRunning;
  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;
  const calFactorRef = useRef(settings.calibrationPct / 100);
  calFactorRef.current = settings.calibrationPct / 100;
  const simSpeedRef = useRef(simSpeedKmh);
  simSpeedRef.current = simSpeedKmh;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const roadbookRef = useRef(activeRoadbook);
  roadbookRef.current = activeRoadbook;
  const voiceMutedRef = useRef(voiceMuted);
  voiceMutedRef.current = voiceMuted;
  const screenModeRef = useRef(screenMode);
  screenModeRef.current = screenMode;
  const latestDeltaSecRef = useRef<number | null>(null);
  const officialFinishTriggeredRef = useRef(false);

  const tulipas = activeRoadbook?.tulipas ?? [];
  const roadbookKey =
    activeRoadbook?.id || activeRoadbook?.fileName || activeRoadbook?.eventName || 'default';

  useEffect(() => {
    officialFinishTriggeredRef.current = false;
  }, [roadbookKey, selectedEventId]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || events[0],
    [events, selectedEventId]
  );

  const identifiedCrew = useMemo(
    () => identifyCrewByEmail(events, competitorEmail, selectedEvent?.id),
    [events, competitorEmail, selectedEvent?.id]
  );

  const resolvedSpeedTier = useMemo<SpeedTier>(
    () => getCategorySpeedTierForEvent(selectedEvent, identifiedCrew?.team.category),
    [selectedEvent, identifiedCrew?.team.category]
  );
  const resolvedSpeedTierRef = useRef<SpeedTier>(resolvedSpeedTier);
  resolvedSpeedTierRef.current = resolvedSpeedTier;

  useEffect(() => {
    setActiveRoadbook((prev) => {
      if (!prev || !roadbookSupportsAbcSpeeds(prev)) return prev;
      return projectRoadbookForTier(prev, resolvedSpeedTier);
    });
  }, [resolvedSpeedTier]);

  const isSuperAdmin = Boolean(adminSession);
  const isAuthorizedCreator = useMemo(
    () => isAuthorizedOrganizerEmail(competitorEmail, organizers),
    [competitorEmail, organizers]
  );
  const canAuditSelectedEvent = useMemo(() => {
    if (isSuperAdmin) return true;
    if (!isAuthorizedCreator) return false;
    const normEmail = normalizeEmail(competitorEmail);
    return (
      normEmail !== '' &&
      normalizeEmail(selectedEvent?.createdByEmail || '') === normEmail
    );
  }, [competitorEmail, isAuthorizedCreator, isSuperAdmin, selectedEvent?.createdByEmail]);

  // Sincroniza fator de aferição no motor GNSS
  useEffect(() => {
    gnssProcessorRef.current.setCalibrationPct(settings.calibrationPct);
  }, [settings.calibrationPct]);

  // Detecta orientação Vertical vs Horizontal
  useEffect(() => {
    const updateOrientation = () => {
      setIsLandscape(window.innerWidth > window.innerHeight);
    };
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  // Monitor de bateria
  useEffect(() => {
    const nav = navigator as unknown as {
      getBattery?: () => Promise<{ level: number; addEventListener?: (t: string, cb: () => void) => void }>;
    };
    if (!nav.getBattery) return;
    let active = true;
    nav.getBattery().then((bat) => {
      if (!active) return;
      setBatteryPct(Math.round(bat.level * 100));
      bat.addEventListener?.('levelchange', () => {
        if (active) setBatteryPct(Math.round(bat.level * 100));
      });
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Hidrata eventos, organizadores e dataloggers (IndexedDB + Servidor)
  useEffect(() => {
    let active = true;
    hydrateEventsFromIdbAndServer().then(({ events: evts, dataloggers: dls, organizers: orgs }) => {
      if (!active) return;
      setEvents(evts);
      setDataloggers(dls);
      setOrganizers(orgs);
    });
    const unsub = subscribeRallyEventsUpdates(() => {
      setEvents(loadLocalEvents());
      setDataloggers(loadLocalDataloggers());
      setOrganizers(loadAuthorizedOrganizers());
      setCompetitorEmail(getSavedCompetitorEmail() || authSession.user?.email || '');
    });
    return () => {
      active = false;
      unsub();
    };
  }, [authSession.user?.email]);

  useEffect(() => {
    onFullscreenChange?.(screenMode === 'cockpit');
    onScreenModeChange?.(screenMode);
  }, [screenMode, onFullscreenChange, onScreenModeChange]);

  useEffect(() => {
    return () => {
      onFullscreenChange?.(false);
    };
  }, [onFullscreenChange]);

  useEffect(() => {
    if (!requestedView) return;
    setIsEditingLayout(false);
    setShowMenuDrawer(false);
    if (requestedView.view === 'regularity_admin') {
      if (isSuperAdmin || isAuthorizedCreator) {
        setScreenMode('regularity_admin');
      } else {
        setScreenMode('pre_start');
      }
      return;
    }
    if (requestedView.view === 'organizer_survey') {
      setScreenMode('organizer_survey');
      return;
    }
    setScreenMode('pre_start');
  }, [requestedView, isSuperAdmin, isAuthorizedCreator]);

  // Auto-configura Horário de Largada + Pareamento por Dupla quando identificado por E-mail
  useEffect(() => {
    if (!identifiedCrew) return;
    const targetRoom = normalizeRoomCode(identifiedCrew.team.teamId);
    const targetRole = identifiedCrew.role;
    const targetStart = identifiedCrew.team.startTime;

    if (
      settings.startTimeStr !== targetStart ||
      settings.pairing.roomCode !== targetRoom ||
      settings.pairing.role !== targetRole ||
      !settings.pairing.enabled
    ) {
      updateSettings({
        startTimeStr: targetStart,
        pairing: {
          ...settings.pairing,
          enabled: true,
          roomCode: targetRoom,
          role: targetRole,
        },
      });
    }
    setCockpitRoleView(targetRole);
  }, [
    identifiedCrew,
    settings.startTimeStr,
    settings.pairing,
    updateSettings,
  ]);

  // Sincroniza visual de papel se settings.pairing.role mudar
  useEffect(() => {
    setCockpitRoleView(settings.pairing.role === 'pilot' ? 'pilot' : 'navigator');
  }, [settings.pairing.role]);

  // Carrega marcações de roubo/áudio para a planilha ativa
  useEffect(() => {
    let mounted = true;
    listMarkingsForRoadbook(roadbookKey).then((map) => {
      if (mounted) setMarkingsMap(map);
    });
    return () => {
      mounted = false;
    };
  }, [roadbookKey]);

  // Ativa uma planilha inicializando hodômetro na referência inicial
  const activateRoadbook = useCallback((rb: ParsedRoadbook | null) => {
    const projected = rb ? projectRoadbookForTier(rb, resolvedSpeedTierRef.current) : null;
    setActiveRoadbook(projected);
    setActiveIdx(0);
    const startKm = projected?.tulipas?.[0]?.totalKm ?? 0;
    odometerMetersRef.current = startKm * 1000;
    partialZeroMetersRef.current = startKm * 1000;
    lastGpsPosRef.current = null;
    spokenThresholdsRef.current.clear();
    spokenObsRef.current.clear();
    lastStartCountdownSecRef.current = null;
    prevElapsedMsRef.current = null;
    setOdometerKm(startKm);
    setPartialKm(0);
    if (projected?.id) {
      setLastActiveRoadbookId(projected.id);
    }
  }, []);

  // Carrega planilhas salvas e ouve troca feita na aba Configurações
  useEffect(() => {
    let mounted = true;
    const loadAll = async () => {
      try {
        const [lastRb, all] = await Promise.all([
          getLastActiveRoadbook(),
          listSavedRoadbooks(),
        ]);
        if (!mounted) return;
        setRoadbooks(all);
        activateRoadbook(lastRb ?? all[0] ?? null);
      } finally {
        if (mounted) setLoadingRoadbook(false);
      }
    };
    void loadAll();

    const onActivated = async (e: Event) => {
      const targetId = (e as CustomEvent<string | null>).detail;
      const all = await listSavedRoadbooks();
      if (!mounted) return;
      setRoadbooks(all);
      const found =
        (targetId ? all.find((r) => r.id === targetId) : null) ??
        (await getLastActiveRoadbook()) ??
        all[0] ??
        null;
      activateRoadbook(found);
    };

    window.addEventListener('pitstop:roadbook-activated', onActivated);
    return () => {
      mounted = false;
      window.removeEventListener('pitstop:roadbook-activated', onActivated);
    };
  }, [activateRoadbook]);

  // Sincronização de pares (Navegador <-> Droid Piloto)
  useEffect(() => {
    if (!settings.pairing.enabled) {
      pairingConnRef.current?.close();
      pairingConnRef.current = null;
      setPairingPresence({
        status: 'disconnected',
        navigators: 0,
        pilots: 0,
        transport: 'none',
      });
      return;
    }

    const conn = connectPairingRoom({
      roomCode: settings.pairing.roomCode,
      roomPin: settings.pairing.roomPin,
      role: settings.pairing.role,
      transportMode: settings.pairing.transportMode,
      bluetoothDevices: settings.pairing.bluetoothDevices,
      onPresence: (st) => setPairingPresence(st),
      onTelemetry: (payload) => {
        setRemotePilotTelemetry(payload);
        if (payload.alertCue && payload.alertCue.seq > alertCueSeqRef.current) {
          alertCueSeqRef.current = payload.alertCue.seq;
          playPairingBell();
        }
      },
    });
    pairingConnRef.current = conn;
    return () => {
      conn.close();
      pairingConnRef.current = null;
    };
  }, [
    settings.pairing.enabled,
    settings.pairing.role,
    settings.pairing.roomCode,
    settings.pairing.roomPin,
    settings.pairing.transportMode,
    settings.pairing.bluetoothDevices,
  ]);

  // Controles exatos do hodômetro sincronizados com odometerMetersRef + GnssHybridProcessor
  const syncToTulipa = useCallback(
    (idx: number) => {
      const list = roadbookRef.current?.tulipas ?? [];
      if (idx < 0 || idx >= list.length) return;
      const target = list[idx];
      const meters = target.totalKm * 1000;
      odometerMetersRef.current = meters;
      partialZeroMetersRef.current = meters;
      gnssProcessorRef.current.setOdometerKm(target.totalKm);
      gnssProcessorRef.current.resetPartial();
      lastGpsPosRef.current = null;
      spokenThresholdsRef.current.clear();
      spokenObsRef.current.clear();
      setOdometerKm(target.totalKm);
      setPartialKm(0);
      setActiveIdx(idx);

      alertCueSeqRef.current += 1;
      pendingAlertCueRef.current = { kind: 'sync', seq: alertCueSeqRef.current };
    },
    []
  );

  const resetOdometer = useCallback(() => {
    odometerMetersRef.current = 0;
    partialZeroMetersRef.current = 0;
    gnssProcessorRef.current.resetAll(0);
    lastGpsPosRef.current = null;
    simStartClockSecRef.current = null;
    simPausedElapsedMsRef.current = null;
    spokenThresholdsRef.current.clear();
    spokenObsRef.current.clear();
    lastStartCountdownSecRef.current = null;
    prevElapsedMsRef.current = null;
    officialFinishTriggeredRef.current = false;
    setOdometerKm(0);
    setPartialKm(0);

    alertCueSeqRef.current += 1;
    pendingAlertCueRef.current = { kind: 'reset', seq: alertCueSeqRef.current };
  }, []);

  const resetPartialOdometer = useCallback(() => {
    partialZeroMetersRef.current = odometerMetersRef.current;
    gnssProcessorRef.current.resetPartial();
    setPartialKm(0);
  }, []);

  const adjustOdometerMeters = useCallback(
    (deltaMeters: number) => {
      const nextMeters = Math.max(0, odometerMetersRef.current + deltaMeters);
      odometerMetersRef.current = nextMeters;
      gnssProcessorRef.current.adjustOdometerMeters(deltaMeters);
      const nextKm = nextMeters / 1000;
      setOdometerKm(nextKm);
      setPartialKm(Math.max(0, (nextMeters - partialZeroMetersRef.current) / 1000));
    },
    []
  );

  const updateFloatingBarPrefs = useCallback(
    (patch: Partial<FloatingOdoBarPrefs> | ((prev: FloatingOdoBarPrefs) => FloatingOdoBarPrefs)) => {
      setFloatingBarPrefs((prev) => {
        const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
        try {
          window.localStorage.setItem(FLOATING_ODO_BAR_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    []
  );

  const openOdoAdjustModal = useCallback(() => {
    const currentKm = odometerMetersRef.current / 1000;
    const currentW = wValueFromCalibrationPct(
      settingsRef.current.calibrationPct,
      settingsRef.current.wBaseValue
    );
    const list = roadbookRef.current?.tulipas ?? [];
    const activeRow = list[activeIdxRef.current];
    const nearbyAfer =
      list.find(
        (t) =>
          t.isCalibrationMark &&
          Math.abs((t.displayKm ?? t.totalKm) - currentKm) <= 0.35
      ) || (activeRow?.isCalibrationMark ? activeRow : null);
    const suggestedOfficialKm = nearbyAfer
      ? nearbyAfer.displayKm ?? nearbyAfer.totalKm
      : currentKm;

    setManualKmInput(suggestedOfficialKm.toFixed(3).replace('.', ','));
    setMeasuredKmInput(currentKm.toFixed(3).replace('.', ','));
    setManualWInput(String(currentW));
    setOdoAdjustError(null);
    setShowOdoAdjustModal(true);
  }, []);

  const applyManualKm = useCallback((calibrateW: boolean) => {
    const officialKm = parseFloat(manualKmInput.replace(',', '.'));
    if (!Number.isFinite(officialKm) || officialKm < 0) {
      setOdoAdjustError('Informe a distância oficial da planilha (ex.: 1,193).');
      return;
    }

    if (calibrateW) {
      if (officialKm <= 0) {
        setOdoAdjustError('Para aferir o odômetro, informe a distância oficial maior que 0.');
        return;
      }
      const parsedMeasured = parseFloat(measuredKmInput.replace(',', '.'));
      const measuredKm =
        Number.isFinite(parsedMeasured) && parsedMeasured > 0
          ? parsedMeasured
          : odometerMetersRef.current / 1000;
      if (measuredKm <= 0.02) {
        setOdoAdjustError('A distância medida deve ser maior que 0,020 km para aferir.');
        return;
      }
      const ratio = officialKm / measuredKm;
      const newCalPct = Number(
        Math.min(150, Math.max(50, settingsRef.current.calibrationPct * ratio)).toFixed(2)
      );
      updateSettings({ calibrationPct: newCalPct });
      gnssProcessorRef.current.setCalibrationPct(newCalPct);
    }

    odometerMetersRef.current = officialKm * 1000;
    gnssProcessorRef.current.setOdometerKm(officialKm);
    if (partialZeroMetersRef.current > odometerMetersRef.current) {
      partialZeroMetersRef.current = odometerMetersRef.current;
    }
    lastGpsPosRef.current = null;
    setOdometerKm(officialKm);
    setPartialKm(Math.max(0, (odometerMetersRef.current - partialZeroMetersRef.current) / 1000));
    setShowOdoAdjustModal(false);
    setOdoAdjustError(null);
  }, [manualKmInput, measuredKmInput, updateSettings]);

  const applyManualW = useCallback(() => {
    const parsedW = parseFloat(manualWInput.replace(',', '.'));
    if (!Number.isFinite(parsedW) || parsedW <= 0) {
      setOdoAdjustError('Informe um valor W válido (ex.: 4000).');
      return;
    }
    const newPct = calibrationPctFromWValue(parsedW, settingsRef.current.wBaseValue);
    updateSettings({ calibrationPct: newPct });
    setShowOdoAdjustModal(false);
    setOdoAdjustError(null);
  }, [manualWInput, updateSettings]);

  // Avanço automático de tulipa e alertas de distância/voz
  const evaluateTulipaProgress = useCallback(
    (newOdoKm: number, currentSpeedKmh: number) => {
      const list = roadbookRef.current?.tulipas ?? [];
      if (list.length === 0) return;
      const advKm = settingsRef.current.transitionAdvanceM / 1000;
      let idx = activeIdxRef.current;

      let enteredSpecialMsg: string | null = null;
      let enteredSpeedMsg: string | null = null;
      let shouldResetPartial = false;

      while (idx + 1 < list.length && newOdoKm >= list[idx + 1].totalKm - advKm) {
        idx += 1;
        const entered = list[idx];
        const exited = list[idx - 1];
        const dropsDisplayKm =
          entered?.displayKm !== undefined &&
          exited?.displayKm !== undefined &&
          entered.displayKm + 0.05 < exited.displayKm;
        const hasResetNote = /\bzera(?:r|\s+od)?\b/i.test(entered?.notes ?? '');
        if (entered?.resetsOdometer || exited?.resetsOdometer || dropsDisplayKm || hasResetNote) {
          partialZeroMetersRef.current = odometerMetersRef.current;
          shouldResetPartial = true;
        }
        if (entered?.resetsOdometer || hasResetNote) {
          enteredSpecialMsg = 'Zere o odômetro';
        } else if (entered?.isCalibrationMark) {
          enteredSpecialMsg = 'Marca de aferição';
        } else if (entered?.type === 'N') {
          enteredSpecialMsg = 'Neutro, aguarde seu tempo';
        }
        if (entered?.raceMilestone === 'official_finish' && isRunningRef.current && !officialFinishTriggeredRef.current) {
          officialFinishTriggeredRef.current = true;
          setShowFinishModal(true);
        }
        if (
          entered &&
          entered.type !== 'N' &&
          entered.avgSpeedKmh &&
          entered.avgSpeedKmh > 0 &&
          exited?.avgSpeedKmh !== entered.avgSpeedKmh
        ) {
          enteredSpeedMsg = `Média ${Math.round(entered.avgSpeedKmh)} quilômetros por hora`;
        }
      }
      if (shouldResetPartial) {
        setPartialKm(0);
      }

      if (idx !== activeIdxRef.current) {
        const prevSection = list[activeIdxRef.current]?.section;
        const prevPmm = list[activeIdxRef.current]?.avgSpeedKmh;
        const nextPmm = list[idx]?.avgSpeedKmh;
        setActiveIdx(idx);
        if (prevSection !== list[idx]?.section || prevPmm !== nextPmm) {
          alertCueSeqRef.current += 1;
          pendingAlertCueRef.current = { kind: 'pmm_change', seq: alertCueSeqRef.current };
        }

        if (!voiceMuted && settingsRef.current.voiceEnabled && isRunningRef.current) {
          const triggers = settingsRef.current.voiceTriggers;
          const parts: string[] = [];
          if (triggers.resetAndNeutral && enteredSpecialMsg) parts.push(enteredSpecialMsg);
          if (triggers.speedChange && enteredSpeedMsg) parts.push(enteredSpeedMsg);
          if (parts.length > 0) {
            if (settingsRef.current.alertStyle === 'voice') {
              void audioAlertService.speak(parts.join('. '), 'high', {
                rate: settingsRef.current.voiceRate,
              });
            } else if (settingsRef.current.alertStyle === 'beep_short') {
              audioAlertService.playProximityTone('short');
            } else if (settingsRef.current.alertStyle === 'beep_long') {
              audioAlertService.playProximityTone('long');
            }
          }
        }
      }

      // Checa alertas sonoros/voz antes da próxima tulipa
      if (
        !voiceMuted &&
        settingsRef.current.voiceEnabled &&
        isRunningRef.current &&
        idx + 1 < list.length
      ) {
        const nextTulipa = list[idx + 1];
        const remMeters = Math.max(0, (nextTulipa.totalKm - newOdoKm) * 1000);
        const speedMs = Math.max(1, currentSpeedKmh / 3.6);
        const remValue =
          settingsRef.current.voiceUnit === 'seconds' ? remMeters / speedMs : remMeters;
        const triggers = settingsRef.current.voiceTriggers;
        const rate = settingsRef.current.voiceRate;
        const cleanObs = (nextTulipa.notes || '').trim();
        let spokeThresholdThisTick = false;

        if (triggers.proximityCountdown) {
          for (const threshold of settingsRef.current.voiceThresholds) {
            const key = `${nextTulipa.tulipa}:${threshold}`;
            if (remValue <= threshold && remValue > Math.max(0, threshold - 15)) {
              if (!spokenThresholdsRef.current.has(key)) {
                spokenThresholdsRef.current.add(key);
                spokeThresholdThisTick = true;
                const style = settingsRef.current.alertStyle;
                if (style === 'beep_short') {
                  audioAlertService.playProximityTone('short');
                } else if (style === 'beep_long') {
                  audioAlertService.playProximityTone('long');
                } else if (style === 'vibration') {
                  try {
                    navigator.vibrate?.([140, 60, 140]);
                  } catch {
                    // Ignore vibration errors
                  }
                } else {
                  const unitText =
                    settingsRef.current.voiceUnit === 'seconds' ? 'segundos' : 'metros';
                  const pmmHint =
                    nextTulipa.avgSpeedKmh && nextTulipa.avgSpeedKmh > 0
                      ? `, média ${Math.round(nextTulipa.avgSpeedKmh)}`
                      : '';
                  let obsSuffix = '';
                  if (
                    triggers.readObservation &&
                    cleanObs &&
                    remMeters <= 60 &&
                    !spokenObsRef.current.has(nextTulipa.tulipa)
                  ) {
                    spokenObsRef.current.add(nextTulipa.tulipa);
                    obsSuffix = `. ${cleanObs}`;
                  }
                  void audioAlertService.speak(
                    `Em ${threshold} ${unitText}, tulipa ${nextTulipa.tulipa}${pmmHint}${obsSuffix}`,
                    'normal',
                    { rate }
                  );
                }
              }
            }
          }
        }

        // Leitura dedicada de observação a 50m (caso não tenha sido combinada com gatilho de proximidade)
        if (
          !spokeThresholdThisTick &&
          triggers.readObservation &&
          cleanObs &&
          settingsRef.current.alertStyle === 'voice' &&
          remMeters <= 50 &&
          remMeters > 18 &&
          !spokenObsRef.current.has(nextTulipa.tulipa)
        ) {
          spokenObsRef.current.add(nextTulipa.tulipa);
          void audioAlertService.speak(cleanObs, 'normal', { rate });
        }
      }
    },
    [voiceMuted]
  );

  // Processador Híbrido GNSS (GPS Interno 1 Hz com Dead Reckoning 50ms + 10 Hz Externo Automático)
  const handleGpsSample = useCallback(
    (
      lat: number,
      lon: number,
      rawSpeedMs: number | null,
      accuracyM: number | null,
      ts: number,
      sourceTag: string
    ) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

      // Coleta amostra para Sinc. Hora GPS (80º percentil)
      if (Number.isFinite(ts) && ts > 1_500_000_000_000) {
        const diff = ts - Date.now();
        if (Math.abs(diff) < 86_400_000) {
          const buf = gpsClockDiffSamplesRef.current;
          buf.push(diff);
          if (buf.length > 80) buf.shift();
        }
      }

      const prev = lastGpsPosRef.current;
      if (prev && ts <= prev.ts) return;

      // Rejeita pacote muito degradado (> 25m) se houver histórico válido recente (< 3s)
      if (
        prev &&
        accuracyM !== null &&
        Number.isFinite(accuracyM) &&
        accuracyM > 25 &&
        ts - prev.ts < 3000
      ) {
        setGpsAccuracyM(Math.round(accuracyM));
        return;
      }

      setGpsError(null);
      setGpsSourceLabel(sourceTag);
      if (accuracyM !== null && Number.isFinite(accuracyM)) {
        setGpsAccuracyM(Math.round(accuracyM));
      }

      const isExternalSource = /BLE|10Hz|RaceBox|Garmin/i.test(sourceTag);
      const snap = gnssProcessorRef.current.ingestFix({
        lat,
        lon,
        timestampMs: ts,
        accuracyM,
        speedMs: rawSpeedMs,
        source: isExternalSource ? 'external' : 'internal',
      });

      setGnssHzMode(snap.hzMode);
      setGnssSignalLost(snap.signalLost);

      if (isRunningRef.current) {
        odometerMetersRef.current = snap.odometerMeters;
        setOdometerKm(snap.odometerKm);
        setPartialKm(snap.partialKm);
        evaluateTulipaProgress(snap.odometerKm, snap.speedKmh);

        // Registra ponto na trilha do Datalogger para apuração PC a PC
        const correctedTs = ts + (settingsRef.current.clockOffsetMs || snap.clockOffsetMs);
        dataloggerTrailRef.current.push({
          lat,
          lon,
          ts: correctedTs,
          odometerKm: snap.odometerKm,
          speedKmh: snap.speedKmh,
          accuracyM,
        });
        if (dataloggerTrailRef.current.length > 60000) {
          dataloggerTrailRef.current.shift();
        }

        // Disparo automático do modal "Enviar Datalogger" ao cruzar a chegada oficial via GNSS
        if (!officialFinishTriggeredRef.current) {
          const rbList = roadbookRef.current?.tulipas ?? [];
          const finishRef = rbList.find(
            (t) =>
              t.raceMilestone === 'official_finish' &&
              Number.isFinite(t.lat) &&
              Number.isFinite(t.lon) &&
              (t.lat !== 0 || t.lon !== 0)
          );
          if (finishRef) {
            const pastHalfway =
              snap.odometerKm >= Math.max(0.08, finishRef.totalKm * 0.5) ||
              activeIdxRef.current >= Math.max(0, rbList.length - 2);
            const finishRadiusM =
              finishRef.pcRadiusM && finishRef.pcRadiusM > 0
                ? Math.max(25, finishRef.pcRadiusM)
                : 30;
            if (pastHalfway && haversineMeters(lat, lon, finishRef.lat, finishRef.lon) <= finishRadiusM) {
              officialFinishTriggeredRef.current = true;
              setShowFinishModal(true);
            }
          }
        }
      }

      lastGpsPosRef.current = { lat, lon, ts };
      setSpeedKmh(snap.speedKmh < 1.0 ? 0 : snap.speedKmh);
    },
    [evaluateTulipaProgress]
  );

  // Dead Reckoning contínuo a cada 50ms no modo GPS Interno 1 Hz + detecção de perda de sinal (> 1200ms)
  useEffect(() => {
    if (driveMode !== 'gps' || screenMode !== 'cockpit') {
      setGnssSignalLost(false);
      return;
    }
    const timer = window.setInterval(() => {
      const snap = gnssProcessorRef.current.stepDeadReckoning(Date.now(), true);
      setGnssSignalLost(snap.signalLost);
      setGnssHzMode(snap.hzMode);
      if (isRunningRef.current && snap.lastLat !== null && !snap.signalLost) {
        odometerMetersRef.current = snap.odometerMeters;
        setOdometerKm(snap.odometerKm);
        setPartialKm(snap.partialKm);
        evaluateTulipaProgress(snap.odometerKm, snap.speedKmh);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [driveMode, screenMode, evaluateTulipaProgress]);

  // Subscrição GPS Externo BLE (10Hz / 25Hz RaceBox / NMEA)
  useEffect(() => {
    if (driveMode !== 'gps' || !extGps.connected) return;
    const unsub = subscribeExternalGpsFixes((fix) => {
      handleGpsSample(
        fix.lat,
        fix.lon,
        fix.rawDopplerSpeedMs ?? (fix.speedKmh > 0 ? fix.speedKmh / 3.6 : 0),
        fix.accuracyM,
        fix.timestampMs || Date.now(),
        fix.protocol || 'GPS BLE'
      );
    });
    return unsub;
  }, [driveMode, extGps.connected, handleGpsSample]);

  // Limpa erros de GPS ao alternar para modo Simulador e limpa SPP ao desmontar
  useEffect(() => {
    if (driveMode === 'simulator') {
      setGpsError(null);
      setGnssSignalLost(false);
    }
  }, [driveMode]);

  useEffect(() => {
    return () => {
      if (sppSessionRef.current) {
        void sppSessionRef.current.disconnect();
        sppSessionRef.current = null;
      }
    };
  }, []);

  const handleConnectSppGps = useCallback(
    async (dev: BondedBluetoothDevice) => {
      setSppPickerError(null);
      if (sppSessionRef.current) {
        await sppSessionRef.current.disconnect().catch(() => {});
        sppSessionRef.current = null;
      }
      try {
        const session = await startNativeSppNmeaGps({
          address: dev.address,
          deviceName: dev.name,
          onFix: (fix, raw) => {
            handleGpsSample(
              fix.lat,
              fix.lon,
              fix.speedMs ?? null,
              fix.accuracyM ?? null,
              fix.timestampMs || Date.now(),
              `Garmin GLO 2 SPP (${raw.protocol || 'NMEA'})`
            );
          },
          onStateChange: (st) => {
            setSppNmeaState(st);
            if (st.status === 'error' && st.error) {
              setSppPickerError(st.error);
            }
          },
        });
        sppSessionRef.current = session;
        setShowSppPicker(false);
      } catch (err) {
        setSppPickerError(
          err instanceof Error ? err.message : 'Falha ao conectar receptor Garmin GLO 2 SPP.'
        );
      }
    },
    [handleGpsSample]
  );

  const handleDisconnectSppGps = useCallback(async () => {
    if (sppSessionRef.current) {
      await sppSessionRef.current.disconnect().catch(() => {});
      sppSessionRef.current = null;
    }
    setSppNmeaState(null);
  }, []);

  // Watcher GPS com Foreground Service (@capacitor-community/background-geolocation) + Watchdog 5s
  useEffect(() => {
    if (driveMode !== 'gps') return;
    if (extGps.connected) return;
    if (sppNmeaState?.status === 'connected') return;

    let cancelled = false;
    let watcherHandle: { stop: () => Promise<void> } | null = null;

    const startWatcher = async () => {
      try {
        const snap = await permissionManager.getSnapshot();
        if (!cancelled) {
          setPermissionSnapshot(snap);
        }

        const handle = await backgroundGpsService.startWatcher({
          backgroundTitle: 'GUFO Rally · GPS Ativo',
          backgroundMessage:
            'Gravando trilha do datalogger e odômetro em segundo plano (Foreground Service).',
          distanceFilterM: 0,
          degradedAccuracyThresholdM: 35,
          lostTimeoutMs: 5000,
          onFix: (fix) => {
            if (cancelled) return;
            handleGpsSample(
              fix.lat,
              fix.lon,
              fix.speedMs,
              fix.accuracyM,
              fix.timestampMs,
              fix.source === 'background_service'
                ? 'Foreground GPS (Segundo Plano)'
                : 'GPS Web / Interno'
            );
          },
          onError: (message) => {
            if (!cancelled) {
              setGpsError(message);
            }
          },
          onHealthChange: (health) => {
            if (cancelled) return;
            setGpsHealth(health);
            if (health.state === 'lost' || health.state === 'degraded') {
              setGnssSignalLost(true);
            }
            if (screenModeRef.current === 'cockpit' && driveMode === 'gps') {
              audioAlertService.notifyGpsHealth({
                healthState: health.state,
                voiceEnabled: settingsRef.current.voiceEnabled,
                muted: voiceMutedRef.current,
                rate: settingsRef.current.voiceRate,
              });
            }
          },
        });
        if (cancelled) {
          await handle.stop();
          return;
        }
        watcherHandle = handle;
      } catch {
        if (!cancelled) {
          setGpsError('Permissão ou sensor GPS indisponível no aparelho.');
        }
      }
    };

    void startWatcher();
    return () => {
      cancelled = true;
      if (watcherHandle) {
        void watcherHandle.stop();
        watcherHandle = null;
      }
    };
  }, [driveMode, extGps.connected, sppNmeaState?.status, handleGpsSample]);

  // Loop de Alta Frequência (requestAnimationFrame 60fps quando ativo para centésimos e cursor fluidos; 250ms em espera)
  useEffect(() => {
    if (!effectiveIsRunning) {
      const idleTimer = window.setInterval(() => {
        setNowMs(Date.now());
      }, 250);
      return () => window.clearInterval(idleTimer);
    }

    let rafId = 0;
    let lastTickMs = performance.now();

    const stepFrame = (perfNow: number) => {
      setNowMs(Date.now());

      const dtSec = Math.min(0.25, Math.max(0.001, (perfNow - lastTickMs) / 1000));
      lastTickMs = perfNow;

      if (driveMode === 'simulator') {
        const vKmh = simSpeedRef.current;
        const stepM = (vKmh / 3.6) * dtSec;
        odometerMetersRef.current += stepM;
        const nextKm = odometerMetersRef.current / 1000;
        setOdometerKm(nextKm);
        setPartialKm(Math.max(0, (odometerMetersRef.current - partialZeroMetersRef.current) / 1000));
        setSpeedKmh(vKmh);
        evaluateTulipaProgress(nextKm, vKmh);
      }

      rafId = window.requestAnimationFrame(stepFrame);
    };

    rafId = window.requestAnimationFrame(stepFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [effectiveIsRunning, driveMode, evaluateTulipaProgress]);

  // Sinc. Hora GPS usando o 80º percentil de (pos.timestamp - Date.now())
  const handleSyncGpsClock = useCallback(() => {
    const applyOffset = (samples: number[]) => {
      const p80Offset = Math.round(computePercentile(samples, 80));
      updateSettings({ clockOffsetMs: p80Offset });
      setGpsSyncFeedback(
        `Sincronizado (P80: ${p80Offset >= 0 ? '+' : ''}${p80Offset} ms)`
      );
      window.setTimeout(() => setGpsSyncFeedback(null), 3500);
    };

    const collected = gpsClockDiffSamplesRef.current;
    if (collected.length >= 3) {
      applyOffset(collected);
      return;
    }

    void backgroundGpsService.getCurrentPosition(4500).then((sample) => {
      if (sample) {
        const diff = sample.timestampMs - Date.now();
        if (Number.isFinite(diff) && Math.abs(diff) < 86_400_000) {
          gpsClockDiffSamplesRef.current.push(diff);
        }
        applyOffset(
          gpsClockDiffSamplesRef.current.length > 0
            ? gpsClockDiffSamplesRef.current
            : [diff]
        );
      } else if (collected.length > 0) {
        applyOffset(collected);
      } else {
        setGpsSyncFeedback('Sem amostra GPS ainda');
        window.setTimeout(() => setGpsSyncFeedback(null), 2500);
      }
    });
  }, [updateSettings]);

  // Iniciar / Pausar prova + Auto-Rec GoPro BLE + Início 00:00.00 automático no Simulador
  const toggleRunning = useCallback(() => {
    void audioAlertService.unlock();
    setIsRunning((prev) => {
      const next = !prev;
      lastGpsPosRef.current = null;

      if (driveMode === 'simulator') {
        const exactNowMs = Date.now() + settingsRef.current.clockOffsetMs;
        const exactNowSec = clockMsToSecondsSinceMidnight(exactNowMs);
        const baseStartKm = roadbookRef.current?.tulipas?.[0]?.totalKm ?? 0;

        if (next) {
          const hasPausedProgress =
            simPausedElapsedMsRef.current !== null &&
            odometerMetersRef.current > baseStartKm * 1000 + 2;
          if (hasPausedProgress && simPausedElapsedMsRef.current !== null) {
            simStartClockSecRef.current =
              (exactNowSec - simPausedElapsedMsRef.current / 1000 + 86400) % 86400;
          } else {
            simStartClockSecRef.current = exactNowSec;
            simPausedElapsedMsRef.current = null;
            updateSettings({ startTimeStr: formatClockHhMmSs(exactNowMs) });
          }
        } else if (simStartClockSecRef.current !== null) {
          let pausedDiffSec = exactNowSec - simStartClockSecRef.current;
          if (pausedDiffSec < -43200) pausedDiffSec += 86400;
          simPausedElapsedMsRef.current = pausedDiffSec * 1000;
        }
      }

      if (settingsRef.current.goproAutoRecOnStart && goproFleet.cameras.some((c) => c.connected)) {
        void shutterAllGoPro(next);
      }
      return next;
    });
  }, [driveMode, goproFleet.cameras, updateSettings]);

  // Auto-scroll para a tulipa ativa respeitando settings.activeRowLine
  useEffect(() => {
    if (cockpitRoleView !== 'navigator') return;
    const targetIdx = Math.max(0, activeIdx - (settings.activeRowLine === 2 ? 1 : 0));
    const el = rowRefs.current.get(targetIdx);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeIdx, settings.activeRowLine, cockpitRoleView]);

  // Atalhos de teclado (Bluetooth remote / teclado no cockpit)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const sc = settingsRef.current.shortcuts;
      if (e.key === sc.toggleRun) {
        e.preventDefault();
        toggleRunning();
      } else if (e.key === sc.syncHere) {
        e.preventDefault();
        syncToTulipa(activeIdxRef.current);
      } else if (e.key === sc.odoPlus) {
        e.preventDefault();
        adjustOdometerMeters(10);
      } else if (e.key === sc.odoMinus) {
        e.preventDefault();
        adjustOdometerMeters(-10);
      } else if (e.key === sc.nextTulipa) {
        e.preventDefault();
        setActiveIdx((i) => Math.min(Math.max(0, tulipas.length - 1), i + 1));
      } else if (e.key === sc.prevTulipa) {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adjustOdometerMeters, syncToTulipa, toggleRunning, tulipas.length]);

  // Cálculos em tempo real ancorados estritamente na data LOCAL de HOJE do dispositivo (sem usar event.date)
  const effectiveNowMs = nowMs + settings.clockOffsetMs;
  const nowClockSec = clockMsToSecondsSinceMidnight(effectiveNowMs);
  const startClockSec = useMemo(
    () => startTimeStrToSecondsSinceMidnight(settings.startTimeStr),
    [settings.startTimeStr]
  );

  const todayStartTimestampMs = useMemo(
    () => getTodayLocalStartTimestampMs(settings.startTimeStr, effectiveNowMs),
    [settings.startTimeStr, effectiveNowMs]
  );

  const elapsedMs = useMemo(() => {
    if (driveMode === 'simulator') {
      if (!isRunning && simPausedElapsedMsRef.current !== null) {
        return simPausedElapsedMsRef.current;
      }
      const activeStartSec =
        simStartClockSecRef.current !== null ? simStartClockSecRef.current : startClockSec;
      let diffSec = nowClockSec - activeStartSec;
      if (diffSec < -43200) diffSec += 86400;
      return diffSec * 1000;
    }

    if (todayStartTimestampMs !== null) {
      let diffMs = effectiveNowMs - todayStartTimestampMs;
      if (diffMs < -43_200_000) {
        // Virou meia-noite após a largada (ex.: largou 23:55, agora 00:05)
        diffMs += 86_400_000;
      }
      return diffMs;
    }

    let diffSec = nowClockSec - startClockSec;
    if (diffSec < -43200) diffSec += 86400;
    return diffSec * 1000;
  }, [driveMode, effectiveNowMs, isRunning, nowClockSec, startClockSec, todayStartTimestampMs]);

  // Bipes e contagem regressiva de largada ("5, 4, 3, 2, 1, Vai!")
  useEffect(() => {
    const prev = prevElapsedMsRef.current;
    prevElapsedMsRef.current = elapsedMs;

    if (
      screenMode !== 'cockpit' ||
      voiceMuted ||
      !settings.voiceEnabled ||
      !settings.voiceTriggers.startCountdownBeeps
    ) {
      return;
    }

    if (elapsedMs < -6500) {
      lastStartCountdownSecRef.current = null;
      return;
    }

    if (prev !== null && elapsedMs < 0 && elapsedMs >= -5800) {
      const remSec = Math.ceil(-elapsedMs / 1000);
      if (remSec >= 1 && remSec <= 5 && lastStartCountdownSecRef.current !== remSec) {
        lastStartCountdownSecRef.current = remSec;
        audioAlertService.playCountdownBeep(false);
        if (settings.alertStyle === 'voice') {
          void audioAlertService.speak(String(remSec), 'high', { rate: settings.voiceRate });
        }
      }
    } else if (prev !== null && prev < 0 && elapsedMs >= 0 && elapsedMs < 2000) {
      lastStartCountdownSecRef.current = 0;
      audioAlertService.playCountdownBeep(true);
      if (settings.alertStyle === 'voice') {
        void audioAlertService.speak('Vai!', 'high', { rate: settings.voiceRate });
      }
    }
  }, [
    elapsedMs,
    screenMode,
    settings.alertStyle,
    settings.voiceEnabled,
    settings.voiceRate,
    settings.voiceTriggers.startCountdownBeeps,
    voiceMuted,
  ]);
  const activeTulipa: RoadbookTulipa | null = tulipas[activeIdx] ?? null;
  const nextTulipa: RoadbookTulipa | null =
    activeIdx + 1 < tulipas.length ? tulipas[activeIdx + 1] : null;

  const { idealMs, targetSpeedKmh } = useMemo(
    () => resolveIdealTimeAtOdometerMs(tulipas, activeIdx, odometerKm),
    [tulipas, activeIdx, odometerKm]
  );

  // deltaSec: negativo = adiantado (chegou antes do ideal), positivo = atrasado
  const deltaSec: number | null =
    idealMs !== null ? (elapsedMs - idealMs) / 1000 : null;
  latestDeltaSecRef.current = deltaSec;

  // Bipes rítmicos distintos para Adiantado / No Tempo / Atrasado (com ducking automático para voz TTS)
  useEffect(() => {
    if (
      screenMode !== 'cockpit' ||
      voiceMuted ||
      !rhythmicBeepsEnabled ||
      !settings.voiceEnabled ||
      !effectiveIsRunning ||
      elapsedMs < 0
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      const d = latestDeltaSecRef.current;
      if (d === null || !Number.isFinite(d)) return;
      const cueState = Math.abs(d) <= 0.1 ? 'on_time' : d < 0 ? 'early' : 'late';
      audioAlertService.playRhythmicCue(cueState);
    }, 900);

    return () => window.clearInterval(timer);
  }, [
    screenMode,
    voiceMuted,
    rhythmicBeepsEnabled,
    settings.voiceEnabled,
    effectiveIsRunning,
    elapsedMs >= 0,
  ]);

  const deltaMeters: number | null =
    deltaSec !== null && targetSpeedKmh && targetSpeedKmh > 0
      ? (-deltaSec * targetSpeedKmh) / 3.6
      : null;

  const distToNextKm = nextTulipa ? Math.max(0, nextTulipa.totalKm - odometerKm) : 0;
  const sectionRemainingMs =
    activeTulipa?.sectionEndTimeMs != null
      ? Math.max(0, activeTulipa.sectionEndTimeMs - elapsedMs)
      : null;

  const wValue = wValueFromCalibrationPct(settings.calibrationPct, settings.wBaseValue);
  const goproRecordingCount = goproFleet.cameras.filter(
    (c) => c.connected && c.recording
  ).length;
  const goproConnectedCount = goproFleet.cameras.filter((c) => c.connected).length;

  const activeSectionType: RoadbookTulipa['type'] =
    activeTulipa?.type || (targetSpeedKmh && targetSpeedKmh > 0 ? 'V' : 'D');

  const nextPmmInfo = useMemo(() => {
    if (tulipas.length === 0) {
      return { speedKmh: null as number | null, label: '--', type: '' as RoadbookTulipa['type'] };
    }
    const startScan = activeIdx + 1;
    if (startScan < tulipas.length) {
      const immediate = tulipas[startScan];
      if (immediate.type === 'N') {
        return {
          speedKmh: 0,
          label: immediate.tdnMs ? `N ${formatTdnDurationLabel(immediate.tdnMs)}` : 'Neutro',
          type: 'N' as const,
        };
      }
      if (immediate.type === 'D' && immediate.tdnMs && immediate.tdnMs > 0 && immediate.section !== activeTulipa?.section) {
        return {
          speedKmh: immediate.avgSpeedKmh ?? 0,
          label: `D ${formatTdnDurationLabel(immediate.tdnMs)}`,
          type: 'D' as const,
        };
      }
      if (immediate.avgSpeedKmh && immediate.avgSpeedKmh > 0 && immediate.avgSpeedKmh !== targetSpeedKmh) {
        return {
          speedKmh: immediate.avgSpeedKmh,
          label: `${immediate.avgSpeedKmh} km/h`,
          type: immediate.type,
        };
      }
      for (let i = startScan; i < tulipas.length; i += 1) {
        const cand = tulipas[i];
        if (cand.type === 'N') {
          return {
            speedKmh: 0,
            label: cand.tdnMs ? `N ${formatTdnDurationLabel(cand.tdnMs)}` : 'Neutro',
            type: 'N' as const,
          };
        }
        if (cand.type === 'D' && cand.tdnMs && cand.tdnMs > 0 && cand.section !== activeTulipa?.section) {
          return {
            speedKmh: cand.avgSpeedKmh ?? 0,
            label: `D ${formatTdnDurationLabel(cand.tdnMs)}`,
            type: 'D' as const,
          };
        }
        if (cand.avgSpeedKmh && cand.avgSpeedKmh > 0 && cand.avgSpeedKmh !== targetSpeedKmh) {
          return {
            speedKmh: cand.avgSpeedKmh,
            label: `${cand.avgSpeedKmh} km/h`,
            type: cand.type,
          };
        }
      }
      if (immediate.avgSpeedKmh && immediate.avgSpeedKmh > 0) {
        return {
          speedKmh: immediate.avgSpeedKmh,
          label: `${immediate.avgSpeedKmh} km/h`,
          type: immediate.type,
        };
      }
    }
    return { speedKmh: null as number | null, label: '--', type: '' as RoadbookTulipa['type'] };
  }, [tulipas, activeIdx, activeTulipa?.section, targetSpeedKmh]);

  const handleImportPlanilhaFile = useCallback(
    async (file: File) => {
      setImportingNbp(true);
      setNbpImportError(null);
      setNbpImportSuccess(null);
      try {
        const buffer = await file.arrayBuffer();
        const lower = file.name.toLowerCase();
        const hint = lower.endsWith('.nbp')
          ? 'nbp'
          : lower.endsWith('.bin')
            ? 'bin'
            : lower.endsWith('.rbk')
              ? 'rbk'
              : 'auto';
        const parsed = await parseNavigationBuffer(buffer, file.name, hint);
        const stored = await saveConvertedRoadbook(parsed);
        const all = await listSavedRoadbooks();
        setRoadbooks(all);
        activateRoadbook(projectRoadbookForTier(stored, resolvedSpeedTier));
        if (stored.id) {
          window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: stored.id }));
        }
        const imgTotal = stored.raceParameters?.imagesCount ?? stored.tulipas.filter((t) => Boolean(t.imageDataUrl)).length;
        setNbpImportSuccess(
          `"${stored.eventName}" importada: ${stored.tulipas.length} referências · ${imgTotal} tulipas · ${stored.totalKm.toFixed(2).replace('.', ',')} km.`
        );
      } catch (err) {
        setNbpImportError(
          err instanceof Error
            ? err.message
            : 'Não foi possível importar o arquivo de planilha (.nbp / .tpl / .txt / .xml / .csv).'
        );
      } finally {
        setImportingNbp(false);
      }
    },
    [activateRoadbook, resolvedSpeedTier]
  );

  const handleImportUniversalRaceFile = useCallback(
    async (file: File): Promise<string> => {
      const buffer = await file.arrayBuffer();
      const result = await parseUniversalRaceFile(buffer, file.name);
      const nowIso = new Date().toISOString();

      if (result.kind === 'event_package') {
        const importedEvt: RallyEvent = {
          ...result.event,
          offlineCachedAtIso: nowIso,
          updatedAtIso: nowIso,
        };
        await upsertRallyEvent(importedEvt);
        const updatedList = loadLocalEvents();
        setEvents(updatedList);
        setSelectedEventIdState(importedEvt.id);
        setSelectedEventId(importedEvt.id);

        const crewForPkg = identifyCrewByEmail([importedEvt], competitorEmail, importedEvt.id);
        const tierForPkg = getCategorySpeedTierForEvent(importedEvt, crewForPkg?.team.category);
        if (importedEvt.roadbook) {
          activateRoadbook(projectRoadbookForTier(importedEvt.roadbook, tierForPkg));
        }

        return `Pacote "${importedEvt.name}" carregado offline (${importedEvt.teams.length} duplas · ${importedEvt.pcs.length} PCs).`;
      }

      const stored = await saveConvertedRoadbook(result.roadbook);
      const all = await listSavedRoadbooks();
      setRoadbooks(all);
      const projected = projectRoadbookForTier(stored, resolvedSpeedTier);
      activateRoadbook(projected);
      if (stored.id) {
        window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: stored.id }));
      }

      const evtId = `evt_rb_${stored.id || Date.now()}`;
      const importedEvt: RallyEvent = {
        id: evtId,
        name: stored.eventName || file.name.replace(/\.[^.]+$/, ''),
        date: nowIso.slice(0, 10),
        location: 'Planilha Importada Offline',
        createdByEmail: normalizeEmail(competitorEmail) || 'competidor@pitstopsports.com',
        defaultSpeedMode: roadbookSupportsAbcSpeeds(stored) ? 'abc' : 'single',
        pcs: [],
        teams: [],
        officialTrack: [],
        roadbook: stored,
        offlineCachedAtIso: nowIso,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await upsertRallyEvent(importedEvt);
      setEvents(loadLocalEvents());
      setSelectedEventIdState(evtId);
      setSelectedEventId(evtId);

      return `Planilha "${importedEvt.name}" carregada (${stored.tulipas.length} refs · ${stored.totalKm.toFixed(2).replace('.', ',')} km).`;
    },
    [activateRoadbook, competitorEmail, resolvedSpeedTier]
  );

  const cancelLongPress = useCallback(() => {
    if (longPressRafRef.current !== null) {
      window.cancelAnimationFrame(longPressRafRef.current);
      longPressRafRef.current = null;
    }
    longPressOriginRef.current = null;
    setLongPressProgress(null);
  }, []);

  const abortTulipaGesture = useCallback(() => {
    cancelLongPress();
    tripleTapRef.current = null;
  }, [cancelLongPress]);

  const startLongPress = useCallback(
    (idx: number, tulipa: RoadbookTulipa, clientX: number, clientY: number) => {
      cancelLongPress();
      const startMs = performance.now();
      longPressOriginRef.current = {
        idx,
        startMs,
        startX: clientX,
        startY: clientY,
        tulipa,
        vibratedLevel1: false,
      };

      const tick = () => {
        const origin = longPressOriginRef.current;
        if (!origin) return;
        const elapsed = performance.now() - origin.startMs;

        // Nível 2 (4,8s): Abre automaticamente o modal de Marcar Roubo / Levantamento
        if (elapsed >= 4800) {
          tripleTapRef.current = null;
          longPressOriginRef.current = null;
          longPressRafRef.current = null;
          setLongPressProgress(null);
          try {
            navigator.vibrate?.(50);
          } catch {
            // Ignore vibration errors
          }
          setMarkupTargetTulipa(origin.tulipa);
          return;
        }

        if (elapsed >= 3000) {
          setLongPressProgress({
            idx: origin.idx,
            stage: 'marking',
            pct: Math.min(100, ((elapsed - 3000) / 1800) * 100),
          });
        } else if (elapsed >= 2500) {
          if (!origin.vibratedLevel1) {
            origin.vibratedLevel1 = true;
            try {
              navigator.vibrate?.(25);
            } catch {
              // Ignore vibration errors
            }
          }
          setLongPressProgress({
            idx: origin.idx,
            stage: 'reposition_ready',
            pct: 100,
          });
        } else if (elapsed > 200) {
          setLongPressProgress({
            idx: origin.idx,
            stage: 'reposition_arming',
            pct: Math.min(100, (elapsed / 2500) * 100),
          });
        }

        longPressRafRef.current = window.requestAnimationFrame(tick);
      };

      longPressRafRef.current = window.requestAnimationFrame(tick);
    },
    [cancelLongPress]
  );

  const handleLongPressRelease = useCallback(
    (clientX: number, clientY: number) => {
      const origin = longPressOriginRef.current;
      if (!origin) {
        abortTulipaGesture();
        return;
      }
      const now = performance.now();
      const elapsed = now - origin.startMs;
      const idxToOpen = origin.idx;
      cancelLongPress();

      // Se soltou após completar 2,5s (e antes de atingir 4,8s), abre Recolocação Rápida com confirmação
      if (elapsed >= 2500 && elapsed < 4800) {
        tripleTapRef.current = null;
        try {
          navigator.vibrate?.(30);
        } catch {
          // Ignore vibration errors
        }
        setRepositionIdx(idxToOpen);
        return;
      }

      // 3 toques rápidos (< 450ms cada, intervalo <= 650ms) na mesma referência -> Ir para Referência direto
      if (elapsed < 450) {
        const prev = tripleTapRef.current;
        const isSameTapChain =
          prev !== null &&
          prev.idx === idxToOpen &&
          now - prev.lastTapMs <= 650 &&
          Math.hypot(clientX - prev.startX, clientY - prev.startY) <= 32;
        const nextCount = isSameTapChain ? prev.count + 1 : 1;

        if (nextCount >= 3) {
          tripleTapRef.current = null;
          try {
            navigator.vibrate?.([30, 40, 30]);
          } catch {
            // Ignore vibration errors
          }
          syncToTulipa(idxToOpen);
        } else {
          tripleTapRef.current = {
            idx: idxToOpen,
            count: nextCount,
            lastTapMs: now,
            startX: clientX,
            startY: clientY,
          };
        }
        return;
      }

      tripleTapRef.current = null;
    },
    [abortTulipaGesture, cancelLongPress, syncToTulipa]
  );

  const handleLongPressMove = useCallback(
    (clientX: number, clientY: number) => {
      const origin = longPressOriginRef.current;
      if (!origin) return;
      if (Math.hypot(clientX - origin.startX, clientY - origin.startY) > 10) {
        abortTulipaGesture();
      }
    },
    [abortTulipaGesture]
  );

  // Long-press de 3s no card do Odômetro para Ajuste Manual / Digitar KM e Aferição W
  const cancelOdoLongPress = useCallback(() => {
    if (odoLongPressRafRef.current !== null) {
      window.cancelAnimationFrame(odoLongPressRafRef.current);
      odoLongPressRafRef.current = null;
    }
    odoLongPressOriginRef.current = null;
    setOdoHoldPct(null);
  }, []);

  const startOdoLongPress = useCallback(
    (clientX: number, clientY: number) => {
      cancelOdoLongPress();
      odoLongPressTriggeredRef.current = false;
      const startMs = performance.now();
      odoLongPressOriginRef.current = { startMs, startX: clientX, startY: clientY };

      const tick = () => {
        const origin = odoLongPressOriginRef.current;
        if (!origin) return;
        const elapsed = performance.now() - origin.startMs;
        if (elapsed >= 3000) {
          odoLongPressTriggeredRef.current = true;
          odoLongPressOriginRef.current = null;
          odoLongPressRafRef.current = null;
          setOdoHoldPct(null);
          try {
            navigator.vibrate?.(45);
          } catch {
            // Ignore vibration errors
          }
          openOdoAdjustModal();
          return;
        }
        if (elapsed > 200) {
          setOdoHoldPct(Math.min(100, (elapsed / 3000) * 100));
        }
        odoLongPressRafRef.current = window.requestAnimationFrame(tick);
      };

      odoLongPressRafRef.current = window.requestAnimationFrame(tick);
    },
    [cancelOdoLongPress, openOdoAdjustModal]
  );

  const handleOdoLongPressMove = useCallback(
    (clientX: number, clientY: number) => {
      const origin = odoLongPressOriginRef.current;
      if (!origin) return;
      if (Math.hypot(clientX - origin.startX, clientY - origin.startY) > 12) {
        cancelOdoLongPress();
      }
    },
    [cancelOdoLongPress]
  );

  // Long-press de 2s na Barra Flutuante para personalização (Tamanho, Opacidade, Ocultar)
  const cancelBarLongPress = useCallback(() => {
    if (barLongPressRafRef.current !== null) {
      window.cancelAnimationFrame(barLongPressRafRef.current);
      barLongPressRafRef.current = null;
    }
    barLongPressOriginRef.current = null;
    setBarHoldPct(null);
  }, []);

  const startBarLongPress = useCallback(
    (clientX: number, clientY: number) => {
      cancelBarLongPress();
      barLongPressTriggeredRef.current = false;
      const startMs = performance.now();
      barLongPressOriginRef.current = { startMs, startX: clientX, startY: clientY };

      const tick = () => {
        const origin = barLongPressOriginRef.current;
        if (!origin) return;
        const elapsed = performance.now() - origin.startMs;
        if (elapsed >= 2000) {
          barLongPressTriggeredRef.current = true;
          barLongPressOriginRef.current = null;
          barLongPressRafRef.current = null;
          setBarHoldPct(null);
          try {
            navigator.vibrate?.(45);
          } catch {
            // Ignore vibration errors
          }
          setShowFloatingBarMenu(true);
          return;
        }
        if (elapsed > 220) {
          setBarHoldPct(Math.min(100, (elapsed / 2000) * 100));
        }
        barLongPressRafRef.current = window.requestAnimationFrame(tick);
      };

      barLongPressRafRef.current = window.requestAnimationFrame(tick);
    },
    [cancelBarLongPress]
  );

  const handleBarLongPressMove = useCallback(
    (clientX: number, clientY: number) => {
      const origin = barLongPressOriginRef.current;
      if (!origin) return;
      if (Math.hypot(clientX - origin.startX, clientY - origin.startY) > 12) {
        cancelBarLongPress();
      }
    },
    [cancelBarLongPress]
  );

  useEffect(
    () => () => {
      cancelLongPress();
      cancelOdoLongPress();
      cancelBarLongPress();
    },
    [cancelLongPress, cancelOdoLongPress, cancelBarLongPress]
  );

  // Broadcast de telemetria para Droid Piloto quando pareado como Navegador
  useEffect(() => {
    if (!settings.pairing.enabled || settings.pairing.role !== 'navigator') return;
    const conn = pairingConnRef.current;
    if (!conn) return;

    const now = performance.now();
    if (now - lastTelemetrySendMsRef.current < 100 && !pendingAlertCueRef.current) {
      return;
    }
    lastTelemetrySendMsRef.current = now;

    const alertCue = pendingAlertCueRef.current;
    pendingAlertCueRef.current = undefined;

    const payload: PairingTelemetryPayload = {
      roomCode: settings.pairing.roomCode,
      odometerKm,
      partialKm,
      speedKmh,
      targetSpeedKmh,
      nextTargetSpeedKmh: nextTulipa?.avgSpeedKmh ?? null,
      nextBlockType: nextTulipa?.type ?? '',
      deltaSec,
      deltaMeters,
      clockTimeStr: formatClockHhMmSs(effectiveNowMs),
      elapsedMs,
      activeTulipaIdx: activeIdx,
      tulipaNum: activeTulipa?.tulipa ?? 0,
      distToNextKm,
      cap: activeTulipa?.cap ?? null,
      type: activeTulipa?.type ?? '',
      section: activeTulipa?.section ?? null,
      tdnMs: activeTulipa?.tdnMs ?? null,
      sectionRemainingMs,
      notes: activeTulipa?.notes,
      imageDataUrl: activeTulipa?.imageDataUrl,
      notesImageDataUrl: activeTulipa?.notesImageDataUrl,
      imageIsComposite: activeTulipa?.imageIsComposite,
      isRunning: effectiveIsRunning,
      eventName: activeRoadbook?.eventName,
      alertCue,
      batteryPct,
      gpsAccuracyM,
      hzMode: gnssHzMode,
      signalLost: gnssSignalLost,
      stageRemainingMeters: Math.round(distToNextKm * 1000),
      totalIdealKm: activeRoadbook?.totalKm ?? 0,
      updatedAtMs: Date.now(),
    };
    conn.sendTelemetry(payload);
  }, [
    settings.pairing.enabled,
    settings.pairing.role,
    settings.pairing.roomCode,
    odometerKm,
    partialKm,
    speedKmh,
    targetSpeedKmh,
    nextTulipa,
    deltaSec,
    deltaMeters,
    effectiveNowMs,
    elapsedMs,
    activeIdx,
    activeTulipa,
    distToNextKm,
    sectionRemainingMs,
    effectiveIsRunning,
    activeRoadbook?.eventName,
    activeRoadbook?.totalKm,
    batteryPct,
    gpsAccuracyM,
    gnssHzMode,
    gnssSignalLost,
  ]);

  // Dados ativos na tela do Droid Piloto (usa telemetria remota quando em modo piloto)
  const pilotData = useMemo(() => {
    if (settings.pairing.enabled && settings.pairing.role === 'pilot' && remotePilotTelemetry) {
      return remotePilotTelemetry;
    }
    return {
      roomCode: settings.pairing.roomCode,
      odometerKm,
      partialKm,
      speedKmh,
      targetSpeedKmh,
      nextTargetSpeedKmh: nextTulipa?.avgSpeedKmh ?? null,
      nextBlockType: nextTulipa?.type ?? '',
      deltaSec,
      deltaMeters,
      clockTimeStr: formatClockHhMmSs(effectiveNowMs),
      elapsedMs,
      activeTulipaIdx: activeIdx,
      tulipaNum: activeTulipa?.tulipa ?? 0,
      distToNextKm,
      cap: activeTulipa?.cap ?? null,
      type: activeTulipa?.type ?? '',
      section: activeTulipa?.section ?? null,
      tdnMs: activeTulipa?.tdnMs ?? null,
      sectionRemainingMs,
      notes: activeTulipa?.notes,
      imageDataUrl: activeTulipa?.imageDataUrl,
      notesImageDataUrl: activeTulipa?.notesImageDataUrl,
      imageIsComposite: activeTulipa?.imageIsComposite,
      isRunning: effectiveIsRunning,
      eventName: activeRoadbook?.eventName,
      batteryPct,
      gpsAccuracyM,
      hzMode: gnssHzMode,
      signalLost: gnssSignalLost,
      stageRemainingMeters: Math.round(distToNextKm * 1000),
      totalIdealKm: activeRoadbook?.totalKm ?? 0,
      updatedAtMs: Date.now(),
    } satisfies PairingTelemetryPayload;
  }, [
    settings.pairing.enabled,
    settings.pairing.role,
    settings.pairing.roomCode,
    remotePilotTelemetry,
    odometerKm,
    partialKm,
    speedKmh,
    targetSpeedKmh,
    nextTulipa,
    deltaSec,
    deltaMeters,
    effectiveNowMs,
    elapsedMs,
    activeIdx,
    activeTulipa,
    distToNextKm,
    sectionRemainingMs,
    effectiveIsRunning,
    activeRoadbook?.eventName,
    activeRoadbook?.totalKm,
    batteryPct,
    gpsAccuracyM,
    gnssHzMode,
    gnssSignalLost,
  ]);

  // Código de Cores TNAV de Precisão:
  // Centro (-0.10s a +0.10s) = Amarelo #FACC15 (Zerado / No tempo ideal)
  // Esquerda (> +0.10s, sinal +) = Vermelho (Atrasado / Acelere mais)
  // Direita (< -0.10s, sinal -) = Verde (Adiantado / Acelere menos)
  const tnavStateColor =
    deltaSec === null
      ? 'text-[var(--ps-muted)]'
      : Math.abs(deltaSec) <= 0.1
        ? 'text-[#FACC15]'
        : deltaSec > 0
          ? 'text-[#FF3B30]'
          : 'text-[#10B981]';

  const tnavCardBorder =
    deltaSec === null
      ? 'border-[var(--ps-border-strong)]'
      : Math.abs(deltaSec) <= 0.1
        ? 'border-[#FACC15]/70'
        : deltaSec > 0
          ? 'border-[#FF3B30]/55'
          : 'border-[#10B981]/55';

  const tnavDirectionLabel =
    deltaSec === null
      ? 'AGUARDANDO'
      : Math.abs(deltaSec) <= 0.1
        ? 'ZERADO · NO TEMPO'
        : deltaSec > 0
          ? 'ATRASADO · ACELERE MAIS'
          : 'ADIANTADO · ACELERE MENOS';

  const pilotColorBarClass =
    pilotData.deltaSec === null
      ? 'bg-zinc-700'
      : Math.abs(pilotData.deltaSec) <= 0.1
        ? 'bg-[#FACC15]'
        : pilotData.deltaSec > 0
          ? 'bg-[#FF3B30]'
          : 'bg-[#10B981]';

  const tnavBar = computeTnavBarGeometry(deltaSec);
  const pilotTnavBar = computeTnavBarGeometry(pilotData.deltaSec);

  // Mapeia marcações para o widget de Planilha Digital
  const markingsRecord = useMemo(() => {
    const rec: Record<number, TulipaMarkup> = {};
    markingsMap.forEach((v, k) => {
      rec[k] = v;
    });
    return rec;
  }, [markingsMap]);

  // Calcula slot ativo e estado de telemetria unificado para Navegador & Piloto
  const activeSlotKey: LayoutSlotKey =
    cockpitRoleView === 'pilot'
      ? effectiveIsLandscape
        ? 'pilot_landscape'
        : 'pilot_portrait'
      : effectiveIsLandscape
        ? 'navigator_landscape'
        : 'navigator_portrait';

  const activeDisplayedData = cockpitRoleView === 'pilot' ? pilotData : null;
  const effOdoKm = activeDisplayedData ? activeDisplayedData.odometerKm : odometerKm;
  const effPartialKm = activeDisplayedData ? activeDisplayedData.partialKm : partialKm;
  const effSpeedKmh = activeDisplayedData ? activeDisplayedData.speedKmh : speedKmh;
  const effTargetSpeed = activeDisplayedData ? activeDisplayedData.targetSpeedKmh : targetSpeedKmh;
  const effType = activeDisplayedData ? activeDisplayedData.type : activeSectionType;
  const effDeltaSec = activeDisplayedData ? activeDisplayedData.deltaSec : deltaSec;
  const effRegRefM = activeDisplayedData
    ? activeDisplayedData.stageRemainingMeters ?? Math.round(activeDisplayedData.distToNextKm * 1000)
    : nextTulipa
      ? Math.max(0, Math.round(distToNextKm * 1000))
      : null;

  const liveTelemetryState: RegularityTelemetryLiveState = {
    odometerKm: effOdoKm,
    partialKm: effPartialKm,
    speedKmh: effSpeedKmh,
    currentAvgLabel:
      effType === 'N'
        ? activeTulipa?.tdnMs
          ? `N ${formatTdnDurationLabel(activeTulipa.tdnMs)}`
          : 'NEUTRO'
        : effType === 'D' && activeTulipa?.tdnMs && activeTulipa.tdnMs > 0
          ? `D ${formatTdnDurationLabel(activeTulipa.tdnMs)}`
          : `${effType || 'V'}${effTargetSpeed ? Math.round(effTargetSpeed) : '--'}'`,
    currentAvgType: effType,
    nextAvgLabel: nextPmmInfo.label !== '--' ? nextPmmInfo.label : undefined,
    tnavDeltaSec: effDeltaSec,
    tnavStatusLabel: tnavDirectionLabel,
    regRefMeters: effRegRefM,
    regStageMeters:
      activeTulipa?.sectionEndTimeMs != null && targetSpeedKmh
        ? Math.max(0, Math.round(((sectionRemainingMs ?? 0) / 3_600_000) * targetSpeedKmh * 1000))
        : effRegRefM,
    gpsClockStr: activeDisplayedData?.clockTimeStr || formatClockHhMmSs(effectiveNowMs),
    gpsAccuracyM: activeDisplayedData?.gpsAccuracyM ?? gpsAccuracyM,
    hzMode: activeDisplayedData?.hzMode ?? gnssHzMode,
    batteryPct: activeDisplayedData?.batteryPct ?? batteryPct,
    activeRefNumber: activeDisplayedData?.tulipaNum ?? activeTulipa?.tulipa ?? 0,
    accumulatedIdealKm: activeDisplayedData?.totalIdealKm ?? activeRoadbook?.totalKm ?? 0,
    tulipas,
    activeTulipaIdx: activeDisplayedData?.activeTulipaIdx ?? activeIdx,
    tulipaMarkings: markingsRecord,
  };

  const handleFinishAndSendDatalogger = async () => {
    if (!selectedEvent) return;
    setSubmittingDatalogger(true);
    try {
      const team =
        identifiedCrew?.team ||
        selectedEvent.teams[0] || {
          teamId: 'PS-LIVRE',
          eventId: selectedEvent.id,
          carNumber: '00',
          category: 'Graduado',
          pilotName: 'Piloto',
          pilotEmail: competitorEmail || 'piloto@pitstop.com',
          navigatorName: 'Navegador',
          navigatorEmail: competitorEmail || 'navegador@pitstop.com',
          startTime: settings.startTimeStr,
        };

      // Se gravou pontos reais usa a trilha real; caso contrário (ex.: teste no simulador),
      // sintetiza pontos ao longo dos PCs usando o relógio de simulação para demonstração
      let trail = [...dataloggerTrailRef.current];
      if (trail.length < 2 && selectedEvent.pcs.length > 0) {
        const baseWallMs = Date.now() - elapsedMs;
        trail = selectedEvent.pcs.flatMap((pc, idx) => {
          const tPass = baseWallMs + pc.idealTimeMs + (idx % 2 === 0 ? 180 : -120);
          return [
            {
              lat: pc.lat - 0.0001,
              lon: pc.lon - 0.0001,
              ts: tPass - 250,
              odometerKm: Math.max(0, pc.km - 0.015),
              speedKmh: 45,
              accuracyM: 2.5,
            },
            {
              lat: pc.lat + 0.0001,
              lon: pc.lon + 0.0001,
              ts: tPass + 250,
              odometerKm: pc.km + 0.015,
              speedKmh: 45,
              accuracyM: 2.5,
            },
          ];
        });
      }

      const detectedDevice =
        Capacitor.isNativePlatform()
          ? `GUFO Rally Android · ${extGps.connected ? 'BLE 10Hz' : sppNmeaState?.status === 'connected' ? 'Garmin GLO 2' : 'GPS Interno'}`
          : /Android|iPhone|iPad/i.test(navigator.userAgent || '')
            ? 'Mobile Web GNSS'
            : 'Web Desktop / Browser';

      const submission = scoreDataloggerAgainstPcs({
        trackPoints: trail,
        event: selectedEvent,
        team,
        deviceLabel: detectedDevice,
      });
      await submitDataloggerToEvent(submission);
      setDataloggers(loadLocalDataloggers());
      setShowFinishModal(false);
      setIsOfficialRaceRun(false);
      setScreenMode('pre_start');
    } finally {
      setSubmittingDatalogger(false);
    }
  };

  if (loadingRoadbook) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-sm text-[var(--ps-muted)]">
        Carregando planilha de regularidade...
      </div>
    );
  }

  if (screenMode === 'pre_start' && selectedEvent) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border-color)]">
        <PreStartEventView
          events={events}
          selectedEvent={selectedEvent}
          onSelectEvent={(evtId) => {
            setSelectedEventIdState(evtId);
            setSelectedEventId(evtId);
          }}
          competitorEmail={competitorEmail}
          onSaveEmail={(email) => {
            setCompetitorEmail(email);
            saveCompetitorEmail(email);
          }}
          onOpenAccountSettings={() => onOpenSettingsMenu?.('system')}
          identifiedTeam={identifiedCrew?.team || null}
          identifiedRole={identifiedCrew?.role || 'free'}
          dataloggers={dataloggers}
          isSuperAdmin={isSuperAdmin}
          isAuthorizedCreator={isAuthorizedCreator}
          canAuditSelectedEvent={canAuditSelectedEvent}
          onCacheEventOffline={(evtId) => {
            const next = markEventCachedOffline(evtId);
            setEvents(next);
          }}
          onSyncPendingDataloggers={async () => {
            const next = await syncPendingDataloggers();
            setDataloggers(next);
          }}
          onImportRaceFile={handleImportUniversalRaceFile}
          onStartRallyOfficial={() => {
            if (identifiedCrew?.team && !isTeamConfirmed(identifiedCrew.team)) {
              return;
            }
            void audioAlertService.unlock();
            if (selectedEvent.roadbook) {
              activateRoadbook(projectRoadbookForTier(selectedEvent.roadbook, resolvedSpeedTier));
            }
            if (identifiedCrew) {
              setCockpitRoleView(identifiedCrew.role);
            }
            dataloggerTrailRef.current = [];
            setDriveMode('gps');
            setIsOfficialRaceRun(true);
            setIsEditingLayout(false);
            setScreenMode('cockpit');
            void permissionManager.runSequentialPreflight().then(({ snapshot, needsInteractiveModal }) => {
              setPermissionSnapshot(snapshot);
              if (needsInteractiveModal) {
                setShowPermissionModal(true);
              }
            });
          }}
          onStartFreePractice={() => {
            void audioAlertService.unlock();
            setIsOfficialRaceRun(false);
            setIsEditingLayout(false);
            setScreenMode('cockpit');
          }}
          onSubmitSelfRegistration={async (evtId, input) => {
            const res = await submitTeamSelfRegistration(evtId, input);
            setEvents(loadLocalEvents());
            setSelectedEventIdState(res.event.id);
            setSelectedEventId(res.event.id);
            const currentNorm = normalizeEmail(competitorEmail);
            const pilotNorm = normalizeEmail(input.pilotEmail);
            const navNorm = normalizeEmail(input.navigatorEmail);
            const activeEmail =
              currentNorm && (currentNorm === pilotNorm || currentNorm === navNorm)
                ? currentNorm
                : navNorm || pilotNorm;
            if (activeEmail) {
              setCompetitorEmail(activeEmail);
              saveCompetitorEmail(activeEmail);
            }
            return res;
          }}
          onOpenOrganizerSurvey={(evtOverride) => {
            if (evtOverride) {
              setSelectedEventIdState(evtOverride.id);
              setSelectedEventId(evtOverride.id);
            }
            setScreenMode('organizer_survey');
          }}
          onOpenRegularityAdmin={() => setScreenMode('regularity_admin')}
          onCreateOrganizerEvent={async (name, date, location) => {
            const nowIso = new Date().toISOString();
            const newId = `evt_${Date.now()}`;
            const creator = normalizeEmail(competitorEmail) || 'organizador@pitstopsports.com';
            const newEvt: RallyEvent = {
              id: newId,
              name,
              date: date || nowIso.slice(0, 10),
              location,
              createdByEmail: creator,
              acceptingRegistrations: true,
              pcs: [],
              teams: [],
              officialTrack: [],
              roadbook: {
                id: `rb_${newId}`,
                eventName: name,
                fileName: `${name.toLowerCase().replace(/\s+/g, '_')}.nbp`,
                tulipas: [],
                countV: 0,
                countD: 0,
                countN: 0,
                totalKm: 0,
              },
              createdAtIso: nowIso,
              updatedAtIso: nowIso,
            };
            await upsertRallyEvent(newEvt);
            setEvents(loadLocalEvents());
            setSelectedEventIdState(newId);
            setSelectedEventId(newId);
            return newEvt;
          }}
        />
      </div>
    );
  }

  if (screenMode === 'regularity_admin' && (isSuperAdmin || isAuthorizedCreator)) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border-color)]">
        <RegularityAdminPanel
          events={events}
          dataloggers={dataloggers}
          organizers={organizers}
          initialEventId={selectedEvent?.id}
          isSuperAdmin={isSuperAdmin}
          creatorEmail={competitorEmail}
          onSaveEvent={async (updated) => {
            await upsertRallyEvent(updated);
            setEvents(loadLocalEvents());
          }}
          onDeleteEvent={async (eventId) => {
            const next = await deleteRallyEvent(eventId);
            setEvents(next);
            setDataloggers(loadLocalDataloggers());
            if (selectedEventId === eventId && next[0]) {
              setSelectedEventIdState(next[0].id);
              setSelectedEventId(next[0].id);
            }
          }}
          onOpenSurvey={(evt) => {
            setSelectedEventIdState(evt.id);
            setSelectedEventId(evt.id);
            setScreenMode('organizer_survey');
          }}
          onAddOrganizer={async (email) => {
            const next = await addAuthorizedOrganizerEmail(email);
            setOrganizers(next);
          }}
          onRemoveOrganizer={async (email) => {
            const next = await removeAuthorizedOrganizerEmail(email);
            setOrganizers(next);
          }}
          onRenameCategory={(eventId, oldCat, newCat) => {
            const next = renameDataloggerCategoryForEvent(eventId, oldCat, newCat);
            setDataloggers(next);
          }}
          onBack={() => setScreenMode('pre_start')}
        />
      </div>
    );
  }

  if (screenMode === 'organizer_survey' && selectedEvent) {
    return (
      <div className="fixed inset-0 z-40 flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg-app)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <OrganizerSurveyMode
          event={selectedEvent}
          calibrationPct={settings.calibrationPct}
          creatorEmail={competitorEmail || 'admin@pitstopsports.com'}
          dataloggers={dataloggers}
          onSaveEvent={async (updated) => {
            await upsertRallyEvent(updated);
            setEvents(loadLocalEvents());
          }}
          onTestInCockpit={(updated) => {
            if (updated.roadbook) {
              activateRoadbook(projectRoadbookForTier(updated.roadbook, resolvedSpeedTier));
            }
            setIsOfficialRaceRun(true);
            setDriveMode('simulator');
            setScreenMode('cockpit');
          }}
          onBack={() => setScreenMode('pre_start')}
        />
      </div>
    );
  }

  const useCleanWorkScreen = cockpitViewStyle === 'work_high_contrast' && !isEditingLayout;
  const isStartTimeLocked =
    Boolean(identifiedCrew?.team?.startTime) && !selectedEvent?.allowCompetitorStartTimeEdit;

  return (
    <div
      className={`relative flex h-[100dvh] w-full flex-col overflow-hidden p-0 ${
        useCleanWorkScreen
          ? workTheme === 'white'
            ? 'bg-white text-black'
            : 'bg-black text-white'
          : `bg-[var(--bg-app)] ${
              activeLayoutProfile?.surfaceMode === 'daylight' ? 'ps-daylight-surface' : ''
            }`
      }`}
    >
      {/* Alerta superior em barra flexível (não sobrepõe o cabeçalho do T.NAV) */}
      {!useCleanWorkScreen && gnssSignalLost && driveMode === 'gps' && (
        <div
          role="alert"
          className="shrink-0 w-full bg-[#DC2626] px-14 py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-center text-[11px] font-black tracking-wider text-white uppercase shadow"
        >
          ATENÇÃO: SINAL DE GPS PERDIDO
        </div>
      )}

      {/* Botão Único Discreto no Canto Superior Direito (⋮) */}
      {!isEditingLayout && (
        <button
          type="button"
          onClick={() => {
            void permissionManager.getSnapshot().then(setPermissionSnapshot);
            setShowMenuDrawer(true);
          }}
          aria-label="Abrir menu do cockpit"
          title="Menu do Cockpit"
          className="absolute top-[max(0.5rem,env(safe-area-inset-top))] right-2.5 z-40 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white shadow-lg transition active:scale-95 hover:bg-black/80"
        >
          <MoreVertical className="h-5 w-5" />
        </button>
      )}

      {/* Área Principal Edge-to-Edge 100% Tela Cheia */}
      <div className="relative min-h-0 flex-1 w-full overflow-hidden">
        {useCleanWorkScreen ? (
          <HighContrastWorkCockpit
            theme={workTheme}
            deltaSec={effDeltaSec}
            elapsedMs={elapsedMs}
            odometerKm={effOdoKm}
            nextRefNumber={nextTulipa?.tulipa ?? null}
            distToNextMeters={effRegRefM}
            speedKmh={effSpeedKmh}
            targetSpeedKmh={effTargetSpeed ?? null}
            sectionType={effType}
            tdnMs={activeTulipa?.tdnMs ?? null}
            gpsLostAlert={gpsHealth.state === 'lost' || gpsHealth.state === 'degraded'}
            isSimulator={driveMode === 'simulator'}
            onLongPressOdometer={openOdoAdjustModal}
          />
        ) : (
          <RegularityLayoutEditor
            slotKey={activeSlotKey}
            telemetry={liveTelemetryState}
            isEditing={isEditingLayout}
            onExitEditing={() => setIsEditingLayout(false)}
            onSlotKeyChange={(nextSlot) => {
              if (nextSlot.startsWith('pilot_')) {
                setCockpitRoleView('pilot');
              } else {
                setCockpitRoleView('navigator');
              }
            }}
            callbacks={{
              onOdometerLongPressTriggered: openOdoAdjustModal,
              onResetPartial: resetPartialOdometer,
              onStepOdometerMeters: adjustOdometerMeters,
              onRegStep: () => {
                if (tulipas[activeIdx]) {
                  setRepositionIdx(activeIdx);
                } else {
                  openOdoAdjustModal();
                }
              },
              onTulipaQuickTap: (idx) => setRepositionIdx(idx),
              onTulipaLongPress: (idx) => {
                if (tulipas[idx]) setMarkupTargetTulipa(tulipas[idx]);
              },
              onTulipaTripleTap: (idx) => syncToTulipa(idx),
              onSyncToTulipa: (idx) => syncToTulipa(idx),
            }}
          />
        )}
      </div>

      {/* Modal FIM DE PROVA! -> Enviar Datalogger */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm">
          <div className="w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <Flag className="h-5 w-5 text-[#E10600]" />
                <h3 className="text-lg font-black uppercase">FIM DE PROVA!</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFinishModal(false)}
                className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-4">
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Ao enviar o datalogger, o sistema processa sua trilha GNSS ({dataloggerTrailRef.current.length} pontos gravados) contra os{' '}
                <strong>{selectedEvent?.pcs.length || 0} PCs oficiais</strong> com interseção sub-tick e libera sua{' '}
                <strong>Performance PC a PC</strong> e os <strong>Resultados Gerais</strong>.
              </p>
            </div>
            <div className="shrink-0 grid grid-cols-2 gap-2 px-4 py-3 border-t border-[var(--border-color)]">
              <button
                type="button"
                onClick={() => setShowFinishModal(false)}
                className="min-h-[46px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-extrabold uppercase text-[var(--text-primary)]"
              >
                Continuar Prova
              </button>
              <button
                type="button"
                disabled={submittingDatalogger}
                onClick={handleFinishAndSendDatalogger}
                className="min-h-[46px] rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white flex items-center justify-center gap-1.5"
              >
                <Send className="h-4 w-4" />
                <span>{submittingDatalogger ? 'Enviando...' : 'Enviar datalogger'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modais auxiliares */}
      <StartTimeCalculatorModal
        open={showStartTimeModal}
        stageName={activeRoadbook?.eventName || 'Especial Regularidade'}
        initialTimeStr={settings.startTimeStr}
        clockOffsetMs={settings.clockOffsetMs}
        onConfirm={(hhMmSs) => {
          simStartClockSecRef.current = null;
          simPausedElapsedMsRef.current = null;
          updateSettings({ startTimeStr: hhMmSs });
          setShowStartTimeModal(false);
        }}
        onCancel={() => setShowStartTimeModal(false)}
      />

      {markupTargetTulipa && (
        <TulipaMarkupModal
          open={true}
          roadbookKey={roadbookKey}
          tulipa={markupTargetTulipa}
          initialMarkup={markingsMap.get(markupTargetTulipa.tulipa)}
          onClose={() => setMarkupTargetTulipa(null)}
          onSaved={(saved) => {
            setMarkingsMap((prev) => {
              const next = new Map(prev);
              next.set(saved.tulipaNum, saved);
              return next;
            });
          }}
          onDeleted={(tulipaNum) => {
            setMarkingsMap((prev) => {
              const next = new Map(prev);
              next.delete(tulipaNum);
              return next;
            });
          }}
        />
      )}

      {/* Modal de Planilhas (.NBP / Livro de Bordo) */}
      {showPlanilhasModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Importar e Selecionar Planilhas"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xs"
        >
          <div className="w-full max-w-xl max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl">
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3 sm:px-5">
              <div>
                <p className="font-mono text-[10px] font-extrabold tracking-widest text-[var(--ps-accent)] uppercase">
                  Livro de Bordo Digital
                </p>
                <h3 className="font-['Barlow_Condensed'] text-2xl font-extrabold uppercase">
                  Planilhas (.NBP / .TXT / .XML / .CSV)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPlanilhasModal(false)}
                aria-label="Fechar Planilhas"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
              <label className="flex min-h-[116px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] p-4 text-center transition-colors hover:border-[var(--ps-accent)]">
                <Upload className="h-7 w-7 text-[var(--ps-accent)]" />
                <span className="mt-2 text-sm font-extrabold text-[var(--ps-text)]">
                  {importingNbp
                    ? 'Descompactando planilha e extraindo tulipas...'
                    : 'Selecionar Arquivo .NBP / .TPL (T15 / Kraken / Full Rally / Rabbit)'}
                </span>
                <span className="mt-1 text-xs text-[var(--ps-muted)]">
                  Suporta .nbp, .tpl, .zip, .txt, .xml, .csv, .dat, .pmm, .kml e .kmz
                </span>
                <input
                  type="file"
                  disabled={importingNbp}
                  accept=".nbp,.tpl,.zip,.txt,.csv,.xml,.dat,.pmm,.kml,.kmz,.gpx,.geojson,.json,.db,.sqlite,.sqlite3,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImportPlanilhaFile(file);
                    e.currentTarget.value = '';
                  }}
                />
              </label>

              {nbpImportError && (
                <div className="mt-3 rounded-xl border border-[#FF3B30]/50 bg-[#FF3B30]/12 p-3 text-xs font-semibold text-[#FF453A]">
                  {nbpImportError}
                </div>
              )}

              {nbpImportSuccess && (
                <div className="mt-3 rounded-xl border border-emerald-500/45 bg-emerald-500/12 p-3 text-xs font-semibold text-emerald-300">
                  {nbpImportSuccess}
                </div>
              )}

              <div className="mt-4">
                <p className="font-mono text-[11px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                  Planilhas Salvas ({roadbooks.length})
                </p>
                {roadbooks.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--ps-muted)]">
                    Nenhuma planilha salva no dispositivo ainda.
                  </p>
                ) : (
                  <div className="mt-2 space-y-1.5">
                    {roadbooks.map((rb, idx) => {
                      const isActiveRb = rb.id === activeRoadbook?.id;
                      const gifCount =
                        rb.raceParameters?.imagesCount ??
                        rb.tulipas.filter((t) => Boolean(t.imageDataUrl)).length;
                      return (
                        <button
                          key={rb.id || idx}
                          type="button"
                          onClick={() => {
                            activateRoadbook(rb);
                            setShowPlanilhasModal(false);
                          }}
                          className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                            isActiveRb
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12'
                              : 'border-[var(--ps-border)] bg-[var(--ps-card)] hover:border-[var(--ps-border-strong)]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-extrabold text-[var(--ps-text)]">
                              {rb.eventName || rb.fileName}
                            </p>
                            <p className="font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                              {rb.tulipas.length} refs · {rb.totalKm.toFixed(2).replace('.', ',')} km
                              {gifCount > 0 ? ` · ${gifCount} GIFs` : ''}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[10px] font-black uppercase ${
                              isActiveRb ? 'text-[var(--ps-accent)]' : 'text-[var(--ps-muted)]'
                            }`}
                          >
                            {isActiveRb ? 'Ativa' : 'Carregar'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {onOpenRoadbookSettings && (
              <div className="shrink-0 flex justify-end border-t border-[var(--ps-border)] px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => {
                    setShowPlanilhasModal(false);
                    onOpenRoadbookSettings();
                  }}
                  className="pitstop-btn-metal inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>Gerenciador Completo em Configurações</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de Recolocação Rápida */}
      {repositionIdx !== null && tulipas[repositionIdx] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar Recolocação na Planilha"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xs"
        >
          <div className="w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border-2 border-amber-400 bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl">
            <div className="shrink-0 px-4 py-3 border-b border-[var(--ps-border)] sm:px-5">
              <p className="font-mono text-[10px] font-extrabold tracking-widest text-amber-400 uppercase">
                Recolocação Rápida
              </p>
              <h3 className="mt-0.5 font-['Barlow_Condensed'] text-2xl font-black uppercase">
                Ir para Referência #{tulipas[repositionIdx].tulipa}
              </h3>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
              <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 font-mono text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[var(--ps-muted)]">KM Total da Planilha:</span>
                  <strong className="text-[var(--ps-text)]">
                    {formatRoadbookKm(tulipas[repositionIdx].displayKm ?? tulipas[repositionIdx].totalKm)} km
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--ps-muted)]">Tempo Ideal:</span>
                  <strong className="text-[var(--ps-amber)]">
                    {tulipas[repositionIdx].idealTimeStr ||
                      formatDurationMs(tulipas[repositionIdx].idealTimeMs)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--ps-muted)]">Trecho / Média:</span>
                  <strong className="text-[var(--ps-text)]">
                    {getSectionTypeLabel(tulipas[repositionIdx].type)}
                    {tulipas[repositionIdx].avgSpeedKmh != null
                      ? ` · ${tulipas[repositionIdx].avgSpeedKmh} km/h`
                      : ''}
                  </strong>
                </div>
                {tulipas[repositionIdx].notes && (
                  <p className="border-t border-[var(--ps-border)] pt-1.5 font-sans text-xs font-bold text-[var(--ps-text)] uppercase">
                    {tulipas[repositionIdx].notes}
                  </p>
                )}
              </div>

              <p className="mt-2.5 text-xs text-[var(--ps-muted)]">
                Ajusta o odômetro e alinha o navegador exatamente nesta referência caso a dupla tenha errado o caminho e retornado à planilha.
              </p>
            </div>

            <div className="shrink-0 grid grid-cols-3 gap-2 px-4 py-3 border-t border-[var(--ps-border)] sm:px-5">
              <button
                type="button"
                onClick={() => setRepositionIdx(null)}
                className="pitstop-btn-metal min-h-[44px] rounded-xl text-xs font-extrabold uppercase"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepositionIdx(null);
                  openOdoAdjustModal();
                }}
                className="min-h-[44px] rounded-xl border border-amber-400/60 bg-amber-400/15 hover:bg-amber-400/25 text-xs font-black text-amber-300 uppercase flex items-center justify-center gap-1"
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>AFERIR</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  syncToTulipa(repositionIdx);
                  setRepositionIdx(null);
                }}
                className="pitstop-btn-red flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-black uppercase"
              >
                <Crosshair className="h-4 w-4" />
                <span>Ir p/ Ref</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Oficial AFERIR / Ajuste Manual de Odômetro e Fator W */}
      {showOdoAdjustModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Aferir Odômetro e Fator W"
          onClick={() => setShowOdoAdjustModal(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
          >
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3 sm:px-5">
              <div>
                <p className="font-mono text-[10px] font-extrabold tracking-widest text-[var(--ps-amber)] uppercase">
                  Aferição Oficial CBA · Odômetro
                </p>
                <h3 className="font-['Barlow_Condensed'] text-2xl font-black uppercase">
                  AFERIR / Ajustar KM
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOdoAdjustModal(false)}
                aria-label="Fechar ajuste do odômetro"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 sm:p-5">
              {/* AFERIR oficial (Distância Oficial da Planilha vs Distância Medida) */}
              {(() => {
                const offVal = parseFloat(manualKmInput.replace(',', '.'));
                const measVal = parseFloat(measuredKmInput.replace(',', '.'));
                const canPreview =
                  Number.isFinite(offVal) &&
                  offVal > 0 &&
                  Number.isFinite(measVal) &&
                  measVal > 0.02;
                const previewPct = canPreview
                  ? Math.min(150, Math.max(50, settings.calibrationPct * (offVal / measVal)))
                  : settings.calibrationPct;
                const previewW = wValueFromCalibrationPct(previewPct, settings.wBaseValue);
                return (
                  <div className="space-y-2.5 rounded-xl border border-amber-400/45 bg-[var(--ps-card-deep)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-black text-amber-300 uppercase">
                        Aferição em Marca Oficial (AFER)
                      </span>
                      <span className="font-mono text-[10px] font-bold text-[var(--ps-muted)]">
                        Fator atual: {settings.calibrationPct.toFixed(2)}%
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block font-mono text-[10px] font-extrabold text-[var(--ps-muted)] uppercase mb-1">
                          Distância Oficial (km)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={manualKmInput}
                          onChange={(e) => setManualKmInput(e.target.value)}
                          placeholder="Ex.: 1,193"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-lg font-black text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-[10px] font-extrabold text-[var(--ps-muted)] uppercase mb-1">
                          Distância Medida (km)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={measuredKmInput}
                          onChange={(e) => setMeasuredKmInput(e.target.value)}
                          placeholder="Ex.: 1,205"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-lg font-black text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>
                    </div>

                    {canPreview && (
                      <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 font-mono text-[11px] font-bold text-emerald-300 flex items-center justify-between">
                        <span>Novo Fator Calculado:</span>
                        <span>
                          {previewPct.toFixed(2)}% (W{previewW})
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => applyManualKm(true)}
                        className="min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 px-2 text-xs font-black text-zinc-950 uppercase flex items-center justify-center gap-1"
                      >
                        <Sliders className="h-3.5 w-3.5" />
                        <span>AFERIR ODÔMETRO</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyManualKm(false)}
                        className="pitstop-btn-red min-h-[44px] rounded-xl px-2 text-xs font-black uppercase"
                      >
                        Só Definir KM
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Ajuste direto do fator W */}
              <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="font-extrabold text-[var(--ps-muted)] uppercase">
                    Fator de Correção Direto (W)
                  </span>
                  <span className="font-bold text-[var(--ps-amber)]">
                    Atual: W{wValue} ({settings.calibrationPct.toFixed(2)}%)
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={manualWInput}
                    onChange={(e) => setManualWInput(e.target.value)}
                    placeholder="4000"
                    className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-base font-black text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={applyManualW}
                    className="pitstop-btn-metal min-h-[44px] rounded-xl px-4 text-xs font-black uppercase"
                  >
                    Aplicar W
                  </button>
                </div>
              </div>

              {odoAdjustError && (
                <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-400">
                  {odoAdjustError}
                </p>
              )}
            </div>

            <div className="shrink-0 grid grid-cols-2 gap-2 px-4 py-3 border-t border-[var(--ps-border)] sm:px-5">
              <button
                type="button"
                onClick={() => {
                  resetPartialOdometer();
                  setShowOdoAdjustModal(false);
                }}
                className="pitstop-btn-metal min-h-[44px] rounded-xl text-xs font-bold text-[var(--ps-amber)] uppercase"
              >
                Zerar Parcial
              </button>
              <button
                type="button"
                onClick={() => setShowOdoAdjustModal(false)}
                className="pitstop-btn-metal min-h-[44px] rounded-xl text-xs font-extrabold uppercase"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Menu Rápido da Barra Flutuante (Long-Press 2s na Barra Flutuante) */}
      {showFloatingBarMenu && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Personalizar Barra Flutuante do Odômetro"
          onClick={() => setShowFloatingBarMenu(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xs sm:items-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-[var(--text-primary)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
              <div>
                <p className="font-mono text-[10px] font-extrabold tracking-widest text-[#E10600] uppercase">
                  Barra Flutuante ± ODO
                </p>
                <h3 className="font-['Barlow_Condensed'] text-xl font-black uppercase">
                  Personalizar Botões
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFloatingBarMenu(false)}
                aria-label="Fechar menu da barra flutuante"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-3">
              <div>
                <p className="mb-1.5 font-mono text-[10px] font-bold text-[var(--text-secondary)] uppercase">
                  Tamanho dos Botões
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'compact', label: 'Compacto' },
                      { id: 'medium', label: 'Médio' },
                      { id: 'large', label: 'Grande' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateFloatingBarPrefs({ size: opt.id })}
                      className={`min-h-[38px] rounded-xl border text-xs font-extrabold uppercase transition-colors ${
                        floatingBarPrefs.size === opt.id
                          ? 'border-[#E10600] bg-[#E10600] text-white'
                          : 'border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 font-mono text-[10px] font-bold text-[var(--text-secondary)] uppercase">
                  Opacidade / Transparência
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'light', label: 'Suave 50%' },
                      { id: 'medium', label: 'Padrão 75%' },
                      { id: 'solid', label: 'Forte 92%' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateFloatingBarPrefs({ opacity: opt.id })}
                      className={`min-h-[38px] rounded-xl border text-xs font-extrabold uppercase transition-colors ${
                        floatingBarPrefs.opacity === opt.id
                          ? 'border-amber-400 bg-amber-400 text-zinc-950'
                          : 'border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    updateFloatingBarPrefs({ hidden: true });
                    setShowFloatingBarMenu(false);
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-primary)] uppercase hover:opacity-90"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>Ocultar Barra</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFloatingBarMenu(false)}
                  className="pitstop-btn-red min-h-[40px] rounded-xl text-xs font-black uppercase"
                >
                  Concluir
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Drawer / Menu Compacto de Controles da Prova */}
      {showMenuDrawer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu de Controles da Regularidade"
          onClick={() => setShowMenuDrawer(false)}
          className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 text-[var(--ps-text)] shadow-2xl sm:p-5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
              <div>
                <p className="font-mono text-[10px] font-extrabold tracking-widest text-[var(--ps-accent)] uppercase">
                  Regularidade · Controles
                </p>
                <h3 className="font-['Barlow_Condensed'] text-2xl font-extrabold uppercase">
                  Menu do Cockpit
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowMenuDrawer(false)}
                aria-label="Fechar menu"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              {/* Topo: Finalizar Prova (vermelho) e Sair da Prova (neutro) lado a lado */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowMenuDrawer(false);
                    setShowFinishModal(true);
                  }}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] px-3 text-xs font-black text-white uppercase shadow"
                >
                  <Flag className="h-4 w-4 shrink-0" />
                  <span>Finalizar Prova</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMenuDrawer(false);
                    setIsEditingLayout(false);
                    setScreenMode('pre_start');
                  }}
                  className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-xs font-extrabold text-[var(--ps-text)] uppercase hover:border-[var(--ps-accent)]"
                >
                  <LogOut className="h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
                  <span>Sair da Prova</span>
                </button>
              </div>

              {/* Bloco 1 — Tela & Layout */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Tela & Layout
                </p>

                <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-1">
                  <button
                    type="button"
                    onClick={() => setCockpitRoleView('navigator')}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold uppercase transition-colors ${
                      cockpitRoleView === 'navigator'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    <span>Navegador</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCockpitRoleView('pilot')}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold uppercase transition-colors ${
                      cockpitRoleView === 'pilot'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>Piloto</span>
                  </button>
                </div>

                {/* 6 Presets Rápidos de 1 Toque */}
                <div className="space-y-1.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-muted)]">
                    Presets Rápidos (1 Toque)
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {QUICK_PRESET_IDS.map((pid) => {
                      const prof = layoutsStore.profiles.find((p) => p.id === pid);
                      if (!prof) return null;
                      const isActivePreset =
                        cockpitViewStyle === 'custom_layout' &&
                        activeLayoutProfile?.id === prof.id;
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => {
                            saveRegularityLayoutsStore({
                              ...layoutsStore,
                              activeProfileId: prof.id,
                            });
                            setCockpitViewStyle('custom_layout');
                            setIsEditingLayout(false);
                          }}
                          className={`flex items-center gap-2 rounded-xl border p-2 text-left transition-colors active:scale-[0.98] ${
                            isActivePreset
                              ? 'border-amber-400 bg-amber-400/18 text-amber-200 ring-1 ring-amber-400/45'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-border-strong)]'
                          }`}
                        >
                          <PresetSchematicIcon presetId={prof.id} />
                          <span className="min-w-0 flex-1 text-[10px] font-extrabold leading-tight line-clamp-2">
                            {prof.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowMenuDrawer(false);
                    setCockpitViewStyle('custom_layout');
                    setIsEditingLayout((v) => !v);
                  }}
                  className="pitstop-btn-metal flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold uppercase text-amber-300"
                >
                  <LayoutGrid className="h-4 w-4" />
                  <span>{isEditingLayout ? 'Concluir Edição' : 'Editar Layout & Widgets'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setWorkTheme((t) => (t === 'black' ? 'white' : 'black'));
                    if (activeLayoutProfile) {
                      const nextSurface =
                        activeLayoutProfile.surfaceMode === 'daylight' ? 'theme' : 'daylight';
                      const nextStore: RegularityLayoutsStore = {
                        ...layoutsStore,
                        profiles: layoutsStore.profiles.map((p) =>
                          p.id === activeLayoutProfile.id ? { ...p, surfaceMode: nextSurface } : p
                        ),
                      };
                      saveRegularityLayoutsStore(nextStore);
                    }
                  }}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-extrabold text-[var(--ps-text)] uppercase hover:border-[var(--ps-accent)]"
                >
                  {(
                    cockpitViewStyle === 'work_high_contrast'
                      ? workTheme === 'black'
                      : activeLayoutProfile?.surfaceMode !== 'daylight'
                  ) ? (
                    <>
                      <Sun className="h-4 w-4 text-amber-300" />
                      <span>Alternar Tema Claro / Escuro (Claro)</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-4 w-4 text-sky-300" />
                      <span>Alternar Tema Claro / Escuro (Escuro)</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!tulipas[activeIdx]}
                  onClick={() => {
                    setShowMenuDrawer(false);
                    if (tulipas[activeIdx]) {
                      setMarkupTargetTulipa(tulipas[activeIdx]);
                    }
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-400/12 hover:bg-amber-400/20 disabled:opacity-40 px-3 text-xs font-extrabold uppercase text-amber-300"
                >
                  <Pencil className="h-4 w-4" />
                  <span>Anotações / Marcações na Tulipa</span>
                </button>

                {cockpitViewStyle === 'custom_layout' && !isEditingLayout && (
                  <button
                    type="button"
                    onClick={() => {
                      setCockpitViewStyle('work_high_contrast');
                      setShowMenuDrawer(false);
                    }}
                    className="flex min-h-[36px] w-full items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)] uppercase"
                  >
                    Voltar p/ Tela Limpa Alto Contraste
                  </button>
                )}
              </div>

              {/* Bloco 2 — Odômetro & Relógio */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Odômetro & Relógio
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMenuDrawer(false);
                      openOdoAdjustModal();
                    }}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-400/55 bg-amber-400/15 hover:bg-amber-400/25 px-2 text-xs font-black text-amber-300 uppercase"
                  >
                    <Sliders className="h-4 w-4 shrink-0" />
                    <span>Aferir / Calibrar KM</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetOdometer();
                      setShowMenuDrawer(false);
                    }}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2 text-xs font-black text-rose-300 uppercase"
                  >
                    <RotateCcw className="h-4 w-4 shrink-0" />
                    <span>Zerar Odômetro</span>
                  </button>
                </div>

                <div className="grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1.5">
                  <button
                    type="button"
                    disabled={isStartTimeLocked}
                    title={
                      isStartTimeLocked
                        ? 'Horário oficial de largada travado pelo organizador'
                        : 'Ajustar horário de largada'
                    }
                    onClick={() => {
                      if (isStartTimeLocked) return;
                      setShowMenuDrawer(false);
                      setShowStartTimeModal(true);
                    }}
                    className={`flex min-h-[38px] items-center gap-2 rounded-lg px-2.5 text-left font-mono text-xs font-bold ${
                      isStartTimeLocked
                        ? 'opacity-80 cursor-not-allowed text-[var(--ps-text)]'
                        : 'hover:bg-[var(--ps-card)] text-[var(--ps-text)]'
                    }`}
                  >
                    {isStartTimeLocked ? (
                      <Lock className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Flag className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                    )}
                    <span className="truncate">Largada {settings.startTimeStr}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSyncGpsClock}
                    className="min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2.5 text-[11px] font-extrabold text-[var(--ps-emerald)] uppercase hover:border-[var(--ps-emerald)] whitespace-nowrap"
                  >
                    Sinc. Hora GPS
                  </button>
                </div>

                {gpsSyncFeedback && (
                  <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-400">
                    {gpsSyncFeedback}
                  </p>
                )}
              </div>

              {/* Bloco 3 — GPS & Voz */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                    GPS & Voz
                  </p>
                  {driveMode === 'gps' && gpsAccuracyM !== null && (
                    <span className="font-mono text-[11px] font-bold text-[var(--ps-emerald)]">
                      ±{gpsAccuracyM}m
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDriveMode('gps');
                      lastGpsPosRef.current = null;
                      simStartClockSecRef.current = null;
                      simPausedElapsedMsRef.current = null;
                    }}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold uppercase ${
                      driveMode === 'gps'
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'text-[var(--ps-muted)]'
                    }`}
                  >
                    <Satellite className="h-3.5 w-3.5" />
                    <span>GPS</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDriveMode('simulator');
                      setGpsError(null);
                      setGnssSignalLost(false);
                    }}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold uppercase ${
                      driveMode === 'simulator'
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'text-[var(--ps-muted)]'
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5" />
                    <span>Simulador</span>
                  </button>
                </div>

                {driveMode === 'gps' ? (
                  isNativeBluetoothSppAvailable() && (
                    <div className="space-y-1.5">
                      {sppNmeaState?.status === 'connected' ? (
                        <button
                          type="button"
                          onClick={() => {
                            void handleDisconnectSppGps();
                          }}
                          className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 text-xs font-bold text-sky-300"
                        >
                          <Bluetooth className="h-3.5 w-3.5" />
                          <span>Desconectar Garmin GLO 2 ({sppNmeaState.measuredHz}Hz)</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            setSppPickerError(null);
                            setShowSppPicker((v) => !v);
                            try {
                              const list = await listBondedBluetoothDevices();
                              setSppBondedDevices(list);
                            } catch (err) {
                              setSppPickerError(
                                err instanceof Error
                                  ? err.message
                                  : 'Não foi possível listar dispositivos Bluetooth pareados.'
                              );
                            }
                          }}
                          className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:opacity-90 px-3 text-xs font-bold text-sky-400"
                        >
                          <Bluetooth className="h-3.5 w-3.5" />
                          <span>Conectar Garmin GLO 2 (Bluetooth SPP)</span>
                        </button>
                      )}

                      {showSppPicker && (
                        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2 space-y-1.5">
                          {sppPickerError && (
                            <p className="text-[11px] font-bold text-rose-400">
                              {sppPickerError}
                            </p>
                          )}
                          {sppBondedDevices.length === 0 ? (
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              Pareie o Garmin GLO 2 no Bluetooth do Android primeiro.
                            </p>
                          ) : (
                            sppBondedDevices.map((dev) => (
                              <button
                                key={dev.address}
                                type="button"
                                onClick={() => {
                                  void handleConnectSppGps(dev);
                                }}
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-left flex items-center justify-between text-xs"
                              >
                                <span className="font-bold text-[var(--text-primary)] truncate">{dev.name}</span>
                                <span className="font-mono text-[10px] text-[var(--text-secondary)] shrink-0">
                                  {dev.address}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="space-y-2.5 rounded-xl border border-amber-400/35 bg-amber-400/10 p-3">
                    <div className="flex items-center justify-between gap-2 font-mono text-xs">
                      <span className="font-bold text-amber-300 uppercase">Velocidade Simulada</span>
                      <span className="font-black text-amber-200 tabular-nums">
                        {simSpeedKmh} km/h
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={120}
                      value={simSpeedKmh}
                      onChange={(e) => setSimSpeedKmh(Number(e.target.value))}
                      className="h-1.5 w-full accent-amber-400"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={toggleRunning}
                        className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-black uppercase ${
                          isRunning ? 'bg-amber-400 text-zinc-950' : 'pitstop-btn-red'
                        }`}
                      >
                        {isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                        <span>{isRunning ? 'Pausar Sim.' : 'Iniciar Sim.'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={resetOdometer}
                        className="pitstop-btn-metal flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold text-red-400 uppercase"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>Resetar Sim.</span>
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setVoiceMuted((v) => !v)}
                  className="pitstop-btn-metal flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold uppercase"
                >
                  {voiceMuted ? (
                    <>
                      <VolumeX className="h-4 w-4 text-[var(--ps-muted)]" />
                      <span>Alertas & Voz: Desativados</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-4 w-4 text-[var(--ps-emerald)]" />
                      <span>Alertas & Voz: Ativos</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMenuDrawer(false);
                    setShowPermissionModal(true);
                  }}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/55 bg-amber-400/15 px-3 text-xs font-black text-amber-200 uppercase"
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>Verificar Permissões</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Seletor Rápido de Temas Visuais dentro do Cockpit (inclui PitStop Red Light) */}
      {showThemePickerModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Temas Visuais do Cockpit"
          onClick={() => setShowThemePickerModal(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl"
          >
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-cyan-400" />
                <h3 className="font-['Barlow_Condensed'] text-xl font-extrabold uppercase">
                  Temas Visuais
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowThemePickerModal(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {APP_THEME_OPTIONS.map((themeOpt) => {
                const active = settings.appTheme === themeOpt.id;
                return (
                  <button
                    key={themeOpt.id}
                    type="button"
                    onClick={() => {
                      updateSettings({ appTheme: themeOpt.id });
                      setShowThemePickerModal(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12'
                        : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-border-strong)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black uppercase text-[var(--ps-text)]">
                          {themeOpt.name}
                        </span>
                        {active && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--ps-muted)]">
                        {themeOpt.description}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {[themeOpt.bg, themeOpt.surface, themeOpt.accent, themeOpt.accent2].map((hex, i) => (
                        <span
                          key={i}
                          className="h-3.5 w-3.5 rounded-full border border-white/20"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <PermissionFlowModal
        open={showPermissionModal}
        onClose={() => setShowPermissionModal(false)}
        onCompleted={(snap) => {
          setPermissionSnapshot(snap);
        }}
      />
    </div>
  );
};