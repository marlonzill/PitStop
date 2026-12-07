import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Box,
  Compass,
  Crosshair,
  Globe,
  Layers,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Plus,
} from 'lucide-react';
import {
  drawCachedOrUpscaledTileOnCanvas,
  drawOfflineFallbackGridOnCanvas,
  drawTileFromMemoryCacheSync,
  type OfflineTileLayerKind,
} from '../utils/offlineMapsService';
import {
  buildMarcoArrowGeometry,
  buildMarcoGateLineString,
  computeSampleGForces,
  decimateSamplesForDisplay,
  haversineMetersVel,
  interpolateSampleAtDist,
  simplifyTraceDouglasPeucker,
  type GeoWaypoint,
  type RouteQuickNote,
  type TrapKind,
  type VelocitySample,
  type VelocityTrap,
} from '../utils/velocityEngine';

export interface MapPolylineLayer {
  id: string;
  name: string;
  description?: string;
  color: string;
  trace: VelocitySample[];
  active?: boolean;
}

export interface MapStagePin {
  id: string;
  trackId: string;
  trackName: string;
  kind: 'start' | 'finish';
  label: string;
  lat: number;
  lon: number;
  color?: string;
}

export interface OfflineCoverageOverlayBox {
  id: string;
  name: string;
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
}

// Centro padrão em Erechim, RS (-27.6344, -52.2739)
const ERECHIM_LATLON: [number, number] = [-27.6344, -52.2739];

type MapStyleId = 'streets' | 'satellite' | 'hybrid';

interface MapStyleOption {
  id: MapStyleId;
  label: string;
}

const MAP_STYLES: MapStyleOption[] = [
  { id: 'streets', label: 'Ruas' },
  { id: 'satellite', label: 'Satélite' },
  { id: 'hybrid', label: 'Híbrido' },
];

interface ReplayVehiclePose {
  lat: number;
  lon: number;
  headingDeg: number | null;
  speedKmh?: number | null;
}

type VehicleVariant = 'default' | 'lapA' | 'lapB' | 'lap1' | 'lap2' | 'lap3';

interface VelocityMapboxViewProps {
  trackId: string;
  editableTrace: VelocitySample[];
  traceColor?: string;
  multiTraces?: MapPolylineLayer[];
  stagePins?: MapStagePin[];
  waypoints?: GeoWaypoint[];
  guideTrace?: VelocitySample[];
  ghostTrace?: VelocitySample[];
  thirdTrace?: VelocitySample[];
  offsetGhostTrace?: boolean;
  orderedTraps: VelocityTrap[];
  postEditIdx: number;
  currentPos: { lat: number; lon: number } | null;
  currentSpeedKmh?: number | null;
  vehicleStyle?: VehicleVariant;
  compactCarMarkers?: boolean;
  autoFollowCar?: boolean;
  onToggleAutoFollow?: () => void;
  onAutoFollowPausedByUser?: () => void;
  transitRoute?: {
    toLat: number;
    toLon: number;
    label?: string;
    color?: string;
    routeLatLngs?: [number, number][];
  } | null;
  onSelectWaypoint?: (wp: GeoWaypoint) => void;
  onSelectStagePin?: (pin: MapStagePin) => void;
  onSelectMultiTrace?: (trackId: string) => void;
  suppressDefaultMarkerPopups?: boolean;
  hideMarkerLabels?: boolean;
  waypointColorOverride?: string;
  ghostCar?: ReplayVehiclePose | null;
  thirdCar?: ReplayVehiclePose | null;
  navigationMode?: boolean;
  headingUp?: boolean;
  onToggleHeadingUp?: () => void;
  navHeadingDeg?: number | null;
  heatmapMode?: 'none' | 'laps' | 'speed' | 'accel' | 'delta';
  showSpeedBadges?: boolean;
  routeNotes?: RouteQuickNote[];
  onMapRouteContextMenu?: (pos: {
    lat: number;
    lon: number;
    relX: number;
    relY: number;
  }) => void;
  onSelectRouteNote?: (note: RouteQuickNote) => void;
  containerClassName?: string;
  placementKind?: TrapKind | null;
  selectedTrapId?: string | null;
  onMapClickPlaceTrap?: (lat: number, lon: number) => void;
  onSelectTrap?: (trapId: string) => void;
  onLongPressTrap?: (trapId: string) => void;
  onMapBackgroundClick?: () => void;
  onDragTrapEnd?: (trapId: string, lat: number, lon: number) => void;
  onCenterChange?: (lat: number, lon: number) => void;
  onRequestCenterPos?: () => Promise<{ lat: number; lon: number } | null> | void;
  topLeftOverlay?: React.ReactNode;
  fullscreenTopLeftExtra?: React.ReactNode;
  fullscreenTopOverlay?: React.ReactNode;
  fullscreenOverlay?: React.ReactNode;
  fullscreenCanvasHud?: React.ReactNode;
  mapFloatingOverlay?: React.ReactNode;
  fullscreenOverlayFullWidth?: boolean;
  onFullscreenToggle?: () => void;
  forceFullscreen?: boolean;
  isExternalFullscreen?: boolean;
  hideBuiltInTopControls?: boolean;
  zoomControlsBottomClass?: string;
  fullscreenZoomBottomClass?: string;
  requireLongPressForTraps?: boolean;
  mapStyleIndex?: number;
  defaultMapStyle?: MapStyleId;
  showTraceLabels?: boolean;
  onCycleMapStyle?: () => void;
  showQuickSatelliteToggle?: boolean;
  onToggleSatellite?: () => void;
  driving3dMode?: boolean;
  drivingTheme?: 'satellite' | 'dark' | 'light';
  recenterTrigger?: number;
  onUserPanChanged?: (paused: boolean) => void;
  free3dActive?: boolean;
  onToggleFree3d?: () => void;
  pickPointMode?: boolean;
  onMapPickPoint?: (lat: number, lon: number) => void;
  pickedPoint?: { lat: number, lon: number; label?: string } | null;
  mapsMeHudControls?: boolean;
  compassHeadingUp?: boolean;
  onToggleCompassMode?: () => void;
  onCenterGpsClick?: () => void;
  offlineCoverageBoxes?: OfflineCoverageOverlayBox[];
  focusBoundsRequest?: {
    id: string;
    bounds: {
      minLat: number;
      maxLat: number;
      minLon: number;
      maxLon: number;
    };
    maxZoom?: number;
    nonce: number;
  } | null;
}

function trapColorByKind(kind: TrapKind): string {
  if (kind === 'start') return '#10b981';
  if (kind === 'start_finish') return '#38bdf8';
  if (kind === 'finish') return '#E10600';
  return '#2563eb';
}

function createMarcoPinElement(
  trap: VelocityTrap,
  splitOrdinal: number,
  selected: boolean,
  unlocked = false
): HTMLDivElement {
  const color = trapColorByKind(trap.kind);
  const badgeText =
    trap.kind === 'start'
      ? 'L'
      : trap.kind === 'start_finish'
        ? 'L/C'
        : trap.kind === 'finish'
          ? 'C'
          : `P${splitOrdinal}`;

  const el = document.createElement('div');
  el.style.width = '48px';
  el.style.height = '48px';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.cursor = unlocked ? 'grabbing' : 'pointer';
  el.style.userSelect = 'none';
  el.style.touchAction = 'none';
  el.style.position = 'relative';
  el.style.borderRadius = '9999px';
  if (unlocked) {
    el.style.boxShadow = '0 0 0 3px #10B981, 0 0 18px rgba(16, 185, 129, 0.85)';
    el.style.background = 'rgba(16, 185, 129, 0.18)';
  }

  // Unified Arrow + Crossbar glyph centered at the exact pin point
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '46');
  svg.setAttribute('height', '46');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.style.transform = `rotate(${Number(trap.bearingDeg) || 0}deg)`;
  svg.style.transformOrigin = '50% 50%';
  svg.style.display = 'block';
  svg.style.filter = 'drop-shadow(0 2px 4px rgba(0,0,0,0.85))';

  // Transversal crossbar line inside icon
  const bar = document.createElementNS(svgNS, 'line');
  bar.setAttribute('x1', '7');
  bar.setAttribute('y1', '24');
  bar.setAttribute('x2', '41');
  bar.setAttribute('y2', '24');
  bar.setAttribute('stroke', selected ? '#FFFFFF' : '#E2E8F0');
  bar.setAttribute('stroke-width', selected ? '4' : '3');
  bar.setAttribute('stroke-linecap', 'round');
  svg.appendChild(bar);

  // Direction arrow shaft & head perpendicular to gate line
  const arrow = document.createElementNS(svgNS, 'path');
  arrow.setAttribute('d', 'M24 4L33 19H27.5V35H20.5V19H15L24 4Z');
  arrow.setAttribute('fill', color);
  arrow.setAttribute('stroke', '#FFFFFF');
  arrow.setAttribute('stroke-width', selected ? '2' : '1.4');
  arrow.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(arrow);

  // Exact Center Pin dot at (24,24)
  const centerDot = document.createElementNS(svgNS, 'circle');
  centerDot.setAttribute('cx', '24');
  centerDot.setAttribute('cy', '24');
  centerDot.setAttribute('r', selected ? '5.5' : '4.5');
  centerDot.setAttribute('fill', '#FFFFFF');
  centerDot.setAttribute('stroke', color);
  centerDot.setAttribute('stroke-width', '2.5');
  svg.appendChild(centerDot);

  const badge = document.createElement('span');
  badge.textContent = badgeText;
  badge.style.position = 'absolute';
  badge.style.bottom = '-4px';
  badge.style.left = '50%';
  badge.style.transform = 'translateX(-50%)';
  badge.style.background = '#080B0D';
  badge.style.border = `1.5px solid ${selected ? '#FFFFFF' : color}`;
  badge.style.color = '#FFFFFF';
  badge.style.fontFamily = 'monospace';
  badge.style.fontSize = '9px';
  badge.style.fontWeight = '800';
  badge.style.lineHeight = '1';
  badge.style.padding = '1px 4px';
  badge.style.borderRadius = '4px';
  badge.style.whiteSpace = 'nowrap';
  badge.style.pointerEvents = 'none';

  el.appendChild(svg);
  el.appendChild(badge);
  return el;
}

function lerpRgbHex(c1: [number, number, number], c2: [number, number, number], t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * clamped);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * clamped);
  const b = Math.round(c1[2] + (c2[2] - c1[2]) * clamped);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function speedRatioToGradientHex(ratio: number): string {
  // Gradiente contínuo: Azul/Verde (baixa) -> Amarelo (média) -> Vermelho vivo (máxima)
  const q = Math.round(Math.max(0, Math.min(1, ratio)) * 28) / 28;
  const blue: [number, number, number] = [14, 165, 233]; // #0EA5E9
  const green: [number, number, number] = [16, 185, 129]; // #10B981
  const yellow: [number, number, number] = [250, 204, 21]; // #FACC15
  const red: [number, number, number] = [255, 42, 42]; // #FF2A2A

  if (q <= 0.3) return lerpRgbHex(blue, green, q / 0.3);
  if (q <= 0.62) return lerpRgbHex(green, yellow, (q - 0.3) / 0.32);
  return lerpRgbHex(yellow, red, (q - 0.62) / 0.38);
}

function createVehicleMarkerElement(
  _headingDeg: number | null,
  variant: VehicleVariant = 'default',
  compact = false
): { el: HTMLDivElement; speedPill: HTMLSpanElement } {
  const wrapSize = compact ? 12 : 18;
  const dotSize = compact ? 9 : 14;
  const borderWidth = compact ? 1.5 : 2.5;

  const el = document.createElement('div');
  el.style.width = `${wrapSize}px`;
  el.style.height = `${wrapSize}px`;
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.position = 'relative';
  el.style.overflow = 'visible';
  el.style.pointerEvents = 'none';

  const fillColor =
    variant === 'lap1' || variant === 'lapA'
      ? '#10B981'
      : variant === 'lap2'
        ? '#FF2A2A'
        : variant === 'lap3'
          ? '#38BDF8'
          : variant === 'lapB'
            ? '#F59E0B'
            : '#E10600';
  const strokeColor = variant === 'lapB' ? '#111214' : '#FFFFFF';

  const dot = document.createElement('div');
  dot.style.width = `${dotSize}px`;
  dot.style.height = `${dotSize}px`;
  dot.style.borderRadius = '9999px';
  dot.style.backgroundColor = fillColor;
  dot.style.border = `${borderWidth}px solid ${strokeColor}`;
  dot.style.boxShadow = '0 1px 4px rgba(0,0,0,0.85)';
  el.appendChild(dot);

  const speedPill = document.createElement('span');
  speedPill.style.position = 'absolute';
  speedPill.style.display = 'none';
  speedPill.style.padding = '1px 5px';
  speedPill.style.borderRadius = '5px';
  speedPill.style.fontFamily = 'monospace';
  speedPill.style.fontSize = '9.5px';
  speedPill.style.fontWeight = '900';
  speedPill.style.lineHeight = '1.15';
  speedPill.style.whiteSpace = 'nowrap';
  speedPill.style.pointerEvents = 'none';
  speedPill.style.boxShadow = '0 2px 6px rgba(0,0,0,0.88)';
  speedPill.style.fontVariantNumeric = 'tabular-nums';

  if (variant === 'lap2') {
    speedPill.style.top = 'calc(100% + 4px)';
    speedPill.style.left = '50%';
    speedPill.style.transform = 'translateX(-50%)';
    speedPill.style.background = 'rgba(69, 10, 10, 0.92)';
    speedPill.style.border = '1.5px solid #FF2A2A';
    speedPill.style.color = '#FEE2E2';
  } else if (variant === 'lap3') {
    speedPill.style.left = 'calc(100% + 5px)';
    speedPill.style.top = '50%';
    speedPill.style.transform = 'translateY(-50%)';
    speedPill.style.background = 'rgba(8, 47, 73, 0.92)';
    speedPill.style.border = '1.5px solid #38BDF8';
    speedPill.style.color = '#E0F2FE';
  } else {
    speedPill.style.bottom = 'calc(100% + 4px)';
    speedPill.style.left = '50%';
    speedPill.style.transform = 'translateX(-50%)';
    speedPill.style.background =
      variant === 'lap1' || variant === 'lapA'
        ? 'rgba(5, 46, 22, 0.92)'
        : 'rgba(11, 15, 23, 0.92)';
    speedPill.style.border = `1.5px solid ${fillColor}`;
    speedPill.style.color = '#ECFDF5';
  }

  el.appendChild(speedPill);

  return { el, speedPill };
}

