import * as turf from '@turf/turf';
import {
  DEFAULT_TRACK_PALETTE,
  extractTrackKmOnlyDescription,
  formatImportedTrackNamesList,
  parseGpxOrGeoJsonToGeoResult,
  parseKmlColorToHex,
  parseKmlToGeoResult,
  parseTrackFileToGeoResult,
  type GeoDetectedSplitPoint,
  type GeoWaypoint,
  type ParsedGeoImportResult,
} from './geoKmlParser';

export {
  DEFAULT_TRACK_PALETTE,
  extractTrackKmOnlyDescription,
  formatImportedTrackNamesList,
  parseGpxOrGeoJsonToGeoResult,
  parseKmlColorToHex,
  parseKmlToGeoResult,
  parseTrackFileToGeoResult,
  type GeoDetectedSplitPoint,
  type GeoWaypoint,
  type ParsedGeoImportResult,
};

export type TrapKind = 'start' | 'split' | 'finish' | 'start_finish';
export type TrackMode = 'point-to-point' | 'circuit';

export interface VelocityTrap {
  id: string;
  name: string;
  kind: TrapKind;
  lat: number;
  lon: number;
  bearingDeg: number; // 0..360 direction of travel perpendicular to the gate line
  widthM: number; // Configurable gate width in meters (default 25m)
  unidirectional?: boolean; // Default true (accepts crossing within < 60 deg of bearingDeg)
}

export interface VelocitySample {
  lat: number;
  lon: number;
  speedKmh: number;
  accuracyM: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
  timestampMs: number;
  distKm: number;
  stageElapsedMs: number;
  accelLongG?: number | null;
  accelLatG?: number | null;
}

export type RouteQuickNoteKind = 'brake' | 'danger' | 'cut';

export interface RouteQuickNote {
  id: string;
  trackId: string;
  kind: RouteQuickNoteKind;
  label: string;
  lat: number;
  lon: number;
  distMeters: number;
  createdAtMs: number;
}

export interface VelocityRun {
  id: string;
  trackId: string;
  runNumber: number;
  startedAtMs: number;
  finishedAtMs: number;
  totalMs: number;
  splitTimesMs: Record<string, number>; // trapId -> elapsed ms from Start
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  distanceKm: number;
  samples: VelocitySample[];
  sampleCount?: number;
  gpsHz?: number;
  gpsSource?: string;
}

export interface VelocityTrack {
  id: string;
  name: string;
  description?: string;
  color?: string;
  folderId?: string;
  folderName?: string;
  waypoints?: GeoWaypoint[];
  routeNotes?: RouteQuickNote[];
  mode: TrackMode;
  traps: VelocityTrap[];
  detectedSplitPoints?: GeoDetectedSplitPoint[];
  createdAtMs: number;
  referenceDistanceKm: number;
  baseTrace?: VelocitySample[];
  isFromCloud?: boolean;
  cloudId?: string;
  fingerprint?: string;
}

export interface SectorOptimalEntry {
  sectorIndex: number;
  label: string;
  fromTrapId: string;
  toTrapId: string;
  bestMs: number | null;
  bestRunNumber: number | null;
}

export interface OptimalStageSummary {
  optimalTotalMs: number | null;
  bestRunTotalMs: number | null;
  bestRunId: string | null;
  lastRunTotalMs: number | null;
  sectors: SectorOptimalEntry[];
}

export const MIN_TRAP_HALF_WIDTH_M = 20; // Mínimo 20m para cada lado do eixo da pista (40m total)
export const DEFAULT_TRAP_WIDTH_M = 40; // Padrão 40m total (20m para cada lado do eixo)

export interface TrapCrossingResult {
  crossed: boolean;
  t: number; // 0..1 interpolation factor between prev and curr
  crossTimestampMs: number;
  crossLat: number;
  crossLon: number;
  lateralOffsetM: number;
  headingDiffDeg: number;
}

const TRACKS_STORAGE_KEY = 'pitstop_velocity_tracks_v1';
const RUNS_STORAGE_KEY = 'pitstop_velocity_runs_v1';

export function haversineMetersVel(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export const WEB_GPS_WATCH_OPTIONS = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 3000,
} as const;

export function getCapacitorGpsWatchOptions(): {
  enableHighAccuracy: boolean;
  maximumAge: number;
  timeout: number;
} {
  return {
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 3000,
    interval: 250,
    fastestInterval: 200,
  } as unknown as {
    enableHighAccuracy: boolean;
    maximumAge: number;
    timeout: number;
  };
}

export interface GpsKalmanInput {
  lat: number;
  lon: number;
  accuracyM: number | null;
  rawSpeedMs: number | null;
  rawHeadingDeg: number | null;
  timestampMs: number;
  imu?: { longG: number; latG: number } | null;
}

export interface GpsKalmanOutput {
  lat: number;
  lon: number;
  distStepM: number;
  speedKmh: number;
  headingDeg: number | null;
  accuracyM: number | null;
  movementDetected: boolean;
  zeroSpeedLocked?: boolean;
}

export interface GpsKalman10HzPrediction {
  lat: number;
  lon: number;
  speedKmh: number;
  headingDeg: number | null;
  zeroSpeedLocked: boolean;
}

interface AxisKalmanState {
  x: number; // meters from local origin
  v: number; // m/s
  p00: number;
  p01: number;
  p10: number;
  p11: number;
}

/**
 * 2D Kalman Filter (East/North local tangent plane in meters) with IMU Fusion,
 * 10 Hz visual kinematic propagation, and Zero-Speed Anti-Drift Lock (< 2.0 km/h within accuracy).
 */
export function createGpsKalmanProcessor() {
  let origin: { lat: number; lon: number; cosLat: number } | null = null;
  let eastState: AxisKalmanState | null = null;
  let northState: AxisKalmanState | null = null;
  let lastTsMs = 0;
  let lastFilteredPos: { lat: number; lon: number } | null = null;
  let zeroLockAnchor: { lat: number; lon: number } | null = null;
  let odoAnchor: { lat: number; lon: number } | null = null;
  let headingAnchor: { lat: number; lon: number } | null = null;
  let currentHeadingDeg: number | null = null;
  let emaSpeedKmh = 0;
  let zeroSpeedLocked = true;

  const METERS_PER_DEG_LAT = 111320;
  const G_TO_MS2 = 9.80665;

  const toLocalMeters = (lat: number, lon: number) => {
    if (!origin) {
      origin = {
        lat,
        lon,
        cosLat: Math.max(0.1, Math.cos((lat * Math.PI) / 180)),
      };
    }
    return {
      eastM: (lon - origin.lon) * METERS_PER_DEG_LAT * origin.cosLat,
      northM: (lat - origin.lat) * METERS_PER_DEG_LAT,
    };
  };

  const toLatLon = (eastM: number, northM: number) => {
    if (!origin) return { lat: 0, lon: 0 };
    return {
      lat: origin.lat + northM / METERS_PER_DEG_LAT,
      lon: origin.lon + eastM / (METERS_PER_DEG_LAT * origin.cosLat),
    };
  };

  const projectImuEnu = (
    imu?: { longG: number; latG: number } | null,
    headingDeg?: number | null
  ): { aEast: number; aNorth: number } => {
    if (!imu || headingDeg === null || headingDeg === undefined || !Number.isFinite(headingDeg)) {
      return { aEast: 0, aNorth: 0 };
    }
    const longMs2 =
      Math.abs(imu.longG) > 0.04 ? Math.max(-20, Math.min(20, imu.longG * G_TO_MS2)) : 0;
    const latMs2 =
      Math.abs(imu.latG) > 0.04 ? Math.max(-20, Math.min(20, imu.latG * G_TO_MS2)) : 0;
    const rad = (headingDeg * Math.PI) / 180;
    const fwdX = Math.sin(rad);
    const fwdY = Math.cos(rad);
    const rightX = Math.cos(rad);
    const rightY = -Math.sin(rad);
    return {
      aEast: longMs2 * fwdX + latMs2 * rightX,
      aNorth: longMs2 * fwdY + latMs2 * rightY,
    };
  };

  const stepAxis = (
    st: AxisKalmanState,
    z: number,
    dt: number,
    rVar: number,
    qAccelVar: number,
    accelMs2 = 0
  ): AxisKalmanState => {
    // Predict with IMU acceleration control input
    const dt2 = dt * dt;
    const xPred = st.x + st.v * dt + 0.5 * accelMs2 * dt2;
    const vPred = st.v + accelMs2 * dt;

    const dt3 = dt2 * dt;
    const dt4 = dt2 * dt2;

    const q00 = 0.25 * dt4 * qAccelVar;
    const q01 = 0.5 * dt3 * qAccelVar;
    const q11 = dt2 * qAccelVar;

    const p00 = st.p00 + dt * (st.p10 + st.p01) + dt2 * st.p11 + q00;
    const p01 = st.p01 + dt * st.p11 + q01;
    const p10 = st.p10 + dt * st.p11 + q01;
    const p11 = st.p11 + q11;

    // Update with position measurement z
    const y = z - xPred;
    const s = p00 + rVar;
    const k0 = s > 1e-9 ? p00 / s : 0;
    const k1 = s > 1e-9 ? p10 / s : 0;

    return {
      x: xPred + k0 * y,
      v: vPred + k1 * y,
      p00: Math.max(0.01, (1 - k0) * p00),
      p01: (1 - k0) * p01,
      p10: p10 - k1 * p00,
      p11: Math.max(0.01, p11 - k1 * p01),
    };
  };

  const reset = () => {
    origin = null;
    eastState = null;
    northState = null;
    lastTsMs = 0;
    lastFilteredPos = null;
    zeroLockAnchor = null;
    odoAnchor = null;
    headingAnchor = null;
    currentHeadingDeg = null;
    emaSpeedKmh = 0;
    zeroSpeedLocked = true;
  };

  const update = (input: GpsKalmanInput): GpsKalmanOutput => {
    const ts = Number.isFinite(input.timestampMs) && input.timestampMs > 0 ? input.timestampMs : Date.now();
    const accM =
      input.accuracyM !== null && Number.isFinite(input.accuracyM)
        ? Math.max(1, input.accuracyM)
        : null;
    const dopplerMs =
      input.rawSpeedMs !== null && Number.isFinite(input.rawSpeedMs) && input.rawSpeedMs >= 0
        ? input.rawSpeedMs
        : 0;
    const dopplerKmh = dopplerMs * 3.6;

    const needsReset =
      !origin ||
      !eastState ||
      !northState ||
      !lastFilteredPos ||
      !zeroLockAnchor ||
      ts - lastTsMs > 15000 ||
      haversineMetersVel(lastFilteredPos.lat, lastFilteredPos.lon, input.lat, input.lon) > 500;

    if (needsReset) {
      origin = {
        lat: input.lat,
        lon: input.lon,
        cosLat: Math.max(0.1, Math.cos((input.lat * Math.PI) / 180)),
      };
      const initR = Math.pow(Math.min(25, Math.max(1.5, accM ?? 5)), 2);
      eastState = { x: 0, v: 0, p00: initR, p01: 0, p10: 0, p11: 4 };
      northState = { x: 0, v: 0, p00: initR, p01: 0, p10: 0, p11: 4 };
      lastTsMs = ts;
      lastFilteredPos = { lat: input.lat, lon: input.lon };
      zeroLockAnchor = { lat: input.lat, lon: input.lon };
      odoAnchor = { lat: input.lat, lon: input.lon };
      headingAnchor = { lat: input.lat, lon: input.lon };
      if (input.rawHeadingDeg !== null && Number.isFinite(input.rawHeadingDeg)) {
        currentHeadingDeg = Math.round(((input.rawHeadingDeg % 360) + 360) % 360);
      }
      zeroSpeedLocked = dopplerKmh < 2.0;
      emaSpeedKmh = zeroSpeedLocked ? 0 : dopplerKmh;
      return {
        lat: input.lat,
        lon: input.lon,
        distStepM: 0,
        speedKmh: emaSpeedKmh,
        headingDeg: currentHeadingDeg,
        accuracyM: accM !== null ? Math.round(accM) : null,
        movementDetected: !zeroSpeedLocked,
        zeroSpeedLocked,
      };
    }

    const dtSec = Math.min(5, Math.max(0.03, (ts - lastTsMs) / 1000));
    const local = toLocalMeters(input.lat, input.lon);
    const innovationM = Math.hypot(local.eastM - eastState!.x, local.northM - northState!.x);

    const sigmaM = Math.min(35, Math.max(1.5, accM ?? 6)) * 0.68;
    const rVar = sigmaM * sigmaM;

    const imuEnu = !zeroSpeedLocked
      ? projectImuEnu(input.imu, currentHeadingDeg ?? input.rawHeadingDeg)
      : { aEast: 0, aNorth: 0 };

    const activeMotionSignal =
      dopplerKmh >= 2.0 ||
      innovationM >= Math.max(1.2, Math.min(8, (accM ?? 5) * 0.75));
    const qAccelVar = activeMotionSignal ? 14.0 : 0.05;

    eastState = stepAxis(eastState!, local.eastM, dtSec, rVar, qAccelVar, imuEnu.aEast);
    northState = stepAxis(northState!, local.northM, dtSec, rVar, qAccelVar, imuEnu.aNorth);

    const filtRaw = toLatLon(eastState.x, northState.x);

    // Zero-Speed Anti-Drift Lock:
    // Se speed < 2.0 km/h e deslocamento dentro da margem de erro de accuracy,
    // trava velocidade em 0.0 km/h e impede acúmulo de distância fantasma.
    const accuracyMarginM = Math.max(1.5, Math.min(18, (accM ?? 5) * 0.85));
    const zeroAnchorDistM = haversineMetersVel(
      zeroLockAnchor!.lat,
      zeroLockAnchor!.lon,
      input.lat,
      input.lon
    );
    const kalmanVelKmh = Math.hypot(eastState.v, northState.v) * 3.6;

    const shouldLockZero =
      dopplerKmh < 2.0 &&
      kalmanVelKmh < 2.2 &&
      zeroAnchorDistM <= accuracyMarginM;

    if (shouldLockZero) {
      zeroSpeedLocked = true;
      emaSpeedKmh = 0;
      const lockedLocal = toLocalMeters(zeroLockAnchor!.lat, zeroLockAnchor!.lon);
      eastState = { ...eastState, x: lockedLocal.eastM, v: 0 };
      northState = { ...northState, x: lockedLocal.northM, v: 0 };
      lastTsMs = ts;
      lastFilteredPos = { ...zeroLockAnchor! };
      odoAnchor = { ...zeroLockAnchor! };
      return {
        lat: zeroLockAnchor!.lat,
        lon: zeroLockAnchor!.lon,
        distStepM: 0,
        speedKmh: 0,
        headingDeg: currentHeadingDeg,
        accuracyM: accM !== null ? Math.round(accM) : null,
        movementDetected: false,
        zeroSpeedLocked: true,
      };
    }

    zeroSpeedLocked = false;
    zeroLockAnchor = { lat: filtRaw.lat, lon: filtRaw.lon };

    const instStepM = haversineMetersVel(
      lastFilteredPos!.lat,
      lastFilteredPos!.lon,
      filtRaw.lat,
      filtRaw.lon
    );
    const anchorDistM = odoAnchor
      ? haversineMetersVel(odoAnchor.lat, odoAnchor.lon, filtRaw.lat, filtRaw.lon)
      : 0;
    const movementDetected =
      (anchorDistM >= 0.35 && anchorDistM < 500) ||
      (dopplerKmh >= 2.0 && anchorDistM >= 0.1 && anchorDistM < 500);

    let distStepM = 0;
    if (movementDetected && odoAnchor) {
      distStepM = anchorDistM;
      odoAnchor = { lat: filtRaw.lat, lon: filtRaw.lon };
    }

    if (headingAnchor) {
      const hdgDistM = haversineMetersVel(headingAnchor.lat, headingAnchor.lon, filtRaw.lat, filtRaw.lon);
      if (hdgDistM >= 1.2 && hdgDistM < 500) {
        const calcBearing = bearingBetweenDeg(headingAnchor.lat, headingAnchor.lon, filtRaw.lat, filtRaw.lon);
        currentHeadingDeg =
          input.rawHeadingDeg !== null && Number.isFinite(input.rawHeadingDeg) && dopplerKmh >= 5
            ? Math.round(((input.rawHeadingDeg % 360) + 360) % 360)
            : calcBearing;
        headingAnchor = { lat: filtRaw.lat, lon: filtRaw.lon };
      } else if (input.rawHeadingDeg !== null && Number.isFinite(input.rawHeadingDeg) && dopplerKmh >= 6) {
        currentHeadingDeg = Math.round(((input.rawHeadingDeg % 360) + 360) % 360);
      }
    }

    const geomSpeedKmh = dtSec >= 0.03 && instStepM < 500 ? (instStepM / dtSec) * 3.6 : 0;
    const bestGeomKmh = geomSpeedKmh > 0.8 ? geomSpeedKmh : kalmanVelKmh;
    const instSpeedKmh =
      dopplerKmh >= 2.0
        ? bestGeomKmh >= 1.5
          ? 0.68 * dopplerKmh + 0.32 * bestGeomKmh
          : dopplerKmh
        : bestGeomKmh;

    // Higher responsiveness on 10Hz/25Hz receivers, smooth blend on 1Hz
    const emaAlpha = dtSec <= 0.18 ? 0.78 : 0.65;
    emaSpeedKmh = emaAlpha * instSpeedKmh + (1 - emaAlpha) * emaSpeedKmh;

    let finalSpeedKmh = emaSpeedKmh;
    if (finalSpeedKmh < 2.0 && dopplerKmh < 2.0 && zeroAnchorDistM <= accuracyMarginM) {
      finalSpeedKmh = 0;
      emaSpeedKmh = 0;
      zeroSpeedLocked = true;
    }

    lastTsMs = ts;
    lastFilteredPos = { lat: filtRaw.lat, lon: filtRaw.lon };

    return {
      lat: filtRaw.lat,
      lon: filtRaw.lon,
      distStepM: zeroSpeedLocked ? 0 : distStepM,
      speedKmh: finalSpeedKmh,
      headingDeg: currentHeadingDeg,
      accuracyM: accM !== null ? Math.round(accM) : null,
      movementDetected: !zeroSpeedLocked && movementDetected,
      zeroSpeedLocked,
    };
  };

  /**
   * 10 Hz IMU-Kalman kinematic propagation for smooth visual speedometer & live map marker
   * between 1 Hz GPS fixes while preserving Zero-Speed Anti-Drift Lock.
   */
  const predictAt10Hz = (
    nowMs = Date.now(),
    imu?: { longG: number; latG: number } | null
  ): GpsKalman10HzPrediction | null => {
    if (!origin || !eastState || !northState || !lastFilteredPos || lastTsMs <= 0) {
      return null;
    }
    if (zeroSpeedLocked) {
      return {
        lat: (zeroLockAnchor ?? lastFilteredPos).lat,
        lon: (zeroLockAnchor ?? lastFilteredPos).lon,
        speedKmh: 0,
        headingDeg: currentHeadingDeg,
        zeroSpeedLocked: true,
      };
    }

    const elapsedMs = nowMs - lastTsMs;
    if (elapsedMs < 20 || elapsedMs > 2200) {
      return null;
    }
    const dt = Math.min(1.2, elapsedMs / 1000);
    const { aEast, aNorth } = projectImuEnu(imu, currentHeadingDeg);
    const predEast = eastState.x + eastState.v * dt + 0.5 * aEast * dt * dt;
    const predNorth = northState.x + northState.v * dt + 0.5 * aNorth * dt * dt;
    const predPos = toLatLon(predEast, predNorth);

    const vEast = eastState.v + aEast * dt;
    const vNorth = northState.v + aNorth * dt;
    const predSpeedKmh = Math.hypot(vEast, vNorth) * 3.6;
    const blendedSpeed =
      emaSpeedKmh >= 2.0 ? 0.6 * emaSpeedKmh + 0.4 * predSpeedKmh : emaSpeedKmh;

    return {
      lat: predPos.lat,
      lon: predPos.lon,
      speedKmh: blendedSpeed < 2.0 ? 0 : blendedSpeed,
      headingDeg: currentHeadingDeg,
      zeroSpeedLocked: blendedSpeed < 2.0,
    };
  };

  return { update, predictAt10Hz, reset };
}

