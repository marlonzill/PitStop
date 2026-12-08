import {
  getOrCreateDeviceIdentitySync,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
} from './deviceLicenseService';
import type { GeoWaypoint } from '../utils/geoKmlParser';
import {
  areTracksMatchingFingerprintOrNameDist,
  compactRunSamplesPreservingTraps,
  dedupeTracksByFingerprint,
  ensureAutoTrapsFromBaseTrace,
  generateTrackFingerprint,
  haversineMetersVel,
  isRemovedSerraVelhaTrack,
  type VelocityRun,
  type VelocitySample,
  type VelocityTrack,
  type VelocityTrap,
} from '../utils/velocityEngine';
import {
  loadVelocityDatabase,
  mergeAndSaveRallyWaypointsShared,
  persistVelocityRuns,
  persistVelocityTracks,
  type StoredGeoWaypoint,
} from '../utils/velocityStorage';

export interface CloudTrackCoord {
  lat: number;
  lon: number;
  distKm?: number;
}

export const CLOUD_DEFAULT_FOLDER_NAME = 'Pistas Avulsas';

export function normalizeCloudFolderName(rawName: unknown): string {
  if (typeof rawName !== 'string') return CLOUD_DEFAULT_FOLDER_NAME;
  const trimmed = rawName.trim();
  if (!trimmed) return CLOUD_DEFAULT_FOLDER_NAME;
  const lower = trimmed.toLowerCase();
  if (lower === 'pistas avulsas' || lower === 'especiais avulsas' || lower === 'avulsas') {
    return CLOUD_DEFAULT_FOLDER_NAME;
  }
  return trimmed.slice(0, 120);
}

export interface PistaNuvemRecord {
  id?: string | number;
  nome: string;
  distancia: number;
  coordenadas: CloudTrackCoord[];
  parciais: VelocityTrap[];
  device_id: string;
  aprovada: boolean;
  criado_em: string;
  cidade_estado?: string;
  piso?: string;
  autor?: string;
  folder_name: string;
  pasta_nome?: string;
  fingerprint?: string;
  waypoints?: GeoWaypoint[];
}

export const PISTAS_NUVEM_UNIQUE_CONSTRAINT_SQL = `-- Trava anti-duplicata + coluna folder_name na tabela public.pistas_nuvem (Execute no SQL Editor do Supabase)
alter table public.pistas_nuvem add column if not exists folder_name text default 'Pistas Avulsas';
alter table public.pistas_nuvem add column if not exists rali_nome text;
alter table public.pistas_nuvem add column if not exists fingerprint text;

-- Remove duplicatas atuais mantendo apenas a mais antiga (original)
delete from public.pistas_nuvem a
using public.pistas_nuvem b
where a.id <> b.id
  and lower(btrim(regexp_replace(a.nome, '\\s+', ' ', 'g'))) = lower(btrim(regexp_replace(b.nome, '\\s+', ' ', 'g')))
  and round(a.distancia::numeric, 1) = round(b.distancia::numeric, 1)
  and (a.criado_em > b.criado_em or (a.criado_em = b.criado_em and a.id > b.id));

create unique index if not exists pistas_nuvem_fingerprint_uidx
  on public.pistas_nuvem (fingerprint)
  where fingerprint is not null and fingerprint <> '';

create unique index if not exists pistas_nuvem_nome_dist_uidx
  on public.pistas_nuvem (
    lower(btrim(regexp_replace(nome, '\\s+', ' ', 'g'))),
    round(distancia::numeric, 1)
  );

notify pgrst, 'reload schema';`;

export const PISTAS_NUVEM_SETUP_SQL = `-- Execute no SQL Editor do Supabase (PitStop Sports)
create table if not exists public.pistas_nuvem (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  distancia double precision not null default 0,
  coordenadas jsonb not null default '[]'::jsonb,
  parciais jsonb not null default '[]'::jsonb,
  device_id text not null default '',
  aprovada boolean not null default true,
  cidade text,
  cidade_estado text,
  piso text,
  autor text,
  folder_name text default 'Pistas Avulsas',
  rali_nome text,
  pasta_nome text,
  fingerprint text,
  evento text,
  dados_json jsonb,
  criado_em timestamptz not null default now()
);

alter table public.pistas_nuvem add column if not exists cidade text;
alter table public.pistas_nuvem add column if not exists cidade_estado text;
alter table public.pistas_nuvem add column if not exists piso text;
alter table public.pistas_nuvem add column if not exists autor text;
alter table public.pistas_nuvem add column if not exists folder_name text default 'Pistas Avulsas';
alter table public.pistas_nuvem add column if not exists rali_nome text;
alter table public.pistas_nuvem add column if not exists pasta_nome text;
alter table public.pistas_nuvem add column if not exists fingerprint text;
alter table public.pistas_nuvem add column if not exists evento text;
alter table public.pistas_nuvem add column if not exists dados_json jsonb;

create unique index if not exists pistas_nuvem_fingerprint_uidx
  on public.pistas_nuvem (fingerprint)
  where fingerprint is not null and fingerprint <> '';

create unique index if not exists pistas_nuvem_nome_dist_uidx
  on public.pistas_nuvem (
    lower(btrim(regexp_replace(nome, '\\s+', ' ', 'g'))),
    round(distancia::numeric, 1)
  );

alter table public.pistas_nuvem enable row level security;

drop policy if exists "pistas_nuvem_select_public" on public.pistas_nuvem;
create policy "pistas_nuvem_select_public"
  on public.pistas_nuvem for select to anon, authenticated using (true);

drop policy if exists "pistas_nuvem_insert_public" on public.pistas_nuvem;
create policy "pistas_nuvem_insert_public"
  on public.pistas_nuvem for insert to anon, authenticated with check (true);

drop policy if exists "pistas_nuvem_update_public" on public.pistas_nuvem;
create policy "pistas_nuvem_update_public"
  on public.pistas_nuvem for update to anon, authenticated using (true) with check (true);

drop policy if exists "pistas_nuvem_delete_public" on public.pistas_nuvem;
create policy "pistas_nuvem_delete_public"
  on public.pistas_nuvem for delete to anon, authenticated using (true);

notify pgrst, 'reload schema';`;

export class CloudTracksTableMissingError extends Error {
  readonly isMissingTable = true;

  constructor(
    message = 'A tabela public.pistas_nuvem ainda não existe no Supabase. Crie-a usando o SQL de configuração abaixo.'
  ) {
    super(message);
    this.name = 'CloudTracksTableMissingError';
  }
}

export function isMissingCloudTracksTableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof CloudTracksTableMissingError) return true;
  if (typeof err === 'object' && 'isMissingTable' in err && (err as { isMissingTable?: boolean }).isMissingTable) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('404') ||
    msg.includes('PGRST205') ||
    msg.includes('42P01') ||
    msg.toLowerCase().includes('pistas_nuvem') && msg.toLowerCase().includes('not found')
  );
}

async function isMissingTableResponse(res: Response): Promise<boolean> {
  if (res.status === 404) return true;
  try {
    const text = (await res.clone().text()).toLowerCase();
    return (
      text.includes('pgrst205') ||
      text.includes('42p01') ||
      text.includes('could not find the table') ||
      text.includes('relation "public.pistas_nuvem" does not exist')
    );
  } catch {
    return false;
  }
}

async function isSchemaColumnMismatchResponse(res: Response): Promise<boolean> {
  if (res.status !== 400) return false;
  try {
    const text = (await res.clone().text()).toLowerCase();
    return (
      text.includes('pgrst204') ||
      text.includes('42703') ||
      text.includes('column') ||
      text.includes('schema cache')
    );
  } catch {
    return false;
  }
}

const FETCH_TIMEOUT_MS = 9000;
const MAX_CLOUD_COORDS = 200;

