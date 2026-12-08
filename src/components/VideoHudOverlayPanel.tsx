import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlignCenterHorizontal,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Film,
  Gauge,
  Loader2,
  Lock,
  MapPin,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Unlock,
  Upload,
  UserCheck,
  Video,
  Wifi,
  X,
} from 'lucide-react';
import {
  downloadGoProMediaVideoUrl,
  enableGoProWifiAP,
  fetchGoProMediaList,
  fetchGoProMediaThumbnail,
  getGoProDisplayName,
  useGoProFleet,
  type GoProMediaItem,
} from '../utils/goproBle';
import {
  formatStageDuration,
  interpolateSampleAtDist,
  interpolateSampleAtElapsedMs,
  type OptimalStageSummary,
  type VelocityRun,
  type VelocitySample,
} from '../utils/velocityEngine';

interface VideoHudOverlayPanelProps {
  lap1: VelocityRun | null;
  lap2?: VelocityRun | null;
  lap3?: VelocityRun | null;
  lap1Samples: VelocitySample[];
  lap2Samples?: VelocitySample[];
  lap3Samples?: VelocitySample[];
  sessionRuns?: VelocityRun[];
  sessionOptimal?: OptimalStageSummary;
}

interface LoadedVideoMeta {
  source: 'gopro' | 'gallery';
  filename: string;
}

export type HudPresetId = 'wrc_footer' | 'clean_onboard' | 'reels_9_16' | 'telemetry_pro';
export type HudCardId =
  | 'wrcFooter'
  | 'speedometer'
  | 'miniMap'
  | 'crewCar'
  | 'gForce'
  | 'timeDelta';
export type HudCardStyle = 'transparent' | 'dark';

export interface HudCardConfig {
  id: HudCardId;
  visible: boolean;
  xPct: number;
  yPct: number;
  scale: number;
  style: HudCardStyle;
}

const HUD_CARD_ORDER: HudCardId[] = [
  'wrcFooter',
  'miniMap',
  'speedometer',
  'gForce',
  'timeDelta',
  'crewCar',
];

const HUD_CARD_META: Record<HudCardId, { label: string; shortLabel: string }> = {
  wrcFooter: { label: 'Rodapé Transparente', shortLabel: 'Rodapé' },
  speedometer: { label: 'Velocímetro', shortLabel: 'Veloc.' },
  miniMap: { label: 'Minimapa GPS', shortLabel: 'Mapa' },
  crewCar: { label: 'Dupla / Carro', shortLabel: 'Dupla' },
  gForce: { label: 'Força G', shortLabel: 'Força G' },
  timeDelta: { label: 'Tempo & Delta', shortLabel: 'Tempo' },
};

const HUD_PRESETS: Array<{
  id: HudPresetId;
  label: string;
  subtitle: string;
  cards: Record<HudCardId, HudCardConfig>;
}> = [
  {
    id: 'wrc_footer',
    label: 'Rodapé WRC (Transmissão)',
    subtitle: 'Faixa base transparente com Velocidade, Tempo, Delta, Dupla e Mapa',
    cards: {
      wrcFooter: { id: 'wrcFooter', visible: true, xPct: 50, yPct: 87, scale: 1, style: 'transparent' },
      speedometer: { id: 'speedometer', visible: false, xPct: 16, yPct: 76, scale: 1, style: 'dark' },
      miniMap: { id: 'miniMap', visible: false, xPct: 13, yPct: 18, scale: 1, style: 'transparent' },
      crewCar: { id: 'crewCar', visible: false, xPct: 82, yPct: 15, scale: 1, style: 'dark' },
      gForce: { id: 'gForce', visible: false, xPct: 33, yPct: 77, scale: 0.95, style: 'dark' },
      timeDelta: { id: 'timeDelta', visible: false, xPct: 84, yPct: 16, scale: 1, style: 'dark' },
    },
  },
  {
    id: 'clean_onboard',
    label: 'Onboard Limpo',
    subtitle: 'Cantos superiores livres sem fundo, deixando o para-brisa limpo',
    cards: {
      wrcFooter: { id: 'wrcFooter', visible: false, xPct: 50, yPct: 87, scale: 1, style: 'transparent' },
      miniMap: { id: 'miniMap', visible: true, xPct: 11, yPct: 16, scale: 0.95, style: 'transparent' },
      speedometer: { id: 'speedometer', visible: true, xPct: 27, yPct: 16, scale: 1, style: 'transparent' },
      timeDelta: { id: 'timeDelta', visible: true, xPct: 86, yPct: 15, scale: 1, style: 'transparent' },
      crewCar: { id: 'crewCar', visible: false, xPct: 50, yPct: 14, scale: 0.9, style: 'transparent' },
      gForce: { id: 'gForce', visible: false, xPct: 87, yPct: 34, scale: 0.9, style: 'transparent' },
    },
  },
  {
    id: 'reels_9_16',
    label: 'Reels / Stories (9:16)',
    subtitle: 'Cards centralizados na faixa segura vertical (28%–72%)',
    cards: {
      wrcFooter: { id: 'wrcFooter', visible: false, xPct: 50, yPct: 87, scale: 0.9, style: 'transparent' },
      miniMap: { id: 'miniMap', visible: true, xPct: 40, yPct: 16, scale: 0.9, style: 'transparent' },
      timeDelta: { id: 'timeDelta', visible: true, xPct: 58, yPct: 16, scale: 0.9, style: 'dark' },
      crewCar: { id: 'crewCar', visible: true, xPct: 50, yPct: 68, scale: 0.9, style: 'dark' },
      speedometer: { id: 'speedometer', visible: true, xPct: 50, yPct: 84, scale: 1, style: 'transparent' },
      gForce: { id: 'gForce', visible: false, xPct: 50, yPct: 54, scale: 0.9, style: 'dark' },
    },
  },
  {
    id: 'telemetry_pro',
    label: 'Telemetria Pro (Catalyst)',
    subtitle: 'Velocímetro, Força G, Tempo & Delta e Minimapa em destaque',
    cards: {
      wrcFooter: { id: 'wrcFooter', visible: false, xPct: 50, yPct: 87, scale: 1, style: 'transparent' },
      miniMap: { id: 'miniMap', visible: true, xPct: 13, yPct: 18, scale: 1, style: 'dark' },
      timeDelta: { id: 'timeDelta', visible: true, xPct: 84, yPct: 16, scale: 1.05, style: 'dark' },
      speedometer: { id: 'speedometer', visible: true, xPct: 15, yPct: 77, scale: 1.05, style: 'dark' },
      gForce: { id: 'gForce', visible: true, xPct: 33, yPct: 78, scale: 1, style: 'dark' },
      crewCar: { id: 'crewCar', visible: true, xPct: 83, yPct: 82, scale: 0.95, style: 'dark' },
    },
  },
];

const CREW_STORAGE_KEY = 'pitstop_hud_crew_name';
const CAR_STORAGE_KEY = 'pitstop_hud_car_name';

type ExportQualityMode = 'original_4k' | 'fast_1080p';