export function bearingBetweenDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const deg = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return Math.round(deg);
}

export interface MarcoGpsPonto {
  lat: number;
  lng: number;
  timestamp: number;
}

export interface MarcoDef {
  lat: number;
  lng: number;
  angulo: number; // 0..360°
  larguraM: number; // padrão 40m (20m para cada lado)
  unidirecional?: boolean; // padrão true (±65°)
  rumoVeiculoDeg?: number | null;
}

export interface CruzamentoMarcoResult {
  cruzou: boolean;
  timestampCruzamento: number;
  fatorInterpolacao: number;
  pontoIntersecao: [number, number]; // [lng, lat]
  diferencaAngularDeg: number;
}

export function normalizeAngle360(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

export function angleDiffDeg(a: number, b: number): number {
  const diff = ((normalizeAngle360(a) - normalizeAngle360(b) + 540) % 360) - 180;
  return Math.abs(diff);
}

/**
 * Constroi o segmento transversal LineString([P1, P2]) do Marco em metros via @turf/turf
 * com P1 em (angulo - 90°) e P2 em (angulo + 90°) a pelo menos 20m..25m de cada lado do eixo.
 */
export function buildMarcoGateLineString(
  lat: number,
  lng: number,
  anguloDeg: number,
  larguraM = DEFAULT_TRAP_WIDTH_M
) {
  const halfWidth = Math.max(40, Number.isFinite(larguraM) ? larguraM : DEFAULT_TRAP_WIDTH_M) / 2;
  const center = turf.point([lng, lat]);
  const p1 = turf.destination(center, halfWidth, anguloDeg - 90, { units: 'meters' });
  const p2 = turf.destination(center, halfWidth, anguloDeg + 90, { units: 'meters' });
  return turf.lineString([p1.geometry.coordinates, p2.geometry.coordinates]);
}

/**
 * Constroi a haste e a ponta da seta perpendicular apontando para `anguloDeg` a partir do centro.
 */
export function buildMarcoArrowGeometry(
  lat: number,
  lng: number,
  anguloDeg: number,
  larguraM = DEFAULT_TRAP_WIDTH_M
) {
  const safeWidth = Math.max(40, Number.isFinite(larguraM) ? larguraM : DEFAULT_TRAP_WIDTH_M);
  const arrowLen = Math.max(16, safeWidth * 0.52);
  const barbLen = Math.max(6, safeWidth * 0.18);
  const center = turf.point([lng, lat]);
  const tip = turf.destination(center, arrowLen, anguloDeg, { units: 'meters' });
  const leftWing = turf.destination(tip, barbLen, anguloDeg + 142, { units: 'meters' });
  const rightWing = turf.destination(tip, barbLen, anguloDeg - 142, { units: 'meters' });

  return {
    shaftCoords: [center.geometry.coordinates, tip.geometry.coordinates] as [
      [number, number],
      [number, number],
    ],
    headCoords: [
      leftWing.geometry.coordinates,
      tip.geometry.coordinates,
      rightWing.geometry.coordinates,
    ] as [[number, number], [number, number], [number, number]],
  };
}

/**
 * Motor de Detecção de Cruzamento por Interseção Exata de Segmentos de Reta (Plano Tangente ENU):
 * - Verifica se o segmento [pontoAnterior -> pontoAtual] cruza o segmento transversal do Marco [G1 -> G2]
 * - Garante tolerância mínima de 22.5m para cada lado do eixo da pista (>= 45m total)
 * - Valida direção (< 65° em relação a marco.angulo) quando unidirecional === true
 * - Interpola linearmente o timestamp exato (ms) e a coordenada do cruzamento entre os dois pontos GPS
 */
export function verificarCruzamento(
  pontoAnterior: MarcoGpsPonto,
  pontoAtual: MarcoGpsPonto,
  marco: MarcoDef
): CruzamentoMarcoResult | null {
  if (
    !Number.isFinite(pontoAnterior.lat) ||
    !Number.isFinite(pontoAnterior.lng) ||
    !Number.isFinite(pontoAtual.lat) ||
    !Number.isFinite(pontoAtual.lng) ||
    !Number.isFinite(marco.lat) ||
    !Number.isFinite(marco.lng)
  ) {
    return null;
  }
  if (pontoAnterior.lat === pontoAtual.lat && pontoAnterior.lng === pontoAtual.lng) {
    return null;
  }

  // Projeção local tangente WGS84 em metros centrada no Marco
  const latRad = (marco.lat * Math.PI) / 180;
  const mPerDegLat =
    111132.92 - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);
  const mPerDegLon = Math.max(
    1,
    111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad)
  );

  const ax = (pontoAnterior.lng - marco.lng) * mPerDegLon;
  const ay = (pontoAnterior.lat - marco.lat) * mPerDegLat;
  const bx = (pontoAtual.lng - marco.lng) * mPerDegLon;
  const by = (pontoAtual.lat - marco.lat) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const segLenM = Math.hypot(dx, dy);
  if (segLenM < 1e-6) {
    return null;
  }

  const anguloMarco = normalizeAngle360(marco.angulo);
  const angRad = (anguloMarco * Math.PI) / 180;

  // Base ortonormal da linha/portal: fwd = sentido da pista, right = transversal (+90°)
  const fwdX = Math.sin(angRad);
  const fwdY = Math.cos(angRad);
  const rightX = Math.cos(angRad);
  const rightY = -Math.sin(angRad);

  const alongA = ax * fwdX + ay * fwdY;
  const latA = ax * rightX + ay * rightY;
  const alongB = bx * fwdX + by * fwdY;
  const latB = bx * rightX + by * rightY;

  // Tolerância mínima garantida de 22.5m para cada lado do eixo da pista (45m total)
  const halfWidthM = Math.max(
    MIN_TRAP_HALF_WIDTH_M,
    (Number.isFinite(marco.larguraM) ? marco.larguraM : DEFAULT_TRAP_WIDTH_M) / 2
  );

  // Interseção algébrica entre segmento A->B e linha do portal (along = 0, lateral ∈ [-halfWidthM, +halfWidthM])
  const dAlong = alongB - alongA;
  let fatorInterpolacao: number;

  if (Math.abs(dAlong) > 1e-7) {
    const tRaw = -alongA / dAlong;
    if (tRaw < -0.04 || tRaw > 1.04) {
      return null;
    }
    fatorInterpolacao = Math.max(0, Math.min(1, tRaw));
  } else {
    // Caso degenerado: deslocamento colinear sobre a própria linha (along ≈ 0)
    if (Math.abs(alongA) > 0.08) {
      return null;
    }
    const minSegLat = Math.min(latA, latB);
    const maxSegLat = Math.max(latA, latB);
    if (maxSegLat < -halfWidthM || minSegLat > halfWidthM) {
      return null;
    }
    fatorInterpolacao = 0.5;
  }

  const latCross = latA + fatorInterpolacao * (latB - latA);
  if (Math.abs(latCross) > halfWidthM + 1e-4) {
    return null;
  }

  const geomBearing = normalizeAngle360((Math.atan2(dx, dy) * 180) / Math.PI);
  const rumoVeiculo =
    segLenM < 0.6 &&
    marco.rumoVeiculoDeg !== null &&
    marco.rumoVeiculoDeg !== undefined &&
    Number.isFinite(marco.rumoVeiculoDeg)
      ? normalizeAngle360(marco.rumoVeiculoDeg)
      : geomBearing;
  const diferencaAngularDeg = angleDiffDeg(rumoVeiculo, anguloMarco);
  if (marco.unidirecional !== false) {
    if (diferencaAngularDeg > 65) {
      return null;
    }
    // Garante cruzamento real no sentido da pista (de antes da linha para depois da linha)
    if (dAlong <= 0 || alongA > 0.8 || alongB < -0.8) {
      return null;
    }
  }

  const dtMs = pontoAtual.timestamp - pontoAnterior.timestamp;
  const timestampCruzamento = Math.round(pontoAnterior.timestamp + fatorInterpolacao * dtMs);
  const crossLng =
    pontoAnterior.lng + fatorInterpolacao * (pontoAtual.lng - pontoAnterior.lng);
  const crossLat =
    pontoAnterior.lat + fatorInterpolacao * (pontoAtual.lat - pontoAnterior.lat);

  return {
    cruzou: true,
    timestampCruzamento,
    fatorInterpolacao,
    pontoIntersecao: [crossLng, crossLat],
    diferencaAngularDeg,
  };
}

/**
 * Vector segment intersection between vehicle movement (prev -> curr)
 * and a virtual Trap gate centered at (trap.lat, trap.lon) with perpendicular width >= 45m
 * (>= 22.5m per side of track axis) and travel direction `trap.bearingDeg`.
 */
export function detectTrapCrossing(
  prev: { lat: number; lon: number; timestampMs: number },
  curr: { lat: number; lon: number; timestampMs: number },
  trap: VelocityTrap,
  options?: {
    hdopAccuracyM?: number | null;
    autoSnap?: boolean;
    vehicleHeadingDeg?: number | null;
  }
): TrapCrossingResult | null {
  const acc = options?.hdopAccuracyM;
  const hdopBonus =
    options?.autoSnap !== false && typeof acc === 'number' && Number.isFinite(acc) && acc > 8
      ? Math.min(10, (acc - 8) * 0.45)
      : 0;
  // Garante mínimo absoluto de 20m para cada lado (40m total) sem alargamento excessivo por HDOP
  const baseTotalWidthM = Math.max(
    MIN_TRAP_HALF_WIDTH_M * 2,
    Number(trap.widthM) || DEFAULT_TRAP_WIDTH_M
  );
  const effectiveWidthM = baseTotalWidthM + hdopBonus;

  const res = verificarCruzamento(
    { lat: prev.lat, lng: prev.lon, timestamp: prev.timestampMs },
    { lat: curr.lat, lng: curr.lon, timestamp: curr.timestampMs },
    {
      lat: trap.lat,
      lng: trap.lon,
      angulo: trap.bearingDeg,
      larguraM: effectiveWidthM,
      unidirecional: trap.unidirectional !== false,
      rumoVeiculoDeg: options?.vehicleHeadingDeg ?? null,
    }
  );
  if (!res) return null;

  const lateralOffsetM = haversineMetersVel(
    trap.lat,
    trap.lon,
    res.pontoIntersecao[1],
    res.pontoIntersecao[0]
  );

  return {
    crossed: true,
    t: res.fatorInterpolacao,
    crossTimestampMs: res.timestampCruzamento,
    crossLat: res.pontoIntersecao[1],
    crossLon: res.pontoIntersecao[0],
    lateralOffsetM,
    headingDiffDeg: res.diferencaAngularDeg,
  };
}

export function roundSamplePrecision(s: VelocitySample): VelocitySample {
  const out: VelocitySample = {
    lat: Math.round(s.lat * 1e6) / 1e6,
    lon: Math.round(s.lon * 1e6) / 1e6,
    speedKmh: Math.round((Number.isFinite(s.speedKmh) ? s.speedKmh : 0) * 10) / 10,
    accuracyM: s.accuracyM !== null && Number.isFinite(s.accuracyM) ? Math.round(s.accuracyM) : null,
    headingDeg: s.headingDeg !== null && Number.isFinite(s.headingDeg) ? Math.round(s.headingDeg) : null,
    altitudeM: s.altitudeM !== null && Number.isFinite(s.altitudeM) ? Math.round(s.altitudeM * 10) / 10 : null,
    timestampMs: Math.round(s.timestampMs),
    distKm: Math.round((Number.isFinite(s.distKm) ? s.distKm : 0) * 10000) / 10000,
    stageElapsedMs: Math.round(Number.isFinite(s.stageElapsedMs) ? s.stageElapsedMs : 0),
  };
  if (typeof s.accelLongG === 'number' && Number.isFinite(s.accelLongG)) {
    out.accelLongG = Math.round(s.accelLongG * 100) / 100;
  } else if (s.accelLongG === null) {
    out.accelLongG = null;
  }
  if (typeof s.accelLatG === 'number' && Number.isFinite(s.accelLatG)) {
    out.accelLatG = Math.round(s.accelLatG * 100) / 100;
  } else if (s.accelLatG === null) {
    out.accelLatG = null;
  }
  return out;
}

function perpDistMetersFast(
  pLat: number,
  pLon: number,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
  mPerDegLon: number
): number {
  const mPerDegLat = 111132;
  const px = pLon * mPerDegLon;
  const py = pLat * mPerDegLat;
  const ax = aLon * mPerDegLon;
  const ay = aLat * mPerDegLat;
  const bx = bLon * mPerDegLon;
  const by = bLat * mPerDegLat;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-8) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Calcula a menor distância em metros entre um ponto GPS e qualquer segmento do traçado.
 */
export function minDistanceToTraceMeters(
  lat: number,
  lon: number,
  trace: VelocitySample[]
): number {
  if (!trace || trace.length === 0) return Infinity;
  if (trace.length === 1) return haversineMetersVel(lat, lon, trace[0].lat, trace[0].lon);
  const mPerDegLon = 111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  let minDist = Infinity;
  for (let i = 1; i < trace.length; i += 1) {
    const a = trace[i - 1];
    const b = trace[i];
    const d = perpDistMetersFast(lat, lon, a.lat, a.lon, b.lat, b.lon, mPerDegLon);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/**
 * Simplificação geométrica Douglas-Peucker iterativa (stack-safe para traçados longos)
 * com tolerância em metros (~1.5m padrão). Preserva início, fim e curvas reais.
 */
export function simplifyTraceDouglasPeucker(
  samples: VelocitySample[],
  toleranceM = 1.5
): VelocitySample[] {
  const n = samples.length;
  if (n <= 4 || toleranceM <= 0) return samples;

  const avgLat = samples[Math.floor(n / 2)].lat;
  const mPerDegLon = 111320 * Math.max(0.2, Math.cos((avgLat * Math.PI) / 180));
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: number[] = [0, n - 1];
  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    if (end - start <= 1) continue;

    const a = samples[start];
    const b = samples[end];
    let maxDist = 0;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i += 1) {
      const p = samples[i];
      const d = perpDistMetersFast(p.lat, p.lon, a.lat, a.lon, b.lat, b.lon, mPerDegLon);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxIdx !== -1 && maxDist > toleranceM) {
      keep[maxIdx] = 1;
      if (maxIdx - start > 1) stack.push(start, maxIdx);
      if (end - maxIdx > 1) stack.push(maxIdx, end);
    }
  }

  const out: VelocitySample[] = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) out.push(samples[i]);
  }
  return out;
}

export function compactVelocitySamples(
  samples: VelocitySample[],
  toleranceM = 1.5
): VelocitySample[] {
  if (samples.length === 0) return [];
  const simplified =
    samples.length >= 8 ? simplifyTraceDouglasPeucker(samples, toleranceM) : samples;
  return simplified.map(roundSamplePrecision);
}

/**
 * Compacta amostras de uma volta com Douglas-Peucker preservando pontos exatos de transição
 * próximos a cada parcial/chegada (evita perder precisão ao recalcular traps depois).
 */
export function compactRunSamplesPreservingTraps(
  samples: VelocitySample[],
  splitTimesMs?: Record<string, number>,
  toleranceM = 1.5
): VelocitySample[] {
  if (samples.length <= 8) return samples.map(roundSamplePrecision);
  const splitTargets = splitTimesMs
    ? Object.values(splitTimesMs)
        .filter((ms) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0)
        .sort((a, b) => a - b)
    : [];

  if (splitTargets.length === 0) {
    return compactVelocitySamples(samples, toleranceM);
  }

  const anchors = new Set<number>([0, samples.length - 1]);
  for (const targetMs of splitTargets) {
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].stageElapsedMs < targetMs) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) anchors.add(lo - 1);
    anchors.add(lo);
    if (lo + 1 < samples.length) anchors.add(lo + 1);
  }

  const sortedAnchors = Array.from(anchors).sort((a, b) => a - b);
  const combined: VelocitySample[] = [];
  for (let a = 0; a < sortedAnchors.length - 1; a += 1) {
    const start = sortedAnchors[a];
    const end = sortedAnchors[a + 1];
    if (end <= start) continue;
    const slice = samples.slice(start, end + 1);
    const simplified =
      slice.length >= 6 ? simplifyTraceDouglasPeucker(slice, toleranceM) : slice;
    for (let j = a === 0 ? 0 : 1; j < simplified.length; j += 1) {
      combined.push(roundSamplePrecision(simplified[j]));
    }
  }
  return combined.length >= 2 ? combined : compactVelocitySamples(samples, toleranceM);
}

export function decimateSamplesForDisplay(
  samples: VelocitySample[],
  maxPoints = 900
): VelocitySample[] {
  if (samples.length <= maxPoints) return samples;
  const out: VelocitySample[] = [];
  const step = (samples.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    out.push(samples[Math.min(samples.length - 1, Math.round(i * step))]);
  }
  return out;
}

/**
 * Predictive Time Delta (Time Delta in seconds) comparing current distance & elapsed ms
 * against the reference best run saved on the same Special Stage (O(log N) binary search).
 * Negative = faster than best (Green); Positive = slower than best (Red).
 */
export function computePredictiveDeltaSec(
  currentDistKm: number,
  currentElapsedMs: number,
  bestRun: VelocityRun | null
): number | null {
  if (!bestRun || bestRun.samples.length < 2) return null;
  const samples = bestRun.samples;
  if (currentDistKm <= 0.005) return 0;
  const n = samples.length;
  if (currentDistKm <= samples[0].distKm) {
    return (currentElapsedMs - samples[0].stageElapsedMs) / 1000;
  }
  if (currentDistKm >= samples[n - 1].distKm) {
    return (currentElapsedMs - samples[n - 1].stageElapsedMs) / 1000;
  }

  let lo = 1;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].distKm < currentDistKm) lo = mid + 1;
    else hi = mid;
  }
  const s0 = samples[lo - 1];
  const s1 = samples[lo];
  const spanKm = s1.distKm - s0.distKm;
  const frac = spanKm > 1e-6 ? Math.max(0, Math.min(1, (currentDistKm - s0.distKm) / spanKm)) : 0;
  const refElapsedAtDist = s0.stageElapsedMs + frac * (s1.stageElapsedMs - s0.stageElapsedMs);
  return (currentElapsedMs - refElapsedAtDist) / 1000;
}

export function getOrderedTrackTraps(track: VelocityTrack): VelocityTrap[] {
  const start = track.traps.filter((t) => t.kind === 'start' || t.kind === 'start_finish');
  const splits = track.traps.filter((t) => t.kind === 'split');
  const finish = track.traps.filter((t) => t.kind === 'finish');
  return [...start, ...splits, ...finish];
}

