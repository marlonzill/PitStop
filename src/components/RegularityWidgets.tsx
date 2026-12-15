import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  Check,
  Clock,
  Compass,
  Crosshair,
  Navigation,
  Radio,
  RotateCcw,
} from 'lucide-react';
import type { RoadbookTulipa } from '../types/rally';
import {
  DEFAULT_ODOMETER_SETTINGS,
  DEFAULT_REGRESSIVE_SETTINGS,
  DEFAULT_ROADBOOK_SETTINGS,
  DEFAULT_TNAV_SETTINGS,
  type RegularityLayoutItem,
} from '../utils/regularityLayout';
import type { TulipaMarkup } from '../utils/tulipaMarkings';
import { formatTdnDurationLabel } from '../utils/rallyEngine';
import { DangerSkullsBadge, TulipaDiagram, inferTulipaIconFromRow } from './TulipaDiagram';

export interface RegularityTelemetryLiveState {
  odometerKm: number;
  partialKm: number;
  speedKmh: number;
  currentAvgLabel: string; // Ex.: "D100'" ou "V48"
  currentAvgType: 'D' | 'V' | 'N' | '';
  nextAvgLabel?: string;
  tnavDeltaSec: number | null; // negativo = adiantado (-), positivo = atrasado (+)
  tnavStatusLabel: string;
  regRefMeters: number | null;
  regStageMeters: number | null;
  gpsClockStr: string;
  gpsAccuracyM: number | null;
  hzMode: 'internal_1hz' | 'external_10hz';
  batteryPct: number | null;
  activeRefNumber: number;
  accumulatedIdealKm: number;
  tulipas: RoadbookTulipa[];
  activeTulipaIdx: number;
  tulipaMarkings: Record<number, TulipaMarkup>;
}

export interface RegularityWidgetCallbacks {
  onOdometerLongPressTriggered?: () => void;
  onResetPartial?: () => void;
  onTulipaQuickTap?: (idx: number) => void;
  onTulipaLongPress?: (idx: number) => void;
  onTulipaTripleTap?: (idx: number) => void;
  onSyncToTulipa?: (idx: number) => void;
  onStepOdometerMeters?: (deltaMeters: number) => void;
  onRegStep?: () => void;
}

function formatOdoValue(km: number, hideThirdDecimal: boolean): { main: string; third: string } {
  const safe = Math.max(0, km);
  const str = safe.toFixed(3);
  const dot = str.indexOf('.');
  if (hideThirdDecimal) {
    return { main: safe.toFixed(2), third: '' };
  }
  return {
    main: str.slice(0, dot + 3),
    third: str.slice(dot + 3),
  };
}

function formatPartialValue(
  partialKm: number,
  fmt: '0.001' | '0.01' | '1m' | '10m'
): string {
  const safe = Math.max(0, partialKm);
  if (fmt === '1m') return `${Math.round(safe * 1000)}m`;
  if (fmt === '10m') return `${Math.round(safe * 100) * 10}m`;
  if (fmt === '0.01') return safe.toFixed(2);
  return safe.toFixed(3);
}

