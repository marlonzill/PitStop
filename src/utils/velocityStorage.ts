import {
  compactRunSamplesPreservingTraps,
  compactVelocitySamples,
  dedupeTracksByFingerprint,
  isEstradaDaGraciosaCoord,
  isRemovedSerraVelhaTrack,
  type VelocityRun,
  type VelocitySample,
  type VelocityTrack,
} from './velocityEngine';
import { idbKvDelete, idbKvGet, idbKvSet } from './idbCache';

const DB_NAME = 'pitstop_velocity_db';
const DB_VERSION = 2;
const STORE_STATE = 'velocity_state';
const STORE_RUN_SAMPLES = 'run_samples';

const KEY_TRACKS = 'tracks_v1';
const KEY_RUNS_LEGACY = 'runs_v1';
const KEY_RUNS_META = 'runs_meta_v2';
const LEGACY_TRACKS_LS_KEY = 'pitstop_velocity_tracks_v1';
const LEGACY_RUNS_LS_KEY = 'pitstop_velocity_runs_v1';
const ACTIVE_TRACK_ID_KEY = 'pitstop_velocity_active_track_id_v1';

const MAX_MEM_SAMPLE_CACHE = 16;
const runSamplesMemCache = new Map<string, VelocitySample[]>();
const persistedSampleSigMap = new Map<string, string>();
let sharedVelocityDbPromise: Promise<IDBDatabase> | null = null;

function rememberRunSamplesInMem(runId: string, samples: VelocitySample[]) {
  if (runSamplesMemCache.has(runId)) {
    runSamplesMemCache.delete(runId);
  }
  runSamplesMemCache.set(runId, samples);
  while (runSamplesMemCache.size > MAX_MEM_SAMPLE_CACHE) {
    const oldestKey = runSamplesMemCache.keys().next().value;
    if (!oldestKey) break;
    runSamplesMemCache.delete(oldestKey);
  }
}

function openVelocityDb(): Promise<IDBDatabase> {
  if (sharedVelocityDbPromise) return sharedVelocityDbPromise;
  sharedVelocityDbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB indisponível'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE);
      }
      if (!db.objectStoreNames.contains(STORE_RUN_SAMPLES)) {
        db.createObjectStore(STORE_RUN_SAMPLES);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        sharedVelocityDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      sharedVelocityDbPromise = null;
      reject(req.error ?? new Error('Erro ao abrir IndexedDB de Velocidade'));
    };
  });
  return sharedVelocityDbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openVelocityDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Falha ao ler IndexedDB'));
  });
}

async function idbSet<T>(storeName: string, key: string, value: T): Promise<void> {
  const db = await openVelocityDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Falha ao salvar IndexedDB'));
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openVelocityDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Falha ao remover IndexedDB'));
  });
}

function loadLegacyLocalStorage<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function stripRunToMeta(run: VelocityRun): VelocityRun {
  const count =
    run.samples.length > 0
      ? run.samples.length
      : typeof run.sampleCount === 'number'
        ? run.sampleCount
        : 0;
  return {
    ...run,
    sampleCount: count,
    samples: [],
  };
}

function getRunSampleSig(run: VelocityRun): string {
  return `${run.samples.length}:${run.totalMs}:${run.finishedAtMs}`;
}

export async function loadRunSamplesById(runId: string): Promise<VelocitySample[]> {
  if (!runId) return [];
  const cached = runSamplesMemCache.get(runId);
  if (cached) {
    rememberRunSamplesInMem(runId, cached);
    return cached;
  }
  try {
    const samples = await idbGet<VelocitySample[]>(STORE_RUN_SAMPLES, runId);
    if (Array.isArray(samples)) {
      rememberRunSamplesInMem(runId, samples);
      return samples;
    }
  } catch {
    // ignore IDB read failure
  }
  return [];
}