export function recalculateRunsForTrack(
  track: VelocityTrack,
  runs: VelocityRun[]
): VelocityRun[] {
  const ordered = getOrderedTrackTraps(track);
  const startTrap = ordered.find((t) => t.kind === 'start' || t.kind === 'start_finish');
  const finishTrap =
    ordered.find((t) => t.kind === 'finish') ??
    (startTrap?.kind === 'start_finish' ? startTrap : undefined);

  if (!startTrap || !finishTrap) return runs;

  return runs.map((run) => {
    if (run.trackId !== track.id || run.samples.length < 2) return run;

    let startMs: number | null = null;
    let finishMs: number | null = null;
    const splits: Record<string, number> = {};

    for (let i = 1; i < run.samples.length; i += 1) {
      const prev = run.samples[i - 1];
      const curr = run.samples[i];

      if (startMs === null) {
        const startHit = detectTrapCrossing(prev, curr, startTrap, {
          hdopAccuracyM: 25,
          autoSnap: true,
        });
        if (startHit) {
          startMs = startHit.crossTimestampMs;
          continue;
        }
      }

      if (startMs === null) continue;

      for (const sp of ordered) {
        if (sp.kind !== 'split' || splits[sp.id] !== undefined) continue;
        const spHit = detectTrapCrossing(prev, curr, sp, {
          hdopAccuracyM: 30,
          autoSnap: true,
        });
        if (spHit && spHit.crossTimestampMs >= startMs) {
          splits[sp.id] = spHit.crossTimestampMs - startMs;
        }
      }

      const finHit = detectTrapCrossing(prev, curr, finishTrap, {
        hdopAccuracyM: 30,
        autoSnap: true,
      });
      const minLapMs = finishTrap.id === startTrap.id ? 6000 : 100;
      if (finHit && finHit.crossTimestampMs - startMs >= minLapMs) {
        finishMs = finHit.crossTimestampMs;
        splits[finishTrap.id] = finishMs - startMs;
        break;
      }
    }

    // Fallback: if run already started from index 0 and crosses Splits/Finish
    if (startMs === null && run.samples.length >= 2) {
      const fallbackStart = run.samples[0].timestampMs;
      for (let i = 1; i < run.samples.length; i += 1) {
        const prev = run.samples[i - 1];
        const curr = run.samples[i];
        for (const sp of ordered) {
          if (sp.kind !== 'split' || splits[sp.id] !== undefined) continue;
          const spHit = detectTrapCrossing(prev, curr, sp, {
            hdopAccuracyM: 30,
            autoSnap: true,
          });
          if (spHit && spHit.crossTimestampMs >= fallbackStart) {
            splits[sp.id] = spHit.crossTimestampMs - fallbackStart;
          }
        }
        const finHit = detectTrapCrossing(prev, curr, finishTrap, {
          hdopAccuracyM: 30,
          autoSnap: true,
        });
        if (finHit && finHit.crossTimestampMs - fallbackStart >= 1000) {
          startMs = fallbackStart;
          finishMs = finHit.crossTimestampMs;
          splits[finishTrap.id] = finishMs - startMs;
          break;
        }
      }
    }

    // Nearest-sample fallback for any intermediate split still missing when run completed cleanly
    const resolvedTotalMs =
      startMs !== null && finishMs !== null && finishMs > startMs ? finishMs - startMs : run.totalMs;
    if (resolvedTotalMs > 0) {
      const baseStart = startMs ?? run.startedAtMs ?? run.samples[0].timestampMs;
      for (const sp of ordered) {
        if (sp.kind !== 'split' || splits[sp.id] !== undefined) continue;
        let minDistM = Infinity;
        let nearestElapsedMs: number | null = null;
        for (let i = 1; i < run.samples.length; i += 1) {
          const s = run.samples[i];
          const dM = haversineMetersVel(s.lat, s.lon, sp.lat, sp.lon);
          if (dM < minDistM) {
            minDistM = dM;
            nearestElapsedMs =
              Number.isFinite(s.stageElapsedMs) && s.stageElapsedMs > 0
                ? s.stageElapsedMs
                : Math.max(0, s.timestampMs - baseStart);
          }
        }
        if (minDistM <= 140 && nearestElapsedMs !== null) {
          splits[sp.id] = nearestElapsedMs;
        }
      }
      if (splits[finishTrap.id] === undefined) {
        splits[finishTrap.id] = resolvedTotalMs;
      }
    }

    if (startMs !== null && finishMs !== null && finishMs > startMs) {
      let updatedSamples = run.samples;
      // Garante ponto final interpolado exatamente sobre a linha de chegada C quando o último ponto passar do portal
      const lastRaw = run.samples[run.samples.length - 1];
      if (lastRaw && lastRaw.timestampMs > finishMs) {
        const preFinIdx = run.samples.findIndex((s) => s.timestampMs >= finishMs!);
        if (preFinIdx > 0) {
          const prevS = run.samples[preFinIdx - 1];
          const currS = run.samples[preFinIdx];
          const finCross = detectTrapCrossing(prevS, currS, finishTrap, {
            hdopAccuracyM: 12,
            autoSnap: true,
          });
          if (finCross) {
            const segFinKm =
              haversineMetersVel(prevS.lat, prevS.lon, finCross.crossLat, finCross.crossLon) /
              1000;
            const finSample: VelocitySample = {
              ...prevS,
              lat: finCross.crossLat,
              lon: finCross.crossLon,
              speedKmh: prevS.speedKmh + finCross.t * (currS.speedKmh - prevS.speedKmh),
              timestampMs: finCross.crossTimestampMs,
              distKm: Math.max(prevS.distKm, prevS.distKm + segFinKm),
              stageElapsedMs: finishMs - startMs,
            };
            updatedSamples = [...run.samples.slice(0, preFinIdx), finSample];
          }
        }
      }
      return {
        ...run,
        startedAtMs: startMs,
        finishedAtMs: finishMs,
        totalMs: finishMs - startMs,
        splitTimesMs: splits,
        samples: updatedSamples,
      };
    }

    if (Object.keys(splits).length > Object.keys(run.splitTimesMs ?? {}).length) {
      return {
        ...run,
        splitTimesMs: { ...run.splitTimesMs, ...splits },
      };
    }

    return run;
  });
}

export function computeOptimalStage(
  track: VelocityTrack,
  runs: VelocityRun[]
): OptimalStageSummary {
  const trackRuns = runs
    .filter((r) => r.trackId === track.id && r.totalMs > 0)
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  if (trackRuns.length === 0) {
    return {
      optimalTotalMs: null,
      bestRunTotalMs: null,
      bestRunId: null,
      lastRunTotalMs: null,
      sectors: [],
    };
  }

  const bestRun = [...trackRuns].sort((a, b) => a.totalMs - b.totalMs)[0];
  const lastRun = trackRuns[trackRuns.length - 1];

  const ordered = getOrderedTrackTraps(track);
  const startTrap = ordered.find((t) => t.kind === 'start' || t.kind === 'start_finish');
  const finishTrap =
    ordered.find((t) => t.kind === 'finish') ??
    (startTrap?.kind === 'start_finish' ? startTrap : undefined);
  const checkpoints = [
    ...ordered.filter((t) => t.kind === 'split' || t.kind === 'finish'),
    ...(finishTrap?.kind === 'start_finish' ? [finishTrap] : []),
  ];

  const sectors: SectorOptimalEntry[] = [];
  if (startTrap && finishTrap && checkpoints.length > 0) {
    let prevTrapId = startTrap.id;
    checkpoints.forEach((cp, idx) => {
      let bestSectorMs: number | null = null;
      let bestSectorRunNum: number | null = null;
      const isFinalCp = cp.kind === 'finish' || cp.kind === 'start_finish';

      for (const r of trackRuns) {
        const endT = isFinalCp
          ? r.splitTimesMs[cp.id] ?? r.totalMs
          : r.splitTimesMs[cp.id];
        const startT = prevTrapId === startTrap.id ? 0 : r.splitTimesMs[prevTrapId];
        if (
          typeof endT === 'number' &&
          typeof startT === 'number' &&
          endT > startT
        ) {
          const dur = endT - startT;
          if (bestSectorMs === null || dur < bestSectorMs) {
            bestSectorMs = dur;
            bestSectorRunNum = r.runNumber;
          }
        }
      }

      sectors.push({
        sectorIndex: idx + 1,
        label: isFinalCp ? `S${idx + 1} (Chegada)` : `S${idx + 1} (${cp.name})`,
        fromTrapId: prevTrapId,
        toTrapId: cp.id,
        bestMs: bestSectorMs,
        bestRunNumber: bestSectorRunNum,
      });

      prevTrapId = cp.id;
    });
  }

  const allSectorsHaveBest = sectors.length > 0 && sectors.every((s) => s.bestMs !== null);
  const optimalTotalMs = allSectorsHaveBest
    ? sectors.reduce((acc, s) => acc + (s.bestMs ?? 0), 0)
    : bestRun.totalMs;

  return {
    optimalTotalMs,
    bestRunTotalMs: bestRun.totalMs,
    bestRunId: bestRun.id,
    lastRunTotalMs: lastRun.totalMs,
    sectors,
  };
}

