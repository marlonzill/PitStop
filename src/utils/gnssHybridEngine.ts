import { haversineMeters } from './rallyEngine';
import { parseNmeaSentence, type ExternalGpsFix } from './externalGpsBle';
import { connectBluetoothSppNmea } from './pairingClient';

export type GnssHzMode = 'internal_1hz' | 'external_10hz';

export interface GnssFixInput {
  lat: number;
  lon: number;
  timestampMs: number;
  accuracyM: number | null;
  speedMs: number | null;
  headingDeg?: number | null;
  source?: 'internal' | 'ble' | 'external';
}

export interface GnssStepSnapshot {
  odometerMeters: number;
  odometerKm: number;
  partialMeters: number;
  partialKm: number;
  speedKmh: number;
  hzMode: GnssHzMode;
  accuracyM: number | null;
  signalLost: boolean;
  clockOffsetMs: number;
  lastFixTimestampMs: number;
  lastLat: number | null;
  lastLon: number | null;
}

export class GnssHybridProcessor {
  private odometerMeters = 0; // Float64 contínuo em metros reais
  private partialBaselineMeters = 0;
  private calibrationFactor = 1.0;

  private lastAnchorLat: number | null = null;
  private lastAnchorLon: number | null = null;
  private lastFixWallMs = 0;
  private lastFixGpsMs = 0;
  private lastDtMs = 1000;

  private hzMode: GnssHzMode = 'internal_1hz';
  private currentSpeedMs = 0;
  private lastAccuracyM: number | null = null;

  // Dead-reckoning 50ms para suavização de GPS 1 Hz
  private drAccumulatedMetersSinceFix = 0;
  private lastDrTickWallMs = 0;
  private smoothCorrectionPendingMeters = 0;

  // Desvio de relógio GPS (P80 de pos.timestamp - Date.now())
  private clockDiffSamples: number[] = [];
  private clockOffsetMs = 0;

  constructor(initialCalibrationPct = 100) {
    this.setCalibrationPct(initialCalibrationPct);
  }

  setCalibrationPct(pct: number): void {
    const safePct = Number.isFinite(pct) && pct > 10 && pct < 300 ? pct : 100;
    this.calibrationFactor = safePct / 100;
  }

  getCalibrationPct(): number {
    return Number((this.calibrationFactor * 100).toFixed(2));
  }

  setOdometerKm(km: number): void {
    const meters = Math.max(0, km * 1000);
    const delta = meters - this.odometerMeters;
    this.odometerMeters = meters;
    this.partialBaselineMeters += delta;
    this.drAccumulatedMetersSinceFix = 0;
    this.smoothCorrectionPendingMeters = 0;
  }

  adjustOdometerMeters(deltaMeters: number): void {
    const prev = this.odometerMeters;
    this.odometerMeters = Math.max(0, this.odometerMeters + deltaMeters);
    if (this.odometerMeters === 0 && deltaMeters < 0 && prev + deltaMeters < 0) {
      this.partialBaselineMeters = 0;
    }
  }

  resetPartial(): void {
    this.partialBaselineMeters = this.odometerMeters;
  }

  resetAll(odometerKm = 0): void {
    this.odometerMeters = Math.max(0, odometerKm * 1000);
    this.partialBaselineMeters = this.odometerMeters;
    this.lastAnchorLat = null;
    this.lastAnchorLon = null;
    this.lastFixWallMs = 0;
    this.lastFixGpsMs = 0;
    this.currentSpeedMs = 0;
    this.drAccumulatedMetersSinceFix = 0;
    this.lastDrTickWallMs = 0;
    this.smoothCorrectionPendingMeters = 0;
  }

