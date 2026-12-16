import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  BackgroundGeolocationPlugin,
  CallbackError,
  Location,
} from '@capacitor-community/background-geolocation';

const BackgroundGeolocation =
  registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

export interface GpsFixSample {
  lat: number;
  lon: number;
  speedMs: number | null;
  accuracyM: number | null;
  altitudeM: number | null;
  bearingDeg: number | null;
  timestampMs: number;
  simulated: boolean;
  source: 'background_service' | 'web_geolocation';
}

export type GpsHealthState = 'waiting' | 'ok' | 'degraded' | 'lost';

export interface GpsHealthSnapshot {
  state: GpsHealthState;
  lastValidFixMs: number | null;
  secondsSinceLastValidFix: number | null;
  accuracyM: number | null;
  foregroundServiceActive: boolean;
}

export interface BackgroundGpsWatcherOptions {
  backgroundTitle?: string;
  backgroundMessage?: string;
  distanceFilterM?: number;
  degradedAccuracyThresholdM?: number;
  lostTimeoutMs?: number;
  onFix: (fix: GpsFixSample) => void;
  onError?: (message: string, code?: string) => void;
  onHealthChange?: (health: GpsHealthSnapshot) => void;
}

export interface BackgroundGpsWatcherHandle {
  stop: () => Promise<void>;
  getHealth: () => GpsHealthSnapshot;
}

const DEFAULT_DEGRADED_ACCURACY_M = 35;
const DEFAULT_LOST_TIMEOUT_MS = 5000;

export class BackgroundGpsService {
  private static instance: BackgroundGpsService | null = null;

  static getInstance(): BackgroundGpsService {
    if (!BackgroundGeolocation) {
      throw new Error('BackgroundGeolocation plugin bridge unavailable.');
    }
    if (!BackgroundGpsService.instance) {
      BackgroundGpsService.instance = new BackgroundGpsService();
    }
    return BackgroundGpsService.instance;
  }