export function formatStageDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return '--:--.--';
  }
  const totalHundredths = Math.floor(ms / 10);
  const hundredths = totalHundredths % 100;
  const totalSec = Math.floor(totalHundredths / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hours = Math.floor(totalMin / 60);
  if (hours > 0) {
    return `${hours}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
  }
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function formatDeltaSeconds(deltaSec: number | null): string {
  if (deltaSec === null || !Number.isFinite(deltaSec)) return '--.--s';
  if (Math.abs(deltaSec) < 0.005) return '0.00s';
  const sign = deltaSec < 0 ? '-' : '+';
  return `${sign}${Math.abs(deltaSec).toFixed(2)}s`;
}

export function formatCleanTrackName(rawName: string): string {
  if (!rawName) return '';
  return rawName
    .replace(/\s*\((?:ponto-a-ponto|circuito)\)\s*/gi, ' ')
    .replace(/\s*[-–·]?\s*ponto-a-ponto\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface TrackFingerprintInput {
  id?: string | number;
  name?: string;
  nome?: string;
  referenceDistanceKm?: number;
  distancia?: number;
  baseTrace?: Array<{ lat: number; lon: number; distKm?: number }>;
  coordenadas?: Array<{ lat: number; lon: number; distKm?: number }>;
  traps?: Array<{ lat: number; lon: number; kind?: TrapKind | string }>;
  parciais?: Array<{ lat: number; lon: number; kind?: TrapKind | string }>;
  cloudId?: string;
  isFromCloud?: boolean;
}

export function normalizeTrackNameForFingerprint(rawName: string | undefined | null): string {
  const cleaned = formatCleanTrackName(rawName ?? '');
  if (!cleaned) return 'sem_nome';
  const normalized = cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  return normalized || 'sem_nome';
}

export function extractTrackDistanceKmForFingerprint(track: TrackFingerprintInput): number {
  const rawDist =
    typeof track.referenceDistanceKm === 'number' && Number.isFinite(track.referenceDistanceKm)
      ? track.referenceDistanceKm
      : typeof track.distancia === 'number' && Number.isFinite(track.distancia)
        ? track.distancia
        : 0;
  if (rawDist > 0) return Number(rawDist.toFixed(3));
  const coords = track.baseTrace ?? track.coordenadas ?? [];
  if (coords.length >= 2) {
    const lastDist = coords[coords.length - 1]?.distKm;
    if (typeof lastDist === 'number' && Number.isFinite(lastDist) && lastDist > 0) {
      return Number(lastDist.toFixed(3));
    }
    let sumM = 0;
    for (let i = 1; i < coords.length; i += 1) {
      const prev = coords[i - 1];
      const curr = coords[i];
      if (
        Number.isFinite(prev?.lat) &&
        Number.isFinite(prev?.lon) &&
        Number.isFinite(curr?.lat) &&
        Number.isFinite(curr?.lon)
      ) {
        sumM += haversineMetersVel(prev.lat, prev.lon, curr.lat, curr.lon);
      }
    }
    return Number((sumM / 1000).toFixed(3));
  }
  return 0;
}

export function generateTrackFingerprint(track: TrackFingerprintInput): string {
  const normName = normalizeTrackNameForFingerprint(track.name ?? track.nome);
  const distKm = extractTrackDistanceKmForFingerprint(track);
  const distKey = distKm.toFixed(1);

  const traps = (track.traps ?? track.parciais ?? []).filter(
    (pt) => pt && typeof pt.lat === 'number' && typeof pt.lon === 'number' && Number.isFinite(pt.lat) && Number.isFinite(pt.lon)
  );
  const coords = (track.baseTrace ?? track.coordenadas ?? []).filter(
    (pt) => pt && typeof pt.lat === 'number' && typeof pt.lon === 'number' && Number.isFinite(pt.lat) && Number.isFinite(pt.lon)
  );

  const startTrap = traps.find((t) => t.kind === 'start' || t.kind === 'start_finish');
  const finishTrap =
    traps.find((t) => t.kind === 'finish') ??
    traps.find((t) => t.kind === 'start_finish');

  const startPt = startTrap ?? coords[0] ?? traps[0] ?? null;
  const finishPt =
    finishTrap ??
    (coords.length >= 2 ? coords[coords.length - 1] : null) ??
    (traps.length >= 2 ? traps[traps.length - 1] : null);

  const startKey = startPt ? `${startPt.lat.toFixed(4)},${startPt.lon.toFixed(4)}` : 'none';
  const finishKey = finishPt ? `${finishPt.lat.toFixed(4)},${finishPt.lon.toFixed(4)}` : 'none';

  return `${normName}|${distKey}|${startKey}|${finishKey}`;
}

export function areTracksMatchingFingerprintOrNameDist(
  a: TrackFingerprintInput,
  b: TrackFingerprintInput
): boolean {
  if (a.cloudId && b.cloudId && String(a.cloudId) === String(b.cloudId)) {
    return true;
  }
  const fpA = generateTrackFingerprint(a);
  const fpB = generateTrackFingerprint(b);
  if (fpA === fpB) return true;

  const normA = normalizeTrackNameForFingerprint(a.name ?? a.nome);
  const normB = normalizeTrackNameForFingerprint(b.name ?? b.nome);
  if (normA !== 'sem_nome' && normA === normB) {
    const distA = extractTrackDistanceKmForFingerprint(a);
    const distB = extractTrackDistanceKmForFingerprint(b);
    if (Math.abs(distA - distB) <= 0.1) {
      return true;
    }
  }
  return false;
}

export function isEstradaDaGraciosaCoord(lat?: number | null, lon?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -25.45 &&
    lat <= -25.2 &&
    lon >= -48.98 &&
    lon <= -48.7
  );
}

export function isRemovedSerraVelhaTrack(
  track:
    | {
        id?: unknown;
        name?: unknown;
        nome?: unknown;
        traps?: Array<{ lat?: number; lon?: number }>;
        baseTrace?: Array<{ lat?: number; lon?: number }>;
        coordenadas?: Array<{ lat?: number; lon?: number }>;
        parciais?: Array<{ lat?: number; lon?: number }>;
      }
    | null
    | undefined
): boolean {
  if (!track || typeof track !== 'object') return false;
  const rawName =
    typeof track.name === 'string'
      ? track.name
      : typeof track.nome === 'string'
        ? track.nome
        : '';
  const normName = rawName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normId = typeof track.id === 'string' ? track.id.trim().toLowerCase() : '';

  if (normName.includes('serra velha')) return true;
  if (
    normId === 'demo_ss01' ||
    normId.startsWith('demo_ss01_') ||
    normId.includes('serra_velha') ||
    normId.includes('serra-velha') ||
    normId.includes('serra velha')
  ) {
    return true;
  }

  const traps = Array.isArray(track.traps)
    ? track.traps
    : Array.isArray(track.parciais)
      ? track.parciais
      : [];
  const trace = Array.isArray(track.baseTrace)
    ? track.baseTrace
    : Array.isArray(track.coordenadas)
      ? track.coordenadas
      : [];
  const sampleCoords: Array<{ lat?: number; lon?: number }> = [];
  if (traps.length > 0) sampleCoords.push(traps[0], traps[traps.length - 1]);
  if (trace.length > 0) sampleCoords.push(trace[0], trace[trace.length - 1]);
  const inGraciosaBox = sampleCoords.some((pt) => isEstradaDaGraciosaCoord(pt?.lat, pt?.lon));

  if (
    inGraciosaBox &&
    (normId.startsWith('demo_') ||
      normName.includes('ss 01') ||
      normName.includes('ss01') ||
      normName.includes('graciosa') ||
      normName.includes('pr 410') ||
      normName.includes('pr410'))
  ) {
    return true;
  }

  return false;
}

export function dedupeTracksByFingerprint(tracks: VelocityTrack[]): VelocityTrack[] {
  if (!Array.isArray(tracks) || tracks.length === 0) return [];
  const result: VelocityTrack[] = [];
  const byCloudId = new Map<string, number>();
  const byFp = new Map<string, number>();
  const byNameNorm = new Map<string, number[]>();

  for (const rawTrack of tracks) {
    if (!rawTrack || !rawTrack.id || isRemovedSerraVelhaTrack(rawTrack)) continue;
    const fp = rawTrack.fingerprint || generateTrackFingerprint(rawTrack);
    const normName = normalizeTrackNameForFingerprint(rawTrack.name);
    const distKm = extractTrackDistanceKmForFingerprint(rawTrack);

    let matchIdx: number | undefined;
    if (rawTrack.cloudId && byCloudId.has(rawTrack.cloudId)) {
      matchIdx = byCloudId.get(rawTrack.cloudId);
    } else if (byFp.has(fp)) {
      matchIdx = byFp.get(fp);
    } else if (normName !== 'sem_nome') {
      const candidates = byNameNorm.get(normName);
      if (candidates) {
        for (const idx of candidates) {
          const existingDist = extractTrackDistanceKmForFingerprint(result[idx]);
          if (Math.abs(existingDist - distKm) <= 0.1) {
            matchIdx = idx;
            break;
          }
        }
      }
    }

    if (matchIdx !== undefined) {
      const existing = result[matchIdx];
      // Enrich missing baseTrace/cloud flags on the kept entry without duplicating
      const needsTrace =
        (!existing.baseTrace || existing.baseTrace.length < 2) &&
        rawTrack.baseTrace &&
        rawTrack.baseTrace.length >= 2;
      const needsCloudFlag = !existing.isFromCloud && (rawTrack.isFromCloud || rawTrack.id.startsWith('cloud_'));
      const needsFolder = !existing.folderName && Boolean(rawTrack.folderName);
      if (needsTrace || needsCloudFlag || !existing.fingerprint || needsFolder) {
        result[matchIdx] = {
          ...existing,
          baseTrace: needsTrace ? rawTrack.baseTrace : existing.baseTrace,
          isFromCloud: existing.isFromCloud || rawTrack.isFromCloud || rawTrack.id.startsWith('cloud_') || undefined,
          cloudId: existing.cloudId || rawTrack.cloudId,
          fingerprint: existing.fingerprint || fp,
          ...(needsFolder
            ? { folderName: rawTrack.folderName, folderId: rawTrack.folderId }
            : {}),
        };
      }
      continue;
    }

    const nextIdx = result.length;
    const normalizedItem: VelocityTrack = {
      ...rawTrack,
      fingerprint: fp,
      ...(rawTrack.id.startsWith('cloud_') && rawTrack.isFromCloud === undefined
        ? { isFromCloud: true, cloudId: rawTrack.cloudId ?? rawTrack.id.replace(/^cloud_/, '') }
        : {}),
    };
    result.push(normalizedItem);
    if (normalizedItem.cloudId) byCloudId.set(normalizedItem.cloudId, nextIdx);
    byFp.set(fp, nextIdx);
    const list = byNameNorm.get(normName) ?? [];
    list.push(nextIdx);
    byNameNorm.set(normName, list);
  }

  return result;
}

export function loadVelocityTracks(): VelocityTrack[] {
  try {
    const raw = localStorage.getItem(TRACKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VelocityTrack[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => !isRemovedSerraVelhaTrack(t))
      .map((t) => ({
        ...t,
        name: formatCleanTrackName(t.name) || t.name,
      }));
  } catch {
    return [];
  }
}

export function saveVelocityTracks(tracks: VelocityTrack[]): void {
  try {
    const filtered = tracks.filter((t) => !isRemovedSerraVelhaTrack(t));
    localStorage.setItem(TRACKS_STORAGE_KEY, JSON.stringify(filtered));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadVelocityRuns(): VelocityRun[] {
  try {
    const raw = localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VelocityRun[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVelocityRuns(runs: VelocityRun[]): void {
  try {
    // Cap stored raw sample traces per run for storage safety
    localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(runs.slice(0, 40)));
  } catch {
    // Ignore storage quota errors
  }
}

export function exportTrackGeoJson(track: VelocityTrack, trace: VelocitySample[]): string {
  const features: unknown[] = [];

  if (trace.length > 1) {
    features.push({
      type: 'Feature',
      properties: {
        name: track.name,
        mode: track.mode,
        kind: 'route',
      },
      geometry: {
        type: 'LineString',
        coordinates: trace.map((p) => [p.lon, p.lat, p.altitudeM ?? 0]),
      },
    });
  }

  for (const trap of track.traps) {
    features.push({
      type: 'Feature',
      properties: {
        id: trap.id,
        name: trap.name,
        trapKind: trap.kind,
        bearingDeg: trap.bearingDeg,
        widthM: trap.widthM,
        unidirectional: trap.unidirectional !== false,
      },
      geometry: {
        type: 'Point',
        coordinates: [trap.lon, trap.lat],
      },
    });
  }

  return JSON.stringify(
    {
      type: 'FeatureCollection',
      name: track.name,
      features,
    },
    null,
    2
  );
}

export function exportTrackGpx(track: VelocityTrack, trace: VelocitySample[]): string {
  const escapeXml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const wpts = track.traps
    .map(
      (t) =>
        `  <wpt lat="${t.lat.toFixed(6)}" lon="${t.lon.toFixed(6)}">\n    <name>${escapeXml(
          t.name
        )}</name>\n    <type>${t.kind}|${t.bearingDeg}|${t.widthM}|${
          t.unidirectional !== false ? 1 : 0
        }</type>\n  </wpt>`
    )
    .join('\n');

  const trkpts = trace
    .map(
      (p) =>
        `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><ele>${(
          p.altitudeM ?? 0
        ).toFixed(1)}</ele><time>${new Date(p.timestampMs).toISOString()}</time></trkpt>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="PitStop Sports Velocidade">
  <metadata><name>${escapeXml(track.name)}</name></metadata>
${wpts}
  <trk>
    <name>${escapeXml(track.name)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
}

function geoImportToSingleTrack(
  res: ParsedGeoImportResult,
  fallbackName: string
): VelocityTrack {
  if (res.tracks.length > 0) {
    return res.tracks[0];
  }
  if (res.waypoints.length >= 2) {
    const traps: VelocityTrap[] = res.waypoints.map((wp, idx) => ({
      id: wp.id,
      name: wp.name,
      kind:
        idx === 0
          ? 'start'
          : idx === res.waypoints.length - 1
            ? 'finish'
            : 'split',
      lat: wp.lat,
      lon: wp.lon,
      bearingDeg:
        idx < res.waypoints.length - 1
          ? bearingBetweenDeg(
              wp.lat,
              wp.lon,
              res.waypoints[idx + 1].lat,
              res.waypoints[idx + 1].lon
            )
          : bearingBetweenDeg(
              res.waypoints[idx - 1].lat,
              res.waypoints[idx - 1].lon,
              wp.lat,
              wp.lon
            ),
      widthM: 40,
      unidirectional: true,
    }));
    return {
      id: `trk_${Date.now()}`,
      name: res.documentName || fallbackName,
      mode: 'point-to-point',
      traps,
      createdAtMs: Date.now(),
      referenceDistanceKm: 0,
    };
  }
  throw new Error('Arquivo sem trilha (<LineString> / <trk>) válida para criação de pista.');
}

export function parseGpxOrGeoJsonToTrack(
  content: string,
  fileName: string
): VelocityTrack {
  const res = parseGpxOrGeoJsonToGeoResult(content, fileName);
  return geoImportToSingleTrack(res, fileName.replace(/\.(geojson|json|gpx)$/i, ''));
}

/**
 * Parses Google Earth / QGIS / GPS .KML XML into a PitStop-Sports VelocityTrack
 */
export function parseKmlToTrack(kmlXml: string, fileName: string): VelocityTrack {
  const res = parseKmlToGeoResult(kmlXml, fileName);
  return geoImportToSingleTrack(res, fileName.replace(/\.(kml|kmz)$/i, ''));
}

/**
 * Unified Especial Track Importer supporting .KML, .KMZ, .GPX and .GeoJSON/.JSON
 */
export async function parseTrackFileToTrack(file: File): Promise<VelocityTrack> {
  const res = await parseTrackFileToGeoResult(file);
  return geoImportToSingleTrack(res, file.name.replace(/\.(kml|kmz|gpx|geojson|json)$/i, ''));
}

/**
 * Creates the official 4.4 km Point-to-Point Special Stage: Shakedown (ERB2026)
 * extracted from ERB2026 - Mapa Oficial (folder: Shakedown), with Largada SH,
 * P1 (~1.47 km), P2 (~2.93 km), Chegada SH (3 sectors) and simulator waypoints.
 */
export function createDemoSpecialStage(): {
  track: VelocityTrack;
  baseSamples: VelocitySample[];
  simWaypoints: { lat: number; lon: number; speedKmh: number; altM: number }[];
} {
  // Coordenadas reais do traçado Shakedown (ERB2026) em ordem KML [longitude, latitude]
  // convertidas abaixo para [latitude, longitude]
  const rawKmlLonLat: [number, number][] = [
    [-52.3512, -27.67286],
    [-52.35249, -27.67231],
    [-52.35366, -27.67178],
    [-52.35439, -27.67149],
    [-52.3549, -27.67142],
    [-52.35562, -27.67137],
    [-52.35596, -27.67131],
    [-52.35678, -27.6711],
    [-52.35703, -27.67106],
    [-52.35764, -27.67106],
    [-52.35793, -27.67103],
    [-52.35913, -27.67084],
    [-52.35934, -27.67079],
    [-52.35941, -27.67075],
    [-52.35954, -27.67049],
    [-52.3596, -27.67043],
    [-52.3597, -27.67036],
    [-52.35992, -27.67028],
    [-52.36011, -27.67026],
    [-52.36033, -27.6703],
    [-52.36045, -27.67036],
    [-52.36082, -27.67066],
    [-52.36108, -27.67081],
    [-52.36125, -27.67087],
    [-52.36423, -27.67098],
    [-52.36499, -27.67097],
    [-52.365142, -27.670915], // P1 (~1,47 km)
    [-52.36524, -27.67088],
    [-52.36548, -27.67068],
    [-52.36612, -27.67022],
    [-52.3669, -27.66982],
    [-52.3673, -27.66954],
    [-52.36768, -27.66933],
    [-52.36803, -27.66918],
    [-52.36884, -27.66908],
    [-52.3699, -27.66909],
    [-52.37043, -27.66902],
    [-52.37073, -27.66909],
    [-52.37164, -27.66938],
    [-52.37242, -27.66959],
    [-52.37295, -27.66985],
    [-52.37357, -27.66999],
    [-52.37424, -27.67028],
    [-52.37446, -27.67041],
    [-52.37481, -27.67056],
    [-52.37535, -27.67086],
    [-52.37559, -27.67094],
    [-52.37623, -27.67103],
    [-52.37657, -27.67105],
    [-52.37892, -27.671062], // P2 (~2,93 km)
    [-52.38059, -27.67107],
    [-52.38074, -27.67108],
    [-52.38087, -27.67112],
    [-52.38067, -27.67149],
    [-52.38044, -27.67211],
    [-52.38002, -27.67264],
    [-52.37981, -27.673],
    [-52.37941, -27.6738],
    [-52.37903, -27.67445],
    [-52.37885, -27.67471],
    [-52.3787, -27.67486],
    [-52.37856, -27.67496],
    [-52.37815, -27.67516],
    [-52.37796, -27.67545],
    [-52.37775, -27.67586],
    [-52.37725, -27.67698],
    [-52.37651, -27.67908],
    [-52.37646, -27.67937],
    [-52.37633, -27.67959],
    [-52.37618, -27.67978],
    [-52.37595, -27.67992],
    [-52.37564, -27.67997],
    [-52.37511, -27.67998],
    [-52.37489, -27.68005],
    [-52.37468, -27.68016],
    [-52.37461, -27.68023],
    [-52.37457, -27.68031],
    [-52.37456, -27.6804],
  ];

  // Converte KML [lon, lat] -> { lat, lon } com velocidade realista por curvatura e altitude suave
  const stageWaypoints: { lat: number; lon: number; speedKmh: number; altM: number }[] =
    rawKmlLonLat.map(([lon, lat], idx) => {
      let speedKmh = 116;
      if (idx === 0) {
        speedKmh = 54;
      } else if (idx === rawKmlLonLat.length - 1) {
        speedKmh = 96;
      } else {
        const [prevLon, prevLat] = rawKmlLonLat[idx - 1];
        const [nextLon, nextLat] = rawKmlLonLat[idx + 1];
        const b1 = bearingBetweenDeg(prevLat, prevLon, lat, lon);
        const b2 = bearingBetweenDeg(lat, lon, nextLat, nextLon);
        const turn = angleDiffDeg(b1, b2);
        if (turn > 55) speedKmh = 46;
        else if (turn > 35) speedKmh = 62;
        else if (turn > 18) speedKmh = 82;
        else if (turn > 8) speedKmh = 102;
        else speedKmh = 118;
      }
      const altM = Math.round(764 + Math.sin(idx * 0.19) * 14 + Math.cos(idx * 0.08) * 6);
      return { lat, lon, speedKmh, altM };
    });

  const baseSamples: VelocitySample[] = [];
  let accKm = 0;
  let elapsedMs = 0;
  const now = Date.now() - 3600000;

  stageWaypoints.forEach((wp, idx) => {
    if (idx > 0) {
      const prev = stageWaypoints[idx - 1];
      const segM = haversineMetersVel(prev.lat, prev.lon, wp.lat, wp.lon);
      accKm += segM / 1000;
      const avgMs = ((prev.speedKmh + wp.speedKmh) / 2) / 3.6;
      elapsedMs += Math.round((segM / Math.max(4, avgMs)) * 1000);
    }
    const nextWp = stageWaypoints[Math.min(stageWaypoints.length - 1, idx + 1)];
    const prevWp = stageWaypoints[Math.max(0, idx - 1)];
    baseSamples.push({
      lat: wp.lat,
      lon: wp.lon,
      speedKmh: wp.speedKmh,
      accuracyM: 4,
      headingDeg: bearingBetweenDeg(prevWp.lat, prevWp.lon, nextWp.lat, nextWp.lon),
      altitudeM: wp.altM,
      timestampMs: now + elapsedMs,
      distKm: accKm,
      stageElapsedMs: elapsedMs,
    });
  });

  // Divide automaticamente o traçado em 3 setores (~1,47 km e ~2,93 km)
  const interpolatePointAtDist = (targetDistKm: number) => {
    for (let i = 1; i < baseSamples.length; i += 1) {
      const prev = baseSamples[i - 1];
      const curr = baseSamples[i];
      if (curr.distKm >= targetDistKm) {
        const span = Math.max(1e-6, curr.distKm - prev.distKm);
        const frac = Math.max(0, Math.min(1, (targetDistKm - prev.distKm) / span));
        return {
          lat: Number((prev.lat + (curr.lat - prev.lat) * frac).toFixed(6)),
          lon: Number((prev.lon + (curr.lon - prev.lon) * frac).toFixed(6)),
          bearingDeg: Number(bearingBetweenDeg(prev.lat, prev.lon, curr.lat, curr.lon).toFixed(1)),
        };
      }
    }
    const mid = baseSamples[Math.floor(baseSamples.length / 2)];
    return { lat: mid.lat, lon: mid.lon, bearingDeg: mid.headingDeg ?? 0 };
  };

  const p1Split = interpolatePointAtDist(accKm / 3);
  const p2Split = interpolatePointAtDist((accKm * 2) / 3);

  const startCoord = { lat: -27.67286, lon: -52.3512 }; // Largada SH (KML: -52.3512,-27.67286)
  const finishCoord = { lat: -27.6804, lon: -52.37456 }; // Chegada SH (KML: -52.37456,-27.6804)

  const startBearing = Number(
    bearingBetweenDeg(startCoord.lat, startCoord.lon, stageWaypoints[1].lat, stageWaypoints[1].lon).toFixed(1)
  );
  const finBearing = Number(
    bearingBetweenDeg(
      stageWaypoints[stageWaypoints.length - 2].lat,
      stageWaypoints[stageWaypoints.length - 2].lon,
      finishCoord.lat,
      finishCoord.lon
    ).toFixed(1)
  );

  const projectAlongBearing = (
    originLat: number,
    originLon: number,
    bearingDeg: number,
    distM: number
  ) => {
    const rad = (bearingDeg * Math.PI) / 180;
    const dLat = (distM * Math.cos(rad)) / 111132;
    const dLon =
      (distM * Math.sin(rad)) /
      (111320 * Math.max(0.2, Math.cos((originLat * Math.PI) / 180)));
    return {
      lat: Number((originLat + dLat).toFixed(6)),
      lon: Number((originLon + dLon).toFixed(6)),
    };
  };

  const postFinish25 = projectAlongBearing(finishCoord.lat, finishCoord.lon, finBearing, 25);
  const postFinish55 = projectAlongBearing(finishCoord.lat, finishCoord.lon, finBearing, 55);
  const postFinish85 = projectAlongBearing(finishCoord.lat, finishCoord.lon, finBearing, 85);
  const finAltM = stageWaypoints[stageWaypoints.length - 1].altM;

  // Simulador inclui ~30m de aproximação antes da Largada SH e +85m mantendo o rumo final
  // após a Chegada SH para garantir cruzamento vetorial completo do pórtico e abertura da tela Chegada.
  const simWaypoints: { lat: number; lon: number; speedKmh: number; altM: number }[] = [
    { lat: -27.672977, lon: -52.350926, speedKmh: 44, altM: stageWaypoints[0].altM },
    ...stageWaypoints,
    { lat: postFinish25.lat, lon: postFinish25.lon, speedKmh: 92, altM: finAltM },
    { lat: postFinish55.lat, lon: postFinish55.lon, speedKmh: 84, altM: finAltM },
    { lat: postFinish85.lat, lon: postFinish85.lon, speedKmh: 72, altM: finAltM },
  ];

  const track: VelocityTrack = {
    id: 'demo_shakedown_erb2026',
    name: 'Shakedown (ERB2026)',
    mode: 'point-to-point',
    createdAtMs: now,
    referenceDistanceKm: accKm,
    baseTrace: baseSamples,
    traps: [
      {
        id: 'demo_shakedown_start',
        name: 'Largada SH',
        kind: 'start',
        lat: startCoord.lat,
        lon: startCoord.lon,
        bearingDeg: startBearing,
        widthM: 50,
        unidirectional: true,
      },
      {
        id: 'demo_shakedown_p1',
        name: 'P1',
        kind: 'split',
        lat: p1Split.lat,
        lon: p1Split.lon,
        bearingDeg: p1Split.bearingDeg,
        widthM: 50,
        unidirectional: true,
      },
      {
        id: 'demo_shakedown_p2',
        name: 'P2',
        kind: 'split',
        lat: p2Split.lat,
        lon: p2Split.lon,
        bearingDeg: p2Split.bearingDeg,
        widthM: 50,
        unidirectional: true,
      },
      {
        id: 'demo_shakedown_finish',
        name: 'Chegada SH',
        kind: 'finish',
        lat: finishCoord.lat,
        lon: finishCoord.lon,
        bearingDeg: finBearing,
        widthM: 50,
        unidirectional: true,
      },
    ],
  };

  return { track, baseSamples, simWaypoints };
}

/**
 * Calcula Força G longitudinal e lateral instantânea a partir de duas amostras GPS sequenciais.
 */
export function computeSampleGForces(
  prev: VelocitySample | null,
  curr: {
    speedKmh: number;
    headingDeg: number | null;
    timestampMs: number;
  }
): { accelLongG: number; accelLatG: number } {
  if (!prev) return { accelLongG: 0, accelLatG: 0 };
  const dtSec = (curr.timestampMs - prev.timestampMs) / 1000;
  if (dtSec < 0.05 || dtSec > 5) return { accelLongG: 0, accelLatG: 0 };

  const v1 = prev.speedKmh / 3.6;
  const v2 = curr.speedKmh / 3.6;
  const rawLongG = (v2 - v1) / dtSec / 9.80665;
  const accelLongG = Number(Math.max(-2.5, Math.min(2.5, rawLongG)).toFixed(2));

  let accelLatG = 0;
  if (prev.headingDeg !== null && curr.headingDeg !== null) {
    let dHdg = ((curr.headingDeg - prev.headingDeg + 540) % 360) - 180;
    if (Math.abs(dHdg) > 120) dHdg = 0;
    const omegaRadPerSec = (dHdg * Math.PI) / 180 / dtSec;
    const vAvg = (v1 + v2) / 2;
    const rawLatG = (vAvg * omegaRadPerSec) / 9.80665;
    accelLatG = Number(Math.max(-2.5, Math.min(2.5, rawLatG)).toFixed(2));
  }

  return { accelLongG, accelLatG };
}

/**
 * Garante que todas as amostras de uma volta tenham accelLongG e accelLatG preenchidos.
 */
export function ensureTraceGForces(samples: VelocitySample[]): VelocitySample[] {
  if (samples.length === 0) return samples;
  return samples.map((s, idx) => {
    if (typeof s.accelLongG === 'number' && typeof s.accelLatG === 'number') {
      return s;
    }
    const prev = idx > 0 ? samples[idx - 1] : null;
    const g = computeSampleGForces(prev, s);
    return {
      ...s,
      accelLongG: typeof s.accelLongG === 'number' ? s.accelLongG : g.accelLongG,
      accelLatG: typeof s.accelLatG === 'number' ? s.accelLatG : g.accelLatG,
    };
  });
}

/**
 * Infere o azimute (0-360°) mais próximo ao longo de um traçado base já gravado/importado.
 */
export function inferNearestBaseTraceBearing(
  lat: number,
  lon: number,
  trace?: VelocitySample[]
): number | null {
  if (!trace || trace.length < 2) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < trace.length; i += 1) {
    const d = haversineMetersVel(lat, lon, trace[i].lat, trace[i].lon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  const p0 = trace[Math.max(0, bestIdx - 1)];
  const p1 = trace[Math.min(trace.length - 1, bestIdx + 2)];
  if (!p0 || !p1 || (p0.lat === p1.lat && p0.lon === p1.lon)) return null;
  return bearingBetweenDeg(p0.lat, p0.lon, p1.lat, p1.lon);
}

/**
 * Se uma pista possui traçado (baseTrace >= 2 pontos) e nenhum Marco cadastrado,
 * gera automaticamente Largada (ponto inicial) e Chegada (ponto final) ou Largada/Chegada no circuito.
 */
export function ensureAutoTrapsFromBaseTrace(track: VelocityTrack): VelocityTrack {
  if (!track.baseTrace || track.baseTrace.length < 2) {
    return track;
  }
  const pts = track.baseTrace;
  const pStart = pts[0];
  const pStartNext = pts[Math.min(3, pts.length - 1)];
  const startBearing =
    pStart.lat === pStartNext.lat && pStart.lon === pStartNext.lon
      ? 0
      : bearingBetweenDeg(pStart.lat, pStart.lon, pStartNext.lat, pStartNext.lon);

  if (track.mode === 'circuit') {
    if (track.traps.some((t) => t.kind === 'start_finish' || t.kind === 'start')) {
      return track;
    }
    return {
      ...track,
      traps: [
        {
          id: `trap_sf_auto_${track.id}`,
          name: 'Largada / Chegada',
          kind: 'start_finish',
          lat: pStart.lat,
          lon: pStart.lon,
          bearingDeg: startBearing,
          widthM: 50,
          unidirectional: true,
        },
        ...track.traps,
      ],
    };
  }

  const hasStart = track.traps.some((t) => t.kind === 'start' || t.kind === 'start_finish');
  const hasFinish = track.traps.some((t) => t.kind === 'finish' || t.kind === 'start_finish');
  if (hasStart && hasFinish) {
    return track;
  }

  const pEnd = pts[pts.length - 1];
  const pEndPrev = pts[Math.max(0, pts.length - 4)];
  const endBearing =
    pEndPrev.lat === pEnd.lat && pEndPrev.lon === pEnd.lon
      ? startBearing
      : bearingBetweenDeg(pEndPrev.lat, pEndPrev.lon, pEnd.lat, pEnd.lon);

  const nextTraps = [...track.traps];
  if (!hasStart) {
    nextTraps.unshift({
      id: `trap_start_auto_${track.id}`,
      name: 'Largada (L)',
      kind: 'start',
      lat: pStart.lat,
      lon: pStart.lon,
      bearingDeg: startBearing,
      widthM: 40,
      unidirectional: true,
    });
  }
  if (!hasFinish) {
    nextTraps.push({
      id: `trap_finish_auto_${track.id}`,
      name: 'Chegada (C)',
      kind: 'finish',
      lat: pEnd.lat,
      lon: pEnd.lon,
      bearingDeg: endBearing,
      widthM: 40,
      unidirectional: true,
    });
  }

  return {
    ...track,
    traps: nextTraps,
  };
}

/**
 * Divide o traçado em setores iguais (ex: P1 a 20%, P2 a 40%, P3 a 60%, P4 a 80%)
 * calculando a posição interpolada e o vetor de direção (linha de corte perpendicular).
 */
export function generateEqualSplitTraps(
  track: VelocityTrack,
  fractions: readonly number[] = [0.2, 0.4, 0.6, 0.8]
): VelocityTrap[] {
  const pts = track.baseTrace;
  if (!pts || pts.length < 2) return [];
  const totalKm = pts[pts.length - 1].distKm;
  if (!Number.isFinite(totalKm) || totalKm <= 0.5) return [];

  const now = Date.now();
  const splits: VelocityTrap[] = [];

  fractions.forEach((frac, idx) => {
    const targetKm = totalKm * frac;
    let segIdx = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
      if (pts[i].distKm <= targetKm && pts[i + 1].distKm >= targetKm) {
        segIdx = i;
        break;
      }
      if (pts[i].distKm <= targetKm) {
        segIdx = i;
      }
    }
    const p0 = pts[segIdx];
    const p1 = pts[Math.min(pts.length - 1, segIdx + 1)];
    const spanKm = Math.max(1e-9, p1.distKm - p0.distKm);
    const t = Math.max(0, Math.min(1, (targetKm - p0.distKm) / spanKm));
    const lat = p0.lat + (p1.lat - p0.lat) * t;
    const lon = p0.lon + (p1.lon - p0.lon) * t;

    let i0 = segIdx;
    let i1 = Math.min(pts.length - 1, segIdx + 1);
    while (i1 < pts.length - 1 && haversineMetersVel(pts[i0].lat, pts[i0].lon, pts[i1].lat, pts[i1].lon) < 5) {
      i1 += 1;
    }
    while (i0 > 0 && haversineMetersVel(pts[i0].lat, pts[i0].lon, pts[i1].lat, pts[i1].lon) < 5) {
      i0 -= 1;
    }
    const bearingDeg =
      i0 !== i1 ? bearingBetweenDeg(pts[i0].lat, pts[i0].lon, pts[i1].lat, pts[i1].lon) : 0;

    const splitNum = idx + 1;
    splits.push({
      id: `trap_split_auto_${splitNum}_${track.id}_${now}`,
      name: `Parcial ${splitNum} (P${splitNum})`,
      kind: 'split',
      lat,
      lon,
      bearingDeg,
      widthM: 40,
      unidirectional: true,
    });
  });

  return splits;
}

/**
 * Converte pontos detectados no KML/GPX (Zona de Público, Rádio, PC, etc.) em parciais P1, P2, P3...
 * ordenadas pela distância acumulada desde a Largada (L) e mantendo o nome original como referência.
 */
export function convertDetectedPointsToSplitTraps(
  track: VelocityTrack,
  points: GeoDetectedSplitPoint[]
): VelocityTrap[] {
  const now = Date.now();
  const sorted = [...points].sort((a, b) => a.distKm - b.distKm);
  return sorted.map((pt, idx) => {
    const pNum = idx + 1;
    const cleanOrig = pt.originalName.trim();
    const alreadyStartsWithP = new RegExp(`^p\\s*0?${pNum}\\b`, 'i').test(cleanOrig);
    const label =
      cleanOrig && !alreadyStartsWithP ? `P${pNum} · ${cleanOrig}` : cleanOrig || `Parcial ${pNum} (P${pNum})`;
    return {
      id: `trap_kml_split_${pNum}_${track.id}_${now}`,
      name: label,
      kind: 'split',
      lat: pt.lat,
      lon: pt.lon,
      bearingDeg: pt.bearingDeg,
      widthM: 40,
      unidirectional: true,
    };
  });
}

/**
 * Reconhece automaticamente o circuito/especial mais próximo medindo EXCLUSIVAMENTE
 * a distância até a linha de Largada (Start / Start-Finish) ou ponto inicial do traçado.
 */
export function autoDetectNearestTrack(
  lat: number,
  lon: number,
  tracks: VelocityTrack[],
  radiusM = 35
): { track: VelocityTrack; distanceM: number } | null {
  let bestTrack: VelocityTrack | null = null;
  let bestDist = Infinity;

  for (const trk of tracks) {
    const startGates = trk.traps.filter(
      (t) => t.kind === 'start' || t.kind === 'start_finish'
    );

    if (startGates.length > 0) {
      for (const gate of startGates) {
        const d = haversineMetersVel(lat, lon, gate.lat, gate.lon);
        if (d <= radiusM && d < bestDist) {
          bestDist = d;
          bestTrack = trk;
        }
      }
    } else if (trk.baseTrace && trk.baseTrace.length > 0) {
      const p0 = trk.baseTrace[0];
      const d = haversineMetersVel(lat, lon, p0.lat, p0.lon);
      if (d <= radiusM && d < bestDist) {
        bestDist = d;
        bestTrack = trk;
      }
    }
  }

  return bestTrack ? { track: bestTrack, distanceM: Math.round(bestDist) } : null;
}

export interface CornerComparisonMetric {
  cornerIndex: number;
  distKm: number;
  lapABrakeStartM: number;
  lapBBrakeStartM: number;
  lapABrakeStartKmh: number;
  lapAApexDistM: number;
  lapBApexDistM: number;
  lapABrakeDistM: number;
  lapBBrakeDistM: number;
  lapAApexKmh: number;
  lapBApexKmh: number;
  lapAExitKmh: number;
  lapBExitKmh: number;
  timeDeltaSec: number;
  brakeShiftM: number;
}

export interface LapComparisonSummary {
  lapANumber: number;
  lapBNumber: number;
  totalDeltaSec: number;
  maxSpeedDeltaKmh: number;
  avgSpeedDeltaKmh: number;
  corners: CornerComparisonMetric[];
}

export function interpolateSampleAtDist(
  samples: VelocitySample[],
  targetDistKm: number
): VelocitySample | null {
  const n = samples.length;
  if (n === 0) return null;
  if (n === 1 || targetDistKm <= samples[0].distKm) return samples[0];
  if (targetDistKm >= samples[n - 1].distKm) return samples[n - 1];

  let lo = 1;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].distKm < targetDistKm) lo = mid + 1;
    else hi = mid;
  }

  const a = samples[lo - 1];
  const b = samples[lo];
  const span = b.distKm - a.distKm;
  const frac = span > 1e-6 ? Math.max(0, Math.min(1, (targetDistKm - a.distKm) / span)) : 0;
  const aLongG = typeof a.accelLongG === 'number' ? a.accelLongG : 0;
  const bLongG = typeof b.accelLongG === 'number' ? b.accelLongG : 0;
  const aLatG = typeof a.accelLatG === 'number' ? a.accelLatG : 0;
  const bLatG = typeof b.accelLatG === 'number' ? b.accelLatG : 0;
  return {
    lat: a.lat + (b.lat - a.lat) * frac,
    lon: a.lon + (b.lon - a.lon) * frac,
    speedKmh: a.speedKmh + (b.speedKmh - a.speedKmh) * frac,
    accuracyM: b.accuracyM,
    headingDeg: b.headingDeg,
    altitudeM:
      a.altitudeM !== null && b.altitudeM !== null
        ? a.altitudeM + (b.altitudeM - a.altitudeM) * frac
        : b.altitudeM,
    timestampMs: Math.round(a.timestampMs + (b.timestampMs - a.timestampMs) * frac),
    distKm: targetDistKm,
    stageElapsedMs: Math.round(
      a.stageElapsedMs + (b.stageElapsedMs - a.stageElapsedMs) * frac
    ),
    accelLongG: Number((aLongG + (bLongG - aLongG) * frac).toFixed(2)),
    accelLatG: Number((aLatG + (bLatG - aLatG) * frac).toFixed(2)),
  };
}