  recordClockSample(gpsTimestampMs: number, localWallNowMs = Date.now()): number {
    if (!Number.isFinite(gpsTimestampMs) || gpsTimestampMs <= 0) return this.clockOffsetMs;
    const diff = gpsTimestampMs - localWallNowMs;
    if (Math.abs(diff) > 15 * 60_000) {
      // Descarta timestamps absurdos de simuladores/hardware sem RTC válido
      return this.clockOffsetMs;
    }
    this.clockDiffSamples.push(diff);
    if (this.clockDiffSamples.length > 35) {
      this.clockDiffSamples.shift();
    }
    const sorted = [...this.clockDiffSamples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8));
    this.clockOffsetMs = Math.round(sorted[idx] ?? 0);
    return this.clockOffsetMs;
  }

  getCorrectedNowMs(localWallNowMs = Date.now()): number {
    return localWallNowMs + this.clockOffsetMs;
  }

  /**
   * Processa novo pacote real do GPS (1 Hz interno ou 10 Hz externo Bluetooth/Serial).
   */
  ingestFix(fix: GnssFixInput, wallNowMs = Date.now()): GnssStepSnapshot {
    if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lon)) {
      return this.getSnapshot(wallNowMs);
    }

    const fixTs = Number.isFinite(fix.timestampMs) && fix.timestampMs > 0 ? fix.timestampMs : wallNowMs;
    this.recordClockSample(fixTs, wallNowMs);

    // Detecção automática de frequência (1 Hz vs 10 Hz)
    if (this.lastFixWallMs > 0) {
      const dtWall = Math.max(10, wallNowMs - this.lastFixWallMs);
      const dtGps = this.lastFixGpsMs > 0 ? Math.max(10, fixTs - this.lastFixGpsMs) : dtWall;
      const dt = Math.min(dtWall, dtGps > 0 ? dtGps : dtWall);
      this.lastDtMs = dt;
      if (fix.source === 'ble' || fix.source === 'external' || dt < 250) {
        this.hzMode = 'external_10hz';
      } else if (dt >= 350) {
        this.hzMode = 'internal_1hz';
      }
    } else if (fix.source === 'ble' || fix.source === 'external') {
      this.hzMode = 'external_10hz';
    }

    this.lastAccuracyM = fix.accuracyM;

    if (this.lastAnchorLat === null || this.lastAnchorLon === null) {
      this.lastAnchorLat = fix.lat;
      this.lastAnchorLon = fix.lon;
      this.lastFixWallMs = wallNowMs;
      this.lastFixGpsMs = fixTs;
      this.lastDrTickWallMs = wallNowMs;
      this.currentSpeedMs =
        fix.speedMs !== null && Number.isFinite(fix.speedMs) && fix.speedMs >= 0
          ? fix.speedMs
          : 0;
      this.drAccumulatedMetersSinceFix = 0;
      return this.getSnapshot(wallNowMs);
    }

    const rawDistM = haversineMeters(this.lastAnchorLat, this.lastAnchorLon, fix.lat, fix.lon);
    const dtSec = Math.max(0.05, (wallNowMs - this.lastFixWallMs) / 1000);
    const derivedSpeedMs = rawDistM / dtSec;

    // Prioriza velocidade Doppler do chip GPS quando válida; fallback distância/tempo
    const dopplerValid =
      fix.speedMs !== null && Number.isFinite(fix.speedMs) && fix.speedMs >= 0 && fix.speedMs < 95;
    const rawSpeedMs = dopplerValid ? Number(fix.speedMs) : derivedSpeedMs;
    const speedKmh = rawSpeedMs * 3.6;

    // Anti-Drift adaptativo conforme frequência detectada
    const isStationaryDrift =
      this.hzMode === 'external_10hz'
        ? speedKmh < 1.2 && rawDistM < 0.45
        : speedKmh < 1.8 && rawDistM < 1.2;

    if (isStationaryDrift) {
      this.currentSpeedMs = 0;
      this.lastFixWallMs = wallNowMs;
      this.lastFixGpsMs = fixTs;
      this.lastDrTickWallMs = wallNowMs;
      // Reconcilia eventual excesso de DR suavemente para zero
      if (this.drAccumulatedMetersSinceFix > 0) {
        this.smoothCorrectionPendingMeters -= this.drAccumulatedMetersSinceFix;
        this.drAccumulatedMetersSinceFix = 0;
      }
      return this.getSnapshot(wallNowMs);
    }

    // Descarta saltos absurdos (> 120 m/s) de multipath severo
    if (derivedSpeedMs > 120 && dtSec < 3) {
      this.lastFixWallMs = wallNowMs;
      this.lastFixGpsMs = fixTs;
      return this.getSnapshot(wallNowMs);
    }

    this.currentSpeedMs = rawSpeedMs;

    const calibratedStepM = rawDistM * this.calibrationFactor;
    // Reconciliação sem pulos visuais entre o que o DR já avançou e o incremento geodésico real
    const residualM = calibratedStepM - this.drAccumulatedMetersSinceFix;
    if (this.hzMode === 'internal_1hz') {
      // Aplica residual gradualmente nos próximos ticks de 50ms
      this.smoothCorrectionPendingMeters += residualM;
    } else {
      // Em 10 Hz aplica direto com precisão sub-décimo de segundo
      this.odometerMeters = Math.max(0, this.odometerMeters + residualM);
    }

    this.drAccumulatedMetersSinceFix = 0;
    this.lastAnchorLat = fix.lat;
    this.lastAnchorLon = fix.lon;
    this.lastFixWallMs = wallNowMs;
    this.lastFixGpsMs = fixTs;
    this.lastDrTickWallMs = wallNowMs;

    return this.getSnapshot(wallNowMs);
  }

  /**
   * Tick de 50ms (20 Hz visual) para Dead Reckoning fluido no modo GPS Interno 1 Hz
   * e reconciliação gradual sem saltos.
   */
  stepDeadReckoning(wallNowMs = Date.now(), isLiveGpsActive = true): GnssStepSnapshot {
    if (!isLiveGpsActive || this.lastFixWallMs === 0) {
      return this.getSnapshot(wallNowMs);
    }

    const sinceLastFixMs = wallNowMs - this.lastFixWallMs;
    const prevTickMs = this.lastDrTickWallMs > 0 ? this.lastDrTickWallMs : wallNowMs;
    const dtLoopSec = Math.max(0, Math.min(0.15, (wallNowMs - prevTickMs) / 1000));
    this.lastDrTickWallMs = wallNowMs;

    // Aplica suavemente qualquer residual pendente de reconciliação (máx 40% por tick)
    if (Math.abs(this.smoothCorrectionPendingMeters) > 0.005) {
      const slice = this.smoothCorrectionPendingMeters * 0.35;
      this.odometerMeters = Math.max(0, this.odometerMeters + slice);
      this.smoothCorrectionPendingMeters -= slice;
    } else if (this.smoothCorrectionPendingMeters !== 0) {
      this.odometerMeters = Math.max(0, this.odometerMeters + this.smoothCorrectionPendingMeters);
      this.smoothCorrectionPendingMeters = 0;
    }

    // Se passou de 1200ms sem pacote válido, congela DR (sinal perdido)
    if (sinceLastFixMs > 1200) {
      return this.getSnapshot(wallNowMs, true);
    }

    // Extrapola continuamente no modo 1 Hz (ou intervalo curto até 1200ms)
    if (this.hzMode === 'internal_1hz' && this.currentSpeedMs > 0.5 && dtLoopSec > 0) {
      const drStepM = this.currentSpeedMs * dtLoopSec * this.calibrationFactor;
      this.odometerMeters += drStepM;
      this.drAccumulatedMetersSinceFix += drStepM;
    }

    return this.getSnapshot(wallNowMs, false);
  }

  getSnapshot(wallNowMs = Date.now(), forceSignalLost?: boolean): GnssStepSnapshot {
    const sinceFix = this.lastFixWallMs > 0 ? wallNowMs - this.lastFixWallMs : 0;
    const signalLost =
      typeof forceSignalLost === 'boolean'
        ? forceSignalLost
        : this.lastFixWallMs > 0 && sinceFix > 1200;

    const partialMeters = Math.max(0, this.odometerMeters - this.partialBaselineMeters);
    return {
      odometerMeters: this.odometerMeters,
      odometerKm: this.odometerMeters / 1000,
      partialMeters,
      partialKm: partialMeters / 1000,
      speedKmh: this.currentSpeedMs * 3.6,
      hzMode: this.hzMode,
      accuracyM: this.lastAccuracyM,
      signalLost,
      clockOffsetMs: this.clockOffsetMs,
      lastFixTimestampMs: this.lastFixGpsMs,
      lastLat: this.lastAnchorLat,
      lastLon: this.lastAnchorLon,
    };
  }
}

