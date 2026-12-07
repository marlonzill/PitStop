import React, { useMemo, useRef } from 'react';

interface VelocityStartTachButtonProps {
  onConfirm: () => void;
  sweepTrigger?: number;
  isPro?: boolean;
  subtitle?: string;
  gpsSignalOk?: boolean;
}

const TOTAL_SEGMENTS = 54;
const START_ANGLE_DEG = 138;
const SWEEP_SPAN_DEG = 264;

const RPM_NUMBERS = [
  { label: '1', t: 0.04, red: false },
  { label: '2', t: 0.2, red: false },
  { label: '3', t: 0.36, red: false },
  { label: '4', t: 0.52, red: false },
  { label: '5', t: 0.68, red: false },
  { label: '6', t: 0.84, red: true },
  { label: '7', t: 1.0, red: true },
] as const;

interface SegmentGeom {
  index: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tx1: number;
  ty1: number;
  tx2: number;
  ty2: number;
  isMajorTick: boolean;
  baseColor: string;
  zone: 'white' | 'amber' | 'red';
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy + r * Math.sin(rad)).toFixed(2)),
  };
}

function getSegmentMeta(index: number, total: number): {
  color: string;
  zone: 'white' | 'amber' | 'red';
} {
  const t = index / Math.max(1, total - 1);
  if (t < 0.34) return { color: '#FFFFFF', zone: 'white' };
  if (t < 0.48) return { color: '#FDE047', zone: 'amber' };
  if (t < 0.66) return { color: '#F97316', zone: 'amber' };
  if (t < 0.8) return { color: '#EF4444', zone: 'red' };
  return { color: '#FF1A1A', zone: 'red' };
}

function playTelemetryArmBeep(): void {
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
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(1046.5, now);
    osc.frequency.setValueAtTime(1318.5, now + 0.055);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 250);
  } catch {
    // Ignore audio context restriction
  }
}