export function interpolateSampleAtElapsedMs(
  samples: VelocitySample[],
  targetElapsedMs: number
): VelocitySample | null {
  const n = samples.length;
  if (n === 0) return null;
  if (n === 1 || targetElapsedMs <= samples[0].stageElapsedMs) return samples[0];
  if (targetElapsedMs >= samples[n - 1].stageElapsedMs) return samples[n - 1];

  let lo = 1;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].stageElapsedMs < targetElapsedMs) lo = mid + 1;
    else hi = mid;
  }

  const a = samples[lo - 1];
  const b = samples[lo];
  const span = b.stageElapsedMs - a.stageElapsedMs;
  const frac =
    span > 1 ? Math.max(0, Math.min(1, (targetElapsedMs - a.stageElapsedMs) / span)) : 0;
  const aLongG = typeof a.accelLongG === 'number' ? a.accelLongG : 0;
  const bLongG = typeof b.accelLongG === 'number' ? b.accelLongG : 0;
  const aLatG = typeof a.accelLatG === 'number' ? a.accelLatG : 0;
  const bLatG = typeof b.accelLatG === 'number' ? b.accelLatG : 0;
  let interpHeading: number | null = b.headingDeg ?? a.headingDeg;
  if (typeof a.headingDeg === 'number' && typeof b.headingDeg === 'number') {
    const deltaH = ((b.headingDeg - a.headingDeg + 540) % 360) - 180;
    interpHeading = Math.round((((a.headingDeg + deltaH * frac) % 360) + 360) % 360);
  }
  return {
    lat: a.lat + (b.lat - a.lat) * frac,
    lon: a.lon + (b.lon - a.lon) * frac,
    speedKmh: a.speedKmh + (b.speedKmh - a.speedKmh) * frac,
    accuracyM: b.accuracyM,
    headingDeg: interpHeading,
    altitudeM:
      a.altitudeM !== null && b.altitudeM !== null
        ? a.altitudeM + (b.altitudeM - a.altitudeM) * frac
        : b.altitudeM,
    timestampMs: Math.round(a.timestampMs + (b.timestampMs - a.timestampMs) * frac),
    distKm: a.distKm + (b.distKm - a.distKm) * frac,
    stageElapsedMs: Math.round(targetElapsedMs),
    accelLongG: Number((aLongG + (bLongG - aLongG) * frac).toFixed(2)),
    accelLatG: Number((aLatG + (bLatG - aLatG) * frac).toFixed(2)),
  };
}

function findBrakingStartKm(samples: VelocitySample[], apexIdx: number): { distKm: number; speedKmh: number } {
  const apexDist = samples[apexIdx].distKm;
  for (let i = apexIdx; i >= 1; i -= 1) {
    const prev = samples[i - 1];
    const curr = samples[i];
    if (prev.speedKmh <= curr.speedKmh && apexDist - curr.distKm > 0.015) {
      return { distKm: curr.distKm, speedKmh: curr.speedKmh };
    }
    if (apexDist - curr.distKm > 0.25) {
      return { distKm: curr.distKm, speedKmh: curr.speedKmh };
    }
  }
  const first = samples[0];
  return { distKm: first?.distKm ?? apexDist, speedKmh: first?.speedKmh ?? samples[apexIdx].speedKmh };
}

/**
 * Compara duas voltas (lapA vs referência lapB) detectando curvas/frenagens reais na telemetria GPS.
 */
export function computeLapComparisonSummary(
  lapA: VelocityRun,
  lapB: VelocityRun
): LapComparisonSummary {
  const refSamples = ensureTraceGForces(lapB.samples);
  const tgtSamples = ensureTraceGForces(lapA.samples);

  const corners: CornerComparisonMetric[] = [];
  if (refSamples.length >= 4 && tgtSamples.length >= 4) {
    const apexIndices: number[] = [];
    for (let i = 1; i < refSamples.length - 1; i += 1) {
      const prev = refSamples[i - 1].speedKmh;
      const curr = refSamples[i].speedKmh;
      const next = refSamples[i + 1].speedKmh;
      if (curr <= prev && curr < next && curr < 130) {
        const lastIdx = apexIndices[apexIndices.length - 1];
        if (
          lastIdx === undefined ||
          refSamples[i].distKm - refSamples[lastIdx].distKm >= 0.1
        ) {
          apexIndices.push(i);
        }
      }
    }

    apexIndices.slice(0, 8).forEach((refApexIdx, idx) => {
      const refApex = refSamples[refApexIdx];
      const refBrake = findBrakingStartKm(refSamples, refApexIdx);
      const refExitSample =
        interpolateSampleAtDist(refSamples, refApex.distKm + 0.06) ??
        refSamples[Math.min(refSamples.length - 1, refApexIdx + 1)];

      let tgtApexIdx = 0;
      let bestDistDiff = Infinity;
      for (let j = 0; j < tgtSamples.length; j += 1) {
        const diff = Math.abs(tgtSamples[j].distKm - refApex.distKm);
        if (diff < bestDistDiff) {
          bestDistDiff = diff;
          tgtApexIdx = j;
        }
      }
      const winStart = Math.max(0, tgtApexIdx - 2);
      const winEnd = Math.min(tgtSamples.length - 1, tgtApexIdx + 2);
      let minIdx = tgtApexIdx;
      for (let j = winStart; j <= winEnd; j += 1) {
        if (tgtSamples[j].speedKmh < tgtSamples[minIdx].speedKmh) minIdx = j;
      }

      const tgtApex = tgtSamples[minIdx];
      const tgtBrake = findBrakingStartKm(tgtSamples, minIdx);
      const tgtExitSample =
        interpolateSampleAtDist(tgtSamples, tgtApex.distKm + 0.06) ??
        tgtSamples[Math.min(tgtSamples.length - 1, minIdx + 1)];

      const entryRef = interpolateSampleAtDist(refSamples, Math.max(0, refApex.distKm - 0.08));
      const entryTgt = interpolateSampleAtDist(tgtSamples, Math.max(0, tgtApex.distKm - 0.08));
      const sectorDurRefMs =
        entryRef && refExitSample
          ? refExitSample.stageElapsedMs - entryRef.stageElapsedMs
          : 0;
      const sectorDurTgtMs =
        entryTgt && tgtExitSample
          ? tgtExitSample.stageElapsedMs - entryTgt.stageElapsedMs
          : 0;

      corners.push({
        cornerIndex: idx + 1,
        distKm: Number(refApex.distKm.toFixed(2)),
        lapABrakeStartM: Math.round(tgtBrake.distKm * 1000),
        lapBBrakeStartM: Math.round(refBrake.distKm * 1000),
        lapABrakeStartKmh: Math.round(tgtBrake.speedKmh),
        lapAApexDistM: Math.round(tgtApex.distKm * 1000),
        lapBApexDistM: Math.round(refApex.distKm * 1000),
        lapABrakeDistM: Math.round((tgtApex.distKm - tgtBrake.distKm) * 1000),
        lapBBrakeDistM: Math.round((refApex.distKm - refBrake.distKm) * 1000),
        lapAApexKmh: Math.round(tgtApex.speedKmh),
        lapBApexKmh: Math.round(refApex.speedKmh),
        lapAExitKmh: Math.round(tgtExitSample.speedKmh),
        lapBExitKmh: Math.round(refExitSample.speedKmh),
        timeDeltaSec: Number(((sectorDurTgtMs - sectorDurRefMs) / 1000).toFixed(2)),
        brakeShiftM: Math.round((tgtBrake.distKm - refBrake.distKm) * 1000),
      });
    });
  }

  return {
    lapANumber: lapA.runNumber,
    lapBNumber: lapB.runNumber,
    totalDeltaSec: Number(((lapA.totalMs - lapB.totalMs) / 1000).toFixed(2)),
    maxSpeedDeltaKmh: Math.round(lapA.maxSpeedKmh - lapB.maxSpeedKmh),
    avgSpeedDeltaKmh: Math.round(
      computeSafeAverageSpeedKmh({
        distanceKm: lapA.distanceKm,
        totalMs: lapA.totalMs,
        maxSpeedKmh: lapA.maxSpeedKmh,
        samples: lapA.samples,
        storedAvgSpeedKmh: lapA.avgSpeedKmh,
      }) -
        computeSafeAverageSpeedKmh({
          distanceKm: lapB.distanceKm,
          totalMs: lapB.totalMs,
          maxSpeedKmh: lapB.maxSpeedKmh,
          samples: lapB.samples,
          storedAvgSpeedKmh: lapB.avgSpeedKmh,
        })
    ),
    corners,
  };
}

export function computeSafeAverageSpeedKmh(params: {
  distanceKm?: number | null;
  totalMs?: number | null;
  maxSpeedKmh?: number | null;
  samples?: Array<{ speedKmh?: number | null }> | null;
  storedAvgSpeedKmh?: number | null;
}): number {
  const samples = Array.isArray(params.samples) ? params.samples : [];
  const validSpeeds = samples
    .map((s) => s.speedKmh)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

  const sampleMax = validSpeeds.length > 0 ? Math.max(...validSpeeds) : 0;
  const effectiveMax = Math.max(
    typeof params.maxSpeedKmh === 'number' && Number.isFinite(params.maxSpeedKmh)
      ? Math.round(params.maxSpeedKmh)
      : 0,
    Math.round(sampleMax)
  );

  const distKm =
    typeof params.distanceKm === 'number' &&
    Number.isFinite(params.distanceKm) &&
    params.distanceKm > 0
      ? params.distanceKm
      : 0;
  const elapsedHours =
    typeof params.totalMs === 'number' && Number.isFinite(params.totalMs) && params.totalMs > 0
      ? params.totalMs / 3600000
      : 0;

  const distBasedAvg = distKm > 0 && elapsedHours > 0 ? distKm / elapsedHours : 0;
  const sampleMeanAvg =
    validSpeeds.length > 0
      ? validSpeeds.reduce((sum, v) => sum + v, 0) / validSpeeds.length
      : 0;
  const storedAvg =
    typeof params.storedAvgSpeedKmh === 'number' &&
    Number.isFinite(params.storedAvgSpeedKmh) &&
    params.storedAvgSpeedKmh > 0
      ? params.storedAvgSpeedKmh
      : 0;

  let candidate = 0;
  if (distBasedAvg > 0 && (effectiveMax <= 0 || distBasedAvg <= effectiveMax)) {
    candidate = Math.round(distBasedAvg);
  } else if (sampleMeanAvg > 0 && (effectiveMax <= 0 || sampleMeanAvg <= effectiveMax)) {
    candidate = Math.round(sampleMeanAvg);
  } else if (storedAvg > 0 && (effectiveMax <= 0 || storedAvg <= effectiveMax)) {
    candidate = Math.round(storedAvg);
  } else if (distBasedAvg > 0) {
    candidate = Math.round(distBasedAvg);
  } else if (sampleMeanAvg > 0) {
    candidate = Math.round(sampleMeanAvg);
  } else {
    candidate = Math.round(storedAvg);
  }

  if (effectiveMax > 0) {
    return Math.max(0, Math.min(effectiveMax, candidate));
  }
  return Math.max(0, candidate);
}

export interface TrackSectorDef {
  index: number;
  key: string;
  label: string;
  shortLabel: string;
  fromDistKm: number;
  toDistKm: number;
  fromTrapId?: string;
  toTrapId?: string;
  isTrapBased: boolean;
}

export interface SectorRunMetrics {
  sectorIndex: number;
  label: string;
  shortLabel: string;
  durationMs: number | null;
  maxSpeedKmh: number | null;
  minSpeedKmh: number | null;
  avgSpeedKmh: number | null;
  exitSpeedKmh: number | null;
  peakBrakeG: number | null;
  peakAccelG: number | null;
  fromDistKm: number;
  toDistKm: number;
}

export interface SectorComparisonRow {
  index: number;
  label: string;
  shortLabel: string;
  fromDistM: number;
  toDistM: number;
  isTrapBased: boolean;
  lapA: SectorRunMetrics;
  lapB: SectorRunMetrics;
  timeDeltaSec: number | null;
  maxSpeedDeltaKmh: number | null;
  minSpeedDeltaKmh: number | null;
  avgSpeedDeltaKmh: number | null;
  exitSpeedDeltaKmh: number | null;
}

export interface MultiLapSectorEntry {
  slot: 1 | 2 | 3;
  runId: string;
  runNumber: number;
  metrics: SectorRunMetrics;
  timeDeltaSec: number | null;
  maxSpeedDeltaKmh: number | null;
  minSpeedDeltaKmh: number | null;
  avgSpeedDeltaKmh: number | null;
  exitSpeedDeltaKmh: number | null;
}

export interface MultiLapSectorRow {
  index: number;
  label: string;
  shortLabel: string;
  fromDistM: number;
  toDistM: number;
  isTrapBased: boolean;
  entries: MultiLapSectorEntry[];
}

export interface LiveSectorCardStatus {
  index: number;
  shortLabel: string;
  label: string;
  status: 'completed' | 'active' | 'future';
  currentMaxKmh: number | null;
  refMaxKmh: number | null;
  deltaKmh: number | null;
}