function getSupabaseHeaders(): Record<string, string> {
  return {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
    'Content-Type': 'application/json',
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function isValidCoord(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function parseJsonField<T>(value: unknown, fallback: T): T {
  if (Array.isArray(value)) return value as T;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return (parsed as T) ?? fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeCloudRow(raw: Record<string, unknown>): PistaNuvemRecord {
  const rawCoords = parseJsonField<unknown[]>(raw.coordenadas, []);
  const coordenadas: CloudTrackCoord[] = rawCoords
    .map((pt) => {
      if (!pt || typeof pt !== 'object') return null;
      const obj = pt as Record<string, unknown>;
      const lat = Number(obj.lat);
      const lon = Number(obj.lon);
      if (!isValidCoord(lat, lon)) return null;
      const distKm =
        typeof obj.distKm === 'number' && Number.isFinite(obj.distKm)
          ? Number(obj.distKm.toFixed(3))
          : undefined;
      return distKm !== undefined ? { lat, lon, distKm } : { lat, lon };
    })
    .filter((pt): pt is CloudTrackCoord => pt !== null);

  const rawTraps = parseJsonField<unknown[]>(raw.parciais, []);
  const parciais: VelocityTrap[] = rawTraps
    .map((tr, idx): VelocityTrap | null => {
      if (!tr || typeof tr !== 'object') return null;
      const obj = tr as Record<string, unknown>;
      const lat = Number(obj.lat);
      const lon = Number(obj.lon);
      if (!isValidCoord(lat, lon)) return null;
      const kind =
        obj.kind === 'start' ||
        obj.kind === 'split' ||
        obj.kind === 'finish' ||
        obj.kind === 'start_finish'
          ? obj.kind
          : 'split';
      return {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `trap_${idx}_${Date.now()}`,
        name: typeof obj.name === 'string' && obj.name ? obj.name : `Marco ${idx + 1}`,
        kind,
        lat,
        lon,
        bearingDeg:
          typeof obj.bearingDeg === 'number' && Number.isFinite(obj.bearingDeg)
            ? obj.bearingDeg
            : 0,
        widthM:
          typeof obj.widthM === 'number' && Number.isFinite(obj.widthM) && obj.widthM > 0
            ? obj.widthM
            : 40,
        unidirectional: typeof obj.unidirectional === 'boolean' ? obj.unidirectional : true,
      };
    })
    .filter((tr): tr is VelocityTrap => tr !== null);

  const distanciaNum = Number(raw.distancia);
  const idVal =
    typeof raw.id === 'string' || typeof raw.id === 'number' ? raw.id : undefined;

  const normalizedName =
    typeof raw.nome === 'string' && raw.nome.trim()
      ? raw.nome.trim().slice(0, 120)
      : 'Pista Sem Nome';
  const normalizedDist =
    Number.isFinite(distanciaNum) && distanciaNum >= 0
      ? Number(distanciaNum.toFixed(3))
      : 0;
  const rawFingerprint =
    typeof raw.fingerprint === 'string' && raw.fingerprint.trim()
      ? raw.fingerprint.trim()
      : generateTrackFingerprint({
          nome: normalizedName,
          distancia: normalizedDist,
          coordenadas,
          parciais,
        });

  const rawDadosJson =
    raw.dados_json && typeof raw.dados_json === 'object'
      ? (raw.dados_json as Record<string, unknown>)
      : typeof raw.dados_json === 'string' && raw.dados_json.trim().startsWith('{')
        ? (() => {
            try {
              return JSON.parse(raw.dados_json) as Record<string, unknown>;
            } catch {
              return null;
            }
          })()
        : null;

  const rawFolderCandidate =
    (typeof raw.folder_name === 'string' && raw.folder_name.trim()) ||
    (typeof raw.rali_nome === 'string' && raw.rali_nome.trim()) ||
    (typeof raw.evento === 'string' && raw.evento.trim()) ||
    (typeof raw.event_name === 'string' && raw.event_name.trim()) ||
    (typeof raw.rally_name === 'string' && raw.rally_name.trim()) ||
    (typeof raw.pasta_nome === 'string' && raw.pasta_nome.trim()) ||
    (typeof rawDadosJson?.folder_name === 'string' && rawDadosJson.folder_name.trim()) ||
    (typeof rawDadosJson?.pasta_nome === 'string' && rawDadosJson.pasta_nome.trim()) ||
    undefined;

  const normalizedFolder = normalizeCloudFolderName(rawFolderCandidate);

  const cityState =
    (typeof raw.cidade_estado === 'string' && raw.cidade_estado.trim()) ||
    (typeof raw.cidade === 'string' && raw.cidade.trim()) ||
    (typeof rawDadosJson?.cidade_estado === 'string' && rawDadosJson.cidade_estado.trim()) ||
    undefined;

  const rawWaypointsCandidate = Array.isArray(raw.waypoints)
    ? raw.waypoints
    : Array.isArray(rawDadosJson?.waypoints)
      ? rawDadosJson.waypoints
      : [];
  const parsedWaypoints: GeoWaypoint[] = rawWaypointsCandidate
    .map((wp, idx): GeoWaypoint | null => {
      if (!wp || typeof wp !== 'object') return null;
      const obj = wp as Record<string, unknown>;
      const lat = Number(obj.lat);
      const lon = Number(obj.lon);
      if (!isValidCoord(lat, lon)) return null;
      const wpName =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim().slice(0, 120)
          : `Ponto ${idx + 1}`;
      return {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `cloud_wp_${idx}_${wpName.slice(0, 16)}`,
        name: wpName,
        description: typeof obj.description === 'string' && obj.description.trim() ? obj.description.trim() : undefined,
        lat,
        lon,
        color: typeof obj.color === 'string' && obj.color.trim() ? obj.color.trim() : undefined,
        folderName: normalizedFolder !== CLOUD_DEFAULT_FOLDER_NAME ? normalizedFolder : undefined,
      };
    })
    .filter((wp): wp is GeoWaypoint => wp !== null);

  return {
    id: idVal,
    nome: normalizedName,
    distancia: normalizedDist,
    coordenadas,
    parciais,
    device_id: typeof raw.device_id === 'string' ? raw.device_id.trim() : '',
    aprovada: raw.aprovada !== false,
    criado_em:
      typeof raw.criado_em === 'string' && raw.criado_em
        ? raw.criado_em
        : new Date().toISOString(),
    cidade_estado: cityState,
    piso: typeof raw.piso === 'string' && raw.piso.trim() ? raw.piso.trim() : undefined,
    autor: typeof raw.autor === 'string' && raw.autor.trim() ? raw.autor.trim() : undefined,
    folder_name: normalizedFolder,
    pasta_nome: normalizedFolder,
    fingerprint: rawFingerprint,
    ...(parsedWaypoints.length > 0 ? { waypoints: parsedWaypoints } : {}),
  };
}

function getOrderedTrackTraps(track: VelocityTrack): VelocityTrap[] {
  const rank = (kind: VelocityTrap['kind']) => {
    if (kind === 'start' || kind === 'start_finish') return 0;
    if (kind === 'split') return 1;
    return 2;
  };
  return [...track.traps].sort((a, b) => rank(a.kind) - rank(b.kind));
}

function compressTrackCoords(track: VelocityTrack): CloudTrackCoord[] {
  const trace = track.baseTrace ?? [];
  const validTrace = trace.filter((p) => isValidCoord(p.lat, p.lon));

  if (validTrace.length >= 2) {
    if (validTrace.length <= MAX_CLOUD_COORDS) {
      return validTrace.map((p) => ({
        lat: Number(p.lat.toFixed(6)),
        lon: Number(p.lon.toFixed(6)),
        distKm: Number((p.distKm || 0).toFixed(3)),
      }));
    }
    const sampled: CloudTrackCoord[] = [];
    const lastIdx = validTrace.length - 1;
    for (let i = 0; i < MAX_CLOUD_COORDS; i += 1) {
      const idx = Math.round((i / (MAX_CLOUD_COORDS - 1)) * lastIdx);
      const p = validTrace[idx];
      sampled.push({
        lat: Number(p.lat.toFixed(6)),
        lon: Number(p.lon.toFixed(6)),
        distKm: Number((p.distKm || 0).toFixed(3)),
      });
    }
    return sampled;
  }

  const orderedTraps = getOrderedTrackTraps(track).filter((tr) =>
    isValidCoord(tr.lat, tr.lon)
  );
  if (orderedTraps.length >= 2) {
    let cumM = 0;
    return orderedTraps.map((tr, idx) => {
      if (idx > 0) {
        cumM += haversineMetersVel(
          orderedTraps[idx - 1].lat,
          orderedTraps[idx - 1].lon,
          tr.lat,
          tr.lon
        );
      }
      return {
        lat: Number(tr.lat.toFixed(6)),
        lon: Number(tr.lon.toFixed(6)),
        distKm: Number((cumM / 1000).toFixed(3)),
      };
    });
  }

  return [];
}

function computeTrackDistanceKm(
  track: VelocityTrack,
  coords: CloudTrackCoord[]
): number {
  if (
    typeof track.referenceDistanceKm === 'number' &&
    Number.isFinite(track.referenceDistanceKm) &&
    track.referenceDistanceKm > 0
  ) {
    return Number(track.referenceDistanceKm.toFixed(3));
  }
  if (coords.length >= 2) {
    const lastDist = coords[coords.length - 1].distKm;
    if (typeof lastDist === 'number' && lastDist > 0) {
      return Number(lastDist.toFixed(3));
    }
    let sumM = 0;
    for (let i = 1; i < coords.length; i += 1) {
      sumM += haversineMetersVel(
        coords[i - 1].lat,
        coords[i - 1].lon,
        coords[i].lat,
        coords[i].lon
      );
    }
    return Number((sumM / 1000).toFixed(3));
  }
  return 0;
}

function buildRowFilterQuery(row: Pick<PistaNuvemRecord, 'id' | 'device_id' | 'nome'>): string {
  if (row.id !== undefined && row.id !== null && String(row.id).trim() !== '') {
    return `id=eq.${encodeURIComponent(String(row.id))}`;
  }
  return `device_id=eq.${encodeURIComponent(row.device_id)}&nome=eq.${encodeURIComponent(row.nome)}`;
}

export interface UploadTrackMeta {
  title?: string;
  cidadeEstado?: string;
  piso?: string;
  autor?: string;
  folderName?: string;
  pastaNome?: string;
  aprovada?: boolean;
  waypoints?: GeoWaypoint[];
}

export async function uploadTrackToCloudLibrary(
  track: VelocityTrack,
  meta: UploadTrackMeta = {},
  prefetchedCloudRows?: PistaNuvemRecord[]
): Promise<{ ok: boolean; missingTable?: boolean; alreadyExists?: boolean; error?: string }> {
  if (!track) return { ok: false, error: 'Selecione uma pista válida.' };
  if (isRemovedSerraVelhaTrack(track)) {
    return {
      ok: false,
      alreadyExists: true,
      error: 'Pista legada removida do sistema.',
    };
  }

  // Regra estrita: pistas baixadas da nuvem NUNCA são reenviadas para a nuvem
  if (track.isFromCloud || Boolean(track.cloudId) || track.id.startsWith('cloud_')) {
    return {
      ok: false,
      alreadyExists: true,
      error: 'Pista baixada da nuvem — envio bloqueado para evitar duplicação.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'Sem conexão com a internet para enviar à nuvem.' };
  }

  const cleanName = (meta.title?.trim() || track.name || '').trim().slice(0, 120);
  if (!cleanName) return { ok: false, error: 'Informe um título para a pista.' };

  const coords = compressTrackCoords(track);
  const traps = track.traps.filter((tr) => isValidCoord(tr.lat, tr.lon));
  if (coords.length < 2 && traps.length < 2) {
    return {
      ok: false,
      error: 'A pista precisa de pelo menos 2 coordenadas ou 2 marcos (Largada/Chegada).',
    };
  }

  const distancia = computeTrackDistanceKm(track, coords);
  const deviceId = getOrCreateDeviceIdentitySync().deviceId;
  const approvedFlag = meta.aprovada ?? true;
  const resolvedFolder = normalizeCloudFolderName(
    meta.folderName?.trim() || meta.pastaNome?.trim() || track.folderName?.trim()
  );
  const candidateFingerprint = generateTrackFingerprint({
    name: cleanName,
    referenceDistanceKm: distancia,
    baseTrace: coords,
    traps,
  });

  const baseBody = {
    nome: cleanName,
    distancia,
    coordenadas: coords,
    parciais: traps,
    device_id: deviceId,
    aprovada: approvedFlag,
    criado_em: new Date().toISOString(),
  };

  const cityVal = meta.cidadeEstado?.trim();
  const pisoVal = meta.piso?.trim();
  const autorVal = meta.autor?.trim();

  const mergedUploadWaypoints: GeoWaypoint[] = [];
  const wpSeen = new Set<string>();
  for (const wp of [...(meta.waypoints ?? []), ...(track.waypoints ?? [])]) {
    if (!wp || !isValidCoord(wp.lat, wp.lon)) continue;
    const key = `${(wp.name || '').trim().toLowerCase()}::${wp.lat.toFixed(4)},${wp.lon.toFixed(4)}`;
    if (wpSeen.has(key)) continue;
    wpSeen.add(key);
    mergedUploadWaypoints.push({
      id: wp.id,
      name: wp.name,
      description: wp.description,
      lat: Number(wp.lat.toFixed(6)),
      lon: Number(wp.lon.toFixed(6)),
      ...(wp.color ? { color: wp.color } : {}),
      ...(resolvedFolder !== CLOUD_DEFAULT_FOLDER_NAME ? { folderName: resolvedFolder } : {}),
    });
  }

  // Tier 2: compatível diretamente com o schema atual do Supabase (rali_nome / evento / cidade / dados_json)
  const compatBody: Record<string, unknown> = {
    ...baseBody,
    fingerprint: candidateFingerprint,
    rali_nome: resolvedFolder,
    evento: resolvedFolder,
    dados_json: {
      folder_name: resolvedFolder,
      ...(cityVal ? { cidade_estado: cityVal } : {}),
      ...(mergedUploadWaypoints.length > 0 ? { waypoints: mergedUploadWaypoints.slice(0, 80) } : {}),
    },
    ...(cityVal ? { cidade: cityVal } : {}),
    ...(pisoVal ? { piso: pisoVal } : {}),
    ...(autorVal ? { autor: autorVal } : {}),
  };

  // Tier 1: inclui também folder_name / cidade_estado caso existam na tabela
  const extendedBody: Record<string, unknown> = {
    ...compatBody,
    folder_name: resolvedFolder,
    ...(cityVal ? { cidade_estado: cityVal } : {}),
  };

  try {
    let existingCloudRows: PistaNuvemRecord[];
    if (Array.isArray(prefetchedCloudRows)) {
      existingCloudRows = prefetchedCloudRows;
    } else {
      try {
        existingCloudRows = await fetchAllCloudTracksAdmin();
      } catch (err) {
        if (isMissingCloudTracksTableError(err)) {
          return {
            ok: false,
            missingTable: true,
            error: 'Tabela pistas_nuvem não encontrada no Supabase.',
          };
        }
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Falha ao verificar pistas existentes na nuvem.',
        };
      }
    }

    const candidateAsRecord: PistaNuvemRecord = {
      nome: cleanName,
      distancia,
      coordenadas: coords,
      parciais: traps,
      device_id: deviceId,
      aprovada: approvedFlag,
      criado_em: baseBody.criado_em,
      folder_name: resolvedFolder,
      pasta_nome: resolvedFolder,
      fingerprint: candidateFingerprint,
    };

    const duplicateOnServer = existingCloudRows.find(
      (srv) =>
        (srv.fingerprint && srv.fingerprint === candidateFingerprint) ||
        areTracksMatchingFingerprintOrNameDist(candidateAsRecord, srv)
    );

    // Regra estrita: se já existir na nuvem, ABORTA imediatamente (NÃO insere e NÃO sobrescreve)
    if (duplicateOnServer) {
      return {
        ok: false,
        alreadyExists: true,
        error: `A pista "${duplicateOnServer.nome}" já existe na nuvem (envio bloqueado para preservar a original).`,
      };
    }

    let postRes = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/pistas_nuvem`, {
      method: 'POST',
      headers: getSupabaseHeaders(),
      body: JSON.stringify(extendedBody),
    });

    if (!postRes.ok && (await isSchemaColumnMismatchResponse(postRes))) {
      postRes = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/pistas_nuvem`, {
        method: 'POST',
        headers: getSupabaseHeaders(),
        body: JSON.stringify(compatBody),
      });
    }

    if (!postRes.ok && (await isSchemaColumnMismatchResponse(postRes))) {
      postRes = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/pistas_nuvem`, {
        method: 'POST',
        headers: getSupabaseHeaders(),
        body: JSON.stringify(baseBody),
      });
    }

    if (!postRes.ok) {
      if (await isMissingTableResponse(postRes)) {
        return { ok: false, missingTable: true, error: 'Tabela pistas_nuvem não encontrada.' };
      }
      if (postRes.status === 409) {
        return {
          ok: false,
          alreadyExists: true,
          error: 'Esta pista já existe na nuvem (bloqueio único do banco).',
        };
      }
      return { ok: false, error: `Erro ao enviar pista (HTTP ${postRes.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha de conexão com a nuvem.',
    };
  }
}

export async function uploadFolderToCloudLibrary(params: {
  folderName: string;
  tracks: VelocityTrack[];
  waypoints?: GeoWaypoint[];
  cidadeEstado?: string;
  piso?: string;
  autor?: string;
  aprovada?: boolean;
}): Promise<{
  ok: boolean;
  missingTable?: boolean;
  uploaded: number;
  skippedCloud: number;
  skippedDuplicate: number;
  failed: number;
  folderName: string;
  error?: string;
}> {
  const resolvedFolder = normalizeCloudFolderName(params.folderName);
  const uniqueTracks = dedupeTracksByFingerprint(params.tracks ?? []);
  if (uniqueTracks.length === 0) {
    return {
      ok: false,
      uploaded: 0,
      skippedCloud: 0,
      skippedDuplicate: 0,
      failed: 0,
      folderName: resolvedFolder,
      error: 'A pasta selecionada não possui especiais válidas.',
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      uploaded: 0,
      skippedCloud: 0,
      skippedDuplicate: 0,
      failed: uniqueTracks.length,
      folderName: resolvedFolder,
      error: 'Sem conexão com a internet para enviar a pasta à nuvem.',
    };
  }

  let serverRows: PistaNuvemRecord[];
  try {
    serverRows = await fetchAllCloudTracksAdmin();
  } catch (err) {
    if (isMissingCloudTracksTableError(err)) {
      return {
        ok: false,
        missingTable: true,
        uploaded: 0,
        skippedCloud: 0,
        skippedDuplicate: 0,
        failed: uniqueTracks.length,
        folderName: resolvedFolder,
        error: 'Tabela pistas_nuvem não encontrada no Supabase.',
      };
    }
    return {
      ok: false,
      uploaded: 0,
      skippedCloud: 0,
      skippedDuplicate: 0,
      failed: uniqueTracks.length,
      folderName: resolvedFolder,
      error: err instanceof Error ? err.message : 'Falha ao consultar pistas na nuvem.',
    };
  }

  const folderWaypoints: GeoWaypoint[] = [];
  const wpSeen = new Set<string>();
  const pushWp = (wp: GeoWaypoint) => {
    if (!wp || !isValidCoord(wp.lat, wp.lon)) return;
    const key = `${(wp.name || '').trim().toLowerCase()}::${wp.lat.toFixed(4)},${wp.lon.toFixed(4)}`;
    if (wpSeen.has(key)) return;
    wpSeen.add(key);
    folderWaypoints.push(wp);
  };
  (params.waypoints ?? []).forEach(pushWp);
  uniqueTracks.forEach((tr) => (tr.waypoints ?? []).forEach(pushWp));

  let uploaded = 0;
  let skippedCloud = 0;
  let skippedDuplicate = 0;
  let failed = 0;
  let lastError: string | undefined;
  let attachedFolderWaypoints = false;

  for (const track of uniqueTracks) {
    if (track.isFromCloud || Boolean(track.cloudId) || track.id.startsWith('cloud_')) {
      skippedCloud += 1;
      continue;
    }

    const res = await uploadTrackToCloudLibrary(
      track,
      {
        title: track.name,
        folderName: resolvedFolder,
        pastaNome: resolvedFolder,
        cidadeEstado: params.cidadeEstado,
        piso: params.piso,
        autor: params.autor,
        aprovada: params.aprovada ?? true,
        waypoints: !attachedFolderWaypoints ? folderWaypoints : track.waypoints,
      },
      serverRows
    );

    if (res.missingTable) {
      return {
        ok: false,
        missingTable: true,
        uploaded,
        skippedCloud,
        skippedDuplicate,
        failed: failed + 1,
        folderName: resolvedFolder,
        error: res.error,
      };
    }

    if (res.ok) {
      uploaded += 1;
      attachedFolderWaypoints = true;
      const coords = compressTrackCoords(track);
      const traps = track.traps.filter((tr) => isValidCoord(tr.lat, tr.lon));
      const distancia = computeTrackDistanceKm(track, coords);
      serverRows.push({
        nome: track.name,
        distancia,
        coordenadas: coords,
        parciais: traps,
        device_id: getOrCreateDeviceIdentitySync().deviceId,
        aprovada: params.aprovada ?? true,
        criado_em: new Date().toISOString(),
        folder_name: resolvedFolder,
        pasta_nome: resolvedFolder,
        fingerprint: generateTrackFingerprint({
          name: track.name,
          referenceDistanceKm: distancia,
          baseTrace: coords,
          traps,
        }),
      });
    } else if (res.alreadyExists) {
      skippedDuplicate += 1;
      lastError = res.error;
    } else {
      failed += 1;
      lastError = res.error;
    }
  }

  return {
    ok: uploaded > 0,
    uploaded,
    skippedCloud,
    skippedDuplicate,
    failed,
    folderName: resolvedFolder,
    error: uploaded === 0 ? lastError : undefined,
  };
}

/**
 * Envia uma pista inédita criada/importada localmente para `pistas_nuvem`
 * com bloqueio estrito contra duplicatas. Pistas oriundas da nuvem nunca são reenviadas.
 */
export async function uploadVelocityTrackToCloud(
  track: VelocityTrack,
  prefetchedCloudRows?: PistaNuvemRecord[]
): Promise<boolean> {
  if (
    !track ||
    !track.name ||
    isRemovedSerraVelhaTrack(track) ||
    track.id.startsWith('demo_') ||
    track.id.startsWith('cloud_') ||
    track.isFromCloud ||
    Boolean(track.cloudId)
  ) {
    return false;
  }
  const folderName = normalizeCloudFolderName(track.folderName);
  const res = await uploadTrackToCloudLibrary(
    track,
    { folderName, pastaNome: folderName },
    prefetchedCloudRows
  );
  return res.ok;
}

export async function uploadAllTracksToCloud(
  tracks: VelocityTrack[]
): Promise<{ uploaded: number; skipped: number }> {
  if (!Array.isArray(tracks) || tracks.length === 0) return { uploaded: 0, skipped: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { uploaded: 0, skipped: tracks.length };
  }

  const eligible = dedupeTracksByFingerprint(
    tracks.filter(
      (t) =>
        t &&
        t.name &&
        !isRemovedSerraVelhaTrack(t) &&
        !t.id.startsWith('demo_') &&
        !t.id.startsWith('cloud_') &&
        !t.isFromCloud &&
        !t.cloudId
    )
  );
  if (eligible.length === 0) {
    return { uploaded: 0, skipped: tracks.length };
  }

  let serverRows: PistaNuvemRecord[];
  try {
    serverRows = await fetchAllCloudTracksAdmin();
  } catch {
    return { uploaded: 0, skipped: tracks.length };
  }

  let uploaded = 0;
  let skipped = tracks.length - eligible.length;
  for (const track of eligible) {
    const ok = await uploadVelocityTrackToCloud(track, serverRows);
    if (ok) {
      uploaded += 1;
      const coords = compressTrackCoords(track);
      const traps = track.traps.filter((tr) => isValidCoord(tr.lat, tr.lon));
      const distancia = computeTrackDistanceKm(track, coords);
      const folderName = normalizeCloudFolderName(track.folderName);
      serverRows.push({
        nome: track.name,
        distancia,
        coordenadas: coords,
        parciais: traps,
        device_id: getOrCreateDeviceIdentitySync().deviceId,
        aprovada: true,
        criado_em: new Date().toISOString(),
        folder_name: folderName,
        pasta_nome: folderName,
        fingerprint: generateTrackFingerprint({
          name: track.name,
          referenceDistanceKm: distancia,
          baseTrace: coords,
          traps,
        }),
      });
    } else {
      skipped += 1;
    }
  }
  return { uploaded, skipped };
}

export async function fetchApprovedCloudTracks(): Promise<PistaNuvemRecord[]> {
  const url = `${SUPABASE_URL}/rest/v1/pistas_nuvem?aprovada=eq.true&order=criado_em.desc&select=*`;
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    cache: 'no-store',
    headers: getSupabaseHeaders(),
  });
  if (!res.ok) {
    if (await isMissingTableResponse(res)) {
      throw new CloudTracksTableMissingError();
    }
    throw new Error(`Erro ao carregar biblioteca online (HTTP ${res.status}).`);
  }
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => !isPilotSyncSessionRawRow(r))
    .map(normalizeCloudRow)
    .filter((r) => !isRemovedSerraVelhaTrack(r));
}

export async function fetchAllCloudTracksAdmin(): Promise<PistaNuvemRecord[]> {
  const url = `${SUPABASE_URL}/rest/v1/pistas_nuvem?order=criado_em.desc&select=*`;
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    cache: 'no-store',
    headers: getSupabaseHeaders(),
  });
  if (!res.ok) {
    if (await isMissingTableResponse(res)) {
      throw new CloudTracksTableMissingError();
    }
    throw new Error(`Erro ao listar pistas na nuvem (HTTP ${res.status}).`);
  }
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => !isPilotSyncSessionRawRow(r))
    .map(normalizeCloudRow)
    .filter((r) => !isRemovedSerraVelhaTrack(r));
}