function formatTnavValue(
  deltaSec: number | null,
  format: 'tenths' | 'seconds' | 'seconds_decimal' | 'min100'
): string {
  if (deltaSec === null || !Number.isFinite(deltaSec)) return '--.-';
  const sign = deltaSec > 0.004 ? '+' : deltaSec < -0.004 ? '-' : '';
  const abs = Math.abs(deltaSec);
  if (abs >= 3600) {
    const totalSec = Math.floor(abs);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${sign}${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`;
  }
  if (abs >= 60) {
    const totalSec = Math.floor(abs);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${sign}${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`;
  }
  if (format === 'seconds') {
    return `${sign}${Math.round(abs)}s`;
  }
  if (format === 'seconds_decimal') {
    return `${sign}${abs.toFixed(2)}s`;
  }
  if (format === 'min100') {
    const mins = abs / 60;
    return `${sign}${mins.toFixed(2)}'`;
  }
  return `${sign}${abs.toFixed(1)}s`;
}

const FluidAutoScaleMetric: React.FC<{
  measureText: string;
  scale?: number;
  minPx?: number;
  maxPx?: number;
  heightRatio?: number;
  charWidthFactor?: number;
  className?: string;
  children: (fontPx: number) => React.ReactNode;
}> = ({
  measureText,
  scale = 1,
  minPx = 14,
  maxPx = 92,
  heightRatio = 0.78,
  charWidthFactor = 0.62,
  className = '',
  children,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 160, h: 52 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setBoxSize({ w: el.clientWidth, h: el.clientHeight });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const charCount = Math.max(2, measureText.length);
  const minDim = Math.min(boxSize.w, boxSize.h);
  const maxByHeight = boxSize.h * heightRatio;
  const maxByMinDim = Math.max(minDim * 0.62, maxByHeight * 0.72);
  const maxByWidth = (boxSize.w * 0.92) / (charCount * charWidthFactor);
  const idealPx = Math.min(maxByHeight, maxByWidth, Math.max(maxByHeight, maxByMinDim)) * scale;
  const clampedMax = maxPx * Math.max(0.85, scale);
  const computedPx = Math.max(minPx, Math.min(idealPx, clampedMax));

  return (
    <div
      ref={boxRef}
      className={`w-full h-full min-h-0 min-w-0 flex items-center justify-center overflow-hidden ${className}`}
    >
      {children(Math.round(computedPx))}
    </div>
  );
};

const TnavAutoScaleText: React.FC<{
  value: string;
  scale: number;
  className?: string;
}> = ({ value, scale, className = '' }) => (
  <FluidAutoScaleMetric
    measureText={value.length < 4 ? '00.0s' : value}
    scale={scale}
    minPx={14}
    maxPx={88}
    heightRatio={0.82}
    charWidthFactor={0.62}
  >
    {(fontPx) => (
      <div
        className={`font-mono tabular-nums font-black leading-none tracking-tight whitespace-nowrap ${className}`}
        style={{ fontSize: `${fontPx}px` }}
      >
        {value}
      </div>
    )}
  </FluidAutoScaleMetric>
);

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 3 && clean.length !== 6) return false;
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return false;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58;
}

