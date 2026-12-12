import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import {
  AlertTriangle,
  Bluetooth,
  BookOpen,
  Check,
  ChevronUp,
  Clock,
  Compass,
  Crosshair,
  EyeOff,
  Flag,
  LocateFixed,
  Menu,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Satellite,
  Settings,
  Sliders,
  Smartphone,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { ParsedRoadbook, RoadbookTulipa } from '../types/rally';
import { subscribeExternalGpsFixes, useExternalGpsBle } from '../utils/externalGpsBle';
import { shutterAllGoPro, useGoProFleet } from '../utils/goproBle';
import { extractDesenhoSquare, extractObservationRectangle } from '../utils/imageCrop';
import {
  calibrationPctFromWValue,
  useNavSettings,
  wValueFromCalibrationPct,
  type HighlightTheme,
} from '../utils/navSettings';
import {
  connectPairingRoom,
  playPairingBell,
  type PairingAlertCue,
  type PairingConnection,
  type PairingPresenceState,
  type PairingTelemetryPayload,
} from '../utils/pairingClient';
import { parseNavigationBuffer } from '../utils/roadbookFormats';
import {
  getLastActiveRoadbook,
  listSavedRoadbooks,
  saveConvertedRoadbook,
  setLastActiveRoadbookId,
} from '../utils/roadbookStorage';
import { listMarkingsForRoadbook, type TulipaMarkup } from '../utils/tulipaMarkings';
import { parseStartTimeClock, WEB_GPS_WATCH_OPTIONS } from '../utils/velocityEngine';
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
  const isOnTime = Math.abs(deltaSec) <= 0.2;
  const isEarly = deltaSec < -0.2;
  const isLate = deltaSec > 0.2;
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

  // Trecho neutralizado com parada fixa
  if (curr.type === 'N' && next && next.idealTimeMs !== null) {
    const dk = Math.max(0.001, next.totalKm - curr.totalKm);
    const ratio = Math.max(0, Math.min(1.5, (odometerKm - curr.totalKm) / dk));
    return {
      idealMs: curr.idealTimeMs + ratio * (next.idealTimeMs - curr.idealTimeMs),
      targetSpeedKmh,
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

function triggerWebBeep(short = true): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(short ? 980 : 660, ctx.currentTime);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.24, ctx.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (short ? 0.14 : 0.36));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (short ? 0.16 : 0.38));
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore blocked audio context
  }
}

function speakPortuguese(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.lang = 'pt-BR';
    utt.rate = 1.12;
    window.speechSynthesis.speak(utt);
  } catch {
    // Ignore speech errors
  }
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

interface NavigationCockpitProps {
  onOpenRoadbookSettings?: () => void;
}