export async function loadRunsSamplesBatch(
  runIds: string[]
): Promise<Record<string, VelocitySample[]>> {
  const out: Record<string, VelocitySample[]> = {};
  const missingIds: string[] = [];
  for (const id of runIds) {
    if (!id) continue;
    const cached = runSamplesMemCache.get(id);
    if (cached) {
      rememberRunSamplesInMem(id, cached);
      out[id] = cached;
    } else {
      missingIds.push(id);
    }
  }
  if (missingIds.length === 0) return out;

  try {
    const db = await openVelocityDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_RUN_SAMPLES, 'readonly');
      const store = tx.objectStore(STORE_RUN_SAMPLES);
      let pending = missingIds.length;
      for (const id of missingIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const val = req.result;
          if (Array.isArray(val)) {
            rememberRunSamplesInMem(id, val);
            out[id] = val;
          } else {
            out[id] = [];
          }
          pending -= 1;
          if (pending === 0) resolve();
        };
        req.onerror = () => {
          out[id] = [];
          pending -= 1;
          if (pending === 0) resolve();
        };
      }
    });
  } catch {
    for (const id of missingIds) {
      out[id] = [];
    }
  }
  return out;
}

export async function hydrateTrackRuns(
  trackId: string,
  runs: VelocityRun[]
): Promise<VelocityRun[]> {
  const targetIds = runs
    .filter(
      (r) =>
        r.trackId === trackId &&
        r.samples.length === 0 &&
        (typeof r.sampleCount !== 'number' || r.sampleCount > 0)
    )
    .map((r) => r.id);
  if (targetIds.length === 0) return runs;

  const batch = await loadRunsSamplesBatch(targetIds);
  let changed = false;
  const next = runs.map((r) => {
    const loaded = batch[r.id];
    if (loaded && loaded.length > 0 && r.samples.length === 0) {
      changed = true;
      return { ...r, samples: loaded, sampleCount: loaded.length };
    }
    return r;
  });
  return changed ? next : runs;
}

export async function loadAllHydratedVelocityRuns(
  runs: VelocityRun[]
): Promise<VelocityRun[]> {
  const missingIds = runs
    .filter(
      (r) =>
        r.samples.length === 0 &&
        (typeof r.sampleCount !== 'number' || r.sampleCount > 0)
    )
    .map((r) => r.id);
  if (missingIds.length === 0) return runs;

  const batch = await loadRunsSamplesBatch(missingIds);
  return runs.map((r) => {
    if (r.samples.length > 0) return r;
    const loaded = batch[r.id];
    if (loaded && loaded.length > 0) {
      return { ...r, samples: loaded, sampleCount: loaded.length };
    }
    return r;
  });
}