export interface NativeSppNmeaState {
  status: 'connecting' | 'connected' | 'disconnected' | 'error';
  deviceName: string;
  address: string;
  measuredHz: number;
  satellites: number | null;
  accuracyM: number | null;
  error?: string;
}

export async function startNativeSppNmeaGps(params: {
  address: string;
  deviceName?: string;
  onFix: (fix: GnssFixInput, raw: ExternalGpsFix) => void;
  onStateChange?: (state: NativeSppNmeaState) => void;
}): Promise<{ disconnect: () => Promise<void> }> {
  const meta = {
    satellites: null as number | null,
    accuracyM: null as number | null,
    altitudeM: null as number | null,
    lastRmcMs: 0,
  };
  const recentFixTimes: number[] = [];
  let currentStatus: NativeSppNmeaState['status'] = 'connecting';
  let resolvedName = params.deviceName || 'Garmin GLO 2 SPP';

  const emitState = (error?: string) => {
    const now = Date.now();
    while (recentFixTimes.length > 0 && now - recentFixTimes[0] > 2000) {
      recentFixTimes.shift();
    }
    const measuredHz = recentFixTimes.length >= 2 ? Number((recentFixTimes.length / 2).toFixed(1)) : 0;
    params.onStateChange?.({
      status: currentStatus,
      deviceName: resolvedName,
      address: params.address,
      measuredHz,
      satellites: meta.satellites,
      accuracyM: meta.accuracyM,
      error,
    });
  };

  return connectBluetoothSppNmea({
    address: params.address,
    onNmeaLine: (line) => {
      const now = Date.now();
      const parsed = parseNmeaSentence(line, meta, now);
      if (!parsed) return;
      recentFixTimes.push(now);
      while (recentFixTimes.length > 0 && now - recentFixTimes[0] > 2000) {
        recentFixTimes.shift();
      }
      params.onFix(
        {
          lat: parsed.lat,
          lon: parsed.lon,
          timestampMs: parsed.timestampMs,
          accuracyM: parsed.accuracyM,
          speedMs: parsed.rawDopplerSpeedMs ?? parsed.speedKmh / 3.6,
          headingDeg: parsed.headingDeg,
          source: 'external',
        },
        parsed
      );
      emitState();
    },
    onStateChange: (st) => {
      currentStatus = st.status;
      if (st.deviceName) resolvedName = st.deviceName;
      emitState(st.error);
    },
  });
}