export async function updateCloudTrackApproval(
  row: PistaNuvemRecord,
  aprovada: boolean
): Promise<PistaNuvemRecord> {
  const filter = buildRowFilterQuery(row);
  const res = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pistas_nuvem?${filter}`,
    {
      method: 'PATCH',
      headers: {
        ...getSupabaseHeaders(),
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ aprovada }),
    }
  );
  if (!res.ok) {
    if (await isMissingTableResponse(res)) {
      throw new CloudTracksTableMissingError();
    }
    throw new Error(`Falha ao atualizar pista (HTTP ${res.status}).`);
  }
  const updatedRows = (await res.json()) as Array<Record<string, unknown>>;
  if (Array.isArray(updatedRows) && updatedRows[0]) {
    return normalizeCloudRow(updatedRows[0]);
  }
  return { ...row, aprovada };
}

export async function updateCloudTrackFolder(
  row: PistaNuvemRecord,
  nextFolderName: string
): Promise<PistaNuvemRecord> {
  const targetFolder = normalizeCloudFolderName(nextFolderName);
  const filter = buildRowFilterQuery(row);
  const headers = {
    ...getSupabaseHeaders(),
    Prefer: 'return=representation',
  };

  let res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/pistas_nuvem?${filter}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      folder_name: targetFolder,
      rali_nome: targetFolder,
      evento: targetFolder,
    }),
  });

  if (!res.ok && (await isSchemaColumnMismatchResponse(res))) {
    res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/pistas_nuvem?${filter}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        rali_nome: targetFolder,
        evento: targetFolder,
      }),
    });
  }

  if (!res.ok) {
    if (await isMissingTableResponse(res)) {
      throw new CloudTracksTableMissingError();
    }
    throw new Error(`Falha ao mover pista de pasta (HTTP ${res.status}).`);
  }

  const updatedRows = (await res.json()) as Array<Record<string, unknown>>;
  if (Array.isArray(updatedRows) && updatedRows[0]) {
    const normalized = normalizeCloudRow(updatedRows[0]);
    return {
      ...normalized,
      folder_name: targetFolder,
      pasta_nome: targetFolder,
    };
  }
  return { ...row, folder_name: targetFolder, pasta_nome: targetFolder };
}

export async function renameCloudFolder(
  folderRows: PistaNuvemRecord[],
  newFolderName: string
): Promise<{ updated: number; failed: number; folderName: string }> {
  const targetFolder = normalizeCloudFolderName(newFolderName);
  let updated = 0;
  let failed = 0;
  for (const row of folderRows) {
    try {
      await updateCloudTrackFolder(row, targetFolder);
      updated += 1;
    } catch {
      failed += 1;
    }
  }
  return { updated, failed, folderName: targetFolder };
}

export async function deleteCloudFolder(
  folderRows: PistaNuvemRecord[]
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  for (const row of folderRows) {
    try {
      await deleteCloudTrack(row);
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

export function isLegacyFolderPlaceholderRow(row: PistaNuvemRecord): boolean {
  return row.parciais.length === 0 && row.coordenadas.length < 2;
}

export interface CloudFolderGroup {
  folderName: string;
  isDefaultAvulsa: boolean;
  tracks: PistaNuvemRecord[];
}

export function groupCloudTracksByFolder(
  rows: PistaNuvemRecord[],
  options?: { excludeLegacyPlaceholders?: boolean }
): CloudFolderGroup[] {
  const map = new Map<string, PistaNuvemRecord[]>();
  for (const row of rows) {
    if (options?.excludeLegacyPlaceholders && isLegacyFolderPlaceholderRow(row)) {
      continue;
    }
    const folder = normalizeCloudFolderName(row.folder_name || row.pasta_nome);
    const list = map.get(folder) ?? [];
    list.push(row);
    map.set(folder, list);
  }

  return Array.from(map.entries())
    .map(([folderName, tracks]) => ({
      folderName,
      isDefaultAvulsa: folderName === CLOUD_DEFAULT_FOLDER_NAME,
      tracks,
    }))
    .sort((a, b) => {
      if (a.isDefaultAvulsa !== b.isDefaultAvulsa) {
        return a.isDefaultAvulsa ? 1 : -1;
      }
      return a.folderName.localeCompare(b.folderName, 'pt-BR', { sensitivity: 'base' });
    });
}

export async function deleteCloudTrack(row: PistaNuvemRecord): Promise<void> {
  const filter = buildRowFilterQuery(row);
  const res = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pistas_nuvem?${filter}`,
    {
      method: 'DELETE',
      headers: getSupabaseHeaders(),
    }
  );
  if (!res.ok) {
    if (await isMissingTableResponse(res)) {
      throw new CloudTracksTableMissingError();
    }
    throw new Error(`Falha ao excluir pista (HTTP ${res.status}).`);
  }
}