export const NavigationCockpit: React.FC<NavigationCockpitProps> = ({
  onOpenRoadbookSettings,
}) => {
  const [settings, updateSettings] = useNavSettings();
  const extGps = useExternalGpsBle();
  const goproFleet = useGoProFleet();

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
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsSyncFeedback, setGpsSyncFeedback] = useState<string | null>(null);
  const [manualKmInput, setManualKmInput] = useState('');
  const [manualWInput, setManualWInput] = useState('');
  const [odoAdjustError, setOdoAdjustError] = useState<string | null>(null);
  const [showOdoAdjustModal, setShowOdoAdjustModal] = useState(false);
  const [floatingBarPrefs, setFloatingBarPrefs] = useState<FloatingOdoBarPrefs>(() =>
    loadFloatingOdoBarPrefs()
  );
  const [showFloatingBarMenu, setShowFloatingBarMenu] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);

  // Markings & Modals
  const [markingsMap, setMarkingsMap] = useState<Map<number, TulipaMarkup>>(new Map());
  const [markupTargetTulipa, setMarkupTargetTulipa] = useState<RoadbookTulipa | null>(null);
  const [showStartTimeModal, setShowStartTimeModal] = useState(false);
  const [showPlanilhasModal, setShowPlanilhasModal] = useState(false);
  const [showMenuDrawer, setShowMenuDrawer] = useState(false);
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

  // Pairing & Pilot Role preview
  const [cockpitRoleView, setCockpitRoleView] = useState<'navigator' | 'pilot'>(
    settings.pairing.role === 'pilot' ? 'pilot' : 'navigator'
  );
  const [pairingPresence, setPairingPresence] = useState<PairingPresenceState>({
    status: 'disconnected',
    navigators: 0,
    pilots: 0,
    transport: 'none',
  });
  const [remotePilotTelemetry, setRemotePilotTelemetry] =
    useState<PairingTelemetryPayload | null>(null);

  // Refs críticas de precisão Float64 (sem arredondamento por tick)
  const odometerMetersRef = useRef<number>(0);
  const partialZeroMetersRef = useRef<number>(0);
  const lastGpsPosRef = useRef<{ lat: number; lon: number; ts: number } | null>(null);
  const gpsClockDiffSamplesRef = useRef<number[]>([]);
  const lastTelemetrySendMsRef = useRef<number>(0);
  const pairingConnRef = useRef<PairingConnection | null>(null);
  const alertCueSeqRef = useRef<number>(0);
  const pendingAlertCueRef = useRef<PairingAlertCue | undefined>(undefined);
  const spokenThresholdsRef = useRef<Set<string>>(new Set());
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

  const tulipas = activeRoadbook?.tulipas ?? [];
  const roadbookKey =
    activeRoadbook?.id || activeRoadbook?.fileName || activeRoadbook?.eventName || 'default';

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
    setActiveRoadbook(rb);
    setActiveIdx(0);
    const startKm = rb?.tulipas?.[0]?.totalKm ?? 0;
    odometerMetersRef.current = startKm * 1000;
    partialZeroMetersRef.current = startKm * 1000;
    lastGpsPosRef.current = null;
    spokenThresholdsRef.current.clear();
    setOdometerKm(startKm);
    setPartialKm(0);
    if (rb?.id) {
      setLastActiveRoadbookId(rb.id);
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

  // Controles exatos do hodômetro sincronizados com odometerMetersRef
  const syncToTulipa = useCallback(
    (idx: number) => {
      const list = roadbookRef.current?.tulipas ?? [];
      if (idx < 0 || idx >= list.length) return;
      const target = list[idx];
      const meters = target.totalKm * 1000;
      odometerMetersRef.current = meters;
      partialZeroMetersRef.current = meters;
      lastGpsPosRef.current = null;
      spokenThresholdsRef.current.clear();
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
    lastGpsPosRef.current = null;
    simStartClockSecRef.current = null;
    simPausedElapsedMsRef.current = null;
    spokenThresholdsRef.current.clear();
    setOdometerKm(0);
    setPartialKm(0);

    alertCueSeqRef.current += 1;
    pendingAlertCueRef.current = { kind: 'reset', seq: alertCueSeqRef.current };
  }, []);

  const resetPartialOdometer = useCallback(() => {
    partialZeroMetersRef.current = odometerMetersRef.current;
    setPartialKm(0);
  }, []);

  const adjustOdometerMeters = useCallback(
    (deltaMeters: number) => {
      const nextMeters = Math.max(0, odometerMetersRef.current + deltaMeters);
      odometerMetersRef.current = nextMeters;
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
    const currentW = wValueFromCalibrationPct(
      settingsRef.current.calibrationPct,
      settingsRef.current.wBaseValue
    );
    setManualKmInput((odometerMetersRef.current / 1000).toFixed(3).replace('.', ','));
    setManualWInput(String(currentW));
    setOdoAdjustError(null);
    setShowOdoAdjustModal(true);
  }, []);

  const applyManualKm = useCallback((calibrateW: boolean) => {
    const officialKm = parseFloat(manualKmInput.replace(',', '.'));
    if (!Number.isFinite(officialKm) || officialKm < 0) {
      setOdoAdjustError('Informe uma quilometragem válida (ex.: 5,420).');
      return;
    }

    if (calibrateW) {
      if (officialKm <= 0) {
        setOdoAdjustError('Para aferir o fator W, informe um KM oficial maior que 0.');
        return;
      }
      const measuredKm = odometerMetersRef.current / 1000;
      if (measuredKm > 0.05) {
        const ratio = officialKm / measuredKm;
        const newCalPct = Number(
          Math.min(130, Math.max(70, settingsRef.current.calibrationPct * ratio)).toFixed(2)
        );
        updateSettings({ calibrationPct: newCalPct });
      }
    }

    odometerMetersRef.current = officialKm * 1000;
    if (partialZeroMetersRef.current > odometerMetersRef.current) {
      partialZeroMetersRef.current = odometerMetersRef.current;
    }
    lastGpsPosRef.current = null;
    setOdometerKm(officialKm);
    setPartialKm(Math.max(0, (odometerMetersRef.current - partialZeroMetersRef.current) / 1000));
    setShowOdoAdjustModal(false);
    setOdoAdjustError(null);
  }, [manualKmInput, updateSettings]);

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
          setPartialKm(0);
        }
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

        for (const threshold of settingsRef.current.voiceThresholds) {
          const key = `${nextTulipa.tulipa}:${threshold}`;
          if (remValue <= threshold && remValue > Math.max(0, threshold - 15)) {
            if (!spokenThresholdsRef.current.has(key)) {
              spokenThresholdsRef.current.add(key);
              const style = settingsRef.current.alertStyle;
              if (style === 'beep_short') {
                triggerWebBeep(true);
              } else if (style === 'beep_long') {
                triggerWebBeep(false);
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
                    ? `, média ${nextTulipa.avgSpeedKmh}`
                    : '';
                speakPortuguese(`Em ${threshold} ${unitText}, tulipa ${nextTulipa.tulipa}${pmmHint}`);
              }
            }
          }
        }
      }
    },
    [voiceMuted]
  );

  // Processador único de fix GPS (10 Hz Mock Location / Interno / BLE Externo) — sem Filtro de Kalman pesado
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
      // Ignora pacote fora de ordem temporal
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

      const dopplerKmh =
        rawSpeedMs !== null && Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0
          ? rawSpeedMs * 3.6
          : null;

      let resolvedSpeedKmh = dopplerKmh ?? 0;

      if (prev) {
        const dtSec = Math.max(0.02, (ts - prev.ts) / 1000);
        const stepM = computeWgs84StepMeters(prev.lat, prev.lon, lat, lon);
        const derivedKmh = (stepM / dtSec) * 3.6;

        if (dopplerKmh === null) {
          resolvedSpeedKmh = stepM >= 0.35 && derivedKmh <= 240 ? derivedKmh : 0;
        }

        // Trava Anti-Drift Parado: acumula em Float64 apenas se movimento real detectado
        const isValidJump = !(stepM > 250 && dtSec < 1.5);
        const isMoving =
          dopplerKmh !== null
            ? dopplerKmh >= 1.2 && stepM >= 0.05
            : stepM >= 0.45 && derivedKmh >= 1.2;

        if (isRunningRef.current && isValidJump && isMoving) {
          odometerMetersRef.current += stepM * calFactorRef.current;
          const nextKm = odometerMetersRef.current / 1000;
          setOdometerKm(nextKm);
          setPartialKm(Math.max(0, (odometerMetersRef.current - partialZeroMetersRef.current) / 1000));
          evaluateTulipaProgress(nextKm, resolvedSpeedKmh);
        }
      }

      lastGpsPosRef.current = { lat, lon, ts };
      setSpeedKmh(resolvedSpeedKmh < 1.0 ? 0 : resolvedSpeedKmh);
    },
    [evaluateTulipaProgress]
  );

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

  // Watcher GPS Nativo / Web Zero-Lag (Garmin GLO 2 Mock Location ou GPS Interno)
  useEffect(() => {
    if (driveMode !== 'gps') return;
    if (extGps.connected) return;

    let cancelled = false;
    let webWatchId: number | null = null;
    let capWatchId: string | null = null;

    const startWatcher = async () => {
      if (Capacitor.isNativePlatform()) {
        try {
          const perm = await Geolocation.checkPermissions();
          if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
            await Geolocation.requestPermissions().catch(() => {});
          }
          if (cancelled) return;
          capWatchId = await Geolocation.watchPosition(
            {
              enableHighAccuracy: true,
              maximumAge: 0,
              timeout: 3000,
              interval: 100,
              fastestInterval: 100,
            } as unknown as Parameters<typeof Geolocation.watchPosition>[0],
            (pos, err) => {
              if (cancelled) return;
              if (err || !pos) {
                setGpsError('Aguardando sinal GPS 10Hz / Interno...');
                return;
              }
              handleGpsSample(
                pos.coords.latitude,
                pos.coords.longitude,
                pos.coords.speed ?? null,
                pos.coords.accuracy ?? null,
                pos.timestamp || Date.now(),
                'GPS 10Hz / Interno'
              );
            }
          );
        } catch {
          setGpsError('Permissão ou sensor GPS indisponível no aparelho.');
        }
      } else if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        webWatchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (cancelled) return;
            handleGpsSample(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.speed ?? null,
              pos.coords.accuracy ?? null,
              pos.timestamp || Date.now(),
              'GPS Web / Interno'
            );
          },
          (err) => {
            if (!cancelled) {
              setGpsError(err.message || 'Aguardando GPS do navegador...');
            }
          },
          WEB_GPS_WATCH_OPTIONS
        );
      } else {
        setGpsError('Geolocalização não suportada; use o modo Simulador.');
      }
    };

    void startWatcher();
    return () => {
      cancelled = true;
      if (webWatchId !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(webWatchId);
      }
      if (capWatchId !== null) {
        Geolocation.clearWatch({ id: capWatchId }).catch(() => {});
      }
    };
  }, [driveMode, extGps.connected, handleGpsSample]);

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

    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const sample = pos.timestamp - Date.now();
          if (Number.isFinite(sample) && Math.abs(sample) < 86_400_000) {
            gpsClockDiffSamplesRef.current.push(sample);
          }
          applyOffset(
            gpsClockDiffSamplesRef.current.length > 0
              ? gpsClockDiffSamplesRef.current
              : [sample]
          );
        },
        () => {
          if (collected.length > 0) {
            applyOffset(collected);
          } else {
            setGpsSyncFeedback('Sem amostra GPS ainda');
            window.setTimeout(() => setGpsSyncFeedback(null), 2500);
          }
        },
        WEB_GPS_WATCH_OPTIONS
      );
    } else if (collected.length > 0) {
      applyOffset(collected);
    }
  }, [updateSettings]);

  // Iniciar / Pausar prova + Auto-Rec GoPro BLE + Início 00:00.00 automático no Simulador
  const toggleRunning = useCallback(() => {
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

  // Cálculos em tempo real em segundos desde a meia-noite (0 a 86399.99s) — elimina erro de dias/epoch
  const effectiveNowMs = nowMs + settings.clockOffsetMs;
  const nowClockSec = clockMsToSecondsSinceMidnight(effectiveNowMs);
  const startClockSec = useMemo(
    () => startTimeStrToSecondsSinceMidnight(settings.startTimeStr),
    [settings.startTimeStr]
  );

  const activeStartSec =
    driveMode === 'simulator' && simStartClockSecRef.current !== null
      ? simStartClockSecRef.current
      : startClockSec;

  let diffFromStartSec = nowClockSec - activeStartSec;
  if (diffFromStartSec < -43200) {
    // Passou da meia-noite após a largada (ex.: largou 23:55, agora 00:05)
    diffFromStartSec += 86400;
  }

  const elapsedMs =
    driveMode === 'simulator' && !isRunning && simPausedElapsedMsRef.current !== null
      ? simPausedElapsedMsRef.current
      : diffFromStartSec * 1000;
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
        return { speedKmh: 0, label: 'Neutro', type: 'N' as const };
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
          return { speedKmh: 0, label: 'Neutro', type: 'N' as const };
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
  }, [tulipas, activeIdx, targetSpeedKmh]);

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
        activateRoadbook(stored);
        if (stored.id) {
          window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: stored.id }));
        }
        const imgTotal = stored.raceParameters?.imagesCount ?? stored.tulipas.filter((t) => Boolean(t.imageDataUrl)).length;
        setNbpImportSuccess(
          `"${stored.eventName}" importada: ${stored.tulipas.length} referências · ${imgTotal} tulipas GIF · ${stored.totalKm.toFixed(2).replace('.', ',')} km.`
        );
      } catch (err) {
        setNbpImportError(
          err instanceof Error
            ? err.message
            : 'Não foi possível importar o arquivo de planilha (.nbp / .txt / .xml / .csv).'
        );
      } finally {
        setImportingNbp(false);
      }
    },
    [activateRoadbook]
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
  ]);

  // Código de Cores TNAV de Precisão:
  // Centro (-0.20s a +0.20s) = Amarelo (No tempo ideal)
  // Esquerda (> +0.20s, sinal +) = Vermelho (Atrasado / Acelere)
  // Direita (< -0.20s, sinal -) = Verde (Adiantado / Segure)
  const tnavStateColor =
    deltaSec === null
      ? 'text-[var(--ps-muted)]'
      : Math.abs(deltaSec) <= 0.2
        ? 'text-[#FBBF24]'
        : deltaSec > 0
          ? 'text-[#FF3B30]'
          : 'text-[#10B981]';

  const tnavCardBorder =
    deltaSec === null
      ? 'border-[var(--ps-border-strong)]'
      : Math.abs(deltaSec) <= 0.2
        ? 'border-amber-400/55'
        : deltaSec > 0
          ? 'border-[#FF3B30]/55'
          : 'border-[#10B981]/55';

  const tnavDirectionLabel =
    deltaSec === null
      ? 'AGUARDANDO'
      : Math.abs(deltaSec) <= 0.2
        ? 'NO TEMPO IDEAL'
        : deltaSec > 0
          ? 'ATRASADO · ACELERE'
          : 'ADIANTADO · SEGURE';

  const pilotColorBarClass =
    pilotData.deltaSec === null
      ? 'bg-zinc-700'
      : Math.abs(pilotData.deltaSec) <= 0.2
        ? 'bg-[#FBBF24]'
        : pilotData.deltaSec > 0
          ? 'bg-[#FF3B30]'
          : 'bg-[#10B981]';

  const tnavBar = computeTnavBarGeometry(deltaSec);
  const pilotTnavBar = computeTnavBarGeometry(pilotData.deltaSec);

  if (loadingRoadbook) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center text-sm text-[var(--ps-muted)]">
        Carregando planilha de regularidade...
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
      {/* Topo Ultracompacto (1 linha: Planilha + Relógio + Próx. Ref + Botão Menu) */}
      <div className="shrink-0 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 py-1.5 shadow">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <p className="truncate text-xs font-extrabold text-[var(--ps-text)]">
              {activeRoadbook
                ? activeRoadbook.eventName || activeRoadbook.fileName
                : 'Sem planilha'}
            </p>
            {cockpitRoleView === 'pilot' && (
              <span className="shrink-0 rounded bg-[var(--ps-accent)]/20 px-1.5 py-0.5 font-mono text-[9px] font-black text-[var(--ps-accent)] uppercase">
                Piloto
              </span>
            )}
            <span className="shrink-0 font-mono text-[11px] font-bold text-[var(--ps-text)] tabular-nums">
              {formatClockHhMmSs(effectiveNowMs)}
            </span>
            {nextTulipa && (
              <span className="shrink-0 font-mono text-[11px] font-extrabold text-[var(--ps-amber)] tabular-nums">
                #{nextTulipa.tulipa} · {(distToNextKm * 1000).toFixed(0)}m
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowMenuDrawer(true)}
            aria-label="Abrir menu de controles da prova"
            className="pitstop-btn-metal inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-extrabold uppercase"
          >
            <div className="flex items-center gap-1">
              <span
                title={
                  driveMode === 'simulator'
                    ? 'Modo Simulador'
                    : gpsError
                      ? 'GPS aguardando sinal'
                      : 'GPS ativo'
                }
                className={`h-2 w-2 rounded-full ${
                  driveMode === 'simulator'
                    ? 'bg-amber-400'
                    : gpsError
                      ? 'bg-amber-400'
                      : extGps.connected
                        ? 'bg-sky-400'
                        : 'bg-[#10B981]'
                }`}
              />
              {settings.pairing.enabled && (
                <span
                  title={
                    pairingPresence.status === 'connected'
                      ? 'Bluetooth pareado'
                      : 'Bluetooth aguardando'
                  }
                  className={`h-2 w-2 rounded-full ${
                    pairingPresence.status === 'connected' ? 'bg-sky-400' : 'bg-zinc-500'
                  }`}
                />
              )}
              {goproRecordingCount > 0 && (
                <span title="GoPro gravando" className="h-2 w-2 rounded-full bg-[#FF3B30]" />
              )}
            </div>
            <Menu className="h-3.5 w-3.5 text-[var(--ps-text)]" />
            <span>Menu</span>
          </button>
        </div>

        {(gpsError || gpsSyncFeedback) && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
            {gpsSyncFeedback && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono font-bold text-emerald-400">
                {gpsSyncFeedback}
              </span>
            )}
            {gpsError && (
              <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-medium text-amber-300">
                <AlertTriangle className="h-3 w-3" />
                <span className="truncate">{gpsError}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* MODO PILOTO (Droid Piloto) */}
      {cockpitRoleView === 'pilot' ? (
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-3 shadow-xl">
          {settings.pilotDisplay.showColorBar && (
            <div className={`h-5 w-full rounded-xl transition-colors ${pilotColorBarClass}`} />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {settings.pilotDisplay.showTnav && (
              <div className="rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] p-4 text-center">
                <p className="font-mono text-[11px] font-bold tracking-widest text-[var(--ps-muted)] uppercase">
                  TNAV · Tempo
                </p>
                <p
                  className={`mt-1 font-mono text-5xl font-black tracking-tight tabular-nums ${
                    pilotData.deltaSec === null
                      ? 'text-[var(--ps-muted)]'
                      : Math.abs(pilotData.deltaSec) <= 0.2
                        ? 'text-[#FBBF24]'
                        : pilotData.deltaSec > 0
                          ? 'text-[#FF3B30]'
                          : 'text-[#10B981]'
                  }`}
                >
                  {formatTnavReadout(pilotData.deltaSec)}
                </p>

                {/* Barra horizontal progressiva no painel do Piloto */}
                <div className="mt-2.5">
                  <div className="relative h-3 w-full overflow-hidden rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]">
                    <div className="pointer-events-none absolute inset-y-0 left-1/4 z-10 w-px bg-white/15" />
                    <div className="pointer-events-none absolute inset-y-0 left-3/4 z-10 w-px bg-white/15" />
                    <div
                      className={`absolute inset-y-0 left-1/2 z-10 w-[3px] -translate-x-1/2 ${
                        pilotTnavBar.isOnTime ? 'bg-[#FBBF24]' : 'bg-[#FBBF24]/75'
                      }`}
                    />
                    {pilotTnavBar.isLate && (
                      <div
                        className="absolute inset-y-0 right-1/2 bg-[#FF3B30]/85"
                        style={{ width: `${pilotTnavBar.fillPct}%` }}
                      />
                    )}
                    {pilotTnavBar.isEarly && (
                      <div
                        className="absolute inset-y-0 left-1/2 bg-[#10B981]/85"
                        style={{ width: `${pilotTnavBar.fillPct}%` }}
                      />
                    )}
                    {pilotData.deltaSec !== null && (
                      <div
                        className={`absolute top-1/2 z-20 h-3.5 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/75 shadow ${
                          pilotTnavBar.isOnTime
                            ? 'bg-[#FBBF24]'
                            : pilotTnavBar.isLate
                              ? 'bg-[#FF3B30]'
                              : 'bg-[#10B981]'
                        }`}
                        style={{ left: `${pilotTnavBar.cursorLeftPct}%` }}
                      />
                    )}
                  </div>
                </div>

                {settings.pilotDisplay.showDeltaMeters && pilotData.deltaMeters != null && (
                  <p className="mt-1.5 font-mono text-sm font-bold text-[var(--ps-text)] tabular-nums">
                    {pilotData.deltaMeters >= 0 ? '+' : ''}
                    {Math.round(pilotData.deltaMeters)} m
                  </p>
                )}
              </div>
            )}

            {settings.pilotDisplay.showSpeed && (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card)] p-4 text-center">
                <p className="font-mono text-[11px] font-bold tracking-widest text-[var(--ps-muted)] uppercase">
                  Velocidade Real / Alvo
                </p>
                <div className="mt-1 flex items-baseline justify-center gap-2 font-mono tabular-nums">
                  <span className="text-5xl font-black text-[var(--ps-text)]">
                    {Math.round(pilotData.speedKmh)}
                  </span>
                  {settings.pilotDisplay.showTargetSpeed && pilotData.targetSpeedKmh != null && (
                    <span className="text-2xl font-extrabold text-[var(--ps-amber)]">
                      /{pilotData.targetSpeedKmh}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs font-bold text-[var(--ps-muted)]">km/h</p>
              </div>
            )}

            {(settings.pilotDisplay.showOdometer || settings.pilotDisplay.showDistance) && (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card)] p-4 text-center">
                <p className="font-mono text-[11px] font-bold tracking-widest text-[var(--ps-muted)] uppercase">
                  {settings.pilotDisplay.showOdometer ? 'Odômetro' : 'Próx. Referência'}
                </p>
                {settings.pilotDisplay.showOdometer && (
                  <p className="mt-1 font-mono text-4xl font-black text-[var(--ps-text)] tabular-nums">
                    {pilotData.odometerKm.toFixed(3).replace('.', ',')}
                  </p>
                )}
                {settings.pilotDisplay.showDistance && (
                  <p className="mt-1 font-mono text-sm font-bold text-[var(--ps-amber)] tabular-nums">
                    Faltam {(pilotData.distToNextKm * 1000).toFixed(0)} m · Tulipa #{pilotData.tulipaNum}
                  </p>
                )}
              </div>
            )}
          </div>

          {(settings.pilotDisplay.showDesenho ||
            settings.pilotDisplay.showCap ||
            settings.pilotDisplay.showObs) && (
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card)] p-4">
              {settings.pilotDisplay.showDesenho && pilotData.imageDataUrl && (
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] p-1">
                  <CroppedTulipaThumb
                    tulipa={{
                      tulipa: pilotData.tulipaNum,
                      totalKm: pilotData.odometerKm,
                      interKm: 0,
                      lat: 0,
                      lon: 0,
                      cap: pilotData.cap,
                      idealTimeStr: '',
                      idealTimeMs: null,
                      type: pilotData.type,
                      section: pilotData.section,
                      imageDataUrl: pilotData.imageDataUrl,
                      notesImageDataUrl: pilotData.notesImageDataUrl,
                      imageIsComposite: pilotData.imageIsComposite,
                    }}
                    mode="desenho"
                    className="h-full w-full object-contain"
                  />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-1">
                {settings.pilotDisplay.showCap && pilotData.cap !== null && (
                  <p className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-2.5 py-1 font-mono text-xs font-extrabold text-[var(--ps-text)]">
                    <Compass className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>CAP {pilotData.cap}°</span>
                  </p>
                )}
                {settings.pilotDisplay.showObs && pilotData.notes && (
                  <p className="text-base font-extrabold uppercase text-[var(--ps-text)]">
                    {pilotData.notes}
                  </p>
                )}
              </div>

              {settings.pilotDisplay.showClock && (
                <div className="text-right font-mono">
                  <p className="text-[10px] font-bold text-[var(--ps-muted)] uppercase">Hora</p>
                  <p className="text-lg font-black text-[var(--ps-text)] tabular-nums">
                    {pilotData.clockTimeStr || formatClockHhMmSs(effectiveNowMs)}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* MODO NAVEGADOR — Cockpit Superior Fixo Compacto (~42%) + Livro de Bordo Flexível na Metade Inferior */
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
          {/* Cockpit Superior Fixo (2 colunas no mobile / 12 colunas no desktop) */}
          <div className="grid shrink-0 grid-cols-2 gap-1.5 lg:grid-cols-12">
            {/* 1. Odômetro Total & Parcial Limpo (Segurar 3s para Ajuste Manual / W) */}
            <div
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return;
                startOdoLongPress(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => handleOdoLongPressMove(e.clientX, e.clientY)}
              onPointerUp={cancelOdoLongPress}
              onPointerCancel={cancelOdoLongPress}
              onPointerLeave={cancelOdoLongPress}
              onContextMenu={(e) => e.preventDefault()}
              className={`relative col-span-1 flex select-none flex-col justify-between overflow-hidden rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-2.5 shadow lg:col-span-4 ${
                odoHoldPct && odoHoldPct > 0 ? 'ring-2 ring-amber-400' : ''
              }`}
            >
              {odoHoldPct !== null && odoHoldPct > 0 && (
                <>
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/35">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${odoHoldPct}%` }}
                    />
                  </div>
                  <span className="pointer-events-none absolute top-1 right-1.5 rounded bg-amber-400 px-1.5 py-0.5 font-mono text-[9px] font-black text-zinc-950 uppercase">
                    Ajustar KM {Math.round(odoHoldPct)}%
                  </span>
                </>
              )}

              <div className="flex items-center justify-between gap-1">
                <span className="truncate font-mono text-[9px] font-extrabold tracking-wide text-[var(--ps-muted)] uppercase sm:text-[10px]">
                  ODO · W{wValue}
                </span>
                <span className="font-mono text-[9px] font-bold text-[var(--ps-muted)] uppercase">
                  {settings.calibrationPct.toFixed(1)}%
                </span>
              </div>

              <div className="my-1 flex items-baseline justify-between gap-1">
                <p className="font-mono text-3xl font-black leading-none tracking-tight text-[var(--ps-text)] tabular-nums sm:text-[2.5rem]">
                  {odometerKm.toFixed(3).replace('.', ',')}
                </p>
                <span className="font-mono text-[11px] font-extrabold text-[var(--ps-muted)] uppercase">
                  km
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-2 py-1 font-mono">
                <span className="text-[9px] font-extrabold text-[var(--ps-muted)] uppercase">
                  Parcial
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (odoLongPressTriggeredRef.current) {
                      odoLongPressTriggeredRef.current = false;
                      return;
                    }
                    resetPartialOdometer();
                  }}
                  title="Tocar para zerar parcial"
                  className="text-sm font-black text-[var(--ps-amber)] tabular-nums hover:underline sm:text-base"
                >
                  {partialKm.toFixed(3).replace('.', ',')} km
                </button>
              </div>
            </div>

            {/* 2. Velocidade / PMM Limpo (Alta legibilidade sem botões de toque acidental) */}
            <div className="col-span-1 flex flex-col justify-between rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-2 shadow lg:col-span-4 lg:order-3">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate font-mono text-[9px] font-extrabold tracking-wide text-[var(--ps-muted)] uppercase sm:text-[10px]">
                  VEL / PMM
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-black tracking-wide uppercase ${
                    activeSectionType === 'N'
                      ? 'bg-[#E10600] text-white'
                      : activeSectionType === 'V'
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-sky-500/20 text-sky-300'
                  }`}
                >
                  {getSectionTypeLabel(activeSectionType)}
                </span>
              </div>

              <div className="my-0.5 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                <span className="text-4xl font-black leading-none tracking-tight text-[var(--ps-text)] sm:text-[2.75rem]">
                  {Math.round(speedKmh)}
                </span>
                <span className="text-xs font-extrabold tracking-wide text-[var(--ps-muted)] uppercase">
                  km/h
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 font-mono tabular-nums">
                <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-1.5 py-1">
                  <span className="block text-[9px] font-bold text-[var(--ps-muted)] uppercase">
                    At:
                  </span>
                  <span className="block truncate text-sm font-black leading-tight text-[var(--ps-amber)] sm:text-base">
                    {activeSectionType === 'N'
                      ? 'Neutro'
                      : targetSpeedKmh != null
                        ? `${targetSpeedKmh} km/h`
                        : '--'}
                  </span>
                </div>
                <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-1.5 py-1">
                  <span className="block text-[9px] font-bold text-[var(--ps-muted)] uppercase">
                    Pr:
                  </span>
                  <span className="block truncate text-sm font-black leading-tight text-[var(--ps-text)] sm:text-base">
                    {nextPmmInfo.label}
                  </span>
                </div>
              </div>
            </div>

            {/* 3. TNAV (Centésimos 0.00s + Barra Progressiva + Decorrido / Ideal) */}
            <div
              className={`col-span-2 flex flex-col justify-between rounded-xl border bg-[var(--ps-surface)] px-2.5 py-1.5 shadow lg:col-span-4 lg:order-2 ${tnavCardBorder}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-extrabold tracking-widest text-[var(--ps-muted)] uppercase">
                  TNAV · Ideal vs Real
                </span>
                <span className={`font-mono text-[10px] font-black uppercase ${tnavStateColor}`}>
                  {tnavDirectionLabel}
                </span>
              </div>

              <div className="mt-0.5 flex items-baseline justify-between gap-2">
                <p
                  className={`font-mono text-2xl font-black leading-none tracking-tight tabular-nums sm:text-3xl ${tnavStateColor}`}
                >
                  {formatTnavReadout(deltaSec)}
                </p>
                <div className="flex flex-wrap items-center justify-end gap-x-2.5 font-mono text-[10px] text-[var(--ps-muted)] tabular-nums">
                  <span className="font-bold text-[var(--ps-text)]">
                    {deltaMeters !== null
                      ? `${deltaMeters >= 0 ? '+' : ''}${Math.round(deltaMeters)}m`
                      : '--'}
                  </span>
                  <span>
                    Dec:{' '}
                    <strong className="text-[var(--ps-text)]">
                      {formatElapsedCentisMs(elapsedMs)}
                    </strong>
                  </span>
                  <span>
                    Id:{' '}
                    <strong className="text-[var(--ps-text)]">
                      {formatDurationMs(idealMs)}
                    </strong>
                  </span>
                </div>
              </div>

              {/* Barra Horizontal de Desvio Progressiva (Esquerda +s Atrasado em Vermelho · Centro ±0.20s Amarelo · Direita -s Adiantado em Verde) */}
              <div className="mt-1">
                <div className="flex items-center justify-between font-mono text-[9px] font-extrabold tracking-tight uppercase tabular-nums">
                  <span className="text-[#FF3B30]">Atrasado (+s)</span>
                  <span className="text-[#FBBF24]">0.00s</span>
                  <span className="text-[#10B981]">Adiantado (-s)</span>
                </div>
                <div className="relative mt-0.5 h-2.5 w-full overflow-hidden rounded-md border border-[var(--ps-border)] bg-[var(--ps-card-deep)]">
                  <div className="pointer-events-none absolute inset-y-0 left-1/4 w-1/2 border-x border-white/15 bg-white/[0.03]" />
                  <div
                    className={`absolute inset-y-0 left-1/2 z-10 w-[3px] -translate-x-1/2 ${
                      tnavBar.isOnTime ? 'bg-[#FBBF24]' : 'bg-[#FBBF24]/75'
                    }`}
                  />
                  {tnavBar.isLate && (
                    <div
                      className="absolute inset-y-0 right-1/2 bg-[#FF3B30]/85"
                      style={{ width: `${tnavBar.fillPct}%` }}
                    />
                  )}
                  {tnavBar.isEarly && (
                    <div
                      className="absolute inset-y-0 left-1/2 bg-[#10B981]/85"
                      style={{ width: `${tnavBar.fillPct}%` }}
                    />
                  )}
                  {deltaSec !== null && (
                    <div
                      className={`absolute top-1/2 z-20 h-3 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/80 shadow ${
                        tnavBar.isOnTime
                          ? 'bg-[#FBBF24]'
                          : tnavBar.isLate
                            ? 'bg-[#FF3B30]'
                            : 'bg-[#10B981]'
                      }`}
                      style={{ left: `${tnavBar.cursorLeftPct}%` }}
                    />
                  )}
                </div>
                <div className="mt-0.5 flex items-center justify-between font-mono text-[8px] font-bold text-[var(--ps-muted)] tabular-nums">
                  <span>+15s</span>
                  <span>+1.00s</span>
                  <span className="text-[#FBBF24]">±0.20s</span>
                  <span>-1.00s</span>
                  <span>-15s</span>
                </div>
              </div>
            </div>
          </div>

          {/* Livro de Bordo Sempre Visível na Metade Inferior (flex-1 overflow-y-auto) */}
          {tulipas.length === 0 ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 text-center">
              <p className="text-xs font-bold text-[var(--ps-text)] sm:text-sm">
                Importe uma planilha .NBP (T15 / Kraken / Full Rally / Rabbit) ou .TXT / .XML / .KML
              </p>
              <p className="mt-1 text-[11px] text-[var(--ps-muted)]">
                As tulipas em .gif são extraídas automaticamente para o Livro de Bordo.
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNbpImportError(null);
                    setShowPlanilhasModal(true);
                  }}
                  className="pitstop-btn-red inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold uppercase"
                >
                  <Upload className="h-4 w-4" />
                  <span>Importar Planilha (.NBP)</span>
                </button>
                {onOpenRoadbookSettings && (
                  <button
                    type="button"
                    onClick={onOpenRoadbookSettings}
                    className="pitstop-btn-metal inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold uppercase"
                  >
                    <Settings className="h-4 w-4" />
                    <span>Configurações</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] shadow-inner">
              <div
                ref={scrollContainerRef}
                onScroll={abortTulipaGesture}
                className={`h-full space-y-1.5 overflow-y-auto p-1.5 sm:p-2 ${
                  floatingBarPrefs.hidden ? 'pb-12' : 'pb-20'
                }`}
              >
                {tulipas.map((t, idx) => {
                  const isCurrent = idx === activeIdx;
                  const isPassed = idx < activeIdx;
                  if (settings.reducePassedRow && isPassed && idx < activeIdx - 2) {
                    return null;
                  }
                  const markup = markingsMap.get(t.tulipa);
                  const rowTone = getHighlightClasses(settings.highlightTheme, isCurrent, isPassed);
                  const isNeutral = t.type === 'N';
                  const activeHold = longPressProgress?.idx === idx ? longPressProgress : null;
                  const holdPct = activeHold?.pct ?? 0;
                  const holdStage = activeHold?.stage ?? null;

                  const relaunchSpeedKmh = isNeutral
                    ? tulipas
                        .slice(idx + 1)
                        .find((cand) => cand.type === 'V' && cand.avgSpeedKmh && cand.avgSpeedKmh > 0)
                        ?.avgSpeedKmh ?? null
                    : null;

                  const nextRow = idx + 1 < tulipas.length ? tulipas[idx + 1] : null;
                  const neutralDurationMs =
                    t.tdnMs ??
                    t.sectionDurationMs ??
                    (t.idealTimeMs !== null &&
                    nextRow?.idealTimeMs != null &&
                    nextRow.idealTimeMs > t.idealTimeMs
                      ? nextRow.idealTimeMs - t.idealTimeMs
                      : null);
                  const neutralEndMs =
                    t.sectionEndTimeMs ??
                    (t.idealTimeMs !== null && neutralDurationMs !== null
                      ? t.idealTimeMs + neutralDurationMs
                      : null);
                  const neutralCountdownMs = isNeutral
                    ? isCurrent && neutralEndMs !== null
                      ? Math.max(0, neutralEndMs - elapsedMs)
                      : neutralDurationMs
                    : null;

                  return (
                    <div
                      key={`${t.tulipa}-${idx}`}
                      ref={(el) => {
                        if (el) rowRefs.current.set(idx, el);
                        else rowRefs.current.delete(idx);
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        startLongPress(idx, t, e.clientX, e.clientY);
                      }}
                      onPointerMove={(e) => handleLongPressMove(e.clientX, e.clientY)}
                      onPointerUp={(e) => handleLongPressRelease(e.clientX, e.clientY)}
                      onPointerCancel={abortTulipaGesture}
                      onPointerLeave={abortTulipaGesture}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`relative grid touch-pan-y select-none grid-cols-[minmax(76px,0.9fr)_68px_minmax(0,2.3fr)] items-center gap-2 overflow-hidden rounded-xl border p-2 transition-colors sm:grid-cols-[minmax(118px,1fr)_84px_minmax(0,3fr)] sm:gap-3 sm:p-2.5 ${rowTone} ${
                        holdStage === 'marking'
                          ? 'ring-2 ring-[#E10600]'
                          : holdStage === 'reposition_arming' || holdStage === 'reposition_ready'
                            ? 'ring-2 ring-amber-400'
                            : ''
                      }`}
                    >
                      {/* Indicador de progresso em 2 níveis: Amarelo (2,5s-3s Recolocar) -> Vermelho (4,8s Marcar Roubo) */}
                      {activeHold && holdPct > 0 && (
                        <>
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/45">
                            <div
                              className={`h-full ${
                                holdStage === 'marking' ? 'bg-[#E10600]' : 'bg-amber-400'
                              }`}
                              style={{ width: `${holdPct}%` }}
                            />
                          </div>
                          <span
                            className={`pointer-events-none absolute top-1 right-1.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-black tracking-wide uppercase shadow ${
                              holdStage === 'marking'
                                ? 'bg-[#E10600] text-white'
                                : 'bg-amber-400 text-zinc-950'
                            }`}
                          >
                            {holdStage === 'marking'
                              ? 'MARCAR ROUBO / LEVANTAMENTO'
                              : holdStage === 'reposition_ready'
                                ? `SOLTE: IR PARA REF. #${t.tulipa}`
                                : `IR PARA REF. #${t.tulipa}`}
                          </span>
                        </>
                      )}

                    {/* 1 & 2. Nº Referência + Tipo + KM Total & KM Parcial */}
                    <div className="min-w-0 space-y-0.5 font-mono">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-xs font-black text-[var(--ps-text)] tabular-nums sm:text-sm">
                          #{t.tulipa}
                        </span>
                        {settings.showPassedTick && isPassed && (
                          <Check className="h-3 w-3 text-[var(--ps-emerald)]" />
                        )}
                        {isNeutral ? (
                          <span className="rounded bg-[#E10600] px-1 py-0.5 text-[9px] font-black text-white uppercase">
                            N
                          </span>
                        ) : t.type === 'D' ? (
                          <span className="rounded bg-sky-500/20 px-1 py-0.5 text-[9px] font-black text-sky-300 uppercase">
                            D
                          </span>
                        ) : (
                          <span className="rounded bg-[var(--ps-card-deep)] px-1 py-0.5 text-[9px] font-black text-[var(--ps-amber)] uppercase">
                            V·{t.avgSpeedKmh ?? '--'}
                          </span>
                        )}
                      </div>

                      <p className="text-lg font-black leading-none text-[var(--ps-text)] tabular-nums sm:text-2xl">
                        {formatRoadbookKm(t.displayKm ?? t.totalKm)}
                      </p>

                      <p className="truncate text-[10px] font-semibold text-[var(--ps-muted)] tabular-nums">
                        Int: {formatRoadbookKm(t.interKm)}
                        {t.resetsOdometer && idx > 0 ? ' · ZERA' : ''}
                      </p>
                    </div>

                    {/* 3. Tulipa Visual (.GIF extraído do .NBP ou fallback CAP/Direção) */}
                    <div className="flex items-center justify-center">
                      <div className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] p-0.5 sm:h-20 sm:w-20 sm:rounded-xl sm:p-1">
                        {t.imageDataUrl ? (
                          <CroppedTulipaThumb
                            tulipa={t}
                            mode="desenho"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-center">
                            <Navigation
                              className="h-6 w-6 text-[var(--ps-text)] sm:h-7 sm:w-7"
                              style={
                                t.cap !== null
                                  ? { transform: `rotate(${t.cap}deg)` }
                                  : undefined
                              }
                            />
                            <span className="mt-0.5 font-mono text-[9px] font-bold text-[var(--ps-muted)]">
                              {t.cap !== null ? `${t.cap}°` : `#${t.tulipa}`}
                            </span>
                          </div>
                        )}
                        {markup?.drawingDataUrl && (
                          <img
                            src={markup.drawingDataUrl}
                            alt="Marcação na tulipa"
                            className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                          />
                        )}
                      </div>
                    </div>

                    {/* 4 & 5. Tempo Ideal / Regressivo Neutro + Observações (Largura total expandida à direita da tulipa) */}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums sm:text-sm">
                        <span className="font-black text-[var(--ps-text)]">
                          {t.idealTimeStr || formatDurationMs(t.idealTimeMs)}
                        </span>
                        {t.cap !== null && (
                          <span className="text-[11px] font-bold text-[var(--ps-muted)]">
                            CAP {t.cap}°
                          </span>
                        )}
                      </div>

                      {isNeutral && (
                        <div className="inline-block rounded border border-[#E10600]/45 bg-[#E10600]/12 px-2 py-0.5 font-mono text-[11px] tabular-nums sm:text-xs">
                          <span className="font-black text-[#FF453A]">
                            PARADA {formatDurationMs(neutralCountdownMs)}
                          </span>
                          {relaunchSpeedKmh != null && (
                            <span className="ml-1.5 font-bold text-[var(--ps-text)]">
                              · {relaunchSpeedKmh}km/h
                            </span>
                          )}
                        </div>
                      )}

                      {(t.notesImageDataUrl || t.imageIsComposite) && (
                        <CroppedTulipaThumb
                          tulipa={t}
                          mode="obs"
                          className="max-h-12 w-full object-contain object-left sm:max-h-14"
                        />
                      )}

                      {t.notes && (
                        <p className="text-xs font-extrabold leading-snug text-[var(--ps-text)] uppercase sm:text-sm">
                          {t.notes}
                        </p>
                      )}

                      {markup?.noteText && (
                        <p className="inline-block max-w-full truncate rounded bg-amber-400/20 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-300 uppercase">
                          {markup.noteText}
                        </p>
                      )}
                    </div>
                    </div>
                  );
                })}
              </div>

              {/* Barra Flutuante Transparente de Ajuste do Odômetro (-10, -1, Zerar, +1, +10) */}
              {floatingBarPrefs.hidden ? (
                <button
                  type="button"
                  onClick={() => updateFloatingBarPrefs({ hidden: false })}
                  aria-label="Reabrir barra de ajuste do odômetro"
                  className="absolute right-2 bottom-2 z-30 inline-flex items-center gap-1 rounded-full border border-white/15 bg-zinc-900/80 px-3 py-1.5 font-mono text-[11px] font-extrabold text-zinc-100 shadow-xl backdrop-blur-md hover:border-[#E10600]"
                >
                  <ChevronUp className="h-3.5 w-3.5 text-[#E10600]" />
                  <span>± ODO</span>
                </button>
              ) : (
                <div
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    startBarLongPress(e.clientX, e.clientY);
                  }}
                  onPointerMove={(e) => handleBarLongPressMove(e.clientX, e.clientY)}
                  onPointerUp={cancelBarLongPress}
                  onPointerCancel={cancelBarLongPress}
                  onPointerLeave={cancelBarLongPress}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`absolute bottom-2 left-1/2 z-30 w-[calc(100%-1rem)] max-w-md -translate-x-1/2 overflow-hidden rounded-2xl border border-white/10 p-1.5 shadow-2xl backdrop-blur-md select-none ${
                    floatingBarPrefs.opacity === 'light'
                      ? 'bg-zinc-900/50'
                      : floatingBarPrefs.opacity === 'solid'
                        ? 'bg-zinc-900/92'
                        : 'bg-zinc-900/75'
                  } ${barHoldPct && barHoldPct > 0 ? 'ring-2 ring-amber-400' : ''}`}
                >
                  {barHoldPct !== null && barHoldPct > 0 && (
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-black/40">
                      <div
                        className="h-full bg-amber-400"
                        style={{ width: `${barHoldPct}%` }}
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-5 gap-1.5 font-mono">
                    {[
                      { label: '-10', action: () => adjustOdometerMeters(-10), tone: 'text-zinc-100' },
                      { label: '-1', action: () => adjustOdometerMeters(-1), tone: 'text-zinc-100' },
                      { label: 'Zerar', action: resetOdometer, tone: 'text-red-400', isReset: true },
                      { label: '+1', action: () => adjustOdometerMeters(1), tone: 'text-zinc-100' },
                      { label: '+10', action: () => adjustOdometerMeters(10), tone: 'text-zinc-100' },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        onClick={() => {
                          if (barLongPressTriggeredRef.current) {
                            barLongPressTriggeredRef.current = false;
                            return;
                          }
                          btn.action();
                        }}
                        className={`flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/10 font-black transition-colors hover:bg-white/20 active:scale-95 ${btn.tone} ${
                          floatingBarPrefs.size === 'compact'
                            ? 'min-h-[34px] text-xs'
                            : floatingBarPrefs.size === 'large'
                              ? 'min-h-[54px] text-base'
                              : 'min-h-[44px] text-sm'
                        }`}
                      >
                        {btn.isReset && <RotateCcw className="h-3.5 w-3.5 shrink-0" />}
                        <span>{btn.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs"
        >
          <div className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 text-[var(--ps-text)] shadow-2xl sm:p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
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

            <label className="mt-4 flex min-h-[116px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] p-4 text-center transition-colors hover:border-[var(--ps-accent)]">
              <Upload className="h-7 w-7 text-[var(--ps-accent)]" />
              <span className="mt-2 text-sm font-extrabold text-[var(--ps-text)]">
                {importingNbp
                  ? 'Descompactando .NBP e extraindo tulipas .GIF...'
                  : 'Selecionar Arquivo .NBP (T15 / Kraken / Full Rally / Rabbit)'}
              </span>
              <span className="mt-1 text-xs text-[var(--ps-muted)]">
                Suporta .nbp, .zip, .txt, .xml, .csv, .dat, .pmm, .kml e .kmz
              </span>
              <input
                type="file"
                disabled={importingNbp}
                accept=".nbp,.zip,.txt,.csv,.xml,.dat,.pmm,.tpl,.kml,.kmz,.gpx,.geojson,.json,.db,.sqlite,.sqlite3,application/zip"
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
                <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1">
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

            {onOpenRoadbookSettings && (
              <div className="mt-4 flex justify-end border-t border-[var(--ps-border)] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowPlanilhasModal(false);
                    onOpenRoadbookSettings();
                  }}
                  className="pitstop-btn-metal inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-amber-400 bg-[var(--ps-surface)] p-4 text-[var(--ps-text)] shadow-2xl sm:p-5">
            <p className="font-mono text-[10px] font-extrabold tracking-widest text-amber-400 uppercase">
              Recolocação Rápida
            </p>
            <h3 className="mt-0.5 font-['Barlow_Condensed'] text-2xl font-black uppercase">
              Ir para Referência #{tulipas[repositionIdx].tulipa}
            </h3>

            <div className="mt-3 space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 font-mono text-xs tabular-nums">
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

            <div className="mt-4 grid grid-cols-2 gap-2">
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
                  syncToTulipa(repositionIdx);
                  setRepositionIdx(null);
                }}
                className="pitstop-btn-red flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-black uppercase"
              >
                <Crosshair className="h-4 w-4" />
                <span>Confirmar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Ajuste Manual / Digitar KM e Aferição W (Long-Press 3s no Card Odômetro) */}
      {showOdoAdjustModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ajuste Manual de Odômetro e Fator W"
          onClick={() => setShowOdoAdjustModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 text-[var(--ps-text)] shadow-2xl sm:p-5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-3">
              <div>
                <p className="font-mono text-[10px] font-extrabold tracking-widest text-[var(--ps-amber)] uppercase">
                  Odômetro & Calibração
                </p>
                <h3 className="font-['Barlow_Condensed'] text-2xl font-black uppercase">
                  Digitar KM / Aferir W
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOdoAdjustModal(false)}
                aria-label="Fechar ajuste do odômetro"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-3">
              {/* Digitar KM exato ou Aferir pela marca oficial */}
              <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <label className="block font-mono text-[11px] font-extrabold text-[var(--ps-muted)] uppercase">
                  Quilometragem Desejada / Oficial (KM)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={manualKmInput}
                  onChange={(e) => setManualKmInput(e.target.value)}
                  placeholder="Ex.: 5,420"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-lg font-black text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => applyManualKm(false)}
                    className="pitstop-btn-red min-h-[40px] rounded-xl px-2 text-xs font-black uppercase"
                  >
                    Definir KM
                  </button>
                  <button
                    type="button"
                    onClick={() => applyManualKm(true)}
                    className="pitstop-btn-metal flex min-h-[40px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-extrabold text-[var(--ps-amber)] uppercase"
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    <span>Aferir W</span>
                  </button>
                </div>
              </div>

              {/* Ajuste direto do fator W */}
              <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="font-extrabold text-[var(--ps-muted)] uppercase">
                    Fator de Correção (W)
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
                    className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-base font-black text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={applyManualW}
                    className="pitstop-btn-metal min-h-[40px] rounded-xl px-4 text-xs font-black uppercase"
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

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    resetPartialOdometer();
                    setShowOdoAdjustModal(false);
                  }}
                  className="pitstop-btn-metal min-h-[40px] rounded-xl text-xs font-bold text-[var(--ps-amber)] uppercase"
                >
                  Zerar Parcial
                </button>
                <button
                  type="button"
                  onClick={() => setShowOdoAdjustModal(false)}
                  className="pitstop-btn-metal min-h-[40px] rounded-xl text-xs font-extrabold uppercase"
                >
                  Fechar
                </button>
              </div>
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-xs sm:items-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-white/15 bg-zinc-900 p-4 text-zinc-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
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
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-3">
              <div>
                <p className="mb-1.5 font-mono text-[10px] font-bold text-zinc-400 uppercase">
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
                          : 'border-white/10 bg-white/5 text-zinc-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 font-mono text-[10px] font-bold text-zinc-400 uppercase">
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
                          : 'border-white/10 bg-white/5 text-zinc-300'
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
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 text-xs font-bold text-zinc-200 uppercase hover:bg-white/10"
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

            <div className="mt-4 space-y-4">
              {/* Planilha Ativa & Botão Planilhas */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Planilha & Livro de Bordo
                </p>
                {roadbooks.length > 0 ? (
                  <select
                    aria-label="Selecionar planilha ativa"
                    value={activeRoadbook?.id ?? ''}
                    onChange={(e) => {
                      const found = roadbooks.find((r) => r.id === e.target.value) ?? null;
                      activateRoadbook(found);
                    }}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 py-2 text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                  >
                    {roadbooks.map((rb, idx) => (
                      <option key={rb.id || idx} value={rb.id || ''}>
                        {rb.eventName || rb.fileName} ({rb.tulipas.length} ref.)
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs text-[var(--ps-muted)]">Nenhuma planilha salva ainda.</p>
                )}

                {activeRoadbook?.sourceFormat && (
                  <p className="font-mono text-[11px] text-[var(--ps-muted)]">
                    Formato: {activeRoadbook.sourceFormat}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowMenuDrawer(false);
                    setNbpImportError(null);
                    setShowPlanilhasModal(true);
                  }}
                  className="pitstop-btn-red flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-extrabold uppercase"
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Planilhas (.NBP / Gerenciar)</span>
                </button>
              </div>

              {/* Exibição Navegador / Piloto */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Perfil da Tela
                </p>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCockpitRoleView('navigator');
                      setShowMenuDrawer(false);
                    }}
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
                    onClick={() => {
                      setCockpitRoleView('pilot');
                      setShowMenuDrawer(false);
                    }}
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
              </div>

              {/* Fonte de Sinal GPS / Simulador */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Fonte de Odômetro & Sinal GPS
                </p>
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
                    onClick={() => setDriveMode('simulator')}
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
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 font-mono text-xs text-[var(--ps-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <LocateFixed
                        className={`h-4 w-4 ${
                          gpsError
                            ? 'text-amber-400'
                            : extGps.connected
                              ? 'text-sky-400'
                              : 'text-[var(--ps-emerald)]'
                        }`}
                      />
                      <span>
                        {extGps.connected
                          ? `${extGps.protocol || 'BLE'} ${extGps.measuredHz}Hz`
                          : gpsSourceLabel}
                      </span>
                    </span>
                    {gpsAccuracyM !== null && (
                      <span className="font-bold text-[var(--ps-text)]">±{gpsAccuracyM}m</span>
                    )}
                  </div>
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
              </div>

              {/* Relógio Oficial GPS & Largada */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Relógio Oficial & Largada
                </p>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[var(--ps-emerald)]" />
                    <span className="font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                      {formatClockHhMmSs(effectiveNowMs)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncGpsClock}
                    className="rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2.5 py-1.5 text-[11px] font-extrabold text-[var(--ps-emerald)] uppercase hover:border-[var(--ps-emerald)]"
                  >
                    Sinc. Hora GPS
                  </button>
                </div>

                {gpsSyncFeedback && (
                  <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-400">
                    {gpsSyncFeedback}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowMenuDrawer(false);
                    setShowStartTimeModal(true);
                  }}
                  className="pitstop-btn-metal flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 font-mono text-xs font-bold"
                >
                  <Flag className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>Largada {settings.startTimeStr}</span>
                </button>
              </div>

              {/* Pareamento Bluetooth, GoPro & Alertas */}
              <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                  Conectividade & Alertas
                </p>

                <div className="flex flex-wrap gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-mono text-xs font-bold ${
                      settings.pairing.enabled && pairingPresence.status === 'connected'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                    }`}
                  >
                    <Bluetooth className="h-3.5 w-3.5" />
                    <span>
                      {settings.pairing.enabled
                        ? `${settings.pairing.roomCode} · ${
                            pairingPresence.status === 'connected' ? 'Pareado' : 'Aguardando'
                          }`
                        : 'Pareamento BT desativado'}
                    </span>
                  </span>

                  {goproConnectedCount > 0 && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-mono text-xs font-bold ${
                        goproRecordingCount > 0
                          ? 'border-red-500/40 bg-red-500/15 text-red-400'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span>
                        GoPro{' '}
                        {goproRecordingCount > 0
                          ? `REC (${goproRecordingCount})`
                          : goproConnectedCount}
                      </span>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setVoiceMuted((v) => !v)}
                  className="pitstop-btn-metal flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold uppercase"
                >
                  {voiceMuted ? (
                    <>
                      <VolumeX className="h-4 w-4 text-[var(--ps-muted)]" />
                      <span>Alertas Sonoros Silenciados (Tocar para Ativar)</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-4 w-4 text-[var(--ps-emerald)]" />
                      <span>Alertas Sonoros / Voz Ativados</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};