  /**
   * Inicia rastreamento contínuo via Foreground Service (@capacitor-community/background-geolocation)
   * no Android/iOS ou navigator.geolocation.watchPosition na Web, com watchdog de 5s para perda/degradação.
   */
  async startWatcher(
    options: BackgroundGpsWatcherOptions
  ): Promise<BackgroundGpsWatcherHandle> {
    const degradedLimitM =
      options.degradedAccuracyThresholdM ?? DEFAULT_DEGRADED_ACCURACY_M;
    const lostTimeoutMs = options.lostTimeoutMs ?? DEFAULT_LOST_TIMEOUT_MS;

    let stopped = false;
    let nativeWatcherId: string | null = null;
    let webWatchId: number | null = null;
    let foregroundServiceActive = false;

    let lastValidFixMs: number | null = null;
    let degradedSinceMs: number | null = null;
    let lastAccuracyM: number | null = null;
    let lastState: GpsHealthState = 'waiting';
    let watcherStartedAtMs = Date.now();

    const computeHealth = (): GpsHealthSnapshot => {
      const now = Date.now();
      const elapsedSinceFix =
        lastValidFixMs !== null ? Math.max(0, now - lastValidFixMs) : null;
      const elapsedSinceStart = now - watcherStartedAtMs;

      let state: GpsHealthState = 'waiting';
      if (lastValidFixMs === null) {
        state = elapsedSinceStart > lostTimeoutMs ? 'lost' : 'waiting';
      } else if (elapsedSinceFix !== null && elapsedSinceFix > lostTimeoutMs) {
        state = 'lost';
      } else if (
        degradedSinceMs !== null &&
        now - degradedSinceMs > lostTimeoutMs
      ) {
        state = 'degraded';
      } else {
        state = 'ok';
      }

      return {
        state,
        lastValidFixMs,
        secondsSinceLastValidFix:
          elapsedSinceFix !== null ? Number((elapsedSinceFix / 1000).toFixed(1)) : null,
        accuracyM: lastAccuracyM,
        foregroundServiceActive,
      };
    };

    const emitHealthIfChanged = (force = false) => {
      if (stopped || !options.onHealthChange) return;
      const snap = computeHealth();
      if (force || snap.state !== lastState) {
        lastState = snap.state;
        options.onHealthChange(snap);
      } else if (snap.state === 'lost' || snap.state === 'degraded') {
        options.onHealthChange(snap);
      }
    };

    const handleRawSample = (
      lat: number,
      lon: number,
      speedMs: number | null,
      accuracyM: number | null,
      altitudeM: number | null,
      bearingDeg: number | null,
      ts: number,
      simulated: boolean,
      source: GpsFixSample['source']
    ) => {
      if (stopped || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
      const now = Date.now();
      lastAccuracyM =
        accuracyM !== null && Number.isFinite(accuracyM) ? Math.round(accuracyM) : null;

      if (accuracyM !== null && Number.isFinite(accuracyM) && accuracyM > degradedLimitM) {
        if (degradedSinceMs === null) {
          degradedSinceMs = now;
        }
        emitHealthIfChanged(true);
      } else {
        degradedSinceMs = null;
        lastValidFixMs = now;
        emitHealthIfChanged(true);
      }

      options.onFix({
        lat,
        lon,
        speedMs: speedMs !== null && Number.isFinite(speedMs) ? speedMs : null,
        accuracyM: lastAccuracyM,
        altitudeM: altitudeM !== null && Number.isFinite(altitudeM) ? altitudeM : null,
        bearingDeg: bearingDeg !== null && Number.isFinite(bearingDeg) ? bearingDeg : null,
        timestampMs: ts > 0 ? ts : now,
        simulated,
        source,
      });
    };

    const watchdogTimer = window.setInterval(() => {
      emitHealthIfChanged(false);
    }, 1000);

    if (Capacitor.isNativePlatform()) {
      try {
        nativeWatcherId = await BackgroundGeolocation.addWatcher(
          {
            backgroundTitle:
              options.backgroundTitle || 'PitStop Regularidade · GPS Ativo',
            backgroundMessage:
              options.backgroundMessage ||
              'Gravando datalogger e odômetro em segundo plano (Foreground Service).',
            requestPermissions: false,
            stale: false,
            distanceFilter: options.distanceFilterM ?? 0,
          },
          (location?: Location, error?: CallbackError) => {
            if (stopped) return;
            if (error) {
              options.onError?.(
                error.message || 'Falha no serviço de localização em segundo plano.',
                error.code
              );
              emitHealthIfChanged(true);
              return;
            }
            if (!location) return;
            handleRawSample(
              location.latitude,
              location.longitude,
              location.speed,
              location.accuracy,
              location.altitude,
              location.bearing,
              location.time || Date.now(),
              Boolean(location.simulated),
              'background_service'
            );
          }
        );
        foregroundServiceActive = true;
      } catch (err) {
        options.onError?.(
          err instanceof Error
            ? err.message
            : 'Não foi possível iniciar o Foreground Service de GPS.'
        );
      }
    } else if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      webWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          handleRawSample(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.speed ?? null,
            pos.coords.accuracy ?? null,
            pos.coords.altitude ?? null,
            pos.coords.heading ?? null,
            pos.timestamp || Date.now(),
            false,
            'web_geolocation'
          );
        },
        (err) => {
          options.onError?.(err.message || 'Sinal de GPS indisponível no navegador.');
          emitHealthIfChanged(true);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 5000,
        }
      );
    } else {
      options.onError?.('Geolocalização não suportada neste dispositivo.');
    }

    return {
      getHealth: computeHealth,
      stop: async () => {
        if (stopped) return;
        stopped = true;
        window.clearInterval(watchdogTimer);
        foregroundServiceActive = false;
        if (nativeWatcherId !== null) {
          const idToRemove = nativeWatcherId;
          nativeWatcherId = null;
          await BackgroundGeolocation.removeWatcher({ id: idToRemove }).catch(() => {});
        }
        if (
          webWatchId !== null &&
          typeof navigator !== 'undefined' &&
          'geolocation' in navigator
        ) {
          navigator.geolocation.clearWatch(webWatchId);
          webWatchId = null;
        }
      },
    };
  }

  /**
   * Captura única de posição sem depender do @capacitor/geolocation.
   */
  async getCurrentPosition(timeoutMs = 5000): Promise<GpsFixSample | null> {
    if (Capacitor.isNativePlatform()) {
      return new Promise<GpsFixSample | null>((resolve) => {
        let settled = false;
        let watcherId: string | null = null;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          if (watcherId) {
            void BackgroundGeolocation.removeWatcher({ id: watcherId }).catch(() => {});
          }
          resolve(null);
        }, timeoutMs);

        BackgroundGeolocation.addWatcher(
          {
            requestPermissions: false,
            stale: true,
            distanceFilter: 0,
          },
          (loc) => {
            if (settled || !loc) return;
            settled = true;
            window.clearTimeout(timer);
            if (watcherId) {
              void BackgroundGeolocation.removeWatcher({ id: watcherId }).catch(() => {});
            }
            resolve({
              lat: loc.latitude,
              lon: loc.longitude,
              speedMs: loc.speed,
              accuracyM: loc.accuracy,
              altitudeM: loc.altitude,
              bearingDeg: loc.bearing,
              timestampMs: loc.time || Date.now(),
              simulated: Boolean(loc.simulated),
              source: 'background_service',
            });
          }
        )
          .then((id) => {
            watcherId = id;
            if (settled) {
              void BackgroundGeolocation.removeWatcher({ id }).catch(() => {});
            }
          })
          .catch(() => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve(null);
            }
          });
      });
    }

    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      return new Promise<GpsFixSample | null>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) =>
            resolve({
              lat: pos.coords.latitude,
              lon: pos.coords.longitude,
              speedMs: pos.coords.speed ?? null,
              accuracyM: pos.coords.accuracy ?? null,
              altitudeM: pos.coords.altitude ?? null,
              bearingDeg: pos.coords.heading ?? null,
              timestampMs: pos.timestamp || Date.now(),
              simulated: false,
              source: 'web_geolocation',
            }),
          () => resolve(null),
          { enableHighAccuracy: true, maximumAge: 5000, timeout: timeoutMs }
        );
      });
    }

    return null;
  }
}

export const backgroundGpsService = BackgroundGpsService.getInstance();