export function buildCloudTrackLocalId(row: PistaNuvemRecord): string {
  if (row.id !== undefined && row.id !== null && String(row.id).trim() !== '') {
    return `cloud_${String(row.id).trim()}`;
  }
  const slug = row.nome
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return `cloud_${row.device_id || 'net'}_${slug || 'pista'}`;
}

export function buildCloudFolderSlug(folderName: string): string {
  const slug = folderName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `cloud_folder_${slug || 'evento'}`;
}

export function findMatchingLocalCloudTrack(
  row: PistaNuvemRecord,
  localTracks: VelocityTrack[]
): VelocityTrack | undefined {
  const targetId = buildCloudTrackLocalId(row);
  const rowCloudId =
    row.id !== undefined && row.id !== null && String(row.id).trim() !== ''
      ? String(row.id).trim()
      : targetId;
  const rowFp = row.fingerprint || generateTrackFingerprint(row);

  return localTracks.find(
    (t) =>
      t.id === targetId ||
      (t.cloudId && String(t.cloudId) === rowCloudId) ||
      (t.fingerprint && t.fingerprint === rowFp) ||
      areTracksMatchingFingerprintOrNameDist(row, t)
  );
}

export function isCloudTrackAlreadyDownloaded(
  row: PistaNuvemRecord,
  localTracks: VelocityTrack[]
): boolean {
  const matched = findMatchingLocalCloudTrack(row, localTracks);
  if (!matched) return false;
  const resolvedFolder = normalizeCloudFolderName(row.folder_name || row.pasta_nome);
  if (resolvedFolder !== CLOUD_DEFAULT_FOLDER_NAME) {
    // Se na nuvem está numa pasta real, só consideramos 100% sincronizado se já estiver na mesma pasta local
    const localFolder = (matched.folderName ?? '').trim().toLowerCase();
    if (localFolder !== resolvedFolder.toLowerCase()) {
      return false;
    }
  }
  return true;
}

