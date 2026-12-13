import React, { useEffect, useRef, useState } from 'react';
import {
  Battery,
  Check,
  Clock,
  Compass,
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
import { DangerSkullsBadge, TulipaDiagram, inferTulipaIconFromRow } from './TulipaDiagram';

export interface RegularityTelemetryLiveState {
  odometerKm: number;
  partialKm: number;
  speedKmh: number;
  currentAvgLabel: string; // Ex.: "D100'" ou "V48"
  currentAvgType: 'D' | 'V' | 'N' | '';
  nextAvgLabel?: string;
  tnavDeltaSec: number | null; // negativo = adiantado, positivo = atrasado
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
  // 'tenths' -> décimos de segundo ou segundos com 1 casa
  return `${sign}${abs.toFixed(1)}s`;
}

const TnavAutoScaleText: React.FC<{
  value: string;
  scale: number;
  className?: string;
}> = ({ value, scale, className = '' }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 180, h: 52 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      setBoxSize({ w: el.clientWidth || 180, h: el.clientHeight || 52 });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const charCount = Math.max(4, value.length);
  const maxByHeight = boxSize.h * 0.78;
  const maxByWidth = (boxSize.w * 0.92) / (charCount * 0.62);
  const computedPx = Math.max(14, Math.min(maxByHeight, maxByWidth, 42 * scale));

  return (
    <div ref={boxRef} className="w-full h-full flex items-center justify-center overflow-hidden">
      <div
        className={`font-mono tabular-nums font-black leading-none tracking-tight whitespace-nowrap ${className}`}
        style={{ fontSize: `${Math.round(computedPx)}px` }}
      >
        {value}
      </div>
    </div>
  );
};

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
  return lum > 0.62;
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
        className="relative w-full h-full bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col justify-between px-2.5 py-2 overflow-hidden select-none"
      >
        {odoPressPct > 0 && (
          <div
            className="absolute top-0 left-0 h-1 bg-amber-400 transition-none"
            style={{ width: `${odoPressPct}%` }}
          />
        )}
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] font-bold tracking-wider uppercase text-[var(--text-secondary)]">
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
              className="flex items-center gap-1 text-[11px] font-mono tabular-nums font-bold text-amber-300 px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-color)]"
              title="Toque para zerar parcial"
            >
              <span>{formatPartialValue(telemetry.partialKm, cfg.partialFormat)}</span>
              {!isEditing && <RotateCcw className="w-2.5 h-2.5 opacity-75" />}
            </button>
          )}
        </div>
        <div className="flex-1 flex items-center justify-center min-h-0">
          <div
            className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none tracking-tight"
            style={{ fontSize: `${Math.round(38 * scale)}px` }}
          >
            {main}
            {third && (
              <span
                className="text-[var(--text-secondary)] font-bold"
                style={{ fontSize: `${Math.round(24 * scale)}px` }}
              >
                {third}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (item.type === 'tnav') {
    const cfg = { ...DEFAULT_TNAV_SETTINGS, ...(item.settings?.tnav || {}) };
    const d = telemetry.tnavDeltaSec;
    const isCustomOnTimeBg =
      Boolean(cfg.onTimeBgColor) &&
      cfg.onTimeBgColor !== 'auto' &&
      cfg.onTimeBgColor.toUpperCase() !== '#090A0D';

    let activeHexBg: string | null = isCustomOnTimeBg ? cfg.onTimeBgColor : null;
    let statusLabel = 'NO TEMPO';
    let isAlertActive = false;

    if (d !== null && Number.isFinite(d)) {
      if (d <= -cfg.earlyThresholdSec) {
        activeHexBg = cfg.earlyBgColor;
        statusLabel = 'ADIANTADO · SEGURE';
        isAlertActive = true;
      } else if (d >= cfg.lateThresholdSec) {
        activeHexBg = cfg.lateBgColor;
        statusLabel = 'ATRASADO · ACELERE';
        isAlertActive = true;
      }
    }

    const useDarkTextOnHex = activeHexBg ? isLightHexColor(activeHexBg) : false;
    const headerLabelColor = activeHexBg
      ? useDarkTextOnHex
        ? 'text-zinc-900/80'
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
        className={`w-full h-full border border-[var(--border-color)] flex flex-col justify-between px-2.5 py-2 overflow-hidden select-none transition-colors duration-150 ${
          activeHexBg ? '' : 'bg-[var(--bg-card)]'
        }`}
        style={activeHexBg ? { backgroundColor: activeHexBg } : undefined}
      >
        <div className="flex items-center justify-between gap-1">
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
          <div className="w-full space-y-0.5">
            <div
              className={`w-full h-2.5 rounded-full relative overflow-hidden border ${
                activeHexBg && !useDarkTextOnHex
                  ? 'bg-black/45 border-white/25'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-color)]'
              }`}
            >
              {/* Marcador central fixo 0.0s */}
              <div
                className={`absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 z-10 ${
                  activeHexBg && !useDarkTextOnHex ? 'bg-amber-300' : 'bg-[var(--text-primary)]'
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
        <span className="text-[10px] font-bold tracking-wider uppercase text-[var(--text-secondary)] truncate">
          {isRef ? 'REG REF' : 'REG TRECHO'}
        </span>
        <div className="flex-1 flex items-center justify-center min-h-0">
          <span
            className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none"
            style={{ fontSize: `${Math.round(30 * scale)}px` }}
          >
            {displayVal}
            <span className="text-xs text-[var(--text-secondary)] font-bold ml-0.5">m</span>
          </span>
        </div>
        {cfg.showProgressBar && (
          <div className="w-full h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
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
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border-2 border-amber-400 flex flex-col justify-between px-2 py-1.5 overflow-hidden select-none">
        <div className="flex items-center justify-between">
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
          <span
            className="font-mono tabular-nums font-black text-amber-300 leading-none"
            style={{ fontSize: `${Math.round(30 * scale)}px` }}
          >
            {telemetry.currentAvgLabel || '--'}
          </span>
        </div>
        <div className="text-[10px] text-center font-bold uppercase text-[var(--text-secondary)]">
          PMM
        </div>
      </div>
    );
  }

  if (item.type === 'speed') {
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-between px-2 py-1.5 overflow-hidden select-none">
        <span className="text-[10px] font-bold tracking-wider uppercase text-[var(--text-secondary)]">
          VELOCIDADE
        </span>
        <div className="flex-1 flex items-center justify-center min-h-0">
          <span
            className="font-mono tabular-nums font-black text-[var(--text-primary)] leading-none"
            style={{ fontSize: `${Math.round(32 * scale)}px` }}
          >
            {Math.round(telemetry.speedKmh)}
          </span>
        </div>
        <span className="text-[10px] font-bold text-center text-[var(--text-secondary)] uppercase">
          km/h
        </span>
      </div>
    );
  }

  if (item.type === 'gps_clock') {
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-center items-center px-2 py-1 select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
          <Clock className="w-3 h-3" /> RELÓGIO GPS
        </span>
        <span
          className="font-mono tabular-nums font-black text-[var(--text-primary)]"
          style={{ fontSize: `${Math.round(20 * scale)}px` }}
        >
          {telemetry.gpsClockStr || '--:--:--'}
        </span>
      </div>
    );
  }

  if (item.type === 'gps_accuracy') {
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-center items-center px-2 py-1 select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
          <Radio className="w-3 h-3 text-emerald-400" />
          {telemetry.hzMode === 'external_10hz' ? '10 Hz EXT' : 'GPS 1 Hz'}
        </span>
        <span
          className="font-mono tabular-nums font-black text-emerald-400"
          style={{ fontSize: `${Math.round(18 * scale)}px` }}
        >
          {telemetry.gpsAccuracyM !== null ? `±${telemetry.gpsAccuracyM.toFixed(1)}m` : '--'}
        </span>
      </div>
    );
  }

  if (item.type === 'battery') {
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-center items-center px-2 py-1 select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
          <Battery className="w-3 h-3 text-amber-300" /> BATERIA
        </span>
        <span
          className="font-mono tabular-nums font-black text-[var(--text-primary)]"
          style={{ fontSize: `${Math.round(18 * scale)}px` }}
        >
          {telemetry.batteryPct !== null ? `${telemetry.batteryPct}%` : 'OK'}
        </span>
      </div>
    );
  }

  if (item.type === 'ref_number') {
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-center items-center px-2 py-1 select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
          <Navigation className="w-3 h-3" /> REF Nº
        </span>
        <span
          className="font-mono tabular-nums font-black text-amber-300"
          style={{ fontSize: `${Math.round(22 * scale)}px` }}
        >
          #{telemetry.activeRefNumber}
        </span>
      </div>
    );
  }

  if (item.type === 'accumulated_km') {
    return (
      <div className="w-full h-full bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-col justify-center items-center px-2 py-1 select-none">
        <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
          <Compass className="w-3 h-3" /> KM ACUM.
        </span>
        <span
          className="font-mono tabular-nums font-black text-[var(--text-primary)]"
          style={{ fontSize: `${Math.round(18 * scale)}px` }}
        >
          {telemetry.accumulatedIdealKm.toFixed(2)} km
        </span>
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

const DigitalRoadbookWidget: React.FC<{
  item: RegularityLayoutItem;
  telemetry: RegularityTelemetryLiveState;
  rbCfg: Required<typeof DEFAULT_ROADBOOK_SETTINGS>;
  callbacks?: RegularityWidgetCallbacks;
  isEditing: boolean;
}> = ({ item, telemetry, rbCfg, callbacks, isEditing }) => {
  const { tulipas, activeTulipaIdx, tulipaMarkings } = telemetry;
  const startIdx = Math.max(0, activeTulipaIdx - rbCfg.prevVisibleCount);
  const nextCount = Math.max(1, Math.min(4, rbCfg.nextVisibleCount ?? 3));
  const visibleRows = tulipas.slice(startIdx, activeTulipaIdx + 1 + nextCount);
  const [holdingIdx, setHoldingIdx] = useState<number | null>(null);
  const [holdPct, setHoldPct] = useState(0);
  const [tapTracker, setTapTracker] = useState<{ idx: number; count: number; lastMs: number }>({
    idx: -1,
    count: 0,
    lastMs: 0,
  });

  const handleRowPointerDown = (realIdx: number) => {
    if (isEditing) return;
    const startMs = Date.now();
    let moved = false;
    setHoldingIdx(realIdx);
    setHoldPct(0);

    const interval = window.setInterval(() => {
      if (moved) return;
      const pct = Math.min(100, ((Date.now() - startMs) / 3500) * 100);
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
    const now = Date.now();
    if (tapTracker.idx === realIdx && now - tapTracker.lastMs < 480) {
      const nextCount = tapTracker.count + 1;
      if (nextCount >= 3) {
        setTapTracker({ idx: -1, count: 0, lastMs: 0 });
        callbacks?.onTulipaTripleTap?.(realIdx);
        return;
      }
      setTapTracker({ idx: realIdx, count: nextCount, lastMs: now });
    } else {
      setTapTracker({ idx: realIdx, count: 1, lastMs: now });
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

  const baseTulipaPx = Math.round(54 * ((rbCfg.tulipaScalePct || 100) / 100));

  return (
    <div className="w-full h-full bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-color)]">
        {visibleRows.map((row, offset) => {
          const realIdx = startIdx + offset;
          const isPast = realIdx < activeTulipaIdx;
          const isActive = realIdx === activeTulipaIdx;
          const marking = tulipaMarkings[row.tulipa];
          const rowScale = isPast
            ? rbCfg.prevScalePct / 100
            : isActive
              ? 1
              : rbCfg.nextScalePct / 100;
          const tulipaPx = Math.max(36, Math.round(baseTulipaPx * (isActive ? 1 : rowScale)));

          return (
            <div
              key={`${row.tulipa}-${realIdx}`}
              onPointerDown={() => handleRowPointerDown(realIdx)}
              onClick={() => handleRowClick(realIdx)}
              className={`relative px-2.5 py-2 transition-colors select-none cursor-pointer ${
                isActive
                  ? 'bg-amber-400/15 border-l-4 border-l-amber-400'
                  : isPast
                    ? 'bg-[var(--bg-app)] opacity-55'
                    : 'bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)]'
              }`}
              style={{ fontSize: `${Math.round(14 * rowScale * (item.fontScale || 1))}px` }}
            >
              {holdingIdx === realIdx && holdPct > 0 && (
                <div
                  className="absolute top-0 left-0 h-1 bg-rose-500 z-10"
                  style={{ width: `${holdPct}%` }}
                />
              )}

              {rbCfg.obsPlacement === 'above' && row.notes && (
                <div className="mb-1 text-xs font-semibold text-amber-300 leading-snug">
                  {row.notes}
                </div>
              )}

              <div className="flex items-center gap-2.5">
                {/* Coluna Tulipa / KM */}
                <div className="shrink-0 w-18 flex flex-col items-start">
                  <div className="flex items-center gap-1">
                    <span className="font-mono tabular-nums font-black text-[var(--text-primary)]">
                      {row.totalKm.toFixed(2)}
                    </span>
                    {isPast && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                  </div>
                  {(rbCfg.showPartialOnRow || rbCfg.showRefNumberOnRow) && (
                    <span className="text-[11px] font-mono tabular-nums text-[var(--text-secondary)]">
                      {rbCfg.showPartialOnRow ? `+${row.interKm.toFixed(2)}` : ''}
                      {rbCfg.showPartialOnRow && rbCfg.showRefNumberOnRow ? ' · ' : ''}
                      {rbCfg.showRefNumberOnRow ? `#${row.tulipa}` : ''}
                    </span>
                  )}
                </div>

                {/* Diagrama da Tulipa (NBP GIF importado ou SVG Vetorial CBA sobre fundo branco) */}
                {row.imageDataUrl ? (
                  <img
                    src={row.imageDataUrl}
                    alt={`Tulipa ${row.tulipa}`}
                    style={{ width: `${tulipaPx}px`, height: `${tulipaPx}px` }}
                    className="object-contain rounded-md border-2 border-zinc-400/60 bg-white p-0.5 shrink-0"
                  />
                ) : (
                  <TulipaDiagram
                    icon={inferTulipaIconFromRow(row)}
                    customSvg={row.customTulipaSvg}
                    composition={row.tulipaComposition}
                    size={tulipaPx}
                  />
                )}

                {/* Tempo ideal, PMM e Observações */}
                <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                  {rbCfg.obsPlacement === 'side' ? (
                    <div
                      className="min-w-0 font-semibold text-[var(--text-primary)] leading-snug"
                      style={{ width: `${rbCfg.obsWidthPct}%` }}
                    >
                      <div className="line-clamp-2">{row.notes || `Referência #${row.tulipa}`}</div>
                      {(row.resetsOdometer || row.isCalibrationMark || (row.dangerLevel || 0) > 0) && (
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {row.resetsOdometer && (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-white border border-zinc-500 font-mono text-[9px] font-black leading-none">
                              0.000
                            </span>
                          )}
                          {row.isCalibrationMark && (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-amber-300 border border-amber-400/70 text-[9px] font-black leading-none">
                              AFER
                            </span>
                          )}
                          {(row.dangerLevel || 0) > 0 && (
                            <DangerSkullsBadge level={row.dangerLevel} size={13} />
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]">
                      <span>{rbCfg.showRefNumberOnRow ? `Ref #${row.tulipa}` : ''}</span>
                      {row.resetsOdometer && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-white border border-zinc-500 font-mono text-[9px] font-black leading-none">
                          0.000
                        </span>
                      )}
                      {row.isCalibrationMark && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-amber-300 border border-amber-400/70 text-[9px] font-black leading-none">
                          AFER
                        </span>
                      )}
                      {(row.dangerLevel || 0) > 0 && (
                        <DangerSkullsBadge level={row.dangerLevel} size={13} />
                      )}
                    </div>
                  )}

                  <div className="shrink-0 text-right flex flex-col items-end">
                    {rbCfg.showIdealTimeOnRow && (
                      <span className="font-mono tabular-nums font-bold text-[var(--text-primary)] text-xs">
                        {row.idealTimeStr}
                      </span>
                    )}
                    <span
                      className={`text-[11px] font-mono font-extrabold px-1.5 py-0.5 rounded mt-0.5 ${
                        row.type === 'N'
                          ? 'bg-sky-500/20 text-sky-300'
                          : row.type === 'D'
                            ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-color)]'
                            : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {row.type || 'V'}
                      {row.avgSpeedKmh ? `${Math.round(row.avgSpeedKmh)}'` : ''}
                    </span>
                  </div>
                </div>
              </div>

              {marking && marking.noteText && (
                <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-[11px] font-semibold text-rose-400">
                  {marking.noteText}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