function alignEvenDim(value: number, fallback: number): number {
  const n = Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
  const clamped = Math.max(320, n);
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

function resolveHudExportTarget(
  nativeSize: { width: number; height: number } | null,
  mode: ExportQualityMode
): {
  width: number;
  height: number;
  is4K: boolean;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  label: string;
} {
  const hasNative =
    Boolean(nativeSize) &&
    (nativeSize?.width ?? 0) >= 160 &&
    (nativeSize?.height ?? 0) >= 160;
  const rawW = hasNative ? nativeSize!.width : 1920;
  const rawH = hasNative ? nativeSize!.height : 1080;

  let width: number;
  let height: number;

  if (mode === 'original_4k') {
    width = alignEvenDim(rawW, 1920);
    height = alignEvenDim(rawH, 1080);
  } else {
    const longEdge = Math.max(rawW, rawH);
    const scale = longEdge > 1920 ? 1920 / longEdge : 1;
    width = alignEvenDim(rawW * scale, 1920);
    height = alignEvenDim(rawH * scale, 1080);
  }

  const maxDim = Math.max(width, height);
  const pixelArea = width * height;
  const is4K = maxDim >= 3840 || pixelArea >= 3840 * 2160 * 0.8;
  const videoBitsPerSecond = is4K
    ? 45_000_000
    : maxDim >= 1920 || pixelArea >= 1920 * 1080 * 0.8
      ? 18_000_000
      : 12_000_000;

  const label = is4K
    ? `4K (${width}×${height})`
    : maxDim >= 1920
      ? `1080p (${width}×${height})`
      : `${width}×${height}`;

  return {
    width,
    height,
    is4K,
    videoBitsPerSecond,
    audioBitsPerSecond: 192_000,
    label,
  };
}

function clonePresetCards(presetId: HudPresetId): Record<HudCardId, HudCardConfig> {
  const found = HUD_PRESETS.find((p) => p.id === presetId) ?? HUD_PRESETS[0];
  return {
    wrcFooter: { ...found.cards.wrcFooter },
    speedometer: { ...found.cards.speedometer },
    miniMap: { ...found.cards.miniMap },
    crewCar: { ...found.cards.crewCar },
    gForce: { ...found.cards.gForce },
    timeDelta: { ...found.cards.timeDelta },
  };
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(0)} MB`;
}

function formatMediaDate(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'Data desconhecida';
  return new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatVideoClockSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function formatDeltaText(deltaSec: number | null): { text: string; color: string } {
  if (deltaSec === null || !Number.isFinite(deltaSec)) {
    return { text: 'REF', color: '#CBD5E1' };
  }
  const abs = Math.abs(deltaSec);
  const sign = deltaSec <= 0 ? '-' : '+';
  return {
    text: `${sign}${abs.toFixed(2)}s`,
    color: deltaSec <= 0 ? '#10B981' : '#FF3B30',
  };
}

function getSpeedometerMax(samples: VelocitySample[]): number {
  const peak = samples.reduce((m, s) => Math.max(m, s.speedKmh || 0), 0);
  if (peak <= 115) return 140;
  if (peak <= 155) return 180;
  if (peak <= 195) return 220;
  return 260;
}

function normalizeTrackPoints(
  samples: VelocitySample[],
  w: number,
  h: number,
  pad: number
): { pts: Array<{ x: number; y: number }>; polyline: string } {
  if (samples.length < 2) return { pts: [], polyline: '' };
  const avgLat = samples.reduce((sum, s) => sum + s.lat, 0) / samples.length;
  const cosLat = Math.max(0.15, Math.cos((avgLat * Math.PI) / 180));

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const projected = samples.map((s) => {
    const x = s.lon * cosLat;
    const y = -s.lat;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    return { x, y };
  });

  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const usableW = Math.max(10, w - pad * 2);
  const usableH = Math.max(10, h - pad * 2);
  const scale = Math.min(usableW / spanX, usableH / spanY);
  const offsetX = pad + (usableW - spanX * scale) / 2;
  const offsetY = pad + (usableH - spanY * scale) / 2;

  const pts = projected.map((p) => ({
    x: offsetX + (p.x - minX) * scale,
    y: offsetY + (p.y - minY) * scale,
  }));

  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return { pts, polyline };
}

function computeDeltaSecAtSample(
  sample: VelocitySample,
  refSamples: VelocitySample[]
): number | null {
  if (refSamples.length < 2) return null;
  const refSample = interpolateSampleAtDist(refSamples, sample.distKm);
  if (!refSample) return null;
  return (sample.stageElapsedMs - refSample.stageElapsedMs) / 1000;
}

function drawMiniMapPathOnCtx(
  ctx: CanvasRenderingContext2D,
  miniMapPts: Array<{ x: number; y: number }>,
  sampleIndex: number,
  originX: number,
  originY: number,
  targetW: number,
  targetH: number,
  s: number
) {
  if (miniMapPts.length < 2) return;
  const sx = targetW / 120;
  const sy = targetH / 92;

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
  ctx.lineWidth = 4.2 * s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  miniMapPts.forEach((p, idx) => {
    const px = originX + p.x * sx;
    const py = originY + p.y * sy;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 2.0 * s;
  ctx.beginPath();
  miniMapPts.forEach((p, idx) => {
    const px = originX + p.x * sx;
    const py = originY + p.y * sy;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  const pt = miniMapPts[Math.min(miniMapPts.length - 1, Math.max(0, sampleIndex))];
  if (pt) {
    const cx = originX + pt.x * sx;
    const cy = originY + pt.y * sy;
    ctx.fillStyle = 'rgba(225, 6, 0, 0.42)';
    ctx.beginPath();
    ctx.arc(cx, cy, 7.2 * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#E10600';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.0 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawHudOnCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  params: {
    cards: Record<HudCardId, HudCardConfig>;
    sample: VelocitySample;
    deltaSec: number | null;
    miniMapPts: Array<{ x: number; y: number }>;
    sampleIndex: number;
    lapLabel: string;
    maxGaugeSpeed: number;
    crewName: string;
    carName: string;
  }
) {
  const {
    cards,
    sample,
    deltaSec,
    miniMapPts,
    sampleIndex,
    lapLabel,
    maxGaugeSpeed,
    crewName,
    carName,
  } = params;
  const baseScale = w / 1280;
  const deltaFormatted = formatDeltaText(deltaSec);
  const spdRounded = Math.round(sample.speedKmh || 0);

  for (const id of HUD_CARD_ORDER) {
    const cfg = cards[id];
    if (!cfg || !cfg.visible) continue;

    const cx = (cfg.xPct / 100) * w;
    const cy = (cfg.yPct / 100) * h;
    const sc = baseScale * cfg.scale;

    ctx.save();
    ctx.translate(cx, cy);

    if (id === 'wrcFooter') {
      const barW = Math.min(w * 0.96, 1180 * sc);
      const barH = 112 * sc;
      const left = -barW / 2;
      const top = -barH / 2;

      if (cfg.style === 'dark') {
        ctx.fillStyle = 'rgba(9, 10, 13, 0.88)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1.5 * sc;
        ctx.beginPath();
        ctx.roundRect(left, top, barW, barH, 14 * sc);
        ctx.fill();
        ctx.stroke();

        // Red PitStop broadcast accent bar at top edge
        ctx.fillStyle = '#E10600';
        ctx.fillRect(left + 16 * sc, top, 96 * sc, 3 * sc);
      } else {
        const grad = ctx.createLinearGradient(0, top, 0, top + barH);
        grad.addColorStop(0, 'rgba(9, 10, 13, 0.0)');
        grad.addColorStop(0.32, 'rgba(9, 10, 13, 0.65)');
        grad.addColorStop(1, 'rgba(5, 6, 8, 0.92)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(left, top, barW, barH, 12 * sc);
        ctx.fill();

        ctx.fillStyle = '#E10600';
        ctx.fillRect(left + 20 * sc, top + barH - 4 * sc, barW - 40 * sc, 2.5 * sc);
      }

      // Left block: Crew & Car
      const padX = 26 * sc;
      ctx.fillStyle = '#E10600';
      ctx.fillRect(left + padX, -26 * sc, 4 * sc, 52 * sc);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(22 * sc)}px sans-serif`;
      ctx.fillText(crewName || 'Piloto / Navegador', left + padX + 14 * sc, -4 * sc);

      ctx.fillStyle = '#CBD5E1';
      ctx.font = `700 ${Math.round(13 * sc)}px monospace`;
      ctx.fillText(
        `${carName || 'Rally 4x4'} · ${lapLabel}`,
        left + padX + 14 * sc,
        18 * sc
      );

      // Center block: Speed + Tempo + Delta
      const speedX = -65 * sc;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `900 ${Math.round(52 * sc)}px monospace`;
      ctx.fillText(String(spdRounded), speedX, 16 * sc);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#E10600';
      ctx.font = `800 ${Math.round(14 * sc)}px monospace`;
      ctx.fillText('KM/H', speedX + 8 * sc, 14 * sc);

      const timeX = 68 * sc;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(timeX - 24 * sc, -26 * sc, 1.5 * sc, 52 * sc);

      ctx.fillStyle = '#94A3B8';
      ctx.font = `700 ${Math.round(11 * sc)}px monospace`;
      ctx.fillText('TEMPO DE VOLTA', timeX, -14 * sc);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `900 ${Math.round(28 * sc)}px monospace`;
      ctx.fillText(formatStageDuration(sample.stageElapsedMs), timeX, 18 * sc);

      const deltaX = 278 * sc;
      ctx.fillStyle = '#94A3B8';
      ctx.font = `700 ${Math.round(11 * sc)}px monospace`;
      ctx.fillText('DELTA', deltaX, -14 * sc);

      ctx.fillStyle = deltaFormatted.color;
      ctx.font = `900 ${Math.round(24 * sc)}px monospace`;
      ctx.fillText(deltaFormatted.text, deltaX, 16 * sc);

      // Right corner: Minimap inside footer
      if (miniMapPts.length >= 2) {
        const mw = 112 * sc;
        const mh = 80 * sc;
        drawMiniMapPathOnCtx(
          ctx,
          miniMapPts,
          sampleIndex,
          left + barW - mw - 22 * sc,
          -mh / 2,
          mw,
          mh,
          sc
        );
      }
    } else if (id === 'miniMap') {
      const mw = 128 * sc;
      const mh = 96 * sc;
      if (cfg.style === 'dark') {
        ctx.fillStyle = 'rgba(9, 10, 13, 0.84)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1.4 * sc;
        ctx.beginPath();
        ctx.roundRect(-mw / 2 - 8 * sc, -mh / 2 - 8 * sc, mw + 16 * sc, mh + 16 * sc, 12 * sc);
        ctx.fill();
        ctx.stroke();
      }
      drawMiniMapPathOnCtx(ctx, miniMapPts, sampleIndex, -mw / 2, -mh / 2, mw, mh, sc);
    } else if (id === 'timeDelta') {
      const boxW = 204 * sc;
      const boxH = 74 * sc;
      if (cfg.style === 'dark') {
        ctx.fillStyle = 'rgba(9, 10, 13, 0.84)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1.4 * sc;
        ctx.beginPath();
        ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, 12 * sc);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#E10600';
        ctx.fillRect(-boxW / 2 + 12 * sc, -boxH / 2, 48 * sc, 2.5 * sc);
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.88)';
        ctx.shadowBlur = 8 * sc;
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = '#CBD5E1';
      ctx.font = `700 ${Math.round(11 * sc)}px monospace`;
      ctx.fillText(lapLabel, boxW / 2 - 14 * sc, -14 * sc);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `900 ${Math.round(25 * sc)}px monospace`;
      ctx.fillText(formatStageDuration(sample.stageElapsedMs), boxW / 2 - 14 * sc, 13 * sc);

      ctx.fillStyle = deltaFormatted.color;
      ctx.font = `800 ${Math.round(13 * sc)}px monospace`;
      ctx.fillText(`Δ ${deltaFormatted.text}`, boxW / 2 - 14 * sc, 31 * sc);
    } else if (id === 'crewCar') {
      const boxW = 248 * sc;
      const boxH = 54 * sc;
      if (cfg.style === 'dark') {
        ctx.fillStyle = 'rgba(9, 10, 13, 0.84)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1.4 * sc;
        ctx.beginPath();
        ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, 10 * sc);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 8 * sc;
      }

      ctx.fillStyle = '#E10600';
      ctx.fillRect(-boxW / 2 + 10 * sc, -boxH / 2 + 10 * sc, 4 * sc, boxH - 20 * sc);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(15 * sc)}px sans-serif`;
      ctx.fillText(crewName || 'Piloto / Navegador', -boxW / 2 + 22 * sc, -2 * sc);

      ctx.fillStyle = '#CBD5E1';
      ctx.font = `700 ${Math.round(11 * sc)}px monospace`;
      ctx.fillText(carName || 'Rally 4x4', -boxW / 2 + 22 * sc, 16 * sc);
    } else if (id === 'gForce') {
      const gR = 44 * sc;
      if (cfg.style === 'dark') {
        ctx.fillStyle = 'rgba(9, 10, 13, 0.82)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      } else {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      }
      ctx.lineWidth = 1.6 * sc;
      ctx.beginPath();
      ctx.arc(0, -6 * sc, gR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1 * sc;
      ctx.beginPath();
      ctx.arc(0, -6 * sc, gR * 0.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-gR + 4 * sc, -6 * sc);
      ctx.lineTo(gR - 4 * sc, -6 * sc);
      ctx.moveTo(0, -6 * sc - gR + 4 * sc);
      ctx.lineTo(0, -6 * sc + gR - 4 * sc);
      ctx.stroke();

      const latG = Math.max(-1.2, Math.min(1.2, sample.accelLatG ?? 0));
      const longG = Math.max(-1.2, Math.min(1.2, sample.accelLongG ?? 0));
      const totalG = Math.hypot(sample.accelLatG ?? 0, sample.accelLongG ?? 0);
      const dotX = (latG / 1.2) * (gR - 8 * sc);
      const dotY = -6 * sc - (longG / 1.2) * (gR - 8 * sc);

      ctx.fillStyle = 'rgba(225, 6, 0, 0.38)';
      ctx.beginPath();
      ctx.arc(dotX, dotY, 7 * sc, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FF2A2A';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5 * sc;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 4 * sc, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(12 * sc)}px monospace`;
      ctx.fillText(`${totalG.toFixed(2)} G`, 0, gR + 10 * sc);
    } else if (id === 'speedometer') {
      if (cfg.style === 'transparent') {
        // Ultra-clean transparent digital readout + thin red progress bar
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 8 * sc;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `900 ${Math.round(44 * sc)}px monospace`;
        ctx.fillText(String(spdRounded), 0, 8 * sc);

        ctx.shadowBlur = 0;
        const barW = 78 * sc;
        const frac = Math.max(0, Math.min(1, spdRounded / maxGaugeSpeed));
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(-barW / 2, 16 * sc, barW, 4 * sc);
        ctx.fillStyle = '#E10600';
        ctx.fillRect(-barW / 2, 16 * sc, barW * frac, 4 * sc);

        ctx.fillStyle = '#CBD5E1';
        ctx.font = `800 ${Math.round(10 * sc)}px monospace`;
        ctx.fillText('KM/H', 0, 32 * sc);
      } else {
        // Full motorsport tachometer-style round speedometer
        const spdR = 56 * sc;
        ctx.fillStyle = 'rgba(9, 10, 13, 0.84)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = 1.8 * sc;
        ctx.beginPath();
        ctx.arc(0, 0, spdR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const startAng = (135 * Math.PI) / 180;
        const endAng = (405 * Math.PI) / 180;
        const sweep = endAng - startAng;

        const majorStep = maxGaugeSpeed >= 220 ? 40 : 20;
        const minorStep = majorStep / 2;
        for (let v = 0; v <= maxGaugeSpeed; v += minorStep) {
          const frac = v / maxGaugeSpeed;
          const ang = startAng + frac * sweep;
          const isMajor = v % majorStep === 0;
          const rOuter = spdR - 5 * sc;
          const rInner = rOuter - (isMajor ? 7 * sc : 3.5 * sc);
          ctx.strokeStyle = v >= maxGaugeSpeed * 0.8 ? '#FF2A2A' : 'rgba(226, 232, 240, 0.85)';
          ctx.lineWidth = isMajor ? 1.6 * sc : 1 * sc;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * rInner, Math.sin(ang) * rInner);
          ctx.lineTo(Math.cos(ang) * rOuter, Math.sin(ang) * rOuter);
          ctx.stroke();

          if (isMajor) {
            const rTxt = spdR - 17 * sc;
            ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
            ctx.font = `700 ${Math.round(8 * sc)}px monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(v), Math.cos(ang) * rTxt, Math.sin(ang) * rTxt);
          }
        }
        ctx.textBaseline = 'alphabetic';

        const spdClamped = Math.max(0, Math.min(maxGaugeSpeed, sample.speedKmh || 0));
        const needleAng = startAng + (spdClamped / maxGaugeSpeed) * sweep;
        ctx.strokeStyle = '#FF2A2A';
        ctx.lineWidth = 2.6 * sc;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(needleAng) * (spdR - 10 * sc), Math.sin(needleAng) * (spdR - 10 * sc));
        ctx.stroke();

        ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
        ctx.beginPath();
        ctx.arc(0, 12 * sc, 20 * sc, 0, Math.PI * 2);
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `900 ${Math.round(21 * sc)}px monospace`;
        ctx.fillText(String(spdRounded), 0, 16 * sc);
        ctx.fillStyle = '#94A3B8';
        ctx.font = `700 ${Math.round(7.5 * sc)}px monospace`;
        ctx.fillText('KM/H', 0, 27 * sc);
      }
    }

    ctx.restore();
  }
}

export const VideoHudOverlayPanel: React.FC<VideoHudOverlayPanelProps> = React.memo(({
  lap1,
  lap2 = null,
  lap3 = null,
  lap1Samples,
  lap2Samples = [],
  lap3Samples = [],
}) => {
  const goproFleet = useGoProFleet();
  const hasPairedGoPro =
    goproFleet.cameras.length > 0 || goproFleet.savedDevices.length > 0;
  const connectedGoPro = goproFleet.cameras.find((c) => c.connected && !c.sleeping) ?? null;

  const [selectedLapSlot, setSelectedLapSlot] = useState<'v1' | 'v2' | 'v3'>('v1');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [loadedVideoMeta, setLoadedVideoMeta] = useState<LoadedVideoMeta | null>(null);

  // Modular HUD State (Presets + Cards + Crew/Car)
  const [activePreset, setActivePreset] = useState<HudPresetId>('wrc_footer');
  const [hudCards, setHudCards] = useState<Record<HudCardId, HudCardConfig>>(() =>
    clonePresetCards('wrc_footer')
  );
  const [selectedCardId, setSelectedCardId] = useState<HudCardId | null>('wrcFooter');
  const [crewName, setCrewName] = useState<string>(() => {
    try {
      return localStorage.getItem(CREW_STORAGE_KEY) || 'Piloto / Navegador';
    } catch {
      return 'Piloto / Navegador';
    }
  });
  const [carName, setCarName] = useState<string>(() => {
    try {
      return localStorage.getItem(CAR_STORAGE_KEY) || 'Rally 4x4';
    } catch {
      return 'Rally 4x4';
    }
  });

  // 2-Step Manual Sync State + Collapsible Accordion
  const [syncLocked, setSyncLocked] = useState(false);
  const [syncAccordionOpen, setSyncAccordionOpen] = useState(true);
  const [lockedSyncOffsetMs, setLockedSyncOffsetMs] = useState(0);
  const [manualTelemetryMs, setManualTelemetryMs] = useState(0);
  const [telemetryPlaying, setTelemetryPlaying] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoCurrentSec, setVideoCurrentSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [activeElapsedMs, setActiveElapsedMs] = useState(0);

  // Export state
  const [exportQuality, setExportQuality] = useState<ExportQualityMode>('original_4k');
  const [nativeVideoSize, setNativeVideoSize] = useState<{ width: number; height: number } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportedBlobUrl, setExportedBlobUrl] = useState<string | null>(null);
  const [exportedFileExt, setExportedFileExt] = useState<'mp4' | 'webm'>('mp4');

  // GoPro Wi-Fi Media Modal states
  const [goproModalOpen, setGoproModalOpen] = useState(false);
  const [goproApStatus, setGoproApStatus] = useState<string | null>(null);
  const [goproApLoading, setGoproApLoading] = useState(false);
  const [goproMediaLoading, setGoproMediaLoading] = useState(false);
  const [goproMediaError, setGoproMediaError] = useState<string | null>(null);
  const [goproMediaList, setGoproMediaList] = useState<GoProMediaItem[]>([]);
  const [goproThumbs, setGoproThumbs] = useState<Record<string, string>>({});
  const [downloadingMediaId, setDownloadingMediaId] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<{
    cardId: HudCardId;
    startClientX: number;
    startClientY: number;
    startXPct: number;
    startYPct: number;
    pointerId: number;
  } | null>(null);

  const exportAbortRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const goproThumbsRef = useRef<Record<string, string>>({});
  goproThumbsRef.current = goproThumbs;

  // Persist Crew & Car
  useEffect(() => {
    try {
      localStorage.setItem(CREW_STORAGE_KEY, crewName);
    } catch {
      // Ignore storage failure
    }
  }, [crewName]);

  useEffect(() => {
    try {
      localStorage.setItem(CAR_STORAGE_KEY, carName);
    } catch {
      // Ignore storage failure
    }
  }, [carName]);

  const activeLap = useMemo(() => {
    if (selectedLapSlot === 'v2' && lap2) return lap2;
    if (selectedLapSlot === 'v3' && lap3) return lap3;
    return lap1;
  }, [selectedLapSlot, lap1, lap2, lap3]);

  const activeLapLabel =
    selectedLapSlot === 'v2' ? 'VOLTA 2' : selectedLapSlot === 'v3' ? 'VOLTA 3' : 'VOLTA 1';

  const activeLapSamples = useMemo(() => {
    if (selectedLapSlot === 'v2' && lap2 && lap2Samples.length > 0) return lap2Samples;
    if (selectedLapSlot === 'v3' && lap3 && lap3Samples.length > 0) return lap3Samples;
    return lap1Samples;
  }, [selectedLapSlot, lap1Samples, lap2, lap2Samples, lap3, lap3Samples]);

  const referenceSamplesForDelta = useMemo(() => {
    if (selectedLapSlot !== 'v1' && lap1Samples.length >= 2) return lap1Samples;
    if (selectedLapSlot === 'v1' && lap2 && lap2Samples.length >= 2) return lap2Samples;
    if (selectedLapSlot === 'v1' && lap3 && lap3Samples.length >= 2) return lap3Samples;
    return [] as VelocitySample[];
  }, [selectedLapSlot, lap1Samples, lap2, lap2Samples, lap3, lap3Samples]);

  const lapTotalMs = useMemo(() => {
    if (activeLapSamples.length > 0) {
      const last = activeLapSamples[activeLapSamples.length - 1].stageElapsedMs;
      if (last > 0) return last;
    }
    return Math.max(1000, activeLap?.totalMs ?? 10000);
  }, [activeLapSamples, activeLap]);

  useEffect(() => {
    if (selectedLapSlot === 'v2' && !lap2) setSelectedLapSlot('v1');
    if (selectedLapSlot === 'v3' && !lap3) setSelectedLapSlot('v1');
  }, [selectedLapSlot, lap2, lap3]);

  // Reset manual telemetry & sync lock when switching laps
  useEffect(() => {
    setSyncLocked(false);
    setSyncAccordionOpen(true);
    setTelemetryPlaying(false);
    setManualTelemetryMs(0);
    setActiveElapsedMs(0);
  }, [activeLap?.id]);

  useEffect(() => {
    return () => {
      if (videoUrl && videoUrl.startsWith('blob:')) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  useEffect(() => {
    return () => {
      if (exportedBlobUrl) URL.revokeObjectURL(exportedBlobUrl);
    };
  }, [exportedBlobUrl]);

  useEffect(() => {
    return () => {
      Object.values(goproThumbsRef.current).forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });
    };
  }, []);

  const maxGaugeSpeed = useMemo(
    () => getSpeedometerMax(activeLapSamples),
    [activeLapSamples]
  );

  const miniMap = useMemo(
    () => normalizeTrackPoints(activeLapSamples, 120, 92, 10),
    [activeLapSamples]
  );

  // Independent Telemetry Playback loop when unlocked
  useEffect(() => {
    if (syncLocked || !telemetryPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.max(0, Math.min(120, now - lastTs));
      lastTs = now;
      setManualTelemetryMs((prev) => {
        const next = prev + dt;
        if (next >= lapTotalMs) {
          setTelemetryPlaying(false);
          return lapTotalMs;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [syncLocked, telemetryPlaying, lapTotalMs]);

  // Video playback & time listener
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !videoUrl) {
      setVideoPlaying(false);
      setVideoCurrentSec(0);
      setVideoDurationSec(0);
      return;
    }

    let rafId = 0;

    const syncFromVideo = () => {
      const curSec = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
      const durSec = Number.isFinite(vid.duration) ? vid.duration : 0;
      setVideoCurrentSec(curSec);
      if (durSec > 0) setVideoDurationSec(durSec);
      if (syncLocked) {
        setActiveElapsedMs(Math.max(0, Math.min(lapTotalMs, curSec * 1000 + lockedSyncOffsetMs)));
      }
    };

    const tick = () => {
      syncFromVideo();
      if (!vid.paused && !vid.ended) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onPlay = () => {
      setVideoPlaying(true);
      rafId = window.requestAnimationFrame(tick);
    };
    const onPauseOrEnd = () => {
      setVideoPlaying(false);
      window.cancelAnimationFrame(rafId);
      syncFromVideo();
    };

    vid.addEventListener('play', onPlay);
    vid.addEventListener('pause', onPauseOrEnd);
    vid.addEventListener('ended', onPauseOrEnd);
    vid.addEventListener('timeupdate', syncFromVideo);
    vid.addEventListener('seeked', syncFromVideo);
    syncFromVideo();

    return () => {
      window.cancelAnimationFrame(rafId);
      vid.removeEventListener('play', onPlay);
      vid.removeEventListener('pause', onPauseOrEnd);
      vid.removeEventListener('ended', onPauseOrEnd);
      vid.removeEventListener('timeupdate', syncFromVideo);
      vid.removeEventListener('seeked', syncFromVideo);
    };
  }, [videoUrl, syncLocked, lockedSyncOffsetMs, lapTotalMs]);

  // Keep activeElapsedMs aligned when unlocked
  useEffect(() => {
    if (!syncLocked) {
      setActiveElapsedMs(Math.max(0, Math.min(lapTotalMs, manualTelemetryMs)));
    }
  }, [syncLocked, manualTelemetryMs, lapTotalMs]);

  const effectiveElapsedMs = syncLocked ? activeElapsedMs : manualTelemetryMs;

  const activeSampleData = useMemo(() => {
    if (activeLapSamples.length === 0) return { sample: null, idx: 0 };
    const clampedMs = Math.max(0, Math.min(lapTotalMs, effectiveElapsedMs));
    const sample = interpolateSampleAtElapsedMs(activeLapSamples, clampedMs);
    let closestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < activeLapSamples.length; i += 1) {
      const d = Math.abs(activeLapSamples[i].stageElapsedMs - clampedMs);
      if (d < bestDiff) {
        bestDiff = d;
        closestIdx = i;
      }
    }
    return { sample: sample ?? activeLapSamples[closestIdx], idx: closestIdx };
  }, [activeLapSamples, effectiveElapsedMs, lapTotalMs]);

  const activeSample = activeSampleData.sample;
  const activeMapPt = miniMap.pts[activeSampleData.idx] ?? miniMap.pts[0] ?? null;

  const activeDeltaSec = useMemo(() => {
    if (!activeSample) return null;
    return computeDeltaSecAtSample(activeSample, referenceSamplesForDelta);
  }, [activeSample, referenceSamplesForDelta]);

  const activeDeltaUi = useMemo(() => formatDeltaText(activeDeltaSec), [activeDeltaSec]);

  // HUD Preset & Modular Card Handlers
  const handleSelectPreset = (presetId: HudPresetId) => {
    setActivePreset(presetId);
    const nextCards = clonePresetCards(presetId);
    setHudCards(nextCards);
    const firstVisible = HUD_CARD_ORDER.find((id) => nextCards[id].visible) ?? null;
    setSelectedCardId(firstVisible);
  };

  const handleToggleCard = (cardId: HudCardId) => {
    setHudCards((prev) => {
      const nextVisible = !prev[cardId].visible;
      const updated: Record<HudCardId, HudCardConfig> = {
        ...prev,
        [cardId]: { ...prev[cardId], visible: nextVisible },
      };
      if (nextVisible) {
        setSelectedCardId(cardId);
      } else if (selectedCardId === cardId) {
        const fallback = HUD_CARD_ORDER.find((id) => updated[id].visible) ?? null;
        setSelectedCardId(fallback);
      }
      return updated;
    });
  };

  const adjustSelectedScale = (delta: number) => {
    if (!selectedCardId) return;
    setHudCards((prev) => {
      const cur = prev[selectedCardId];
      const nextScale = Number(Math.max(0.8, Math.min(1.5, cur.scale + delta)).toFixed(2));
      return {
        ...prev,
        [selectedCardId]: { ...cur, scale: nextScale },
      };
    });
  };

  const toggleSelectedStyle = () => {
    if (!selectedCardId) return;
    setHudCards((prev) => {
      const cur = prev[selectedCardId];
      return {
        ...prev,
        [selectedCardId]: {
          ...cur,
          style: cur.style === 'transparent' ? 'dark' : 'transparent',
        },
      };
    });
  };

  const centerSelectedCard = () => {
    if (!selectedCardId) return;
    setHudCards((prev) => {
      const cur = prev[selectedCardId];
      return {
        ...prev,
        [selectedCardId]: {
          ...cur,
          xPct: 50,
          yPct: selectedCardId === 'wrcFooter' ? 87 : cur.yPct,
        },
      };
    });
  };

  // Dragging directly over the 16:9 video preview
  const handleCardPointerDown = (
    cardId: HudCardId,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.stopPropagation();
    setSelectedCardId(cardId);
    const card = hudCards[cardId];
    dragSessionRef.current = {
      cardId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startXPct: card.xPct,
      startYPct: card.yPct,
      pointerId: e.pointerId,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
  };

  const handleCardPointerMove = (
    cardId: HudCardId,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const drag = dragSessionRef.current;
    if (!drag || drag.cardId !== cardId || drag.pointerId !== e.pointerId) return;
    const container = previewContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxPct = ((e.clientX - drag.startClientX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startClientY) / rect.height) * 100;

    const minX = cardId === 'wrcFooter' ? 40 : 6;
    const maxX = cardId === 'wrcFooter' ? 60 : 94;
    const nextX = Math.max(minX, Math.min(maxX, drag.startXPct + dxPct));
    const nextY = Math.max(8, Math.min(92, drag.startYPct + dyPct));

    setHudCards((prev) => ({
      ...prev,
      [cardId]: {
        ...prev[cardId],
        xPct: Number(nextX.toFixed(1)),
        yPct: Number(nextY.toFixed(1)),
      },
    }));
  };

  const handleCardPointerEnd = (
    cardId: HudCardId,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const drag = dragSessionRef.current;
    if (!drag || drag.cardId !== cardId || drag.pointerId !== e.pointerId) return;
    dragSessionRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const toggleVideoPlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused || vid.ended) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const stepVideoSeconds = (deltaSec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 999999;
    const nextSec = Math.max(0, Math.min(dur, (vid.currentTime || 0) + deltaSec));
    vid.currentTime = nextSec;
    setVideoCurrentSec(nextSec);
  };

  const stepTelemetryMs = (deltaMs: number) => {
    if (syncLocked) {
      setLockedSyncOffsetMs((prev) => prev + deltaMs);
      return;
    }
    setManualTelemetryMs((prev) => Math.max(0, Math.min(lapTotalMs, prev + deltaMs)));
  };

  const handleLockSyncHere = () => {
    const vid = videoRef.current;
    if (vid && !vid.paused) vid.pause();
    setTelemetryPlaying(false);
    const curVidSec = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
    const offset = Math.round(manualTelemetryMs - curVidSec * 1000);
    setLockedSyncOffsetMs(offset);
    setSyncLocked(true);
    setSyncAccordionOpen(false);
    setActiveElapsedMs(Math.max(0, Math.min(lapTotalMs, curVidSec * 1000 + offset)));
  };

  const handleUnlockSync = () => {
    const vid = videoRef.current;
    if (vid && !vid.paused) vid.pause();
    setTelemetryPlaying(false);
    const curVidSec = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
    const curTelemetry = Math.max(0, Math.min(lapTotalMs, curVidSec * 1000 + lockedSyncOffsetMs));
    setManualTelemetryMs(curTelemetry);
    setSyncLocked(false);
    setSyncAccordionOpen(true);
  };

  const loadGoProListAndThumbs = useCallback(async () => {
    setGoproMediaLoading(true);
    setGoproMediaError(null);
    try {
      const items = await fetchGoProMediaList();
      setGoproMediaList(items);
      if (items.length === 0) {
        setGoproMediaError('Nenhum vídeo MP4 encontrado no cartão SD da GoPro.');
      } else {
        items.slice(0, 12).forEach((item) => {
          void fetchGoProMediaThumbnail(item.thumbUrl).then((src) => {
            if (!src) return;
            setGoproThumbs((prev) => ({ ...prev, [item.id]: src }));
          });
        });
      }
    } catch (err) {
      setGoproMediaError(
        err instanceof Error
          ? `Não foi possível acessar http://10.5.5.9:8080 (${err.message}). Conecte o celular no Wi-Fi da GoPro e tente novamente.`
          : 'Conecte o celular à rede Wi-Fi da GoPro (10.5.5.9) e toque em Atualizar Lista.'
      );
    } finally {
      setGoproMediaLoading(false);
    }
  }, []);

  const handleOpenGoProMediaBrowser = async () => {
    setGoproModalOpen(true);
    setGoproMediaError(null);
    setGoproApStatus(null);

    if (hasPairedGoPro) {
      setGoproApLoading(true);
      const apRes = await enableGoProWifiAP();
      setGoproApLoading(false);
      if (apRes.ok) {
        setGoproApStatus(
          apRes.simulated
            ? `Modo Simulador (${apRes.cameraName}): conecte na GoPro real via Wi-Fi para listar gravações.`
            : `Wi-Fi AP ativado via BLE em "${apRes.cameraName}". Confirme a conexão do celular no Wi-Fi da GoPro.`
        );
      } else if (apRes.error) {
        setGoproApStatus(`Aviso BLE: ${apRes.error}`);
      }
    } else {
      setGoproApStatus(
        'Nenhuma GoPro pareada via BLE. Caso já esteja conectado no Wi-Fi da GoPro, a busca abaixo consultará 10.5.5.9:8080 diretamente.'
      );
    }

    await loadGoProListAndThumbs();
  };

  const handleSelectGoProMediaItem = async (item: GoProMediaItem) => {
    setDownloadingMediaId(item.id);
    setGoproMediaError(null);
    try {
      const downloaded = await downloadGoProMediaVideoUrl(item);
      if (videoUrl && videoUrl.startsWith('blob:')) URL.revokeObjectURL(videoUrl);
      setExportedBlobUrl(null);
      setExportStatus(null);
      setSyncLocked(false);
      setSyncAccordionOpen(true);
      setTelemetryPlaying(false);
      setManualTelemetryMs(0);
      setVideoUrl(downloaded.url);
      setNativeVideoSize(null);
      setLoadedVideoMeta({
        source: 'gopro',
        filename: item.filename,
      });
      setGoproModalOpen(false);
    } catch (err) {
      setGoproMediaError(
        err instanceof Error
          ? err.message
          : 'Falha ao importar o vídeo da GoPro via Wi-Fi.'
      );
    } finally {
      setDownloadingMediaId(null);
    }
  };

  const handleVideoLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (Number.isFinite(vid.duration) && vid.duration > 0) {
      setVideoDurationSec(vid.duration);
    }
    if (vid.videoWidth > 0 && vid.videoHeight > 0) {
      setNativeVideoSize({ width: vid.videoWidth, height: vid.videoHeight });
    }
    setVideoCurrentSec(vid.currentTime || 0);
  };

  const stopExportEarly = useCallback(() => {
    exportAbortRef.current = true;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    const vid = videoRef.current;
    if (vid && !vid.paused) vid.pause();
  }, []);

  const handleExportHudVideo = async () => {
    if (activeLapSamples.length < 2) {
      setExportStatus('Sem amostras GPS suficientes para exportar.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setExportStatus('Seu navegador não suporta exportação de vídeo via MediaRecorder.');
      return;
    }

    const vid = videoRef.current;
    if (videoUrl && !vid) return;

    const liveNativeSize =
      vid && vid.videoWidth > 0 && vid.videoHeight > 0
        ? { width: vid.videoWidth, height: vid.videoHeight }
        : nativeVideoSize;
    if (liveNativeSize && (!nativeVideoSize || nativeVideoSize.width !== liveNativeSize.width)) {
      setNativeVideoSize(liveNativeSize);
    }
    const targetSpec = resolveHudExportTarget(liveNativeSize, exportQuality);

    exportAbortRef.current = false;
    setIsExporting(true);
    setExportStatus(
      `Renderizando ${targetSpec.label} (${Math.round(targetSpec.videoBitsPerSecond / 1_000_000)} Mbps)...`
    );
    if (exportedBlobUrl) {
      URL.revokeObjectURL(exportedBlobUrl);
      setExportedBlobUrl(null);
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetSpec.width;
    canvas.height = targetSpec.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      setIsExporting(false);
      setExportStatus('Falha ao inicializar canvas de exportação.');
      return;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const stream = canvas.captureStream(30);

    if (vid && videoUrl) {
      try {
        const vidWithStream = vid as HTMLVideoElement & {
          captureStream?: () => MediaStream;
          mozCaptureStream?: () => MediaStream;
        };
        const vStream = vidWithStream.captureStream?.() ?? vidWithStream.mozCaptureStream?.();
        vStream?.getAudioTracks().forEach((track) => stream.addTrack(track));
      } catch {
        // Proceed with video-only track
      }
    }

    const mimeCandidates = [
      'video/mp4;codecs=avc1.640033,mp4a.40.2',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const fileExt: 'mp4' | 'webm' = mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
    setExportedFileExt(fileExt);

    let recorder: MediaRecorder;
    if (mimeType) {
      try {
        recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: targetSpec.videoBitsPerSecond,
          audioBitsPerSecond: targetSpec.audioBitsPerSecond,
        });
      } catch {
        try {
          recorder = new MediaRecorder(stream, {
            mimeType,
            videoBitsPerSecond: targetSpec.videoBitsPerSecond,
          });
        } catch {
          recorder = new MediaRecorder(stream, { mimeType });
        }
      }
    } else {
      try {
        recorder = new MediaRecorder(stream, {
          videoBitsPerSecond: targetSpec.videoBitsPerSecond,
          audioBitsPerSecond: targetSpec.audioBitsPerSecond,
        });
      } catch {
        recorder = new MediaRecorder(stream);
      }
    }
    recorderRef.current = recorder;

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, {
          type: mimeType || (fileExt === 'mp4' ? 'video/mp4' : 'video/webm'),
        });
        const url = URL.createObjectURL(blob);
        setExportedBlobUrl(url);
        setIsExporting(false);
        setExportStatus(
          `Vídeo ${targetSpec.label} pronto (.${fileExt})! Baixando arquivo...`
        );
        const a = document.createElement('a');
        a.href = url;
        a.download = `pitstop-hud-volta-${activeLap?.runNumber ?? 1}-${
          targetSpec.is4K ? '4k' : '1080p'
        }.${fileExt}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        resolve();
      };
    });

    recorder.start(250);

    // Snapshot current HUD layout config for consistent export
    const exportCardsSnapshot: Record<HudCardId, HudCardConfig> = {
      wrcFooter: { ...hudCards.wrcFooter },
      speedometer: { ...hudCards.speedometer },
      miniMap: { ...hudCards.miniMap },
      crewCar: { ...hudCards.crewCar },
      gForce: { ...hudCards.gForce },
      timeDelta: { ...hudCards.timeDelta },
    };

    if (vid && videoUrl) {
      const activeOffsetMs = syncLocked
        ? lockedSyncOffsetMs
        : Math.round(manualTelemetryMs - (vid.currentTime || 0) * 1000);
      const startAtSec = syncLocked
        ? Math.max(0, Math.min(vid.duration || Infinity, -activeOffsetMs / 1000))
        : vid.currentTime || 0;

      vid.currentTime = Number.isFinite(vid.duration)
        ? Math.max(0, Math.min(vid.duration, startAtSec))
        : 0;
      await vid.play().catch(() => {});

      const drawLoop = () => {
        if (exportAbortRef.current || vid.ended || vid.paused) {
          if (recorder.state !== 'inactive') recorder.stop();
          return;
        }
        ctx.fillStyle = '#050608';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);

        const elapsedMs = Math.max(0, Math.min(lapTotalMs, vid.currentTime * 1000 + activeOffsetMs));
        const s =
          interpolateSampleAtElapsedMs(activeLapSamples, elapsedMs) ?? activeLapSamples[0];
        let cIdx = 0;
        let bDiff = Infinity;
        for (let i = 0; i < activeLapSamples.length; i += 1) {
          const d = Math.abs(activeLapSamples[i].stageElapsedMs - elapsedMs);
          if (d < bDiff) {
            bDiff = d;
            cIdx = i;
          }
        }
        const deltaSec = computeDeltaSecAtSample(s, referenceSamplesForDelta);
        drawHudOnCanvas(ctx, canvas.width, canvas.height, {
          cards: exportCardsSnapshot,
          sample: s,
          deltaSec,
          miniMapPts: miniMap.pts,
          sampleIndex: cIdx,
          lapLabel: activeLapLabel,
          maxGaugeSpeed,
          crewName,
          carName,
        });
        window.requestAnimationFrame(drawLoop);
      };
      window.requestAnimationFrame(drawLoop);
    } else {
      const exportDurMs = Math.min(18000, Math.max(4000, lapTotalMs));
      const startWall = performance.now();

      const drawTelemetryOnly = () => {
        const wallElapsed = performance.now() - startWall;
        if (exportAbortRef.current || wallElapsed >= exportDurMs) {
          if (recorder.state !== 'inactive') recorder.stop();
          return;
        }
        const simElapsed = (wallElapsed / exportDurMs) * lapTotalMs;
        const s =
          interpolateSampleAtElapsedMs(activeLapSamples, simElapsed) ?? activeLapSamples[0];
        let cIdx = 0;
        let bDiff = Infinity;
        for (let i = 0; i < activeLapSamples.length; i += 1) {
          const d = Math.abs(activeLapSamples[i].stageElapsedMs - simElapsed);
          if (d < bDiff) {
            bDiff = d;
            cIdx = i;
          }
        }
        const deltaSec = computeDeltaSecAtSample(s, referenceSamplesForDelta);
        ctx.fillStyle = '#07090E';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        drawHudOnCanvas(ctx, canvas.width, canvas.height, {
          cards: exportCardsSnapshot,
          sample: s,
          deltaSec,
          miniMapPts: miniMap.pts,
          sampleIndex: cIdx,
          lapLabel: activeLapLabel,
          maxGaugeSpeed,
          crewName,
          carName,
        });
        window.requestAnimationFrame(drawTelemetryOnly);
      };
      window.requestAnimationFrame(drawTelemetryOnly);
    }

    await donePromise;
  };

  // Analog Speedometer geometry in SVG (viewBox 0 0 140 140)
  const spdVal = activeSample ? Math.round(activeSample.speedKmh || 0) : 0;
  const spdFrac = Math.max(0, Math.min(1, spdVal / maxGaugeSpeed));
  const needleAngleDeg = 135 + spdFrac * 270;
  const majorStep = maxGaugeSpeed >= 220 ? 40 : 20;
  const gaugeTicks = useMemo(() => {
    const arr: Array<{ v: number; angRad: number; isMajor: boolean }> = [];
    const step = majorStep / 2;
    for (let v = 0; v <= maxGaugeSpeed; v += step) {
      const angDeg = 135 + (v / maxGaugeSpeed) * 270;
      arr.push({ v, angRad: (angDeg * Math.PI) / 180, isMajor: v % majorStep === 0 });
    }
    return arr;
  }, [maxGaugeSpeed, majorStep]);

  const gX = Math.max(-1.2, Math.min(1.2, activeSample?.accelLatG ?? 0));
  const gY = Math.max(-1.2, Math.min(1.2, activeSample?.accelLongG ?? 0));
  const totalG = activeSample
    ? Math.hypot(activeSample.accelLatG ?? 0, activeSample.accelLongG ?? 0)
    : 0;

  const selectedCard = selectedCardId && hudCards[selectedCardId].visible ? hudCards[selectedCardId] : null;
  const showCrewInputs = hudCards.crewCar.visible || hudCards.wrcFooter.visible;

  return (
    <div className="space-y-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-[var(--ps-text)]">
      {/* Header + Lap Selector */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-['Barlow_Condensed'] text-lg font-extrabold uppercase tracking-wide">
              Vídeo HUD Studio
            </h3>
            {syncLocked && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ps-emerald)]">
                <Lock className="h-3 w-3 shrink-0" />
                <span>SINCRONIA TRAVADA</span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--ps-muted)] tabular-nums">
            Exibindo{' '}
            <strong className="text-[var(--ps-text)]">{activeLapLabel}</strong> (
            {formatStageDuration(activeLap?.totalMs)})
            {loadedVideoMeta ? ` · ${loadedVideoMeta.filename}` : ''}
          </p>
        </div>

        {(lap2 || lap3) && (
          <div className="inline-flex self-start rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-0.5 font-mono text-[11px] tabular-nums">
            <button
              type="button"
              onClick={() => setSelectedLapSlot('v1')}
              className={`min-h-[36px] whitespace-nowrap rounded-md px-2.5 py-1 font-extrabold transition-colors ${
                selectedLapSlot === 'v1'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[var(--ps-emerald)] hover:bg-[var(--ps-card)]'
              }`}
            >
              VOLTA 1
            </button>
            {lap2 && (
              <button
                type="button"
                onClick={() => setSelectedLapSlot('v2')}
                className={`min-h-[36px] whitespace-nowrap rounded-md px-2.5 py-1 font-extrabold transition-colors ${
                  selectedLapSlot === 'v2'
                    ? 'bg-red-600 text-white'
                    : 'text-[var(--ps-danger)] hover:bg-[var(--ps-card)]'
                }`}
              >
                VOLTA 2
              </button>
            )}
            {lap3 && (
              <button
                type="button"
                onClick={() => setSelectedLapSlot('v3')}
                className={`min-h-[36px] whitespace-nowrap rounded-md px-2.5 py-1 font-extrabold transition-colors ${
                  selectedLapSlot === 'v3'
                    ? 'bg-sky-600 text-white'
                    : 'text-sky-500 hover:bg-[var(--ps-card)]'
                }`}
              >
                VOLTA 3
              </button>
            )}
          </div>
        )}
      </div>

      {/* Action Buttons Row: Gallery + Buscar Vídeo da GoPro + Export */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)]">
          <Upload className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
          <span className="truncate">
            {videoUrl ? 'Trocar Vídeo da Galeria' : 'Selecionar Vídeo da Galeria'}
          </span>
          <input
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (videoUrl && videoUrl.startsWith('blob:')) URL.revokeObjectURL(videoUrl);
              setVideoUrl(URL.createObjectURL(file));
              setNativeVideoSize(null);
              setExportedBlobUrl(null);
              setExportStatus(null);
              setSyncLocked(false);
              setSyncAccordionOpen(true);
              setTelemetryPlaying(false);
              setManualTelemetryMs(0);
              setVideoCurrentSec(0);
              setVideoDurationSec(0);
              setLoadedVideoMeta({
                source: 'gallery',
                filename: file.name,
              });
            }}
          />
        </label>

        <button
          type="button"
          onClick={() => {
            void handleOpenGoProMediaBrowser();
          }}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 text-xs font-extrabold text-[var(--ps-text)] hover:border-sky-400 hover:bg-sky-500/20"
        >
          <Camera className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate">BUSCAR VÍDEO DA GOPRO</span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-black uppercase ${
              connectedGoPro
                ? 'bg-emerald-500/20 text-[var(--ps-emerald)]'
                : hasPairedGoPro
                  ? 'bg-amber-500/20 text-[var(--ps-amber)]'
                  : 'bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
            }`}
          >
            {connectedGoPro ? 'Pareada' : hasPairedGoPro ? 'Salva' : 'Wi-Fi'}
          </span>
        </button>

        {isExporting ? (
          <button
            type="button"
            onClick={stopExportEarly}
            className="pitstop-btn-red inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <Square className="h-3 w-3 fill-current" />
            <span>Parar e Salvar</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              void handleExportHudVideo();
            }}
            disabled={activeLapSamples.length < 2}
            className="pitstop-btn-red inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-extrabold disabled:opacity-40"
          >
            <Video className="h-3.5 w-3.5 shrink-0" />
            <span>Exportar Vídeo com HUD</span>
          </button>
        )}
      </div>

      {/* Seletor Rápido de Resolução de Exportação (4K Original vs 1080p Rápido) */}
      <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
            Qualidade de Renderização
          </span>
          <span className="font-mono text-[10px] font-bold text-[var(--ps-emerald)] tabular-nums">
            {nativeVideoSize
              ? `Origem detectada: ${nativeVideoSize.width}×${nativeVideoSize.height}${
                  Math.max(nativeVideoSize.width, nativeVideoSize.height) >= 3840 ? ' · 4K REAL' : ''
                }`
              : 'Auto-detecta 4K 3840×2160 ao carregar vídeo'}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => setExportQuality('original_4k')}
            aria-pressed={exportQuality === 'original_4k'}
            className={`flex min-h-[40px] items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-left text-[11px] font-extrabold transition-colors disabled:opacity-50 ${
              exportQuality === 'original_4k'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-text)] shadow-[0_0_0_1px_rgba(225,6,0,0.35)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)] hover:border-[var(--ps-border-strong)] hover:text-[var(--ps-text)]'
            }`}
          >
            <span className="truncate">Qualidade Máxima / 4K Original</span>
            <span className="shrink-0 rounded bg-[#E10600]/20 px-1.5 py-0.5 font-mono text-[9px] font-black text-[#FF4D4D] uppercase">
              {nativeVideoSize && Math.max(nativeVideoSize.width, nativeVideoSize.height) >= 3840
                ? '45 Mbps'
                : 'Nativo'}
            </span>
          </button>

          <button
            type="button"
            disabled={isExporting}
            onClick={() => setExportQuality('fast_1080p')}
            aria-pressed={exportQuality === 'fast_1080p'}
            className={`flex min-h-[40px] items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-left text-[11px] font-extrabold transition-colors disabled:opacity-50 ${
              exportQuality === 'fast_1080p'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-text)] shadow-[0_0_0_1px_rgba(225,6,0,0.35)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)] hover:border-[var(--ps-border-strong)] hover:text-[var(--ps-text)]'
            }`}
          >
            <span className="truncate">1080p Rápido (WhatsApp / Reels)</span>
            <span className="shrink-0 rounded bg-[var(--ps-card)] px-1.5 py-0.5 font-mono text-[9px] font-black text-[var(--ps-muted)] uppercase">
              18 Mbps
            </span>
          </button>
        </div>
      </div>

      {/* 1. Presets Prontos de Layout */}
      <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
            Presets de Layout
          </span>
          <span className="text-[10px] text-[var(--ps-muted)]">
            Toque e arraste qualquer card sobre o vídeo
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {HUD_PRESETS.map((preset) => {
            const isActive = activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                aria-pressed={isActive}
                title={preset.subtitle}
                className={`min-h-[40px] whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-center text-[11px] font-extrabold transition-colors ${
                  isActive
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-text)] shadow-[0_0_0_1px_rgba(225,6,0,0.35)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)] hover:border-[var(--ps-border-strong)] hover:text-[var(--ps-text)]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Interactive 16:9 Video + Modular Draggable HUD Overlay */}
      <div
        ref={previewContainerRef}
        onClick={() => setSelectedCardId(null)}
        className="relative aspect-video w-full overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[#050608] select-none"
      >
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            controls
            playsInline
            onLoadedMetadata={handleVideoLoadedMetadata}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center">
            <Film className="h-8 w-8 text-zinc-600" />
            <p className="mt-2 max-w-sm text-xs text-zinc-400">
              Selecione um vídeo da galeria ou da GoPro, ou pré-configure seus cards HUD acima.
            </p>
          </div>
        )}

        {/* Vertical 9:16 Safe-Zone Guide (Interactive preview only — never exported) */}
        {activePreset === 'reels_9_16' && (
          <div className="pointer-events-none absolute inset-y-0 left-[28%] right-[28%] border-x border-dashed border-red-500/45 bg-red-500/[0.03]">
            <span className="absolute top-1.5 left-1/2 -translate-x-1/2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wider text-red-400 uppercase">
              Zona Segura 9:16
            </span>
          </div>
        )}

        {/* Modular Overlay Layer */}
        {activeSample && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            {/* A. Rodapé Transparente WRC */}
            {hudCards.wrcFooter.visible && (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleCardPointerDown('wrcFooter', e)}
                onPointerMove={(e) => handleCardPointerMove('wrcFooter', e)}
                onPointerUp={(e) => handleCardPointerEnd('wrcFooter', e)}
                onPointerCancel={(e) => handleCardPointerEnd('wrcFooter', e)}
                style={{
                  left: `${hudCards.wrcFooter.xPct}%`,
                  top: `${hudCards.wrcFooter.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${hudCards.wrcFooter.scale})`,
                }}
                className={`pointer-events-auto absolute w-[94%] max-w-[96%] touch-none cursor-grab active:cursor-grabbing rounded-xl transition-shadow ${
                  selectedCardId === 'wrcFooter'
                    ? 'ring-2 ring-[#EF233C] ring-offset-1 ring-offset-black/40'
                    : ''
                }`}
              >
                <div
                  className={`relative flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 sm:px-4 sm:py-2.5 ${
                    hudCards.wrcFooter.style === 'dark'
                      ? 'border border-white/15 bg-[#090A0D]/90 backdrop-blur-xs'
                      : 'bg-gradient-to-t from-black/95 via-black/70 to-transparent'
                  }`}
                >
                  {/* Top or bottom subtle WRC red accent line */}
                  <div
                    className={`pointer-events-none absolute inset-x-4 h-0.5 bg-[#E10600] ${
                      hudCards.wrcFooter.style === 'dark' ? 'top-0' : 'bottom-0'
                    }`}
                  />

                  {/* Left: Dupla / Carro */}
                  <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                    <span className="h-6 sm:h-8 w-1 shrink-0 bg-[#E10600]" />
                    <div className="min-w-0 leading-tight">
                      <p className="truncate text-[10px] sm:text-sm font-extrabold text-white drop-shadow">
                        {crewName || 'Piloto / Navegador'}
                      </p>
                      <p className="truncate font-mono text-[8px] sm:text-[10px] font-bold text-zinc-300 uppercase">
                        {carName || 'Rally 4x4'} · {activeLapLabel}
                      </p>
                    </div>
                  </div>

                  {/* Center: Velocidade + Tempo + Delta */}
                  <div className="flex shrink-0 items-center gap-2.5 sm:gap-5 font-mono tabular-nums">
                    <div className="flex items-baseline gap-1">
                      <span className="text-xl sm:text-3xl font-black text-white leading-none drop-shadow">
                        {spdVal}
                      </span>
                      <span className="text-[8px] sm:text-[10px] font-extrabold text-[#E10600]">
                        KM/H
                      </span>
                    </div>

                    <div className="hidden xs:block h-7 w-px bg-white/20 sm:block" />

                    <div className="text-right leading-tight">
                      <p className="hidden sm:block text-[8px] font-bold text-zinc-400 uppercase">
                        Tempo
                      </p>
                      <p className="text-[11px] sm:text-base font-black text-white">
                        {formatStageDuration(activeSample.stageElapsedMs)}
                      </p>
                    </div>

                    <div className="text-right leading-tight">
                      <p className="hidden sm:block text-[8px] font-bold text-zinc-400 uppercase">
                        Delta
                      </p>
                      <p
                        className="text-[11px] sm:text-sm font-black"
                        style={{ color: activeDeltaUi.color }}
                      >
                        {activeDeltaUi.text}
                      </p>
                    </div>
                  </div>

                  {/* Right Corner: Minimapa */}
                  <div className="shrink-0">
                    <svg
                      viewBox="0 0 120 92"
                      className="h-8 w-10 sm:h-12 sm:w-16 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]"
                      aria-label="Traçado no rodapé"
                    >
                      {miniMap.polyline && (
                        <>
                          <polyline
                            fill="none"
                            stroke="rgba(0,0,0,0.72)"
                            strokeWidth="3.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={miniMap.polyline}
                          />
                          <polyline
                            fill="none"
                            stroke="#FFFFFF"
                            strokeWidth="1.9"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={miniMap.polyline}
                          />
                        </>
                      )}
                      {activeMapPt && (
                        <circle
                          cx={activeMapPt.x}
                          cy={activeMapPt.y}
                          r="4"
                          fill="#E10600"
                          stroke="#FFFFFF"
                          strokeWidth="1.4"
                        />
                      )}
                    </svg>
                  </div>
                </div>
              </div>
            )}

            {/* B. Minimapa GPS */}
            {hudCards.miniMap.visible && (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleCardPointerDown('miniMap', e)}
                onPointerMove={(e) => handleCardPointerMove('miniMap', e)}
                onPointerUp={(e) => handleCardPointerEnd('miniMap', e)}
                onPointerCancel={(e) => handleCardPointerEnd('miniMap', e)}
                style={{
                  left: `${hudCards.miniMap.xPct}%`,
                  top: `${hudCards.miniMap.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${hudCards.miniMap.scale})`,
                }}
                className={`pointer-events-auto absolute touch-none cursor-grab active:cursor-grabbing rounded-xl p-1 sm:p-1.5 ${
                  hudCards.miniMap.style === 'dark'
                    ? 'border border-white/15 bg-[#090A0D]/85 backdrop-blur-xs'
                    : ''
                } ${
                  selectedCardId === 'miniMap'
                    ? 'ring-2 ring-[#EF233C] ring-offset-1 ring-offset-black/40'
                    : ''
                }`}
              >
                <svg
                  viewBox="0 0 120 92"
                  className="h-11 w-14 sm:h-16 sm:w-20 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
                  aria-label="Minimapa GPS"
                >
                  {miniMap.polyline && (
                    <>
                      <polyline
                        fill="none"
                        stroke="rgba(0,0,0,0.72)"
                        strokeWidth="3.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={miniMap.polyline}
                      />
                      <polyline
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={miniMap.polyline}
                      />
                    </>
                  )}
                  {activeMapPt && (
                    <g>
                      <circle
                        cx={activeMapPt.x}
                        cy={activeMapPt.y}
                        r="5.5"
                        fill="rgba(225, 6, 0, 0.45)"
                      />
                      <circle
                        cx={activeMapPt.x}
                        cy={activeMapPt.y}
                        r="3.2"
                        fill="#E10600"
                        stroke="#FFFFFF"
                        strokeWidth="1.3"
                      />
                    </g>
                  )}
                </svg>
              </div>
            )}

            {/* C. Tempo & Delta */}
            {hudCards.timeDelta.visible && (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleCardPointerDown('timeDelta', e)}
                onPointerMove={(e) => handleCardPointerMove('timeDelta', e)}
                onPointerUp={(e) => handleCardPointerEnd('timeDelta', e)}
                onPointerCancel={(e) => handleCardPointerEnd('timeDelta', e)}
                style={{
                  left: `${hudCards.timeDelta.xPct}%`,
                  top: `${hudCards.timeDelta.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${hudCards.timeDelta.scale})`,
                }}
                className={`pointer-events-auto absolute touch-none cursor-grab active:cursor-grabbing rounded-xl px-2.5 py-1 sm:px-3 sm:py-1.5 text-right font-mono tabular-nums ${
                  hudCards.timeDelta.style === 'dark'
                    ? 'border border-white/15 bg-[#090A0D]/85 backdrop-blur-xs'
                    : 'drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]'
                } ${
                  selectedCardId === 'timeDelta'
                    ? 'ring-2 ring-[#EF233C] ring-offset-1 ring-offset-black/40'
                    : ''
                }`}
              >
                {hudCards.timeDelta.style === 'dark' && (
                  <div className="mb-0.5 ml-auto h-0.5 w-8 bg-[#E10600]" />
                )}
                <p className="text-[8px] sm:text-[9px] font-bold tracking-wider text-zinc-300 uppercase leading-none">
                  {activeLapLabel}
                </p>
                <p className="mt-0.5 text-xs sm:text-base font-black text-white leading-tight">
                  {formatStageDuration(activeSample.stageElapsedMs)}
                </p>
                <p
                  className="text-[9px] sm:text-[11px] font-black leading-none mt-0.5"
                  style={{ color: activeDeltaUi.color }}
                >
                  Δ {activeDeltaUi.text}
                </p>
              </div>
            )}

            {/* D. Dupla / Carro */}
            {hudCards.crewCar.visible && (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleCardPointerDown('crewCar', e)}
                onPointerMove={(e) => handleCardPointerMove('crewCar', e)}
                onPointerUp={(e) => handleCardPointerEnd('crewCar', e)}
                onPointerCancel={(e) => handleCardPointerEnd('crewCar', e)}
                style={{
                  left: `${hudCards.crewCar.xPct}%`,
                  top: `${hudCards.crewCar.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${hudCards.crewCar.scale})`,
                }}
                className={`pointer-events-auto absolute touch-none cursor-grab active:cursor-grabbing rounded-lg px-2.5 py-1.5 sm:px-3 sm:py-2 ${
                  hudCards.crewCar.style === 'dark'
                    ? 'border border-white/15 bg-[#090A0D]/85 backdrop-blur-xs'
                    : 'drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]'
                } ${
                  selectedCardId === 'crewCar'
                    ? 'ring-2 ring-[#EF233C] ring-offset-1 ring-offset-black/40'
                    : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="h-5 sm:h-6 w-1 shrink-0 bg-[#E10600]" />
                  <div className="min-w-0 leading-tight">
                    <p className="whitespace-nowrap text-[10px] sm:text-xs font-extrabold text-white">
                      {crewName || 'Piloto / Navegador'}
                    </p>
                    <p className="whitespace-nowrap font-mono text-[8px] sm:text-[10px] font-bold text-zinc-300 uppercase">
                      {carName || 'Rally 4x4'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* E. Força G */}
            {hudCards.gForce.visible && (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleCardPointerDown('gForce', e)}
                onPointerMove={(e) => handleCardPointerMove('gForce', e)}
                onPointerUp={(e) => handleCardPointerEnd('gForce', e)}
                onPointerCancel={(e) => handleCardPointerEnd('gForce', e)}
                style={{
                  left: `${hudCards.gForce.xPct}%`,
                  top: `${hudCards.gForce.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${hudCards.gForce.scale})`,
                }}
                className={`pointer-events-auto absolute flex flex-col items-center touch-none cursor-grab active:cursor-grabbing rounded-xl p-1 ${
                  selectedCardId === 'gForce'
                    ? 'ring-2 ring-[#EF233C] ring-offset-1 ring-offset-black/40'
                    : ''
                }`}
              >
                <div
                  className={`relative h-12 w-12 sm:h-16 sm:w-16 rounded-full border ${
                    hudCards.gForce.style === 'dark'
                      ? 'border-white/25 bg-[#090A0D]/85 backdrop-blur-xs'
                      : 'border-white/40 bg-black/25'
                  }`}
                >
                  <div className="absolute inset-2.5 sm:inset-3.5 rounded-full border border-white/20" />
                  <div className="absolute inset-x-1 top-1/2 h-px bg-white/20" />
                  <div className="absolute inset-y-1 left-1/2 w-px bg-white/20" />
                  <div
                    className="absolute h-2 w-2 sm:h-2.5 sm:w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-[#FF2A2A] shadow-[0_0_6px_rgba(255,42,42,0.9)] transition-all duration-75"
                    style={{
                      left: `${50 + (gX / 1.2) * 38}%`,
                      top: `${50 - (gY / 1.2) * 38}%`,
                    }}
                  />
                </div>
                <span className="mt-0.5 rounded bg-black/50 px-1 py-0.5 font-mono text-[8px] sm:text-[10px] font-black text-white tabular-nums">
                  {totalG.toFixed(2)} G
                </span>
              </div>
            )}

            {/* F. Velocímetro (Transparente = Digital Limpo | Card Escuro = Conta-Giros Motorsport) */}
            {hudCards.speedometer.visible && (
              <div
                role="button"
                tabIndex={0}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handleCardPointerDown('speedometer', e)}
                onPointerMove={(e) => handleCardPointerMove('speedometer', e)}
                onPointerUp={(e) => handleCardPointerEnd('speedometer', e)}
                onPointerCancel={(e) => handleCardPointerEnd('speedometer', e)}
                style={{
                  left: `${hudCards.speedometer.xPct}%`,
                  top: `${hudCards.speedometer.yPct}%`,
                  transform: `translate(-50%, -50%) scale(${hudCards.speedometer.scale})`,
                }}
                className={`pointer-events-auto absolute touch-none cursor-grab active:cursor-grabbing rounded-2xl ${
                  selectedCardId === 'speedometer'
                    ? 'ring-2 ring-[#EF233C] ring-offset-1 ring-offset-black/40'
                    : ''
                }`}
              >
                {hudCards.speedometer.style === 'transparent' ? (
                  <div className="flex flex-col items-center px-2 py-1 font-mono tabular-nums drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
                    <span className="text-xl sm:text-3xl font-black leading-none text-white">
                      {spdVal}
                    </span>
                    <div className="mt-1 h-1 w-12 sm:w-16 overflow-hidden rounded-full bg-white/25">
                      <div
                        className="h-full bg-[#E10600]"
                        style={{ width: `${Math.round(spdFrac * 100)}%` }}
                      />
                    </div>
                    <span className="mt-0.5 text-[7px] sm:text-[9px] font-extrabold tracking-widest text-zinc-200">
                      KM/H
                    </span>
                  </div>
                ) : (
                  <div className="relative h-16 w-16 sm:h-22 sm:w-22 rounded-full border border-white/25 bg-[#090A0D]/85 backdrop-blur-xs">
                    <svg viewBox="0 0 140 140" className="h-full w-full">
                      {gaugeTicks.map((t) => {
                        const rOuter = 62;
                        const rInner = t.isMajor ? 53 : 57;
                        const x1 = 70 + Math.cos(t.angRad) * rInner;
                        const y1 = 70 + Math.sin(t.angRad) * rInner;
                        const x2 = 70 + Math.cos(t.angRad) * rOuter;
                        const y2 = 70 + Math.sin(t.angRad) * rOuter;
                        const tx = 70 + Math.cos(t.angRad) * 41;
                        const ty = 70 + Math.sin(t.angRad) * 41;
                        const isRedZone = t.v >= maxGaugeSpeed * 0.8;
                        return (
                          <g key={t.v}>
                            <line
                              x1={x1}
                              y1={y1}
                              x2={x2}
                              y2={y2}
                              stroke={isRedZone ? '#FF2A2A' : '#E2E8F0'}
                              strokeWidth={t.isMajor ? 2.2 : 1.2}
                            />
                            {t.isMajor && (
                              <text
                                x={tx}
                                y={ty}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill="#CBD5E1"
                                fontSize="8.5"
                                fontFamily="monospace"
                                fontWeight="700"
                              >
                                {t.v}
                              </text>
                            )}
                          </g>
                        );
                      })}

                      <g transform={`rotate(${needleAngleDeg} 70 70)`}>
                        <line
                          x1="70"
                          y1="70"
                          x2="122"
                          y2="70"
                          stroke="#FF2A2A"
                          strokeWidth="3.2"
                          strokeLinecap="round"
                        />
                      </g>
                      <circle cx="70" cy="70" r="4.5" fill="#FF2A2A" stroke="#FFFFFF" strokeWidth="1.4" />

                      <circle cx="70" cy="96" r="22" fill="rgba(0,0,0,0.8)" />
                      <text
                        x="70"
                        y="98"
                        textAnchor="middle"
                        fill="#FFFFFF"
                        fontSize="22"
                        fontFamily="monospace"
                        fontWeight="900"
                      >
                        {spdVal}
                      </text>
                      <text
                        x="70"
                        y="110"
                        textAnchor="middle"
                        fill="#94A3B8"
                        fontSize="7.5"
                        fontFamily="monospace"
                        fontWeight="700"
                      >
                        KM/H
                      </text>
                    </svg>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Barra de Ajuste Rápido do Card Selecionado */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3 py-2 text-xs">
        {selectedCard ? (
          <>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#E10600]" />
              <span className="font-extrabold text-[var(--ps-text)]">
                {HUD_CARD_META[selectedCard.id].label}
              </span>
              <span className="font-mono text-[10px] text-[var(--ps-muted)] tabular-nums">
                ({Math.round(selectedCard.xPct)}%, {Math.round(selectedCard.yPct)}%)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Escala - / + */}
              <div className="inline-flex items-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]">
                <button
                  type="button"
                  onClick={() => adjustSelectedScale(-0.1)}
                  disabled={selectedCard.scale <= 0.8}
                  aria-label="Diminuir tamanho do card"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center text-[var(--ps-text)] hover:text-[var(--ps-accent)] disabled:opacity-35"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono text-[11px] font-extrabold text-[var(--ps-text)] tabular-nums">
                  {Math.round(selectedCard.scale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => adjustSelectedScale(0.1)}
                  disabled={selectedCard.scale >= 1.5}
                  aria-label="Aumentar tamanho do card"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center text-[var(--ps-text)] hover:text-[var(--ps-accent)] disabled:opacity-35"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Alternar Fundo Transparente vs Card Escuro */}
              <button
                type="button"
                onClick={toggleSelectedStyle}
                className="min-h-[38px] whitespace-nowrap rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
              >
                {selectedCard.style === 'transparent' ? 'Fundo Transparente' : 'Card Escuro'}
              </button>

              {/* Centralizar */}
              <button
                type="button"
                onClick={centerSelectedCard}
                className="inline-flex min-h-[38px] whitespace-nowrap items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
              >
                <AlignCenterHorizontal className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Centralizar</span>
              </button>
            </div>
          </>
        ) : (
          <p className="py-1 text-[11px] text-[var(--ps-muted)]">
            Toque em um card sobre o vídeo para ajustar tamanho (80%–150%), fundo ou posição.
          </p>
        )}
      </div>

      {/* 4. Exibição Rápida dos Cards (Grid Compacto Modular) */}
      <div className="space-y-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
            Exibição Rápida dos Cards
          </span>
          <span className="font-mono text-[10px] text-[var(--ps-muted)] tabular-nums">
            {HUD_CARD_ORDER.filter((id) => hudCards[id].visible).length}/6 ativos
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {HUD_CARD_ORDER.map((id) => {
            const active = hudCards[id].visible;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleToggleCard(id)}
                aria-pressed={active}
                className={`flex min-h-[40px] items-center justify-between gap-1.5 rounded-lg border px-2.5 text-left text-[11px] font-bold transition-colors ${
                  active
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-text)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)] hover:border-[var(--ps-border-strong)]'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  {id === 'speedometer' && <Gauge className="h-3.5 w-3.5 shrink-0" />}
                  {id === 'miniMap' && <MapPin className="h-3.5 w-3.5 shrink-0" />}
                  {id === 'crewCar' && <UserCheck className="h-3.5 w-3.5 shrink-0" />}
                  {id === 'timeDelta' && <Clock className="h-3.5 w-3.5 shrink-0" />}
                  {(id === 'wrcFooter' || id === 'gForce') && (
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        active ? 'bg-[#E10600]' : 'bg-zinc-600'
                      }`}
                    />
                  )}
                  <span className="truncate">{HUD_CARD_META[id].label}</span>
                </span>
                <span
                  className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-black uppercase ${
                    active ? 'bg-[#E10600] text-white' : 'bg-[var(--ps-card)] text-zinc-500'
                  }`}
                >
                  {active ? 'ON' : 'OFF'}
                </span>
              </button>
            );
          })}
        </div>

        {showCrewInputs && (
          <div className="grid grid-cols-1 gap-2 border-t border-[var(--ps-border)] pt-2 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                Dupla (Piloto / Navegador)
              </span>
              <input
                type="text"
                value={crewName}
                onChange={(e) => setCrewName(e.target.value)}
                placeholder="Ex: Silva / Costa"
                className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                Carro / Categoria
              </span>
              <input
                type="text"
                value={carName}
                onChange={(e) => setCarName(e.target.value)}
                placeholder="Ex: Rally 4x4 · #14"
                className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
            </label>
          </div>
        )}
      </div>

      {/* 5. Acordeão Retrátil: Sincronização Manual Vídeo <-> Telemetria */}
      <div className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] font-mono text-xs tabular-nums">
        <button
          type="button"
          onClick={() => setSyncAccordionOpen((o) => !o)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--ps-surface)]"
        >
          <div className="flex min-w-0 items-center gap-2">
            {syncLocked ? (
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--ps-emerald)]" />
            ) : (
              <Unlock className="h-3.5 w-3.5 shrink-0 text-[var(--ps-amber)]" />
            )}
            <span className="truncate text-[11px] font-extrabold text-[var(--ps-text)]">
              {syncLocked
                ? 'Passo 1 · Sincronia Travada'
                : 'Passo 1 · Alinhe Vídeo e Telemetria separadamente'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                syncLocked
                  ? 'bg-emerald-500/15 text-[var(--ps-emerald)]'
                  : 'bg-amber-500/15 text-[var(--ps-amber)]'
              }`}
            >
              {syncLocked ? 'Travada' : 'Alinhar'}
            </span>
            {syncAccordionOpen ? (
              <ChevronUp className="h-4 w-4 text-[var(--ps-muted)]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[var(--ps-muted)]" />
            )}
          </div>
        </button>

        {syncAccordionOpen && (
          <div className="space-y-3 border-t border-[var(--ps-border)] p-3">
            {!syncLocked ? (
              <>
                <p className="text-[10px] text-[var(--ps-muted)]">
                  Pause o vídeo na largada, posicione o ponto da telemetria no mapa e toque em Travar Sincronia.
                </p>

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {/* Controle Independente: VÍDEO */}
                  <div className="space-y-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                        Vídeo
                      </span>
                      <span className="text-[11px] font-bold text-[var(--ps-muted)]">
                        {formatVideoClockSec(videoCurrentSec)} / {formatVideoClockSec(videoDurationSec)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!videoUrl}
                        onClick={toggleVideoPlay}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-[11px] font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-40"
                      >
                        {videoPlaying ? (
                          <>
                            <Pause className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
                            <span>Pausar</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                            <span>Play</span>
                          </>
                        )}
                      </button>

                      {[-0.5, -0.1, 0.1, 0.5].map((secDelta) => (
                        <button
                          key={`vid-${secDelta}`}
                          type="button"
                          disabled={!videoUrl}
                          onClick={() => stepVideoSeconds(secDelta)}
                          className="min-h-[38px] flex-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-1.5 text-[10px] font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-40"
                        >
                          {secDelta > 0 ? `+${secDelta.toFixed(1)}s` : `${secDelta.toFixed(1)}s`}
                        </button>
                      ))}
                    </div>

                    <input
                      type="range"
                      aria-label="Linha do tempo do vídeo"
                      disabled={!videoUrl || videoDurationSec <= 0}
                      min={0}
                      max={Math.max(1, videoDurationSec)}
                      step={0.05}
                      value={Math.min(videoCurrentSec, Math.max(1, videoDurationSec))}
                      onChange={(e) => {
                        const nextSec = Number(e.target.value);
                        if (videoRef.current) videoRef.current.currentTime = nextSec;
                        setVideoCurrentSec(nextSec);
                      }}
                      className="w-full accent-[var(--ps-accent)] disabled:opacity-40"
                    />
                  </div>

                  {/* Controle Independente: TELEMETRIA */}
                  <div className="space-y-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold tracking-wide text-[var(--ps-emerald)] uppercase">
                        Telemetria ({activeLapLabel})
                      </span>
                      <span className="text-[11px] font-bold text-[var(--ps-text)]">
                        {formatStageDuration(manualTelemetryMs)} / {formatStageDuration(lapTotalMs)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={activeLapSamples.length < 2}
                        onClick={() => setTelemetryPlaying((p) => !p)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-[11px] font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-emerald)] disabled:opacity-40"
                      >
                        {telemetryPlaying ? (
                          <>
                            <Pause className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
                            <span>Pausar</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                            <span>Play</span>
                          </>
                        )}
                      </button>

                      {[-500, -100, 100, 500].map((msDelta) => (
                        <button
                          key={`tel-${msDelta}`}
                          type="button"
                          disabled={activeLapSamples.length < 2}
                          onClick={() => stepTelemetryMs(msDelta)}
                          className="min-h-[38px] flex-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-1.5 text-[10px] font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-emerald)] disabled:opacity-40"
                        >
                          {msDelta > 0
                            ? `+${(msDelta / 1000).toFixed(1)}s`
                            : `${(msDelta / 1000).toFixed(1)}s`}
                        </button>
                      ))}
                    </div>

                    <input
                      type="range"
                      aria-label="Linha do tempo da telemetria"
                      disabled={activeLapSamples.length < 2}
                      min={0}
                      max={lapTotalMs}
                      step={50}
                      value={Math.min(manualTelemetryMs, lapTotalMs)}
                      onChange={(e) => {
                        setTelemetryPlaying(false);
                        setManualTelemetryMs(Number(e.target.value));
                      }}
                      className="w-full accent-[var(--ps-emerald)] disabled:opacity-40"
                    />
                  </div>
                </div>

                {/* Botão Travar Sincronia Aqui (recolhe o acordeão automaticamente) */}
                <button
                  type="button"
                  disabled={!videoUrl || activeLapSamples.length < 2}
                  onClick={handleLockSyncHere}
                  className="pitstop-btn-red flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-extrabold uppercase tracking-wide disabled:opacity-40"
                >
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>Travar Sincronia Aqui</span>
                </button>
              </>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0 text-[var(--ps-emerald)]" />
                    <div>
                      <p className="text-xs font-extrabold text-[var(--ps-emerald)]">
                        Sincronia Travada · Vídeo e Telemetria juntos
                      </p>
                      <p className="text-[10px] text-[var(--ps-muted)]">
                        Dê Play no vídeo para reproduzir e exportar com o HUD alinhado.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleUnlockSync}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                  >
                    <Unlock className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
                    <span>Destravar / Ajustar</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={!videoUrl}
                    onClick={toggleVideoPlay}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3.5 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                  >
                    {videoPlaying ? (
                      <>
                        <Pause className="h-4 w-4 text-[var(--ps-amber)]" />
                        <span>Pausar Vídeo</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 text-[var(--ps-emerald)]" />
                        <span>Reproduzir Juntos</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <span className="mr-1 text-[10px] text-[var(--ps-muted)]">Microajuste:</span>
                    {[-500, -100, 100, 500].map((msDelta) => (
                      <button
                        key={`locked-${msDelta}`}
                        type="button"
                        onClick={() => stepTelemetryMs(msDelta)}
                        className="min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2 text-[10px] font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-emerald)]"
                      >
                        {msDelta > 0
                          ? `+${(msDelta / 1000).toFixed(1)}s`
                          : `${(msDelta / 1000).toFixed(1)}s`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {(exportStatus || exportedBlobUrl) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] px-3 py-2 text-[11px]">
            <span className="font-bold text-[var(--ps-emerald)]">
              {exportStatus || 'Exportação concluída!'}
            </span>
            {exportedBlobUrl && (
              <a
                href={exportedBlobUrl}
                download={`pitstop-hud-volta-${activeLap?.runNumber ?? 1}-${
                  exportQuality === 'original_4k' ? '4k' : '1080p'
                }.${exportedFileExt}`}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-emerald)] bg-emerald-500/15 px-2.5 py-1 font-extrabold text-[var(--ps-emerald)] hover:bg-emerald-500/25"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Baixar Vídeo (.{exportedFileExt})</span>
              </a>
            )}
          </div>
        )}
      </div>

      {/* Modal: Buscador de Mídia da GoPro (Wi-Fi AP BLE 0x17 + HTTP 10.5.5.9:8080/gp/gpMediaList) */}
      {goproModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Wifi className="h-4 w-4 text-sky-400" />
                <div>
                  <h4 className="font-['Barlow_Condensed'] text-lg font-extrabold uppercase tracking-wide">
                    Mídia da GoPro via Wi-Fi
                  </h4>
                  <p className="text-[11px] text-[var(--ps-muted)]">
                    {connectedGoPro
                      ? `Câmera BLE: ${getGoProDisplayName(connectedGoPro)}`
                      : 'Consulta direta em http://10.5.5.9:8080/gp/gpMediaList'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGoproModalOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                aria-label="Fechar buscador da GoPro"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 overflow-y-auto p-4">
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <p className="font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                      {goproApLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                      )}
                      <span>1. Ponto de Acesso Wi-Fi da GoPro</span>
                    </p>
                    <p className="text-[11px] text-[var(--ps-muted)] leading-snug">
                      {goproApStatus ||
                        'Ative o Wi-Fi da câmera (via BLE) e conecte este aparelho na rede Wi-Fi da GoPro.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {hasPairedGoPro && (
                    <button
                      type="button"
                      disabled={goproApLoading}
                      onClick={async () => {
                        setGoproApLoading(true);
                        const res = await enableGoProWifiAP();
                        setGoproApLoading(false);
                        setGoproApStatus(
                          res.ok
                            ? `Wi-Fi AP ativado via BLE em "${res.cameraName}". Conecte na rede Wi-Fi da GoPro.`
                            : res.error || 'Falha ao ativar Wi-Fi AP via BLE.'
                        );
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-sky-400 disabled:opacity-50"
                    >
                      <Wifi className="h-3.5 w-3.5 text-sky-400" />
                      <span>Ativar Wi-Fi via BLE</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={goproMediaLoading}
                    onClick={() => {
                      void loadGoProListAndThumbs();
                    }}
                    className="pitstop-btn-red inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-[11px] font-extrabold disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${goproMediaLoading ? 'animate-spin' : ''}`}
                    />
                    <span>{goproMediaLoading ? 'Buscando...' : 'Atualizar Lista'}</span>
                  </button>
                </div>
              </div>

              {goproMediaError && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-[var(--ps-amber)]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{goproMediaError}</span>
                </div>
              )}

              {goproMediaLoading && goproMediaList.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-xs text-[var(--ps-muted)]">
                  <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
                  <span className="mt-2">Consultando cartão SD em 10.5.5.9:8080...</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {goproMediaList.map((item) => {
                    const thumbSrc = goproThumbs[item.id];
                    const isDownloading = downloadingMediaId === item.id;
                    const nearActiveLap =
                      Boolean(activeLap && item.createdAtMs > 0) &&
                      Math.abs((activeLap?.startedAtMs ?? 0) - item.createdAtMs) <= 30 * 60 * 1000;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={Boolean(downloadingMediaId)}
                        onClick={() => {
                          void handleSelectGoProMediaItem(item);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5 text-left transition-colors hover:border-sky-400 disabled:opacity-60"
                      >
                        <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-[var(--ps-border)] bg-black">
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt={item.filename}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-zinc-600">
                              <Film className="h-5 w-5" />
                            </div>
                          )}
                          {isDownloading && (
                            <div className="absolute inset-0 flex items-center justify-center bg-black/70">
                              <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-xs font-extrabold text-[var(--ps-text)]">
                              {item.filename}
                            </span>
                            {nearActiveLap && (
                              <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-black text-[var(--ps-emerald)] uppercase">
                                Volta Match
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                            <span>{formatMediaDate(item.createdAtMs)}</span>
                            <span>{formatFileSize(item.sizeBytes)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