export function convertCloudTrackToVelocityTrack(row: PistaNuvemRecord): VelocityTrack {
  const localId = buildCloudTrackLocalId(row);
  const cloudIdStr =
    row.id !== undefined && row.id !== null && String(row.id).trim() !== ''
      ? String(row.id).trim()
      : localId;
  const baseTime = Date.parse(row.criado_em) || Date.now();
  let cumM = 0;

  const baseTrace: VelocitySample[] = row.coordenadas.map((pt, idx) => {
    if (idx > 0) {
      cumM += haversineMetersVel(
        row.coordenadas[idx - 1].lat,
        row.coordenadas[idx - 1].lon,
        pt.lat,
        pt.lon
      );
    }
    const distKm =
      typeof pt.distKm === 'number' && Number.isFinite(pt.distKm)
        ? pt.distKm
        : Number((cumM / 1000).toFixed(3));
    return {
      lat: pt.lat,
      lon: pt.lon,
      speedKmh: 0,
      accuracyM: 5,
      headingDeg: null,
      altitudeM: null,
      timestampMs: baseTime + idx * 1000,
      distKm,
      stageElapsedMs: idx * 1000,
    };
  });

  const hasCircuitGate = row.parciais.some((tr) => tr.kind === 'start_finish');
  const computedDist =
    row.distancia > 0
      ? row.distancia
      : baseTrace.length > 1
        ? Number(baseTrace[baseTrace.length - 1].distKm.toFixed(3))
        : 0;

  const resolvedFolder = normalizeCloudFolderName(row.folder_name || row.pasta_nome);
  const isNamedFolder = resolvedFolder !== CLOUD_DEFAULT_FOLDER_NAME;
  const folderSlug = isNamedFolder ? buildCloudFolderSlug(resolvedFolder) : undefined;

  const baseTrack: VelocityTrack = {
    id: localId,
    name: row.nome,
    mode: hasCircuitGate ? 'circuit' : 'point-to-point',
    traps: row.parciais.map((tr) => ({ ...tr })),
    createdAtMs: baseTime,
    referenceDistanceKm: computedDist,
    baseTrace: baseTrace.length >= 2 ? baseTrace : undefined,
    isFromCloud: true,
    cloudId: cloudIdStr,
    fingerprint: row.fingerprint || generateTrackFingerprint(row),
    ...(row.waypoints && row.waypoints.length > 0
      ? {
          waypoints: row.waypoints.map((wp) => ({
            ...wp,
            ...(isNamedFolder ? { folderName: resolvedFolder, folderId: folderSlug } : {}),
          })),
        }
      : {}),
    ...(isNamedFolder ? { folderName: resolvedFolder, folderId: folderSlug } : {}),
  };

  return ensureAutoTrapsFromBaseTrace(baseTrack);
}

export async function importCloudTracksOffline(
  rows: PistaNuvemRecord[]
): Promise<{ added: number; updatedFolder: number; skipped: number; totalLocal: number }> {
  const db = await loadVelocityDatabase();
  const current = dedupeTracksByFingerprint([...db.tracks]).map((t) => ({ ...t }));
  let added = 0;
  let updatedFolder = 0;
  let skipped = 0;
  const toPrepend: VelocityTrack[] = [];
  const collectedWaypoints: StoredGeoWaypoint[] = [];

  for (const row of rows) {
    if (isLegacyFolderPlaceholderRow(row) || isRemovedSerraVelhaTrack(row)) {
      skipped += 1;
      continue;
    }

    const resolvedFolder = normalizeCloudFolderName(row.folder_name || row.pasta_nome);
    const isNamedFolder = resolvedFolder !== CLOUD_DEFAULT_FOLDER_NAME;
    const targetFolderName = isNamedFolder ? resolvedFolder : undefined;
    const targetFolderId = isNamedFolder ? buildCloudFolderSlug(resolvedFolder) : undefined;

    if (row.waypoints && row.waypoints.length > 0) {
      for (const wp of row.waypoints) {
        collectedWaypoints.push({
          id: wp.id,
          name: wp.name,
          description: wp.description,
          lat: wp.lat,
          lon: wp.lon,
          color: wp.color,
          ...(isNamedFolder ? { folderName: targetFolderName, folderId: targetFolderId } : {}),
        });
      }
    }

    const existingLocal = findMatchingLocalCloudTrack(row, [...toPrepend, ...current]);
    if (existingLocal) {
      const curFolderName = (existingLocal.folderName ?? '').trim();

      if (isNamedFolder && curFolderName.toLowerCase() !== resolvedFolder.toLowerCase()) {
        existingLocal.folderName = targetFolderName;
        existingLocal.folderId = targetFolderId;
        updatedFolder += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    toPrepend.push(convertCloudTrackToVelocityTrack(row));
    added += 1;
  }

  if (collectedWaypoints.length > 0) {
    mergeAndSaveRallyWaypointsShared(collectedWaypoints);
  }

  if (added > 0 || updatedFolder > 0 || collectedWaypoints.length > 0) {
    const merged = dedupeTracksByFingerprint([...toPrepend, ...current]);
    if (added > 0 || updatedFolder > 0) {
      await persistVelocityTracks(merged);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pitstop:velocity-db-updated'));
    }
    return { added, updatedFolder, skipped, totalLocal: merged.length };
  }

  return { added: 0, updatedFolder: 0, skipped, totalLocal: current.length };
}

export function groupCloudTrackDuplicates(rows: PistaNuvemRecord[]): {
  uniqueOriginals: PistaNuvemRecord[];
  duplicatesToDelete: PistaNuvemRecord[];
} {
  // Ordena da mais antiga (original) para a mais recente
  const ordered = [...rows].sort((a, b) => {
    const tA = Date.parse(a.criado_em);
    const tB = Date.parse(b.criado_em);
    const msA = Number.isFinite(tA) ? tA : Number.MAX_SAFE_INTEGER;
    const msB = Number.isFinite(tB) ? tB : Number.MAX_SAFE_INTEGER;
    if (msA !== msB) return msA - msB;
    if (a.aprovada !== b.aprovada) return a.aprovada ? -1 : 1;
    return String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });

  const uniqueOriginals: PistaNuvemRecord[] = [];
  const duplicatesToDelete: PistaNuvemRecord[] = [];

  for (const row of ordered) {
    const matchesExisting = uniqueOriginals.some((orig) =>
      areTracksMatchingFingerprintOrNameDist(orig, row)
    );
    if (matchesExisting) {
      duplicatesToDelete.push(row);
    } else {
      uniqueOriginals.push(row);
    }
  }

  return { uniqueOriginals, duplicatesToDelete };
}

export async function deduplicateCloudTracksAdmin(): Promise<{
  totalBefore: number;
  kept: number;
  removed: number;
  failed: number;
}> {
  const allRows = await fetchAllCloudTracksAdmin();
  const { uniqueOriginals, duplicatesToDelete } = groupCloudTrackDuplicates(allRows);
  let removed = 0;
  let failed = 0;

  for (const dup of duplicatesToDelete) {
    try {
      await deleteCloudTrack(dup);
      removed += 1;
    } catch {
      failed += 1;
    }
  }

  return {
    totalBefore: allRows.length,
    kept: uniqueOriginals.length,
    removed,
    failed,
  };
}

// ============================================================================
// SYNC DE SESSÕES DO PILOTO (CELULAR <-> PC) & SMART MERGE DE PISTAS + VOLTAS
// ============================================================================

const PILOT_SYNC_CODE_LS_KEY = 'pitstop_pilot_sync_code_v1';
const PILOT_SYNC_EVENT_TAG = 'PILOTO_SYNC_SESSION';

function isPilotSyncSessionRawRow(raw: Record<string, unknown>): boolean {
  if (!raw || typeof raw !== 'object') return false;
  if (raw.evento === PILOT_SYNC_EVENT_TAG) return true;
  if (typeof raw.nome === 'string' && raw.nome.startsWith('SYNC::')) return true;
  if (raw.dados_json && typeof raw.dados_json === 'object') {
    const dj = raw.dados_json as Record<string, unknown>;
    if (dj.syncType === 'pilot_session_v1') return true;
  }
  return false;
}

export function normalizePilotSyncCode(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
  return cleaned;
}

export function getOrCreatePilotSyncCode(): string {
  if (typeof window !== 'undefined') {
    try {
      const existing = normalizePilotSyncCode(
        window.localStorage.getItem(PILOT_SYNC_CODE_LS_KEY) ?? ''
      );
      if (existing.length >= 4) return existing;
    } catch {
      // ignore storage read error
    }
  }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    const rnd = Math.floor(Math.random() * alphabet.length);
    suffix += alphabet[rnd];
  }
  const generated = `PILOTO-${suffix}`;
  savePilotSyncCode(generated);
  return generated;
}

export function savePilotSyncCode(rawCode: string): string {
  const normalized = normalizePilotSyncCode(rawCode);
  if (typeof window !== 'undefined' && normalized.length >= 3) {
    try {
      window.localStorage.setItem(PILOT_SYNC_CODE_LS_KEY, normalized);
    } catch {
      // ignore storage write error
    }
  }
  return normalized;
}

export interface ExportedRunEntry {
  id: string;
  trackId: string;
  runNumber: number;
  startedAtMs: number;
  finishedAtMs: number;
  horario: string;
  totalMs: number;
  splitTimesMs: Record<string, number>;
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  distanceKm: number;
  gpsHz?: number;
  gpsSource?: string;
  sampleCount: number;
  trace: VelocitySample[];
}

export interface ExportedTrackWithRuns extends VelocityTrack {
  runs: ExportedRunEntry[];
}

function formatRunSamplesForBundle(
  samples: VelocitySample[],
  splitTimesMs: Record<string, number>,
  maxPoints?: number
): VelocitySample[] {
  const valid = (Array.isArray(samples) ? samples : []).filter(
    (s) => s && isValidCoord(s.lat, s.lon)
  );
  if (valid.length === 0) return [];

  let prepared = valid;
  if (maxPoints && prepared.length > maxPoints) {
    const compacted = compactRunSamplesPreservingTraps(prepared, splitTimesMs, 0.8);
    if (compacted.length <= maxPoints) {
      prepared = compacted;
    } else {
      const sampled: VelocitySample[] = [];
      const lastIdx = compacted.length - 1;
      for (let i = 0; i < maxPoints; i += 1) {
        const idx = Math.round((i / (maxPoints - 1)) * lastIdx);
        sampled.push(compacted[idx]);
      }
      prepared = sampled;
    }
  }

  return prepared.map((s) => ({
    lat: Number(s.lat.toFixed(6)),
    lon: Number(s.lon.toFixed(6)),
    speedKmh: Number((Number.isFinite(s.speedKmh) ? s.speedKmh : 0).toFixed(1)),
    accuracyM:
      typeof s.accuracyM === 'number' && Number.isFinite(s.accuracyM)
        ? Number(s.accuracyM.toFixed(1))
        : null,
    headingDeg:
      typeof s.headingDeg === 'number' && Number.isFinite(s.headingDeg)
        ? Number(s.headingDeg.toFixed(1))
        : null,
    altitudeM:
      typeof s.altitudeM === 'number' && Number.isFinite(s.altitudeM)
        ? Number(s.altitudeM.toFixed(1))
        : null,
    timestampMs: Math.round(Number.isFinite(s.timestampMs) ? s.timestampMs : 0),
    distKm: Number((Number.isFinite(s.distKm) ? s.distKm : 0).toFixed(4)),
    stageElapsedMs: Math.max(0, Math.round(Number.isFinite(s.stageElapsedMs) ? s.stageElapsedMs : 0)),
    ...(typeof s.accelLongG === 'number' && Number.isFinite(s.accelLongG)
      ? { accelLongG: Number(s.accelLongG.toFixed(3)) }
      : {}),
    ...(typeof s.accelLatG === 'number' && Number.isFinite(s.accelLatG)
      ? { accelLatG: Number(s.accelLatG.toFixed(3)) }
      : {}),
  }));
}

export function buildExportTrackRunsBundle(
  tracks: VelocityTrack[],
  hydratedRuns: VelocityRun[],
  options?: { maxPointsPerRun?: number }
): {
  velocityTracks: ExportedTrackWithRuns[];
  velocityRuns: ExportedRunEntry[];
} {
  const maxPts = options?.maxPointsPerRun;
  const serializedRuns: ExportedRunEntry[] = (Array.isArray(hydratedRuns) ? hydratedRuns : [])
    .filter((r) => r && r.id && r.trackId && Number.isFinite(r.totalMs))
    .map((r) => {
      const trace = formatRunSamplesForBundle(r.samples, r.splitTimesMs || {}, maxPts);
      const started = Number.isFinite(r.startedAtMs) ? r.startedAtMs : Date.now();
      return {
        id: r.id,
        trackId: r.trackId,
        runNumber: Number.isFinite(r.runNumber) ? r.runNumber : 1,
        startedAtMs: started,
        finishedAtMs: Number.isFinite(r.finishedAtMs) ? r.finishedAtMs : started + r.totalMs,
        horario: new Date(started).toISOString(),
        totalMs: Math.max(0, Math.round(r.totalMs)),
        splitTimesMs:
          r.splitTimesMs && typeof r.splitTimesMs === 'object' ? { ...r.splitTimesMs } : {},
        maxSpeedKmh: Number((Number.isFinite(r.maxSpeedKmh) ? r.maxSpeedKmh : 0).toFixed(1)),
        avgSpeedKmh: Number((Number.isFinite(r.avgSpeedKmh) ? r.avgSpeedKmh : 0).toFixed(1)),
        distanceKm: Number((Number.isFinite(r.distanceKm) ? r.distanceKm : 0).toFixed(3)),
        ...(typeof r.gpsHz === 'number' ? { gpsHz: r.gpsHz } : {}),
        ...(r.gpsSource ? { gpsSource: r.gpsSource } : {}),
        sampleCount: trace.length > 0 ? trace.length : r.sampleCount ?? 0,
        trace,
      };
    });

  const runsByTrack = new Map<string, ExportedRunEntry[]>();
  for (const run of serializedRuns) {
    const list = runsByTrack.get(run.trackId) ?? [];
    list.push(run);
    runsByTrack.set(run.trackId, list);
  }

  const velocityTracks: ExportedTrackWithRuns[] = (Array.isArray(tracks) ? tracks : [])
    .filter((t) => t && t.id && !isRemovedSerraVelhaTrack(t))
    .map((t) => ({
      ...t,
      runs: (runsByTrack.get(t.id) ?? []).sort((a, b) => a.startedAtMs - b.startedAtMs),
    }));

  return {
    velocityTracks,
    velocityRuns: serializedRuns,
  };
}

function sanitizeIncomingSample(raw: unknown, fallbackTs: number, idx: number): VelocitySample | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj.lat);
  const lon = Number(obj.lon);
  if (!isValidCoord(lat, lon)) return null;
  const speedKmh = Number(obj.speedKmh);
  const distKm = Number(obj.distKm);
  const stageElapsedMs = Number(obj.stageElapsedMs);
  const timestampMs = Number(obj.timestampMs);
  return {
    lat,
    lon,
    speedKmh: Number.isFinite(speedKmh) && speedKmh >= 0 ? speedKmh : 0,
    accuracyM:
      typeof obj.accuracyM === 'number' && Number.isFinite(obj.accuracyM) ? obj.accuracyM : 5,
    headingDeg:
      typeof obj.headingDeg === 'number' && Number.isFinite(obj.headingDeg)
        ? obj.headingDeg
        : null,
    altitudeM:
      typeof obj.altitudeM === 'number' && Number.isFinite(obj.altitudeM) ? obj.altitudeM : null,
    timestampMs:
      Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : fallbackTs + idx * 100,
    distKm: Number.isFinite(distKm) && distKm >= 0 ? distKm : 0,
    stageElapsedMs:
      Number.isFinite(stageElapsedMs) && stageElapsedMs >= 0 ? stageElapsedMs : idx * 100,
    ...(typeof obj.accelLongG === 'number' && Number.isFinite(obj.accelLongG)
      ? { accelLongG: obj.accelLongG }
      : {}),
    ...(typeof obj.accelLatG === 'number' && Number.isFinite(obj.accelLatG)
      ? { accelLatG: obj.accelLatG }
      : {}),
  };
}