export const VelocityStartTachButton: React.FC<VelocityStartTachButtonProps> = React.memo(({
  onConfirm,
  isPro = true,
  subtitle = 'ARMAR ESPECIAL',
  gpsSignalOk = true,
}) => {
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;
  const touchStartPointRef = useRef<{ x: number; y: number } | null>(null);
  const touchMovedRef = useRef(false);
  const lastTouchFireMsRef = useRef(0);

  const segments = useMemo<SegmentGeom[]>(() => {
    const step = SWEEP_SPAN_DEG / Math.max(1, TOTAL_SEGMENTS - 1);
    const list: SegmentGeom[] = [];
    for (let i = 0; i < TOTAL_SEGMENTS; i += 1) {
      const angle = START_ANGLE_DEG + i * step;
      const isMajorTick = i % 6 === 0 || i === TOTAL_SEGMENTS - 1;
      const pIn = polarToCartesian(110, 110, 86.2, angle);
      const pOut = polarToCartesian(110, 110, 94.6, angle);
      const tIn = polarToCartesian(110, 110, isMajorTick ? 79.2 : 81.0, angle);
      const tOut = polarToCartesian(110, 110, 84.0, angle);
      const meta = getSegmentMeta(i, TOTAL_SEGMENTS);
      list.push({
        index: i,
        x1: pIn.x,
        y1: pIn.y,
        x2: pOut.x,
        y2: pOut.y,
        tx1: tIn.x,
        ty1: tIn.y,
        tx2: tOut.x,
        ty2: tOut.y,
        isMajorTick,
        baseColor: meta.color,
        zone: meta.zone,
      });
    }
    return list;
  }, []);

  const rpmLabels = useMemo(() => {
    return RPM_NUMBERS.map((item) => {
      const angle = START_ANGLE_DEG + item.t * SWEEP_SPAN_DEG;
      const pos = polarToCartesian(110, 110, 72.2, angle);
      return {
        ...item,
        x: pos.x,
        y: pos.y,
      };
    });
  }, []);

  const triggerInstantAction = () => {
    playTelemetryArmBeep();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(35);
      } catch {
        // Ignore vibration restrictions
      }
    }
    onConfirmRef.current();
  };

  const handleTouchStart: React.TouchEventHandler<HTMLButtonElement> = (e) => {
    if (e.touches.length !== 1) {
      touchStartPointRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchStartPointRef.current = { x: touch.clientX, y: touch.clientY };
    touchMovedRef.current = false;
  };

  const handleTouchMove: React.TouchEventHandler<HTMLButtonElement> = (e) => {
    if (!touchStartPointRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartPointRef.current.x;
    const dy = touch.clientY - touchStartPointRef.current.y;
    if (Math.hypot(dx, dy) > 16) {
      touchMovedRef.current = true;
    }
  };

  const handleTouchEnd: React.TouchEventHandler<HTMLButtonElement> = (e) => {
    const start = touchStartPointRef.current;
    const moved = touchMovedRef.current;
    touchStartPointRef.current = null;
    touchMovedRef.current = false;
    if (!start || moved || e.changedTouches.length !== 1) return;
    lastTouchFireMsRef.current = performance.now();
    triggerInstantAction();
  };

  const handleTouchCancel: React.TouchEventHandler<HTMLButtonElement> = () => {
    touchStartPointRef.current = null;
    touchMovedRef.current = false;
  };

  const handleButtonClick: React.MouseEventHandler<HTMLButtonElement> = () => {
    if (performance.now() - lastTouchFireMsRef.current < 650) {
      return;
    }
    triggerInstantAction();
  };

  return (
    <div className="relative flex flex-col items-center justify-center py-0.5 sm:py-1">
      {!isPro && (
        <span className="mb-1 rounded border border-amber-500/60 bg-[var(--ps-card-deep)] px-2 py-0.5 font-mono text-[10px] font-black text-[var(--ps-amber)]">
          PRO
        </span>
      )}

      {/* Aro Externo Estático e Leve (resposta instantânea sem animações ou sombras pesadas) */}
      <button
        type="button"
        onClick={handleButtonClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        aria-label={`Iniciar e ${subtitle.toLowerCase()}`}
        className="relative flex h-[clamp(138px,21.5dvh,204px)] w-[clamp(138px,21.5dvh,204px)] cursor-pointer items-center justify-center rounded-full border-2 border-[#4B5563] touch-manipulation select-none active:border-[#EF233C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF2A2A] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ps-bg)]"
        style={{
          touchAction: 'manipulation',
          WebkitTapHighlightColor: 'transparent',
          WebkitUserSelect: 'none',
          background: 'linear-gradient(145deg, #2D323E 0%, #14171E 100%)',
        }}
      >
        {/* Fundo sólido interno do mostrador */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-[4.3%] rounded-full border border-white/20 bg-[#080A0E]"
        />

        {/* SVG Estático: Escala 1..7, Ticks e 54 LEDs sem filtros blur */}
        <svg
          viewBox="0 0 220 220"
          aria-hidden="true"
          className="pointer-events-none relative z-10 h-full w-full"
        >
          {/* Base fechada discreta na parte inferior */}
          <path
            d="M 178.4 180.8 A 98.5 98.5 0 0 1 41.6 180.8 L 62.9 158.8 A 68.0 68.0 0 0 0 157.1 158.8 Z"
            fill="#1A1E26"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="0.7"
          />

          {/* Marcações e 54 LEDs estáticos */}
          {segments.map((seg) => (
            <g key={seg.index}>
              <line
                x1={seg.tx1}
                y1={seg.ty1}
                x2={seg.tx2}
                y2={seg.ty2}
                stroke={
                  seg.zone === 'red'
                    ? 'rgba(255,80,80,0.68)'
                    : 'rgba(255,255,255,0.45)'
                }
                strokeWidth={seg.isMajorTick ? '1.15' : '0.65'}
                strokeLinecap="round"
              />
              <line
                x1={seg.x1}
                y1={seg.y1}
                x2={seg.x2}
                y2={seg.y2}
                stroke={seg.baseColor}
                strokeWidth="2.1"
                strokeLinecap="round"
              />
            </g>
          ))}

          {/* Números de Escala de RPM (1 a 7) */}
          {rpmLabels.map((rpm) => (
            <text
              key={rpm.label}
              x={rpm.x}
              y={rpm.y}
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily="Barlow Condensed, sans-serif"
              fontSize="8.6"
              fontWeight="800"
              fill={rpm.red ? '#FF2A2A' : '#CBD5E1'}
            >
              {rpm.label}
            </text>
          ))}

          {/* Micro-tag âmbar na base quando GPS estiver fraco */}
          {!gpsSignalOk && (
            <text
              x="110"
              y="191.5"
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily="JetBrains Mono, monospace"
              fontSize="6.8"
              fontWeight="800"
              letterSpacing="1.2"
              fill="#FBBF24"
            >
              GPS FRACO
            </text>
          )}

          {/* Anel separador fino */}
          <circle
            cx="110"
            cy="110"
            r="65.2"
            fill="none"
            stroke="#4B5563"
            strokeWidth="1.8"
          />
        </svg>

        {/* Miolo Central Pressionável (cores sólidas + borda simples) */}
        <span className="pointer-events-none absolute inset-[21%] z-20 flex flex-col items-center justify-center rounded-full border-2 border-[#2D3340] bg-[#0B0D12] px-3 text-center">
          {gpsSignalOk && (
            <span
              aria-hidden="true"
              className="pointer-events-none mb-1 h-1.5 w-1.5 rounded-full bg-emerald-400"
            />
          )}

          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="pointer-events-none mb-0.5 h-[clamp(11px,1.8dvh,15px)] w-[clamp(11px,1.8dvh,15px)]"
          >
            <path
              fill="#FFFFFF"
              d="M5 3.5a1 1 0 0 1 1 1v.65c1.85-.72 3.85-.72 5.7.08 1.78.77 3.63.84 5.52.23a1 1 0 0 1 1.28.96v7.15a1 1 0 0 1-.69.95c-2.06.66-4.18.6-6.21-.27-1.6-.69-3.35-.73-5.1-.13V20a1 1 0 1 1-2 0V4.5a1 1 0 0 1 1-1Z"
            />
          </svg>

          <span className="pointer-events-none font-['Barlow_Condensed'] text-[clamp(16px,2.7dvh,23px)] font-black italic leading-none tracking-wide text-white uppercase">
            INICIAR
          </span>

          <span className="pointer-events-none mt-1 max-w-full truncate font-mono text-[clamp(6px,0.92dvh,7.6px)] font-bold tracking-[0.08em] text-slate-300 uppercase leading-none">
            {subtitle}
          </span>
        </span>
      </button>
    </div>
  );
});