function createNavigationArrowCursorElement(headingDeg: number | null): {
  el: HTMLDivElement;
  arrowSvg: SVGSVGElement;
} {
  const el = document.createElement('div');
  el.style.width = '50px';
  el.style.height = '50px';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.position = 'relative';
  el.style.pointerEvents = 'none';

  // Soft cyan/blue navigation halo
  const halo = document.createElement('div');
  halo.style.position = 'absolute';
  halo.style.inset = '2px';
  halo.style.borderRadius = '9999px';
  halo.style.background =
    'radial-gradient(circle, rgba(56,189,248,0.42) 0%, rgba(14,165,233,0.16) 62%, rgba(14,165,233,0) 100%)';
  halo.style.border = '1.5px solid rgba(125,211,252,0.55)';
  el.appendChild(halo);

  // Circular navigation puck
  const puck = document.createElement('div');
  puck.style.width = '34px';
  puck.style.height = '34px';
  puck.style.borderRadius = '9999px';
  puck.style.background = 'linear-gradient(180deg, #0F172A 0%, #020617 100%)';
  puck.style.border = '2.5px solid #FFFFFF';
  puck.style.boxShadow = '0 4px 12px rgba(0,0,0,0.85), 0 0 12px rgba(56,189,248,0.45)';
  puck.style.display = 'flex';
  puck.style.alignItems = 'center';
  puck.style.justifyContent = 'center';
  puck.style.position = 'relative';

  // 3D Extruded Arrowhead pointing North (0 deg) rotated by headingDeg inside map layer
  const svgNS = 'http://www.w3.org/2000/svg';
  const arrowSvg = document.createElementNS(svgNS, 'svg');
  arrowSvg.setAttribute('width', '22');
  arrowSvg.setAttribute('height', '22');
  arrowSvg.setAttribute('viewBox', '0 0 24 24');
  arrowSvg.style.transform = `rotate(${headingDeg ?? 0}deg)`;
  arrowSvg.style.transformOrigin = '50% 50%';
  arrowSvg.style.transition = 'transform 180ms linear';
  arrowSvg.style.filter = 'drop-shadow(0 1px 2px rgba(0,0,0,0.9))';

  const leftWing = document.createElementNS(svgNS, 'polygon');
  leftWing.setAttribute('points', '12,2.5 12,16.5 4.2,20.2');
  leftWing.setAttribute('fill', '#7DD3FC');
  arrowSvg.appendChild(leftWing);

  const rightWing = document.createElementNS(svgNS, 'polygon');
  rightWing.setAttribute('points', '12,2.5 19.8,20.2 12,16.5');
  rightWing.setAttribute('fill', '#0284C7');
  arrowSvg.appendChild(rightWing);

  const outline = document.createElementNS(svgNS, 'polygon');
  outline.setAttribute('points', '12,2.5 19.8,20.2 12,16.5 4.2,20.2');
  outline.setAttribute('fill', 'none');
  outline.setAttribute('stroke', '#FFFFFF');
  outline.setAttribute('stroke-width', '1.4');
  outline.setAttribute('stroke-linejoin', 'round');
  arrowSvg.appendChild(outline);

  puck.appendChild(arrowSvg);
  el.appendChild(puck);
  return { el, arrowSvg };
}

function offsetTraceLatLngs(
  samples: VelocitySample[],
  offsetMeters: number
): [number, number][] {
  if (samples.length === 0) return [];
  if (samples.length === 1 || Math.abs(offsetMeters) < 0.01) {
    return samples.map((s) => [s.lat, s.lon]);
  }
  return samples.map((curr, i) => {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const cosLat = Math.max(0.1, Math.cos((curr.lat * Math.PI) / 180));
    const dx = (next.lon - prev.lon) * 111320 * cosLat;
    const dy = (next.lat - prev.lat) * 110540;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return [curr.lat, curr.lon];
    const nx = dy / len;
    const ny = -dx / len;
    return [
      curr.lat + (ny * offsetMeters) / 110540,
      curr.lon + (nx * offsetMeters) / (111320 * cosLat),
    ];
  });
}

function offsetPointAlongTrace(
  trace: VelocitySample[] | undefined,
  lat: number,
  lon: number,
  offsetMeters: number
): [number, number] {
  if (!trace || trace.length < 2 || Math.abs(offsetMeters) < 0.01) {
    return [lat, lon];
  }
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < trace.length; i += 1) {
    const dLat = trace[i].lat - lat;
    const dLon = trace[i].lon - lon;
    const d2 = dLat * dLat + dLon * dLon;
    if (d2 < bestDist) {
      bestDist = d2;
      bestIdx = i;
    }
  }
  const prev = trace[Math.max(0, bestIdx - 1)];
  const next = trace[Math.min(trace.length - 1, bestIdx + 1)];
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const dx = (next.lon - prev.lon) * 111320 * cosLat;
  const dy = (next.lat - prev.lat) * 110540;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return [lat, lon];
  const nx = dy / len;
  const ny = -dx / len;
  return [
    lat + (ny * offsetMeters) / 110540,
    lon + (nx * offsetMeters) / (111320 * cosLat),
  ];
}