function sanitizeIncomingRun(raw: unknown, fallbackTrackId?: string): VelocityRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const trackId =
    typeof obj.trackId === 'string' && obj.trackId.trim()
      ? obj.trackId.trim()
      : fallbackTrackId?.trim() || '';
  if (!trackId) return null;

  const totalMsNum = Number(obj.totalMs);
  if (!Number.isFinite(totalMsNum) || totalMsNum <= 0) return null;

  const startedAtNum = Number(obj.startedAtMs);
  const startedAtMs =
    Number.isFinite(startedAtNum) && startedAtNum > 0
      ? Math.round(startedAtNum)
      : typeof obj.horario === 'string' && Number.isFinite(Date.parse(obj.horario))
        ? Date.parse(obj.horario)
        : Date.now();
  const finishedAtNum = Number(obj.finishedAtMs);
  const finishedAtMs =
    Number.isFinite(finishedAtNum) && finishedAtNum > 0
      ? Math.round(finishedAtNum)
      : startedAtMs + Math.round(totalMsNum);

  const rawTrace = Array.isArray(obj.trace)
    ? obj.trace
    : Array.isArray(obj.samples)
      ? obj.samples
      : [];
  const samples: VelocitySample[] = [];
  for (let i = 0; i < rawTrace.length; i += 1) {
    const s = sanitizeIncomingSample(rawTrace[i], startedAtMs, i);
    if (s) samples.push(s);
  }

  const splitTimesMs: Record<string, number> = {};
  if (obj.splitTimesMs && typeof obj.splitTimesMs === 'object' && !Array.isArray(obj.splitTimesMs)) {
    for (const [k, v] of Object.entries(obj.splitTimesMs as Record<string, unknown>)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n >= 0) {
        splitTimesMs[k] = Math.round(n);
      }
    }
  }

  const runNum = Number(obj.runNumber);
  const maxSpd = Number(obj.maxSpeedKmh);
  const avgSpd = Number(obj.avgSpeedKmh);
  const distKm = Number(obj.distanceKm);
  const idStr =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().slice(0, 120)
      : `run_imp_${trackId}_${startedAtMs}_${Math.round(totalMsNum)}`;

  return {
    id: idStr,
    trackId,
    runNumber: Number.isFinite(runNum) && runNum > 0 ? Math.round(runNum) : 1,
    startedAtMs,
    finishedAtMs,
    totalMs: Math.round(totalMsNum),
    splitTimesMs,
    maxSpeedKmh: Number.isFinite(maxSpd) && maxSpd >= 0 ? maxSpd : 0,
    avgSpeedKmh: Number.isFinite(avgSpd) && avgSpd >= 0 ? avgSpd : 0,
    distanceKm: Number.isFinite(distKm) && distKm >= 0 ? distKm : 0,
    samples,
    sampleCount:
      samples.length > 0
        ? samples.length
        : typeof obj.sampleCount === 'number' && Number.isFinite(obj.sampleCount)
          ? obj.sampleCount
          : 0,
    ...(typeof obj.gpsHz === 'number' && Number.isFinite(obj.gpsHz) ? { gpsHz: obj.gpsHz } : {}),
    ...(typeof obj.gpsSource === 'string' && obj.gpsSource.trim()
      ? { gpsSource: obj.gpsSource.trim().slice(0, 64) }
      : {}),
  };
}