export const RegularityWidgetCard: React.FC<{
  item: RegularityLayoutItem;
  telemetry: RegularityTelemetryLiveState;
  callbacks?: RegularityWidgetCallbacks;
  isEditing?: boolean;
}> = ({ item, telemetry, callbacks, isEditing = false }) => {
  const scale = item.fontScale || 1;
  const [odoPressPct, setOdoPressPct] = useState(0);

  // Hook de long-press 3s no card do Odômetro
  useEffect(() => {
    if (odoPressPct === 0) return;
    if (odoPressPct >= 100) {
      setOdoPressPct(0);
      callbacks?.onOdometerLongPressTriggered?.();
    }
  }, [odoPressPct, callbacks]);

  const startOdoLongPress = () => {
    if (isEditing || item.type !== 'odometer') return;
    const start = Date.now();
    const timer = window.setInterval(() => {
      const pct = Math.min(100, ((Date.now() - start) / 3000) * 100);
      setOdoPressPct(pct);
      if (pct >= 100) {
        window.clearInterval(timer);
      }
    }, 50);
    const stop = () => {
      window.clearInterval(timer);
      setOdoPressPct(0);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  if (item.type === 'odometer') {
    const cfg = { ...DEFAULT_ODOMETER_SETTINGS, ...(item.settings?.odometer || {}) };
    const { main, third } = formatOdoValue(telemetry.odometerKm, cfg.hideThirdDecimal);
    return (
      <div
        onPointerDown={startOdoLongPress}
        className="relative w-full h-full bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col justify-between px-2 sm:px-3 py-1.5 sm:py-2 overflow-hidden select-none"
      >
        {odoPressPct > 0 && (
          <div
            className="absolute top-0 left-0 h-1 bg-amber-400 transition-none"
            style={{ width: `${odoPressPct}%` }}
          />
        )}
        <div className="flex items-center justify-between gap-1 shrink-0">
          <span className="text-[10px] font-bold tracking-wider uppercase text-[var(--text-secondary)] truncate">
            ODÔMETRO
          </span>
          {cfg.showPartial && (
            <button
              type="button"
              onClick={(e) => {
                if (isEditing) return;
                e.stopPropagation();
                callbacks?.onResetPartial?.();
              }}
              className="flex items-center gap-1 text-[10px] sm:text-[11px] font-mono tabular-nums font-bold text-amber-300 px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-color)] shrink-0"
              title="Toque para zerar parcial"
            >
              <span>{formatPartialValue(telemetry.partialKm, cfg.partialFormat)}</span>
              {!isEditing && <RotateCcw className="w-2.5 h-2.5 opacity-75" />}
            </button>
          )}
        </div>
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <FluidAutoScaleMetric
            measureText={`${main}${third}`}
            scale={scale}
            minPx={18}
            maxPx={96}
            heightRatio={0.84}
            charWidthFactor={0.61}
          >
            {(fontPx) => (
              <div
                className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none tracking-tight whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {main}
                {third && (
                  <span
                    className="text-[var(--text-secondary)] font-bold"
                    style={{ fontSize: `${Math.max(12, Math.round(fontPx * 0.64))}px` }}
                  >
                    {third}
                  </span>
                )}
              </div>
            )}
          </FluidAutoScaleMetric>
        </div>
      </div>
    );
  }

  if (item.type === 'tnav') {
    const cfg = { ...DEFAULT_TNAV_SETTINGS, ...(item.settings?.tnav || {}) };
    const d = telemetry.tnavDeltaSec;
    // Janela do Zero (-0.1s a +0.1s por padrão): fundo AMARELO configurável
    // Sinal Negativo (-) = ADIANTADO (Acelere menos) | Sinal Positivo (+) = ATRASADO (Acelere mais)
    const resolvedOnTimeHex =
      !cfg.onTimeBgColor || cfg.onTimeBgColor === 'auto' ? '#FACC15' : cfg.onTimeBgColor;

    let activeHexBg: string | null = resolvedOnTimeHex;
    let statusLabel = 'ZERADO · NO TEMPO';
    let isAlertActive = false;

    if (d !== null && Number.isFinite(d)) {
      const earlyLim = Math.max(0.01, cfg.earlyThresholdSec || 0.1);
      const lateLim = Math.max(0.01, cfg.lateThresholdSec || 0.1);
      if (d < -earlyLim - 0.004) {
        activeHexBg = cfg.earlyBgColor || '#16A34A';
        statusLabel = 'ADIANTADO · ACELERE MENOS';
        isAlertActive = true;
      } else if (d > lateLim + 0.004) {
        activeHexBg = cfg.lateBgColor || '#DC2626';
        statusLabel = 'ATRASADO · ACELERE MAIS';
        isAlertActive = true;
      }
    } else {
      activeHexBg = null;
    }

    const useDarkTextOnHex = activeHexBg ? isLightHexColor(activeHexBg) : false;
    const headerLabelColor = activeHexBg
      ? useDarkTextOnHex
        ? 'text-zinc-900/85'
        : 'text-white/85'
      : 'text-[var(--text-secondary)]';
    const statusLabelColor = activeHexBg
      ? useDarkTextOnHex
        ? 'text-zinc-950'
        : 'text-white'
      : 'text-amber-300';
    const valueColorClass = isAlertActive
      ? useDarkTextOnHex
        ? 'text-zinc-950'
        : 'text-white'
      : activeHexBg
        ? useDarkTextOnHex
          ? 'text-zinc-950'
          : 'text-amber-300'
        : 'text-amber-300';

    // Barra bidirecional: Adiantado (-) do centro para ESQUERDA | Atrasado (+) do centro para DIREITA
    const maxScaleSec = Math.max(1, cfg.barMaxSec || 10);
    const hasDelta = d !== null && Number.isFinite(d);
    const absSec = hasDelta ? Math.abs(d as number) : 0;
    const fillHalfPct = hasDelta ? Math.min(50, (absSec / maxScaleSec) * 50) : 0;
    const isEarlyBar = hasDelta && (d as number) < -0.004;
    const isLateBar = hasDelta && (d as number) > 0.004;
    const activeBarColor = isEarlyBar
      ? cfg.earlyBarColor || '#10B981'
      : cfg.lateBarColor || '#EF4444';

    return (
      <div
        className={`w-full h-full border border-[var(--border-color)] flex flex-col justify-between px-2 sm:px-3 py-1.5 sm:py-2 overflow-hidden select-none transition-colors duration-150 ${
          activeHexBg ? '' : 'bg-[var(--bg-card)]'
        }`}
        style={activeHexBg ? { backgroundColor: activeHexBg } : undefined}
      >
        <div className="flex items-center justify-between gap-1 shrink-0">
          <span className={`text-[10px] font-bold tracking-wider uppercase ${headerLabelColor}`}>
            T.NAV
          </span>
          <span className={`text-[10px] font-extrabold uppercase tracking-tight truncate ${statusLabelColor}`}>
            {d === null ? telemetry.tnavStatusLabel : statusLabel}
          </span>
        </div>
        <div className="flex-1 flex items-center justify-center min-h-0 px-0.5">
          <TnavAutoScaleText
            value={formatTnavValue(d, cfg.format)}
            scale={scale}
            className={valueColorClass}
          />
        </div>
        {cfg.showBar && (
          <div className="w-full space-y-0.5 shrink-0">
            <div
              className={`w-full h-2.5 rounded-full relative overflow-hidden border ${
                activeHexBg && useDarkTextOnHex
                  ? 'bg-zinc-950/20 border-zinc-950/30'
                  : activeHexBg && !useDarkTextOnHex
                    ? 'bg-black/45 border-white/25'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-color)]'
              }`}
            >
              {/* Marcador central fixo 0.0s */}
              <div
                className={`absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 z-10 ${
                  activeHexBg && useDarkTextOnHex
                    ? 'bg-zinc-950'
                    : activeHexBg && !useDarkTextOnHex
                      ? 'bg-amber-300'
                      : 'bg-[var(--text-primary)]'
                }`}
              />
              {/* Preenchimento dinâmico: Adiantado (-) para esquerda | Atrasado (+) para direita */}
              {hasDelta && (isEarlyBar || isLateBar) && fillHalfPct > 0.5 && (
                <div
                  className="absolute top-0 bottom-0 transition-all duration-75"
                  style={{
                    backgroundColor: activeBarColor,
                    left: isEarlyBar ? `${50 - fillHalfPct}%` : '50%',
                    width: `${Math.max(2, fillHalfPct)}%`,
                    borderTopLeftRadius: isEarlyBar ? '9999px' : '0',
                    borderBottomLeftRadius: isEarlyBar ? '9999px' : '0',
                    borderTopRightRadius: isLateBar ? '9999px' : '0',
                    borderBottomRightRadius: isLateBar ? '9999px' : '0',
                  }}
                />
              )}
            </div>
            <div
              className={`flex items-center justify-between text-[8px] font-mono tabular-nums font-bold leading-none ${headerLabelColor}`}
            >
              <span>-{maxScaleSec}s</span>
              <span>0.0s</span>
              <span>+{maxScaleSec}s</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (item.type === 'reg_ref' || item.type === 'reg_stage') {
    const cfg = { ...DEFAULT_REGRESSIVE_SETTINGS, ...(item.settings?.regressive || {}) };
    const isRef = item.type === 'reg_ref';
    const rawM = isRef ? telemetry.regRefMeters : telemetry.regStageMeters;
    const displayVal =
      rawM === null
        ? '---'
        : cfg.unit === '10m'
          ? `${Math.max(0, Math.round(rawM / 10) * 10)}`
          : `${Math.max(0, Math.round(rawM))}`;
    const progress50 =
      rawM !== null && rawM <= 50 ? Math.max(0, Math.min(100, ((50 - rawM) / 50) * 100)) : 0;

    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[10px] font-bold tracking-wider uppercase text-[var(--text-secondary)] truncate shrink-0">
          {isRef ? 'REG REF' : 'REG TRECHO'}
        </span>
        <div className="flex-1 flex items-center justify-center min-h-0">
          <FluidAutoScaleMetric
            measureText={`${displayVal}m`}
            scale={scale}
            minPx={16}
            maxPx={72}
            heightRatio={0.82}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {displayVal}
                <span
                  className="text-[var(--text-secondary)] font-bold ml-0.5"
                  style={{ fontSize: `${Math.max(10, Math.round(fontPx * 0.4))}px` }}
                >
                  m
                </span>
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
        {cfg.showProgressBar && (
          <div className="w-full h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden shrink-0">
            <div
              className="h-full bg-amber-400 transition-all duration-75"
              style={{ width: `${progress50}%` }}
            />
          </div>
        )}
      </div>
    );
  }

  if (item.type === 'current_avg') {
    const label = telemetry.currentAvgLabel || '--';
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border-2 border-amber-400 flex flex-col justify-between px-2 py-1.5 overflow-hidden select-none">
        <div className="flex items-center justify-between gap-1 shrink-0">
          <span className="text-[10px] font-extrabold tracking-wider uppercase text-amber-300">
            ATUAL
          </span>
          {telemetry.nextAvgLabel && (
            <span className="text-[10px] font-mono text-[var(--text-secondary)] truncate">
              Pr:{telemetry.nextAvgLabel}
            </span>
          )}
        </div>
        <div className="flex-1 flex items-center justify-center min-h-0">
          <FluidAutoScaleMetric
            measureText={label.length < 3 ? 'V88' : label}
            scale={scale}
            minPx={16}
            maxPx={72}
            heightRatio={0.82}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-amber-300 leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {label}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
        <div className="text-[10px] text-center font-bold uppercase text-[var(--text-secondary)] shrink-0">
          PMM
        </div>
      </div>
    );
  }

  if (item.type === 'speed') {
    const speedStr = `${Math.round(telemetry.speedKmh)}`;
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[10px] font-bold tracking-wider uppercase text-[var(--text-secondary)] shrink-0 truncate">
          VELOCIDADE
        </span>
        <div className="flex-1 flex items-center justify-center min-h-0">
          <FluidAutoScaleMetric
            measureText={speedStr.length < 2 ? '88' : speedStr}
            scale={scale}
            minPx={18}
            maxPx={82}
            heightRatio={0.84}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {speedStr}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
        <span className="text-[10px] font-bold text-center text-[var(--text-secondary)] uppercase shrink-0">
          km/h
        </span>
      </div>
    );
  }

  if (item.type === 'gps_clock') {
    const val = telemetry.gpsClockStr || '--:--:--';
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between items-center px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1 shrink-0 truncate max-w-full">
          <Clock className="w-3 h-3 shrink-0" /> RELÓGIO GPS
        </span>
        <div className="flex-1 w-full min-h-0 flex items-center justify-center">
          <FluidAutoScaleMetric
            measureText={val}
            scale={scale}
            minPx={13}
            maxPx={54}
            heightRatio={0.78}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {val}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
      </div>
    );
  }

  if (item.type === 'gps_accuracy') {
    const val = telemetry.gpsAccuracyM !== null ? `±${telemetry.gpsAccuracyM.toFixed(1)}m` : '--';
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between items-center px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1 shrink-0 truncate max-w-full">
          <Radio className="w-3 h-3 text-emerald-400 shrink-0" />
          {telemetry.hzMode === 'external_10hz' ? '10 Hz EXT' : 'GPS 1 Hz'}
        </span>
        <div className="flex-1 w-full min-h-0 flex items-center justify-center">
          <FluidAutoScaleMetric
            measureText={val.length < 4 ? '±9.9m' : val}
            scale={scale}
            minPx={13}
            maxPx={52}
            heightRatio={0.78}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-emerald-400 leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {val}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
      </div>
    );
  }

  if (item.type === 'battery') {
    const val = telemetry.batteryPct !== null ? `${telemetry.batteryPct}%` : 'OK';
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between items-center px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1 shrink-0 truncate max-w-full">
          <Battery className="w-3 h-3 text-amber-300 shrink-0" /> BATERIA
        </span>
        <div className="flex-1 w-full min-h-0 flex items-center justify-center">
          <FluidAutoScaleMetric
            measureText={val.length < 3 ? '100%' : val}
            scale={scale}
            minPx={13}
            maxPx={52}
            heightRatio={0.78}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {val}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
      </div>
    );
  }

  if (item.type === 'ref_number') {
    const val = `#${telemetry.activeRefNumber}`;
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between items-center px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1 shrink-0 truncate max-w-full">
          <Navigation className="w-3 h-3 shrink-0" /> REF Nº
        </span>
        <div className="flex-1 w-full min-h-0 flex items-center justify-center">
          <FluidAutoScaleMetric
            measureText={val.length < 3 ? '#99' : val}
            scale={scale}
            minPx={14}
            maxPx={60}
            heightRatio={0.8}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-amber-300 leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {val}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
      </div>
    );
  }

  if (item.type === 'accumulated_km') {
    const val = `${telemetry.accumulatedIdealKm.toFixed(2)} km`;
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between items-center px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1 shrink-0 truncate max-w-full">
          <Compass className="w-3 h-3 shrink-0" /> KM ACUM.
        </span>
        <div className="flex-1 w-full min-h-0 flex items-center justify-center">
          <FluidAutoScaleMetric
            measureText={val}
            scale={scale}
            minPx={13}
            maxPx={50}
            heightRatio={0.78}
            charWidthFactor={0.62}
          >
            {(fontPx) => (
              <span
                className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none whitespace-nowrap"
                style={{ fontSize: `${fontPx}px` }}
              >
                {val}
              </span>
            )}
          </FluidAutoScaleMetric>
        </div>
      </div>
    );
  }

  if (item.type === 'action_bar') {
    const labelPx = Math.max(12, Math.min(24, Math.round(16 * scale)));
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] p-1 grid grid-cols-3 gap-1.5 font-mono select-none">
        <button
          type="button"
          onClick={(e) => {
            if (isEditing) return;
            e.stopPropagation();
            callbacks?.onStepOdometerMeters?.(-1);
          }}
          className="h-full min-h-[40px] rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:opacity-90 font-black text-[var(--text-primary)] active:scale-95 flex items-center justify-center"
          style={{ fontSize: `${labelPx}px` }}
        >
          -1
        </button>
        <button
          type="button"
          onClick={(e) => {
            if (isEditing) return;
            e.stopPropagation();
            callbacks?.onRegStep?.();
          }}
          className="h-full min-h-[40px] rounded-lg border border-amber-400/50 bg-amber-400/15 hover:bg-amber-400/25 font-black tracking-wider text-amber-300 uppercase active:scale-95 flex items-center justify-center"
          style={{ fontSize: `${Math.max(11, labelPx - 1)}px` }}
        >
          REG
        </button>
        <button
          type="button"
          onClick={(e) => {
            if (isEditing) return;
            e.stopPropagation();
            callbacks?.onStepOdometerMeters?.(1);
          }}
          className="h-full min-h-[40px] rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:opacity-90 font-black text-[var(--text-primary)] active:scale-95 flex items-center justify-center"
          style={{ fontSize: `${labelPx}px` }}
        >
          +1
        </button>
      </div>
    );
  }

  // Digital Roadbook ('roadbook')
  const rbCfg = { ...DEFAULT_ROADBOOK_SETTINGS, ...(item.settings?.roadbook || {}) };
  return (
    <DigitalRoadbookWidget
      item={item}
      telemetry={telemetry}
      rbCfg={rbCfg}
      callbacks={callbacks}
      isEditing={isEditing}
    />
  );
};