export async function deleteRunSamples(runIds: string[]): Promise<void> {
  if (runIds.length === 0) return;
  for (const id of runIds) {
    runSamplesMemCache.delete(id);
    persistedSampleSigMap.delete(id);
  }
  try {
    const db = await openVelocityDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_RUN_SAMPLES, 'readwrite');
      const store = tx.objectStore(STORE_RUN_SAMPLES);
      for (const id of runIds) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

let legacyPurgePromise: Promise<{ removedTracks: number; clearedActive: boolean }> | null = null;
let legacyPurgeDone = false;

async function cleanSurveyGeoKeyFromStores(
  storageKey: string,
  removedTrackIds: Set<string>
): Promise<boolean> {
  let changed = false;

  const sanitizeSurveyPayload = (
    payload: unknown
  ): { cleaned: unknown; deleteKey: boolean; didChange: boolean } => {
    if (!payload || typeof payload !== 'object') {
      return { cleaned: payload, deleteKey: false, didChange: false };
    }
    const obj = payload as Record<string, unknown>;
    const geoObj =
      obj.geo && typeof obj.geo === 'object'
        ? (obj.geo as Record<string, unknown>)
        : obj;
    const rawTracks = Array.isArray(geoObj.tracks) ? (geoObj.tracks as VelocityTrack[]) : null;
    if (!rawTracks) {
      return { cleaned: payload, deleteKey: false, didChange: false };
    }

    const filteredTracks = rawTracks.filter((tr) => {
      if (isRemovedSerraVelhaTrack(tr)) {
        if (tr?.id) removedTrackIds.add(tr.id);
        return false;
      }
      return true;
    });

    if (filteredTracks.length === rawTracks.length) {
      return { cleaned: payload, deleteKey: false, didChange: false };
    }

    const waypoints = Array.isArray(geoObj.waypoints) ? geoObj.waypoints : [];
    if (filteredTracks.length === 0 && waypoints.length === 0) {
      return { cleaned: null, deleteKey: true, didChange: true };
    }

    const nextGeo = { ...geoObj, tracks: filteredTracks };
    if (obj.geo && typeof obj.geo === 'object') {
      const prevIdx =
        typeof obj.selectedTrackIdx === 'number' ? obj.selectedTrackIdx : 0;
      const nextIdx =
        filteredTracks.length === 0
          ? 0
          : Math.min(Math.max(0, Math.floor(prevIdx)), filteredTracks.length - 1);
      return {
        cleaned: { ...obj, geo: nextGeo, selectedTrackIdx: nextIdx },
        deleteKey: false,
        didChange: true,
      };
    }

    return { cleaned: nextGeo, deleteKey: false, didChange: true };
  };

  try {
    const idbVal = await idbKvGet<unknown>(storageKey);
    if (idbVal !== null) {
      const res = sanitizeSurveyPayload(idbVal);
      if (res.didChange) {
        changed = true;
        if (res.deleteKey) {
          await idbKvDelete(storageKey);
        } else {
          await idbKvSet(storageKey, res.cleaned);
        }
      }
    }
  } catch {
    // Ignore IDB KV cleanup errors
  }

  if (typeof window !== 'undefined') {
    try {
      const rawLs = window.localStorage.getItem(storageKey);
      if (rawLs) {
        const parsed = JSON.parse(rawLs) as unknown;
        const res = sanitizeSurveyPayload(parsed);
        if (res.didChange) {
          changed = true;
          if (res.deleteKey) {
            window.localStorage.removeItem(storageKey);
          } else {
            window.localStorage.setItem(storageKey, JSON.stringify(res.cleaned));
          }
        }
      }
    } catch {
      // Ignore LS parse errors
    }
  }

  return changed;
}

export async function purgeLegacySerraVelhaFromStorage(options?: {
  force?: boolean;
  dispatchEvent?: boolean;
}): Promise<{ removedTracks: number; clearedActive: boolean }> {
  if (legacyPurgeDone && !options?.force) {
    return { removedTracks: 0, clearedActive: false };
  }
  if (legacyPurgePromise) {
    return legacyPurgePromise;
  }

  legacyPurgePromise = (async () => {
    const removedTrackIds = new Set<string>([
      'demo_ss01',
      'demo_ss01_serra_velha',
      'ss01_serra_velha',
    ]);
    let removedTracks = 0;
    let clearedActive = false;
    let remainingTracks: VelocityTrack[] = [];

    // 1. Limpa IndexedDB principal de Velocidade (pistas + voltas + amostras)
    try {
      const [storedTracks, storedMetaRuns, storedLegacyRuns] = await Promise.all([
        idbGet<VelocityTrack[]>(STORE_STATE, KEY_TRACKS),
        idbGet<VelocityRun[]>(STORE_STATE, KEY_RUNS_META),
        idbGet<VelocityRun[]>(STORE_STATE, KEY_RUNS_LEGACY),
      ]);

      if (Array.isArray(storedTracks)) {
        const cleanedTracks = storedTracks.filter((tr) => {
          if (isRemovedSerraVelhaTrack(tr)) {
            if (tr?.id) removedTrackIds.add(tr.id);
            removedTracks += 1;
            return false;
          }
          return true;
        });
        remainingTracks = dedupeTracksByFingerprint(cleanedTracks);
        if (cleanedTracks.length !== storedTracks.length) {
          await idbSet(STORE_STATE, KEY_TRACKS, remainingTracks);
        }
      }

      const removedRunIds: string[] = [];
      const isSerraVelhaRun = (r: VelocityRun | null | undefined) =>
        Boolean(
          r &&
            (removedTrackIds.has(r.trackId) ||
              isRemovedSerraVelhaTrack({
                id: r.trackId,
                name: (r as { trackName?: unknown }).trackName,
              }))
        );

      if (Array.isArray(storedMetaRuns)) {
        const cleanedRuns = storedMetaRuns.filter((r) => {
          if (isSerraVelhaRun(r)) {
            if (r?.id) removedRunIds.push(r.id);
            return false;
          }
          return true;
        });
        if (cleanedRuns.length !== storedMetaRuns.length) {
          await idbSet(STORE_STATE, KEY_RUNS_META, cleanedRuns);
        }
      }

      if (Array.isArray(storedLegacyRuns)) {
        const cleanedLegacy = storedLegacyRuns.filter((r) => {
          if (isSerraVelhaRun(r)) {
            if (r?.id) removedRunIds.push(r.id);
            return false;
          }
          return true;
        });
        if (cleanedLegacy.length !== storedLegacyRuns.length) {
          if (cleanedLegacy.length === 0) {
            await idbDelete(STORE_STATE, KEY_RUNS_LEGACY);
          } else {
            await idbSet(STORE_STATE, KEY_RUNS_LEGACY, cleanedLegacy);
          }
        }
      }

      if (removedRunIds.length > 0) {
        await deleteRunSamples(removedRunIds);
      }
    } catch {
      // Ignore IDB unavailability
    }

    // 2. Limpa armazenamento de Levantamento (Survey) em IDB KV e localStorage
    await Promise.all([
      cleanSurveyGeoKeyFromStores('pitstop_survey_imported_geo_v1', removedTrackIds),
      cleanSurveyGeoKeyFromStores(SURVEY_GEO_KEY, removedTrackIds),
    ]);

    // 3. Limpa chaves legadas no localStorage (pistas, voltas, cartela, gps, pistas ocultas)
    if (typeof window !== 'undefined') {
      try {
        const rawLsTracks = window.localStorage.getItem(LEGACY_TRACKS_LS_KEY);
        if (rawLsTracks) {
          const parsedLsTracks = JSON.parse(rawLsTracks) as VelocityTrack[];
          if (Array.isArray(parsedLsTracks)) {
            const cleanedLsTracks = parsedLsTracks.filter((tr) => {
              if (isRemovedSerraVelhaTrack(tr)) {
                if (tr?.id) removedTrackIds.add(tr.id);
                removedTracks += 1;
                return false;
              }
              return true;
            });
            if (remainingTracks.length === 0 && cleanedLsTracks.length > 0) {
              remainingTracks = dedupeTracksByFingerprint(cleanedLsTracks);
            }
            if (cleanedLsTracks.length !== parsedLsTracks.length) {
              if (cleanedLsTracks.length === 0) {
                window.localStorage.removeItem(LEGACY_TRACKS_LS_KEY);
              } else {
                window.localStorage.setItem(LEGACY_TRACKS_LS_KEY, JSON.stringify(cleanedLsTracks));
              }
            }
          }
        }
      } catch {
        // Ignore parse error
      }

      try {
        const rawLsRuns = window.localStorage.getItem(LEGACY_RUNS_LS_KEY);
        if (rawLsRuns) {
          const parsedLsRuns = JSON.parse(rawLsRuns) as VelocityRun[];
          if (Array.isArray(parsedLsRuns)) {
            const cleanedLsRuns = parsedLsRuns.filter(
              (r) =>
                !r ||
                (!removedTrackIds.has(r.trackId) &&
                  !isRemovedSerraVelhaTrack({
                    id: r.trackId,
                    name: (r as { trackName?: unknown }).trackName,
                  }))
            );
            if (cleanedLsRuns.length !== parsedLsRuns.length) {
              if (cleanedLsRuns.length === 0) {
                window.localStorage.removeItem(LEGACY_RUNS_LS_KEY);
              } else {
                window.localStorage.setItem(LEGACY_RUNS_LS_KEY, JSON.stringify(cleanedLsRuns));
              }
            }
          }
        }
      } catch {
        // Ignore parse error
      }

      try {
        const rawCartela = window.localStorage.getItem(CARTELA_LS_KEY);
        if (rawCartela) {
          const parsedCartela = JSON.parse(rawCartela) as Record<string, unknown>;
          if (parsedCartela && typeof parsedCartela === 'object' && !Array.isArray(parsedCartela)) {
            let cartelaChanged = false;
            for (const key of Object.keys(parsedCartela)) {
              if (removedTrackIds.has(key) || isRemovedSerraVelhaTrack({ id: key, name: '' })) {
                delete parsedCartela[key];
                cartelaChanged = true;
              }
            }
            if (cartelaChanged) {
              if (Object.keys(parsedCartela).length === 0) {
                window.localStorage.removeItem(CARTELA_LS_KEY);
              } else {
                window.localStorage.setItem(CARTELA_LS_KEY, JSON.stringify(parsedCartela));
              }
            }
          }
        }
      } catch {
        // Ignore parse error
      }

      try {
        const rawHidden = window.localStorage.getItem('pitstop_survey_hidden_track_ids_v1');
        if (rawHidden) {
          const parsedHidden = JSON.parse(rawHidden) as string[];
          if (Array.isArray(parsedHidden)) {
            const cleanedHidden = parsedHidden.filter(
              (id) => !removedTrackIds.has(id) && !isRemovedSerraVelhaTrack({ id, name: '' })
            );
            if (cleanedHidden.length !== parsedHidden.length) {
              window.localStorage.setItem(
                'pitstop_survey_hidden_track_ids_v1',
                JSON.stringify(cleanedHidden)
              );
            }
          }
        }
      } catch {
        // Ignore parse error
      }

      try {
        const rawLastPos = window.localStorage.getItem('pitstop_last_gps_pos_v1');
        if (rawLastPos) {
          const parsedPos = JSON.parse(rawLastPos) as { lat?: number; lon?: number };
          if (isEstradaDaGraciosaCoord(parsedPos?.lat, parsedPos?.lon)) {
            window.localStorage.removeItem('pitstop_last_gps_pos_v1');
          }
        }
      } catch {
        // Ignore parse error
      }

      // 4. Se a pistaAtiva apontar para SS-01 Serra Velha, redefine para a primeira pista real ou limpa
      const currentActiveId = loadActiveVelocityTrackId();
      if (
        currentActiveId &&
        (removedTrackIds.has(currentActiveId) ||
          isRemovedSerraVelhaTrack({ id: currentActiveId, name: '' }))
      ) {
        const preferredFallback =
          remainingTracks.find(
            (t) =>
              t.id === 'demo_shakedown_erb2026' ||
              t.name.toLowerCase().includes('shakedown')
          ) ??
          remainingTracks[0] ??
          null;
        saveActiveVelocityTrackId(preferredFallback ? preferredFallback.id : '');
        clearedActive = true;
      }

      if ((removedTracks > 0 || clearedActive) && options?.dispatchEvent) {
        try {
          window.dispatchEvent(new Event('pitstop:velocity-db-updated'));
        } catch {
          // Ignore dispatch error
        }
      }
    }

    legacyPurgeDone = true;
    return { removedTracks, clearedActive };
  })().finally(() => {
    legacyPurgePromise = null;
  });

  return legacyPurgePromise;
}

export async function loadVelocityDatabase(): Promise<{
  tracks: VelocityTrack[];
  runs: VelocityRun[];
}> {
  try {
    await purgeLegacySerraVelhaFromStorage();

    const [storedTracks, storedMetaRuns] = await Promise.all([
      idbGet<VelocityTrack[]>(STORE_STATE, KEY_TRACKS),
      idbGet<VelocityRun[]>(STORE_STATE, KEY_RUNS_META),
    ]);

    let tracks: VelocityTrack[] = Array.isArray(storedTracks)
      ? storedTracks.filter((tr) => !isRemovedSerraVelhaTrack(tr))
      : [];
    let metaRuns: VelocityRun[] | null = Array.isArray(storedMetaRuns)
      ? storedMetaRuns.filter(
          (r) =>
            !isRemovedSerraVelhaTrack({
              id: r.trackId,
              name: (r as { trackName?: unknown }).trackName,
            })
        )
      : null;

    // Migrate from legacy runs_v1 in IndexedDB or legacy localStorage keys transparently
    if (!metaRuns) {
      const legacyIdbRuns = await idbGet<VelocityRun[]>(STORE_STATE, KEY_RUNS_LEGACY);
      const legacyLsTracks = loadLegacyLocalStorage<VelocityTrack>(LEGACY_TRACKS_LS_KEY);
      const legacyLsRuns = loadLegacyLocalStorage<VelocityRun>(LEGACY_RUNS_LS_KEY);

      if (tracks.length === 0 && legacyLsTracks.length > 0) {
        tracks = legacyLsTracks.map((tr) =>
          tr.baseTrace && tr.baseTrace.length >= 12
            ? { ...tr, baseTrace: compactVelocitySamples(tr.baseTrace, 1.5) }
            : tr
        );
        await idbSet(STORE_STATE, KEY_TRACKS, tracks);
      }

      const sourceLegacyRuns =
        Array.isArray(legacyIdbRuns) && legacyIdbRuns.length > 0 ? legacyIdbRuns : legacyLsRuns;

      if (sourceLegacyRuns.length > 0) {
        const db = await openVelocityDb();
        const compactedList: VelocityRun[] = sourceLegacyRuns.slice(0, 60).map((r) => {
          const compacted = compactRunSamplesPreservingTraps(
            Array.isArray(r.samples) ? r.samples : [],
            r.splitTimesMs,
            1.5
          );
          rememberRunSamplesInMem(r.id, compacted);
          const nextRun: VelocityRun = {
            ...r,
            samples: compacted,
            sampleCount: compacted.length,
          };
          persistedSampleSigMap.set(r.id, getRunSampleSig(nextRun));
          return nextRun;
        });

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([STORE_STATE, STORE_RUN_SAMPLES], 'readwrite');
          const stateStore = tx.objectStore(STORE_STATE);
          const sampleStore = tx.objectStore(STORE_RUN_SAMPLES);
          for (const run of compactedList) {
            sampleStore.put(run.samples, run.id);
          }
          stateStore.put(compactedList.map(stripRunToMeta), KEY_RUNS_META);
          stateStore.delete(KEY_RUNS_LEGACY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        metaRuns = compactedList.map(stripRunToMeta);
      } else {
        metaRuns = [];
      }

      try {
        window.localStorage.removeItem(LEGACY_TRACKS_LS_KEY);
        window.localStorage.removeItem(LEGACY_RUNS_LS_KEY);
      } catch {
        // Ignore cleanup errors
      }
    }

    // Hydrate bestRun + lastRun for the active track immediately so predictive delta & map work at once
    const storedActiveId = loadActiveVelocityTrackId();
    const validStoredActive =
      storedActiveId &&
      !isRemovedSerraVelhaTrack({ id: storedActiveId, name: '' }) &&
      tracks.some((t) => t.id === storedActiveId)
        ? storedActiveId
        : null;
    const preferredTrack =
      tracks.find(
        (t) =>
          t.id === 'demo_shakedown_erb2026' || t.name.toLowerCase().includes('shakedown')
      ) ?? tracks[0];
    const activeTrackId = validStoredActive ?? preferredTrack?.id ?? null;

    if (activeTrackId && metaRuns.length > 0) {
      const trackRuns = metaRuns
        .filter((r) => r.trackId === activeTrackId)
        .sort((a, b) => a.startedAtMs - b.startedAtMs);
      const best = [...trackRuns]
        .filter((r) => r.totalMs > 0)
        .sort((a, b) => a.totalMs - b.totalMs)[0];
      const last = trackRuns[trackRuns.length - 1];
      const idsToHydrate = Array.from(
        new Set([best?.id, last?.id].filter((x): x is string => Boolean(x)))
      );
      if (idsToHydrate.length > 0) {
        const samplesMap = await loadRunsSamplesBatch(idsToHydrate);
        metaRuns = metaRuns.map((r) => {
          const loaded = samplesMap[r.id];
          if (loaded && loaded.length > 0) {
            return { ...r, samples: loaded, sampleCount: loaded.length };
          }
          return r;
        });
      }
    }

    const dedupedTracks = dedupeTracksByFingerprint(tracks);
    if (dedupedTracks.length !== tracks.length) {
      tracks = dedupedTracks;
      void idbSet(STORE_STATE, KEY_TRACKS, tracks).catch(() => {});
    } else {
      tracks = dedupedTracks;
    }

    return { tracks, runs: metaRuns };
  } catch {
    return {
      tracks: dedupeTracksByFingerprint(loadLegacyLocalStorage<VelocityTrack>(LEGACY_TRACKS_LS_KEY)),
      runs: loadLegacyLocalStorage<VelocityRun>(LEGACY_RUNS_LS_KEY).filter(
        (r) =>
          !isRemovedSerraVelhaTrack({
            id: r.trackId,
            name: (r as { trackName?: unknown }).trackName,
          })
      ),
    };
  }
}

export async function persistVelocityTracks(tracks: VelocityTrack[]): Promise<void> {
  const deduped = dedupeTracksByFingerprint(tracks.filter((t) => !isRemovedSerraVelhaTrack(t)));
  const compacted = deduped.map((t) =>
    t.baseTrace && t.baseTrace.length >= 16
      ? { ...t, baseTrace: compactVelocitySamples(t.baseTrace, 1.5) }
      : t
  );
  try {
    await idbSet(STORE_STATE, KEY_TRACKS, compacted);
  } catch {
    try {
      window.localStorage.setItem(LEGACY_TRACKS_LS_KEY, JSON.stringify(compacted));
    } catch {
      // Ignore quota errors
    }
  }
}

export async function persistVelocityRuns(runs: VelocityRun[]): Promise<void> {
  const capped = runs.slice(0, 200);
  try {
    const db = await openVelocityDb();
    const toWriteSamples: Array<{ id: string; samples: VelocitySample[] }> = [];
    const metaList: VelocityRun[] = capped.map((r) => {
      if (r.samples.length > 0) {
        const compacted = compactRunSamplesPreservingTraps(r.samples, r.splitTimesMs, 1.5);
        rememberRunSamplesInMem(r.id, compacted);
        const sig = `${compacted.length}:${r.totalMs}:${r.finishedAtMs}`;
        if (persistedSampleSigMap.get(r.id) !== sig) {
          persistedSampleSigMap.set(r.id, sig);
          toWriteSamples.push({ id: r.id, samples: compacted });
        }
        return {
          ...r,
          sampleCount: compacted.length,
          samples: [],
        };
      }
      return stripRunToMeta(r);
    });

    const keepIds = new Set(capped.map((r) => r.id));

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_STATE, STORE_RUN_SAMPLES], 'readwrite');
      const stateStore = tx.objectStore(STORE_STATE);
      const sampleStore = tx.objectStore(STORE_RUN_SAMPLES);
      for (const item of toWriteSamples) {
        sampleStore.put(item.samples, item.id);
      }
      stateStore.put(metaList, KEY_RUNS_META);
      const keysReq = sampleStore.getAllKeys();
      keysReq.onsuccess = () => {
        const existingKeys = keysReq.result as IDBValidKey[];
        for (const k of existingKeys) {
          if (typeof k === 'string' && !keepIds.has(k)) {
            sampleStore.delete(k);
            runSamplesMemCache.delete(k);
            persistedSampleSigMap.delete(k);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    // Ensure unused old key is cleared if ever leftover
    void idbDelete(STORE_STATE, KEY_RUNS_LEGACY).catch(() => {});
  } catch {
    try {
      window.localStorage.setItem(LEGACY_RUNS_LS_KEY, JSON.stringify(capped.slice(0, 20)));
    } catch {
      // Ignore quota errors
    }
  }
}

export function loadActiveVelocityTrackId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_TRACK_ID_KEY);
  } catch {
    return null;
  }
}