function sanitizeIncomingTrack(raw: unknown): VelocityTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 120) : '';
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 120) : '';
  if (!id || !name) return null;
  if (isRemovedSerraVelhaTrack({ id, name })) return null;

  const rawTraps = Array.isArray(obj.traps) ? obj.traps : [];
  const traps: VelocityTrap[] = rawTraps
    .map((tr, idx): VelocityTrap | null => {
      if (!tr || typeof tr !== 'object') return null;
      const to = tr as Record<string, unknown>;
      const lat = Number(to.lat);
      const lon = Number(to.lon);
      if (!isValidCoord(lat, lon)) return null;
      const kind =
        to.kind === 'start' ||
        to.kind === 'split' ||
        to.kind === 'finish' ||
        to.kind === 'start_finish'
          ? to.kind
          : 'split';
      return {
        id: typeof to.id === 'string' && to.id ? to.id : `trap_${idx}_${Date.now()}`,
        name: typeof to.name === 'string' && to.name ? to.name.slice(0, 80) : `Marco ${idx + 1}`,
        kind,
        lat,
        lon,
        bearingDeg:
          typeof to.bearingDeg === 'number' && Number.isFinite(to.bearingDeg) ? to.bearingDeg : 0,
        widthM:
          typeof to.widthM === 'number' && Number.isFinite(to.widthM) && to.widthM > 0
            ? to.widthM
            : 40,
        unidirectional: typeof to.unidirectional === 'boolean' ? to.unidirectional : true,
      };
    })
    .filter((tr): tr is VelocityTrap => tr !== null);

  const rawBaseTrace = Array.isArray(obj.baseTrace) ? obj.baseTrace : [];
  const baseTrace: VelocitySample[] = [];
  for (let i = 0; i < rawBaseTrace.length; i += 1) {
    const s = sanitizeIncomingSample(rawBaseTrace[i], Date.now(), i);
    if (s) baseTrace.push(s);
  }

  if (traps.length === 0 && baseTrace.length < 2) return null;

  const refDist = Number(obj.referenceDistanceKm);
  const createdMs = Number(obj.createdAtMs);
  const cleanTrack: VelocityTrack = {
    id,
    name,
    mode: obj.mode === 'circuit' ? 'circuit' : 'point-to-point',
    traps,
    createdAtMs: Number.isFinite(createdMs) && createdMs > 0 ? createdMs : Date.now(),
    referenceDistanceKm: Number.isFinite(refDist) && refDist >= 0 ? refDist : 0,
    ...(typeof obj.description === 'string' && obj.description.trim()
      ? { description: obj.description.trim().slice(0, 300) }
      : {}),
    ...(typeof obj.color === 'string' && obj.color.trim() ? { color: obj.color.trim() } : {}),
    ...(typeof obj.folderId === 'string' && obj.folderId.trim()
      ? { folderId: obj.folderId.trim() }
      : {}),
    ...(typeof obj.folderName === 'string' && obj.folderName.trim()
      ? { folderName: obj.folderName.trim().slice(0, 120) }
      : {}),
    ...(baseTrace.length >= 2 ? { baseTrace } : {}),
    ...(typeof obj.isFromCloud === 'boolean' ? { isFromCloud: obj.isFromCloud } : {}),
    ...(typeof obj.cloudId === 'string' && obj.cloudId.trim() ? { cloudId: obj.cloudId.trim() } : {}),
    ...(typeof obj.fingerprint === 'string' && obj.fingerprint.trim()
      ? { fingerprint: obj.fingerprint.trim() }
      : {}),
  };

  return ensureAutoTrapsFromBaseTrace(cleanTrack);
}

export async function smartMergeTracksAndRunsOffline(bundle: {
  velocityTracks?: unknown[];
  velocityRuns?: unknown[];
  runs?: unknown[];
  rallyWaypoints?: unknown[];
}): Promise<{
  addedTracks: number;
  addedRuns: number;
  skippedTracks: number;
  skippedRuns: number;
  totalLocalTracks: number;
  totalLocalRuns: number;
}> {
  const existingDb = await loadVelocityDatabase();
  const currentTracks = dedupeTracksByFingerprint([...existingDb.tracks]).map((t) => ({ ...t }));
  const currentRuns = [...existingDb.runs];

  const rawTracks = Array.isArray(bundle.velocityTracks) ? bundle.velocityTracks : [];
  const incomingTracksToAdd: VelocityTrack[] = [];
  const trackIdRemap = new Map<string, string>();
  const collectedNestedRuns: VelocityRun[] = [];
  let skippedTracks = 0;

  for (const rawT of rawTracks) {
    const prepared = sanitizeIncomingTrack(rawT);
    if (!prepared) {
      skippedTracks += 1;
      continue;
    }

    const rawObj = rawT as Record<string, unknown>;
    const candidateNested = [
      ...(Array.isArray(rawObj.runs) ? rawObj.runs : []),
      ...(Array.isArray(rawObj.sessions) ? rawObj.sessions : []),
      ...(Array.isArray(rawObj.laps) ? rawObj.laps : []),
    ];

    const pool = [...incomingTracksToAdd, ...currentTracks];
    const matched = pool.find(
      (ex) =>
        ex.id === prepared.id ||
        (ex.cloudId && prepared.cloudId && ex.cloudId === prepared.cloudId) ||
        (ex.fingerprint && prepared.fingerprint && ex.fingerprint === prepared.fingerprint) ||
        areTracksMatchingFingerprintOrNameDist(ex, prepared)
    );

    if (matched) {
      trackIdRemap.set(prepared.id, matched.id);
      if ((!matched.baseTrace || matched.baseTrace.length < 2) && prepared.baseTrace && prepared.baseTrace.length >= 2) {
        matched.baseTrace = prepared.baseTrace;
      }
      skippedTracks += 1;
    } else {
      trackIdRemap.set(prepared.id, prepared.id);
      incomingTracksToAdd.push(prepared);
    }

    for (const nr of candidateNested) {
      const sanitizedRun = sanitizeIncomingRun(nr, prepared.id);
      if (sanitizedRun) collectedNestedRuns.push(sanitizedRun);
    }
  }

  const rawTopRuns = [
    ...(Array.isArray(bundle.velocityRuns) ? bundle.velocityRuns : []),
    ...(Array.isArray(bundle.runs) ? bundle.runs : []),
  ];
  for (const rr of rawTopRuns) {
    const sanitizedRun = sanitizeIncomingRun(rr);
    if (sanitizedRun) collectedNestedRuns.push(sanitizedRun);
  }

  const acceptedRuns: VelocityRun[] = [];
  let skippedRuns = 0;
  const knownTrackIds = new Set<string>([
    ...currentTracks.map((t) => t.id),
    ...incomingTracksToAdd.map((t) => t.id),
  ]);

  for (const incRun of collectedNestedRuns) {
    const resolvedTrackId = trackIdRemap.get(incRun.trackId) ?? incRun.trackId;
    if (!knownTrackIds.has(resolvedTrackId)) {
      skippedRuns += 1;
      continue;
    }

    const poolRuns = [...acceptedRuns, ...currentRuns];
    const isDuplicate = poolRuns.some(
      (r) =>
        r.id === incRun.id ||
        (r.trackId === resolvedTrackId &&
          Math.abs(r.startedAtMs - incRun.startedAtMs) <= 2500 &&
          Math.abs(r.totalMs - incRun.totalMs) <= 60)
    );

    if (isDuplicate) {
      skippedRuns += 1;
      continue;
    }

    acceptedRuns.push({
      ...incRun,
      trackId: resolvedTrackId,
    });
  }

  const mergedTracks = dedupeTracksByFingerprint([...incomingTracksToAdd, ...currentTracks]);
  if (incomingTracksToAdd.length > 0 || rawTracks.length > 0) {
    await persistVelocityTracks(mergedTracks);
  }

  const mergedRuns = [...acceptedRuns, ...currentRuns].sort(
    (a, b) => b.startedAtMs - a.startedAtMs
  );
  if (acceptedRuns.length > 0) {
    await persistVelocityRuns(mergedRuns);
  }

  if (Array.isArray(bundle.rallyWaypoints) && bundle.rallyWaypoints.length > 0) {
    const validWps: StoredGeoWaypoint[] = [];
    for (let i = 0; i < bundle.rallyWaypoints.length; i += 1) {
      const w = bundle.rallyWaypoints[i];
      if (!w || typeof w !== 'object') continue;
      const wo = w as Record<string, unknown>;
      const lat = Number(wo.lat);
      const lon = Number(wo.lon);
      if (!isValidCoord(lat, lon)) continue;
      const wName =
        typeof wo.name === 'string' && wo.name.trim()
          ? wo.name.trim().slice(0, 120)
          : `Marco ${i + 1}`;
      validWps.push({
        id: typeof wo.id === 'string' && wo.id ? wo.id : `wp_sync_${Date.now()}_${i}`,
        name: wName,
        description:
          typeof wo.description === 'string' && wo.description.trim()
            ? wo.description.trim()
            : undefined,
        lat,
        lon,
        ...(typeof wo.ele === 'number' && Number.isFinite(wo.ele) ? { ele: wo.ele } : {}),
        ...(typeof wo.color === 'string' && wo.color.trim() ? { color: wo.color.trim() } : {}),
        ...(typeof wo.folderId === 'string' && wo.folderId.trim()
          ? { folderId: wo.folderId.trim() }
          : {}),
        ...(typeof wo.folderName === 'string' && wo.folderName.trim()
          ? { folderName: wo.folderName.trim() }
          : {}),
      });
    }
    if (validWps.length > 0) {
      mergeAndSaveRallyWaypointsShared(validWps);
    }
  }

  if (typeof window !== 'undefined' && (incomingTracksToAdd.length > 0 || acceptedRuns.length > 0)) {
    window.dispatchEvent(new CustomEvent('pitstop:velocity-db-updated'));
  }

  return {
    addedTracks: incomingTracksToAdd.length,
    addedRuns: acceptedRuns.length,
    skippedTracks,
    skippedRuns,
    totalLocalTracks: mergedTracks.length,
    totalLocalRuns: mergedRuns.length,
  };
}

export interface CloudPilotSessionRecord {
  id: string | number;
  syncCode: string;
  pilotLabel: string;
  uploadedAt: string;
  tracksCount: number;
  runsCount: number;
  bestLapMs: number | null;
  trackNames: string[];
  bundle: {
    velocityTracks: unknown[];
    velocityRuns: unknown[];
    rallyWaypoints: unknown[];
  };
}

