import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderPlus,
  Infinity as InfinityIcon,
  LogOut,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { AdminSecretLoginModal } from './AdminSecretLoginModal';
import { PWAInstallBanner } from './PWAInstallBanner';
import {
  clearAllTracksAndSessionsStorage,
  hasSavedTracksOrFolders,
} from '../utils/velocityStorage';
import {
  applyGithubReleaseUpdate,
  checkGithubReleaseUpdate,
  deleteDispositivoRecord,
  type DeviceLicenseStatus,
  type DispositivoRecord,
  fetchAllDispositivos,
  getOrCreateDeviceIdentitySync,
  type GithubReleaseCheckResult,
  isLicenseExpired,
  logoutAdminSession,
  performOtaPwaUpdateAndReload,
  updateDispositivoRecord,
  useAdminLicenseSession,
} from '../services/deviceLicenseService';
import {
  CLOUD_DEFAULT_FOLDER_NAME,
  deleteCloudFolder,
  deleteCloudTrack,
  deduplicateCloudTracksAdmin,
  fetchAllCloudTracksAdmin,
  groupCloudTrackDuplicates,
  groupCloudTracksByFolder,
  isLegacyFolderPlaceholderRow,
  isMissingCloudTracksTableError,
  normalizeCloudFolderName,
  type PistaNuvemRecord,
  PISTAS_NUVEM_SETUP_SQL,
  PISTAS_NUVEM_UNIQUE_CONSTRAINT_SQL,
  renameCloudFolder,
  updateCloudTrackApproval,
  updateCloudTrackFolder,
} from '../services/cloudTracksService';
import { ENABLE_SUBSCRIPTION_GATE, useAuthSession } from '../utils/authSubscription';