function findNearestTraceDistKm(trace: VelocitySample[], lat: number, lon: number): number | null {
  const n = trace.length;
  if (n === 0) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  const stride = n > 120 ? Math.max(1, Math.floor(n / 60)) : 1;
  for (let i = 0; i < n; i += stride) {
    const d = haversineMetersVel(lat, lon, trace[i].lat, trace[i].lon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  if (stride > 1) {
    const lo = Math.max(0, bestIdx - stride);
    const hi = Math.min(n - 1, bestIdx + stride);
    for (let i = lo; i <= hi; i += 1) {
      const d = haversineMetersVel(lat, lon, trace[i].lat, trace[i].lon);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
  }
  return trace[bestIdx].distKm;
}

/**
 * Divide a pista pelos marcos (traps) intermediários cadastrados
 * ou automaticamente em 4 trechos iguais de distância caso não haja parciais.
 */
export function buildTrackSectors(
  track: VelocityTrack | null,
  referenceRuns: VelocityRun[] = [],
  fallbackDistKm = 0
): TrackSectorDef[] {
  const maxRunDist = referenceRuns.reduce((acc, r) => {
    const lastSampleDist =
      r.samples.length > 0 ? r.samples[r.samples.length - 1].distKm : 0;
    return Math.max(acc, r.distanceKm || 0, lastSampleDist);
  }, 0);

  const totalDistKm = Math.max(
    0.2,
    fallbackDistKm,
    track?.referenceDistanceKm || 0,
    maxRunDist
  );

  if (track) {
    const ordered = getOrderedTrackTraps(track);
    const startTrap = ordered.find(
      (t) => t.kind === 'start' || t.kind === 'start_finish'
    );
    const splits = ordered.filter((t) => t.kind === 'split');
    const finishTrap =
      ordered.find((t) => t.kind === 'finish') ??
      (startTrap?.kind === 'start_finish' ? startTrap : undefined);

    if (startTrap && splits.length > 0 && finishTrap) {
      const checkpoints = [...splits, finishTrap];
      const trace =
        referenceRuns.find((r) => r.samples.length >= 2)?.samples ??
        track.baseTrace ??
        [];

      const resolveTrapDist = (trap: VelocityTrap, isFinal: boolean): number => {
        if (isFinal) return totalDistKm;
        for (const run of referenceRuns) {
          const tMs = run.splitTimesMs[trap.id];
          if (typeof tMs === 'number' && tMs > 0 && run.samples.length >= 2) {
            const s = interpolateSampleAtElapsedMs(run.samples, tMs);
            if (s && s.distKm > 0) return s.distKm;
          }
        }
        const nearDist = findNearestTraceDistKm(trace, trap.lat, trap.lon);
        if (nearDist !== null && nearDist > 0 && nearDist < totalDistKm) {
          return nearDist;
        }
        return 0;
      };

      const rawBoundaries: number[] = [0];
      checkpoints.forEach((cp, idx) => {
        const isFinal = idx === checkpoints.length - 1;
        let d = resolveTrapDist(cp, isFinal);
        const prevD = rawBoundaries[rawBoundaries.length - 1];
        if (!isFinal && (d <= prevD + 0.02 || d >= totalDistKm - 0.02)) {
          d = ((idx + 1) / checkpoints.length) * totalDistKm;
        }
        rawBoundaries.push(isFinal ? totalDistKm : Math.max(prevD + 0.01, Math.min(totalDistKm - 0.01, d)));
      });

      let prevTrapId = startTrap.id;
      return checkpoints.map((cp, idx) => {
        const isFinal = idx === checkpoints.length - 1;
        const fromDistKm = rawBoundaries[idx];
        const toDistKm = rawBoundaries[idx + 1];
        const sectorDef: TrackSectorDef = {
          index: idx + 1,
          key: `trap_sec_${idx + 1}_${cp.id}`,
          label: `Setor ${idx + 1}`,
          shortLabel: `S${idx + 1}`,
          fromDistKm,
          toDistKm,
          fromTrapId: prevTrapId,
          toTrapId: isFinal ? finishTrap.id : cp.id,
          isTrapBased: true,
        };
        prevTrapId = cp.id;
        return sectorDef;
      });
    }
  }

  // Fallback automático em 4 trechos iguais de distância
  const sectorCount = 4;
  return Array.from({ length: sectorCount }, (_, idx) => {
    const fromDistKm = (idx / sectorCount) * totalDistKm;
    const toDistKm = ((idx + 1) / sectorCount) * totalDistKm;
    return {
      index: idx + 1,
      key: `auto_sec_${idx + 1}`,
      label: `Setor ${idx + 1}`,
      shortLabel: `S${idx + 1}`,
      fromDistKm,
      toDistKm,
      isTrapBased: false,
    };
  });
}

export function computeRunSectorMetrics(
  run: VelocityRun,
  sectors: TrackSectorDef[]
): SectorRunMetrics[] {
  const samples = ensureTraceGForces(run.samples);
  const runEndDistKm =
    samples.length > 0 ? samples[samples.length - 1].distKm : run.distanceKm;

  return sectors.map((sec, idx) => {
    const isLast = idx === sectors.length - 1;
    let startElapsedMs: number | null = null;
    let endElapsedMs: number | null = null;

    if (sec.isTrapBased && sec.fromTrapId && sec.toTrapId) {
      const fromT =
        idx === 0
          ? 0
          : typeof run.splitTimesMs[sec.fromTrapId] === 'number'
            ? run.splitTimesMs[sec.fromTrapId]
            : null;
      const toT = isLast
        ? run.splitTimesMs[sec.toTrapId] ?? run.totalMs
        : typeof run.splitTimesMs[sec.toTrapId] === 'number'
          ? run.splitTimesMs[sec.toTrapId]
          : null;
      if (fromT !== null && toT !== null && toT > fromT) {
        startElapsedMs = fromT;
        endElapsedMs = toT;
      }
    }

    if (samples.length < 2) {
      return {
        sectorIndex: sec.index,
        label: sec.label,
        shortLabel: sec.shortLabel,
        durationMs:
          startElapsedMs !== null && endElapsedMs !== null
            ? endElapsedMs - startElapsedMs
            : null,
        maxSpeedKmh: null,
        minSpeedKmh: null,
        avgSpeedKmh: null,
        exitSpeedKmh: null,
        peakBrakeG: null,
        peakAccelG: null,
        fromDistKm: sec.fromDistKm,
        toDistKm: sec.toDistKm,
      };
    }

    const startSample =
      startElapsedMs !== null
        ? interpolateSampleAtElapsedMs(samples, startElapsedMs)
        : interpolateSampleAtDist(samples, Math.min(runEndDistKm, sec.fromDistKm));
    const endSample =
      endElapsedMs !== null
        ? interpolateSampleAtElapsedMs(samples, endElapsedMs)
        : interpolateSampleAtDist(
            samples,
            isLast ? runEndDistKm : Math.min(runEndDistKm, sec.toDistKm)
          );

    if (!startSample || !endSample) {
      return {
        sectorIndex: sec.index,
        label: sec.label,
        shortLabel: sec.shortLabel,
        durationMs: null,
        maxSpeedKmh: null,
        minSpeedKmh: null,
        avgSpeedKmh: null,
        exitSpeedKmh: null,
        peakBrakeG: null,
        peakAccelG: null,
        fromDistKm: sec.fromDistKm,
        toDistKm: sec.toDistKm,
      };
    }

    const sStartMs = startElapsedMs ?? startSample.stageElapsedMs;
    const sEndMs = endElapsedMs ?? endSample.stageElapsedMs;
    const durationMs = sEndMs > sStartMs ? Math.round(sEndMs - sStartMs) : null;

    const inside = samples.filter(
      (s) => s.stageElapsedMs >= sStartMs && s.stageElapsedMs <= sEndMs
    );
    const pool = [startSample, ...inside, endSample];

    const maxSpeedKmh = Math.round(
      pool.reduce((m, s) => Math.max(m, s.speedKmh || 0), 0)
    );
    const minSpeedKmh = Math.round(
      pool.reduce((m, s) => Math.min(m, Number.isFinite(s.speedKmh) ? s.speedKmh : m), Infinity)
    );

    const longGs = pool.map((s) => (typeof s.accelLongG === 'number' ? s.accelLongG : 0));
    const peakBrakeG = Number(Math.min(0, ...longGs).toFixed(2));
    const peakAccelG = Number(Math.max(0, ...longGs).toFixed(2));

    const spanDistKm = Math.max(0, endSample.distKm - startSample.distKm);
    const avgSpeedKmh = computeSafeAverageSpeedKmh({
      distanceKm: spanDistKm > 0.005 ? spanDistKm : 0,
      totalMs: durationMs,
      maxSpeedKmh,
      samples: pool,
    });

    const exitSpeedKmh = Math.round(endSample.speedKmh || 0);

    return {
      sectorIndex: sec.index,
      label: sec.label,
      shortLabel: sec.shortLabel,
      durationMs,
      maxSpeedKmh,
      minSpeedKmh: Number.isFinite(minSpeedKmh) ? minSpeedKmh : null,
      avgSpeedKmh,
      exitSpeedKmh,
      peakBrakeG,
      peakAccelG,
      fromDistKm: startSample.distKm,
      toDistKm: endSample.distKm,
    };
  });
}

export function computeSectorComparisonRows(
  track: VelocityTrack | null,
  lapA: VelocityRun,
  lapB: VelocityRun
): { sectors: TrackSectorDef[]; rows: SectorComparisonRow[] } {
  const sectors = buildTrackSectors(
    track,
    [lapA, lapB],
    Math.max(lapA.distanceKm || 0, lapB.distanceKm || 0)
  );
  const metricsA = computeRunSectorMetrics(lapA, sectors);
  const metricsB = computeRunSectorMetrics(lapB, sectors);

  const rows: SectorComparisonRow[] = sectors.map((sec, idx) => {
    const a = metricsA[idx];
    const b = metricsB[idx];
    const timeDeltaSec =
      a.durationMs !== null && b.durationMs !== null
        ? Number(((a.durationMs - b.durationMs) / 1000).toFixed(2))
        : null;
    const maxSpeedDeltaKmh =
      a.maxSpeedKmh !== null && b.maxSpeedKmh !== null
        ? Math.round(a.maxSpeedKmh - b.maxSpeedKmh)
        : null;
    const minSpeedDeltaKmh =
      a.minSpeedKmh !== null && b.minSpeedKmh !== null
        ? Math.round(a.minSpeedKmh - b.minSpeedKmh)
        : null;
    const avgSpeedDeltaKmh =
      a.avgSpeedKmh !== null && b.avgSpeedKmh !== null
        ? Math.round(a.avgSpeedKmh - b.avgSpeedKmh)
        : null;
    const exitSpeedDeltaKmh =
      a.exitSpeedKmh !== null && b.exitSpeedKmh !== null
        ? Math.round(a.exitSpeedKmh - b.exitSpeedKmh)
        : null;

    return {
      index: sec.index,
      label: sec.label,
      shortLabel: sec.shortLabel,
      fromDistM: Math.round(sec.fromDistKm * 1000),
      toDistM: Math.round(sec.toDistKm * 1000),
      isTrapBased: sec.isTrapBased,
      lapA: a,
      lapB: b,
      timeDeltaSec,
      maxSpeedDeltaKmh,
      minSpeedDeltaKmh,
      avgSpeedDeltaKmh,
      exitSpeedDeltaKmh,
    };
  });

  return { sectors, rows };
}

export function computeMultiLapSectorComparison(
  track: VelocityTrack | null,
  laps: Array<{ slot: 1 | 2 | 3; run: VelocityRun }>
): { sectors: TrackSectorDef[]; rows: MultiLapSectorRow[] } {
  if (laps.length === 0) return { sectors: [], rows: [] };
  const runsList = laps.map((l) => l.run);
  const maxDistKm = runsList.reduce((m, r) => Math.max(m, r.distanceKm || 0), 0);
  const sectors = buildTrackSectors(track, runsList, maxDistKm);
  const metricsBySlot = laps.map((l) => ({
    slot: l.slot,
    run: l.run,
    metrics: computeRunSectorMetrics(l.run, sectors),
  }));

  const refSlot = metricsBySlot[0];
  const rows: MultiLapSectorRow[] = sectors.map((sec, idx) => {
    const refMetrics = refSlot.metrics[idx];
    const entries: MultiLapSectorEntry[] = metricsBySlot.map((item, itemIdx) => {
      const m = item.metrics[idx];
      const isRef = itemIdx === 0;
      const timeDeltaSec =
        !isRef && m.durationMs !== null && refMetrics.durationMs !== null
          ? Number(((m.durationMs - refMetrics.durationMs) / 1000).toFixed(2))
          : null;
      const maxSpeedDeltaKmh =
        !isRef && m.maxSpeedKmh !== null && refMetrics.maxSpeedKmh !== null
          ? Math.round(m.maxSpeedKmh - refMetrics.maxSpeedKmh)
          : null;
      const minSpeedDeltaKmh =
        !isRef && m.minSpeedKmh !== null && refMetrics.minSpeedKmh !== null
          ? Math.round(m.minSpeedKmh - refMetrics.minSpeedKmh)
          : null;
      const avgSpeedDeltaKmh =
        !isRef && m.avgSpeedKmh !== null && refMetrics.avgSpeedKmh !== null
          ? Math.round(m.avgSpeedKmh - refMetrics.avgSpeedKmh)
          : null;
      const exitSpeedDeltaKmh =
        !isRef && m.exitSpeedKmh !== null && refMetrics.exitSpeedKmh !== null
          ? Math.round(m.exitSpeedKmh - refMetrics.exitSpeedKmh)
          : null;

      return {
        slot: item.slot,
        runId: item.run.id,
        runNumber: item.run.runNumber,
        metrics: m,
        timeDeltaSec,
        maxSpeedDeltaKmh,
        minSpeedDeltaKmh,
        avgSpeedDeltaKmh,
        exitSpeedDeltaKmh,
      };
    });

    return {
      index: sec.index,
      label: sec.label,
      shortLabel: sec.shortLabel,
      fromDistM: Math.round(sec.fromDistKm * 1000),
      toDistM: Math.round(sec.toDistKm * 1000),
      isTrapBased: sec.isTrapBased,
      entries,
    };
  });

  return { sectors, rows };
}

export function computeLiveSectorCards(params: {
  track: VelocityTrack | null;
  bestRun: VelocityRun | null;
  stageState: 'idle' | 'armed' | 'running' | 'finished';
  totalDistKm: number;
  liveSamples: VelocitySample[];
  currentSplitTimesMs: Record<string, number>;
  currentSpeedKmh: number;
}): LiveSectorCardStatus[] {
  const {
    track,
    bestRun,
    stageState,
    totalDistKm,
    liveSamples,
    currentSplitTimesMs,
    currentSpeedKmh,
  } = params;

  const sectors = buildTrackSectors(
    track,
    bestRun ? [bestRun] : [],
    Math.max(totalDistKm, bestRun?.distanceKm || 0, track?.referenceDistanceKm || 0)
  );
  const bestMetrics = bestRun ? computeRunSectorMetrics(bestRun, sectors) : [];

  let activeIdx = -1;
  if (stageState === 'running') {
    if (sectors.some((s) => s.isTrapBased)) {
      activeIdx = sectors.findIndex(
        (s, idx) =>
          idx === sectors.length - 1 ||
          !s.toTrapId ||
          currentSplitTimesMs[s.toTrapId] === undefined
      );
    } else {
      activeIdx = sectors.findIndex(
        (s, idx) => idx === sectors.length - 1 || totalDistKm < s.toDistKm
      );
    }
    if (activeIdx < 0) activeIdx = sectors.length - 1;
  }

  return sectors.map((sec, idx) => {
    const refMaxKmh = bestMetrics[idx]?.maxSpeedKmh ?? null;

    if (stageState === 'idle' || stageState === 'armed') {
      return {
        index: sec.index,
        shortLabel: sec.shortLabel,
        label: sec.label,
        status: 'future',
        currentMaxKmh: null,
        refMaxKmh,
        deltaKmh: null,
      };
    }

    const isCompleted =
      stageState === 'finished' || (stageState === 'running' && idx < activeIdx);
    const isActive = stageState === 'running' && idx === activeIdx;

    if (!isCompleted && !isActive) {
      return {
        index: sec.index,
        shortLabel: sec.shortLabel,
        label: sec.label,
        status: 'future',
        currentMaxKmh: null,
        refMaxKmh,
        deltaKmh: null,
      };
    }

    let sectorSamples: VelocitySample[] = [];
    if (sec.isTrapBased) {
      const startMs =
        idx === 0
          ? 0
          : sec.fromTrapId && typeof currentSplitTimesMs[sec.fromTrapId] === 'number'
            ? currentSplitTimesMs[sec.fromTrapId]
            : 0;
      const endMs =
        sec.toTrapId && typeof currentSplitTimesMs[sec.toTrapId] === 'number'
          ? currentSplitTimesMs[sec.toTrapId]
          : Infinity;
      sectorSamples = liveSamples.filter(
        (s) => s.stageElapsedMs >= startMs && s.stageElapsedMs <= endMs
      );
    } else {
      sectorSamples = liveSamples.filter(
        (s) => s.distKm >= sec.fromDistKm && (idx === sectors.length - 1 || s.distKm <= sec.toDistKm)
      );
    }

    let peak = sectorSamples.reduce((m, s) => Math.max(m, s.speedKmh || 0), 0);
    if (isActive) {
      peak = Math.max(peak, currentSpeedKmh);
    }
    const currentMaxKmh =
      sectorSamples.length > 0 || isActive ? Math.round(peak) : null;
    const deltaKmh =
      currentMaxKmh !== null && refMaxKmh !== null
        ? Math.round(currentMaxKmh - refMaxKmh)
        : null;

    return {
      index: sec.index,
      shortLabel: sec.shortLabel,
      label: sec.label,
      status: isActive ? 'active' : 'completed',
      currentMaxKmh,
      refMaxKmh,
      deltaKmh,
    };
  });
}

export interface TelemetryCriticalPoint {
  type: 'TOP' | 'BRK' | 'APEX';
  distM: number;
  speedKmh: number;
  longG: number;
}

/**
 * Detecta automaticamente os pontos críticos de telemetria sobre a curva:
 * - TOP: pico de velocidade máxima
 * - BRK: início de frenagem forte (accelLongG < -0.35G)
 * - APEX: menor velocidade no fundo de cada curva
 */
export function detectTelemetryCriticalPoints(
  rawSamples: VelocitySample[]
): TelemetryCriticalPoint[] {
  const samples = ensureTraceGForces(rawSamples);
  if (samples.length < 4) return [];

  const totalDistM = Math.max(100, samples[samples.length - 1].distKm * 1000);
  const minSpacingM = Math.max(70, totalDistM * 0.08);
  const points: TelemetryCriticalPoint[] = [];

  // 1. TOP SPEED
  let topIdx = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if ((samples[i].speedKmh || 0) > (samples[topIdx].speedKmh || 0)) {
      topIdx = i;
    }
  }
  const topSample = samples[topIdx];
  if ((topSample.speedKmh || 0) >= 20) {
    points.push({
      type: 'TOP',
      distM: Math.round(topSample.distKm * 1000),
      speedKmh: Math.round(topSample.speedKmh),
      longG: Number((topSample.accelLongG ?? 0).toFixed(2)),
    });
  }

  // 2. BRK (Strong Braking Onset: accelLongG < -0.35G)
  const brkCandidates: Array<{ distM: number; speedKmh: number; longG: number; severity: number }> = [];
  for (let i = 1; i < samples.length; i += 1) {
    const prevG = samples[i - 1].accelLongG ?? 0;
    const currG = samples[i].accelLongG ?? 0;
    if (currG < -0.35 && prevG >= -0.35) {
      // Scan forward slightly for peak deceleration within this braking zone
      let minG = currG;
      for (let k = i; k < Math.min(samples.length, i + 6); k += 1) {
        const g = samples[k].accelLongG ?? 0;
        if (g >= -0.15) break;
        if (g < minG) minG = g;
      }
      brkCandidates.push({
        distM: Math.round(samples[i].distKm * 1000),
        speedKmh: Math.round(samples[i].speedKmh),
        longG: Number(minG.toFixed(2)),
        severity: Math.abs(minG),
      });
    }
  }

  const chosenBrk: TelemetryCriticalPoint[] = [];
  for (const cand of brkCandidates.sort((a, b) => b.severity - a.severity)) {
    if (chosenBrk.length >= 5) break;
    const tooClose =
      chosenBrk.some((p) => Math.abs(p.distM - cand.distM) < minSpacingM) ||
      points.some((p) => p.type === 'TOP' && Math.abs(p.distM - cand.distM) < totalDistM * 0.035);
    if (!tooClose) {
      chosenBrk.push({
        type: 'BRK',
        distM: cand.distM,
        speedKmh: cand.speedKmh,
        longG: cand.longG,
      });
    }
  }
  points.push(...chosenBrk);

  // 3. APEX (Local curve speed minima after noticeable deceleration)
  const apexCandidates: Array<{ distM: number; speedKmh: number; longG: number; drop: number }> = [];
  for (let i = 2; i < samples.length - 2; i += 1) {
    const curr = samples[i].speedKmh || 0;
    const prev = samples[i - 1].speedKmh || 0;
    const next = samples[i + 1].speedKmh || 0;
    if (curr <= prev && curr < next && curr >= 8) {
      let localMaxBefore = curr;
      for (let b = Math.max(0, i - 12); b < i; b += 1) {
        localMaxBefore = Math.max(localMaxBefore, samples[b].speedKmh || 0);
      }
      const drop = localMaxBefore - curr;
      if (drop >= 10) {
        apexCandidates.push({
          distM: Math.round(samples[i].distKm * 1000),
          speedKmh: Math.round(curr),
          longG: Number((samples[i].accelLongG ?? 0).toFixed(2)),
          drop,
        });
      }
    }
  }

  const chosenApex: TelemetryCriticalPoint[] = [];
  for (const cand of apexCandidates.sort((a, b) => b.drop - a.drop)) {
    if (chosenApex.length >= 5) break;
    const tooClose =
      chosenApex.some((p) => Math.abs(p.distM - cand.distM) < minSpacingM) ||
      points.some((p) => Math.abs(p.distM - cand.distM) < totalDistM * 0.03);
    if (!tooClose) {
      chosenApex.push({
        type: 'APEX',
        distM: cand.distM,
        speedKmh: cand.speedKmh,
        longG: cand.longG,
      });
    }
  }
  points.push(...chosenApex);

  return points.sort((a, b) => a.distM - b.distM);
}

export interface LapDeltaSample {
  distM: number;
  timeDeltaSec: number; // < 0 = ganho (mais rápido), > 0 = atraso (mais lento)
  speedDeltaKmh: number;
}

export function computeLapDeltaSeries(
  refSamples: VelocitySample[],
  targetSamples: VelocitySample[],
  stepCount = 130
): LapDeltaSample[] {
  if (refSamples.length < 2 || targetSamples.length < 2) return [];
  const refMaxKm = refSamples[refSamples.length - 1].distKm;
  const tgtMaxKm = targetSamples[targetSamples.length - 1].distKm;
  const commonMaxKm = Math.min(refMaxKm, tgtMaxKm);
  if (commonMaxKm <= 0.02) return [];

  const out: LapDeltaSample[] = [];
  for (let i = 0; i <= stepCount; i += 1) {
    const dKm = (i / stepCount) * commonMaxKm;
    const sRef = interpolateSampleAtDist(refSamples, dKm);
    const sTgt = interpolateSampleAtDist(targetSamples, dKm);
    if (!sRef || !sTgt) continue;
    out.push({
      distM: Math.round(dKm * 1000),
      timeDeltaSec: Number(((sTgt.stageElapsedMs - sRef.stageElapsedMs) / 1000).toFixed(2)),
      speedDeltaKmh: Math.round(sTgt.speedKmh - sRef.speedKmh),
    });
  }
  return out;
}

export interface LapTelemetrySummaryCard {
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  bestAdvantageSec: number | null;
  worstDelaySec: number | null;
  accelPct: number;
  brakePct: number;
}

export function computeLapTelemetrySummary(
  run: VelocityRun,
  deltaSeries?: LapDeltaSample[]
): LapTelemetrySummaryCard {
  const samples = ensureTraceGForces(run.samples);
  let totalTimeMs = 0;
  let accelTimeMs = 0;
  let brakeTimeMs = 0;

  for (let i = 1; i < samples.length; i += 1) {
    const dt = Math.max(10, samples[i].stageElapsedMs - samples[i - 1].stageElapsedMs);
    const g = samples[i].accelLongG ?? 0;
    totalTimeMs += dt;
    if (g > 0.05) accelTimeMs += dt;
    else if (g < -0.05) brakeTimeMs += dt;
  }

  const accelPct = totalTimeMs > 0 ? Math.round((accelTimeMs / totalTimeMs) * 100) : 0;
  const brakePct = totalTimeMs > 0 ? Math.round((brakeTimeMs / totalTimeMs) * 100) : 0;

  let bestAdvantageSec: number | null = null;
  let worstDelaySec: number | null = null;
  if (deltaSeries && deltaSeries.length > 0) {
    let minD = 0;
    let maxD = 0;
    for (const pt of deltaSeries) {
      if (pt.timeDeltaSec < minD) minD = pt.timeDeltaSec;
      if (pt.timeDeltaSec > maxD) maxD = pt.timeDeltaSec;
    }
    bestAdvantageSec = Number(minD.toFixed(2));
    worstDelaySec = Number(maxD.toFixed(2));
  }

  const maxSpeedKmh = Math.max(
    run.maxSpeedKmh > 0 ? Math.round(run.maxSpeedKmh) : 0,
    Math.round(samples.reduce((m, s) => Math.max(m, s.speedKmh || 0), 0))
  );
  const avgSpeedKmh = computeSafeAverageSpeedKmh({
    distanceKm: run.distanceKm,
    totalMs: run.totalMs,
    maxSpeedKmh,
    samples,
    storedAvgSpeedKmh: run.avgSpeedKmh,
  });

  return {
    maxSpeedKmh,
    avgSpeedKmh,
    bestAdvantageSec,
    worstDelaySec,
    accelPct,
    brakePct,
  };
}

export interface BrakingPointOffset {
  refBrakeM: number;
  cmpBrakeM: number;
  offsetM: number; // > 0 = freou mais tarde; < 0 = freou antes
}

function extractBrakingOnsetsM(rawSamples: VelocitySample[]): number[] {
  const samples = ensureTraceGForces(rawSamples);
  if (samples.length < 4) return [];
  const onsets: number[] = [];
  for (let i = 1; i < samples.length; i += 1) {
    const prevG = samples[i - 1].accelLongG ?? 0;
    const currG = samples[i].accelLongG ?? 0;
    if (currG < -0.25 && prevG >= -0.25) {
      const dM = Math.round(samples[i].distKm * 1000);
      const last = onsets[onsets.length - 1];
      if (last === undefined || dM - last >= 55) {
        onsets.push(dM);
      }
    }
  }
  return onsets;
}

/**
 * Calcula quantos metros antes (-) ou depois (+) a volta comparada iniciou a frenagem
 * em relação à volta de referência próximo à posição atual do cursor.
 */
export function computeBrakePointOffsetNearDist(
  refSamples: VelocitySample[],
  cmpSamples: VelocitySample[],
  cursorDistM: number
): BrakingPointOffset | null {
  const refOnsets = extractBrakingOnsetsM(refSamples);
  const cmpOnsets = extractBrakingOnsetsM(cmpSamples);
  if (refOnsets.length === 0 || cmpOnsets.length === 0) return null;

  let nearestRef: number | null = null;
  let bestRefDist = Infinity;
  for (const rM of refOnsets) {
    const diff = Math.abs(rM - cursorDistM);
    if (diff <= 220 && diff < bestRefDist) {
      bestRefDist = diff;
      nearestRef = rM;
    }
  }
  if (nearestRef === null) return null;

  let nearestCmp: number | null = null;
  let bestCmpDiff = Infinity;
  for (const cM of cmpOnsets) {
    const diff = Math.abs(cM - nearestRef);
    if (diff <= 95 && diff < bestCmpDiff) {
      bestCmpDiff = diff;
      nearestCmp = cM;
    }
  }
  if (nearestCmp === null) return null;

  return {
    refBrakeM: nearestRef,
    cmpBrakeM: nearestCmp,
    offsetM: Math.round(nearestCmp - nearestRef),
  };
}

export interface MapSpeedBadgePoint {
  lat: number;
  lon: number;
  distM: number;
  speedKmh: number;
  kind: 'peak' | 'apex';
}

/**
 * Extrai etiquetas numéricas de velocidade críticas para plotagem no mapa estilo RaceChrono:
 * - peak (verde): picos de velocidade máxima antes de zonas de frenagem
 * - apex (vermelho): pontos de menor velocidade no ápice de curvas
 */
export function extractMapSpeedBadges(
  rawSamples: VelocitySample[]
): MapSpeedBadgePoint[] {
  const samples = ensureTraceGForces(rawSamples);
  if (samples.length < 6) return [];

  const totalDistM = Math.max(100, samples[samples.length - 1].distKm * 1000);
  const minPeakSpacingM = Math.max(65, totalDistM * 0.085);
  const badges: MapSpeedBadgePoint[] = [];

  const peakCandidates: Array<{ idx: number; distM: number; speedKmh: number }> = [];
  const apexCandidates: Array<{ idx: number; distM: number; speedKmh: number; drop: number }> = [];

  for (let i = 2; i < samples.length - 2; i += 1) {
    const curr = samples[i].speedKmh || 0;
    const prev = samples[i - 1].speedKmh || 0;
    const next = samples[i + 1].speedKmh || 0;

    // Local peak before deceleration
    if (curr >= prev && curr > next && curr >= 22) {
      let minAfter = curr;
      for (let f = i + 1; f < Math.min(samples.length, i + 14); f += 1) {
        minAfter = Math.min(minAfter, samples[f].speedKmh || 0);
      }
      if (curr - minAfter >= 7) {
        peakCandidates.push({
          idx: i,
          distM: Math.round(samples[i].distKm * 1000),
          speedKmh: Math.round(curr),
        });
      }
    }

    // Local corner apex minimum after deceleration
    if (curr <= prev && curr < next && curr >= 6) {
      let maxBefore = curr;
      for (let b = Math.max(0, i - 14); b < i; b += 1) {
        maxBefore = Math.max(maxBefore, samples[b].speedKmh || 0);
      }
      const drop = maxBefore - curr;
      if (drop >= 9) {
        apexCandidates.push({
          idx: i,
          distM: Math.round(samples[i].distKm * 1000),
          speedKmh: Math.round(curr),
          drop,
        });
      }
    }
  }

  // Always include global top speed if not already captured
  let globalTopIdx = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if ((samples[i].speedKmh || 0) > (samples[globalTopIdx].speedKmh || 0)) {
      globalTopIdx = i;
    }
  }
  if ((samples[globalTopIdx].speedKmh || 0) >= 20) {
    peakCandidates.push({
      idx: globalTopIdx,
      distM: Math.round(samples[globalTopIdx].distKm * 1000),
      speedKmh: Math.round(samples[globalTopIdx].speedKmh),
    });
  }

  const chosenPeaks: MapSpeedBadgePoint[] = [];
  for (const cand of peakCandidates.sort((a, b) => b.speedKmh - a.speedKmh)) {
    if (chosenPeaks.length >= 6) break;
    const s = samples[cand.idx];
    const tooClose = chosenPeaks.some(
      (p) => haversineMetersVel(p.lat, p.lon, s.lat, s.lon) < minPeakSpacingM
    );
    if (!tooClose) {
      chosenPeaks.push({
        lat: s.lat,
        lon: s.lon,
        distM: cand.distM,
        speedKmh: cand.speedKmh,
        kind: 'peak',
      });
    }
  }

  const chosenApexes: MapSpeedBadgePoint[] = [];
  for (const cand of apexCandidates.sort((a, b) => b.drop - a.drop)) {
    if (chosenApexes.length >= 6) break;
    const s = samples[cand.idx];
    const tooClose =
      chosenApexes.some(
        (p) => haversineMetersVel(p.lat, p.lon, s.lat, s.lon) < minPeakSpacingM
      ) ||
      chosenPeaks.some((p) => haversineMetersVel(p.lat, p.lon, s.lat, s.lon) < 35);
    if (!tooClose) {
      chosenApexes.push({
        lat: s.lat,
        lon: s.lon,
        distM: cand.distM,
        speedKmh: cand.speedKmh,
        kind: 'apex',
      });
    }
  }

  badges.push(...chosenPeaks, ...chosenApexes);
  return badges.sort((a, b) => a.distM - b.distM);
}

export interface PairedMapSpeedBadgePoint {
  lat: number;
  lon: number;
  distM: number;
  speedV1: number;
  speedV2: number | null;
  kind: 'peak' | 'apex';
}

/**
 * Emparelha os balões de pico/ápice da Volta 1 (Verde) com a velocidade correspondente na Volta 2 (Vermelho)
 * dentro de ±35m, evitando marcadores sobrepostos no mapa (estilo TrackAddict).
 */
export function extractPairedMapSpeedBadges(
  v1Samples: VelocitySample[],
  v2Samples?: VelocitySample[]
): PairedMapSpeedBadgePoint[] {
  const baseBadges = extractMapSpeedBadges(v1Samples);
  if (baseBadges.length === 0) return [];
  const hasV2 = Boolean(v2Samples && v2Samples.length >= 6);
  const v2MaxKm =
    hasV2 && v2Samples && v2Samples.length > 0
      ? v2Samples[v2Samples.length - 1].distKm
      : 0;

  return baseBadges.map((b) => {
    if (!hasV2 || !v2Samples) {
      return {
        lat: b.lat,
        lon: b.lon,
        distM: b.distM,
        speedV1: b.speedKmh,
        speedV2: null,
        kind: b.kind,
      };
    }

    const winMinKm = Math.max(0, (b.distM - 35) / 1000);
    const winMaxKm = Math.min(v2MaxKm, (b.distM + 35) / 1000);
    let extremeSpd: number | null = null;
    for (const s of v2Samples) {
      if (s.distKm >= winMinKm && s.distKm <= winMaxKm && Number.isFinite(s.speedKmh)) {
        if (extremeSpd === null) {
          extremeSpd = s.speedKmh;
        } else if (b.kind === 'peak') {
          if (s.speedKmh > extremeSpd) extremeSpd = s.speedKmh;
        } else if (s.speedKmh < extremeSpd) {
          extremeSpd = s.speedKmh;
        }
      }
    }
    if (extremeSpd === null) {
      const interp = interpolateSampleAtDist(v2Samples, Math.min(v2MaxKm, b.distM / 1000));
      if (interp && Number.isFinite(interp.speedKmh)) {
        extremeSpd = interp.speedKmh;
      }
    }

    return {
      lat: b.lat,
      lon: b.lon,
      distM: b.distM,
      speedV1: b.speedKmh,
      speedV2: extremeSpd !== null ? Math.round(extremeSpd) : null,
      kind: b.kind,
    };
  });
}

/**
 * Infere a taxa de atualização real em Hz da sessão (priorizando gpsHz gravado e fallback por dt mediano das amostras).
 */
export function inferRunTelemetryHz(
  run: VelocityRun | null,
  samples: VelocitySample[]
): number {
  if (run && typeof run.gpsHz === 'number' && Number.isFinite(run.gpsHz) && run.gpsHz > 0) {
    return Math.round(run.gpsHz);
  }
  if (!samples || samples.length < 3) return 1;
  const dts: number[] = [];
  for (let i = 1; i < samples.length; i += 1) {
    const dtElapsed = samples[i].stageElapsedMs - samples[i - 1].stageElapsedMs;
    const dtStamp = samples[i].timestampMs - samples[i - 1].timestampMs;
    const dt = dtElapsed > 0 ? dtElapsed : dtStamp;
    if (dt >= 25 && dt <= 5000) {
      dts.push(dt);
    }
  }
  if (dts.length === 0) return 1;
  dts.sort((a, b) => a - b);
  const medianDt = dts[Math.floor(dts.length / 2)];
  return Math.max(1, Math.min(50, Math.round(1000 / Math.max(20, medianDt))));
}

export function isHighFreqGpsHz(hz: number): boolean {
  return Number.isFinite(hz) && hz >= 5;
}

/**
 * Projeta uma coordenada arbitrária (long-press no mapa) sobre o traçado de referência e devolve
 * a distância exata em metros ao longo da especial.
 */
export function findNearestDistanceOnTraceM(
  samples: VelocitySample[],
  lat: number,
  lon: number
): { distMeters: number; snappedLat: number; snappedLon: number } {
  if (!samples || samples.length === 0) {
    return { distMeters: 0, snappedLat: lat, snappedLon: lon };
  }
  if (samples.length === 1) {
    return {
      distMeters: Math.round((samples[0].distKm || 0) * 1000),
      snappedLat: samples[0].lat,
      snappedLon: samples[0].lon,
    };
  }

  let bestDistToPointM = Infinity;
  let bestDistAlongKm = 0;
  let bestLat = samples[0].lat;
  let bestLon = samples[0].lon;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));

  for (let i = 0; i < samples.length - 1; i += 1) {
    const a = samples[i];
    const b = samples[i + 1];
    const ax = a.lon * cosLat;
    const ay = a.lat;
    const bx = b.lon * cosLat;
    const by = b.lat;
    const px = lon * cosLat;
    const py = lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq > 1e-16
        ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))
        : 0;
    const projLat = a.lat + (b.lat - a.lat) * t;
    const projLon = a.lon + (b.lon - a.lon) * t;
    const dM = haversineMetersVel(lat, lon, projLat, projLon);
    if (dM < bestDistToPointM) {
      bestDistToPointM = dM;
      bestDistAlongKm = a.distKm + (b.distKm - a.distKm) * t;
      bestLat = projLat;
      bestLon = projLon;
    }
  }

  return {
    distMeters: Math.max(0, Math.round(bestDistAlongKm * 1000)),
    snappedLat: Number(bestLat.toFixed(6)),
    snappedLon: Number(bestLon.toFixed(6)),
  };
}