export async function uploadPilotSessionsPackage(params: {
  syncCode: string;
  pilotLabel?: string;
  tracks: VelocityTrack[];
  hydratedRuns: VelocityRun[];
  waypoints?: StoredGeoWaypoint[];
}): Promise<{
  ok: boolean;
  missingTable?: boolean;
  tracksCount: number;
  runsCount: number;
  syncCode: string;
  error?: string;
}> {
  const cleanCode = normalizePilotSyncCode(params.syncCode) || getOrCreatePilotSyncCode();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      tracksCount: 0,
      runsCount: 0,
      syncCode: cleanCode,
      error: 'Sem conexão com a internet para sincronizar sessões com a nuvem.',
    };
  }

  const eligibleTracks = dedupeTracksByFingerprint(params.tracks ?? []).filter(
    (t) => t && t.id && !isRemovedSerraVelhaTrack(t)
  );
  const runs = Array.isArray(params.hydratedRuns) ? params.hydratedRuns : [];

  if (eligibleTracks.length === 0 && runs.length === 0) {
    return {
      ok: false,
      tracksCount: 0,
      runsCount: 0,
      syncCode: cleanCode,
      error: 'Não há pistas ou passagens gravadas neste aparelho para enviar.',
    };
  }

  const bundle = buildExportTrackRunsBundle(eligibleTracks, runs, {
    maxPointsPerRun: 360,
  });

  // Garante payload compacto de baseTrace para pistas enviadas na sessão
  const compactTracksForSync = bundle.velocityTracks.map((tr) => ({
    ...tr,
    baseTrace:
      Array.isArray(tr.baseTrace) && tr.baseTrace.length > 260
        ? formatRunSamplesForBundle(tr.baseTrace, {}, 260)
        : tr.baseTrace,
  }));

  const validBestLap = bundle.velocityRuns
    .filter((r) => r.totalMs > 0)
    .sort((a, b) => a.totalMs - b.totalMs)[0];

  const cleanPilotLabel =
    (params.pilotLabel ?? '').trim().slice(0, 80) ||
    eligibleTracks[0]?.name ||
    `Sessão ${cleanCode}`;
  const uploadedAt = new Date().toISOString();
  const trackNames = eligibleTracks.map((t) => t.name).slice(0, 6);

  const sessionPayload = {
    syncType: 'pilot_session_v1',
    syncCode: cleanCode,
    pilotLabel: cleanPilotLabel,
    uploadedAt,
    summary: {
      tracksCount: compactTracksForSync.length,
      runsCount: bundle.velocityRuns.length,
      bestLapMs: validBestLap ? validBestLap.totalMs : null,
      trackNames,
    },
    velocityTracks: compactTracksForSync,
    velocityRuns: bundle.velocityRuns,
    rallyWaypoints: Array.isArray(params.waypoints) ? params.waypoints.slice(0, 120) : [],
  };

  // Coordenada âncora válida para cumprir restrições básicas da tabela pistas_nuvem
  const primaryTrack = eligibleTracks[0];
  const anchorCoords = primaryTrack ? compressTrackCoords(primaryTrack) : [];
  const fallbackCoord: CloudTrackCoord = anchorCoords[0] ?? { lat: -27.634, lon: -52.273, distKm: 0 };
  const secondCoord: CloudTrackCoord =
    anchorCoords[1] ?? {
      lat: Number((fallbackCoord.lat + 0.001).toFixed(6)),
      lon: Number((fallbackCoord.lon + 0.001).toFixed(6)),
      distKm: 0.15,
    };

  const deviceId = getOrCreateDeviceIdentitySync().deviceId;
  const uniqueStamp = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const uniqueSyncName = `SYNC::${cleanCode}::${uniqueStamp}`.slice(0, 120);
  const uniqueDist = Number(
    (primaryTrack?.referenceDistanceKm && primaryTrack.referenceDistanceKm > 0
      ? primaryTrack.referenceDistanceKm
      : 0.1
    ).toFixed(3)
  );

  const fullBody = {
    nome: uniqueSyncName,
    distancia: uniqueDist,
    coordenadas: anchorCoords.length >= 2 ? anchorCoords.slice(0, 60) : [fallbackCoord, secondCoord],
    parciais: primaryTrack?.traps?.slice(0, 20) ?? [],
    device_id: deviceId,
    aprovada: false,
    criado_em: uploadedAt,
    autor: cleanCode,
    evento: PILOT_SYNC_EVENT_TAG,
    rali_nome: cleanPilotLabel,
    fingerprint: `sync_${cleanCode}_${uniqueStamp}`,
    dados_json: sessionPayload,
  };

  const fallbackPackedBody = {
    nome: uniqueSyncName,
    distancia: uniqueDist,
    coordenadas: [
      { ...fallbackCoord, _syncSessionPack: sessionPayload },
      secondCoord,
    ],
    parciais: [],
    device_id: deviceId,
    aprovada: false,
    criado_em: uploadedAt,
    autor: cleanCode,
  };

  const minimalBasePackedBody = {
    nome: uniqueSyncName,
    distancia: uniqueDist,
    coordenadas: [
      { ...fallbackCoord, _syncSessionPack: sessionPayload },
      secondCoord,
    ],
    parciais: [],
    device_id: deviceId,
    aprovada: false,
    criado_em: uploadedAt,
  };

  try {
    let postRes = await fetchWithTimeout(
      `${SUPABASE_URL}/rest/v1/pistas_nuvem`,
      {
        method: 'POST',
        headers: getSupabaseHeaders(),
        body: JSON.stringify(fullBody),
      },
      15000
    );

    if (!postRes.ok && (await isSchemaColumnMismatchResponse(postRes))) {
      postRes = await fetchWithTimeout(
        `${SUPABASE_URL}/rest/v1/pistas_nuvem`,
        {
          method: 'POST',
          headers: getSupabaseHeaders(),
          body: JSON.stringify(fallbackPackedBody),
        },
        15000
      );
    }

    if (!postRes.ok && (await isSchemaColumnMismatchResponse(postRes))) {
      postRes = await fetchWithTimeout(
        `${SUPABASE_URL}/rest/v1/pistas_nuvem`,
        {
          method: 'POST',
          headers: getSupabaseHeaders(),
          body: JSON.stringify(minimalBasePackedBody),
        },
        15000
      );
    }

    if (!postRes.ok) {
      if (await isMissingTableResponse(postRes)) {
        return {
          ok: false,
          missingTable: true,
          tracksCount: 0,
          runsCount: 0,
          syncCode: cleanCode,
          error: 'Tabela pistas_nuvem não encontrada no Supabase.',
        };
      }
      return {
        ok: false,
        tracksCount: 0,
        runsCount: 0,
        syncCode: cleanCode,
        error: `Erro ao enviar sessões para a nuvem (HTTP ${postRes.status}).`,
      };
    }

    return {
      ok: true,
      tracksCount: compactTracksForSync.length,
      runsCount: bundle.velocityRuns.length,
      syncCode: cleanCode,
    };
  } catch (err) {
    return {
      ok: false,
      tracksCount: 0,
      runsCount: 0,
      syncCode: cleanCode,
      error: err instanceof Error ? err.message : 'Falha de conexão com a nuvem.',
    };
  }
}

export async function fetchPilotCloudSessions(
  syncCode: string
): Promise<CloudPilotSessionRecord[]> {
  const cleanCode = normalizePilotSyncCode(syncCode);
  if (!cleanCode) return [];

  const filterPattern = encodeURIComponent(`SYNC::${cleanCode}::%`);
  const url = `${SUPABASE_URL}/rest/v1/pistas_nuvem?aprovada=eq.false&nome=ilike.${filterPattern}&order=criado_em.desc&select=*&limit=30`;

  const res = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      cache: 'no-store',
      headers: getSupabaseHeaders(),
    },
    12000
  );

  if (!res.ok) {
    if (await isMissingTableResponse(res)) {
      throw new CloudTracksTableMissingError();
    }
    throw new Error(`Erro ao carregar sessões na nuvem (HTTP ${res.status}).`);
  }

  const rows = (await res.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(rows)) return [];

  const out: CloudPilotSessionRecord[] = [];
  for (const row of rows) {
    let pack: Record<string, unknown> | null = null;
    if (row.dados_json && typeof row.dados_json === 'object') {
      pack = row.dados_json as Record<string, unknown>;
    } else if (typeof row.dados_json === 'string' && row.dados_json.trim().startsWith('{')) {
      try {
        pack = JSON.parse(row.dados_json) as Record<string, unknown>;
      } catch {
        pack = null;
      }
    }

    if (!pack) {
      const coords = parseJsonField<Array<Record<string, unknown>>>(row.coordenadas, []);
      const packedCoord = coords.find(
        (c) => c && typeof c === 'object' && c._syncSessionPack && typeof c._syncSessionPack === 'object'
      );
      if (packedCoord) {
        pack = packedCoord._syncSessionPack as Record<string, unknown>;
      }
    }

    if (!pack || pack.syncType !== 'pilot_session_v1') continue;

    const summary =
      pack.summary && typeof pack.summary === 'object'
        ? (pack.summary as Record<string, unknown>)
        : {};
    const vTracks = Array.isArray(pack.velocityTracks) ? pack.velocityTracks : [];
    const vRuns = Array.isArray(pack.velocityRuns) ? pack.velocityRuns : [];
    const vWps = Array.isArray(pack.rallyWaypoints) ? pack.rallyWaypoints : [];

    const bestMsRaw = Number(summary.bestLapMs);
    const tracksCount = Number(summary.tracksCount);
    const runsCount = Number(summary.runsCount);

    out.push({
      id:
        typeof row.id === 'string' || typeof row.id === 'number'
          ? row.id
          : String(row.nome ?? Date.now()),
      syncCode:
        typeof pack.syncCode === 'string' && pack.syncCode ? pack.syncCode : cleanCode,
      pilotLabel:
        typeof pack.pilotLabel === 'string' && pack.pilotLabel.trim()
          ? pack.pilotLabel.trim()
          : typeof row.rali_nome === 'string' && row.rali_nome.trim()
            ? row.rali_nome.trim()
            : `Sessão ${cleanCode}`,
      uploadedAt:
        typeof pack.uploadedAt === 'string' && pack.uploadedAt
          ? pack.uploadedAt
          : typeof row.criado_em === 'string'
            ? row.criado_em
            : new Date().toISOString(),
      tracksCount: Number.isFinite(tracksCount) ? tracksCount : vTracks.length,
      runsCount: Number.isFinite(runsCount) ? runsCount : vRuns.length,
      bestLapMs: Number.isFinite(bestMsRaw) && bestMsRaw > 0 ? bestMsRaw : null,
      trackNames: Array.isArray(summary.trackNames)
        ? summary.trackNames.filter((n): n is string => typeof n === 'string')
        : [],
      bundle: {
        velocityTracks: vTracks,
        velocityRuns: vRuns,
        rallyWaypoints: vWps,
      },
    });
  }

  return out;
}

export async function deletePilotCloudSession(sessionId: string | number): Promise<void> {
  const res = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pistas_nuvem?id=eq.${encodeURIComponent(String(sessionId))}`,
    {
      method: 'DELETE',
      headers: getSupabaseHeaders(),
    }
  );
  if (!res.ok) {
    throw new Error(`Falha ao remover sessão da nuvem (HTTP ${res.status}).`);
  }
}