interface AccountSubscriptionPanelProps {
  deviceLicense?: DeviceLicenseStatus;
  checkingDeviceLicense?: boolean;
  onRecheckDeviceLicense?: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatDateTimePtBr(iso: string | null | undefined): string {
  if (!iso) return '--';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '--';
  return new Date(ms).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatExpirationShortPtBr(expiresAt: string | null | undefined): string {
  if (!expiresAt) return '';
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function formatExpirationLabel(expiresAt: string | null | undefined): string {
  if (!expiresAt) return 'Vitalício';
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return 'Vitalício';
  const dateStr = new Date(ms).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timeStr = new Date(ms).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return ms < Date.now() ? `Expirou em ${dateStr} ${timeStr}` : `Válido até ${dateStr} ${timeStr}`;
}

function addDaysFromBase(currentExpiresAt: string | null | undefined, days: number): string {
  const now = Date.now();
  const parsed = currentExpiresAt ? Date.parse(currentExpiresAt) : NaN;
  const baseMs = Number.isFinite(parsed) && parsed > now ? parsed : now;
  return new Date(baseMs + days * DAY_MS).toISOString();
}

function isDeviceInTrial24h(d: DispositivoRecord): boolean {
  if (d.allowed === false || !d.expires_at) return false;
  const expMs = Date.parse(d.expires_at);
  if (!Number.isFinite(expMs) || expMs < Date.now()) return false;
  const name = (d.pilot_name ?? '').toLowerCase();
  return name.includes('teste 24h') || expMs - Date.now() <= 26 * 60 * 60 * 1000;
}

export const AccountSubscriptionPanel: React.FC<AccountSubscriptionPanelProps> = ({
  deviceLicense,
  checkingDeviceLicense = false,
  onRecheckDeviceLicense,
}) => {
  const adminSession = useAdminLicenseSession();
  const { isAdmin: isBackendAdmin } = useAuthSession();
  const currentIdentity = useMemo(
    () => deviceLicense?.identity ?? getOrCreateDeviceIdentitySync(),
    [deviceLicense]
  );

  const isUnifiedAdmin = Boolean(adminSession) || (ENABLE_SUBSCRIPTION_GATE && isBackendAdmin);

  const [copiedId, setCopiedId] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const tapCountRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);

  // App Version Update check state (GitHub Releases)
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<{
    status: 'latest' | 'available' | 'error';
    remoteInfo?: GithubReleaseCheckResult | null;
    message: string;
  } | null>(null);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateDownloadProgress, setUpdateDownloadProgress] = useState<number | null>(null);
  const [checkingSavedTracks, setCheckingSavedTracks] = useState(false);
  const [showUpdateTracksModal, setShowUpdateTracksModal] = useState(false);

  // Supabase dispositivos & pistas_nuvem admin state
  const [adminTab, setAdminTab] = useState<'devices' | 'tracks'>('devices');
  const [devices, setDevices] = useState<DispositivoRecord[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [deviceSearch, setDeviceSearch] = useState('');
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [expandedDeviceId, setExpandedDeviceId] = useState<string | null>(null);
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [panelFeedback, setPanelFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const [cloudTracks, setCloudTracks] = useState<PistaNuvemRecord[]>([]);
  const [cloudTracksLoading, setCloudTracksLoading] = useState(false);
  const [cloudTracksError, setCloudTracksError] = useState<string | null>(null);
  const [cloudTracksMissingTable, setCloudTracksMissingTable] = useState(false);
  const [copiedTrackSql, setCopiedTrackSql] = useState(false);
  const [showUniqueSqlBox, setShowUniqueSqlBox] = useState(false);
  const [copiedUniqueSql, setCopiedUniqueSql] = useState(false);
  const [cleaningDuplicates, setCleaningDuplicates] = useState(false);
  const [trackSearch, setTrackSearch] = useState('');
  const [busyTrackKey, setBusyTrackKey] = useState<string | null>(null);
  const [confirmDeleteTrackKey, setConfirmDeleteTrackKey] = useState<string | null>(null);
  const [expandedAdminFolders, setExpandedAdminFolders] = useState<Record<string, boolean>>({});
  const [moveTrackTarget, setMoveTrackTarget] = useState<{
    track: PistaNuvemRecord;
    key: string;
  } | null>(null);
  const [moveFolderSelection, setMoveFolderSelection] = useState<string>(CLOUD_DEFAULT_FOLDER_NAME);
  const [moveFolderNewName, setMoveFolderNewName] = useState<string>('');
  const [movingTrackFolder, setMovingTrackFolder] = useState(false);
  const [renameFolderTarget, setRenameFolderTarget] = useState<string | null>(null);
  const [renameFolderInput, setRenameFolderInput] = useState<string>('');
  const [renamingFolder, setRenamingFolder] = useState(false);
  const [confirmDeleteFolderName, setConfirmDeleteFolderName] = useState<string | null>(null);
  const [deletingFolderName, setDeletingFolderName] = useState<string | null>(null);
  const [customCloudFolders, setCustomCloudFolders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pitstop_admin_custom_cloud_folders_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())) : [];
    } catch {
      return [];
    }
  });
  const [newCloudFolderModalOpen, setNewCloudFolderModalOpen] = useState(false);
  const [newCloudFolderInput, setNewCloudFolderInput] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem('pitstop_admin_custom_cloud_folders_v1', JSON.stringify(customCloudFolders));
    } catch {
      // ignore storage errors
    }
  }, [customCloudFolders]);

  const handleVersionRowTap = () => {
    tapCountRef.current += 1;
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
    }
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      tapTimerRef.current = null;
      if (!isUnifiedAdmin) {
        setAdminModalOpen(true);
      }
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapCountRef.current = 0;
      tapTimerRef.current = null;
    }, 2500);
  };

  const loadDevices = useCallback(async () => {
    if (!isUnifiedAdmin) return;
    setDevicesLoading(true);
    setDevicesError(null);
    try {
      const list = await fetchAllDispositivos();
      setDevices(list);
      setEditingNames((prev) => {
        const next: Record<string, string> = {};
        for (const item of list) {
          next[item.device_id] = prev[item.device_id] ?? item.pilot_name ?? '';
        }
        return next;
      });
    } catch (err) {
      setDevicesError(
        err instanceof Error ? err.message : 'Não foi possível carregar os dispositivos.'
      );
    } finally {
      setDevicesLoading(false);
    }
  }, [isUnifiedAdmin]);

  const loadCloudTracks = useCallback(async () => {
    if (!isUnifiedAdmin) return;
    setCloudTracksLoading(true);
    setCloudTracksError(null);
    setCloudTracksMissingTable(false);
    try {
      const list = await fetchAllCloudTracksAdmin();
      setCloudTracks(list);
    } catch (err) {
      if (isMissingCloudTracksTableError(err)) {
        setCloudTracksMissingTable(true);
        setCloudTracksError(null);
      } else {
        setCloudTracksError(
          err instanceof Error ? err.message : 'Não foi possível carregar as pistas da nuvem.'
        );
      }
    } finally {
      setCloudTracksLoading(false);
    }
  }, [isUnifiedAdmin]);

  const handleCopyTrackSetupSql = async () => {
    try {
      await navigator.clipboard.writeText(PISTAS_NUVEM_SETUP_SQL);
      setCopiedTrackSql(true);
      window.setTimeout(() => setCopiedTrackSql(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  useEffect(() => {
    if (isUnifiedAdmin) {
      void loadDevices();
      void loadCloudTracks();
    }
  }, [isUnifiedAdmin, loadDevices, loadCloudTracks]);

  const handleCopyCurrentId = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(currentIdentity.deviceId);
      } else {
        const ta = document.createElement('textarea');
        ta.value = currentIdentity.deviceId;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateCheckResult(null);
    setShowUpdateTracksModal(false);
    try {
      if (Capacitor.isNativePlatform()) {
        const remote = await checkGithubReleaseUpdate();
        if (remote.hasUpdate) {
          const remoteVersion =
            remote.tagName?.trim() ||
            (remote.versionCode ? `build ${remote.versionCode}` : '');
          setUpdateCheckResult({
            status: 'available',
            remoteInfo: remote,
            message: remoteVersion
              ? `Nova atualização disponível: ${remoteVersion}`
              : 'Nova atualização disponível',
          });
        } else {
          setUpdateCheckResult({
            status: 'latest',
            remoteInfo: remote,
            message: 'Seu aplicativo já está atualizado',
          });
        }
        return;
      }

      const ota = await performOtaPwaUpdateAndReload();
      if (!ota.ok) {
        setUpdateCheckResult({
          status: 'error',
          message: ota.error
            ? `Sem conexão para atualizar (${ota.error}).`
            : 'Sem conexão para verificar atualizações.',
        });
        return;
      }

      setUpdatingApp(true);
      setUpdateCheckResult({
        status: 'available',
        message: 'Atualizando para a versão mais recente...',
      });
      window.setTimeout(() => {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('_upd', String(Date.now()));
          window.location.replace(url.toString());
        } catch {
          window.location.reload();
        }
      }, 650);
    } catch (err) {
      setUpdateCheckResult({
        status: 'error',
        message:
          err instanceof Error
            ? `Erro ao verificar atualizações (${err.message}).`
            : 'Sem conexão para verificar atualizações.',
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const executeAppUpdate = async (clearTracks: boolean) => {
    const remoteInfo = updateCheckResult?.remoteInfo;
    const remoteVersion = remoteInfo?.tagName?.trim() || '';
    setShowUpdateTracksModal(false);
    setUpdatingApp(true);
    setUpdateDownloadProgress(0);
    setUpdateCheckResult({
      status: 'available',
      remoteInfo,
      message: clearTracks
        ? `Limpando pistas salvas e baixando ${remoteVersion || 'atualização'}...`
        : `Baixando ${remoteVersion || 'atualização'}... 0%`,
    });

    try {
      if (clearTracks) {
        await clearAllTracksAndSessionsStorage();
      }
      const installResult = await applyGithubReleaseUpdate({
        apkDownloadUrl: remoteInfo?.apkDownloadUrl,
        publishedAt: remoteInfo?.publishedAt,
        onProgress: (pct) => {
          setUpdateDownloadProgress(pct);
        },
      });
      if (installResult.needsPermission) {
        setUpdateCheckResult({
          status: 'error',
          remoteInfo,
          message:
            'Permita instalar apps deste aplicativo nas configurações do Android e toque em ATUALIZAR novamente.',
        });
      } else if (installResult.launched) {
        setUpdateCheckResult({
          status: 'available',
          remoteInfo,
          message: 'Instalador do Android aberto. Confirme a atualização no sistema.',
        });
      }
    } catch (err) {
      const detail =
        err instanceof Error && err.message
          ? err.message
          : typeof err === 'string' && err
            ? err
            : 'Erro desconhecido ao baixar/abrir APK.';
      setUpdateCheckResult({
        status: 'error',
        remoteInfo,
        message: `Falha ao atualizar: ${detail}`,
      });
    } finally {
      setUpdatingApp(false);
      setUpdateDownloadProgress(null);
    }
  };

  const handleClickUpdateButton = async () => {
    if (updatingApp || checkingSavedTracks) return;
    setCheckingSavedTracks(true);
    try {
      const hasTracks = await hasSavedTracksOrFolders();
      if (hasTracks) {
        setShowUpdateTracksModal(true);
        return;
      }
    } catch {
      // If check fails unexpectedly, proceed safely keeping local data
    } finally {
      setCheckingSavedTracks(false);
    }
    await executeAppUpdate(false);
  };

  const handleAdminLogout = () => {
    logoutAdminSession();
    setExpandedDeviceId(null);
    setConfirmDeleteId(null);
    onRecheckDeviceLicense?.();
  };

  const handleUpdateDevice = async (
    deviceId: string,
    patch: Partial<Pick<DispositivoRecord, 'pilot_name' | 'allowed' | 'expires_at'>>,
    successMsg: string
  ) => {
    setBusyDeviceId(deviceId);
    setPanelFeedback(null);
    try {
      const updated = await updateDispositivoRecord(deviceId, patch);
      setDevices((prev) =>
        prev.map((d) => (d.device_id === deviceId ? { ...d, ...updated } : d))
      );
      if ('pilot_name' in updated) {
        setEditingNames((prev) => ({
          ...prev,
          [deviceId]: updated.pilot_name ?? '',
        }));
      }
      if (deviceId === currentIdentity.deviceId) {
        onRecheckDeviceLicense?.();
      }
      setPanelFeedback({ ok: true, msg: successMsg });
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao atualizar dispositivo.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleDeleteDevice = async (deviceId: string) => {
    setBusyDeviceId(deviceId);
    setPanelFeedback(null);
    try {
      await deleteDispositivoRecord(deviceId);
      setDevices((prev) => prev.filter((d) => d.device_id !== deviceId));
      setConfirmDeleteId(null);
      if (deviceId === currentIdentity.deviceId) {
        onRecheckDeviceLicense?.();
      }
      setPanelFeedback({ ok: true, msg: `Dispositivo ${deviceId} removido.` });
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Erro ao excluir dispositivo.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  };

  const summary = useMemo(() => {
    let active = 0;
    let trial = 0;
    let blockedOrExpired = 0;

    for (const d of devices) {
      const expired = isLicenseExpired(d.expires_at);
      if (d.allowed === false || expired) {
        blockedOrExpired += 1;
      } else {
        active += 1;
        if (isDeviceInTrial24h(d)) {
          trial += 1;
        }
      }
    }

    return {
      total: devices.length,
      active,
      trial,
      blockedOrExpired,
    };
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    const sorted = [...devices].sort((a, b) => {
      if (a.device_id === currentIdentity.deviceId) return -1;
      if (b.device_id === currentIdentity.deviceId) return 1;
      return 0;
    });
    if (!q) return sorted;
    return sorted.filter((d) => {
      const pName = (d.pilot_name ?? '').toLowerCase();
      const dId = d.device_id.toLowerCase();
      const model = (d.device_model ?? '').toLowerCase();
      return pName.includes(q) || dId.includes(q) || model.includes(q);
    });
  }, [devices, deviceSearch, currentIdentity.deviceId]);

  const getTrackRowKey = (t: PistaNuvemRecord, idx?: number) =>
    t.id !== undefined && t.id !== null ? String(t.id) : `${t.device_id}::${t.nome}::${idx ?? 0}`;

  const handleToggleTrackApproval = async (track: PistaNuvemRecord, key: string) => {
    setBusyTrackKey(key);
    setPanelFeedback(null);
    try {
      const nextApproved = !track.aprovada;
      const updated = await updateCloudTrackApproval(track, nextApproved);
      setCloudTracks((prev) =>
        prev.map((item, i) => (getTrackRowKey(item, i) === key ? { ...item, ...updated } : item))
      );
      setPanelFeedback({
        ok: true,
        msg: nextApproved
          ? `Pista "${track.nome}" aprovada na biblioteca online.`
          : `Pista "${track.nome}" ocultada da biblioteca online.`,
      });
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao atualizar status da pista.',
      });
    } finally {
      setBusyTrackKey(null);
    }
  };

  const handleDeleteCloudTrack = async (track: PistaNuvemRecord, key: string) => {
    setBusyTrackKey(key);
    setPanelFeedback(null);
    try {
      await deleteCloudTrack(track);
      setCloudTracks((prev) => prev.filter((item, i) => getTrackRowKey(item, i) !== key));
      setConfirmDeleteTrackKey(null);
      setPanelFeedback({
        ok: true,
        msg: `Pista "${track.nome}" removida da nuvem.`,
      });
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao excluir pista da nuvem.',
      });
    } finally {
      setBusyTrackKey(null);
    }
  };

  const cloudDedupeAnalysis = useMemo(
    () => groupCloudTrackDuplicates(cloudTracks),
    [cloudTracks]
  );

  const cloudTrackSummary = useMemo(() => {
    let approved = 0;
    let hidden = 0;
    for (const t of cloudDedupeAnalysis.uniqueOriginals) {
      if (t.aprovada) approved += 1;
      else hidden += 1;
    }
    return {
      total: cloudDedupeAnalysis.uniqueOriginals.length,
      approved,
      hidden,
      duplicateCount: cloudDedupeAnalysis.duplicatesToDelete.length,
    };
  }, [cloudDedupeAnalysis]);

  const filteredCloudTracks = useMemo(() => {
    const q = trackSearch.trim().toLowerCase();
    const list = cloudDedupeAnalysis.uniqueOriginals;
    if (!q) return list;
    return list.filter(
      (t) =>
        t.nome.toLowerCase().includes(q) ||
        t.device_id.toLowerCase().includes(q) ||
        (t.folder_name ?? '').toLowerCase().includes(q)
    );
  }, [cloudDedupeAnalysis.uniqueOriginals, trackSearch]);

  const groupedAdminCloudFolders = useMemo(() => {
    const baseGroups = groupCloudTracksByFolder(filteredCloudTracks);
    const existingSet = new Set(baseGroups.map((g) => g.folderName.toLowerCase()));
    const q = trackSearch.trim().toLowerCase();
    const extraEmptyGroups = customCloudFolders
      .filter((fn) => fn.trim() && fn !== CLOUD_DEFAULT_FOLDER_NAME && !existingSet.has(fn.trim().toLowerCase()))
      .filter((fn) => !q || fn.toLowerCase().includes(q))
      .map((fn) => ({
        folderName: fn.trim(),
        isDefaultAvulsa: false,
        tracks: [] as PistaNuvemRecord[],
      }));
    return [...baseGroups, ...extraEmptyGroups].sort((a, b) => {
      if (a.isDefaultAvulsa !== b.isDefaultAvulsa) return a.isDefaultAvulsa ? 1 : -1;
      return a.folderName.localeCompare(b.folderName, 'pt-BR', { sensitivity: 'base' });
    });
  }, [filteredCloudTracks, customCloudFolders, trackSearch]);

  const existingCloudFolderNames = useMemo(() => {
    const set = new Set<string>();
    for (const fn of customCloudFolders) {
      const norm = normalizeCloudFolderName(fn);
      if (norm !== CLOUD_DEFAULT_FOLDER_NAME) set.add(norm);
    }
    for (const t of cloudDedupeAnalysis.uniqueOriginals) {
      const fn = normalizeCloudFolderName(t.folder_name || t.pasta_nome);
      if (fn !== CLOUD_DEFAULT_FOLDER_NAME) set.add(fn);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  }, [cloudDedupeAnalysis.uniqueOriginals, customCloudFolders]);

  const handleOpenMoveTrackModal = (track: PistaNuvemRecord, key: string) => {
    const currentFolder = normalizeCloudFolderName(track.folder_name || track.pasta_nome);
    setMoveTrackTarget({ track, key });
    setMoveFolderSelection(currentFolder);
    setMoveFolderNewName('');
  };

  const handleConfirmMoveTrackFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTrackTarget) return;
    const rawDest =
      moveFolderSelection === '__new__' ? moveFolderNewName.trim() : moveFolderSelection;
    if (moveFolderSelection === '__new__' && !rawDest) {
      setPanelFeedback({ ok: false, msg: 'Digite o nome da nova pasta de destino.' });
      return;
    }
    const targetFolder = normalizeCloudFolderName(rawDest);
    setMovingTrackFolder(true);
    setPanelFeedback(null);
    try {
      const updated = await updateCloudTrackFolder(moveTrackTarget.track, targetFolder);
      setCloudTracks((prev) =>
        prev.map((item, i) =>
          getTrackRowKey(item, i) === moveTrackTarget.key ? { ...item, ...updated } : item
        )
      );
      setExpandedAdminFolders((prev) => ({ ...prev, [targetFolder]: true }));
      setPanelFeedback({
        ok: true,
        msg: `Pista "${moveTrackTarget.track.nome}" movida para "${targetFolder}".`,
      });
      setMoveTrackTarget(null);
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao mover pista para outra pasta.',
      });
    } finally {
      setMovingTrackFolder(false);
    }
  };

  const handleConfirmRenameFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFolderTarget) return;
    const nextName = normalizeCloudFolderName(renameFolderInput);
    if (!renameFolderInput.trim()) {
      setPanelFeedback({ ok: false, msg: 'Informe o novo nome da pasta.' });
      return;
    }
    const rowsInFolder = cloudDedupeAnalysis.uniqueOriginals.filter(
      (t) => normalizeCloudFolderName(t.folder_name || t.pasta_nome) === renameFolderTarget
    );
    if (rowsInFolder.length === 0) {
      setRenameFolderTarget(null);
      return;
    }
    setRenamingFolder(true);
    setPanelFeedback(null);
    try {
      const res = await renameCloudFolder(rowsInFolder, nextName);
      await loadCloudTracks();
      setExpandedAdminFolders((prev) => ({ ...prev, [res.folderName]: true }));
      setPanelFeedback({
        ok: res.failed === 0,
        msg:
          res.failed > 0
            ? `Pasta renomeada parcialmente (${res.updated} atualizada(s), ${res.failed} falha(s)).`
            : `Pasta "${renameFolderTarget}" renomeada para "${res.folderName}" (${res.updated} pista(s)).`,
      });
      setRenameFolderTarget(null);
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao renomear pasta.',
      });
    } finally {
      setRenamingFolder(false);
    }
  };

  const handleCreateCustomCloudFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeCloudFolderName(newCloudFolderInput);
    if (!newCloudFolderInput.trim() || cleaned === CLOUD_DEFAULT_FOLDER_NAME) {
      setPanelFeedback({ ok: false, msg: 'Informe um nome válido para a nova pasta.' });
      return;
    }
    setCustomCloudFolders((prev) =>
      prev.some((f) => f.toLowerCase() === cleaned.toLowerCase()) ? prev : [cleaned, ...prev]
    );
    setExpandedAdminFolders((prev) => ({ ...prev, [cleaned]: true }));
    setNewCloudFolderInput('');
    setNewCloudFolderModalOpen(false);
    setPanelFeedback({ ok: true, msg: `Pasta "${cleaned}" criada.` });
  };

  const handleConfirmDeleteFolder = async (folderName: string) => {
    const rowsInFolder = cloudDedupeAnalysis.uniqueOriginals.filter(
      (t) => normalizeCloudFolderName(t.folder_name || t.pasta_nome) === folderName
    );
    if (rowsInFolder.length === 0) {
      setCustomCloudFolders((prev) => prev.filter((f) => f.toLowerCase() !== folderName.toLowerCase()));
      setConfirmDeleteFolderName(null);
      setPanelFeedback({ ok: true, msg: `Pasta vazia "${folderName}" removida.` });
      return;
    }
    setDeletingFolderName(folderName);
    setPanelFeedback(null);
    try {
      const res = await deleteCloudFolder(rowsInFolder);
      setCustomCloudFolders((prev) => prev.filter((f) => f.toLowerCase() !== folderName.toLowerCase()));
      await loadCloudTracks();
      setConfirmDeleteFolderName(null);
      setPanelFeedback({
        ok: res.failed === 0,
        msg:
          res.failed > 0
            ? `Exclusão parcial da pasta "${folderName}": ${res.deleted} removida(s), ${res.failed} falha(s).`
            : `Pasta "${folderName}" e suas ${res.deleted} pista(s) foram excluídas da nuvem.`,
      });
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao excluir pasta.',
      });
    } finally {
      setDeletingFolderName(null);
    }
  };

  const handleCleanupCloudDuplicates = async () => {
    setCleaningDuplicates(true);
    setPanelFeedback(null);
    try {
      const res = await deduplicateCloudTracksAdmin();
      await loadCloudTracks();
      if (res.removed === 0 && res.failed === 0) {
        setPanelFeedback({
          ok: true,
          msg: `Nenhuma duplicata encontrada na nuvem (${res.kept} pista(s) únicas).`,
        });
      } else {
        setPanelFeedback({
          ok: res.failed === 0,
          msg:
            res.failed > 0
              ? `Limpeza parcial: ${res.removed} duplicata(s) removida(s), ${res.failed} falha(s). ${res.kept} originais mantidas.`
              : `Limpeza concluída: ${res.removed} cópia(s) repetida(s) removida(s), mantendo ${res.kept} pista(s) originais.`,
        });
      }
    } catch (err) {
      setPanelFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Falha ao limpar duplicatas na nuvem.',
      });
    } finally {
      setCleaningDuplicates(false);
    }
  };

  const handleCopyUniqueConstraintSql = async () => {
    try {
      await navigator.clipboard.writeText(PISTAS_NUVEM_UNIQUE_CONSTRAINT_SQL);
      setCopiedUniqueSql(true);
      window.setTimeout(() => setCopiedUniqueSql(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const isAllowed = isUnifiedAdmin || deviceLicense?.status !== 'blocked';

  const statusText = useMemo(() => {
    if (isUnifiedAdmin || deviceLicense?.isAdminBypass) {
      return 'Liberado (Admin)';
    }
    if (!deviceLicense || deviceLicense.status !== 'blocked') {
      if (!deviceLicense?.expiresAt) return 'Liberado';
      const ms = Date.parse(deviceLicense.expiresAt);
      if (Number.isFinite(ms)) {
        const remainingH = Math.max(0, Math.ceil((ms - Date.now()) / (60 * 60 * 1000)));
        if (remainingH <= 26) {
          return `Liberado (Teste ${remainingH}h)`;
        }
        return `Liberado · até ${new Date(ms).toLocaleDateString('pt-BR')}`;
      }
      return 'Liberado';
    }
    return deviceLicense.reason === 'expired' ? 'Bloqueado (Expirado)' : 'Bloqueado';
  }, [deviceLicense, isUnifiedAdmin]);

  return (
    <div className="space-y-3">
      {/* CARD DE CREDENCIAL DO APARELHO (Motorsport / Telemetria Pro) */}
      <section className="rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 space-y-3">
        <div className="space-y-1.5">
          <p className="font-mono text-[11px] font-bold tracking-[0.14em] text-[var(--ps-muted)] uppercase leading-none">
            ID do Aparelho
          </p>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Smartphone className="h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
              <span className="font-mono text-[20px] font-extrabold tracking-[0.12em] text-[var(--ps-text)] tabular-nums select-all leading-none">
                {currentIdentity.deviceId}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--ps-text)]">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    isAllowed ? 'bg-emerald-400' : 'bg-red-500'
                  }`}
                />
                <span>{statusText}</span>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopyCurrentId()}
                aria-label="Copiar ID do aparelho"
                title="Copiar ID"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-text)] transition-colors hover:border-white/30"
              >
                {copiedId ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                )}
              </button>

              {onRecheckDeviceLicense && (
                <button
                  type="button"
                  disabled={checkingDeviceLicense}
                  onClick={onRecheckDeviceLicense}
                  aria-label="Sincronizar licença"
                  title="Sincronizar licença"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-text)] transition-colors hover:border-white/30 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[var(--ps-muted)] ${checkingDeviceLicense ? 'animate-spin' : ''}`}
                  />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Linha inferior: Aparelho e Versão em largura total sem cortar + Atualização APK (Android) ou Modo Web / PWA */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--ps-border)] pt-3">
          <div
            onClick={handleVersionRowTap}
            className="min-w-0 flex-1 cursor-default select-none font-mono"
          >
            <span className="block text-[11px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
              Aparelho / Versão
            </span>
            <span className="mt-0.5 block break-words text-[13px] font-semibold text-[var(--ps-text)] leading-snug">
              {currentIdentity.deviceModel} · {currentIdentity.appVersion}
            </span>
            {!Capacitor.isNativePlatform() && (
              <span className="mt-1 inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-sans text-[11px] font-bold text-sky-300">
                Modo Web / PWA (Atualização Automática)
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={checkingUpdate || updatingApp || checkingSavedTracks}
            onClick={() => void handleCheckForUpdates()}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-transparent px-3 text-xs font-bold text-[var(--ps-text)] transition-colors hover:border-white/35 hover:bg-white/5 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[var(--ps-muted)] ${
                checkingUpdate || updatingApp ? 'animate-spin' : ''
              }`}
            />
            <span>
              {updatingApp
                ? Capacitor.isNativePlatform() && updateDownloadProgress !== null
                  ? `Baixando ${updateDownloadProgress}%...`
                  : 'Atualizando...'
                : checkingUpdate
                  ? 'Verificando...'
                  : Capacitor.isNativePlatform()
                    ? 'Verificar Atualização'
                    : 'Verificar e Recarregar Nova Versão'}
            </span>
          </button>
        </div>

        {!Capacitor.isNativePlatform() && <PWAInstallBanner variant="settings" />}

        {updateCheckResult && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] font-medium ${
              updateCheckResult.status === 'available'
                ? 'border-emerald-500/35 bg-[#141619] text-[var(--ps-text)]'
                : updateCheckResult.status === 'error'
                  ? 'border-amber-500/45 bg-[#141619] text-amber-200'
                  : 'border-[var(--ps-border)] bg-[#141619] text-[var(--ps-text)]'
            }`}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  updateCheckResult.status === 'available'
                    ? 'bg-emerald-400'
                    : updateCheckResult.status === 'error'
                      ? 'bg-amber-400'
                      : 'bg-zinc-400'
                }`}
              />
              <span className="leading-snug break-words">
                {updatingApp && Capacitor.isNativePlatform()
                  ? `Baixando ${updateCheckResult.remoteInfo?.tagName?.trim() || 'atualização'}... ${updateDownloadProgress ?? 0}%`
                  : updateCheckResult.message}
              </span>
            </span>
            {Capacitor.isNativePlatform() && updateCheckResult.remoteInfo?.hasUpdate && (
              <button
                type="button"
                disabled={updatingApp || checkingSavedTracks}
                onClick={() => void handleClickUpdateButton()}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500 px-3.5 text-xs font-extrabold tracking-wide text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60 whitespace-nowrap uppercase"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {checkingSavedTracks
                    ? 'Preparando...'
                    : updatingApp
                      ? `Baixando ${updateDownloadProgress ?? 0}%`
                      : 'ATUALIZAR'}
                </span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* PAINEL ADMIN SÓBRIO & EXPANSÍVEL (DISPOSITIVOS | PISTAS) */}
      {isUnifiedAdmin && (
        <section className="rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ps-muted)]" />
              <h3 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                Painel Admin · {adminTab === 'devices' ? 'Dispositivos' : 'Pistas na Nuvem'}
              </h3>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={adminTab === 'devices' ? devicesLoading : cloudTracksLoading}
                onClick={() => {
                  if (adminTab === 'devices') void loadDevices();
                  else void loadCloudTracks();
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-white/30"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[var(--ps-muted)] ${
                    (adminTab === 'devices' ? devicesLoading : cloudTracksLoading) ? 'animate-spin' : ''
                  }`}
                />
                <span>Atualizar</span>
              </button>

              {adminSession && (
                <button
                  type="button"
                  onClick={handleAdminLogout}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] px-3 text-xs font-bold text-[var(--ps-muted)] hover:border-white/30 hover:text-[var(--ps-text)]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sair</span>
                </button>
              )}
            </div>
          </div>

          {/* Abas Compactas: Dispositivos | Pistas */}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--ps-border)] bg-[#141619] p-1 font-mono text-xs tabular-nums">
            <button
              type="button"
              onClick={() => {
                setPanelFeedback(null);
                setAdminTab('devices');
              }}
              className={`min-h-[36px] rounded-md px-3 font-extrabold transition-colors ${
                adminTab === 'devices'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                  : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Dispositivos ({devices.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setPanelFeedback(null);
                setAdminTab('tracks');
                if (cloudTracks.length === 0) void loadCloudTracks();
              }}
              className={`min-h-[36px] rounded-md px-3 font-extrabold transition-colors ${
                adminTab === 'tracks'
                  ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                  : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              Pistas ({cloudTrackSummary.total})
            </button>
          </div>

          {panelFeedback && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs font-medium bg-[#141619] ${
                panelFeedback.ok
                  ? 'border-emerald-500/35 text-emerald-300'
                  : 'border-red-500/35 text-red-300'
              }`}
            >
              {panelFeedback.msg}
            </div>
          )}

          {adminTab === 'tracks' ? (
            <div className="space-y-3">
              {/* Contadores de Pistas */}
              <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums">
                {[
                  { label: 'Únicas', value: cloudTrackSummary.total, dotClass: 'bg-zinc-400' },
                  { label: 'Aprovadas', value: cloudTrackSummary.approved, dotClass: 'bg-emerald-400' },
                  { label: 'Ocultas', value: cloudTrackSummary.hidden, dotClass: 'bg-amber-400' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="flex items-center justify-between rounded-lg border border-[var(--ps-border)] bg-[#141619] px-2.5 py-1.5"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-[var(--ps-muted)] uppercase">
                      <span className={`h-1.5 w-1.5 rounded-full ${stat.dotClass}`} />
                      <span>{stat.label}</span>
                    </span>
                    <span className="text-sm font-black text-[var(--ps-text)] leading-none">
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>

              {/* Ações Anti-Duplicatas: Limpar Duplicatas + SQL Trava UNIQUE */}
              {!cloudTracksMissingTable && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[#141619] px-3 py-2">
                  <div className="min-w-0 flex-1 text-[11px] font-medium text-[var(--ps-muted)]">
                    {cloudTrackSummary.duplicateCount > 0 ? (
                      <span className="text-amber-300 font-semibold">
                        {cloudTrackSummary.duplicateCount} cópia(s) duplicada(s) detectada(s) na nuvem
                      </span>
                    ) : (
                      <span>Nenhuma duplicata ativa na nuvem</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={cleaningDuplicates || cloudTracksLoading}
                      onClick={() => void handleCleanupCloudDuplicates()}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-amber-400/50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-amber-400" />
                      <span>
                        {cleaningDuplicates
                          ? 'Limpando...'
                          : cloudTrackSummary.duplicateCount > 0
                            ? `Limpar Duplicatas (${cloudTrackSummary.duplicateCount})`
                            : 'Limpar Duplicatas'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowUniqueSqlBox((v) => !v)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 text-xs font-semibold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                    >
                      <span>{showUniqueSqlBox ? 'Ocultar SQL' : 'SQL Trava UNIQUE'}</span>
                    </button>
                  </div>
                </div>
              )}

              {showUniqueSqlBox && !cloudTracksMissingTable && (
                <div className="rounded-xl border border-[var(--ps-border-strong)] bg-[#141619] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-bold text-[var(--ps-text)]">
                      Restrição UNIQUE no Supabase (PostgreSQL) — bloqueia duplicatas na raiz
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyUniqueConstraintSql()}
                      className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-white/30"
                    >
                      {copiedUniqueSql ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedUniqueSql ? 'SQL Copiado' : 'Copiar SQL'}</span>
                    </button>
                  </div>
                  <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--ps-border)] bg-black/60 p-2 font-mono text-[10px] leading-relaxed text-zinc-300 select-all">
                    {PISTAS_NUVEM_UNIQUE_CONSTRAINT_SQL}
                  </pre>
                </div>
              )}

              {/* Busca de Pistas + Nova Pasta */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ps-muted)]" />
                  <input
                    type="text"
                    value={trackSearch}
                    onChange={(e) => setTrackSearch(e.target.value)}
                    placeholder="Buscar nome da pista, pasta ou ID..."
                    className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] pr-3 pl-9 text-[13px] font-medium text-[var(--ps-text)] focus:border-white/40 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewCloudFolderInput('');
                    setNewCloudFolderModalOpen(true);
                  }}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/50 bg-[var(--ps-accent)]/15 px-3.5 text-xs font-extrabold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/25 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>Nova Pasta</span>
                </button>
              </div>

              {cloudTracksMissingTable && (
                <div className="rounded-xl border border-amber-500/40 bg-[#141619] p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-xs font-extrabold text-amber-300 uppercase">
                        Tabela pistas_nuvem não configurada no Supabase
                      </p>
                      <p className="text-[11px] text-[var(--ps-muted)]">
                        Execute o SQL abaixo no SQL Editor do seu projeto Supabase e toque em Atualizar.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyTrackSetupSql()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25"
                    >
                      {copiedTrackSql ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedTrackSql ? 'SQL Copiado' : 'Copiar SQL'}</span>
                    </button>
                  </div>
                  <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--ps-border)] bg-black/60 p-2 font-mono text-[10px] leading-relaxed text-zinc-300 select-all">
                    {PISTAS_NUVEM_SETUP_SQL}
                  </pre>
                </div>
              )}

              {cloudTracksError && !cloudTracksMissingTable && (
                <div className="rounded-lg border border-red-500/35 bg-[#141619] px-3 py-2 text-xs text-red-300">
                  {cloudTracksError}
                </div>
              )}

              {cloudTracksLoading && cloudTracks.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--ps-muted)]">
                  Carregando pistas enviadas para a nuvem...
                </div>
              ) : groupedAdminCloudFolders.length === 0 && !cloudTracksMissingTable ? (
                <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-[var(--ps-muted)]">
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Nenhuma pista encontrada em pistas_nuvem.</span>
                </div>
              ) : groupedAdminCloudFolders.length > 0 ? (
                <div className="space-y-3">
                  {groupedAdminCloudFolders.map((folderGroup) => {
                    const isExpanded = expandedAdminFolders[folderGroup.folderName] !== false;
                    const confirmingFolderDelete =
                      confirmDeleteFolderName === folderGroup.folderName;
                    const isDeletingFolder = deletingFolderName === folderGroup.folderName;

                    return (
                      <div
                        key={folderGroup.folderName}
                        className="overflow-hidden rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)]"
                      >
                        {/* Cabeçalho da Pasta Admin (Empilhado em Mobile para zero corte de palavras) */}
                        <div className="space-y-2.5 border-b border-[var(--ps-border)] bg-[#1E222B] px-3.5 py-3">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAdminFolders((prev) => ({
                                ...prev,
                                [folderGroup.folderName]: !isExpanded,
                              }))
                            }
                            className="flex w-full items-start justify-between gap-2 text-left"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-2">
                              {isExpanded ? (
                                <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
                              ) : (
                                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
                              )}
                              <Folder
                                className={`mt-0.5 h-4 w-4 shrink-0 ${
                                  folderGroup.isDefaultAvulsa
                                    ? 'text-zinc-400'
                                    : 'text-[var(--ps-accent)]'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="break-words whitespace-normal text-sm font-extrabold leading-snug tracking-wide text-white uppercase">
                                  {folderGroup.folderName}
                                </p>
                                <p className="mt-0.5 font-mono text-[11px] font-semibold text-[var(--ps-muted)] tabular-nums">
                                  {folderGroup.tracks.length}{' '}
                                  {folderGroup.tracks.length === 1 ? 'pista' : 'pistas'}
                                </p>
                              </div>
                            </div>
                          </button>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isDeletingFolder}
                              onClick={() => {
                                setRenameFolderTarget(folderGroup.folderName);
                                setRenameFolderInput(
                                  folderGroup.isDefaultAvulsa ? '' : folderGroup.folderName
                                );
                              }}
                              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#303644] bg-[#141619] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-white/30 disabled:opacity-50 whitespace-nowrap sm:flex-initial"
                            >
                              <Pencil className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                              <span>Renomear Pasta</span>
                            </button>

                            {confirmingFolderDelete ? (
                              <div className="flex flex-1 items-center gap-1.5 sm:flex-initial">
                                <button
                                  type="button"
                                  disabled={isDeletingFolder}
                                  onClick={() =>
                                    void handleConfirmDeleteFolder(folderGroup.folderName)
                                  }
                                  className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-red-500/60 bg-red-600 px-3 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50 whitespace-nowrap"
                                >
                                  {isDeletingFolder ? 'Excluindo...' : 'Confirmar'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeletingFolder}
                                  onClick={() => setConfirmDeleteFolderName(null)}
                                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] px-3 text-xs font-bold text-[var(--ps-muted)] whitespace-nowrap"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isDeletingFolder}
                                onClick={() => setConfirmDeleteFolderName(folderGroup.folderName)}
                                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#303644] bg-[#141619] px-3 text-xs font-bold text-[var(--ps-muted)] hover:border-red-500/45 hover:text-red-300 disabled:opacity-50 whitespace-nowrap sm:flex-initial"
                              >
                                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                <span>Excluir Pasta</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Lista de Pistas dentro da Pasta */}
                        {isExpanded && (
                          <div className="divide-y divide-[var(--ps-border)]">
                            {folderGroup.tracks.length === 0 ? (
                              <div className="px-3.5 py-4 text-center text-xs text-[var(--ps-muted)]">
                                Pasta vazia. Use &ldquo;Mover Pasta&rdquo; em qualquer pista para organizar aqui.
                              </div>
                            ) : (
                              folderGroup.tracks.map((t, idx) => {
                                const rowKey = getTrackRowKey(t, idx);
                                const busy = busyTrackKey === rowKey;
                                const confirming = confirmDeleteTrackKey === rowKey;
                                const isLegacyPlaceholder = isLegacyFolderPlaceholderRow(t);

                                return (
                                  <div
                                    key={rowKey}
                                    className="flex flex-col gap-2.5 px-3.5 py-3"
                                  >
                                    {/* Linha 1: Nome completo da pista ocupando 100% da largura */}
                                    <div className="w-full space-y-1">
                                      <p className="w-full break-words whitespace-normal text-sm font-extrabold leading-snug text-white">
                                        {t.nome}
                                      </p>
                                      {isLegacyPlaceholder && (
                                        <p className="font-mono text-[11px] font-bold text-amber-300">
                                          Sem marcos (registro legado)
                                        </p>
                                      )}
                                    </div>

                                    {/* Linha 2: Metadados limpos em linha flexível sem truncar */}
                                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-[var(--ps-muted)] tabular-nums">
                                      <span className="font-extrabold text-[var(--ps-accent)]">
                                        {t.distancia.toFixed(2)} km
                                      </span>
                                      <span aria-hidden="true" className="text-white/20">·</span>
                                      <span
                                        className={`font-bold ${
                                          t.aprovada ? 'text-emerald-300' : 'text-amber-300'
                                        }`}
                                      >
                                        {t.aprovada ? 'Aprovada' : 'Oculta'}
                                      </span>
                                      <span aria-hidden="true" className="text-white/20">·</span>
                                      <span>ID {t.device_id || '--'}</span>
                                      <span aria-hidden="true" className="text-white/20">·</span>
                                      <span>{t.parciais.length} marcos</span>
                                      <span aria-hidden="true" className="text-white/20">·</span>
                                      <span>{formatDateTimePtBr(t.criado_em)}</span>
                                    </div>

                                    {/* Linha 3: Botões de ação alinhados horizontalmente com altura confortável >= 40px */}
                                    <div className="grid grid-cols-3 gap-2 pt-0.5">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleOpenMoveTrackModal(t, rowKey)}
                                        className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] px-2 text-xs font-bold text-sky-300 hover:border-sky-400/50 disabled:opacity-50 whitespace-nowrap"
                                      >
                                        <FolderInput className="h-3.5 w-3.5 shrink-0" />
                                        <span>Mover Pasta</span>
                                      </button>

                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleToggleTrackApproval(t, rowKey)}
                                        className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] px-2 text-xs font-bold text-[var(--ps-text)] hover:border-white/35 disabled:opacity-50 whitespace-nowrap"
                                      >
                                        {t.aprovada ? (
                                          <>
                                            <EyeOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                            <span>Ocultar</span>
                                          </>
                                        ) : (
                                          <>
                                            <Eye className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                            <span>Aprovar</span>
                                          </>
                                        )}
                                      </button>

                                      {confirming ? (
                                        <div className="flex items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => void handleDeleteCloudTrack(t, rowKey)}
                                            className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-red-500/50 bg-red-600 px-2 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50 whitespace-nowrap"
                                          >
                                            Sim
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => setConfirmDeleteTrackKey(null)}
                                            className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2 text-xs font-bold text-[var(--ps-muted)] whitespace-nowrap"
                                          >
                                            Não
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => setConfirmDeleteTrackKey(rowKey)}
                                          className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] px-2 text-xs font-bold text-[var(--ps-muted)] hover:border-red-500/40 hover:text-red-300 disabled:opacity-50 whitespace-nowrap"
                                        >
                                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                          <span>Excluir</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : (
            <>
              {/* 4 Contadores Minimalistas */}
              <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums">
                {[
                  { label: 'Total', value: summary.total, dotClass: 'bg-zinc-400' },
                  { label: 'Ativos', value: summary.active, dotClass: 'bg-emerald-400' },
                  { label: '24h', value: summary.trial, dotClass: 'bg-amber-400' },
                  { label: 'Bloq.', value: summary.blockedOrExpired, dotClass: 'bg-red-500' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--ps-border)] bg-[#141619] px-2 py-1.5 sm:flex-row sm:justify-between sm:px-2.5"
                  >
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-wide text-[var(--ps-muted)] uppercase">
                      <span className={`h-1.5 w-1.5 rounded-full ${stat.dotClass}`} />
                      <span>{stat.label}</span>
                    </span>
                    <span className="text-sm font-black text-[var(--ps-text)] leading-none">
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>

              {/* Busca */}
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ps-muted)]" />
                <input
                  type="text"
                  value={deviceSearch}
                  onChange={(e) => setDeviceSearch(e.target.value)}
                  placeholder="Buscar piloto, ID de 5 dígitos ou aparelho..."
                  className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[#141619] pr-3 pl-9 text-[13px] font-medium text-[var(--ps-text)] focus:border-white/40 focus:outline-none"
                />
              </div>

              {devicesError && (
                <div className="rounded-lg border border-red-500/35 bg-[#141619] px-3 py-2 text-xs text-red-300">
                  {devicesError}
                </div>
              )}

              {devicesLoading && devices.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--ps-muted)]">
                  Carregando dispositivos cadastrados...
                </div>
              ) : filteredDevices.length === 0 ? (
                <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-[var(--ps-muted)]">
                  <Users className="h-3.5 w-3.5" />
                  <span>Nenhum dispositivo encontrado.</span>
                </div>
              ) : (
                <div className="divide-y divide-[var(--ps-border)] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] overflow-hidden">
              {filteredDevices.map((d) => {
                const isCurrent = d.device_id === currentIdentity.deviceId;
                const expired = isLicenseExpired(d.expires_at);
                const blocked = d.allowed === false;
                const inTrial = isDeviceInTrial24h(d);
                const busy = busyDeviceId === d.device_id;
                const isExpanded = expandedDeviceId === d.device_id;
                const draftName = editingNames[d.device_id] ?? d.pilot_name ?? '';
                const nameDirty = draftName.trim() !== (d.pilot_name ?? '').trim();
                const shortExp = formatExpirationShortPtBr(d.expires_at);

                let statusDotClass = 'bg-emerald-400';
                let statusLabel = d.expires_at ? `Ativo · ${shortExp}` : 'Vitalício';
                if (blocked) {
                  statusDotClass = 'bg-red-500';
                  statusLabel = 'Bloqueado';
                } else if (expired) {
                  statusDotClass = 'bg-red-500';
                  statusLabel = shortExp ? `Expirado · ${shortExp}` : 'Expirado';
                } else if (inTrial) {
                  statusDotClass = 'bg-amber-400';
                  statusLabel = shortExp ? `Teste 24h · ${shortExp}` : 'Teste 24h';
                }

                return (
                  <div key={d.device_id} className="transition-colors">
                    {/* Visão Padrão da Linha (Compacta) */}
                    <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-black tracking-wider text-[var(--ps-text)] tabular-nums select-all">
                            {d.device_id}
                          </span>
                          <span className="text-[13px] font-semibold text-[var(--ps-text)] break-words">
                            {d.pilot_name?.trim() || 'Piloto Sem Nome'}
                          </span>
                          {isCurrent && (
                            <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ps-muted)] uppercase">
                              Este
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs text-[var(--ps-muted)]">
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`} />
                            <span className={blocked || expired ? 'text-red-300' : 'text-[var(--ps-muted)]'}>
                              {statusLabel}
                            </span>
                          </span>
                          <span className="opacity-75">
                            {d.app_version || '--'}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setExpandedDeviceId((prev) =>
                            prev === d.device_id ? null : d.device_id
                          );
                        }}
                        className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[#141619] px-2.5 text-xs font-bold text-[var(--ps-text)] transition-colors hover:border-white/35"
                      >
                        <span>Gerenciar</span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 text-[var(--ps-muted)] transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>

                    {/* Painel Acordeão Expandido */}
                    {isExpanded && (
                      <div className="border-t border-[var(--ps-border)] bg-[#141619] px-3 py-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--ps-muted)]">
                          <span>
                            {d.device_model || 'Modelo desconhecido'} · Último acesso:{' '}
                            {formatDateTimePtBr(d.last_seen_at)}
                          </span>
                          <span className={blocked || expired ? 'text-red-300' : 'text-[var(--ps-text)]'}>
                            {blocked ? 'Bloqueado' : formatExpirationLabel(d.expires_at)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draftName}
                            onChange={(e) =>
                              setEditingNames((prev) => ({
                                ...prev,
                                [d.device_id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleUpdateDevice(
                                  d.device_id,
                                  { pilot_name: draftName.trim() || 'Piloto Sem Nome' },
                                  `Nome atualizado para ${draftName.trim() || 'Piloto Sem Nome'}.`
                                );
                              }
                            }}
                            placeholder="Nome do piloto / equipe"
                            className="min-h-[36px] flex-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 text-[13px] font-semibold text-[var(--ps-text)] focus:border-white/40 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy || !nameDirty}
                            onClick={() =>
                              void handleUpdateDevice(
                                d.device_id,
                                { pilot_name: draftName.trim() || 'Piloto Sem Nome' },
                                `Nome atualizado para ${draftName.trim() || 'Piloto Sem Nome'}.`
                              )
                            }
                            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border px-3 text-xs font-bold transition ${
                              nameDirty
                                ? 'border-white/30 bg-white/10 text-[var(--ps-text)] hover:bg-white/15'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)] opacity-50'
                            }`}
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>Salvar</span>
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleUpdateDevice(
                                d.device_id,
                                { allowed: true, expires_at: null },
                                `${d.device_id} liberado com acesso Vitalício.`
                              )
                            }
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-white/35 hover:bg-white/10 disabled:opacity-50"
                          >
                            <InfinityIcon className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                            <span>Vitalício</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleUpdateDevice(
                                d.device_id,
                                { allowed: true, expires_at: addDaysFromBase(d.expires_at, 1) },
                                `+1 dia adicionado para ${d.device_id}.`
                              )
                            }
                            className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-white/35 hover:bg-white/10 disabled:opacity-50 tabular-nums"
                          >
                            +1 Dia
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleUpdateDevice(
                                d.device_id,
                                { allowed: true, expires_at: addDaysFromBase(d.expires_at, 30) },
                                `+30 dias adicionados para ${d.device_id}.`
                              )
                            }
                            className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-white/35 hover:bg-white/10 disabled:opacity-50 tabular-nums"
                          >
                            +30 Dias
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleUpdateDevice(
                                d.device_id,
                                { allowed: true, expires_at: addDaysFromBase(d.expires_at, 365) },
                                `+1 ano adicionado para ${d.device_id}.`
                              )
                            }
                            className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-white/35 hover:bg-white/10 disabled:opacity-50 tabular-nums"
                          >
                            +1 Ano
                          </button>

                          <div className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleUpdateDevice(
                                  d.device_id,
                                  { allowed: blocked ? true : false },
                                  blocked
                                    ? `Dispositivo ${d.device_id} desbloqueado.`
                                    : `Dispositivo ${d.device_id} bloqueado.`
                                )
                              }
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-red-500/40 hover:text-red-300 disabled:opacity-45"
                            >
                              <Ban className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                              <span>{blocked ? 'Desbloquear' : 'Bloquear'}</span>
                            </button>

                            {confirmDeleteId === d.device_id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteDevice(d.device_id)}
                                  className="inline-flex min-h-[32px] items-center rounded-md border border-red-500/50 bg-red-600/80 px-2.5 text-xs font-bold text-white hover:bg-red-600 disabled:opacity-50"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-muted)]"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDeleteId(d.device_id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[#1B1E24] px-2.5 text-xs font-semibold text-[var(--ps-muted)] hover:border-red-500/40 hover:text-red-300 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Excluir</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {showUpdateTracksModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setShowUpdateTracksModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[var(--ps-border-strong)] bg-[#141619] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-400">
                  <Download className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                    Atualizar Aplicativo
                  </h3>
                  {updateCheckResult?.remoteInfo?.tagName && (
                    <p className="font-mono text-[11px] font-semibold text-emerald-400">
                      Versão {updateCheckResult.remoteInfo.tagName}
                      {updateCheckResult.remoteInfo.versionCode
                        ? ` · build ${updateCheckResult.remoteInfo.versionCode}`
                        : ''}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUpdateTracksModal(false)}
                aria-label="Cancelar atualização"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm leading-relaxed text-[var(--ps-text)]">
              Você possui pistas salvas neste aparelho. Deseja mantê-las na nova versão?
            </p>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void executeAppUpdate(false)}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 transition-colors hover:bg-emerald-400"
              >
                <Check className="h-4 w-4 shrink-0" />
                <span>Sim, manter minhas pistas</span>
              </button>

              <button
                type="button"
                onClick={() => void executeAppUpdate(true)}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 text-xs font-bold text-red-300 transition-colors hover:bg-red-500/20"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Não, apagar pistas e começar do zero</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: MOVER PISTA PARA OUTRA PASTA NA NUVEM */}
      {moveTrackTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !movingTrackFolder && setMoveTrackTarget(null)}
        >
          <form
            onSubmit={(e) => void handleConfirmMoveTrackFolder(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--ps-border-strong)] bg-[#141619] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/15 text-sky-300">
                  <FolderInput className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                    Mover Pista de Pasta
                  </h3>
                  <p className="truncate text-xs font-semibold text-[var(--ps-muted)]">
                    {moveTrackTarget.track.nome}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={movingTrackFolder}
                onClick={() => setMoveTrackTarget(null)}
                aria-label="Fechar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block font-mono text-[11px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                Selecione a pasta de destino
              </label>

              <select
                value={moveFolderSelection}
                onChange={(e) => setMoveFolderSelection(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-sm font-semibold text-[var(--ps-text)] focus:border-sky-400 focus:outline-none"
              >
                <option value={CLOUD_DEFAULT_FOLDER_NAME}>{CLOUD_DEFAULT_FOLDER_NAME}</option>
                {existingCloudFolderNames.map((fn) => (
                  <option key={fn} value={fn}>
                    {fn}
                  </option>
                ))}
                <option value="__new__">+ Criar nova pasta...</option>
              </select>

              {moveFolderSelection === '__new__' && (
                <input
                  type="text"
                  autoFocus
                  value={moveFolderNewName}
                  onChange={(e) => setMoveFolderNewName(e.target.value)}
                  placeholder="Ex: 3º RALLY INTEGRAÇÃO"
                  className="min-h-[42px] w-full rounded-xl border border-sky-500/50 bg-[var(--ps-card-deep)] px-3 text-sm font-semibold text-[var(--ps-text)] focus:border-sky-400 focus:outline-none"
                />
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={movingTrackFolder}
                onClick={() => setMoveTrackTarget(null)}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={movingTrackFolder}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-sky-500 px-4 text-xs font-extrabold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{movingTrackFolder ? 'Movendo...' : 'Salvar Pasta'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: RENOMEAR PASTA NA NUVEM */}
      {renameFolderTarget !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !renamingFolder && setRenameFolderTarget(null)}
        >
          <form
            onSubmit={(e) => void handleConfirmRenameFolder(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--ps-border-strong)] bg-[#141619] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/15 text-sky-300">
                  <Pencil className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                    Renomear Pasta
                  </h3>
                  <p className="truncate text-xs font-semibold text-[var(--ps-muted)]">
                    Atual: {renameFolderTarget}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={renamingFolder}
                onClick={() => setRenameFolderTarget(null)}
                aria-label="Fechar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono text-[11px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                Novo nome da pasta / evento
              </label>
              <input
                type="text"
                autoFocus
                value={renameFolderInput}
                onChange={(e) => setRenameFolderInput(e.target.value)}
                placeholder="Ex: 3º RALLY INTEGRAÇÃO"
                className="min-h-[42px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-sm font-semibold text-[var(--ps-text)] focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={renamingFolder}
                onClick={() => setRenameFolderTarget(null)}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={renamingFolder}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-sky-500 px-4 text-xs font-extrabold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{renamingFolder ? 'Renomeando...' : 'Confirmar Novo Nome'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: NOVA PASTA NA NUVEM */}
      {newCloudFolderModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setNewCloudFolderModalOpen(false)}
        >
          <form
            onSubmit={handleCreateCustomCloudFolder}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--ps-border-strong)] bg-[#141619] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
                  <FolderPlus className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                    Nova Pasta de Rally
                  </h3>
                  <p className="text-xs font-semibold text-[var(--ps-muted)]">
                    Crie um evento para organizar pistas na nuvem
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewCloudFolderModalOpen(false)}
                aria-label="Fechar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono text-[11px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                Nome da pasta / evento
              </label>
              <input
                type="text"
                autoFocus
                value={newCloudFolderInput}
                onChange={(e) => setNewCloudFolderInput(e.target.value)}
                placeholder="Ex: 3º RALLY INTEGRAÇÃO"
                className="min-h-[42px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-sm font-semibold text-[var(--ps-text)] focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNewCloudFolderModalOpen(false)}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-extrabold text-zinc-950 hover:bg-amber-400"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Criar Pasta</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <AdminSecretLoginModal
        open={adminModalOpen}
        onClose={() => setAdminModalOpen(false)}
        onSuccess={() => {
          setAdminModalOpen(false);
          onRecheckDeviceLicense?.();
        }}
      />
    </div>
  );
};