export interface FrictionCircleMetrics {
  peakBrakeG: number;
  peakAccelG: number;
  peakLatG: number;
  peakCombinedG: number;
  trailBrakingPct: number;
}

/**
 * Calcula picos e eficiência do Círculo de Atrito (Diagrama G-G) para uma volta.
 */
export function computeFrictionCircleMetrics(
  rawSamples: VelocitySample[]
): FrictionCircleMetrics {
  const samples = ensureTraceGForces(rawSamples);
  if (samples.length === 0) {
    return {
      peakBrakeG: 0,
      peakAccelG: 0,
      peakLatG: 0,
      peakCombinedG: 0,
      trailBrakingPct: 0,
    };
  }

  let peakBrakeG = 0;
  let peakAccelG = 0;
  let peakLatG = 0;
  let peakCombinedG = 0;
  let cornerSamples = 0;
  let trailBrakeSamples = 0;

  for (const s of samples) {
    const longG = s.accelLongG ?? 0;
    const latG = s.accelLatG ?? 0;
    const absLat = Math.abs(latG);
    const combined = Math.hypot(latG, longG);

    if (longG < peakBrakeG) peakBrakeG = longG;
    if (longG > peakAccelG) peakAccelG = longG;
    if (absLat > peakLatG) peakLatG = absLat;
    if (combined > peakCombinedG) peakCombinedG = combined;

    if (absLat >= 0.25 || longG <= -0.25) {
      cornerSamples += 1;
      if (absLat >= 0.2 && longG <= -0.15) {
        trailBrakeSamples += 1;
      }
    }
  }

  return {
    peakBrakeG: Number(peakBrakeG.toFixed(2)),
    peakAccelG: Number(peakAccelG.toFixed(2)),
    peakLatG: Number(peakLatG.toFixed(2)),
    peakCombinedG: Number(peakCombinedG.toFixed(2)),
    trailBrakingPct:
      cornerSamples > 0 ? Math.round((trailBrakeSamples / cornerSamples) * 100) : 0,
  };
}

export interface DrivingPhaseProfile {
  accelPct: number;
  brakePct: number;
  coastPct: number;
  peakBrakeG: number;
  peakAccelG: number;
  peakLatG: number;
  peakCombinedG: number;
  trailBrakingPct: number;
}

