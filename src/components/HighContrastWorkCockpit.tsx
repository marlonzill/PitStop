import React, { useRef } from 'react';
import { formatTdnDurationLabel } from '../utils/rallyEngine';
import type { RoadbookTulipa } from '../types/rally';

export type WorkCockpitSurfaceTheme = 'black' | 'white';

interface HighContrastWorkCockpitProps {
  theme: WorkCockpitSurfaceTheme;
  deltaSec: number | null;
  elapsedMs: number;
  odometerKm: number;
  nextRefNumber: number | null;
  distToNextMeters: number | null;
  speedKmh: number;
  targetSpeedKmh: number | null;
  sectionType: RoadbookTulipa['type'] | '';
  tdnMs: number | null;
  gpsLostAlert: boolean;
  isSimulator: boolean;
  onLongPressOdometer?: () => void;
}

function formatGiantDelta(deltaSec: number | null, elapsedMs: number): string {
  if (elapsedMs < 0) {
    const absSec = Math.ceil(Math.abs(elapsedMs) / 1000);
    const h = Math.floor(absSec / 3600);
    const m = Math.floor((absSec % 3600) / 60);
    const s = absSec % 60;
    if (h > 0) {
      return `-${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `-${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  if (deltaSec === null || !Number.isFinite(deltaSec)) {
    return '--';
  }
  const sign = deltaSec > 0.004 ? '+' : deltaSec < -0.004 ? '-' : '';
  const abs = Math.abs(deltaSec);
  if (abs >= 60) {
    const totalSec = Math.floor(abs);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${sign}${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`;
  }
  const tenthsInt = Math.trunc(abs * 10 + 1e-9);
  if (tenthsInt === 0) return '0';
  return `${sign}${tenthsInt}`;
}

function formatDistanceToNext(meters: number | null): { value: string; unit: string } {
  if (meters === null || !Number.isFinite(meters)) {
    return { value: '---', unit: '' };
  }
  const safe = Math.max(0, Math.round(meters));
  if (safe >= 1000) {
    return { value: (safe / 1000).toFixed(2), unit: 'km' };
  }
  return { value: String(safe), unit: 'm' };
}

export const HighContrastWorkCockpit: React.FC<HighContrastWorkCockpitProps> = ({
  theme,
  deltaSec,
  elapsedMs,
  odometerKm,
  nextRefNumber,
  distToNextMeters,
  speedKmh,
  targetSpeedKmh,
  sectionType,
  tdnMs,
  gpsLostAlert,
  isSimulator,
  onLongPressOdometer,
}) => {
  const holdTimerRef = useRef<number | null>(null);
  const isWhite = theme === 'white';
  const baseBg = isWhite ? '#FFFFFF' : '#000000';
  const baseText = isWhite ? '#000000' : '#FFFFFF';
  const mutedText = isWhite ? '#3F3F46' : '#D4D4D8';
  const hairline = isWhite ? '#D4D4D8' : '#27272A';

  const isWaitingStart = elapsedMs < 0;
  const isOnTime = !isWaitingStart && deltaSec !== null && Math.abs(deltaSec) < 0.1;
  const isEarly = !isWaitingStart && deltaSec !== null && deltaSec <= -0.1;
  const isLate = !isWaitingStart && deltaSec !== null && deltaSec >= 0.1;

  let tnavBg = baseBg;
  let tnavFg = baseText;
  let tnavLabel = 'AGUARDANDO PLANILHA';

  if (isWaitingStart) {
    tnavBg = baseBg;
    tnavFg = baseText;
    tnavLabel = 'CONTAGEM PARA LARGADA';
  } else if (isOnTime) {
    tnavBg = '#FFD600';
    tnavFg = '#000000';
    tnavLabel = 'NO TEMPO IDEAL';
  } else if (isEarly) {
    tnavBg = '#00C853';
    tnavFg = '#000000';
    tnavLabel = 'ADIANTADO · SEGURE';
  } else if (isLate) {
    tnavBg = '#D50000';
    tnavFg = '#FFFFFF';
    tnavLabel = 'ATRASADO · ACELERE';
  }

  const giantDeltaText = formatGiantDelta(deltaSec, elapsedMs);
  const nextDist = formatDistanceToNext(distToNextMeters);

  const avgDisplay =
    sectionType === 'N'
      ? { value: tdnMs ? formatTdnDurationLabel(tdnMs) : 'NEUTRO', unit: '' }
      : sectionType === 'D' && tdnMs && tdnMs > 0
        ? { value: formatTdnDurationLabel(tdnMs), unit: 'D' }
        : {
            value: targetSpeedKmh && targetSpeedKmh > 0 ? String(Math.round(targetSpeedKmh)) : '--',
            unit: 'km/h',
          };

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const startOdoHold = () => {
    if (!onLongPressOdometer) return;
    clearHold();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      onLongPressOdometer();
    }, 650);
  };

  return (
    <div
      className="flex h-full w-full flex-col select-none overflow-hidden"
      style={{ backgroundColor: baseBg, color: baseText }}
    >
      {/* Alerta crítico visível somente se GPS perdido/degradado > 5s */}
      {gpsLostAlert && !isSimulator && (
        <div
          role="alert"
          className="shrink-0 w-full px-4 py-2 text-center text-sm font-black uppercase tracking-wider"
          style={{ backgroundColor: '#D50000', color: '#FFFFFF' }}
        >
          ATENÇÃO: SINAL DE GPS PERDIDO
        </div>
      )}

      {/* ZONA 1 (DESTAQUE MÁXIMO): Diferença de Tempo (Adiantado / Atrasado) */}
      <section
        aria-label="Diferença de tempo"
        className="flex flex-[1.45] min-h-0 flex-col items-center justify-center px-3 pt-[env(safe-area-inset-top)] text-center transition-colors duration-150"
        style={{
          backgroundColor: tnavBg,
          color: tnavFg,
          borderBottom: `1px solid ${hairline}`,
        }}
      >
        <span className="text-[clamp(0.85rem,2.4vw,1.35rem)] font-black tracking-[0.14em] uppercase">
          {tnavLabel}
        </span>
        <div
          className="mt-1 font-mono font-black tracking-tighter tabular-nums leading-[0.92]"
          style={{ fontSize: 'clamp(4.2rem, 19vw, 11.5rem)' }}
        >
          {giantDeltaText}
        </div>
      </section>

      {/* ZONA 2: Odômetro Atual + Distância até Próxima Referência */}
      <section
        aria-label="Odômetro e próxima referência"
        className="grid flex-1 min-h-0 grid-cols-2"
        style={{ borderBottom: `1px solid ${hairline}` }}
      >
        <div
          onPointerDown={startOdoHold}
          onPointerUp={clearHold}
          onPointerLeave={clearHold}
          onPointerCancel={clearHold}
          className="flex flex-col items-center justify-center px-3 text-center"
          style={{ borderRight: `1px solid ${hairline}` }}
        >
          <span
            className="text-[clamp(0.75rem,1.9vw,1.05rem)] font-extrabold tracking-widest uppercase"
            style={{ color: mutedText }}
          >
            Odômetro{isSimulator ? ' (Sim)' : ''}
          </span>
          <div className="mt-1 flex items-baseline gap-1 font-mono font-black tabular-nums leading-none">
            <span style={{ fontSize: 'clamp(2.35rem, 9.5vw, 5.75rem)' }}>
              {Math.max(0, odometerKm).toFixed(3)}
            </span>
            <span
              className="text-[clamp(0.85rem,2vw,1.3rem)] font-bold"
              style={{ color: mutedText }}
            >
              km
            </span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center px-3 text-center">
          <span
            className="text-[clamp(0.75rem,1.9vw,1.05rem)] font-extrabold tracking-widest uppercase"
            style={{ color: mutedText }}
          >
            {nextRefNumber !== null ? `Próx. Ref #${nextRefNumber}` : 'Fim da Planilha'}
          </span>
          <div className="mt-1 flex items-baseline gap-1 font-mono font-black tabular-nums leading-none">
            <span style={{ fontSize: 'clamp(2.35rem, 9.5vw, 5.75rem)' }}>
              {nextDist.value}
            </span>
            {nextDist.unit && (
              <span
                className="text-[clamp(0.95rem,2.2vw,1.5rem)] font-extrabold"
                style={{ color: mutedText }}
              >
                {nextDist.unit}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* ZONA 3: Velocidade Atual vs. Média da Planilha */}
      <section
        aria-label="Velocidade atual e média da planilha"
        className="grid flex-1 min-h-0 grid-cols-2 pb-[env(safe-area-inset-bottom)]"
      >
        <div
          className="flex flex-col items-center justify-center px-3 text-center"
          style={{ borderRight: `1px solid ${hairline}` }}
        >
          <span
            className="text-[clamp(0.75rem,1.9vw,1.05rem)] font-extrabold tracking-widest uppercase"
            style={{ color: mutedText }}
          >
            Vel. Atual
          </span>
          <div className="mt-1 flex items-baseline gap-1 font-mono font-black tabular-nums leading-none">
            <span style={{ fontSize: 'clamp(2.5rem, 10vw, 6rem)' }}>
              {Math.max(0, Math.round(speedKmh))}
            </span>
            <span
              className="text-[clamp(0.85rem,2vw,1.3rem)] font-bold"
              style={{ color: mutedText }}
            >
              km/h
            </span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center px-3 text-center">
          <span
            className="text-[clamp(0.75rem,1.9vw,1.05rem)] font-extrabold tracking-widest uppercase"
            style={{ color: mutedText }}
          >
            Média Planilha
          </span>
          <div className="mt-1 flex items-baseline gap-1 font-mono font-black tabular-nums leading-none">
            <span style={{ fontSize: 'clamp(2.5rem, 10vw, 6rem)' }}>
              {avgDisplay.value}
            </span>
            {avgDisplay.unit && (
              <span
                className="text-[clamp(0.85rem,2vw,1.3rem)] font-bold"
                style={{ color: mutedText }}
              >
                {avgDisplay.unit}
              </span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