export function saveActiveVelocityTrackId(trackId: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (!trackId || isRemovedSerraVelhaTrack({ id: trackId, name: '' })) {
      window.localStorage.removeItem(ACTIVE_TRACK_ID_KEY);
    } else {
      window.localStorage.setItem(ACTIVE_TRACK_ID_KEY, trackId);
    }
  } catch {
    // Ignore storage errors
  }
}

const WAYPOINTS_LS_KEY = 'pitstop_velocity_waypoints_v1';
const CARTELA_LS_KEY = 'pitstop_velocity_cartela_v1';
const SURVEY_GEO_KEY = 'pitstop_survey_geo_import_v1';
export const WAYPOINTS_UPDATED_EVENT = 'pitstop:waypoints-updated';

export interface StoredGeoWaypoint {
  id: string;
  name: string;
  description?: string;
  lat: number;
  lon: number;
  ele?: number;
  color?: string;
  folderId?: string;
  folderName?: string;
}

export function loadRallyWaypointsShared(): StoredGeoWaypoint[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WAYPOINTS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredGeoWaypoint[]) : [];
  } catch {
    return [];
  }
}

export function saveRallyWaypointsShared(
  wps: StoredGeoWaypoint[],
  dispatchEvent = true
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WAYPOINTS_LS_KEY, JSON.stringify(wps));
    if (dispatchEvent) {
      window.dispatchEvent(new Event(WAYPOINTS_UPDATED_EVENT));
    }
  } catch {
    // Ignore storage error
  }
}