/**
 * Calcula a assinatura real de pilotagem baseada em G Longitudinal & Lateral derivados do GPS:
 * - % Aceleração (+G > 0.06)
 * - % Frenagem (-G < -0.08)
 * - % Neutro/Embalado ("Coast", zona de hesitação ou sem carga)
 * - Picos de G (Freio, Acel, Lateral, Combinado) e Trail-Braking %
 */
export function computeDrivingPhaseProfile(
  rawSamples: VelocitySample[]
): DrivingPhaseProfile {
  const samples = ensureTraceGForces(rawSamples);
  if (samples.length < 2) {
    return {
      accelPct: 0,
      brakePct: 0,
      coastPct: 0,
      peakBrakeG: 0,
      peakAccelG: 0,
      peakLatG: 0,
      peakCombinedG: 0,
      trailBrakingPct: 0,
    };
  }

  let totalMovingMs = 0;
  let accelMs = 0;
  let brakeMs = 0;
  let coastMs = 0;

  let peakBrakeG = 0;
  let peakAccelG = 0;
  let peakLatG = 0;
  let peakCombinedG = 0;
  let cornerSamples = 0;
  let trailBrakeSamples = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    const longG = s.accelLongG ?? 0;
    const latG = s.accelLatG ?? 0;
    const absLat = Math.abs(latG);
    const combined = Math.hypot(latG, longG);

    if (longG < peakBrakeG) peakBrakeG = longG;
    if (longG > peakAccelG) peakAccelG = longG;
    if (absLat > peakLatG) peakLatG = absLat;
    if (combined > peakCombinedG) peakCombinedG = combined;

    if (absLat >= 0.22 || longG <= -0.22) {
      cornerSamples += 1;
      if (absLat >= 0.18 && longG <= -0.12) {
        trailBrakeSamples += 1;
      }
    }

    if (i > 0) {
      const prev = samples[i - 1];
      const dt = Math.max(10, s.stageElapsedMs - prev.stageElapsedMs);
      const midSpeed = ((s.speedKmh || 0) + (prev.speedKmh || 0)) * 0.5;
      if (midSpeed >= 10) {
        totalMovingMs += dt;
        if (longG > 0.06) accelMs += dt;
        else if (longG < -0.08) brakeMs += dt;
        else coastMs += dt;
      }
    }
  }

  let accelPct = totalMovingMs > 0 ? Math.round((accelMs / totalMovingMs) * 100) : 0;
  let brakePct = totalMovingMs > 0 ? Math.round((brakeMs / totalMovingMs) * 100) : 0;
  let coastPct = totalMovingMs > 0 ? Math.max(0, 100 - accelPct - brakePct) : 0;
  if (totalMovingMs > 0 && accelPct + brakePct > 100) {
    accelPct = Math.max(0, 100 - brakePct);
    coastPct = 0;
  } else if (totalMovingMs > 0 && coastMs > 0 && coastPct === 0 && coastMs / totalMovingMs >= 0.005) {
    // keep normalized 100% sum
    coastPct = Math.max(0, 100 - accelPct - brakePct);
  }

  return {
    accelPct,
    brakePct,
    coastPct,
    peakBrakeG: Number(peakBrakeG.toFixed(2)),
    peakAccelG: Number(peakAccelG.toFixed(2)),
    peakLatG: Number(peakLatG.toFixed(2)),
    peakCombinedG: Number(peakCombinedG.toFixed(2)),
    trailBrakingPct:
      cornerSamples > 0 ? Math.round((trailBrakeSamples / cornerSamples) * 100) : 0,
  };
}

/**
 * Calcula o perfil de aceleração, frenagem, neutro (coast) e carga G para cada setor da volta.
 */
export function computeSectorDrivingProfiles(
  run: VelocityRun,
  sectors: TrackSectorDef[]
): DrivingPhaseProfile[] {
  const samples = ensureTraceGForces(run.samples);
  const runEndDistKm = samples.length > 0 ? samples[samples.length - 1].distKm : run.distanceKm;

  return sectors.map((sec, idx) => {
    const isLast = idx === sectors.length - 1;
    const fromKm = sec.fromDistKm;
    const toKm = isLast ? runEndDistKm : Math.min(runEndDistKm, sec.toDistKm);
    const startSample = interpolateSampleAtDist(samples, Math.min(runEndDistKm, fromKm));
    const endSample = interpolateSampleAtDist(samples, toKm);
    const inside = samples.filter((s) => s.distKm > fromKm && s.distKm < toKm);
    const slice = [
      ...(startSample ? [startSample] : []),
      ...inside,
      ...(endSample ? [endSample] : []),
    ];
    return computeDrivingPhaseProfile(slice);
  });
}

export interface CornerBrakingLapEntry {
  slot: 1 | 2 | 3;
  runNumber: number;
  brakeStartDistM: number;
  entrySpeedKmh: number;
  apexDistM: number;
  apexSpeedKmh: number;
  exitSpeedKmh: number;
  zoneTimeMs: number | null;
  timeDeltaSec: number | null; // >0 = perdeu tempo vs REF, <0 = ganhou tempo vs REF
  peakBrakeG: number;
  peakLatG: number;
  deltaPeakBrakeG: number | null;
  deltaPeakLatG: number | null;
  deltaEntryKmh: number | null;
  deltaApexKmh: number | null;
  deltaExitKmh: number | null;
  brakeShiftM: number | null; // >0 = freou mais tarde, <0 = freou antes
  causeLabel: string;
}

export interface TrackCornerAnalysis {
  cornerIndex: number;
  label: string;
  refApexDistM: number;
  refBrakeStartM: number;
  zoneStartM: number;
  zoneEndM: number;
  speedDropKmh: number;
  entries: CornerBrakingLapEntry[];
}

function measureCornerWindowForSamples(
  samples: VelocitySample[],
  refApexDistKm: number,
  maxLapDistKm: number
): {
  brakeStartDistM: number;
  entrySpeedKmh: number;
  apexDistM: number;
  apexSpeedKmh: number;
  exitSpeedKmh: number;
  peakBrakeG: number;
  peakLatG: number;
} | null {
  if (samples.length < 4) return null;

  // 1. Ápice (velocidade mínima dentro de ±45m do ápice de referência)
  const apexWinStartKm = Math.max(0, refApexDistKm - 0.045);
  const apexWinEndKm = Math.min(maxLapDistKm, refApexDistKm + 0.045);

  let apexSample = interpolateSampleAtDist(samples, refApexDistKm);
  let apexMinSpd = apexSample ? apexSample.speedKmh : Infinity;

  for (const s of samples) {
    if (s.distKm >= apexWinStartKm && s.distKm <= apexWinEndKm) {
      if (s.speedKmh < apexMinSpd) {
        apexMinSpd = s.speedKmh;
        apexSample = s;
      }
    }
  }
  if (!apexSample) return null;

  const actualApexKm = apexSample.distKm;
  const apexDistM = Math.round(actualApexKm * 1000);
  const apexSpeedKmh = Math.round(apexSample.speedKmh);

  // 2. Entrada / Início da Frenagem (busca até 180m antes do ápice)
  const entryScanStartKm = Math.max(0, actualApexKm - 0.18);
  const preCornerSamples = samples.filter(
    (s) => s.distKm >= entryScanStartKm && s.distKm <= actualApexKm
  );

  let entryPeakSample = preCornerSamples[0] ?? apexSample;
  for (const s of preCornerSamples) {
    if (s.speedKmh > entryPeakSample.speedKmh) {
      entryPeakSample = s;
    }
  }

  // Procura onde a desaceleração forte começa após o pico de velocidade de entrada
  let brakeStartSample = entryPeakSample;
  for (const s of preCornerSamples) {
    if (s.distKm >= entryPeakSample.distKm && (s.accelLongG ?? 0) <= -0.18) {
      brakeStartSample = s;
      break;
    }
  }

  const brakeStartDistM = Math.round(brakeStartSample.distKm * 1000);
  const entrySpeedKmh = Math.round(
    Math.max(entryPeakSample.speedKmh, brakeStartSample.speedKmh)
  );

  // 3. Saída de Curva (velocidade atingida entre +35m e +85m após o ápice)
  const exitTargetKm = Math.min(maxLapDistKm, actualApexKm + 0.065);
  const exitWindowSamples = samples.filter(
    (s) => s.distKm >= actualApexKm + 0.015 && s.distKm <= Math.min(maxLapDistKm, actualApexKm + 0.09)
  );
  let exitSpeedVal = interpolateSampleAtDist(samples, exitTargetKm)?.speedKmh ?? apexSample.speedKmh;
  for (const s of exitWindowSamples) {
    if (s.speedKmh > exitSpeedVal) {
      exitSpeedVal = s.speedKmh;
    }
  }

  // 4. Picos de Frenagem e Força Lateral na janela da curva
  let peakBrakeG = 0;
  for (const s of preCornerSamples) {
    const g = s.accelLongG ?? 0;
    if (g < peakBrakeG) peakBrakeG = g;
  }

  let peakLatG = 0;
  for (const s of samples) {
    if (s.distKm >= actualApexKm - 0.055 && s.distKm <= actualApexKm + 0.055) {
      const absLat = Math.abs(s.accelLatG ?? 0);
      if (absLat > peakLatG) peakLatG = absLat;
    }
  }

  return {
    brakeStartDistM,
    entrySpeedKmh,
    apexDistM,
    apexSpeedKmh,
    exitSpeedKmh: Math.round(exitSpeedVal),
    peakBrakeG: Number(peakBrakeG.toFixed(2)),
    peakLatG: Number(peakLatG.toFixed(2)),
  };
}

function measureFixedZoneTimeMs(
  samples: VelocitySample[],
  zoneStartKm: number,
  zoneEndKm: number
): number | null {
  if (samples.length < 2 || zoneEndKm <= zoneStartKm) return null;
  const maxKm = samples[samples.length - 1].distKm;
  if (zoneStartKm >= maxKm) return null;
  const clippedEndKm = Math.min(maxKm, zoneEndKm);
  const sStart = interpolateSampleAtDist(samples, zoneStartKm);
  const sEnd = interpolateSampleAtDist(samples, clippedEndKm);
  if (!sStart || !sEnd || sEnd.stageElapsedMs <= sStart.stageElapsedMs) return null;
  return Math.round(sEnd.stageElapsedMs - sStart.stageElapsedMs);
}

function classifyCornerCause(params: {
  isRef: boolean;
  timeDeltaSec: number | null;
  brakeShiftM: number | null;
  deltaEntryKmh: number | null;
  deltaApexKmh: number | null;
  deltaExitKmh: number | null;
  deltaPeakBrakeG: number | null;
}): string {
  const {
    isRef,
    timeDeltaSec,
    brakeShiftM,
    deltaEntryKmh,
    deltaApexKmh,
    deltaExitKmh,
    deltaPeakBrakeG,
  } = params;
  if (isRef) return 'Referência';
  if (timeDeltaSec !== null && timeDeltaSec <= -0.05) {
    if (brakeShiftM !== null && brakeShiftM >= 8) return `Freou +${brakeShiftM}m tarde`;
    if (deltaExitKmh !== null && deltaExitKmh >= 5) return `Saída +${deltaExitKmh} km/h`;
    if (deltaApexKmh !== null && deltaApexKmh >= 4) return `Ápice +${deltaApexKmh} km/h`;
    return 'Trecho mais rápido';
  }
  if (brakeShiftM !== null && brakeShiftM <= -10) {
    return `Freou ${Math.abs(brakeShiftM)}m antes`;
  }
  if (deltaExitKmh !== null && deltaExitKmh <= -6 && (deltaApexKmh ?? 0) >= -3) {
    return `Retomada ${deltaExitKmh} km/h`;
  }
  if (deltaApexKmh !== null && deltaApexKmh <= -6) {
    return `Ápice ${deltaApexKmh} km/h`;
  }
  if (deltaPeakBrakeG !== null && deltaPeakBrakeG >= 0.14) {
    return 'Frenagem suave';
  }
  if (deltaEntryKmh !== null && deltaEntryKmh <= -8) {
    return `Entrada ${deltaEntryKmh} km/h`;
  }
  if (deltaExitKmh !== null && deltaExitKmh <= -4) {
    return `Saída ${deltaExitKmh} km/h`;
  }
  return 'Ritmo próximo';
}

/**
 * Identifica automaticamente as principais curvas e zonas de frenagem da volta de referência
 * e compara ΔTempo real (s), Ponto de Frenagem (Δm), Entrada, Ápice, Saída e Cargas G entre V1, V2 e V3.
 */
export function analyzeTrackCornersAndBraking(
  laps: Array<{ slot: 1 | 2 | 3; runNumber: number; samples: VelocitySample[] }>
): TrackCornerAnalysis[] {
  const refLap = laps.find((l) => l.slot === 1) ?? laps[0];
  if (!refLap || refLap.samples.length < 6) return [];

  const normalizedLaps = laps.map((l) => ({
    ...l,
    samples: ensureTraceGForces(l.samples),
  }));
  const refSamples = normalizedLaps[0].samples;
  const maxRefDistKm = refSamples[refSamples.length - 1].distKm;
  const commonMaxDistKm = normalizedLaps.reduce((minKm, l) => {
    const endKm = l.samples.length > 0 ? l.samples[l.samples.length - 1].distKm : maxRefDistKm;
    return Math.min(minKm, endKm);
  }, maxRefDistKm);
  const totalRefDistM = Math.max(100, maxRefDistKm * 1000);
  const minCornerSpacingM = Math.max(60, totalRefDistM * 0.075);

  // Detectar mínimos locais de velocidade (ápices reais de curva após desaceleração)
  const rawApexes: Array<{ distKm: number; distM: number; drop: number }> = [];
  for (let i = 2; i < refSamples.length - 2; i += 1) {
    const curr = refSamples[i].speedKmh || 0;
    const prev = refSamples[i - 1].speedKmh || 0;
    const next = refSamples[i + 1].speedKmh || 0;
    if (curr <= prev && curr < next && curr >= 6) {
      let maxBefore = curr;
      for (let b = Math.max(0, i - 14); b < i; b += 1) {
        maxBefore = Math.max(maxBefore, refSamples[b].speedKmh || 0);
      }
      let maxAfter = curr;
      for (let f = i + 1; f < Math.min(refSamples.length, i + 12); f += 1) {
        maxAfter = Math.max(maxAfter, refSamples[f].speedKmh || 0);
      }
      const drop = maxBefore - curr;
      const recovery = maxAfter - curr;
      if (drop >= 8 && recovery >= 5) {
        rawApexes.push({
          distKm: refSamples[i].distKm,
          distM: Math.round(refSamples[i].distKm * 1000),
          drop,
        });
      }
    }
  }

  // Fallback suave se o traçado tiver poucas curvas fortes
  if (rawApexes.length === 0) {
    for (let i = 2; i < refSamples.length - 2; i += 1) {
      const curr = refSamples[i].speedKmh || 0;
      const prev = refSamples[i - 1].speedKmh || 0;
      const next = refSamples[i + 1].speedKmh || 0;
      if (curr <= prev && curr < next && curr >= 6) {
        let maxBefore = curr;
        for (let b = Math.max(0, i - 12); b < i; b += 1) {
          maxBefore = Math.max(maxBefore, refSamples[b].speedKmh || 0);
        }
        const drop = maxBefore - curr;
        if (drop >= 5) {
          rawApexes.push({
            distKm: refSamples[i].distKm,
            distM: Math.round(refSamples[i].distKm * 1000),
            drop,
          });
        }
      }
    }
  }

  // Selecionar até 8 curvas principais sem sobreposição
  const chosen: Array<{ distKm: number; distM: number; drop: number }> = [];
  for (const cand of [...rawApexes].sort((a, b) => b.drop - a.drop)) {
    if (chosen.length >= 8) break;
    if (chosen.every((c) => Math.abs(c.distM - cand.distM) >= minCornerSpacingM)) {
      chosen.push(cand);
    }
  }
  chosen.sort((a, b) => a.distM - b.distM);

  return chosen.map((corner, idx) => {
    const refMeasured = measureCornerWindowForSamples(
      refSamples,
      corner.distKm,
      maxRefDistKm
    );

    const refBrakeKm = (refMeasured?.brakeStartDistM ?? Math.max(0, corner.distM - 60)) / 1000;
    const zoneStartKm = Math.max(0, refBrakeKm - 0.025);
    const zoneEndKm = Math.min(commonMaxDistKm, corner.distKm + 0.085);
    const refZoneTimeMs = measureFixedZoneTimeMs(refSamples, zoneStartKm, zoneEndKm);

    const entries: CornerBrakingLapEntry[] = normalizedLaps
      .map((lap) => {
        const lapMaxKm =
          lap.samples.length > 0 ? lap.samples[lap.samples.length - 1].distKm : maxRefDistKm;
        const measured = measureCornerWindowForSamples(
          lap.samples,
          corner.distKm,
          lapMaxKm
        );
        if (!measured) return null;

        const isRef = lap.slot === normalizedLaps[0].slot;
        const zoneTimeMs = isRef
          ? refZoneTimeMs
          : measureFixedZoneTimeMs(lap.samples, zoneStartKm, zoneEndKm);
        const timeDeltaSec =
          !isRef && zoneTimeMs !== null && refZoneTimeMs !== null
            ? Number(((zoneTimeMs - refZoneTimeMs) / 1000).toFixed(2))
            : null;
        const deltaEntryKmh =
          !isRef && refMeasured
            ? measured.entrySpeedKmh - refMeasured.entrySpeedKmh
            : null;
        const deltaApexKmh =
          !isRef && refMeasured
            ? measured.apexSpeedKmh - refMeasured.apexSpeedKmh
            : null;
        const deltaExitKmh =
          !isRef && refMeasured
            ? measured.exitSpeedKmh - refMeasured.exitSpeedKmh
            : null;
        const brakeShiftM =
          !isRef && refMeasured
            ? measured.brakeStartDistM - refMeasured.brakeStartDistM
            : null;
        const deltaPeakBrakeG =
          !isRef && refMeasured
            ? Number((measured.peakBrakeG - refMeasured.peakBrakeG).toFixed(2))
            : null;
        const deltaPeakLatG =
          !isRef && refMeasured
            ? Number((measured.peakLatG - refMeasured.peakLatG).toFixed(2))
            : null;

        return {
          slot: lap.slot,
          runNumber: lap.runNumber,
          brakeStartDistM: measured.brakeStartDistM,
          entrySpeedKmh: measured.entrySpeedKmh,
          apexDistM: measured.apexDistM,
          apexSpeedKmh: measured.apexSpeedKmh,
          exitSpeedKmh: measured.exitSpeedKmh,
          zoneTimeMs,
          timeDeltaSec,
          peakBrakeG: measured.peakBrakeG,
          peakLatG: measured.peakLatG,
          deltaPeakBrakeG,
          deltaPeakLatG,
          deltaEntryKmh,
          deltaApexKmh,
          deltaExitKmh,
          brakeShiftM,
          causeLabel: classifyCornerCause({
            isRef,
            timeDeltaSec,
            brakeShiftM,
            deltaEntryKmh,
            deltaApexKmh,
            deltaExitKmh,
            deltaPeakBrakeG,
          }),
        };
      })
      .filter((e): e is CornerBrakingLapEntry => e !== null);

    return {
      cornerIndex: idx + 1,
      label: `Curva ${idx + 1}`,
      refApexDistM: refMeasured?.apexDistM ?? corner.distM,
      refBrakeStartM: refMeasured?.brakeStartDistM ?? Math.max(0, corner.distM - 60),
      zoneStartM: Math.round(zoneStartKm * 1000),
      zoneEndM: Math.round(zoneEndKm * 1000),
      speedDropKmh: Math.round(corner.drop),
      entries,
    };
  });
}

export function parseStartTimeClock(
  raw: string
): { hh: number; mm: number; ss: number } | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] !== undefined ? Number(m[3]) : 0;
  if (
    !Number.isInteger(hh) ||
    !Number.isInteger(mm) ||
    !Number.isInteger(ss) ||
    hh < 0 ||
    hh > 23 ||
    mm < 0 ||
    mm > 59 ||
    ss < 0 ||
    ss > 59
  ) {
    return null;
  }
  return { hh, mm, ss };
}