function getRegimeBadgeStyle(type: RoadbookTulipa['type']): string {
  if (type === 'N') return 'bg-red-600 text-white border-red-400';
  if (type === 'D') return 'bg-sky-600 text-white border-sky-400';
  return 'bg-emerald-600 text-white border-emerald-400';
}

const DigitalRoadbookWidget: React.FC<{
  item: RegularityLayoutItem;
  telemetry: RegularityTelemetryLiveState;
  rbCfg: Required<typeof DEFAULT_ROADBOOK_SETTINGS>;
  callbacks?: RegularityWidgetCallbacks;
  isEditing: boolean;
}> = ({ item, telemetry, rbCfg, callbacks, isEditing }) => {
  const { tulipas, activeTulipaIdx, tulipaMarkings } = telemetry;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollListRef = useRef<HTMLDivElement | null>(null);
  const rowElemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const manualBrowseUntilRef = useRef<number>(0);

  const [containerWidth, setContainerWidth] = useState(380);
  const [holdingIdx, setHoldingIdx] = useState<number | null>(null);
  const [holdPct, setHoldPct] = useState(0);
  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);
  const [scrolledAway, setScrolledAway] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-scroll suave para a referência ativa (respeitando navegação livre do usuário)
  useEffect(() => {
    if (Date.now() < manualBrowseUntilRef.current) return;
    const el = rowElemRefs.current.get(activeTulipaIdx);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setScrolledAway(false);
    }
  }, [activeTulipaIdx]);

  const scrollBackToActive = () => {
    manualBrowseUntilRef.current = 0;
    setSelectedRowIdx(null);
    setScrolledAway(false);
    const el = rowElemRefs.current.get(activeTulipaIdx);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleRowPointerDown = (realIdx: number) => {
    if (isEditing) return;
    const startMs = Date.now();
    let moved = false;
    setHoldingIdx(realIdx);
    setHoldPct(0);

    const interval = window.setInterval(() => {
      if (moved) return;
      const pct = Math.min(100, ((Date.now() - startMs) / 2800) * 100);
      setHoldPct(pct);
      if (pct >= 100) {
        window.clearInterval(interval);
        setHoldingIdx(null);
        setHoldPct(0);
        callbacks?.onTulipaLongPress?.(realIdx);
      }
    }, 50);

    const cleanup = () => {
      window.clearInterval(interval);
      setHoldingIdx(null);
      setHoldPct(0);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointercancel', cleanup);
    };
    const onMove = () => {
      moved = true;
      cleanup();
    };
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleRowClick = (realIdx: number) => {
    if (isEditing) return;
    manualBrowseUntilRef.current = Date.now() + 8000;
    setSelectedRowIdx((prev) => (prev === realIdx ? null : realIdx));
  };

  const handleConfirmSyncHere = (realIdx: number) => {
    manualBrowseUntilRef.current = 0;
    setSelectedRowIdx(null);
    setScrolledAway(false);
    if (callbacks?.onSyncToTulipa) {
      callbacks.onSyncToTulipa(realIdx);
    } else if (callbacks?.onTulipaTripleTap) {
      callbacks.onTulipaTripleTap(realIdx);
    } else {
      callbacks?.onTulipaQuickTap?.(realIdx);
    }
  };

  if (tulipas.length === 0) {
    return (
      <div className="w-full h-full bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col items-center justify-center p-4 text-center">
        <p className="text-sm font-bold text-[var(--text-primary)]">Nenhuma planilha carregada</p>
        <p className="text-xs text-[var(--text-secondary)] mt-1">
          Abra o menu para importar .NBP/.TXT ou selecione um evento.
        </p>
      </div>
    );
  }

  const widthFactor = Math.max(0.88, Math.min(1.42, containerWidth / 370));
  const baseTulipaPx = Math.round(68 * widthFactor * ((rbCfg.tulipaScalePct || 100) / 100));
  const baseFontPx = Math.round(13.5 * Math.min(1.25, widthFactor));
  const obsAboveMinH = Math.max(24, Math.min(84, rbCfg.obsAboveHeightPx ?? 36));

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col overflow-hidden"
    >
      {/* Botão flutuante para retornar imediatamente à referência ativa */}
      {(scrolledAway || selectedRowIdx !== null) && !isEditing && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            scrollBackToActive();
          }}
          className="absolute bottom-2 right-2 z-20 min-h-[36px] px-3 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[11px] font-black uppercase shadow-xl border border-zinc-950/30 flex items-center gap-1"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>Voltar #{tulipas[activeTulipaIdx]?.tulipa ?? activeTulipaIdx + 1}</span>
        </button>
      )}

      <div
        ref={scrollListRef}
        onScroll={() => {
          manualBrowseUntilRef.current = Date.now() + 8000;
          setScrolledAway(true);
        }}
        className="flex-1 overflow-y-auto divide-y divide-[var(--border-color)]"
      >
        {tulipas.map((row, realIdx) => {
          const isPast = realIdx < activeTulipaIdx;
          const isActive = realIdx === activeTulipaIdx;
          const isSelected = selectedRowIdx === realIdx;
          const marking = tulipaMarkings[row.tulipa];
          const rowScale = isPast
            ? Math.max(0.75, rbCfg.prevScalePct / 100)
            : isActive
              ? 1
              : Math.max(0.82, rbCfg.nextScalePct / 100);
          const tulipaPx = Math.max(
            48,
            Math.min(116, Math.round(baseTulipaPx * (isActive ? 1.05 : rowScale)))
          );
          const kmToDisplay = row.displayKm ?? row.totalKm;
          const regimeLabel =
            row.type === 'N'
              ? row.tdnMs && row.tdnMs > 0
                ? `N ${formatTdnDurationLabel(row.tdnMs)}`
                : 'NEUTRO'
              : row.type === 'D' && row.tdnMs && row.tdnMs > 0
                ? `D ${formatTdnDurationLabel(row.tdnMs)}`
                : `${row.type || 'V'}${row.avgSpeedKmh ? Math.round(row.avgSpeedKmh) : ''}`;

          return (
            <div
              key={`${row.tulipa}-${realIdx}`}
              ref={(el) => {
                if (el) rowElemRefs.current.set(realIdx, el);
                else rowElemRefs.current.delete(realIdx);
              }}
              onPointerDown={() => handleRowPointerDown(realIdx)}
              onClick={() => handleRowClick(realIdx)}
              className={`relative px-2 py-1.5 sm:px-2.5 sm:py-2 transition-colors select-none cursor-pointer ${
                isActive
                  ? 'bg-amber-400/20 border-l-4 border-l-amber-400'
                  : isSelected
                    ? 'bg-sky-500/15 border-l-4 border-l-sky-400'
                    : isPast
                      ? 'bg-[var(--bg-app)]/70 opacity-60'
                      : 'bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)]'
              }`}
              style={{
                fontSize: `${Math.round(baseFontPx * (isActive ? 1 : rowScale) * (item.fontScale || 1))}px`,
              }}
            >
              {holdingIdx === realIdx && holdPct > 0 && (
                <div
                  className="absolute top-0 left-0 h-1 bg-rose-500 z-10"
                  style={{ width: `${holdPct}%` }}
                />
              )}

              {/* Modo 1: Observação Acima (altura configurável em px — maximiza KM + Tulipa no retrato) */}
              {rbCfg.obsPlacement === 'above' && (
                <div
                  className="mb-1 px-2 py-1 rounded-md bg-[var(--bg-elevated)]/85 border border-[var(--border-color)] flex items-center justify-between gap-2 overflow-hidden"
                  style={{ minHeight: `${obsAboveMinH}px` }}
                >
                  <span className="text-[0.9em] font-bold text-amber-300 leading-tight line-clamp-2">
                    {row.notes || `Referência #${row.tulipa}`}
                  </span>
                  {(row.dangerLevel || 0) > 0 && (
                    <span className="shrink-0 flex items-center gap-0.5 text-rose-400 font-black text-xs">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {'!'.repeat(row.dangerLevel || 1)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2 sm:gap-2.5">
                {/* Bloco Esquerdo Compacto: KM Total + Parcial + Regime V/D/N + 0.000/AFER + ! + Trecho + Tempo Ideal */}
                <div className="shrink-0 min-w-[78px] sm:min-w-[92px] flex flex-col items-start justify-center">
                  <div className="flex items-center gap-1 leading-none">
                    <span className="font-mono tabular-nums font-black text-[1.28em] text-[var(--text-primary)] tracking-tight">
                      {kmToDisplay.toFixed(3)}
                    </span>
                    {isPast && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </div>

                  {rbCfg.showPartialOnRow && (
                    <span className="font-mono tabular-nums font-bold text-[0.78em] text-[var(--text-secondary)] leading-tight mt-0.5">
                      +{row.interKm.toFixed(2)} km
                    </span>
                  )}

                  <div className="flex flex-wrap items-center gap-1 mt-1">
                    <span
                      className={`px-1.5 py-0.5 rounded border font-mono text-[0.72em] font-black leading-none whitespace-nowrap ${getRegimeBadgeStyle(
                        row.type
                      )}`}
                    >
                      {regimeLabel} · T{row.section ?? 1}
                    </span>
                    {row.resetsOdometer && (
                      <span className="px-1 py-0.5 rounded bg-zinc-950 text-white border border-amber-400/70 font-mono text-[0.68em] font-black leading-none">
                        0.000
                      </span>
                    )}
                    {row.isCalibrationMark && (
                      <span className="px-1 py-0.5 rounded bg-zinc-950 text-amber-300 border border-amber-400/70 font-mono text-[0.68em] font-black leading-none">
                        AFER
                      </span>
                    )}
                    {(row.dangerLevel || 0) > 0 && rbCfg.obsPlacement !== 'above' && (
                      <DangerSkullsBadge level={row.dangerLevel} size={12} />
                    )}
                  </div>

                  {rbCfg.showIdealTimeOnRow && (
                    <span className="font-mono tabular-nums font-bold text-[0.76em] text-amber-300/95 leading-tight mt-0.5 whitespace-nowrap">
                      {row.idealTimeStr}
                    </span>
                  )}
                </div>

                {/* Bloco Central: Desenho da Tulipa Grande sobre fundo branco + Nº sobreposto no canto inferior direito */}
                <div className="relative shrink-0 rounded-lg border-2 border-zinc-400/75 bg-white p-0.5 flex items-center justify-center shadow-sm">
                  {row.imageDataUrl ? (
                    <img
                      src={row.imageDataUrl}
                      alt={`Tulipa ${row.tulipa}`}
                      style={{ width: `${tulipaPx}px`, height: `${tulipaPx}px` }}
                      className="object-contain"
                    />
                  ) : (
                    <TulipaDiagram
                      icon={inferTulipaIconFromRow(row)}
                      customSvg={row.customTulipaSvg}
                      composition={row.tulipaComposition}
                      size={tulipaPx}
                    />
                  )}
                  {rbCfg.showRefNumberOnRow && (
                    <span className="absolute bottom-0.5 right-0.5 px-1.5 py-0.5 rounded bg-zinc-950/90 text-white font-mono text-[10px] font-black leading-none border border-white/25">
                      #{row.tulipa}
                    </span>
                  )}
                </div>

                {/* Modo 2: Observação Ao Lado (largura configurável % — ideal p/ tablet/paisagem) */}
                {rbCfg.obsPlacement === 'side' && (
                  <div
                    className="min-w-0 flex-1 flex flex-col justify-center"
                    style={{ flexBasis: `${rbCfg.obsWidthPct}%` }}
                  >
                    <div className="font-bold text-[0.92em] text-[var(--text-primary)] leading-snug line-clamp-3">
                      {row.notes || `Referência #${row.tulipa}`}
                    </div>
                  </div>
                )}

                {/* Modo 3: Ocultar observações -> deixa espaço livre ou exibe botão Estou Aqui quando selecionado */}
                {rbCfg.obsPlacement === 'none' && <div className="flex-1 min-w-0" />}
              </div>

              {marking && marking.noteText && (
                <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-[11px] font-semibold text-rose-300">
                  {marking.noteText}
                </div>
              )}

              {/* Ação 1-toque ao selecionar qualquer linha da planilha: "Estou Aqui (Sincronizar nesta Referência)" */}
              {isSelected && !isEditing && (
                <div className="mt-2 pt-1.5 border-t border-[var(--border-color)] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleConfirmSyncHere(realIdx);
                    }}
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase flex items-center justify-center gap-1.5 shadow"
                  >
                    <Crosshair className="w-4 h-4" />
                    <span>Estou Aqui (Sincronizar na #{row.tulipa})</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      callbacks?.onTulipaQuickTap?.(realIdx);
                    }}
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] uppercase"
                  >
                    Opções
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