export function mergeAndSaveRallyWaypointsShared(
  incoming: StoredGeoWaypoint[]
): StoredGeoWaypoint[] {
  const existing = loadRallyWaypointsShared();
  const byKey = new Map<string, StoredGeoWaypoint>();
  for (const wp of existing) {
    const k = `${wp.name.trim().toLowerCase()}::${wp.lat.toFixed(4)},${wp.lon.toFixed(4)}`;
    byKey.set(k, wp);
  }
  for (const wp of incoming) {
    const k = `${wp.name.trim().toLowerCase()}::${wp.lat.toFixed(4)},${wp.lon.toFixed(4)}`;
    byKey.set(k, wp);
  }
  const merged = Array.from(byKey.values());
  saveRallyWaypointsShared(merged, true);
  return merged;
}

export async function hasSavedTracksOrFolders(): Promise<boolean> {
  try {
    const db = await loadVelocityDatabase();
    if (db.tracks.length > 0) return true;
  } catch {
    // Fallback below
  }

  try {
    if (typeof window !== 'undefined') {
      const legacyTracks = loadLegacyLocalStorage<VelocityTrack>(LEGACY_TRACKS_LS_KEY);
      if (legacyTracks.length > 0) return true;

      const rawWp = window.localStorage.getItem(WAYPOINTS_LS_KEY);
      if (rawWp) {
        const parsedWp = JSON.parse(rawWp);
        if (Array.isArray(parsedWp) && parsedWp.length > 0) return true;
      }

      const rawSurvey = window.localStorage.getItem(SURVEY_GEO_KEY);
      if (rawSurvey) {
        const parsedSurvey = JSON.parse(rawSurvey) as {
          tracks?: unknown[];
          waypoints?: unknown[];
        };
        if (
          (Array.isArray(parsedSurvey?.tracks) && parsedSurvey.tracks.length > 0) ||
          (Array.isArray(parsedSurvey?.waypoints) && parsedSurvey.waypoints.length > 0)
        ) {
          return true;
        }
      }
    }
  } catch {
    // Ignore parse errors
  }

  try {
    const idbSurvey = await idbKvGet<{ tracks?: unknown[]; waypoints?: unknown[] }>(SURVEY_GEO_KEY);
    if (
      (Array.isArray(idbSurvey?.tracks) && idbSurvey.tracks.length > 0) ||
      (Array.isArray(idbSurvey?.waypoints) && idbSurvey.waypoints.length > 0)
    ) {
      return true;
    }
  } catch {
    // Ignore IDB errors
  }

  return false;
}

export async function clearAllTracksAndSessionsStorage(): Promise<void> {
  runSamplesMemCache.clear();
  persistedSampleSigMap.clear();

  try {
    const db = await openVelocityDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_STATE, STORE_RUN_SAMPLES], 'readwrite');
      tx.objectStore(STORE_STATE).clear();
      tx.objectStore(STORE_RUN_SAMPLES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB errors
  }

  await idbKvDelete(SURVEY_GEO_KEY);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LEGACY_TRACKS_LS_KEY);
      window.localStorage.removeItem(LEGACY_RUNS_LS_KEY);
      window.localStorage.removeItem(ACTIVE_TRACK_ID_KEY);
      window.localStorage.removeItem(WAYPOINTS_LS_KEY);
      window.localStorage.removeItem(CARTELA_LS_KEY);
      window.localStorage.removeItem(SURVEY_GEO_KEY);
    } catch {
      // Ignore storage errors
    }

    try {
      window.dispatchEvent(new Event('pitstop:velocity-db-updated'));
      window.dispatchEvent(new Event(WAYPOINTS_UPDATED_EVENT));
    } catch {
      // Ignore dispatch error
    }
  }
}