export const VelocityMapboxView: React.FC<VelocityMapboxViewProps> = React.memo(({
  trackId,
  editableTrace,
  traceColor,
  multiTraces,
  stagePins,
  waypoints,
  guideTrace,
  ghostTrace,
  thirdTrace,
  offsetGhostTrace = false,
  orderedTraps,
  postEditIdx,
  currentPos,
  currentSpeedKmh = null,
  vehicleStyle = 'default',
  compactCarMarkers = false,
  autoFollowCar = false,
  onToggleAutoFollow,
  onAutoFollowPausedByUser,
  transitRoute = null,
  onSelectWaypoint,
  onSelectStagePin,
  onSelectMultiTrace,
  suppressDefaultMarkerPopups = false,
  hideMarkerLabels = false,
  waypointColorOverride,
  ghostCar = null,
  thirdCar = null,
  navigationMode = false,
  headingUp,
  onToggleHeadingUp,
  navHeadingDeg = null,
  heatmapMode = 'none',
  showSpeedBadges: _showSpeedBadges = false,
  containerClassName = 'relative mt-2 h-80 w-full overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[#000000] sm:h-[420px]',
  placementKind = null,
  selectedTrapId = null,
  onMapClickPlaceTrap,
  onSelectTrap,
  onLongPressTrap,
  onMapBackgroundClick,
  onDragTrapEnd,
  onCenterChange,
  onRequestCenterPos,
  topLeftOverlay,
  fullscreenTopLeftExtra,
  fullscreenTopOverlay,
  fullscreenOverlay,
  fullscreenCanvasHud,
  mapFloatingOverlay,
  fullscreenOverlayFullWidth = false,
  onFullscreenToggle,
  forceFullscreen,
  isExternalFullscreen,
  hideBuiltInTopControls = false,
  zoomControlsBottomClass,
  fullscreenZoomBottomClass,
  requireLongPressForTraps = false,
  routeNotes,
  onMapRouteContextMenu,
  onSelectRouteNote,
  mapStyleIndex,
  defaultMapStyle = 'streets',
  showTraceLabels = false,
  onCycleMapStyle,
  showQuickSatelliteToggle = false,
  onToggleSatellite,
  driving3dMode = false,
  drivingTheme,
  recenterTrigger = 0,
  onUserPanChanged,
  free3dActive = false,
  onToggleFree3d,
  pickPointMode = false,
  onMapPickPoint,
  pickedPoint = null,
  mapsMeHudControls = false,
  compassHeadingUp = false,
  onToggleCompassMode,
  onCenterGpsClick,
  offlineCoverageBoxes,
  focusBoundsRequest = null,
}) => {
  const outerWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayersRef = useRef<{
    satellite: L.GridLayer;
    labels: L.GridLayer;
    streets: L.GridLayer;
  } | null>(null);
  const offlineBoundsLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const transitLayerRef = useRef<L.LayerGroup | null>(null);
  const speedBadgesLayerRef = useRef<L.LayerGroup | null>(null);
  const scrubberLayerRef = useRef<L.LayerGroup | null>(null);
  const gatesLayerRef = useRef<L.LayerGroup | null>(null);
  const stagePinsLayerRef = useRef<L.LayerGroup | null>(null);
  const waypointLayerRef = useRef<L.LayerGroup | null>(null);
  const routeNotesLayerRef = useRef<L.LayerGroup | null>(null);
  const carLayerRef = useRef<L.LayerGroup | null>(null);
  const liveMarkerMapRef = useRef<
    Map<
      string,
      {
        marker: L.Marker;
        pinEl: HTMLDivElement;
        updateGateLines: (lat: number, lon: number) => void;
      }
    >
  >(new Map());
  const primaryMarkerRef = useRef<{
    marker: L.Marker;
    el: HTMLDivElement;
    speedPill?: HTMLSpanElement;
    arrowSvg?: SVGSVGElement;
    variant: string;
    compact: boolean;
    arrowCursor: boolean;
  } | null>(null);
  const ghostMarkerRef = useRef<{
    marker: L.Marker;
    el: HTMLDivElement;
    speedPill: HTMLSpanElement;
    compact: boolean;
  } | null>(null);
  const thirdMarkerRef = useRef<{
    marker: L.Marker;
    el: HTMLDivElement;
    speedPill: HTMLSpanElement;
    compact: boolean;
  } | null>(null);
  const lastFittedKeyRef = useRef<string>('');
  const lastNavEaseRef = useRef<number>(0);
  const isProgrammaticMoveRef = useRef<boolean>(false);
  const prevAutoNavFollowRef = useRef<boolean>(false);

  const placementKindRef = useRef(placementKind);
  placementKindRef.current = placementKind;
  const selectedTrapIdRef = useRef(selectedTrapId);
  selectedTrapIdRef.current = selectedTrapId;
  const requireLongPressRef = useRef(requireLongPressForTraps);
  requireLongPressRef.current = requireLongPressForTraps;
  const onMapClickRef = useRef(onMapClickPlaceTrap);
  onMapClickRef.current = onMapClickPlaceTrap;
  const onSelectTrapRef = useRef(onSelectTrap);
  onSelectTrapRef.current = onSelectTrap;
  const onLongPressTrapRef = useRef(onLongPressTrap);
  onLongPressTrapRef.current = onLongPressTrap;
  const onMapBackgroundClickRef = useRef(onMapBackgroundClick);
  onMapBackgroundClickRef.current = onMapBackgroundClick;
  const onDragTrapEndRef = useRef(onDragTrapEnd);
  onDragTrapEndRef.current = onDragTrapEnd;
  const onCenterChangeRef = useRef(onCenterChange);
  onCenterChangeRef.current = onCenterChange;
  const onAutoFollowPausedRef = useRef(onAutoFollowPausedByUser);
  onAutoFollowPausedRef.current = onAutoFollowPausedByUser;
  const onSelectWaypointRef = useRef(onSelectWaypoint);
  onSelectWaypointRef.current = onSelectWaypoint;
  const onSelectStagePinRef = useRef(onSelectStagePin);
  onSelectStagePinRef.current = onSelectStagePin;
  const onSelectMultiTraceRef = useRef(onSelectMultiTrace);
  onSelectMultiTraceRef.current = onSelectMultiTrace;
  const suppressDefaultMarkerPopupsRef = useRef(suppressDefaultMarkerPopups);
  suppressDefaultMarkerPopupsRef.current = suppressDefaultMarkerPopups;
  const pickPointModeRef = useRef(pickPointMode);
  pickPointModeRef.current = pickPointMode;
  const onMapPickPointRef = useRef(onMapPickPoint);
  onMapPickPointRef.current = onMapPickPoint;
  const onMapRouteContextMenuRef = useRef(onMapRouteContextMenu);
  onMapRouteContextMenuRef.current = onMapRouteContextMenu;
  const onSelectRouteNoteRef = useRef(onSelectRouteNote);
  onSelectRouteNoteRef.current = onSelectRouteNote;
  const drivingThemeRef = useRef(drivingTheme);
  drivingThemeRef.current = drivingTheme;

  const [styleIndex, setStyleIndex] = useState(() => {
    const idx = MAP_STYLES.findIndex((s) => s.id === defaultMapStyle);
    return idx >= 0 ? idx : 0;
  }); // Default: Ruas (estilo limpo MAPS.ME)
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [internalHeadingUp, setInternalHeadingUp] = useState(true);
  const [wrapperSize, setWrapperSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [manualRotationDeg, setManualRotationDeg] = useState(0);
  const [userInteracted, setUserInteracted] = useState(false);
  const [unlockedTrapId, setUnlockedTrapId] = useState<string | null>(null);
  const unlockedTrapIdRef = useRef<string | null>(null);
  unlockedTrapIdRef.current = unlockedTrapId;
  const unlockTimerRef = useRef<number | null>(null);
  const [holdRing, setHoldRing] = useState<{ x: number; y: number } | null>(null);
  const [pulseRing, setPulseRing] = useState<{
    x: number;
    y: number;
    label: string;
    key: number;
  } | null>(null);
  const pulseClearTimerRef = useRef<number | null>(null);

  const triggerLongPressFeedback = (x: number, y: number, label: string) => {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(35);
      } catch {
        // Ignore vibration block
      }
    }
    if (pulseClearTimerRef.current !== null) {
      window.clearTimeout(pulseClearTimerRef.current);
    }
    setPulseRing({ x, y, label, key: Date.now() });
    pulseClearTimerRef.current = window.setTimeout(() => {
      setPulseRing(null);
      pulseClearTimerRef.current = null;
    }, 850);
  };

  const triggerFeedbackRef = useRef(triggerLongPressFeedback);
  triggerFeedbackRef.current = triggerLongPressFeedback;

  const armUnlockedTrapTimeout = (trapId: string) => {
    setUnlockedTrapId(trapId);
    if (unlockTimerRef.current !== null) {
      window.clearTimeout(unlockTimerRef.current);
    }
    unlockTimerRef.current = window.setTimeout(() => {
      setUnlockedTrapId(null);
      unlockTimerRef.current = null;
    }, 8000);
  };
  const armUnlockRef = useRef(armUnlockedTrapTimeout);
  armUnlockRef.current = armUnlockedTrapTimeout;

  const effectiveHeadingUp = headingUp !== undefined ? headingUp : internalHeadingUp;
  const is3dDrivingActive = Boolean(
    navigationMode && effectiveHeadingUp && (driving3dMode || Boolean(transitRoute)) && !userInteracted
  );
  const is3dDrivingRef = useRef(is3dDrivingActive);
  is3dDrivingRef.current = is3dDrivingActive;
  const autoRotationDeg =
    navigationMode && effectiveHeadingUp && typeof navHeadingDeg === 'number' && !userInteracted
      ? -navHeadingDeg
      : 0;
  const totalRotationDeg =
    userInteracted || Math.abs(manualRotationDeg) > 0.5 ? manualRotationDeg : autoRotationDeg;
  const totalRotationRef = useRef(totalRotationDeg);
  totalRotationRef.current = totalRotationDeg;
  const userInteractedRef = useRef(userInteracted);
  userInteractedRef.current = userInteracted;
  const manualRotationRef = useRef(manualRotationDeg);
  manualRotationRef.current = manualRotationDeg;
  const onUserPanChangedRef = useRef(onUserPanChanged);
  onUserPanChangedRef.current = onUserPanChanged;

  useEffect(() => {
    onUserPanChangedRef.current?.(userInteracted || Math.abs(manualRotationDeg) > 1);
  }, [userInteracted, manualRotationDeg]);

  const clientToMapContainerPoint = (clientX: number, clientY: number): [number, number] | null => {
    const wrapper = outerWrapperRef.current;
    const cont = containerRef.current;
    if (!wrapper || !cont) return null;
    const wRect = wrapper.getBoundingClientRect();
    const cx = wRect.left + wRect.width / 2;
    const cy = wRect.top + wRect.height / 2;
    const vx = clientX - cx;
    const vy = clientY - cy;
    const rad = (-totalRotationRef.current * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const lx = cont.clientWidth / 2 + (vx * cos - vy * sin);
    const ly = cont.clientHeight / 2 + (vx * sin + vy * cos);
    return [lx, ly];
  };

  const effectiveStyleIndex =
    mapStyleIndex !== undefined ? mapStyleIndex % MAP_STYLES.length : styleIndex;
  const currentStyle = MAP_STYLES[effectiveStyleIndex];
  const externalFs = Boolean(isExternalFullscreen);
  const effectiveFullscreen = typeof forceFullscreen === 'boolean' ? forceFullscreen : isFullscreen;

  // Oculta o cabeçalho/rodapé principal do app quando o mapa entra em Tela Cheia real
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const shouldHideAppShell = effectiveFullscreen && !externalFs;
    if (shouldHideAppShell) {
      document.body.classList.add('pitstop-map-fullscreen');
    } else {
      document.body.classList.remove('pitstop-map-fullscreen');
    }
    return () => {
      document.body.classList.remove('pitstop-map-fullscreen');
    };
  }, [effectiveFullscreen, externalFs]);

  // Quando o caller reativa autoFollowCar (ex: botão Seguir Carro), retoma seguimento automático
  const prevAutoFollowPropRef = useRef(autoFollowCar);
  useEffect(() => {
    if (autoFollowCar && !prevAutoFollowPropRef.current) {
      setUserInteracted(false);
    }
    prevAutoFollowPropRef.current = autoFollowCar;
  }, [autoFollowCar]);

  // Mede o viewport externo para dimensionar o quadrado rotacionado sem cortar cantos
  useEffect(() => {
    const wrap = outerWrapperRef.current;
    if (!wrap) return;
    const updateSize = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w > 0 && h > 0) {
        setWrapperSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [effectiveFullscreen, externalFs, containerClassName]);

  // Inicializa Leaflet em Modo Satélite com suporte multitoque completo (zoom pinça, arraste, rotação 2 dedos)
  useEffect(() => {
    const el = containerRef.current;
    const wrap = outerWrapperRef.current;
    if (!el) return;

    const map = L.map(el, {
      center: currentPos ? [currentPos.lat, currentPos.lon] : ERECHIM_LATLON,
      zoom: currentPos ? 17.5 : 15,
      zoomSnap: 0.5,
      minZoom: 3,
      maxZoom: 21,
      zoomControl: false,
      attributionControl: false,
      fadeAnimation: false,
      dragging: true,
      touchZoom: true,
      scrollWheelZoom: true,
      bounceAtZoomLimits: false,
    });

    const createOfflineCachedLayer = (
      layerKind: OfflineTileLayerKind,
      maxNativeZoom: number
    ): L.GridLayer => {
      const OfflineLayer = L.GridLayer.extend({
        createTile(coords: L.Coords, done: L.DoneCallback) {
          const canvas = document.createElement('canvas');
          const tileSize = this.getTileSize();
          canvas.width = tileSize.x;
          canvas.height = tileSize.y;

          if (
            drawTileFromMemoryCacheSync(
              layerKind,
              coords.z,
              coords.x,
              coords.y,
              canvas,
              maxNativeZoom
            )
          ) {
            queueMicrotask(() => done(undefined, canvas));
            return canvas;
          }

          void drawCachedOrUpscaledTileOnCanvas(
            layerKind,
            coords.z,
            coords.x,
            coords.y,
            canvas,
            maxNativeZoom
          )
            .then((drawn) => {
              if (!drawn && (layerKind === 'streets' || layerKind === 'satellite')) {
                const tone =
                  layerKind === 'streets' && drivingThemeRef.current !== 'dark' ? 'light' : 'dark';
                drawOfflineFallbackGridOnCanvas(canvas, coords.z, coords.x, coords.y, tone);
              }
              done(undefined, canvas);
            })
            .catch(() => {
              if (layerKind === 'streets' || layerKind === 'satellite') {
                const tone =
                  layerKind === 'streets' && drivingThemeRef.current !== 'dark' ? 'light' : 'dark';
                drawOfflineFallbackGridOnCanvas(canvas, coords.z, coords.x, coords.y, tone);
              }
              done(undefined, canvas);
            });
          return canvas;
        },
      });
      return new (OfflineLayer as unknown as new (opts: L.GridLayerOptions) => L.GridLayer)({
        minZoom: 3,
        maxZoom: 21,
        tileSize: 256,
        keepBuffer: 4,
        updateWhenZooming: false,
      });
    };

    const satellite = createOfflineCachedLayer('satellite', 18);
    const labels = createOfflineCachedLayer('labels', 18);
    const streets = createOfflineCachedLayer('streets', 19);

    if (drivingThemeRef.current === 'satellite') {
      satellite.addTo(map);
      labels.addTo(map);
    } else if (drivingThemeRef.current) {
      streets.addTo(map);
    } else if (currentStyle.id === 'satellite') {
      satellite.addTo(map);
    } else if (currentStyle.id === 'hybrid') {
      satellite.addTo(map);
      labels.addTo(map);
    } else {
      streets.addTo(map);
    }
    baseLayersRef.current = { satellite, labels, streets };

    const offlineBoundsLayer = L.layerGroup().addTo(map);
    const routeLayer = L.layerGroup().addTo(map);
    const transitLayer = L.layerGroup().addTo(map);
    const speedBadgesLayer = L.layerGroup().addTo(map);
    const scrubberLayer = L.layerGroup().addTo(map);
    const gatesLayer = L.layerGroup().addTo(map);
    const stagePinsLayer = L.layerGroup().addTo(map);
    const waypointLayer = L.layerGroup().addTo(map);
    const routeNotesLayer = L.layerGroup().addTo(map);
    const carLayer = L.layerGroup().addTo(map);
    offlineBoundsLayerRef.current = offlineBoundsLayer;
    routeLayerRef.current = routeLayer;
    transitLayerRef.current = transitLayer;
    speedBadgesLayerRef.current = speedBadgesLayer;
    scrubberLayerRef.current = scrubberLayer;
    gatesLayerRef.current = gatesLayer;
    stagePinsLayerRef.current = stagePinsLayer;
    waypointLayerRef.current = waypointLayer;
    routeNotesLayerRef.current = routeNotesLayer;
    carLayerRef.current = carLayer;

    // Compensa o arraste de 1 dedo quando o mapa estiver rotacionado em qualquer ângulo
    const draggable = (
      map.dragging as unknown as {
        _draggable?: L.Draggable & { _startPos?: L.Point; _newPos?: L.Point };
      }
    )?._draggable;
    if (draggable) {
      draggable.on('predrag', () => {
        const deg = totalRotationRef.current;
        const pitchScaleY = is3dDrivingRef.current ? 2.0 : 1;
        if ((Math.abs(deg) > 0.01 || pitchScaleY !== 1) && draggable._startPos && draggable._newPos) {
          const dx = draggable._newPos.x - draggable._startPos.x;
          const dy = (draggable._newPos.y - draggable._startPos.y) * pitchScaleY;
          const rad = (-deg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          draggable._newPos.x = draggable._startPos.x + (dx * cos - dy * sin);
          draggable._newPos.y = draggable._startPos.y + (dx * sin + dy * cos);
        }
      });
    }

    // Pausa auto-follow imediatamente quando o piloto arrasta ou altera o zoom manualmente (pinça, roda ou botões)
    const pauseAutoFollowFromUser = () => {
      if (isProgrammaticMoveRef.current) return;
      if (!userInteractedRef.current) {
        setUserInteracted(true);
        onAutoFollowPausedRef.current?.();
      }
    };
    map.on('dragstart', pauseAutoFollowFromUser);
    map.on('zoomstart', pauseAutoFollowFromUser);

    // Rotação manual fluida com 2 dedos no container externo
    let twoFingerStartAngle = 0;
    let twoFingerBaseRot = 0;
    let twoFingerActive = false;
    let twoFingerRotUnlocked = false;
    let twoFingerZeroOffset = 0;

    const getTouchAngleDeg = (touches: TouchList) => {
      const t0 = touches[0];
      const t1 = touches[1];
      return (Math.atan2(t1.clientY - t0.clientY, t1.clientX - t0.clientX) * 180) / Math.PI;
    };

    const onWrapperTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        twoFingerActive = true;
        twoFingerRotUnlocked = false;
        twoFingerStartAngle = getTouchAngleDeg(e.touches);
        twoFingerBaseRot = totalRotationRef.current;
        twoFingerZeroOffset = 0;
      } else {
        twoFingerActive = false;
      }
    };

    const onWrapperTouchMove = (e: TouchEvent) => {
      if (!twoFingerActive || e.touches.length !== 2) return;
      const curAngle = getTouchAngleDeg(e.touches);
      const rawDelta = ((curAngle - twoFingerStartAngle + 540) % 360) - 180;
      if (!twoFingerRotUnlocked) {
        if (Math.abs(rawDelta) < 6) return;
        twoFingerRotUnlocked = true;
        twoFingerZeroOffset = rawDelta > 0 ? 6 : -6;
      }
      const nextRot = twoFingerBaseRot + (rawDelta - twoFingerZeroOffset);
      if (!userInteractedRef.current) {
        setUserInteracted(true);
        onAutoFollowPausedRef.current?.();
      }
      setManualRotationDeg(nextRot);
    };

    const onWrapperTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        twoFingerActive = false;
        twoFingerRotUnlocked = false;
      }
    };

    if (wrap) {
      wrap.addEventListener('touchstart', onWrapperTouchStart, { passive: true });
      wrap.addEventListener('touchmove', onWrapperTouchMove, { passive: true });
      wrap.addEventListener('touchend', onWrapperTouchEnd, { passive: true });
      wrap.addEventListener('touchcancel', onWrapperTouchEnd, { passive: true });
    }

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (pickPointModeRef.current && onMapPickPointRef.current) {
        onMapPickPointRef.current(e.latlng.lat, e.latlng.lng);
        return;
      }
      if (!requireLongPressRef.current && placementKindRef.current && onMapClickRef.current) {
        onMapClickRef.current(e.latlng.lat, e.latlng.lng);
        return;
      }
      onMapBackgroundClickRef.current?.();
    });

    // Long press (~400ms) no mapa para posicionar ou mover o marco selecionado sem interferir em toques rápidos/arrasto
    const activeMapPointers = new Set<number>();
    let mapHoldPointerId: number | null = null;
    let mapHoldStartX = 0;
    let mapHoldStartY = 0;
    let mapRingShowTimer: number | null = null;
    let mapLongPressTimer: number | null = null;

    const clearMapLongPress = () => {
      if (mapRingShowTimer !== null) {
        window.clearTimeout(mapRingShowTimer);
        mapRingShowTimer = null;
      }
      if (mapLongPressTimer !== null) {
        window.clearTimeout(mapLongPressTimer);
        mapLongPressTimer = null;
      }
      mapHoldPointerId = null;
      setHoldRing(null);
    };

    const onMapPointerDown = (ev: PointerEvent) => {
      activeMapPointers.add(ev.pointerId);
      if (activeMapPointers.size > 1) {
        clearMapLongPress();
        return;
      }
      if (!ev.isPrimary || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest(
          'button, input, a, .leaflet-control, .pitstop-marco-divicon, .pitstop-waypoint-divicon, .pitstop-route-note-divicon'
        )
      ) {
        return;
      }

      const canPlaceTrap =
        requireLongPressRef.current &&
        (Boolean(placementKindRef.current && onMapClickRef.current) ||
          Boolean(selectedTrapIdRef.current && onDragTrapEndRef.current));
      const canRouteContextMenu =
        !requireLongPressRef.current && Boolean(onMapRouteContextMenuRef.current);

      if (!canPlaceTrap && !canRouteContextMenu) return;

      clearMapLongPress();
      mapHoldPointerId = ev.pointerId;
      mapHoldStartX = ev.clientX;
      mapHoldStartY = ev.clientY;
      const wRect = (wrap ?? el).getBoundingClientRect();
      const ringX = ev.clientX - wRect.left;
      const ringY = ev.clientY - wRect.top;
      const localPt = clientToMapContainerPoint(ev.clientX, ev.clientY) ?? [ringX, ringY];

      mapRingShowTimer = window.setTimeout(() => {
        if (mapHoldPointerId === ev.pointerId) {
          setHoldRing({ x: ringX, y: ringY });
        }
      }, 110);

      mapLongPressTimer = window.setTimeout(() => {
        if (mapHoldPointerId !== ev.pointerId || activeMapPointers.size > 1) return;
        clearMapLongPress();
        const ll = map.containerPointToLatLng(localPt);
        if (canPlaceTrap) {
          if (placementKindRef.current && onMapClickRef.current) {
            triggerFeedbackRef.current(ringX, ringY, 'Marco posicionado!');
            onMapClickRef.current(ll.lat, ll.lng);
          } else if (selectedTrapIdRef.current && onDragTrapEndRef.current) {
            triggerFeedbackRef.current(ringX, ringY, 'Marco movido!');
            onDragTrapEndRef.current(selectedTrapIdRef.current, ll.lat, ll.lng);
          }
        } else if (canRouteContextMenu && onMapRouteContextMenuRef.current) {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(25);
            } catch {
              // ignore vibration block
            }
          }
          onMapRouteContextMenuRef.current({
            lat: ll.lat,
            lon: ll.lng,
            relX: ringX,
            relY: ringY,
          });
        }
      }, canRouteContextMenu ? 460 : 400);
    };

    const onMapPointerMove = (ev: PointerEvent) => {
      if (mapHoldPointerId !== ev.pointerId) return;
      if (Math.hypot(ev.clientX - mapHoldStartX, ev.clientY - mapHoldStartY) > 10) {
        clearMapLongPress();
      }
    };

    const onMapPointerUpOrCancel = (ev: PointerEvent) => {
      activeMapPointers.delete(ev.pointerId);
      if (mapHoldPointerId === ev.pointerId) {
        clearMapLongPress();
      }
    };

    const onMapContextMenu = (ev: MouseEvent) => {
      if (requireLongPressRef.current) {
        ev.preventDefault();
        return;
      }
      if (onMapRouteContextMenuRef.current) {
        const target = ev.target as HTMLElement | null;
        if (
          target?.closest(
            'button, input, a, .leaflet-control, .pitstop-marco-divicon, .pitstop-waypoint-divicon, .pitstop-route-note-divicon'
          )
        ) {
          return;
        }
        ev.preventDefault();
        const wRect = (wrap ?? el).getBoundingClientRect();
        const ringX = ev.clientX - wRect.left;
        const ringY = ev.clientY - wRect.top;
        const localPt = clientToMapContainerPoint(ev.clientX, ev.clientY) ?? [ringX, ringY];
        const ll = map.containerPointToLatLng(localPt);
        onMapRouteContextMenuRef.current({
          lat: ll.lat,
          lon: ll.lng,
          relX: ringX,
          relY: ringY,
        });
      }
    };

    el.addEventListener('pointerdown', onMapPointerDown);
    el.addEventListener('pointermove', onMapPointerMove);
    el.addEventListener('pointerup', onMapPointerUpOrCancel);
    el.addEventListener('pointercancel', onMapPointerUpOrCancel);
    el.addEventListener('contextmenu', onMapContextMenu);

    map.on('moveend', () => {
      const c = map.getCenter();
      onCenterChangeRef.current?.(c.lat, c.lng);
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(el);

    const rafId = window.requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
    });
    const settleTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 150);

    mapRef.current = map;

    return () => {
      clearMapLongPress();
      if (unlockTimerRef.current !== null) window.clearTimeout(unlockTimerRef.current);
      if (pulseClearTimerRef.current !== null) window.clearTimeout(pulseClearTimerRef.current);
      if (wrap) {
        wrap.removeEventListener('touchstart', onWrapperTouchStart);
        wrap.removeEventListener('touchmove', onWrapperTouchMove);
        wrap.removeEventListener('touchend', onWrapperTouchEnd);
        wrap.removeEventListener('touchcancel', onWrapperTouchEnd);
      }
      el.removeEventListener('pointerdown', onMapPointerDown);
      el.removeEventListener('pointermove', onMapPointerMove);
      el.removeEventListener('pointerup', onMapPointerUpOrCancel);
      el.removeEventListener('pointercancel', onMapPointerUpOrCancel);
      el.removeEventListener('contextmenu', onMapContextMenu);
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayersRef.current = null;
      offlineBoundsLayerRef.current = null;
      routeLayerRef.current = null;
      transitLayerRef.current = null;
      speedBadgesLayerRef.current = null;
      scrubberLayerRef.current = null;
      gatesLayerRef.current = null;
      stagePinsLayerRef.current = null;
      waypointLayerRef.current = null;
      routeNotesLayerRef.current = null;
      carLayerRef.current = null;
      liveMarkerMapRef.current.clear();
      primaryMarkerRef.current = null;
      ghostMarkerRef.current = null;
      thirdMarkerRef.current = null;
    };
  }, []);

  // Alterna camada Satélite / Híbrido / Ruas / Escuro / Claro
  useEffect(() => {
    const map = mapRef.current;
    const layers = baseLayersRef.current;
    if (!map || !layers) return;

    if (map.hasLayer(layers.satellite)) map.removeLayer(layers.satellite);
    if (map.hasLayer(layers.labels)) map.removeLayer(layers.labels);
    if (map.hasLayer(layers.streets)) map.removeLayer(layers.streets);

    if (drivingTheme) {
      if (drivingTheme === 'satellite') {
        layers.satellite.addTo(map);
        layers.labels.addTo(map);
      } else {
        layers.streets.addTo(map);
      }
      return;
    }

    if (currentStyle.id === 'satellite') {
      layers.satellite.addTo(map);
    } else if (currentStyle.id === 'hybrid') {
      layers.satellite.addTo(map);
      layers.labels.addTo(map);
    } else {
      layers.streets.addTo(map);
    }
  }, [currentStyle.id, drivingTheme]);

  // Atualiza cursor quando em modo de marcação ou escolha de destino no mapa
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getContainer().style.cursor = placementKind || pickPointMode ? 'crosshair' : '';
  }, [placementKind, pickPointMode]);

  // Redimensiona mapa ao alternar tela cheia ou classe de altura do container
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.invalidateSize({ animate: false });
    const t = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
    return () => window.clearTimeout(t);
  }, [effectiveFullscreen, externalFs, containerClassName]);

  // Camada discreta com retângulos de cobertura Offline já baixados no aparelho
  useEffect(() => {
    const layer = offlineBoundsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!offlineCoverageBoxes || offlineCoverageBoxes.length === 0) return;

    for (const box of offlineCoverageBoxes) {
      const { minLat, maxLat, minLon, maxLon } = box.bounds;
      if (
        !Number.isFinite(minLat) ||
        !Number.isFinite(maxLat) ||
        !Number.isFinite(minLon) ||
        !Number.isFinite(maxLon) ||
        minLat >= maxLat ||
        minLon >= maxLon
      ) {
        continue;
      }

      L.rectangle(
        [
          [minLat, minLon],
          [maxLat, maxLon],
        ],
        {
          color: 'rgba(16, 185, 129, 0.7)',
          weight: 2,
          dashArray: '6 5',
          fillColor: '#10B981',
          fillOpacity: 0.06,
          interactive: false,
        }
      ).addTo(layer);
    }
  }, [offlineCoverageBoxes]);

  // Centraliza/enquadra o mapa sobre um pacote Offline ao clicar em "Ver no Mapa"
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusBoundsRequest) return;
    const { minLat, maxLat, minLon, maxLon } = focusBoundsRequest.bounds;
    if (
      !Number.isFinite(minLat) ||
      !Number.isFinite(maxLat) ||
      !Number.isFinite(minLon) ||
      !Number.isFinite(maxLon)
    ) {
      return;
    }
    setUserInteracted(true);
    map.invalidateSize({ animate: false });
    isProgrammaticMoveRef.current = true;
    try {
      map.fitBounds(
        [
          [minLat, minLon],
          [maxLat, maxLon],
        ],
        { padding: [44, 44], maxZoom: focusBoundsRequest.maxZoom ?? 15, animate: false }
      );
    } finally {
      isProgrammaticMoveRef.current = false;
    }
  }, [focusBoundsRequest?.nonce]);

  // Renderiza traçados paralelos finos (V1 = 0m, V2 = +1.8m, V3 = -1.8m) e modos de camada (Volta / Vel / Acel-Freio)
  useEffect(() => {
    const routeLayer = routeLayerRef.current;
    if (!routeLayer) return;
    routeLayer.clearLayers();

    const hasLap2 = Boolean(ghostTrace && ghostTrace.length > 1);
    const hasLap3 = Boolean(thirdTrace && thirdTrace.length > 1);
    const hasComparison = hasLap2 || hasLap3;
    const strokeWeight = hasComparison ? 2.6 : 3.2;
    const casingWeight = strokeWeight + 1.2;

    const allTraces = [
      ...(editableTrace.length > 1 ? editableTrace : []),
      ...(hasLap2 && ghostTrace ? ghostTrace : []),
      ...(hasLap3 && thirdTrace ? thirdTrace : []),
    ];
    const maxSpd = Math.max(
      60,
      ...allTraces.map((s) => (Number.isFinite(s.speedKmh) ? s.speedKmh : 0))
    );
    const minSpd = Math.min(
      maxSpd - 10,
      ...allTraces.map((s) => (Number.isFinite(s.speedKmh) ? s.speedKmh : maxSpd))
    );

    const drawHeatmapTrace = (
      rawTrace: VelocitySample[],
      offsetM: number,
      mode: 'speed' | 'accel'
    ) => {
      const simplified = simplifyTraceDouglasPeucker(rawTrace, 2);
      const trace = decimateSamplesForDisplay(simplified, 850);
      if (trace.length < 2) return;
      const latLngs = offsetTraceLatLngs(trace, offsetM);
      const groups: Array<{ color: string; pts: [number, number][] }> = [];

      for (let i = 1; i < trace.length; i += 1) {
        const prev = trace[i - 1];
        const curr = trace[i];
        let segColor = '#f59e0b';

        if (mode === 'speed') {
          const ratio = Math.max(
            0,
            Math.min(1, (curr.speedKmh - minSpd) / Math.max(12, maxSpd - minSpd))
          );
          segColor = speedRatioToGradientHex(ratio);
        } else {
          const longG =
            typeof curr.accelLongG === 'number'
              ? curr.accelLongG
              : computeSampleGForces(prev, curr).accelLongG;
          segColor = longG > 0.06 ? '#10b981' : longG < -0.06 ? '#E10600' : '#f59e0b';
        }

        const lastGroup = groups[groups.length - 1];
        if (lastGroup && lastGroup.color === segColor) {
          lastGroup.pts.push(latLngs[i]);
        } else {
          groups.push({ color: segColor, pts: [latLngs[i - 1], latLngs[i]] });
        }
      }

      for (const g of groups) {
        L.polyline(g.pts, {
          color: '#050608',
          weight: casingWeight,
          opacity: 0.42,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
        L.polyline(g.pts, {
          color: g.color,
          weight: strokeWeight,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
      }
    };

    const drawSolidTrace = (
      rawTrace: VelocitySample[],
      offsetM: number,
      color: string,
      casingColor = '#050608',
      casingOpacity = 0.45
    ) => {
      const simplified = simplifyTraceDouglasPeucker(rawTrace, 2);
      const trace = decimateSamplesForDisplay(simplified, 900);
      if (trace.length < 2) return;
      const latLngs = offsetTraceLatLngs(trace, offsetM);
      L.polyline(latLngs, {
        color: casingColor,
        weight: casingWeight,
        opacity: casingOpacity,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routeLayer);
      L.polyline(latLngs, {
        color,
        weight: strokeWeight,
        opacity: 0.96,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routeLayer);
    };

    const drawGuideTrace = (rawTrace: VelocitySample[]) => {
      const simplified = simplifyTraceDouglasPeucker(rawTrace, 2);
      const trace = decimateSamplesForDisplay(simplified, 800);
      if (trace.length < 2) return;
      const latLngs = offsetTraceLatLngs(trace, 0);
      L.polyline(latLngs, {
        color: '#050608',
        weight: 4.5,
        opacity: 0.45,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routeLayer);
      L.polyline(latLngs, {
        color: '#38BDF8',
        weight: 2.5,
        opacity: 0.85,
        dashArray: '6 5',
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routeLayer);
    };

    if (guideTrace && guideTrace.length > 1) {
      drawGuideTrace(guideTrace);
    }

    const drawDeltaTrace = (refRawTrace: VelocitySample[], cmpRawTrace: VelocitySample[]) => {
      const simplified = simplifyTraceDouglasPeucker(refRawTrace, 2);
      const trace = decimateSamplesForDisplay(simplified, 850);
      if (trace.length < 2) return;
      const latLngs = offsetTraceLatLngs(trace, 0);
      const cmpMaxKm = cmpRawTrace[cmpRawTrace.length - 1]?.distKm ?? 0;
      const groups: Array<{ color: string; pts: [number, number][] }> = [];

      for (let i = 1; i < trace.length; i += 1) {
        const prev = trace[i - 1];
        const curr = trace[i];
        let segColor = '#94A3B8';

        if (curr.distKm <= cmpMaxKm + 0.02) {
          const gPrev = interpolateSampleAtDist(cmpRawTrace, prev.distKm);
          const gCurr = interpolateSampleAtDist(cmpRawTrace, curr.distKm);
          if (gPrev && gCurr) {
            const refSegMs = curr.stageElapsedMs - prev.stageElapsedMs;
            const cmpSegMs = gCurr.stageElapsedMs - gPrev.stageElapsedMs;
            const segDeltaMs = cmpSegMs - refSegMs;
            if (segDeltaMs < -2) {
              segColor = '#10B981'; // V2 mais rápida neste trecho
            } else if (segDeltaMs > 2) {
              segColor = '#FF2A2A'; // V2 perdeu tempo neste trecho
            } else {
              segColor = '#F59E0B';
            }
          }
        }

        const lastGroup = groups[groups.length - 1];
        if (lastGroup && lastGroup.color === segColor) {
          lastGroup.pts.push(latLngs[i]);
        } else {
          groups.push({ color: segColor, pts: [latLngs[i - 1], latLngs[i]] });
        }
      }

      for (const g of groups) {
        L.polyline(g.pts, {
          color: '#050608',
          weight: casingWeight + 0.4,
          opacity: 0.48,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
        L.polyline(g.pts, {
          color: g.color,
          weight: strokeWeight + 0.5,
          opacity: 0.98,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
      }
    };

    if (heatmapMode === 'delta') {
      if (hasLap2 && ghostTrace && editableTrace.length > 1) {
        drawDeltaTrace(editableTrace, ghostTrace);
      } else if (hasLap3 && thirdTrace && editableTrace.length > 1) {
        drawDeltaTrace(editableTrace, thirdTrace);
      } else if (editableTrace.length > 1) {
        drawSolidTrace(editableTrace, 0, '#10B981');
      }
      return;
    }

    if (heatmapMode === 'laps') {
      if (hasLap3 && thirdTrace) {
        drawSolidTrace(thirdTrace, offsetGhostTrace ? -1.8 : 0, '#38BDF8');
      }
      if (hasLap2 && ghostTrace) {
        drawSolidTrace(ghostTrace, offsetGhostTrace ? 1.8 : 0, '#FF2A2A');
      }
      if (editableTrace.length > 1) {
        drawSolidTrace(editableTrace, 0, '#10B981');
      }
      return;
    }

    if (heatmapMode === 'speed' || heatmapMode === 'accel') {
      if (hasLap3 && thirdTrace) {
        drawHeatmapTrace(thirdTrace, offsetGhostTrace ? -1.8 : 0, heatmapMode);
      }
      if (hasLap2 && ghostTrace) {
        drawHeatmapTrace(ghostTrace, offsetGhostTrace ? 1.8 : 0, heatmapMode);
      }
      if (editableTrace.length > 1) {
        drawHeatmapTrace(editableTrace, 0, heatmapMode);
      }
      return;
    }

    // Modo padrão ('none' — Editor de Pista / Mapa Ao Vivo / Multi-Especial)
    if (multiTraces && multiTraces.length > 0) {
      for (const layerItem of multiTraces) {
        if (layerItem.trace.length < 2) continue;
        const simplifiedLayer = simplifyTraceDouglasPeucker(layerItem.trace, 2);
        const decimatedLayerTrace = decimateSamplesForDisplay(simplifiedLayer, 650);
        const latLngs = offsetTraceLatLngs(decimatedLayerTrace, 0);
        const lineWeight = layerItem.active ? 5 : 4;
        const casingPoly = L.polyline(latLngs, {
          color: layerItem.active ? '#FFFFFF' : '#0B0F17',
          weight: lineWeight + 2,
          opacity: layerItem.active ? 0.85 : 0.55,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
        const poly = L.polyline(latLngs, {
          color: layerItem.color || '#F97316',
          weight: lineWeight,
          opacity: layerItem.active === false ? 0.9 : 1,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(routeLayer);
        const handlePolyTap = (ev: L.LeafletMouseEvent) => {
          if (onSelectMultiTraceRef.current) {
            L.DomEvent.stopPropagation(ev);
            onSelectMultiTraceRef.current(layerItem.id);
          }
        };
        casingPoly.on('click', handlePolyTap);
        poly.on('click', handlePolyTap);

        if (showTraceLabels && layerItem.name && latLngs.length >= 2) {
          const midPt = latLngs[Math.floor(latLngs.length / 2)];
          const lblEl = document.createElement('div');
          lblEl.textContent = layerItem.name;
          lblEl.style.display = 'inline-block';
          lblEl.style.padding = '1.5px 6px';
          lblEl.style.borderRadius = '9999px';
          lblEl.style.background = 'rgba(11, 15, 23, 0.78)';
          lblEl.style.border = `1px solid ${layerItem.color || '#3B82F6'}`;
          lblEl.style.color = '#FFFFFF';
          lblEl.style.fontFamily = 'sans-serif';
          lblEl.style.fontSize = '9.5px';
          lblEl.style.fontWeight = '700';
          lblEl.style.lineHeight = '1.15';
          lblEl.style.whiteSpace = 'nowrap';
          lblEl.style.maxWidth = '155px';
          lblEl.style.overflow = 'hidden';
          lblEl.style.textOverflow = 'ellipsis';
          lblEl.style.transform = 'translate(-50%, -50%)';
          lblEl.style.boxShadow = '0 1px 4px rgba(0,0,0,0.65)';
          lblEl.style.cursor = 'pointer';
          lblEl.style.pointerEvents = 'auto';

          const lblIcon = L.divIcon({
            html: lblEl,
            className: 'pitstop-trace-label-divicon',
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          });
          const lblMarker = L.marker(midPt, {
            icon: lblIcon,
            zIndexOffset: layerItem.active ? 760 : 620,
          }).addTo(routeLayer);
          lblMarker.on('click', (ev) => {
            if (onSelectMultiTraceRef.current) {
              L.DomEvent.stopPropagation(ev);
              onSelectMultiTraceRef.current(layerItem.id);
            }
          });
        }

        if (layerItem.name && !onSelectMultiTraceRef.current && !suppressDefaultMarkerPopupsRef.current) {
          const popupEl = document.createElement('div');
          popupEl.style.fontFamily = 'sans-serif';
          popupEl.style.fontSize = '12px';
          const titleEl = document.createElement('strong');
          titleEl.textContent = layerItem.name;
          popupEl.appendChild(titleEl);
          if (layerItem.description) {
            const descEl = document.createElement('div');
            descEl.style.fontSize = '11px';
            descEl.style.marginTop = '2px';
            descEl.textContent = layerItem.description;
            popupEl.appendChild(descEl);
          }
          poly.bindPopup(popupEl);
        }
      }
      return;
    }

    if (hasLap3 && thirdTrace) {
      drawSolidTrace(thirdTrace, offsetGhostTrace ? -1.8 : 0, '#38BDF8');
    }
    if (hasLap2 && ghostTrace) {
      drawSolidTrace(ghostTrace, offsetGhostTrace ? 1.8 : 0, '#FF2A2A');
    }
    if (editableTrace.length > 1) {
      drawSolidTrace(editableTrace, 0, traceColor || '#E10600', '#FFFFFF', 0.78);
    }
  }, [editableTrace, traceColor, multiTraces, guideTrace, ghostTrace, thirdTrace, offsetGhostTrace, heatmapMode, showTraceLabels]);

  // Limpa etiquetas estáticas antigas (substituídas por tags dinâmicas nos pontinhos em movimento)
  useEffect(() => {
    const badgesLayer = speedBadgesLayerRef.current;
    if (!badgesLayer) return;
    badgesLayer.clearLayers();
  }, [editableTrace, ghostTrace]);

  // Scrubber estático para editor de pista (separado do routeLayer para manter 60fps no Replay)
  useEffect(() => {
    const scrubberLayer = scrubberLayerRef.current;
    if (!scrubberLayer) return;
    scrubberLayer.clearLayers();
    if (vehicleStyle !== 'default' || ghostCar || thirdCar) return;
    const scrubber = editableTrace[postEditIdx];
    if (scrubber) {
      L.circleMarker([scrubber.lat, scrubber.lon], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#38bdf8',
        fillOpacity: 1,
      }).addTo(scrubberLayer);
    }
  }, [editableTrace, postEditIdx, vehicleStyle, ghostCar, thirdCar]);

  // Renderiza cada Marco (@turf/turf linha transversal + seta perpendicular + marcador central no mesmo ponto)
  const gatesDataKey = useMemo(
    () =>
      orderedTraps
        .map(
          (t) =>
            `${t.id}:${t.lat.toFixed(7)},${t.lon.toFixed(7)},${t.bearingDeg},${t.widthM},${t.kind},${t.unidirectional !== false}`
        )
        .join('|'),
    [orderedTraps]
  );

  useEffect(() => {
    const gatesLayer = gatesLayerRef.current;
    if (!gatesLayer) return;
    gatesLayer.clearLayers();
    liveMarkerMapRef.current.clear();

    const cleanupListeners: Array<() => void> = [];

    let splitIdx = 0;
    for (const trap of orderedTraps) {
      if (trap.kind === 'split') splitIdx += 1;
      const isSelected = trap.id === selectedTrapId;
      const isUnlocked = unlockedTrapIdRef.current === trap.id;
      const color = trapColorByKind(trap.kind);

      const gateGeo = buildMarcoGateLineString(
        trap.lat,
        trap.lon,
        trap.bearingDeg,
        trap.widthM
      );
      const gateLatLngs: [number, number][] = gateGeo.geometry.coordinates.map(
        ([lng, lat]) => [lat, lng]
      );

      const arrowGeo = buildMarcoArrowGeometry(
        trap.lat,
        trap.lon,
        trap.bearingDeg,
        trap.widthM
      );
      const shaftLatLngs: [number, number][] = arrowGeo.shaftCoords.map(([lng, lat]) => [
        lat,
        lng,
      ]);
      const headLatLngs: [number, number][] = arrowGeo.headCoords.map(([lng, lat]) => [
        lat,
        lng,
      ]);

      // Casing escuro + linha transversal do portão (Turf P1 -> P2)
      const gateCasing = L.polyline(gateLatLngs, {
        color: '#000000',
        weight: isSelected ? 8 : 6,
        opacity: 0.78,
        lineCap: 'round',
      }).addTo(gatesLayer);
      const gateLine = L.polyline(gateLatLngs, {
        color: isSelected ? '#FFFFFF' : color,
        weight: isSelected ? 4.5 : 3.5,
        opacity: 0.98,
        lineCap: 'round',
      }).addTo(gatesLayer);

      // Seta perpendicular saindo do centro apontando o sentido da pista
      const arrowCasing = L.polyline(shaftLatLngs, {
        color: '#000000',
        weight: isSelected ? 7 : 5,
        opacity: 0.78,
        lineCap: 'round',
      }).addTo(gatesLayer);
      const arrowShaft = L.polyline(shaftLatLngs, {
        color,
        weight: isSelected ? 4 : 3,
        opacity: 0.98,
        lineCap: 'round',
      }).addTo(gatesLayer);
      const headCasing = L.polyline(headLatLngs, {
        color: '#000000',
        weight: isSelected ? 7 : 5,
        opacity: 0.78,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(gatesLayer);
      const headLine = L.polyline(headLatLngs, {
        color,
        weight: isSelected ? 4 : 3,
        opacity: 0.98,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(gatesLayer);

      const pinEl = createMarcoPinElement(trap, splitIdx, isSelected, isUnlocked);
      const icon = L.divIcon({
        html: pinEl,
        className: 'pitstop-marco-divicon',
        iconSize: [48, 48],
        iconAnchor: [24, 24],
      });

      const canDragNow =
        Boolean(onDragTrapEndRef.current) &&
        (!requireLongPressRef.current || isUnlocked);

      const marker = L.marker([trap.lat, trap.lon], {
        icon,
        draggable: canDragNow,
        zIndexOffset: isSelected ? 900 : 500,
      }).addTo(gatesLayer);

      const updateGateLines = (lat: number, lon: number) => {
        const liveGate = buildMarcoGateLineString(lat, lon, trap.bearingDeg, trap.widthM);
        const liveGateLatLngs: [number, number][] = liveGate.geometry.coordinates.map(
          ([lng, latPt]) => [latPt, lng]
        );
        const liveArrow = buildMarcoArrowGeometry(lat, lon, trap.bearingDeg, trap.widthM);
        const liveShaft: [number, number][] = liveArrow.shaftCoords.map(([lng, latPt]) => [
          latPt,
          lng,
        ]);
        const liveHead: [number, number][] = liveArrow.headCoords.map(([lng, latPt]) => [
          latPt,
          lng,
        ]);
        gateCasing.setLatLngs(liveGateLatLngs);
        gateLine.setLatLngs(liveGateLatLngs);
        arrowCasing.setLatLngs(liveShaft);
        arrowShaft.setLatLngs(liveShaft);
        headCasing.setLatLngs(liveHead);
        headLine.setLatLngs(liveHead);
      };

      liveMarkerMapRef.current.set(trap.id, { marker, pinEl, updateGateLines });

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        onSelectTrapRef.current?.(trap.id);
      });

      // Atualiza linha transversal e seta em tempo real durante o arrasto
      marker.on('drag', () => {
        const pos = marker.getLatLng();
        updateGateLines(pos.lat, pos.lng);
      });

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onSelectTrapRef.current?.(trap.id);
        onDragTrapEndRef.current?.(trap.id, pos.lat, pos.lng);
        if (requireLongPressRef.current) {
          onLongPressTrapRef.current?.(trap.id);
          setUnlockedTrapId(null);
        }
      });

      // Proteção Long Press (400ms) para destravar arrasto de marcador existente
      if (requireLongPressRef.current && onDragTrapEndRef.current) {
        let pointerId: number | null = null;
        let startX = 0;
        let startY = 0;
        let showTimer: number | null = null;
        let unlockTimer: number | null = null;
        let slideActive = false;
        let slideMoved = false;

        const clearHold = () => {
          if (showTimer !== null) {
            window.clearTimeout(showTimer);
            showTimer = null;
          }
          if (unlockTimer !== null) {
            window.clearTimeout(unlockTimer);
            unlockTimer = null;
          }
          setHoldRing(null);
        };

        const onPinPointerDown = (ev: PointerEvent) => {
          if (!ev.isPrimary || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
          if (unlockedTrapIdRef.current === trap.id) {
            armUnlockRef.current(trap.id);
            return;
          }
          clearHold();
          pointerId = ev.pointerId;
          startX = ev.clientX;
          startY = ev.clientY;
          slideActive = false;
          slideMoved = false;

          const cont = containerRef.current;
          const wrap = outerWrapperRef.current;
          const map = mapRef.current;
          if (!cont || !map) return;
          const wRect = (wrap ?? cont).getBoundingClientRect();
          const relX = ev.clientX - wRect.left;
          const relY = ev.clientY - wRect.top;

          showTimer = window.setTimeout(() => {
            if (pointerId === ev.pointerId) {
              setHoldRing({ x: relX, y: relY });
            }
          }, 100);

          unlockTimer = window.setTimeout(() => {
            if (pointerId !== ev.pointerId) return;
            clearHold();
            slideActive = true;
            map.dragging.disable();
            triggerFeedbackRef.current(relX, relY, 'Modo edição — solte ou arraste');
            onSelectTrapRef.current?.(trap.id);
            armUnlockRef.current(trap.id);
          }, 400);
        };

        const onWinPointerMove = (ev: PointerEvent) => {
          if (pointerId !== ev.pointerId) return;
          if (!slideActive) {
            if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 10) {
              clearHold();
              pointerId = null;
            }
            return;
          }
          const cont = containerRef.current;
          const map = mapRef.current;
          if (!cont || !map) return;
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) {
            slideMoved = true;
          }
          const localPt = clientToMapContainerPoint(ev.clientX, ev.clientY);
          const rect = cont.getBoundingClientRect();
          const ll = map.containerPointToLatLng(
            localPt ?? [ev.clientX - rect.left, ev.clientY - rect.top]
          );
          marker.setLatLng(ll);
          updateGateLines(ll.lat, ll.lng);
        };

        const onWinPointerUp = (ev: PointerEvent) => {
          if (pointerId !== ev.pointerId) return;
          clearHold();
          const map = mapRef.current;
          if (slideActive) {
            map?.dragging.enable();
            if (slideMoved) {
              const pos = marker.getLatLng();
              onDragTrapEndRef.current?.(trap.id, pos.lat, pos.lng);
            }
            onSelectTrapRef.current?.(trap.id);
            onLongPressTrapRef.current?.(trap.id);
            setUnlockedTrapId(null);
          }
          slideActive = false;
          slideMoved = false;
          pointerId = null;
        };

        const onPinContextMenu = (ev: MouseEvent) => {
          ev.preventDefault();
        };

        pinEl.addEventListener('pointerdown', onPinPointerDown);
        pinEl.addEventListener('contextmenu', onPinContextMenu);
        window.addEventListener('pointermove', onWinPointerMove);
        window.addEventListener('pointerup', onWinPointerUp);
        window.addEventListener('pointercancel', onWinPointerUp);

        cleanupListeners.push(() => {
          clearHold();
          pinEl.removeEventListener('pointerdown', onPinPointerDown);
          pinEl.removeEventListener('contextmenu', onPinContextMenu);
          window.removeEventListener('pointermove', onWinPointerMove);
          window.removeEventListener('pointerup', onWinPointerUp);
          window.removeEventListener('pointercancel', onWinPointerUp);
        });
      }
    }

    return () => {
      cleanupListeners.forEach((fn) => fn());
    };
  }, [orderedTraps, selectedTrapId, gatesDataKey, requireLongPressForTraps]);

  // Atualiza estado draggable + halo visual sem recriar os marcadores durante o gesto
  useEffect(() => {
    for (const [id, entry] of liveMarkerMapRef.current.entries()) {
      const canDrag =
        Boolean(onDragTrapEndRef.current) &&
        (!requireLongPressForTraps || unlockedTrapId === id);
      if (canDrag) {
        entry.marker.dragging?.enable();
      } else {
        entry.marker.dragging?.disable();
      }
      if (requireLongPressForTraps && unlockedTrapId === id) {
        entry.pinEl.style.cursor = 'grabbing';
        entry.pinEl.style.boxShadow = '0 0 0 3px #10B981, 0 0 18px rgba(16, 185, 129, 0.85)';
        entry.pinEl.style.background = 'rgba(16, 185, 129, 0.2)';
      } else {
        entry.pinEl.style.cursor = requireLongPressForTraps ? 'pointer' : 'grab';
        entry.pinEl.style.boxShadow = '';
        entry.pinEl.style.background = '';
      }
    }
  }, [unlockedTrapId, requireLongPressForTraps, gatesDataKey]);

  // Renderiza pinos identificáveis e clicáveis de Largada / Chegada para todas as pistas visíveis
  useEffect(() => {
    const pinsLayer = stagePinsLayerRef.current;
    if (!pinsLayer) return;
    pinsLayer.clearLayers();
    if (!stagePins || stagePins.length === 0) return;

    for (const pin of stagePins) {
      if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lon)) continue;
      const isStart = pin.kind === 'start';
      const pinColor = isStart ? '#10B981' : '#E10600';

      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'center';
      wrap.style.transform = 'translate(-50%, -95%)';
      wrap.style.pointerEvents = 'auto';
      wrap.style.cursor = 'pointer';

      // Minimalist MAPS.ME-style compact teardrop pin (~20x24px)
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '20');
      svg.setAttribute('height', '24');
      svg.setAttribute('viewBox', '0 0 24 28');
      svg.style.filter = 'drop-shadow(0 1.5px 3px rgba(0,0,0,0.7))';

      const drop = document.createElementNS(svgNS, 'path');
      drop.setAttribute(
        'd',
        'M12 1.5C6.75 1.5 2.5 5.75 2.5 11c0 6.75 9.5 15.5 9.5 15.5s9.5-8.75 9.5-15.5c0-5.25-4.25-9.5-9.5-9.5z'
      );
      drop.setAttribute('fill', pinColor);
      drop.setAttribute('stroke', '#FFFFFF');
      drop.setAttribute('stroke-width', '2');
      svg.appendChild(drop);

      if (isStart) {
        const playGlyph = document.createElementNS(svgNS, 'polygon');
        playGlyph.setAttribute('points', '9.8,7.6 16.2,11 9.8,14.4');
        playGlyph.setAttribute('fill', '#FFFFFF');
        svg.appendChild(playGlyph);
      } else {
        const finishGlyph = document.createElementNS(svgNS, 'rect');
        finishGlyph.setAttribute('x', '9');
        finishGlyph.setAttribute('y', '8');
        finishGlyph.setAttribute('width', '6');
        finishGlyph.setAttribute('height', '6');
        finishGlyph.setAttribute('rx', '1');
        finishGlyph.setAttribute('fill', '#FFFFFF');
        svg.appendChild(finishGlyph);
      }

      wrap.appendChild(svg);

      if (!hideMarkerLabels) {
        const label = document.createElement('span');
        label.textContent = pin.label;
        label.style.marginTop = '1px';
        label.style.background = 'rgba(11, 15, 23, 0.82)';
        label.style.border = `1px solid ${pinColor}`;
        label.style.color = '#FFFFFF';
        label.style.fontFamily = 'sans-serif';
        label.style.fontSize = '9.5px';
        label.style.fontWeight = '700';
        label.style.lineHeight = '1.15';
        label.style.padding = '1px 5px';
        label.style.borderRadius = '9999px';
        label.style.whiteSpace = 'nowrap';
        label.style.maxWidth = '145px';
        label.style.overflow = 'hidden';
        label.style.textOverflow = 'ellipsis';
        label.style.boxShadow = '0 1px 4px rgba(0,0,0,0.7)';
        wrap.appendChild(label);
      }

      const icon = L.divIcon({
        html: wrap,
        className: 'pitstop-stage-pin-divicon',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([pin.lat, pin.lon], {
        icon,
        zIndexOffset: isStart ? 730 : 715,
      }).addTo(pinsLayer);

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        onSelectStagePinRef.current?.(pin);
      });
    }
  }, [stagePins, hideMarkerLabels]);

  // Renderiza Pontos de Interesse / Waypoints (ex: "Parque Serviços") sem criar trilhas vazias
  useEffect(() => {
    const wpLayer = waypointLayerRef.current;
    if (!wpLayer) return;
    wpLayer.clearLayers();
    if (!waypoints || waypoints.length === 0) return;

    for (const wp of waypoints) {
      if (!Number.isFinite(wp.lat) || !Number.isFinite(wp.lon)) continue;
      const pinColor = waypointColorOverride || wp.color || '#9333EA';
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'center';
      wrap.style.transform = 'translate(-50%, -95%)';
      wrap.style.pointerEvents = 'auto';
      wrap.style.cursor = 'pointer';

      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '20');
      svg.setAttribute('height', '24');
      svg.setAttribute('viewBox', '0 0 24 28');
      svg.style.filter = 'drop-shadow(0 1.5px 3px rgba(0,0,0,0.7))';

      const pin = document.createElementNS(svgNS, 'path');
      pin.setAttribute(
        'd',
        'M12 1.5C6.75 1.5 2.5 5.75 2.5 11c0 6.75 9.5 15.5 9.5 15.5s9.5-8.75 9.5-15.5c0-5.25-4.25-9.5-9.5-9.5z'
      );
      pin.setAttribute('fill', pinColor);
      pin.setAttribute('stroke', '#FFFFFF');
      pin.setAttribute('stroke-width', '2');
      svg.appendChild(pin);

      const dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', '12');
      dot.setAttribute('cy', '10.8');
      dot.setAttribute('r', '2.8');
      dot.setAttribute('fill', '#FFFFFF');
      svg.appendChild(dot);

      wrap.appendChild(svg);

      if (!hideMarkerLabels) {
        const label = document.createElement('span');
        label.textContent = wp.name;
        label.style.marginTop = '1px';
        label.style.background = 'rgba(11, 15, 23, 0.82)';
        label.style.border = `1px solid ${pinColor}`;
        label.style.color = '#FFFFFF';
        label.style.fontFamily = 'sans-serif';
        label.style.fontSize = '9.5px';
        label.style.fontWeight = '700';
        label.style.lineHeight = '1.15';
        label.style.padding = '1px 5px';
        label.style.borderRadius = '9999px';
        label.style.whiteSpace = 'nowrap';
        label.style.maxWidth = '140px';
        label.style.overflow = 'hidden';
        label.style.textOverflow = 'ellipsis';
        label.style.boxShadow = '0 1px 4px rgba(0,0,0,0.65)';
        wrap.appendChild(label);
      }

      const icon = L.divIcon({
        html: wrap,
        className: 'pitstop-waypoint-divicon',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([wp.lat, wp.lon], {
        icon,
        zIndexOffset: 650,
      }).addTo(wpLayer);

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        onSelectWaypointRef.current?.(wp);
      });

      if (!suppressDefaultMarkerPopupsRef.current) {
        const popupEl = document.createElement('div');
        popupEl.style.fontFamily = 'sans-serif';
        popupEl.style.fontSize = '12px';
        const titleEl = document.createElement('strong');
        titleEl.textContent = wp.name;
        popupEl.appendChild(titleEl);
        if (wp.description) {
          const descEl = document.createElement('div');
          descEl.style.fontSize = '11px';
          descEl.style.marginTop = '2px';
          descEl.textContent = wp.description;
          popupEl.appendChild(descEl);
        }
        marker.bindPopup(popupEl);
      }
    }
  }, [waypoints, hideMarkerLabels, waypointColorOverride]);

  // Renderiza Notas Rápidas do Navegador ("Frenagem", "Atenção/Valeta", "Corte") com distância exata
  useEffect(() => {
    const notesLayer = routeNotesLayerRef.current;
    if (!notesLayer) return;
    notesLayer.clearLayers();
    if (!routeNotes || routeNotes.length === 0) return;

    for (const note of routeNotes) {
      if (!Number.isFinite(note.lat) || !Number.isFinite(note.lon)) continue;
      const color =
        note.kind === 'brake' ? '#FF2A2A' : note.kind === 'danger' ? '#F59E0B' : '#38BDF8';
      const shortTag = note.kind === 'brake' ? 'FR' : note.kind === 'danger' ? '!' : 'C';

      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'center';
      wrap.style.transform = 'translate(-50%, -100%)';
      wrap.style.pointerEvents = 'auto';
      wrap.style.cursor = 'pointer';

      const badge = document.createElement('div');
      badge.style.display = 'inline-flex';
      badge.style.alignItems = 'center';
      badge.style.gap = '4px';
      badge.style.padding = '2px 6px';
      badge.style.borderRadius = '6px';
      badge.style.background = '#090C12';
      badge.style.border = `1.5px solid ${color}`;
      badge.style.color = '#FFFFFF';
      badge.style.fontFamily = 'monospace';
      badge.style.fontSize = '9.5px';
      badge.style.fontWeight = '900';
      badge.style.whiteSpace = 'nowrap';
      badge.style.boxShadow = '0 2px 6px rgba(0,0,0,0.88)';

      const dot = document.createElement('span');
      dot.style.display = 'inline-flex';
      dot.style.alignItems = 'center';
      dot.style.justifyContent = 'center';
      dot.style.minWidth = '14px';
      dot.style.height = '14px';
      dot.style.borderRadius = '3px';
      dot.style.background = color;
      dot.style.color = note.kind === 'danger' ? '#050608' : '#FFFFFF';
      dot.style.fontSize = '8.5px';
      dot.style.fontWeight = '900';
      dot.textContent = shortTag;

      const txt = document.createElement('span');
      txt.textContent = `${note.label} · ${note.distMeters}m`;

      badge.appendChild(dot);
      badge.appendChild(txt);
      wrap.appendChild(badge);

      const stem = document.createElement('div');
      stem.style.width = '2px';
      stem.style.height = '8px';
      stem.style.background = color;
      wrap.appendChild(stem);

      const icon = L.divIcon({
        html: wrap,
        className: 'pitstop-route-note-divicon',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([note.lat, note.lon], {
        icon,
        zIndexOffset: 820,
      }).addTo(notesLayer);

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        onSelectRouteNoteRef.current?.(note);
      });
    }
  }, [routeNotes]);

  // Linha guia de deslocamento GPS -> Destino selecionado (OSRM + fallback direto por azimute em estradas de terra)
  useEffect(() => {
    const transitLayer = transitLayerRef.current;
    if (!transitLayer) return;
    transitLayer.clearLayers();
    if (!transitRoute && !pickedPoint) return;

    if (transitRoute) {
      const destLatLng: [number, number] = [transitRoute.toLat, transitRoute.toLon];
      const lineColor = transitRoute.color || '#0B57D0';
      const hasRoadPolyline =
        Array.isArray(transitRoute.routeLatLngs) && transitRoute.routeLatLngs.length >= 2;

      if (hasRoadPolyline) {
        const roadPts = transitRoute.routeLatLngs!;
        L.polyline(roadPts, {
          color: '#050608',
          weight: 9,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(transitLayer);
        L.polyline(roadPts, {
          color: lineColor,
          weight: 5,
          opacity: 0.98,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(transitLayer);

        // Conector final tracejado caso o OSRM pare na via pavimentada antes da estrada de terra
        const lastRoadPt = roadPts[roadPts.length - 1];
        if (
          lastRoadPt &&
          haversineMetersVel(lastRoadPt[0], lastRoadPt[1], destLatLng[0], destLatLng[1]) > 25
        ) {
          L.polyline([lastRoadPt, destLatLng], {
            color: '#050608',
            weight: 7,
            opacity: 0.75,
            dashArray: '8 8',
            lineCap: 'round',
          }).addTo(transitLayer);
          L.polyline([lastRoadPt, destLatLng], {
            color: '#38BDF8',
            weight: 3.5,
            opacity: 0.95,
            dashArray: '8 8',
            lineCap: 'round',
          }).addTo(transitLayer);
        }
      } else if (currentPos) {
        // Fallback direto por azimute quando offline ou fora de vias mapeadas pelo OSRM (estrada de terra)
        const directPts: [number, number][] = [
          [currentPos.lat, currentPos.lon],
          destLatLng,
        ];
        L.polyline(directPts, {
          color: '#050608',
          weight: 7,
          opacity: 0.8,
          dashArray: '10 8',
          lineCap: 'round',
        }).addTo(transitLayer);
        L.polyline(directPts, {
          color: '#38BDF8',
          weight: 4,
          opacity: 0.98,
          dashArray: '10 8',
          lineCap: 'round',
        }).addTo(transitLayer);
      }

      const beaconWrap = document.createElement('div');
      beaconWrap.style.display = 'flex';
      beaconWrap.style.flexDirection = 'column';
      beaconWrap.style.alignItems = 'center';
      beaconWrap.style.transform = hideMarkerLabels ? 'translate(-50%, -50%)' : 'translate(-50%, -82%)';
      beaconWrap.style.pointerEvents = 'none';

      const ring = document.createElement('div');
      ring.style.width = '20px';
      ring.style.height = '20px';
      ring.style.borderRadius = '9999px';
      ring.style.background = lineColor;
      ring.style.border = '3px solid #FFFFFF';
      ring.style.boxShadow = `0 0 14px ${lineColor}, 0 2px 8px rgba(0,0,0,0.85)`;
      beaconWrap.appendChild(ring);

      if (transitRoute.label && !hideMarkerLabels) {
        const lbl = document.createElement('span');
        lbl.textContent = transitRoute.label;
        lbl.style.marginTop = '3px';
        lbl.style.background = 'rgba(7, 10, 14, 0.92)';
        lbl.style.border = `1.5px solid ${lineColor}`;
        lbl.style.color = '#FFFFFF';
        lbl.style.fontFamily = 'monospace';
        lbl.style.fontSize = '10px';
        lbl.style.fontWeight = '800';
        lbl.style.padding = '2px 7px';
        lbl.style.borderRadius = '6px';
        lbl.style.whiteSpace = 'nowrap';
        lbl.style.maxWidth = '180px';
        lbl.style.overflow = 'hidden';
        lbl.style.textOverflow = 'ellipsis';
        beaconWrap.appendChild(lbl);
      }

      const beaconIcon = L.divIcon({
        html: beaconWrap,
        className: 'pitstop-transit-dest-divicon',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker(destLatLng, {
        icon: beaconIcon,
        interactive: false,
        zIndexOffset: 980,
      }).addTo(transitLayer);
    } else if (pickedPoint) {
      const pinWrap = document.createElement('div');
      pinWrap.style.display = 'flex';
      pinWrap.style.flexDirection = 'column';
      pinWrap.style.alignItems = 'center';
      pinWrap.style.transform = 'translate(-50%, -88%)';
      pinWrap.style.pointerEvents = 'none';

      const dot = document.createElement('div');
      dot.style.width = '22px';
      dot.style.height = '22px';
      dot.style.borderRadius = '9999px';
      dot.style.background = '#0B57D0';
      dot.style.border = '3px solid #FFFFFF';
      dot.style.boxShadow = '0 0 16px rgba(11,87,208,0.9), 0 3px 8px rgba(0,0,0,0.85)';
      pinWrap.appendChild(dot);

      const lbl = document.createElement('span');
      lbl.textContent = pickedPoint.label || 'Ponto no Mapa';
      lbl.style.marginTop = '3px';
      lbl.style.background = 'rgba(7, 10, 14, 0.92)';
      lbl.style.border = '1.5px solid #38BDF8';
      lbl.style.color = '#FFFFFF';
      lbl.style.fontFamily = 'monospace';
      lbl.style.fontSize = '10px';
      lbl.style.fontWeight = '800';
      lbl.style.padding = '2px 7px';
      lbl.style.borderRadius = '6px';
      lbl.style.whiteSpace = 'nowrap';
      pinWrap.appendChild(lbl);

      const icon = L.divIcon({
        html: pinWrap,
        className: 'pitstop-picked-point-divicon',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([pickedPoint.lat, pickedPoint.lon], {
        icon,
        interactive: false,
        zIndexOffset: 985,
      }).addTo(transitLayer);
    }
  }, [transitRoute, pickedPoint, currentPos?.lat, currentPos?.lon, hideMarkerLabels]);

  // Renderiza marcadores persistentes de Alta Taxa (30/60fps) para V1, V2 e V3
  useEffect(() => {
    const carLayer = carLayerRef.current;
    if (!carLayer) return;

    const useArrowCursor = Boolean(navigationMode && vehicleStyle === 'default');
    const iconPx = useArrowCursor ? 50 : compactCarMarkers ? 12 : 18;
    const anchorPx = useArrowCursor ? 25 : compactCarMarkers ? 6 : 9;

    // Carro 1 (Seta 3D de Navegação estilo Waze/Maps ou ponto de volta + velocidade ao vivo)
    if (currentPos) {
      if (
        !primaryMarkerRef.current ||
        primaryMarkerRef.current.variant !== vehicleStyle ||
        primaryMarkerRef.current.compact !== compactCarMarkers ||
        primaryMarkerRef.current.arrowCursor !== useArrowCursor
      ) {
        if (primaryMarkerRef.current) {
          carLayer.removeLayer(primaryMarkerRef.current.marker);
        }
        let el: HTMLDivElement;
        let arrowSvg: SVGSVGElement | undefined;
        let speedPill: HTMLSpanElement | undefined;
        if (useArrowCursor) {
          const created = createNavigationArrowCursorElement(navHeadingDeg);
          el = created.el;
          arrowSvg = created.arrowSvg;
        } else {
          const created = createVehicleMarkerElement(navHeadingDeg, vehicleStyle, compactCarMarkers);
          el = created.el;
          speedPill = created.speedPill;
        }
        const icon = L.divIcon({
          html: el,
          className: 'pitstop-car-divicon',
          iconSize: [iconPx, iconPx],
          iconAnchor: [anchorPx, anchorPx],
        });
        const marker = L.marker([currentPos.lat, currentPos.lon], {
          icon,
          interactive: false,
          zIndexOffset: 1100,
        }).addTo(carLayer);
        primaryMarkerRef.current = {
          marker,
          el,
          speedPill,
          arrowSvg,
          variant: vehicleStyle,
          compact: compactCarMarkers,
          arrowCursor: useArrowCursor,
        };
      } else {
        primaryMarkerRef.current.marker.setLatLng([currentPos.lat, currentPos.lon]);
        if (primaryMarkerRef.current.arrowSvg) {
          primaryMarkerRef.current.arrowSvg.style.transform = `rotate(${navHeadingDeg ?? 0}deg)`;
        }
      }

      if (primaryMarkerRef.current?.speedPill) {
        if (typeof currentSpeedKmh === 'number' && Number.isFinite(currentSpeedKmh)) {
          primaryMarkerRef.current.speedPill.style.display = 'inline-block';
          primaryMarkerRef.current.speedPill.textContent = `${Math.round(currentSpeedKmh)} km/h`;
        } else {
          primaryMarkerRef.current.speedPill.style.display = 'none';
        }
      }
    } else if (primaryMarkerRef.current) {
      carLayer.removeLayer(primaryMarkerRef.current.marker);
      primaryMarkerRef.current = null;
    }

    // Carro 2 (Volta 2 Vermelho + velocidade ao vivo deslocada para baixo)
    if (ghostCar) {
      const [gLat, gLon] = offsetGhostTrace
        ? offsetPointAlongTrace(ghostTrace, ghostCar.lat, ghostCar.lon, 1.8)
        : [ghostCar.lat, ghostCar.lon];

      if (!ghostMarkerRef.current || ghostMarkerRef.current.compact !== compactCarMarkers) {
        if (ghostMarkerRef.current) {
          carLayer.removeLayer(ghostMarkerRef.current.marker);
        }
        const { el, speedPill } = createVehicleMarkerElement(
          ghostCar.headingDeg,
          'lap2',
          compactCarMarkers
        );
        const icon = L.divIcon({
          html: el,
          className: 'pitstop-car-divicon',
          iconSize: [iconPx, iconPx],
          iconAnchor: [anchorPx, anchorPx],
        });
        const marker = L.marker([gLat, gLon], {
          icon,
          interactive: false,
          zIndexOffset: 1050,
        }).addTo(carLayer);
        ghostMarkerRef.current = { marker, el, speedPill, compact: compactCarMarkers };
      } else {
        ghostMarkerRef.current.marker.setLatLng([gLat, gLon]);
      }

      if (typeof ghostCar.speedKmh === 'number' && Number.isFinite(ghostCar.speedKmh)) {
        ghostMarkerRef.current.speedPill.style.display = 'inline-block';
        ghostMarkerRef.current.speedPill.textContent = `${Math.round(ghostCar.speedKmh)} km/h`;
      } else {
        ghostMarkerRef.current.speedPill.style.display = 'none';
      }
    } else if (ghostMarkerRef.current) {
      carLayer.removeLayer(ghostMarkerRef.current.marker);
      ghostMarkerRef.current = null;
    }

    // Carro 3 (Volta 3 Ciano + velocidade ao vivo à direita)
    if (thirdCar) {
      const [tLat, tLon] = offsetGhostTrace
        ? offsetPointAlongTrace(thirdTrace, thirdCar.lat, thirdCar.lon, -1.8)
        : [thirdCar.lat, thirdCar.lon];

      if (!thirdMarkerRef.current || thirdMarkerRef.current.compact !== compactCarMarkers) {
        if (thirdMarkerRef.current) {
          carLayer.removeLayer(thirdMarkerRef.current.marker);
        }
        const { el, speedPill } = createVehicleMarkerElement(
          thirdCar.headingDeg,
          'lap3',
          compactCarMarkers
        );
        const icon = L.divIcon({
          html: el,
          className: 'pitstop-car-divicon',
          iconSize: [iconPx, iconPx],
          iconAnchor: [anchorPx, anchorPx],
        });
        const marker = L.marker([tLat, tLon], {
          icon,
          interactive: false,
          zIndexOffset: 1030,
        }).addTo(carLayer);
        thirdMarkerRef.current = { marker, el, speedPill, compact: compactCarMarkers };
      } else {
        thirdMarkerRef.current.marker.setLatLng([tLat, tLon]);
      }

      if (typeof thirdCar.speedKmh === 'number' && Number.isFinite(thirdCar.speedKmh)) {
        thirdMarkerRef.current.speedPill.style.display = 'inline-block';
        thirdMarkerRef.current.speedPill.textContent = `${Math.round(thirdCar.speedKmh)} km/h`;
      } else {
        thirdMarkerRef.current.speedPill.style.display = 'none';
      }
    } else if (thirdMarkerRef.current) {
      carLayer.removeLayer(thirdMarkerRef.current.marker);
      thirdMarkerRef.current = null;
    }
  }, [
    currentPos,
    currentSpeedKmh,
    navHeadingDeg,
    navigationMode,
    vehicleStyle,
    compactCarMarkers,
    ghostCar,
    ghostTrace,
    thirdCar,
    thirdTrace,
    offsetGhostTrace,
  ]);

  const runProgrammaticMove = (fn: (m: L.Map) => void) => {
    const m = mapRef.current;
    if (!m) return;
    isProgrammaticMoveRef.current = true;
    try {
      fn(m);
    } finally {
      isProgrammaticMoveRef.current = false;
    }
  };

  const handleUserZoomStep = (delta: 1 | -1) => {
    if (!userInteractedRef.current) {
      setUserInteracted(true);
      onAutoFollowPausedRef.current?.();
    }
    if (delta > 0) {
      mapRef.current?.zoomIn();
    } else {
      mapRef.current?.zoomOut();
    }
  };

  const fitMapToTrackOrCenter = (force = false) => {
    const map = mapRef.current;
    if (!map) return;

    const multiPts: [number, number][] = multiTraces
      ? multiTraces.flatMap((mt) => mt.trace.map((s): [number, number] => [s.lat, s.lon]))
      : [];
    const stagePinPts: [number, number][] = stagePins
      ? stagePins.map((p): [number, number] => [p.lat, p.lon])
      : [];
    const wpPts: [number, number][] = waypoints
      ? waypoints.map((w): [number, number] => [w.lat, w.lon])
      : [];

    const pts: [number, number][] = [
      ...editableTrace.map((s): [number, number] => [s.lat, s.lon]),
      ...multiPts,
      ...stagePinPts,
      ...wpPts,
      ...(guideTrace ? guideTrace.map((s): [number, number] => [s.lat, s.lon]) : []),
      ...(ghostTrace ? ghostTrace.map((s): [number, number] => [s.lat, s.lon]) : []),
      ...(thirdTrace ? thirdTrace.map((s): [number, number] => [s.lat, s.lon]) : []),
      ...orderedTraps.map((t): [number, number] => [t.lat, t.lon]),
    ];

    const key =
      pts.length > 0
        ? `${trackId}:${editableTrace.length}:${multiTraces?.length ?? 0}:${multiPts.length}:${stagePinPts.length}:${wpPts.length}:${guideTrace?.length ?? 0}:${ghostTrace?.length ?? 0}:${thirdTrace?.length ?? 0}:${orderedTraps.length}`
        : currentPos
          ? `pos:${trackId}`
          : '';
    if (!force && lastFittedKeyRef.current === key) return;

    if (pts.length >= 2) {
      lastFittedKeyRef.current = key;
      map.invalidateSize({ animate: false });
      const bounds = L.latLngBounds(pts);
      runProgrammaticMove((m) => m.fitBounds(bounds, { padding: [36, 36], maxZoom: 17, animate: false }));
      return;
    }

    if (pts.length === 1) {
      lastFittedKeyRef.current = key;
      runProgrammaticMove((m) => m.setView(pts[0], 17, { animate: false }));
      return;
    }

    if (currentPos) {
      lastFittedKeyRef.current = key;
      map.invalidateSize({ animate: false });
      runProgrammaticMove((m) => m.setView([currentPos.lat, currentPos.lon], 17, { animate: false }));
    }
  };

  useEffect(() => {
    if (navigationMode || autoFollowCar || userInteracted) return;
    fitMapToTrackOrCenter(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    trackId,
    editableTrace.length,
    multiTraces?.length,
    stagePins?.length,
    waypoints?.length,
    guideTrace?.length,
    ghostTrace?.length,
    thirdTrace?.length,
    orderedTraps.length,
    navigationMode,
    autoFollowCar,
    userInteracted,
    currentPos?.lat,
    currentPos?.lon,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    const isAutoActive = Boolean(map && (navigationMode || autoFollowCar) && !userInteracted);
    if (!isAutoActive || !map || !currentPos) {
      prevAutoNavFollowRef.current = isAutoActive;
      return;
    }
    const now = Date.now();
    const justEnteredAuto = !prevAutoNavFollowRef.current;
    prevAutoNavFollowRef.current = true;
    if (!justEnteredAuto && now - lastNavEaseRef.current < 160) return;
    lastNavEaseRef.current = now;

    // Preserva sempre o zoom escolhido pelo usuário após entrar em navegação;
    // aplica zoom aproximado ao ativar "Seguir" ou entrar na navegação.
    const curZ = map.getZoom();
    const targetZoom = justEnteredAuto
      ? is3dDrivingActive
        ? Math.max(curZ, 17.5)
        : navigationMode
          ? Math.max(curZ, 17)
          : Math.max(curZ, 16.5)
      : curZ;
    runProgrammaticMove((m) =>
      m.setView([currentPos.lat, currentPos.lon], targetZoom, {
        animate: false,
      })
    );
  }, [navigationMode, autoFollowCar, userInteracted, currentPos, is3dDrivingActive]);

  // External recenter trigger (snap back to 3D Heading-Up & close driving zoom)
  useEffect(() => {
    if (recenterTrigger <= 0) return;
    setManualRotationDeg(0);
    setUserInteracted(false);
    prevAutoNavFollowRef.current = true;
    if (currentPos && mapRef.current) {
      runProgrammaticMove((m) =>
        m.setView([currentPos.lat, currentPos.lon], driving3dMode ? 18 : 17.5, {
          animate: false,
        })
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterTrigger]);

  const cycleMapStyle = () => {
    if (onCycleMapStyle) {
      onCycleMapStyle();
      return;
    }
    setStyleIndex((prev) => (prev + 1) % MAP_STYLES.length);
  };

  const centerOnMyPosition = async () => {
    const map = mapRef.current;
    if (!map) return;

    if (currentPos) {
      runProgrammaticMove((m) =>
        m.setView([currentPos.lat, currentPos.lon], Math.max(m.getZoom(), 17), { animate: false })
      );
    }

    if (onRequestCenterPos) {
      try {
        const fresh = await onRequestCenterPos();
        if (fresh && mapRef.current) {
          runProgrammaticMove((m) =>
            m.setView([fresh.lat, fresh.lon], Math.max(m.getZoom(), 17), { animate: false })
          );
          return;
        }
      } catch {
        // Fallback below
      }
    }

    try {
      if (Capacitor.isNativePlatform()) {
        const pos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 5000,
          maximumAge: 0,
        });
        runProgrammaticMove((m) =>
          m.setView([pos.coords.latitude, pos.coords.longitude], Math.max(m.getZoom(), 17), {
            animate: false,
          })
        );
        return;
      }
      if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            runProgrammaticMove((m) =>
              m.setView([pos.coords.latitude, pos.coords.longitude], Math.max(m.getZoom(), 17), {
                animate: false,
              })
            );
          },
          () => {
            if (!currentPos) {
              runProgrammaticMove((m) => m.setView(ERECHIM_LATLON, 15, { animate: false }));
            }
          },
          { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
        );
        return;
      }
    } catch {
      // Fallback below
    }

    if (!currentPos) {
      runProgrammaticMove((m) => m.setView(ERECHIM_LATLON, 15, { animate: false }));
    }
  };

  const handleRecenterAndNorth = () => {
    setManualRotationDeg(0);
    setUserInteracted(false);
    if ((navigationMode || autoFollowCar) && currentPos && mapRef.current) {
      runProgrammaticMove((m) =>
        m.setView([currentPos.lat, currentPos.lon], Math.max(m.getZoom(), 17), {
          animate: false,
        })
      );
      return;
    }
    if (
      editableTrace.length > 0 ||
      (multiTraces && multiTraces.length > 0) ||
      (stagePins && stagePins.length > 0) ||
      (waypoints && waypoints.length > 0) ||
      orderedTraps.length > 0
    ) {
      fitMapToTrackOrCenter(true);
    } else {
      void centerOnMyPosition();
    }
  };

  const handlePlaceAtCrosshair = () => {
    const map = mapRef.current;
    if (!map || !onMapClickPlaceTrap) return;
    const c = map.getCenter();
    onMapClickPlaceTrap(c.lat, c.lng);
  };

  const isRotated = Math.abs(totalRotationDeg) > 0.05 || is3dDrivingActive;
  const rotatedSquareSide =
    isRotated && wrapperSize.w > 0 && wrapperSize.h > 0
      ? is3dDrivingActive
        ? Math.max(2800, Math.min(3600, Math.ceil(Math.max(wrapperSize.w, wrapperSize.h) * 3.4)))
        : Math.ceil(Math.hypot(wrapperSize.w, wrapperSize.h)) + 16
      : 0;

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const raf = window.requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
      if ((navigationMode || autoFollowCar) && !userInteracted && currentPos) {
        runProgrammaticMove((m) =>
          m.setView([currentPos.lat, currentPos.lon], m.getZoom(), { animate: false })
        );
      }
    });
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRotated, rotatedSquareSide, is3dDrivingActive]);

  const speedLegendRange = useMemo(() => {
    if (heatmapMode !== 'speed' || editableTrace.length < 2) return null;
    const allSamples = [
      ...editableTrace,
      ...(ghostTrace && ghostTrace.length > 1 ? ghostTrace : []),
      ...(thirdTrace && thirdTrace.length > 1 ? thirdTrace : []),
    ];
    let minV = Infinity;
    let maxV = 0;
    for (const s of allSamples) {
      if (!Number.isFinite(s.speedKmh)) continue;
      if (s.speedKmh < minV) minV = s.speedKmh;
      if (s.speedKmh > maxV) maxV = s.speedKmh;
    }
    if (!Number.isFinite(minV) || maxV <= 0) return null;
    return { minKmh: Math.round(minV), maxKmh: Math.max(Math.round(minV) + 10, Math.round(maxV)) };
  }, [heatmapMode, editableTrace, ghostTrace, thirdTrace]);

  const perspectivePx = Math.max(1150, Math.round((wrapperSize.h || 760) * 1.45));
  const showRecenterBtn =
    !mapsMeHudControls &&
    !(hideBuiltInTopControls && driving3dMode) &&
    (userInteracted || Math.abs(manualRotationDeg) > 1);
  const showFollowBtn = Boolean(
    onToggleAutoFollow && !mapsMeHudControls && !(hideBuiltInTopControls && driving3dMode)
  );
  const isFollowActive = Boolean(autoFollowCar && !userInteracted);

  return (
    <div
      ref={outerWrapperRef}
      className={`${
        effectiveFullscreen
          ? 'fixed inset-0 z-[9995] h-[100dvh] w-screen overflow-hidden bg-[var(--ps-bg)]'
          : containerClassName
      } ${drivingTheme === 'dark' ? 'pitstop-leaflet-dark-tiles' : ''}`}
    >
      {/* Wrapper isolado de perspectiva 3D com aceleração GPU (translate3d) */}
      <div
        className="pointer-events-auto absolute inset-0 overflow-hidden"
        style={
          is3dDrivingActive
            ? {
                perspective: `${perspectivePx}px`,
                perspectiveOrigin: '50% 24%',
                transform: 'translate3d(0, 0, 0)',
              }
            : { transform: 'translate3d(0, 0, 0)' }
        }
      >
        <div
          ref={containerRef}
          className="will-change-transform"
          style={
            is3dDrivingActive && rotatedSquareSide > 0
              ? {
                  position: 'absolute',
                  left: '50%',
                  top: '66%',
                  width: `${rotatedSquareSide}px`,
                  height: `${rotatedSquareSide}px`,
                  backfaceVisibility: 'hidden',
                  transform: `translate3d(-50%, -50%, 0) rotateX(60deg) rotate(${totalRotationDeg}deg)`,
                  transition: userInteracted ? 'none' : 'transform 160ms linear',
                }
              : isRotated && rotatedSquareSide > 0
                ? {
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: `${rotatedSquareSide}px`,
                    height: `${rotatedSquareSide}px`,
                    backfaceVisibility: 'hidden',
                    transform: `translate3d(-50%, -50%, 0) rotate(${totalRotationDeg}deg)`,
                    transition: userInteracted ? 'none' : 'transform 160ms linear',
                  }
                : {
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    backfaceVisibility: 'hidden',
                    transform: isRotated
                      ? `translate3d(0, 0, 0) rotate(${totalRotationDeg}deg)`
                      : 'translate3d(0, 0, 0)',
                  }
          }
        />
      </div>

      {/* Legenda discreta Mín/Máx no canto superior esquerdo quando modo Vel. ativo */}
      {speedLegendRange && !navigationMode && !topLeftOverlay && (
        <div className="pointer-events-none absolute top-2.5 left-2.5 z-[405] flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#090B0E]/82 px-2 py-1 font-mono text-[9.5px] font-bold text-white shadow-md backdrop-blur-xs tabular-nums">
          <span className="text-sky-300">{speedLegendRange.minKmh}</span>
          <span
            className="inline-block h-1.5 w-14 rounded-full"
            style={{
              background:
                'linear-gradient(90deg, #0EA5E9 0%, #10B981 30%, #FACC15 62%, #FF2A2A 100%)',
            }}
          />
          <span className="text-[#FF5555]">{speedLegendRange.maxKmh} km/h</span>
        </div>
      )}

      {/* HUD Fullscreen livre fora do plano 3D para máxima nitidez e toque garantido */}
      {effectiveFullscreen && fullscreenCanvasHud && (
        <div className="pointer-events-none absolute inset-0 z-[430] overflow-hidden">
          {fullscreenCanvasHud}
        </div>
      )}

      {/* Botões flutuantes inferiores esquerdos: Satélite/Mapa + Seguir + Centralizar / Norte */}
      {(showQuickSatelliteToggle || showFollowBtn || showRecenterBtn) && (
        <div
          className={`absolute left-2.5 z-[415] flex flex-wrap items-center gap-1.5 ${
            effectiveFullscreen && fullscreenOverlay
              ? 'bottom-[calc(146px+env(safe-area-inset-bottom,0px))] sm:bottom-[calc(154px+env(safe-area-inset-bottom,0px))]'
              : effectiveFullscreen
                ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]'
                : 'bottom-2.5'
          }`}
        >
          {showQuickSatelliteToggle && (() => {
            const isSatActive = currentStyle.id === 'satellite' || currentStyle.id === 'hybrid';
            return (
              <button
                type="button"
                aria-pressed={isSatActive}
                onClick={() => {
                  if (onToggleSatellite) {
                    onToggleSatellite();
                  } else if (onCycleMapStyle) {
                    onCycleMapStyle();
                  } else {
                    setStyleIndex((prev) => (prev === 0 ? 2 : 0));
                  }
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-extrabold shadow-lg backdrop-blur-xs active:scale-95 ${
                  isSatActive
                    ? 'border-amber-400/85 bg-zinc-950/90 text-amber-300'
                    : 'border-white/50 bg-zinc-950/90 text-white hover:border-sky-400'
                }`}
                title={
                  isSatActive
                    ? 'Voltar para o estilo de mapa claro'
                    : 'Alternar para visualização Satélite com estradas e relevo'
                }
              >
                {isSatActive ? (
                  <>
                    <Layers className="h-3.5 w-3.5 text-amber-300" />
                    <span>Mapa</span>
                  </>
                ) : (
                  <>
                    <Globe className="h-3.5 w-3.5 text-sky-400" />
                    <span>Satélite</span>
                  </>
                )}
              </button>
            );
          })()}

          {showFollowBtn && (
            <button
              type="button"
              aria-pressed={isFollowActive}
              onClick={() => {
                if (isFollowActive) {
                  onToggleAutoFollow?.();
                } else {
                  setUserInteracted(false);
                  if (!autoFollowCar) {
                    onToggleAutoFollow?.();
                  }
                  if (currentPos && mapRef.current) {
                    runProgrammaticMove((m) =>
                      m.setView([currentPos.lat, currentPos.lon], Math.max(m.getZoom(), 16.5), {
                        animate: false,
                      })
                    );
                  }
                }
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-extrabold shadow-lg backdrop-blur-xs active:scale-95 ${
                isFollowActive
                  ? 'border-emerald-400 bg-zinc-950/90 text-emerald-300'
                  : 'border-white/50 bg-zinc-950/90 text-white hover:border-emerald-400'
              }`}
              title="Manter câmera seguindo os pontinhos com zoom aproximado"
            >
              <LocateFixed
                className={`h-3.5 w-3.5 ${
                  isFollowActive ? 'text-emerald-400' : 'text-white/90'
                }`}
              />
              <span>Seguir</span>
            </button>
          )}

          {showRecenterBtn && (
            <button
              type="button"
              onClick={handleRecenterAndNorth}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/50 bg-zinc-950/90 px-2.5 text-[11px] font-extrabold text-white shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)] active:scale-95"
              title="Voltar para o Norte (0°) e centralizar mapa"
            >
              <Compass
                className="h-3.5 w-3.5 text-[var(--ps-accent)] transition-transform"
                style={{ transform: `rotate(${totalRotationDeg}deg)` }}
              />
              <span>Centralizar / Norte</span>
            </button>
          )}
        </div>
      )}

      {/* BARRA SUPERIOR ÚNICA EM TELA CHEIA (sem duplicação ou colisão) */}
      {effectiveFullscreen && !externalFs && !hideBuiltInTopControls ? (
        <div className="pointer-events-none absolute top-0 inset-x-0 z-[410] flex flex-col gap-1.5 px-2.5 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {navigationMode && (
                <button
                  type="button"
                  onClick={() => {
                    if (onToggleHeadingUp) onToggleHeadingUp();
                    else setInternalHeadingUp((v) => !v);
                  }}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-extrabold whitespace-nowrap shadow-lg backdrop-blur-xs ${
                    effectiveHeadingUp
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)]'
                      : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/90 text-[var(--ps-muted)]'
                  }`}
                  title="Alternar entre seguir sentido do veículo (Heading-Up) ou Norte Fixo"
                >
                  <Compass
                    className={`h-3.5 w-3.5 shrink-0 ${effectiveHeadingUp ? 'text-[var(--ps-accent)]' : 'text-sky-400'}`}
                  />
                  <span>{effectiveHeadingUp ? 'Heading-Up' : 'Norte'}</span>
                </button>
              )}

              {fullscreenTopLeftExtra}

              {(editableTrace.length > 0 ||
                (multiTraces && multiTraces.length > 0) ||
                (stagePins && stagePins.length > 0) ||
                (waypoints && waypoints.length > 0) ||
                orderedTraps.length > 0) && (
                <button
                  type="button"
                  onClick={() => fitMapToTrackOrCenter(true)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 px-2 text-[11px] font-bold whitespace-nowrap text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
                  title="Enquadrar Pista"
                >
                  <LocateFixed className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                  <span>Rota</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  void centerOnMyPosition();
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 px-2 text-[11px] font-bold whitespace-nowrap text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-emerald)]"
                title="Centralizar na minha posição GPS atual"
              >
                <Navigation className="h-3 w-3 shrink-0 text-[var(--ps-emerald)]" />
                <span>GPS</span>
              </button>

              <button
                type="button"
                onClick={cycleMapStyle}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 px-2 text-[11px] font-bold whitespace-nowrap text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
                aria-label="Alternar camada do mapa"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--ps-amber)]" />
                <span>{currentStyle.label}</span>
              </button>

              {onToggleFree3d && (
                <button
                  type="button"
                  onClick={() => {
                    setUserInteracted(false);
                    onToggleFree3d();
                  }}
                  aria-pressed={free3dActive}
                  title="Ativar ou desativar câmera 3D livre acompanhando o GPS"
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-extrabold whitespace-nowrap shadow-lg backdrop-blur-xs transition-colors ${
                    free3dActive
                      ? 'border-emerald-400/75 bg-emerald-500/25 text-emerald-200'
                      : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 text-[var(--ps-text)] hover:border-emerald-400/60'
                  }`}
                >
                  <Box
                    className={`h-3.5 w-3.5 shrink-0 ${free3dActive ? 'text-emerald-300' : 'text-sky-400'}`}
                  />
                  <span>Livre 3D</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (onFullscreenToggle) {
                  onFullscreenToggle();
                } else {
                  setIsFullscreen(false);
                }
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/95 px-2.5 text-[11px] font-extrabold whitespace-nowrap text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
              aria-label="Sair da tela cheia"
            >
              <Minimize2 className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>Sair Tela Cheia</span>
            </button>
          </div>

          {!navigationMode && topLeftOverlay && (
            <div className="pointer-events-none">{topLeftOverlay}</div>
          )}

          {fullscreenTopOverlay && (
            <div className="pointer-events-auto">{fullscreenTopOverlay}</div>
          )}
        </div>
      ) : (
        <>
          {/* Live Heading-Up vs Norte Fixo mode toggle when navigationMode is enabled */}
          {navigationMode && !hideBuiltInTopControls && (
            <button
              type="button"
              onClick={() => {
                if (onToggleHeadingUp) onToggleHeadingUp();
                else setInternalHeadingUp((v) => !v);
              }}
              className={`absolute left-2.5 z-[400] inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-extrabold shadow-lg backdrop-blur-xs ${
                externalFs ? 'top-[max(0.5rem,env(safe-area-inset-top))]' : 'top-2.5'
              } ${
                effectiveHeadingUp
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)]'
                  : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/90 text-[var(--ps-muted)]'
              }`}
              title="Alternar entre seguir sentido do veículo (Heading-Up) ou Norte Fixo"
            >
              <Compass
                className={`h-3.5 w-3.5 ${effectiveHeadingUp ? 'text-[var(--ps-accent)]' : 'text-sky-400'}`}
              />
              <span>{effectiveHeadingUp ? 'Heading-Up' : 'Norte Fixo'}</span>
            </button>
          )}

          {/* Legenda / Overlay superior esquerdo customizável */}
          {!navigationMode && topLeftOverlay && (
            <div
              className={
                externalFs
                  ? 'pointer-events-none absolute top-[max(0.5rem,env(safe-area-inset-top))] left-2.5 right-[136px] z-[405]'
                  : effectiveFullscreen
                    ? 'pointer-events-none absolute top-[max(0.5rem,env(safe-area-inset-top))] left-2.5 z-[405] max-w-[65%]'
                    : 'pointer-events-none absolute top-2.5 left-2.5 z-[405] max-w-[65%]'
              }
            >
              {topLeftOverlay}
            </div>
          )}

          {/* Controles superiores direitos */}
          {hideBuiltInTopControls ? null : externalFs ? (
            onFullscreenToggle ? (
              <div className="absolute top-[max(0.5rem,env(safe-area-inset-top))] right-2.5 z-[410]">
                <button
                  type="button"
                  onClick={() => onFullscreenToggle()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/95 px-2.5 text-[11px] font-extrabold text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
                  aria-label="Sair da tela cheia"
                >
                  <Minimize2 className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Sair Tela Cheia</span>
                </button>
              </div>
            ) : null
          ) : (
            <div
              className={`absolute right-2.5 z-[400] flex flex-wrap items-center gap-1.5 ${
                effectiveFullscreen ? 'top-[max(0.5rem,env(safe-area-inset-top))]' : 'top-2.5'
              }`}
            >
              {(editableTrace.length > 0 || (multiTraces && multiTraces.length > 0) || (stagePins && stagePins.length > 0) || (waypoints && waypoints.length > 0) || orderedTraps.length > 0) && (
                <button
                  type="button"
                  onClick={() => fitMapToTrackOrCenter(true)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 px-2 text-[11px] font-bold text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
                  title="Enquadrar Pista"
                >
                  <LocateFixed className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Rota</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  void centerOnMyPosition();
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 px-2 text-[11px] font-bold text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-emerald)]"
                title="Buscar e centralizar na minha posição GPS atual"
              >
                <Navigation className="h-3 w-3 text-[var(--ps-emerald)]" />
                <span>Minha Posição</span>
              </button>

              <button
                type="button"
                onClick={cycleMapStyle}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 px-2 text-[11px] font-bold text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
                aria-label="Alternar camada do mapa"
              >
                <Layers className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
                <span>{currentStyle.label}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onFullscreenToggle) {
                    onFullscreenToggle();
                  } else {
                    setIsFullscreen((v) => !v);
                  }
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 text-[var(--ps-text)] shadow-lg backdrop-blur-xs hover:border-[var(--ps-accent)]"
                aria-label={effectiveFullscreen ? 'Sair da tela cheia' : 'Mapa em tela cheia'}
              >
                {effectiveFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
            </div>
          )}

          {/* Micro-Overlay superior exclusivo quando externalFs ou hideBuiltInTopControls está ativo */}
          {effectiveFullscreen && fullscreenTopOverlay && (
            <div
              className={`pointer-events-none absolute left-2.5 right-2.5 z-[410] ${
                hideBuiltInTopControls
                  ? 'top-[max(0.5rem,env(safe-area-inset-top))]'
                  : 'top-[calc(max(0.5rem,env(safe-area-inset-top))+2.5rem)]'
              }`}
            >
              <div className="pointer-events-auto">{fullscreenTopOverlay}</div>
            </div>
          )}
        </>
      )}

      {/* Central Crosshair Mira overlay when placing Marcos interactively */}
      {placementKind && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[400] flex items-center justify-center"
        >
          <Crosshair className="h-9 w-9 text-amber-300 drop-shadow-[0_0_6px_rgba(0,0,0,0.95)]" />
        </div>
      )}

      {/* Feedback visual de Long Press (anel de carregamento + pulso ao destravar/posicionar) */}
      {holdRing && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-[450] -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${holdRing.x}px`, top: `${holdRing.y}px` }}
        >
          <div className="h-14 w-14 rounded-full border-2 border-amber-400/90 bg-amber-400/15 animate-ping" />
        </div>
      )}

      {pulseRing && (
        <div
          key={pulseRing.key}
          aria-hidden="true"
          className="pointer-events-none absolute z-[455] flex flex-col items-center -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${pulseRing.x}px`, top: `${pulseRing.y}px` }}
        >
          <div className="relative flex h-16 w-16 items-center justify-center">
            <span className="absolute inset-0 rounded-full border-2 border-emerald-400 animate-ping" />
            <span className="h-6 w-6 rounded-full border-2 border-white bg-emerald-500/80 shadow-[0_0_16px_rgba(16,185,129,0.95)]" />
          </div>
          <span className="mt-1 whitespace-nowrap rounded-md border border-emerald-400/60 bg-black/80 px-2 py-0.5 text-[10px] font-bold text-emerald-300 shadow-lg backdrop-blur-sm">
            {pulseRing.label}
          </span>
        </div>
      )}

      {/* Controles de Zoom + / - + Bússola + GPS (Translúcidos circulares MAPS.ME ou padrão RaceChrono) */}
      {!(hideBuiltInTopControls && driving3dMode) &&
        (mapsMeHudControls ? (
          <div
            className={`absolute right-2.5 z-[400] flex flex-col items-center gap-2 ${
              zoomControlsBottomClass ?? 'bottom-[152px]'
            }`}
          >
            <button
              type="button"
              onClick={() => handleUserZoomStep(1)}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-slate-900/65 text-white shadow-lg backdrop-blur-md hover:bg-slate-800/80 active:scale-95"
              aria-label="Aumentar zoom"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleUserZoomStep(-1)}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-slate-900/65 text-white shadow-lg backdrop-blur-md hover:bg-slate-800/80 active:scale-95"
              aria-label="Diminuir zoom"
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (onToggleCompassMode) {
                  onToggleCompassMode();
                } else {
                  handleRecenterAndNorth();
                }
              }}
              className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md active:scale-95 ${
                compassHeadingUp
                  ? 'border-sky-400/60 bg-sky-500/25 text-sky-300'
                  : 'border-white/10 bg-slate-900/65 text-white hover:bg-slate-800/80'
              }`}
              title={
                compassHeadingUp
                  ? 'Modo Heading-Up ativo (toque para Norte Fixo)'
                  : 'Norte Fixo (toque para girar com rumo)'
              }
              aria-label="Alternar bússola Norte ou Heading-Up"
            >
              <Compass
                className="h-4.5 w-4.5 transition-transform"
                style={{ transform: `rotate(${totalRotationDeg}deg)` }}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setManualRotationDeg(0);
                setUserInteracted(false);
                void centerOnMyPosition();
                onCenterGpsClick?.();
              }}
              className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md active:scale-95 ${
                userInteracted
                  ? 'border-amber-400/70 bg-amber-500/25 text-amber-300'
                  : 'border-white/10 bg-slate-900/65 text-emerald-400 hover:bg-slate-800/80'
              }`}
              title="Centralizar na minha posição GPS"
              aria-label="Centralizar no GPS"
            >
              <LocateFixed className="h-4.5 w-4.5" />
            </button>
          </div>
        ) : (
          <div
            className={`absolute right-2.5 z-[400] flex flex-col overflow-hidden rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)]/92 shadow-lg backdrop-blur-xs ${
              effectiveFullscreen && fullscreenZoomBottomClass
                ? fullscreenZoomBottomClass
                : effectiveFullscreen
                  ? 'bottom-[max(3.5rem,calc(env(safe-area-inset-bottom,0px)+3rem))]'
                  : zoomControlsBottomClass ?? (externalFs ? 'bottom-2.5' : 'bottom-14')
            }`}
          >
            <button
              type="button"
              onClick={() => handleUserZoomStep(1)}
              className="flex h-11 w-11 items-center justify-center text-[var(--ps-text)] hover:bg-[var(--ps-card)] border-b border-[var(--ps-border)]"
              aria-label="Aumentar zoom"
            >
              <Plus className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={() => handleUserZoomStep(-1)}
              className="flex h-11 w-11 items-center justify-center text-[var(--ps-text)] hover:bg-[var(--ps-card)]"
              aria-label="Diminuir zoom"
            >
              <Minus className="h-4.5 w-4.5" />
            </button>
          </div>
        ))}

      {/* Botão Marcar na Mira quando em modo de marcação */}
      {placementKind && onMapClickPlaceTrap && (
        <button
          type="button"
          onClick={handlePlaceAtCrosshair}
          className={`pitstop-btn-red absolute z-[410] inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 text-xs font-extrabold shadow-xl active:scale-95 ${
            effectiveFullscreen && fullscreenOverlay
              ? 'top-[calc(max(0.5rem,env(safe-area-inset-top))+2.75rem)] left-2.5'
              : 'bottom-3 left-3'
          }`}
        >
          <Plus className="h-4 w-4" />
          <span>Marcar na Mira</span>
        </button>
      )}

      {/* Barra flutuante de criação/edição de Marcos ou HUD exclusiva do modo Tela Cheia */}
      {effectiveFullscreen && fullscreenOverlay && (
        <div
          className={`pointer-events-none absolute inset-x-2.5 bottom-[max(0.625rem,env(safe-area-inset-bottom))] z-[410] flex justify-center ${
            fullscreenOverlayFullWidth ? '' : 'pr-12 sm:pr-0'
          }`}
        >
          <div className="pointer-events-auto w-full max-w-2xl">
            {fullscreenOverlay}
          </div>
        </div>
      )}

      {/* Overlays flutuantes (Card de destino ao clicar no pino / Camadas de Pistas) — ativo em tela normal e tela cheia */}
      {mapFloatingOverlay && (
        <div className="pointer-events-none absolute inset-0 z-[445]">
          {mapFloatingOverlay}
        </div>
      )}
    </div>
  );
});
