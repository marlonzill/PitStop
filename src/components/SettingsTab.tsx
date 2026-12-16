import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Geolocation } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import {
  ArrowLeft,
  Battery,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  BatteryWarning,
  Bell,
  Bluetooth,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Crown,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileSearch,
  FileText,
  Flag,
  Folder,
  Globe,
  HardDrive,
  Keyboard,
  Link2,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Navigation,
  Radio,
  RefreshCw,
  RotateCcw,
  Route,
  Ruler,
  Satellite,
  Search,
  Server,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  UploadCloud,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import { LayoutMiniSchematic, VelocityCockpitLayoutEditor } from './VelocityCockpitLayoutEditor';
import {
  VELOCITY_COCKPIT_READY_PRESETS,
  useVelocityCockpitLayout,
} from '../utils/velocityCockpitLayout';
import { useVelocityEngineConfig } from '../utils/velocityPrefs';
import {
  disconnectExternalGps,
  forgetSavedExternalGps,
  reconnectSavedExternalGps,
  scanAndConnectExternalGps,
  useExternalGpsBle,
} from '../utils/externalGpsBle';
import type { SettingsSubMenu } from '../App';
import type { ParsedRoadbook, RallyMode } from '../types/rally';
import {
  checkBaseServerHealth,
  getPendingSubmissions,
  submitCollectorResultToBase,
  type PendingSubmissionPayload,
} from '../utils/baseApi';
import {
  type AlertStyle,
  APP_THEME_OPTIONS,
  calibrationPctFromWValue,
  getDefaultNavSettings,
  getDefaultPilotDisplay,
  getDefaultShortcuts,
  type HighlightTheme,
  type PitStopNavSettings,
  type ScreenOrientationLock,
  type ShortcutBindings,
  useNavSettings,
  wValueFromCalibrationPct,
} from '../utils/navSettings';
import {
  type BondedBluetoothDevice,
  connectPairingRoom,
  generatePairingRoomCode,
  generatePairingRoomPin,
  isNativeBluetoothSppAvailable,
  listBondedBluetoothDevices,
  normalizeRoomCode,
  normalizeRoomPin,
  type PairingPresenceState,
  type PairingTransportMode,
  playPairingBell,
} from '../utils/pairingClient';
import {
  checkAllPermissionsStatus,
  requestMissingPermissions,
  type AppPermissionsSnapshot,
} from '../utils/permissionsBootstrap';
import {
  extractRoadbookDiagnosticDataTxt,
  inspectRoadbookFileStructure,
  parseNavigationBuffer,
  type ImportFormatHint,
} from '../utils/roadbookFormats';
import {
  deleteSavedRoadbook,
  getLastActiveRoadbookId,
  listSavedRoadbooks,
  saveConvertedRoadbook,
  setLastActiveRoadbookId,
} from '../utils/roadbookStorage';
import {
  loadAllHydratedVelocityRuns,
  loadRallyWaypointsShared,
  loadVelocityDatabase,
  persistVelocityRuns,
  persistVelocityTracks,
  type StoredGeoWaypoint,
  WAYPOINTS_UPDATED_EVENT,
} from '../utils/velocityStorage';
import {
  getVoiceEngineDiagnostic,
  playProximityBeep,
  playStartCountdownBeep,
  speakPortugueseAlert,
  unlockAudioAndVoice,
  type VoiceEngineDiagnostic,
} from '../utils/voiceAlertEngine';
import {
  areTracksMatchingFingerprintOrNameDist,
  DEFAULT_TRACK_PALETTE,
  dedupeTracksByFingerprint,
  ensureAutoTrapsFromBaseTrace,
  formatImportedTrackNamesList,
  isRemovedSerraVelhaTrack,
  type GeoWaypoint,
  type VelocitySample,
  type VelocityTrack,
} from '../utils/velocityEngine';
import {
  ENABLE_SUBSCRIPTION_GATE,
  isThemeUnlockedForPlan,
  openProUpgradeModal,
  useAuthSession,
} from '../utils/authSubscription';
import { AccountSubscriptionPanel } from './AccountSubscriptionPanel';
import { CompetitorCollector } from './CompetitorCollector';
import { GoProBlePanel } from './GoProBlePanel';
import { SettingsWireframeArt } from './SettingsWireframeArt';
import { VelocityMapboxView, type MapPolylineLayer } from './VelocityMapboxView';
import {
  type DeviceLicenseStatus,
  getCachedLicenseStatusSync,
  useAdminLicenseSession,
  verifyDeviceLicense,
} from '../services/deviceLicenseService';
import {
  buildExportTrackRunsBundle,
  CLOUD_DEFAULT_FOLDER_NAME,
  type CloudPilotSessionRecord,
  deletePilotCloudSession,
  fetchApprovedCloudTracks,
  fetchPilotCloudSessions,
  getOrCreatePilotSyncCode,
  groupCloudTrackDuplicates,
  groupCloudTracksByFolder,
  importCloudTracksOffline,
  isCloudTrackAlreadyDownloaded,
  isMissingCloudTracksTableError,
  normalizeCloudFolderName,
  normalizePilotSyncCode,
  type PistaNuvemRecord,
  PISTAS_NUVEM_SETUP_SQL,
  savePilotSyncCode,
  smartMergeTracksAndRunsOffline,
  uploadAllTracksToCloud,
  uploadFolderToCloudLibrary,
  uploadPilotSessionsPackage,
  uploadTrackToCloudLibrary,
} from '../services/cloudTracksService';
import {
  clearOfflineMapsCache,
  formatBytesCompact,
  getOfflineMapsStorageSummary,
  OFFLINE_MAPS_UPDATED_EVENT,
  type OfflineMapsStorageSummary,
} from '../utils/offlineMapsService';
import {
  getSavedCompetitorEmail,
  isAuthorizedOrganizerEmail,
  loadAuthorizedOrganizers,
  normalizeEmail,
  saveCompetitorEmail,
  setSelectedEventId,
  subscribeRallyEventsUpdates,
  upsertRallyEvent,
} from '../utils/rallyEventsStorage';
import { parseUniversalRaceFile } from '../utils/officialExports';
import {
  loadRegularityLayoutsStore,
  saveRegularityLayoutsStore,
  subscribeRegularityLayouts,
  type RegularityLayoutsStore,
} from '../utils/regularityLayout';

interface SettingsTabProps {
  initialMenu?: SettingsSubMenu;
  onMenuChange?: (menu: SettingsSubMenu) => void;
  rallyMode?: RallyMode;
  onSelectRallyMode?: (mode: RallyMode) => void;
  hideModalityMenu?: boolean;
  onOpenNavigation?: () => void;
  onOpenApuracao?: () => void;
  deviceLicense?: DeviceLicenseStatus;
  checkingDeviceLicense?: boolean;
  onRecheckDeviceLicense?: () => void;
}

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
}

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
  bluetooth?: {
    requestDevice: (opts: { acceptAllDevices?: boolean; optionalServices?: string[] }) => Promise<{
      name?: string;
      id?: string;
    }>;
  };
}


const IMPORT_FORMAT_OPTIONS: {
  id: ImportFormatHint;
  label: string;
  ext: string;
  hint: string;
}[] = [
  {
    id: 'nbp',
    label: 'Digitais NBP (T15)',
    ext: '.NBP',
    hint: 'Formato padrão T15 Planilha / T15Nav (ZIP, XML, SQLite ou delimitado).',
  },
  {
    id: 'txt',
    label: 'Planilha Aberta',
    ext: '.TXT / .CSV / .XML',
    hint: 'Compatibilidade aberta para planilhas exportadas em texto.',
  },
];

function getGpsQuality(accuracyM: number | null): {
  bars: number;
  label: string;
  toneClass: string;
  barClass: string;
} {
  if (accuracyM === null) {
    return { bars: 0, label: 'Aguardando', toneClass: 'text-[var(--ps-muted)]', barClass: 'bg-[var(--ps-border-strong)]' };
  }
  if (accuracyM <= 5) {
    return { bars: 5, label: 'Excelente', toneClass: 'text-[var(--ps-emerald)]', barClass: 'bg-[var(--ps-emerald)]' };
  }
  if (accuracyM <= 10) {
    return { bars: 4, label: 'Ótimo', toneClass: 'text-[var(--ps-emerald)]', barClass: 'bg-[var(--ps-emerald)]' };
  }
  if (accuracyM <= 20) {
    return { bars: 3, label: 'Bom', toneClass: 'text-[var(--ps-amber)]', barClass: 'bg-[var(--ps-amber)]' };
  }
  if (accuracyM <= 40) {
    return { bars: 2, label: 'Fraco', toneClass: 'text-[var(--ps-muted)]', barClass: 'bg-[var(--ps-muted)]' };
  }
  return { bars: 1, label: 'Instável', toneClass: 'text-[var(--ps-danger)]', barClass: 'bg-[var(--ps-danger)]' };
}

function formatClockOnly(tsMs: number): string {
  const d = new Date(tsMs);
  return [
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join(':');
}

function formatSessionLapMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  const totalSec = ms / 1000;
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function formatKeyLabel(key: string): string {
  if (!key) return 'Não definido';
  if (key === ' ') return 'Espaço';
  if (key === 'ArrowUp') return 'Seta ↑ / Vol+';
  if (key === 'ArrowDown') return 'Seta ↓ / Vol-';
  if (key === 'ArrowRight') return 'Seta →';
  if (key === 'ArrowLeft') return 'Seta ←';
  return key.length === 1 ? key.toUpperCase() : key;
}

async function testAlertSound(
  style: AlertStyle,
  options?: { rate?: number; testText?: string }
): Promise<boolean> {
  await unlockAudioAndVoice();
  if (style === 'vibration') {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([140, 60, 140]);
    }
    return true;
  }
  if (style === 'voice') {
    const phrase =
      options?.testText?.trim() || 'Em cinquenta metros, curva à esquerda, média quarenta e cinco.';
    return speakPortugueseAlert(phrase, { rate: options?.rate ?? 1.15 });
  }
  playProximityBeep(style === 'beep_long' ? 'long' : 'short');
  return true;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  initialMenu = 'hub',
  onMenuChange,
  rallyMode = 'velocidade',
  onSelectRallyMode,
  hideModalityMenu = false,
  onOpenNavigation,
  onOpenApuracao,
  deviceLicense: externalDeviceLicense,
  checkingDeviceLicense: externalCheckingDeviceLicense,
  onRecheckDeviceLicense,
}) => {
  const [settings, updateSettings] = useNavSettings();
  const [velEngine, updateVelEngine] = useVelocityEngineConfig();
  const extGps = useExternalGpsBle();
  const cockpitLayout = useVelocityCockpitLayout();
  const [showVelLayoutPicker, setShowVelLayoutPicker] = useState(false);
  const { user, isPro, isAdmin } = useAuthSession();
  const adminLicenseSession = useAdminLicenseSession();
  const hasAdminAccess = Boolean(adminLicenseSession) || (ENABLE_SUBSCRIPTION_GATE && isAdmin);
  const [activeMenu, setActiveMenu] = useState<SettingsSubMenu>(
    initialMenu === 'account' ? 'system' : initialMenu
  );
  const [localDeviceLicense, setLocalDeviceLicense] = useState<DeviceLicenseStatus>(() =>
    getCachedLicenseStatusSync()
  );
  const [localCheckingLicense, setLocalCheckingLicense] = useState(false);

  const effectiveDeviceLicense = externalDeviceLicense ?? localDeviceLicense;
  const effectiveCheckingLicense = externalCheckingDeviceLicense ?? localCheckingLicense;

  const handleRecheckDeviceLicense = async () => {
    if (onRecheckDeviceLicense) {
      onRecheckDeviceLicense();
      return;
    }
    setLocalCheckingLicense(true);
    try {
      const next = await verifyDeviceLicense();
      setLocalDeviceLicense(next);
    } finally {
      setLocalCheckingLicense(false);
    }
  };

  const [competitorEmail, setCompetitorEmail] = useState<string>(() => getSavedCompetitorEmail());
  const [emailDraft, setEmailDraft] = useState<string>(() => getSavedCompetitorEmail());
  const [organizers, setOrganizers] = useState<string[]>(() => loadAuthorizedOrganizers());
  const [emailSavedFeedback, setEmailSavedFeedback] = useState<string | null>(null);
  const [regLayoutsStore, setRegLayoutsStore] = useState<RegularityLayoutsStore>(() =>
    loadRegularityLayoutsStore()
  );

  useEffect(() => {
    const unsubEvents = subscribeRallyEventsUpdates(() => {
      const saved = getSavedCompetitorEmail();
      setCompetitorEmail(saved);
      setEmailDraft(saved);
      setOrganizers(loadAuthorizedOrganizers());
    });
    const unsubLayouts = subscribeRegularityLayouts(setRegLayoutsStore);
    return () => {
      unsubEvents();
      unsubLayouts();
    };
  }, []);

  const activeAccountEmail = normalizeEmail(competitorEmail || user?.email || '');
  const isOrganizerAccount =
    Boolean(adminLicenseSession) || isAuthorizedOrganizerEmail(activeAccountEmail, organizers);

  useEffect(() => {
    setActiveMenu(initialMenu === 'account' ? 'system' : initialMenu);
  }, [initialMenu]);

  const navigateMenu = (menu: SettingsSubMenu) => {
    const normalized = menu === 'account' ? 'system' : menu;
    setActiveMenu(normalized);
    onMenuChange?.(normalized);
  };

  // Roadbooks management state
  const [savedRoadbooks, setSavedRoadbooks] = useState<ParsedRoadbook[]>([]);
  const [activeRoadbookId, setActiveRoadbookId] = useState<string | null>(() =>
    getLastActiveRoadbookId()
  );
  const [importFormat, setImportFormat] = useState<ImportFormatHint>('nbp');
  const [rbError, setRbError] = useState<string | null>(null);
  const [rbSuccess, setRbSuccess] = useState<string | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const [fileStructureReport, setFileStructureReport] = useState<string | null>(null);
  const [diagnosticTxtData, setDiagnosticTxtData] = useState<{
    fileName: string;
    content: string;
  } | null>(null);
  const [showStructureReport, setShowStructureReport] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [previewMapRoadbookId, setPreviewMapRoadbookId] = useState<string | null>(null);

  // Backup & Offline storage summary + Biblioteca Online de Pistas state
  const [velocityStats, setVelocityStats] = useState<{ tracksCount: number; runsCount: number }>({
    tracksCount: 0,
    runsCount: 0,
  });
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmResetDefaults, setConfirmResetDefaults] = useState(false);
  const [offlineMapsSummary, setOfflineMapsSummary] = useState<OfflineMapsStorageSummary | null>(
    null
  );
  const [clearingOfflineMaps, setClearingOfflineMaps] = useState(false);
  const [confirmClearOfflineMaps, setConfirmClearOfflineMaps] = useState(false);
  const [offlineMapsNotice, setOfflineMapsNotice] = useState<string | null>(null);

  const refreshOfflineMapsSummary = useCallback(() => {
    void getOfflineMapsStorageSummary()
      .then((summary) => setOfflineMapsSummary(summary))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeMenu === 'backup') {
      refreshOfflineMapsSummary();
    }
    window.addEventListener(OFFLINE_MAPS_UPDATED_EVENT, refreshOfflineMapsSummary);
    return () =>
      window.removeEventListener(OFFLINE_MAPS_UPDATED_EVENT, refreshOfflineMapsSummary);
  }, [activeMenu, refreshOfflineMapsSummary]);

  const [cloudLibOpen, setCloudLibOpen] = useState(false);
  const [cloudLibTab, setCloudLibTab] = useState<'explore' | 'upload' | 'sessions'>('explore');
  const [cloudLibTracks, setCloudLibTracks] = useState<PistaNuvemRecord[]>([]);
  const [localTracksSnapshot, setLocalTracksSnapshot] = useState<VelocityTrack[]>([]);
  const [cloudLibLoading, setCloudLibLoading] = useState(false);
  const [cloudLibError, setCloudLibError] = useState<string | null>(null);
  const [cloudLibMissingTable, setCloudLibMissingTable] = useState(false);
  const [copiedCloudSql, setCopiedCloudSql] = useState(false);
  const [cloudLibSearch, setCloudLibSearch] = useState('');
  const [downloadingCloudKey, setDownloadingCloudKey] = useState<string | null>(null);
  const [downloadingCloudFolder, setDownloadingCloudFolder] = useState<string | null>(null);
  const [downloadingAllCloud, setDownloadingAllCloud] = useState(false);
  const [expandedCloudFolders, setExpandedCloudFolders] = useState<Record<string, boolean>>({});
  const [cloudLibFeedback, setCloudLibFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  // Sync de sessões (Celular <-> PC via Nuvem)
  const [pilotSyncCode, setPilotSyncCode] = useState<string>(() => getOrCreatePilotSyncCode());
  const [copiedSyncCode, setCopiedSyncCode] = useState(false);
  const [pilotSessionLabel, setPilotSessionLabel] = useState('');
  const [cloudSessions, setCloudSessions] = useState<CloudPilotSessionRecord[]>([]);
  const [loadingCloudSessions, setLoadingCloudSessions] = useState(false);
  const [uploadingPilotSessions, setUploadingPilotSessions] = useState(false);
  const [mergingCloudSessionId, setMergingCloudSessionId] = useState<string | number | null>(null);
  const [deletingCloudSessionId, setDeletingCloudSessionId] = useState<string | number | null>(null);

  // Enviar Minhas Pistas state
  const [localWaypointsSnapshot, setLocalWaypointsSnapshot] = useState<StoredGeoWaypoint[]>([]);
  const [uploadSelectionValue, setUploadSelectionValue] = useState<string>('');
  const [uploadTrackId, setUploadTrackId] = useState<string>('');
  const [uploadTitle, setUploadTitle] = useState<string>('');
  const [uploadFolderName, setUploadFolderName] = useState<string>(CLOUD_DEFAULT_FOLDER_NAME);
  const [uploadCityState, setUploadCityState] = useState<string>('');
  const [uploadSurface, setUploadSurface] = useState<'Terra' | 'Asfalto' | 'Misto'>('Terra');
  const [uploadAuthor, setUploadAuthor] = useState<string>('');
  const [uploadingToCloud, setUploadingToCloud] = useState(false);

  const localUploadFolders = useMemo(() => {
    const map = new Map<string, VelocityTrack[]>();
    for (const tr of localTracksSnapshot) {
      const fName = (tr.folderName ?? '').trim();
      if (!fName) continue;
      const lower = fName.toLowerCase();
      if (lower === 'pistas avulsas' || lower === 'especiais avulsas' || lower === 'avulsas') {
        continue;
      }
      const list = map.get(fName) ?? [];
      list.push(tr);
      map.set(fName, list);
    }

    return Array.from(map.entries())
      .map(([folderName, tracks]) => {
        const lower = folderName.toLowerCase();
        const eligibleCount = tracks.filter(
          (t) => !t.isFromCloud && !t.cloudId && !t.id.startsWith('cloud_')
        ).length;
        const totalDistanceKm = tracks.reduce(
          (acc, t) => acc + (Number.isFinite(t.referenceDistanceKm) ? t.referenceDistanceKm : 0),
          0
        );
        const wpMap = new Map<string, GeoWaypoint>();
        for (const wp of localWaypointsSnapshot) {
          if ((wp.folderName ?? '').trim().toLowerCase() === lower) {
            const key = `${wp.name.trim().toLowerCase()}::${wp.lat.toFixed(4)},${wp.lon.toFixed(4)}`;
            wpMap.set(key, wp as GeoWaypoint);
          }
        }
        for (const tr of tracks) {
          for (const wp of tr.waypoints ?? []) {
            const key = `${wp.name.trim().toLowerCase()}::${wp.lat.toFixed(4)},${wp.lon.toFixed(4)}`;
            wpMap.set(key, wp);
          }
        }
        return {
          folderName,
          tracks,
          eligibleCount,
          totalDistanceKm,
          waypoints: Array.from(wpMap.values()),
        };
      })
      .sort((a, b) => a.folderName.localeCompare(b.folderName, 'pt-BR', { sensitivity: 'base' }));
  }, [localTracksSnapshot, localWaypointsSnapshot]);

  const selectedFolderForUpload = useMemo(() => {
    if (!uploadSelectionValue.startsWith('folder::')) return null;
    const fName = uploadSelectionValue.slice('folder::'.length);
    return localUploadFolders.find((f) => f.folderName === fName) ?? null;
  }, [uploadSelectionValue, localUploadFolders]);

  const refreshSavedRoadbooks = useCallback(async () => {
    const [list, velDb] = await Promise.all([
      listSavedRoadbooks(),
      loadVelocityDatabase().catch(() => ({ tracks: [], runs: [] })),
    ]);
    setSavedRoadbooks(list);
    setActiveRoadbookId(getLastActiveRoadbookId());
    setVelocityStats({
      tracksCount: velDb.tracks.length,
      runsCount: velDb.runs.length,
    });
  }, []);

  useEffect(() => {
    refreshSavedRoadbooks();
  }, [refreshSavedRoadbooks]);

  const handleActivateRoadbook = (rb: ParsedRoadbook, goNav = false) => {
    if (rb.id) {
      setLastActiveRoadbookId(rb.id);
      setActiveRoadbookId(rb.id);
      window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: rb.id }));
      setRbSuccess(`Planilha "${rb.eventName}" ativada para regularidade.`);
      if (goNav) {
        onOpenNavigation?.();
      }
    }
  };

  const handleRoadbookFile = async (file: File) => {
    setRbError(null);
    setRbSuccess(null);
    setCopiedReport(false);
    try {
      const buffer = await file.arrayBuffer();
      const universal = await parseUniversalRaceFile(buffer, file.name);
      if (universal.kind === 'event_package') {
        const pkg = universal.event;
        await upsertRallyEvent(pkg);
        setSelectedEventId(pkg.id);
        if (pkg.roadbook && pkg.roadbook.tulipas.length > 0) {
          const stored = await saveConvertedRoadbook(pkg.roadbook);
          await refreshSavedRoadbooks();
          if (stored.id) {
            setLastActiveRoadbookId(stored.id);
            setActiveRoadbookId(stored.id);
          }
          window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: stored.id }));
        }
        setRbSuccess(
          `Prova "${pkg.name}" importada (.pitstop) com ${pkg.roadbook?.tulipas.length || 0} tulipas, ${pkg.pcs.length} PCs e ${pkg.teams.length} duplas.`
        );
        return;
      }

      const [report, txtSample] = await Promise.all([
        inspectRoadbookFileStructure(buffer, file.name).catch(() => null),
        extractRoadbookDiagnosticDataTxt(buffer, file.name).catch(() => null),
      ]);
      const parsed = universal.roadbook;
      if (report) setFileStructureReport(report);
      if (txtSample) {
        const cleanStem = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
        setDiagnosticTxtData({ fileName: `dados_${cleanStem}.txt`, content: txtSample });
      }
      const stored = await saveConvertedRoadbook(parsed);
      await refreshSavedRoadbooks();
      window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: stored.id }));
      if (stored.geoTracks && stored.geoTracks.length >= 2) {
        const names = formatImportedTrackNamesList(stored.geoTracks.map((t) => t.name));
        setRbSuccess(
          `${stored.geoTracks.length} especiais importadas: ${names} (${stored.tulipas.length} refs · ${stored.totalKm.toFixed(2)} km).`
        );
      } else {
        setRbSuccess(
          `"${stored.eventName}" importada (${stored.tulipas.length} refs · ${stored.totalKm.toFixed(2)} km) e definida como ativa.`
        );
      }
      if ((stored.geoTracks && stored.geoTracks.length > 0) || (stored.geoWaypoints && stored.geoWaypoints.length > 0)) {
        setPreviewMapRoadbookId(stored.id ?? stored.fileName);
      }
      if (!stored.geoTracks?.length && ((stored.raceParameters?.notesCount ?? 0) === 0 || stored.totalKm < 0.5)) {
        setShowStructureReport(true);
      }
    } catch (err) {
      try {
        const buffer = await file.arrayBuffer();
        const [report, txtSample] = await Promise.all([
          inspectRoadbookFileStructure(buffer, file.name),
          extractRoadbookDiagnosticDataTxt(buffer, file.name).catch(() => null),
        ]);
        setFileStructureReport(report);
        if (txtSample) {
          const cleanStem = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
          setDiagnosticTxtData({ fileName: `dados_${cleanStem}.txt`, content: txtSample });
        }
        setShowStructureReport(true);
      } catch {
        // Ignore diagnostic fallback error
      }
      setRbError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o arquivo da planilha.'
      );
    }
  };

  const handleInspectFileOnly = async (file: File) => {
    setCopiedReport(false);
    try {
      const buffer = await file.arrayBuffer();
      const [report, txtSample] = await Promise.all([
        inspectRoadbookFileStructure(buffer, file.name),
        extractRoadbookDiagnosticDataTxt(buffer, file.name).catch(() => null),
      ]);
      setFileStructureReport(report);
      if (txtSample) {
        const cleanStem = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
        setDiagnosticTxtData({ fileName: `dados_${cleanStem}.txt`, content: txtSample });
      }
      setShowStructureReport(true);
    } catch {
      setFileStructureReport(`Não foi possível inspecionar "${file.name}".`);
      setDiagnosticTxtData(null);
      setShowStructureReport(true);
    }
  };

  const handleLoadSample = async () => {
    setRbError(null);
    setRbSuccess(null);
    setLoadingSample(true);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}assets/aistudio/rally_escoteiros_merged_66a34567.txt`);
      if (!res.ok) throw new Error('Planilha modelo não encontrada.');
      const buffer = await res.arrayBuffer();
      const parsed = await parseNavigationBuffer(buffer, 'rally_escoteiros_merged.txt');
      const stored = await saveConvertedRoadbook(parsed);
      await refreshSavedRoadbooks();
      window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: stored.id }));
      setRbSuccess(`Planilha modelo "${stored.eventName}" carregada e ativada.`);
    } catch (err) {
      setRbError(err instanceof Error ? err.message : 'Erro ao carregar modelo.');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleDeleteSaved = async (id: string) => {
    await deleteSavedRoadbook(id);
    await refreshSavedRoadbooks();
    window.dispatchEvent(new CustomEvent('pitstop:roadbook-activated', { detail: getLastActiveRoadbookId() }));
  };

  const handleCopyStructureReport = async () => {
    if (!fileStructureReport) return;
    try {
      await navigator.clipboard.writeText(fileStructureReport);
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleDownloadDiagnosticTxt = async () => {
    const content = diagnosticTxtData?.content || fileStructureReport;
    if (!content) return;
    const outName = diagnosticTxtData?.fileName || 'diagnostico_nbp.txt';
    if (Capacitor.isNativePlatform()) {
      try {
        const written = await Filesystem.writeFile({
          path: outName,
          data: content,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: outName,
          text: 'Diagnóstico da planilha .NBP/.ZIP para mapeamento',
          url: written.uri,
        });
        return;
      } catch {
        // Fallback to web download
      }
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // GPS & Battery state
  const [gps, setGps] = useState<{
    status: 'searching' | 'active' | 'denied' | 'error';
    accuracyM: number | null;
    lat: number | null;
    lon: number | null;
    updatedAtMs: number | null;
    message?: string;
  }>({
    status: 'searching',
    accuracyM: null,
    lat: null,
    lon: null,
    updatedAtMs: null,
  });
  const [refreshingGps, setRefreshingGps] = useState(false);

  const [battery, setBattery] = useState<{
    supported: boolean;
    levelPct: number | null;
    charging: boolean;
  }>({
    supported: true,
    levelPct: null,
    charging: false,
  });

  // W Fino direct edit & pass calculator state
  const [editingW, setEditingW] = useState(false);
  const [wInputText, setWInputText] = useState('');
  const [passOfficialM, setPassOfficialM] = useState('1000');
  const [passMeasuredM, setPassMeasuredM] = useState('');

  // Cantada thresholds
  const [thresholdsInput, setThresholdsInput] = useState(() =>
    settings.voiceThresholds.join(', ')
  );

  // Hotkey capture state
  const [capturingShortcut, setCapturingShortcut] = useState<keyof ShortcutBindings | null>(null);

  // Real-time pairing + Bluetooth + Wake Lock state
  const [pairingPresence, setPairingPresence] = useState<PairingPresenceState>({
    status: 'disconnected',
    navigators: 0,
    pilots: 0,
    transport: 'none',
  });
  const [btStatusMsg, setBtStatusMsg] = useState<string | null>(null);
  const [bondedBtList, setBondedBtList] = useState<BondedBluetoothDevice[]>([]);
  const [loadingBtList, setLoadingBtList] = useState(false);
  const [copiedPilotLink, setCopiedPilotLink] = useState(false);
  const [copiedDeviceId, setCopiedDeviceId] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockSentinelRef = useRef<{ release: () => Promise<void> } | null>(null);

  // Clock & Base server state
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [clockSyncFeedback, setClockSyncFeedback] = useState<string | null>(null);
  const [clockMode, setClockMode] = useState<'auto' | 'manual'>(() =>
    settings.clockOffsetMs !== 0 ? 'manual' : 'auto'
  );
  const [manualTimeInput, setManualTimeInput] = useState(() =>
    formatClockOnly(Date.now() + settings.clockOffsetMs)
  );
  const [permSnapshot, setPermSnapshot] = useState<AppPermissionsSnapshot | null>(null);
  const [requestingPerms, setRequestingPerms] = useState(false);

  const [healthState, setHealthState] = useState<{
    checking: boolean;
    ok?: boolean;
    message?: string;
  }>({ checking: false });
  const [pendingQueue, setPendingQueue] = useState<PendingSubmissionPayload[]>(() =>
    getPendingSubmissions()
  );
  const [retryingQueue, setRetryingQueue] = useState(false);
  const [voiceDiag, setVoiceDiag] = useState<VoiceEngineDiagnostic | null>(null);
  const [voiceTestStatus, setVoiceTestStatus] = useState<string | null>(null);

  useEffect(() => {
    if (activeMenu !== 'alerts') return;
    let active = true;
    const refresh = () => {
      void getVoiceEngineDiagnostic().then((diag) => {
        if (active) setVoiceDiag(diag);
      });
    };
    refresh();
    const timer = window.setTimeout(refresh, 450);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [activeMenu]);

  useEffect(() => {
    setThresholdsInput(settings.voiceThresholds.join(', '));
  }, [settings.voiceThresholds]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    checkAllPermissionsStatus()
      .then(setPermSnapshot)
      .catch(() => {});
  }, []);

  // Battery Monitor
  useEffect(() => {
    const nav = navigator as NavigatorWithBattery;
    if (typeof nav.getBattery !== 'function') {
      setBattery({ supported: false, levelPct: null, charging: false });
      return;
    }
    let mounted = true;
    let manager: BatteryManagerLike | null = null;
    const syncBattery = () => {
      if (!mounted || !manager) return;
      setBattery({
        supported: true,
        levelPct: Math.round(manager.level * 100),
        charging: manager.charging,
      });
    };
    nav
      .getBattery()
      .then((bm) => {
        if (!mounted) return;
        manager = bm;
        syncBattery();
        bm.addEventListener('levelchange', syncBattery);
        bm.addEventListener('chargingchange', syncBattery);
      })
      .catch(() => {
        if (mounted) setBattery({ supported: false, levelPct: null, charging: false });
      });
    return () => {
      mounted = false;
      if (manager) {
        manager.removeEventListener('levelchange', syncBattery);
        manager.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  // Live GPS Telemetry Monitor
  const readSingleGpsFix = useCallback(async () => {
    setRefreshingGps(true);
    try {
      if (Capacitor.isNativePlatform()) {
        const perm = await Geolocation.requestPermissions();
        if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
          setGps((prev) => ({
            ...prev,
            status: 'denied',
            message: 'Permissão de localização negada no Android.',
          }));
          return;
        }
        const pos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 10000,
        });
        setGps({
          status: 'active',
          accuracyM: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null,
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          updatedAtMs: pos.timestamp || Date.now(),
        });
      } else if ('geolocation' in navigator) {
        await new Promise<void>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              setGps({
                status: 'active',
                accuracyM: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null,
                lat: pos.coords.latitude,
                lon: pos.coords.longitude,
                updatedAtMs: pos.timestamp || Date.now(),
              });
              resolve();
            },
            (err) => {
              setGps((prev) => ({
                ...prev,
                status: err.code === 1 ? 'denied' : 'error',
                message:
                  err.code === 1
                    ? 'Permissão de localização bloqueada no navegador.'
                    : 'Sinal GPS indisponível em ambiente fechado.',
              }));
              resolve();
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 1500 }
          );
        });
      }
    } finally {
      setRefreshingGps(false);
    }
  }, []);

  useEffect(() => {
    readSingleGpsFix();
  }, [readSingleGpsFix]);

  // Live Pairing Connection Monitor when pairing enabled
  useEffect(() => {
    if (!settings.pairing.enabled || !settings.pairing.roomCode) {
      setPairingPresence({
        status: 'disconnected',
        navigators: 0,
        pilots: 0,
        transport: 'none',
      });
      return;
    }
    const conn = connectPairingRoom({
      roomCode: settings.pairing.roomCode,
      roomPin: settings.pairing.roomPin,
      role: settings.pairing.role,
      transportMode: settings.pairing.transportMode,
      bluetoothDevices: settings.pairing.bluetoothDevices,
      onTelemetry: () => {},
      onPresence: (p) => setPairingPresence(p),
    });
    return () => conn.close();
  }, [
    settings.pairing.enabled,
    settings.pairing.role,
    settings.pairing.roomCode,
    settings.pairing.roomPin,
    settings.pairing.transportMode,
    settings.pairing.bluetoothDevices,
  ]);

  // Global key listener when capturing a shortcut binding
  useEffect(() => {
    if (!capturingShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingShortcut(null);
        return;
      }
      updateSettings((prev) => ({
        ...prev,
        shortcuts: {
          ...prev.shortcuts,
          [capturingShortcut]: e.key,
        },
      }));
      setCapturingShortcut(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingShortcut, updateSettings]);

  const handleSelectBluetoothDevice = async () => {
    setBtStatusMsg(null);
    if (isNativeBluetoothSppAvailable()) {
      setLoadingBtList(true);
      try {
        const devices = await listBondedBluetoothDevices();
        setBondedBtList(devices);
        if (devices.length === 0) {
          setBtStatusMsg('Nenhum celular pareado. Pareie o Piloto nos Ajustes > Bluetooth do Android.');
        } else {
          setBtStatusMsg(`${devices.length} aparelho(s) encontrado(s). Toque para selecionar até 3 Pilotos.`);
        }
      } catch (err) {
        setBtStatusMsg(
          err instanceof Error ? err.message : 'Erro ao listar dispositivos Bluetooth.'
        );
      } finally {
        setLoadingBtList(false);
      }
      return;
    }

    const nav = navigator as NavigatorWithBattery;
    if (nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function') {
      try {
        const device = await nav.bluetooth.requestDevice({ acceptAllDevices: true });
        const devName = device.name || device.id || 'Dispositivo Bluetooth';
        updateSettings({
          pairing: { ...settings.pairing, bluetoothDeviceName: devName },
        });
        setBtStatusMsg(`Dispositivo selecionado: ${devName}.`);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'NotFoundError') {
          setBtStatusMsg('Seleção cancelada.');
          return;
        }
      }
    }
    setBtStatusMsg('Na Web, use Hotspot Wi-Fi ou o link ?piloto=SALA para conectar.');
  };

  const handleToggleBondedBtDevice = (dev: BondedBluetoothDevice) => {
    const current = settings.pairing.bluetoothDevices || [];
    const exists = current.some((d) => d.address === dev.address);
    const next = exists
      ? current.filter((d) => d.address !== dev.address)
      : [...current, dev].slice(-3);
    updateSettings({
      pairing: {
        ...settings.pairing,
        bluetoothDevices: next,
        bluetoothDeviceName: next.map((d) => d.name).join(', '),
      },
    });
  };

  const handleCopyPilotLink = async () => {
    if (typeof window === 'undefined') return;
    const room = normalizeRoomCode(settings.pairing.roomCode) || 'PS-4821';
    const pin = normalizeRoomPin(settings.pairing.roomPin || '');
    const pinSuffix = pin ? `&pin=${encodeURIComponent(pin)}` : '';
    const url = `${window.location.origin}/?piloto=${encodeURIComponent(room)}${pinSuffix}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedPilotLink(true);
      window.setTimeout(() => setCopiedPilotLink(false), 2000);
    } catch {
      setBtStatusMsg(`Link do Piloto: ${url}`);
    }
  };

  const handleCopyDeviceId = async () => {
    const devId = effectiveDeviceLicense.identity.deviceId;
    try {
      await navigator.clipboard.writeText(devId);
      setCopiedDeviceId(true);
      window.setTimeout(() => setCopiedDeviceId(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleOpenPilotDisplay = () => {
    updateSettings({
      pairing: {
        ...settings.pairing,
        enabled: true,
        role: 'pilot',
      },
    });
    playPairingBell();
    onOpenNavigation?.();
  };

  const handleToggleWakeLock = async () => {
    const nav = navigator as NavigatorWithBattery;
    if (wakeLockActive && wakeLockSentinelRef.current) {
      await wakeLockSentinelRef.current.release().catch(() => {});
      wakeLockSentinelRef.current = null;
      setWakeLockActive(false);
      return;
    }
    if (nav.wakeLock && typeof nav.wakeLock.request === 'function') {
      try {
        const sentinel = await nav.wakeLock.request('screen');
        wakeLockSentinelRef.current = sentinel;
        setWakeLockActive(true);
        sentinel.addEventListener('release', () => setWakeLockActive(false));
        return;
      } catch {
        // Ignore unsupported wake lock
      }
    }
    setWakeLockActive((v) => !v);
  };

  const activeW = wValueFromCalibrationPct(settings.calibrationPct, settings.wBaseValue);
  const gpsQuality = getGpsQuality(gps.accuracyM);

  const handleOpenWEditor = () => {
    setWInputText(
      settings.sensorMode === 'blue' ? String(activeW) : settings.calibrationPct.toFixed(2)
    );
    setEditingW(true);
  };

  const handleCommitWEditor = () => {
    const cleaned = Number(wInputText.replace(',', '.').trim());
    if (Number.isFinite(cleaned) && cleaned > 0) {
      if (settings.sensorMode === 'blue') {
        updateSettings({
          calibrationPct: calibrationPctFromWValue(cleaned, settings.wBaseValue),
        });
      } else {
        updateSettings({
          calibrationPct: Number(Math.min(130, Math.max(70, cleaned)).toFixed(2)),
        });
      }
    }
    setEditingW(false);
  };

  const handleAdjustCalPct = (delta: number) => {
    const next = Math.min(130, Math.max(70, Number((settings.calibrationPct + delta).toFixed(2))));
    updateSettings({ calibrationPct: next });
  };

  const handleAddCalibrationPass = () => {
    const offM = Number(passOfficialM.replace(',', '.'));
    const measM = Number(passMeasuredM.replace(',', '.'));
    if (!Number.isFinite(offM) || offM <= 0 || !Number.isFinite(measM) || measM <= 0) return;

    const currentW = wValueFromCalibrationPct(settings.calibrationPct, settings.wBaseValue);
    const suggestedW = Math.round(currentW * (offM / measM));
    const entry = {
      id: `p_${Date.now()}`,
      officialM: offM,
      measuredM: measM,
      suggestedW,
    };
    updateSettings((prev) => ({
      ...prev,
      wPasses: [...prev.wPasses, entry].slice(-3),
    }));
    setPassMeasuredM('');
  };

  const averageCalibrationSuggestion = useMemo(() => {
    if (settings.wPasses.length === 0) return null;
    const totalOff = settings.wPasses.reduce((acc, p) => acc + p.officialM, 0);
    const totalMeas = settings.wPasses.reduce((acc, p) => acc + p.measuredM, 0);
    const avgW = Math.round(
      settings.wPasses.reduce((acc, p) => acc + p.suggestedW, 0) / settings.wPasses.length
    );
    const avgPct = calibrationPctFromWValue(avgW, settings.wBaseValue);
    const errorMPerKm = totalOff > 0 ? ((totalMeas - totalOff) / totalOff) * 1000 : 0;
    return { avgW, avgPct, errorMPerKm };
  }, [settings.wPasses, settings.wBaseValue]);

  const handleApplyAverageW = () => {
    if (!averageCalibrationSuggestion) return;
    updateSettings({ calibrationPct: averageCalibrationSuggestion.avgPct });
  };

  const handleSyncGpsClock = () => {
    setClockMode('auto');
    setClockSyncFeedback('Buscando pulso de relógio GPS...');
    if (!('geolocation' in navigator)) {
      updateSettings({ clockOffsetMs: 0 });
      setClockSyncFeedback('Hora automática do sistema aplicada.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gpsTs = pos.timestamp || Date.now();
        const offset = gpsTs - Date.now();
        updateSettings({ clockOffsetMs: offset });
        setManualTimeInput(formatClockOnly(Date.now() + offset));
        setClockSyncFeedback(
          `Relógio sincronizado automaticamente (${offset >= 0 ? '+' : ''}${Math.round(offset)} ms)`
        );
      },
      () => {
        updateSettings({ clockOffsetMs: 0 });
        setManualTimeInput(formatClockOnly(Date.now()));
        setClockSyncFeedback('Sincronizado com hora automática do aparelho.');
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
    );
  };

  const handleApplyManualClock = (hhmmss: string) => {
    const parts = hhmmss.split(':').map((n) => parseInt(n, 10));
    if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) {
      setClockSyncFeedback('Informe a hora no formato HH:MM:SS.');
      return;
    }
    const [h, m, s = 0] = parts;
    if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) {
      setClockSyncFeedback('Hora inválida. Use entre 00:00:00 e 23:59:59.');
      return;
    }
    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, s, 0);
    const offset = target.getTime() - now.getTime();
    setClockMode('manual');
    updateSettings({ clockOffsetMs: offset });
    setClockSyncFeedback(`Hora manual ajustada para ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.`);
  };

  const handleAdjustClockDeltaMs = (deltaMs: number) => {
    const nextOffset = settings.clockOffsetMs + deltaMs;
    setClockMode('manual');
    updateSettings({ clockOffsetMs: nextOffset });
    setManualTimeInput(formatClockOnly(Date.now() + nextOffset));
    setClockSyncFeedback(
      `Ajuste manual: ${nextOffset >= 0 ? '+' : ''}${(nextOffset / 1000).toFixed(1)}s em relação ao aparelho.`
    );
  };

  const handleRequestDevicePermissions = async () => {
    setRequestingPerms(true);
    try {
      const snap = await requestMissingPermissions({ includeMicrophonePrompt: true });
      setPermSnapshot(snap);
    } finally {
      setRequestingPerms(false);
    }
  };

  const handleCommitThresholds = (rawText: string) => {
    const parsed = rawText
      .split(/[,;\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => b - a);
    if (parsed.length > 0) {
      updateSettings({ voiceThresholds: parsed });
    }
  };

  const handleTestBaseConnection = async () => {
    setHealthState({ checking: true });
    const res = await checkBaseServerHealth();
    if (res.ok) {
      setHealthState({
        checking: false,
        ok: true,
        message: `Base conectada (${res.submissionsCount ?? 0} coletas recebidas).`,
      });
    } else {
      setHealthState({
        checking: false,
        ok: false,
        message: res.error || 'Base inacessível no momento.',
      });
    }
  };

  const handleRetryQueue = async () => {
    if (pendingQueue.length === 0) return;
    setRetryingQueue(true);
    try {
      for (const item of pendingQueue) {
        await submitCollectorResultToBase(item);
      }
      setPendingQueue(getPendingSubmissions());
    } finally {
      setRetryingQueue(false);
    }
  };

  const renderBatteryIcon = () => {
    if (battery.charging) return <BatteryCharging className="h-4 w-4 text-[var(--ps-emerald)]" />;
    if (battery.levelPct === null) return <Battery className="h-4 w-4 text-[var(--ps-muted)]" />;
    if (battery.levelPct <= 15) return <BatteryWarning className="h-4 w-4 text-[var(--ps-danger)]" />;
    if (battery.levelPct <= 30) return <BatteryLow className="h-4 w-4 text-[var(--ps-amber)]" />;
    if (battery.levelPct <= 70) return <BatteryMedium className="h-4 w-4 text-[var(--ps-muted)]" />;
    return <BatteryFull className="h-4 w-4 text-[var(--ps-emerald)]" />;
  };

  const handleExportBackup = async () => {
    setBackupFeedback(null);
    try {
      const velDb = await loadVelocityDatabase();
      const hydratedRuns = await loadAllHydratedVelocityRuns(velDb.runs);
      const rallyWaypoints = loadRallyWaypointsShared();

      // Sincroniza pistas inéditas na biblioteca em segundo plano sem bloquear a exportação offline
      void uploadAllTracksToCloud(velDb.tracks);

      const { velocityTracks, velocityRuns } = buildExportTrackRunsBundle(
        velDb.tracks,
        hydratedRuns
      );
      const payload = {
        app: 'PitStop-Sports',
        backupType: 'tracks_and_runs',
        exportedAt: new Date().toISOString(),
        tracksCount: velocityTracks.length,
        runsCount: velocityRuns.length,
        velocityTracks,
        velocityRuns,
        rallyWaypoints,
      };
      const json = JSON.stringify(payload, null, 2);
      const fileName = `pitstop-sessoes-${new Date().toISOString().slice(0, 10)}.json`;

      if (Capacitor.isNativePlatform()) {
        try {
          const cacheFile = await Filesystem.writeFile({
            path: fileName,
            data: json,
            directory: Directory.Cache,
            encoding: Encoding.UTF8,
          });
          await Share.share({
            title: fileName,
            text: `Sessões PitStop Sports (${velocityTracks.length} pistas e ${velocityRuns.length} passagens)`,
            url: cacheFile.uri,
            dialogTitle: 'Compartilhar Pistas e Passagens (.JSON)',
          });
          setBackupFeedback({
            ok: true,
            message: `Sessões compartilhadas (${velocityTracks.length} pistas e ${velocityRuns.length} passagens) — ${fileName}.`,
          });
          return;
        } catch {
          try {
            await Filesystem.writeFile({
              path: fileName,
              data: json,
              directory: Directory.Documents,
              encoding: Encoding.UTF8,
            });
            setBackupFeedback({
              ok: true,
              message: `Backup salvo em Documentos como ${fileName} (${velocityTracks.length} pistas e ${velocityRuns.length} passagens).`,
            });
            return;
          } catch {
            // Fall through to browser share/download
          }
        }
      }

      const fileBlob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const navWithShare = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof navigator !== 'undefined' && typeof navWithShare.share === 'function') {
        try {
          const shareFile = new File([fileBlob], fileName, { type: 'application/json' });
          if (!navWithShare.canShare || navWithShare.canShare({ files: [shareFile] })) {
            await navWithShare.share({
              title: fileName,
              text: `PitStop Sports: ${velocityTracks.length} pistas e ${velocityRuns.length} passagens`,
              files: [shareFile],
            });
            setBackupFeedback({
              ok: true,
              message: `Arquivo ${fileName} compartilhado (${velocityTracks.length} pistas e ${velocityRuns.length} passagens)!`,
            });
            return;
          }
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            setBackupFeedback({
              ok: false,
              message: 'Compartilhamento cancelado.',
            });
            return;
          }
          // Fall through to direct download on desktop/unsupported browsers
        }
      }

      const url = URL.createObjectURL(fileBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupFeedback({
        ok: true,
        message: `Backup exportado: ${fileName} (${velocityTracks.length} pistas e ${velocityRuns.length} passagens).`,
      });
    } catch {
      setBackupFeedback({ ok: false, message: 'Não foi possível gerar o backup de pistas e sessões.' });
    }
  };

  const loadOnlineTrackLibrary = useCallback(async () => {
    setCloudLibLoading(true);
    setCloudLibError(null);
    setCloudLibMissingTable(false);
    try {
      const [velDb, sharedWps] = await Promise.all([
        loadVelocityDatabase().catch(() => ({ tracks: [], runs: [] })),
        Promise.resolve(loadRallyWaypointsShared()),
      ]);
      const dedupedLocal = dedupeTracksByFingerprint(velDb.tracks);
      setLocalTracksSnapshot(dedupedLocal);
      setLocalWaypointsSnapshot(sharedWps);

      // Build folder summary for smart initial selection
      const folderNamesOrder: string[] = [];
      const folderEligibleMap = new Map<string, number>();
      for (const tr of dedupedLocal) {
        const fName = (tr.folderName ?? '').trim();
        if (!fName) continue;
        const lower = fName.toLowerCase();
        if (lower === 'pistas avulsas' || lower === 'especiais avulsas' || lower === 'avulsas') {
          continue;
        }
        if (!folderEligibleMap.has(fName)) {
          folderEligibleMap.set(fName, 0);
          folderNamesOrder.push(fName);
        }
        if (!tr.isFromCloud && !tr.cloudId && !tr.id.startsWith('cloud_')) {
          folderEligibleMap.set(fName, (folderEligibleMap.get(fName) ?? 0) + 1);
        }
      }

      if (dedupedLocal.length > 0) {
        const firstEligibleFolder = folderNamesOrder.find(
          (fn) => (folderEligibleMap.get(fn) ?? 0) > 0
        );
        const firstLocalTrack =
          dedupedLocal.find((t) => !t.isFromCloud && !t.cloudId && !t.id.startsWith('cloud_')) ??
          dedupedLocal[0];

        setUploadSelectionValue((prevSel) => {
          const isPrevValid =
            (prevSel.startsWith('folder::') &&
              folderEligibleMap.has(prevSel.slice('folder::'.length))) ||
            (prevSel.startsWith('track::') &&
              dedupedLocal.some((t) => t.id === prevSel.slice('track::'.length)));
          if (isPrevValid) return prevSel;

          if (firstEligibleFolder) {
            setUploadTitle(firstEligibleFolder);
            setUploadFolderName(firstEligibleFolder);
            return `folder::${firstEligibleFolder}`;
          }
          setUploadTrackId(firstLocalTrack.id);
          setUploadTitle(firstLocalTrack.name);
          setUploadFolderName(normalizeCloudFolderName(firstLocalTrack.folderName));
          return `track::${firstLocalTrack.id}`;
        });
      }
      const approved = await fetchApprovedCloudTracks();
      setCloudLibTracks(groupCloudTrackDuplicates(approved).uniqueOriginals);
    } catch (err) {
      if (isMissingCloudTracksTableError(err)) {
        setCloudLibMissingTable(true);
        setCloudLibError(null);
      } else {
        setCloudLibError(
          err instanceof Error
            ? err.message
            : 'Não foi possível conectar à Biblioteca Online de Pistas.'
        );
      }
    } finally {
      setCloudLibLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!cloudLibOpen) return;
    const syncLocalLib = () => {
      void loadVelocityDatabase()
        .then((velDb) => {
          setLocalTracksSnapshot(dedupeTracksByFingerprint(velDb.tracks));
          setLocalWaypointsSnapshot(loadRallyWaypointsShared());
        })
        .catch(() => {});
    };
    window.addEventListener('pitstop:velocity-db-updated', syncLocalLib);
    window.addEventListener(WAYPOINTS_UPDATED_EVENT, syncLocalLib);
    return () => {
      window.removeEventListener('pitstop:velocity-db-updated', syncLocalLib);
      window.removeEventListener(WAYPOINTS_UPDATED_EVENT, syncLocalLib);
    };
  }, [cloudLibOpen]);

  const loadPilotCloudSessionsList = useCallback(
    async (codeOverride?: string) => {
      const targetCode = normalizePilotSyncCode(codeOverride ?? pilotSyncCode);
      if (!targetCode) {
        setCloudSessions([]);
        return;
      }
      setLoadingCloudSessions(true);
      setCloudLibError(null);
      try {
        const list = await fetchPilotCloudSessions(targetCode);
        setCloudSessions(list);
      } catch (err) {
        if (isMissingCloudTracksTableError(err)) {
          setCloudLibMissingTable(true);
        } else {
          setCloudLibError(
            err instanceof Error
              ? err.message
              : 'Não foi possível carregar suas sessões na nuvem.'
          );
        }
      } finally {
        setLoadingCloudSessions(false);
      }
    },
    [pilotSyncCode]
  );

  const handleOpenOnlineLibrary = () => {
    const next = !cloudLibOpen;
    setCloudLibOpen(next);
    if (next) {
      setCloudLibFeedback(null);
      void loadOnlineTrackLibrary();
      void loadPilotCloudSessionsList();
    }
  };

  const handleCopyPilotSyncCode = async () => {
    try {
      await navigator.clipboard.writeText(pilotSyncCode);
      setCopiedSyncCode(true);
      window.setTimeout(() => setCopiedSyncCode(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleUploadPilotSessionsToCloud = async () => {
    const cleanCode = savePilotSyncCode(pilotSyncCode) || getOrCreatePilotSyncCode();
    setPilotSyncCode(cleanCode);
    setUploadingPilotSessions(true);
    setCloudLibFeedback(null);
    setCloudLibMissingTable(false);
    try {
      const velDb = await loadVelocityDatabase();
      const hydratedRuns = await loadAllHydratedVelocityRuns(velDb.runs);
      const waypoints = loadRallyWaypointsShared();

      const res = await uploadPilotSessionsPackage({
        syncCode: cleanCode,
        pilotLabel: pilotSessionLabel.trim() || uploadAuthor.trim(),
        tracks: velDb.tracks,
        hydratedRuns,
        waypoints,
      });

      if (!res.ok) {
        if (res.missingTable) {
          setCloudLibMissingTable(true);
        }
        setCloudLibFeedback({
          ok: false,
          message: res.error || 'Falha ao enviar pistas e passagens para a nuvem.',
        });
        return;
      }

      setCloudLibFeedback({
        ok: true,
        message: `${res.tracksCount} pistas e ${res.runsCount} passagens enviadas para a nuvem (Código ${res.syncCode})!`,
      });
      setCloudLibTab('sessions');
      await loadPilotCloudSessionsList(cleanCode);
    } finally {
      setUploadingPilotSessions(false);
    }
  };

  const handleMergeCloudSession = async (session: CloudPilotSessionRecord) => {
    setMergingCloudSessionId(session.id);
    setCloudLibFeedback(null);
    try {
      const res = await smartMergeTracksAndRunsOffline(session.bundle);
      await refreshSavedRoadbooks();
      const refreshedDb = await loadVelocityDatabase();
      setLocalTracksSnapshot(dedupeTracksByFingerprint(refreshedDb.tracks));
      setVelocityStats({
        tracksCount: refreshedDb.tracks.length,
        runsCount: refreshedDb.runs.length,
      });
      setCloudLibFeedback({
        ok: true,
        message:
          res.addedTracks > 0 || res.addedRuns > 0
            ? `${res.addedTracks} pistas e ${res.addedRuns} passagens gravadas no celular foram importadas com sucesso!`
            : 'Todas as pistas e passagens desta sessão na nuvem já estavam salvas neste aparelho.',
      });
    } catch (err) {
      setCloudLibFeedback({
        ok: false,
        message:
          err instanceof Error ? err.message : 'Falha ao baixar e mesclar sessão da nuvem.',
      });
    } finally {
      setMergingCloudSessionId(null);
    }
  };

  const handleDeleteCloudSessionItem = async (sessionId: string | number) => {
    setDeletingCloudSessionId(sessionId);
    setCloudLibFeedback(null);
    try {
      await deletePilotCloudSession(sessionId);
      setCloudSessions((prev) => prev.filter((s) => s.id !== sessionId));
      setCloudLibFeedback({
        ok: true,
        message: 'Sessão removida da nuvem.',
      });
    } catch (err) {
      setCloudLibFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao remover sessão da nuvem.',
      });
    } finally {
      setDeletingCloudSessionId(null);
    }
  };

  const handleCopyCloudSetupSql = async () => {
    try {
      await navigator.clipboard.writeText(PISTAS_NUVEM_SETUP_SQL);
      setCopiedCloudSql(true);
      window.setTimeout(() => setCopiedCloudSql(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleUploadSelectedTrackToCloud = async (e: React.FormEvent) => {
    e.preventDefault();

    if (uploadSelectionValue.startsWith('folder::')) {
      const targetFolder = selectedFolderForUpload;
      if (!targetFolder) {
        setCloudLibFeedback({ ok: false, message: 'Selecione uma pasta local válida para enviar.' });
        return;
      }
      if (targetFolder.eligibleCount === 0) {
        setCloudLibFeedback({
          ok: false,
          message:
            'Todas as especiais desta pasta já foram baixadas da nuvem (envio bloqueado para evitar duplicação).',
        });
        return;
      }

      setUploadingToCloud(true);
      setCloudLibFeedback(null);
      setCloudLibMissingTable(false);
      try {
        const finalFolderName = normalizeCloudFolderName(
          uploadTitle.trim() || uploadFolderName.trim() || targetFolder.folderName
        );
        const res = await uploadFolderToCloudLibrary({
          folderName: finalFolderName,
          tracks: targetFolder.tracks,
          waypoints: targetFolder.waypoints,
          cidadeEstado: uploadCityState.trim(),
          piso: uploadSurface,
          autor: uploadAuthor.trim(),
          aprovada: true,
        });
        if (!res.ok) {
          if (res.missingTable) {
            setCloudLibMissingTable(true);
            setCloudLibFeedback({
              ok: false,
              message: 'Tabela pistas_nuvem ausente no Supabase. Copie e execute o SQL abaixo.',
            });
          } else {
            setCloudLibFeedback({
              ok: false,
              message:
                res.error ||
                (res.skippedDuplicate > 0
                  ? `As especiais da pasta "${finalFolderName}" já existem na nuvem.`
                  : 'Falha ao enviar pasta completa para a biblioteca.'),
            });
          }
          return;
        }
        const extraNote =
          res.skippedDuplicate > 0 || res.skippedCloud > 0
            ? ` (${res.skippedDuplicate + res.skippedCloud} já existente(s) preservada(s))`
            : '';
        setCloudLibFeedback({
          ok: true,
          message: `Pasta "${res.folderName}" enviada com ${res.uploaded} especial(is)${extraNote}!`,
        });
        await loadOnlineTrackLibrary();
      } finally {
        setUploadingToCloud(false);
      }
      return;
    }

    const effectiveTrackId = uploadSelectionValue.startsWith('track::')
      ? uploadSelectionValue.slice('track::'.length)
      : uploadTrackId;
    const targetTrack = localTracksSnapshot.find((t) => t.id === effectiveTrackId);
    if (!targetTrack) {
      setCloudLibFeedback({ ok: false, message: 'Selecione uma pista ou pasta local para enviar.' });
      return;
    }
    if (targetTrack.isFromCloud || Boolean(targetTrack.cloudId) || targetTrack.id.startsWith('cloud_')) {
      setCloudLibFeedback({
        ok: false,
        message: 'Esta pista já foi baixada da nuvem e não pode ser reenviada (proteção anti-duplicata).',
      });
      return;
    }
    setUploadingToCloud(true);
    setCloudLibFeedback(null);
    setCloudLibMissingTable(false);
    try {
      const resolvedFolder = normalizeCloudFolderName(
        uploadFolderName.trim() || targetTrack.folderName
      );
      const trackFolderLower = (targetTrack.folderName ?? '').trim().toLowerCase();
      const relatedWps: GeoWaypoint[] = [
        ...(targetTrack.waypoints ?? []),
        ...localWaypointsSnapshot
          .filter(
            (wp) =>
              trackFolderLower &&
              (wp.folderName ?? '').trim().toLowerCase() === trackFolderLower
          )
          .map((wp) => wp as GeoWaypoint),
      ];
      const res = await uploadTrackToCloudLibrary(targetTrack, {
        title: uploadTitle.trim() || targetTrack.name,
        cidadeEstado: uploadCityState.trim(),
        piso: uploadSurface,
        autor: uploadAuthor.trim(),
        folderName: resolvedFolder,
        pastaNome: resolvedFolder,
        aprovada: true,
        waypoints: relatedWps,
      });
      if (!res.ok) {
        if (res.missingTable) {
          setCloudLibMissingTable(true);
          setCloudLibFeedback({
            ok: false,
            message: 'Tabela pistas_nuvem ausente no Supabase. Copie e execute o SQL abaixo.',
          });
        } else {
          setCloudLibFeedback({
            ok: false,
            message: res.error || 'Falha ao enviar pista para a biblioteca.',
          });
        }
        return;
      }
      setCloudLibFeedback({
        ok: true,
        message: `Pista "${uploadTitle.trim() || targetTrack.name}" enviada na pasta "${resolvedFolder}"!`,
      });
      await loadOnlineTrackLibrary();
    } finally {
      setUploadingToCloud(false);
    }
  };

  const handleDownloadSingleCloudTrack = async (row: PistaNuvemRecord, key: string) => {
    setDownloadingCloudKey(key);
    setCloudLibFeedback(null);
    try {
      const res = await importCloudTracksOffline([row]);
      const velDb = await loadVelocityDatabase();
      setLocalTracksSnapshot(velDb.tracks);
      setVelocityStats({ tracksCount: velDb.tracks.length, runsCount: velDb.runs.length });
      const folderLabel = normalizeCloudFolderName(row.folder_name || row.pasta_nome);
      const savedLocation =
        folderLabel !== CLOUD_DEFAULT_FOLDER_NAME
          ? `na pasta "${folderLabel}" (aba PISTAS)`
          : 'em Especiais Avulsas (aba PISTAS)';
      setCloudLibFeedback({
        ok: true,
        message:
          res.added > 0
            ? `Pista "${row.nome}" salva offline ${savedLocation}!`
            : res.updatedFolder > 0
              ? `Pista "${row.nome}" organizada ${savedLocation}!`
              : `Pista "${row.nome}" já está disponível offline.`,
      });
    } catch (err) {
      setCloudLibFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao baixar pista.',
      });
    } finally {
      setDownloadingCloudKey(null);
    }
  };

  const handleDownloadCloudFolder = async (folderName: string, folderRows: PistaNuvemRecord[]) => {
    if (folderRows.length === 0) return;
    setDownloadingCloudFolder(folderName);
    setCloudLibFeedback(null);
    try {
      const res = await importCloudTracksOffline(folderRows);
      const velDb = await loadVelocityDatabase();
      setLocalTracksSnapshot(velDb.tracks);
      setVelocityStats({ tracksCount: velDb.tracks.length, runsCount: velDb.runs.length });
      const isAvulsa = folderName === CLOUD_DEFAULT_FOLDER_NAME;
      setCloudLibFeedback({
        ok: true,
        message:
          res.added > 0 || res.updatedFolder > 0
            ? isAvulsa
              ? `${res.added + res.updatedFolder} especial(is) avulsa(s) salva(s) offline na aba PISTAS!`
              : `Pasta "${folderName}" criada na aba PISTAS com ${folderRows.length} especial(is)!`
            : `Todas as especiais da pasta "${folderName}" já estão salvas offline.`,
      });
    } catch (err) {
      setCloudLibFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao baixar pasta completa.',
      });
    } finally {
      setDownloadingCloudFolder(null);
    }
  };

  const handleDownloadAllCloudTracks = async () => {
    if (cloudLibTracks.length === 0) return;
    setDownloadingAllCloud(true);
    setCloudLibFeedback(null);
    try {
      const res = await importCloudTracksOffline(cloudLibTracks);
      const velDb = await loadVelocityDatabase();
      setLocalTracksSnapshot(velDb.tracks);
      setVelocityStats({ tracksCount: velDb.tracks.length, runsCount: velDb.runs.length });
      setCloudLibFeedback({
        ok: true,
        message:
          res.added > 0 || res.updatedFolder > 0
            ? `${res.added} pista(s) baixada(s) e ${res.updatedFolder} organizada(s) nas pastas da aba PISTAS!`
            : 'Todas as pistas da biblioteca já estão salvas offline.',
      });
    } catch (err) {
      setCloudLibFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao baixar biblioteca.',
      });
    } finally {
      setDownloadingAllCloud(false);
    }
  };

  const handleImportBackup = async (file: File) => {
    setBackupFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        velocityTracks?: unknown[];
        velocityRuns?: unknown[];
        runs?: unknown[];
        rallyWaypoints?: unknown[];
      };
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        (!Array.isArray(parsed.velocityTracks) &&
          !Array.isArray(parsed.velocityRuns) &&
          !Array.isArray(parsed.runs))
      ) {
        throw new Error('Arquivo JSON sem pistas ou passagens válidas (selecione um backup do PitStop Sports).');
      }

      const res = await smartMergeTracksAndRunsOffline(parsed);
      await refreshSavedRoadbooks();
      const refreshedDb = await loadVelocityDatabase();
      setLocalTracksSnapshot(dedupeTracksByFingerprint(refreshedDb.tracks));
      setVelocityStats({
        tracksCount: refreshedDb.tracks.length,
        runsCount: refreshedDb.runs.length,
      });

      setBackupFeedback({
        ok: true,
        message:
          res.addedTracks > 0 || res.addedRuns > 0
            ? `${res.addedTracks} pistas e ${res.addedRuns} passagens gravadas no celular foram importadas com sucesso!`
            : 'Todas as pistas e passagens do arquivo já estavam mescladas neste aparelho.',
      });
    } catch (err) {
      setBackupFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Arquivo de backup inválido.',
      });
    }
  };

  const handleClearVelocityRuns = async () => {
    await persistVelocityRuns([]);
    window.dispatchEvent(new CustomEvent('pitstop:velocity-db-updated'));
    await refreshSavedRoadbooks();
    setBackupFeedback({
      ok: true,
      message: 'Histórico de passagens de velocidade limpo (pistas e marcos preservados).',
    });
  };

  const handleResetDefaultSettings = () => {
    const defaults = getDefaultNavSettings();
    updateSettings(defaults);
    setConfirmResetDefaults(false);
    setBackupFeedback({
      ok: true,
      message: 'Ajustes de navegação e aferição restaurados para o padrão.',
    });
  };

  const activeRoadbookItem = savedRoadbooks.find((r) => r.id === activeRoadbookId) ?? null;
  const pilotActiveCount = Object.values(settings.pilotDisplay).filter(Boolean).length;

  const activeVelLayoutId =
    cockpitLayout.config.layoutId === 'custom' ? 'classic' : cockpitLayout.config.layoutId;
  const activeVelPreset =
    VELOCITY_COCKPIT_READY_PRESETS.find((item) => item.id === activeVelLayoutId) ??
    VELOCITY_COCKPIT_READY_PRESETS[0];

  const activeThemeMeta =
    APP_THEME_OPTIONS.find((t) => t.id === settings.appTheme) ?? APP_THEME_OPTIONS[0];

  const menuTitleMap: Record<Exclude<SettingsSubMenu, 'hub'>, string> = {
    modality: 'Modalidade',
    velocity: 'Layout & GPS',
    account: rallyMode === 'regularidade' ? 'Perfil & Licença' : 'Sistema & Licença',
    theme: 'Temas Visuais',
    collector: 'Coletor GPS',
    roadbooks: 'Planilhas & Livros de Bordo',
    clock: 'Hora & GPS',
    pairing: 'Pareamento Navegador ↔ Piloto',
    pilot: rallyMode === 'regularidade' ? 'Tela Piloto & Layouts' : 'Tela do Piloto',
    calibration: rallyMode === 'regularidade' ? 'Calibração & Aferição' : 'Aferição do Hodômetro',
    alerts: rallyMode === 'regularidade' ? 'Alertas & Voz' : 'Alertas & Atalhos',
    gopro: 'Câmeras GoPro (BLE)',
    backup: 'Armazenamento',
    system: rallyMode === 'regularidade' ? 'Perfil & Licença' : 'Sistema & Licença',
  };

  const menuSubtitleMap: Record<Exclude<SettingsSubMenu, 'hub'>, string> = {
    modality: 'Alterne entre Rally de Regularidade e Rally de Velocidade.',
    velocity: 'Layout do cockpit ao vivo, receptor GPS, HDOP e força G (IMU).',
    account:
      rallyMode === 'regularidade'
        ? 'E-mail da conta de competidor/organizador, licença e GPS.'
        : 'Licença do aparelho, atualizações, GPS, bateria e permissões.',
    theme: 'Paletas escuras, diurnas de alto contraste e fontes XL ampliadas.',
    collector: 'Colete passagens de PCs por GPS e envie à apuração.',
    roadbooks: 'Importe, inspecione e ative livros de bordo (.NBP / .TXT / .ZIP).',
    clock: 'Sincronize hora oficial da prova por GPS ou ajuste manual.',
    pairing: 'Conecte o celular do Navegador (Mestre) aos visores do Piloto.',
    pilot:
      rallyMode === 'regularidade'
        ? 'Perfis de cockpit da Regularidade e campos visíveis na tela do Piloto.'
        : 'Escolha quais leituras e alertas ficam visíveis na tela do Piloto.',
    calibration: 'Calibre o fator W Fino e o erro percentual do hodômetro.',
    alerts: 'Bipes, avisos de voz, rolagem de planilha e teclas físicas.',
    gopro: 'Pareie e controle múltiplas câmeras GoPro via Bluetooth BLE.',
    backup: 'Mapas offline em cache, biblioteca online de pistas e backup.',
    system:
      rallyMode === 'regularidade'
        ? 'E-mail da conta de competidor/organizador, licença e GPS.'
        : 'Licença do aparelho, atualizações, GPS, bateria e permissões.',
  };

  type HubMenuItem = {
    id: Exclude<SettingsSubMenu, 'hub' | 'account'>;
    accentColor: string;
    title: string;
    subtitle: string;
    swatches?: string[];
    badge?: string;
  };

  const modalityHubItem: HubMenuItem = {
    id: 'modality',
    accentColor: '#FF2A2A',
    title: 'MODALIDADE',
    subtitle: rallyMode === 'velocidade' ? 'Rally Velocidade' : 'Rally Regularidade',
  };

  const velocityHubItems: HubMenuItem[] = [
    {
      id: 'velocity',
      accentColor: '#E10600',
      title: 'LAYOUT & GPS',
      subtitle: 'Cockpit · GPS & IMU',
    },
  ];

  const regularityHubItems: HubMenuItem[] = [
    {
      id: 'roadbooks',
      accentColor: '#10B981',
      title: 'PLANILHAS',
      subtitle:
        savedRoadbooks.length > 0
          ? `${savedRoadbooks.length} Livros de Bordo`
          : 'Livros de Bordo',
    },
    {
      id: 'pilot',
      accentColor: '#A3E635',
      title: 'TELA PILOTO',
      subtitle: 'HUD & Layout',
    },
    {
      id: 'calibration',
      accentColor: '#E10600',
      title: 'CALIBRAÇÃO',
      subtitle: 'Odômetro / Sensores',
    },
    {
      id: 'alerts',
      accentColor: '#F59E0B',
      title: 'ALERTAS',
      subtitle: 'Bips & Limites',
    },
    {
      id: 'pairing',
      accentColor: '#0EA5E9',
      title: 'PAREAMENTO',
      subtitle: settings.pairing.enabled
        ? `Sala ${settings.pairing.roomCode}`
        : 'Sala PS-XXXX',
    },
    {
      id: 'collector',
      accentColor: '#F97316',
      title: 'COLETOR GPS',
      subtitle:
        pendingQueue.length > 0 ? `${pendingQueue.length} na fila` : 'Envio Admin',
    },
  ];

  const commonSystemItems: HubMenuItem[] = [
    {
      id: 'theme',
      accentColor: '#00E5FF',
      title: 'TEMAS VISUAIS',
      subtitle: `${APP_THEME_OPTIONS.length} Visuais`,
      swatches: [
        activeThemeMeta.bg,
        activeThemeMeta.surface,
        activeThemeMeta.accent,
        activeThemeMeta.accent2,
      ],
    },
    {
      id: 'clock',
      accentColor: '#FBBF24',
      title: 'HORA & GPS',
      subtitle: 'Sinc. Oficial',
    },
    {
      id: 'gopro',
      accentColor: '#FF2A2A',
      title: 'GOPRO BLE',
      subtitle: 'Câmeras',
    },
    {
      id: 'backup',
      accentColor: '#22C55E',
      title: 'ARMAZENAMENTO & DADOS',
      subtitle: 'Mapas Offline & Backup',
    },
    {
      id: 'system',
      accentColor: '#38BDF8',
      title: 'SISTEMA & LICENÇA',
      subtitle: hasAdminAccess ? 'Admin · Licença & GPS' : 'Licença, Atualiz. & GPS',
      badge: hasAdminAccess
        ? 'ADMIN'
        : effectiveDeviceLicense.status === 'allowed'
          ? 'ATIVO'
          : 'BLOQ.',
    },
  ];

  const regularityOnlyHubItems: HubMenuItem[] = [
    {
      id: 'system',
      accentColor: '#38BDF8',
      title: 'PERFIL & LICENÇA',
      subtitle: activeAccountEmail || 'Conta, Licença & GPS',
      badge: adminLicenseSession
        ? 'ADMIN'
        : isOrganizerAccount
          ? 'ORG.'
          : effectiveDeviceLicense.status === 'allowed'
            ? 'ATIVO'
            : 'BLOQ.',
    },
    {
      id: 'pilot',
      accentColor: '#A3E635',
      title: 'TELA PILOTO & LAYOUTS',
      subtitle: 'HUD & Perfis de Cockpit',
    },
    {
      id: 'calibration',
      accentColor: '#E10600',
      title: 'CALIBRAÇÃO & AFERIÇÃO',
      subtitle: 'Odômetro / W Fino',
    },
    {
      id: 'alerts',
      accentColor: '#F59E0B',
      title: 'ALERTAS & VOZ',
      subtitle: 'Bips, Voz pt-BR & T.NAV',
    },
    {
      id: 'theme',
      accentColor: '#00E5FF',
      title: 'TEMAS VISUAIS',
      subtitle: `${APP_THEME_OPTIONS.length} Visuais`,
      swatches: [
        activeThemeMeta.bg,
        activeThemeMeta.surface,
        activeThemeMeta.accent,
        activeThemeMeta.accent2,
      ],
    },
    {
      id: 'clock',
      accentColor: '#FBBF24',
      title: 'HORA & GPS',
      subtitle: 'Sinc. Oficial',
    },
  ];

  const activeHubItems: HubMenuItem[] =
    rallyMode === 'regularidade'
      ? regularityOnlyHubItems
      : [
          ...(hideModalityMenu ? [] : [modalityHubItem]),
          ...velocityHubItems,
          ...commonSystemItems,
        ];

  const renderHubCard = (item: HubMenuItem) => (
    <button
      key={item.id}
      type="button"
      onClick={() => navigateMenu(item.id)}
      className="group relative flex h-[88px] items-center justify-end overflow-hidden rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 py-2 text-right transition-all hover:border-[var(--ps-accent)] active:scale-[0.98] sm:px-3.5"
    >
      <SettingsWireframeArt menuId={item.id} color={item.accentColor} />

      <div className="relative z-10 flex min-w-0 w-full flex-col items-end justify-center pl-[62px] text-right sm:pl-[80px]">
        {item.badge && (
          <span
            className={`mb-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-black leading-none uppercase ${
              item.badge === 'ADMIN'
                ? 'bg-cyan-500/20 text-[var(--ps-accent)]'
                : item.badge === 'ATIVO' || item.badge === 'PRO'
                  ? 'bg-emerald-500/20 text-[var(--ps-emerald)]'
                  : 'bg-amber-500/20 text-[var(--ps-amber)]'
            }`}
          >
            {item.badge}
          </span>
        )}
        <span className="max-w-full text-[12px] font-black tracking-tight text-[var(--ps-text)] uppercase leading-tight sm:text-[14px] sm:tracking-wide">
          {item.title}
        </span>

        <div className="mt-0.5 max-w-full truncate text-[11px] font-medium text-[var(--ps-muted)] leading-tight sm:text-[13px]">
          {item.subtitle}
        </div>

        {item.swatches && (
          <div className="mt-1 flex items-center justify-end gap-1">
            {item.swatches.map((hex, i) => (
              <span
                key={i}
                className="h-2.5 w-2.5 rounded-full border border-[var(--ps-border-strong)]"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Barra de LED fina iluminada na base inferior */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px]"
        style={{
          backgroundColor: item.accentColor,
          boxShadow: `0 0 8px ${item.accentColor}`,
        }}
      />
    </button>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-3 pt-4 text-[var(--ps-text)]">
      {/* Standardized Settings & Submenu Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {activeMenu !== 'hub' && (
            <button
              type="button"
              onClick={() => navigateMenu('hub')}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-xs font-extrabold text-[var(--ps-text)] transition-all active:scale-[0.98] hover:border-[var(--ps-accent)]"
            >
              <ArrowLeft className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Voltar</span>
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[11px] font-bold tracking-[0.16em] text-[var(--ps-accent)] uppercase">
              Configurações
            </p>
            <h1 className="font-['Barlow_Condensed'] text-lg font-black tracking-wide text-[var(--ps-text)] uppercase leading-tight sm:text-2xl">
              {activeMenu === 'hub' ? 'Central de Ajustes' : menuTitleMap[activeMenu]}
            </h1>
            <p className="text-xs text-[var(--ps-muted)] leading-snug sm:text-[13px]">
              {activeMenu === 'hub'
                ? rallyMode === 'regularidade'
                  ? 'Perfil, layouts do cockpit, calibração, alertas, temas visuais e GPS.'
                  : 'Modalidade, temas visuais, GPS, planilhas e ajustes do veículo.'
                : menuSubtitleMap[activeMenu]}
            </p>
          </div>
        </div>
      </div>

      {/* MENU HUB: Grade única uniforme 2 colunas automática conforme modalidade */}
      {activeMenu === 'hub' && (
        <div className="grid grid-cols-2 gap-2">
          {activeHubItems.map((item) => renderHubCard(item))}
        </div>
      )}

      {activeMenu === 'hub' && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 text-[13px] text-[var(--ps-muted)]">
          <div className="flex min-w-0 items-center gap-2">
            <Smartphone className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span className="truncate">
              ID do Aparelho:{' '}
              <strong className="font-mono text-sm font-extrabold tracking-wider text-[var(--ps-text)] tabular-nums select-all">
                {effectiveDeviceLicense.identity.deviceId}
              </strong>
            </span>
            <span className="hidden font-mono text-xs opacity-80 sm:inline">
              · {effectiveDeviceLicense.identity.appVersion}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void handleCopyDeviceId();
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
          >
            {copiedDeviceId ? (
              <>
                <Check className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                <span className="text-[var(--ps-emerald)]">Copiado</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copiar</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* SUBMENU: VELOCIDADE & GPS */}
      {activeMenu === 'velocity' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                Layout do Cockpit Ao Vivo
              </h2>
              <p className="text-xs text-[var(--ps-muted)]">
                Selecione o painel exibido durante a cronometragem de especiais e circuitos.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowVelLayoutPicker(true)}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3.5 py-3 text-left transition-colors hover:border-[var(--ps-accent)] active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="shrink-0">
                  <LayoutMiniSchematic
                    id={activeVelPreset.id}
                    accent={activeVelPreset.accentColor}
                  />
                </div>
                <div className="min-w-0">
                  <p className="font-['Barlow_Condensed'] text-base font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                    Layout Ativo no Cockpit
                  </p>
                  <p className="truncate font-mono text-[11px] font-bold text-[var(--ps-muted)]">
                    {activeVelPreset.code} · {activeVelPreset.shortName.toUpperCase()}
                  </p>
                </div>
              </div>

              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/15 px-2.5 py-1.5 font-mono text-[11px] font-extrabold text-[var(--ps-accent)] uppercase">
                <span>Alterar</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </button>
          </section>

          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                Receptor GPS &amp; Motor de Cronometragem
              </h2>
              <p className="text-xs text-[var(--ps-muted)]">
                Configure fonte GPS ou Simulador, detecção automática de pista, tolerância HDOP e acelerômetro IMU.
              </p>
            </div>

            <div className="space-y-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-[11px] font-extrabold tracking-wider text-[var(--ps-muted)] uppercase">
                    Fonte de Telemetria
                  </p>
                  <span className="font-mono text-[10px] font-bold text-[var(--ps-accent)] uppercase">
                    {velEngine.source === 'gps'
                      ? 'GPS Interno Ativo'
                      : velEngine.source === 'ble_gps'
                        ? 'Receptor BLE Ativo'
                        : `Simulador ${velEngine.simMultiplier}x Ativo`}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {/* Card 1: GPS Interno */}
                  <button
                    type="button"
                    onClick={() => updateVelEngine({ source: 'gps' })}
                    className={`flex min-h-[96px] flex-col justify-between rounded-xl border p-3.5 text-left transition-all active:scale-[0.98] ${
                      velEngine.source === 'gps'
                        ? 'border-[#EF233C] bg-[#EF233C]/12 shadow-[0_0_20px_rgba(239,35,60,0.22)]'
                        : 'border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-accent)]/60'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border ${
                          velEngine.source === 'gps'
                            ? 'border-[#EF233C]/60 bg-[#EF233C]/20 text-[#EF233C]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                        }`}
                      >
                        <Smartphone className="h-4.5 w-4.5" />
                      </span>
                      <span className="rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ps-text)]">
                        1Hz–5Hz
                      </span>
                    </div>
                    <div className="mt-2.5">
                      <p className="font-['Barlow_Condensed'] text-base font-black tracking-wide text-[var(--ps-text)] uppercase">
                        GPS Interno
                      </p>
                      <p className="text-[11px] text-[var(--ps-muted)]">
                        Antena nativa do celular
                      </p>
                    </div>
                  </button>

                  {/* Card 2: GPS Externo Bluetooth */}
                  <button
                    type="button"
                    onClick={() => updateVelEngine({ source: 'ble_gps' })}
                    className={`flex min-h-[96px] flex-col justify-between rounded-xl border p-3.5 text-left transition-all active:scale-[0.98] ${
                      velEngine.source === 'ble_gps'
                        ? 'border-[#EF233C] bg-[#EF233C]/12 shadow-[0_0_20px_rgba(239,35,60,0.22)]'
                        : 'border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-accent)]/60'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border ${
                          velEngine.source === 'ble_gps'
                            ? 'border-[#EF233C]/60 bg-[#EF233C]/20 text-[#EF233C]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                        }`}
                      >
                        <Bluetooth className="h-4.5 w-4.5" />
                      </span>
                      <span className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-sky-300">
                        10Hz / 25Hz
                      </span>
                    </div>
                    <div className="mt-2.5">
                      <p className="font-['Barlow_Condensed'] text-base font-black tracking-wide text-[var(--ps-text)] uppercase">
                        GPS Externo Bluetooth
                      </p>
                      <p className="text-[11px] text-[var(--ps-muted)]">
                        RaceBox · Dual · Garmin
                      </p>
                    </div>
                  </button>

                  {/* Card 3: Modo Simulador */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => updateVelEngine({ source: 'simulator' })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        updateVelEngine({ source: 'simulator' });
                      }
                    }}
                    className={`flex min-h-[96px] cursor-pointer flex-col justify-between rounded-xl border p-3.5 text-left transition-all ${
                      velEngine.source === 'simulator'
                        ? 'border-[#EF233C] bg-[#EF233C]/12 shadow-[0_0_20px_rgba(239,35,60,0.22)]'
                        : 'border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-accent)]/60'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border ${
                          velEngine.source === 'simulator'
                            ? 'border-[#EF233C]/60 bg-[#EF233C]/20 text-[#EF233C]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                        }`}
                      >
                        <Radio className="h-4.5 w-4.5" />
                      </span>
                      <div
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {([1, 2, 4] as const).map((x) => (
                          <button
                            key={x}
                            type="button"
                            onClick={() =>
                              updateVelEngine({ source: 'simulator', simMultiplier: x })
                            }
                            className={`min-h-[26px] rounded px-2 font-mono text-[10px] font-black transition-colors ${
                              velEngine.source === 'simulator' && velEngine.simMultiplier === x
                                ? 'bg-[#EF233C] text-white'
                                : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                            }`}
                          >
                            {x}x
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="mt-2.5">
                      <p className="font-['Barlow_Condensed'] text-base font-black tracking-wide text-[var(--ps-text)] uppercase">
                        Modo Simulador
                      </p>
                      <p className="text-[11px] text-[var(--ps-muted)]">
                        Teste em bancada ({velEngine.simMultiplier}x)
                      </p>
                    </div>
                  </div>
                </div>

                {velEngine.source === 'ble_gps' && (
                  <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                          <Satellite className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                          <span className="truncate">
                            {extGps.connected
                              ? `${extGps.deviceName || 'GPS BLE'} · ${extGps.protocol || 'Ativo'}`
                              : extGps.savedDevice
                              ? `Salvo: ${extGps.savedDevice.name}`
                              : 'RaceBox Mini / Mini S 25Hz · NMEA BLE (Garmin, Qstarz, Dual)'}
                          </span>
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                          {extGps.connected
                            ? `${extGps.measuredHz} Hz medidos${
                                extGps.satellites !== null ? ` · ${extGps.satellites} SAT` : ''
                              }${extGps.accuracyM !== null ? ` · ±${extGps.accuracyM}m` : ''}`
                            : 'Protocolos: RaceBox UBX Binary (25 Hz) e NMEA-0183 ($GPRMC/$GNRMC/$GPGGA)'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {extGps.connected ? (
                          <button
                            type="button"
                            onClick={() => void disconnectExternalGps()}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-red-500"
                          >
                            Desconectar
                          </button>
                        ) : (
                          <>
                            {extGps.savedDevice && (
                              <button
                                type="button"
                                disabled={extGps.connecting || extGps.scanning}
                                onClick={() => void reconnectSavedExternalGps()}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-sky-500/50 bg-[var(--ps-surface)] px-3 text-xs font-bold text-sky-400 disabled:opacity-50"
                              >
                                {extGps.connecting ? 'Conectando...' : 'Reconectar'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={extGps.scanning || extGps.connecting}
                              onClick={() => void scanAndConnectExternalGps()}
                              className="pitstop-btn-red inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold disabled:opacity-50"
                            >
                              <Bluetooth className="h-3.5 w-3.5" />
                              <span>{extGps.scanning ? 'Buscando...' : 'Parear GPS BLE'}</span>
                            </button>
                          </>
                        )}
                        {extGps.savedDevice && (
                          <button
                            type="button"
                            onClick={() => forgetSavedExternalGps()}
                            className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-xs text-[var(--ps-muted)] hover:text-red-400"
                            title="Esquecer receptor salvo"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {extGps.errorMsg && (
                      <p className="text-[11px] font-semibold text-[var(--ps-amber)]">
                        {extGps.errorMsg}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 transition-colors hover:border-[var(--ps-border-strong)]">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    Detecção Automática de Pista (GPS)
                  </p>
                  <p className="text-[11px] text-[var(--ps-muted)]">
                    Reconhece pistas salvas num raio de{' '}
                    {velEngine.autoDetectRadiusM >= 1000
                      ? `${(velEngine.autoDetectRadiusM / 1000).toFixed(1)} km`
                      : `${velEngine.autoDetectRadiusM} metros`}{' '}
                    da Largada.
                  </p>
                </div>
                <span className="relative inline-flex shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={velEngine.autoDetectTrack}
                    checked={velEngine.autoDetectTrack}
                    onChange={(e) => updateVelEngine({ autoDetectTrack: e.target.checked })}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-6 w-11 items-center rounded-full border p-[2px] transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ps-accent)] ${
                      velEngine.autoDetectTrack
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                        : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)]'
                    }`}
                  >
                    <span
                      className={`h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        velEngine.autoDetectTrack ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 transition-colors hover:border-[var(--ps-border-strong)]">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--ps-text)]">Auto-Snap Dinâmico (HDOP)</p>
                  <p className="text-[11px] text-[var(--ps-muted)]">
                    Expande o portal proporcionalmente à precisão horizontal do GPS.
                  </p>
                </div>
                <span className="relative inline-flex shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={velEngine.autoSnapHdop}
                    checked={velEngine.autoSnapHdop}
                    onChange={(e) => updateVelEngine({ autoSnapHdop: e.target.checked })}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-6 w-11 items-center rounded-full border p-[2px] transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ps-accent)] ${
                      velEngine.autoSnapHdop
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                        : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)]'
                    }`}
                  >
                    <span
                      className={`h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        velEngine.autoSnapHdop ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 transition-colors hover:border-[var(--ps-border-strong)]">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--ps-text)]">
                    Acelerômetro &amp; Força G (IMU)
                  </p>
                  <p className="text-[11px] text-[var(--ps-muted)]">
                    Combina sensores internos com variação cinemática de velocidade.
                  </p>
                </div>
                <span className="relative inline-flex shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={velEngine.useDeviceImu}
                    checked={velEngine.useDeviceImu}
                    onChange={(e) => updateVelEngine({ useDeviceImu: e.target.checked })}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-6 w-11 items-center rounded-full border p-[2px] transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ps-accent)] ${
                      velEngine.useDeviceImu
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                        : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)]'
                    }`}
                  >
                    <span
                      className={`h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        velEngine.useDeviceImu ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </span>
              </label>
            </div>
          </section>

          {showVelLayoutPicker && (
            <div
              className="fixed inset-0 z-[80] flex items-end justify-center bg-black/80 p-2 backdrop-blur-sm sm:items-center sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-label="Selecionar Layout do Cockpit Ao Vivo"
            >
              <div className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl">
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3">
                  <div className="min-w-0">
                    <h3 className="font-['Barlow_Condensed'] text-lg font-black tracking-wide uppercase sm:text-xl">
                      Layout do Cockpit Ao Vivo
                    </h3>
                    <p className="truncate text-[11px] text-[var(--ps-muted)]">
                      Toque em qualquer modelo para aplicar imediatamente (
                      {VELOCITY_COCKPIT_READY_PRESETS.length} layouts)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowVelLayoutPicker(false)}
                    aria-label="Fechar seletor de layouts"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-3 sm:p-4">
                  <div className="grid grid-cols-2 gap-2.5">
                    {VELOCITY_COCKPIT_READY_PRESETS.map((item) => {
                      const selected = activeVelLayoutId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            cockpitLayout.setLayoutId(item.id);
                            setShowVelLayoutPicker(false);
                          }}
                          aria-pressed={selected}
                          className={`group flex flex-col justify-between gap-2 rounded-xl border p-2.5 text-left transition-all ${
                            selected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-card)] ring-1 ring-[var(--ps-accent)]/50 shadow-md'
                              : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-border-strong)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <LayoutMiniSchematic id={item.id} accent={item.accentColor} />
                            <span
                              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                                selected
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                                  : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-transparent'
                              }`}
                            >
                              <Check className="h-3 w-3" strokeWidth={3} />
                            </span>
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                              <span className={selected ? 'text-[var(--ps-accent)]' : ''}>
                                {item.code}
                              </span>
                              <span>·</span>
                              <span className="truncate">{item.tag}</span>
                            </div>
                            <p className="mt-0.5 truncate font-['Barlow_Condensed'] text-sm font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                              {item.shortName}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: MODALIDADE DO RALLY */}
      {activeMenu === 'modality' && !hideModalityMenu && (
        <div className="space-y-3">
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Modalidade do Rally
                </h2>
                <p className="text-xs text-[var(--ps-muted)]">
                  Escolha a disciplina ativa. A aba correspondente na barra superior será atualizada imediatamente.
                </p>
              </div>
              <span className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card)] px-3 py-1.5 font-mono text-[11px] font-bold text-[var(--ps-accent)]">
                Ativa: {rallyMode === 'velocidade' ? 'Rally Velocidade' : 'Rally Regularidade'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                {
                  id: 'regularidade' as const,
                  title: 'Rally Regularidade',
                  tabLabel: 'Regul.',
                  description:
                    'Navegação por planilha (.NBP/.TXT), cálculos de TNAV/PMM, alertas de voz, hodômetro aferido e pareamento Droid Piloto.',
                  icon: Route,
                },
                {
                  id: 'velocidade' as const,
                  title: 'Rally Velocidade',
                  tabLabel: 'Veloc.',
                  description:
                    'Cronômetro de Especiais (SS), parciais ao vivo com Delta Time, Resultados, Datalogger de 3 voltas, mapa e GoPro BLE.',
                  icon: Flag,
                },
              ].map((option) => {
                const isSelected = rallyMode === option.id;
                const Icon = option.icon;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onSelectRallyMode?.(option.id)}
                    className={`group relative flex flex-col justify-between gap-3 overflow-hidden rounded-2xl border p-4 text-left transition-all active:scale-[0.99] ${
                      isSelected
                        ? 'border-[var(--ps-accent)] ring-1 ring-[var(--ps-accent)]/50 bg-[var(--ps-card)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-border-strong)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                            isSelected
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                          }`}
                        >
                          <Icon className="h-5 w-5" />
                        </span>
                        <div>
                          <p className="font-['Barlow_Condensed'] text-lg font-black tracking-wide text-[var(--ps-text)] uppercase leading-tight">
                            {option.title}
                          </p>
                          <p className="font-mono text-[10px] font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                            Aba no topo: {option.tabLabel}
                          </p>
                        </div>
                      </div>
                      {isSelected && (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-text)]">
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </span>
                      )}
                    </div>

                    <p className="text-xs leading-relaxed text-[var(--ps-muted)]">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* SUBMENU 0: TEMAS & VISUAL DO PAINEL */}
      {activeMenu === 'theme' && (
        <div className="space-y-3">
          <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Escolha o Tema do Cockpit ({APP_THEME_OPTIONS.length} Modelos)
                </h2>
                <p className="text-xs text-[var(--ps-muted)]">
                  {!ENABLE_SUBSCRIPTION_GATE
                    ? `Modo Dev ativo: todos os ${APP_THEME_OPTIONS.length} temas visuais estão 100% liberados (inclui escala de fonte integrada nos temas XL).`
                    : isPro
                      ? `Plano PRO ativo: todos os ${APP_THEME_OPTIONS.length} temas visuais desbloqueados offline e online.`
                      : `Plano FREE: temas iniciais liberados. Ative o Plano PRO para liberar todos os ${APP_THEME_OPTIONS.length} temas visuais.`}
                </p>
              </div>
              <span className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card)] px-3 py-1.5 font-mono text-[11px] font-bold text-[var(--ps-accent)]">
                Ativo: {activeThemeMeta.name}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {APP_THEME_OPTIONS.map((themeOpt) => {
                const isActive = settings.appTheme === themeOpt.id;
                const unlocked = isThemeUnlockedForPlan(themeOpt.id, isPro);
                const isThin = Boolean(themeOpt.thinTypography);
                return (
                  <button
                    key={themeOpt.id}
                    type="button"
                    onClick={() => {
                      if (!unlocked) {
                        openProUpgradeModal(
                          `Tema ${themeOpt.name}`,
                          'Ative o Plano PRO para usar todos os temas visuais disponíveis.'
                        );
                        return;
                      }
                      updateSettings({ appTheme: themeOpt.id });
                    }}
                    title={themeOpt.description}
                    className={`group relative flex flex-col justify-between gap-2 overflow-hidden rounded-xl border p-2.5 text-left transition-all active:scale-[0.98] ${
                      isActive
                        ? 'border-[var(--ps-accent)] ring-1 ring-[var(--ps-accent)]/50 bg-[var(--ps-card)]'
                        : unlocked
                          ? 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-border-strong)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] opacity-80 hover:border-amber-500/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate font-['Barlow_Condensed'] text-sm tracking-wide text-[var(--ps-text)] uppercase leading-tight sm:text-base ${
                            isThin ? 'font-medium' : 'font-black'
                          }`}
                        >
                          {themeOpt.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[8px] leading-none uppercase ${
                              isThin ? 'font-medium' : 'font-extrabold'
                            }`}
                            style={{
                              backgroundColor: themeOpt.accent,
                              color: themeOpt.darkAccentText ? '#090D16' : '#FFFFFF',
                            }}
                          >
                            {themeOpt.tag}
                          </span>
                        </div>
                      </div>
                      {isActive ? (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[var(--ps-accent-text)]">
                          <Check className="h-3 w-3 stroke-[3]" />
                        </span>
                      ) : !unlocked ? (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-500/45 bg-amber-500/15 px-1 py-0.5 font-mono text-[8px] font-black text-[var(--ps-amber)] uppercase">
                          <Crown className="h-2.5 w-2.5" />
                          <span>PRO</span>
                        </span>
                      ) : null}
                    </div>

                    {/* Mini Preview Compacto + Amostras */}
                    <div
                      className="w-full rounded-lg border p-1.5"
                      style={{
                        backgroundColor: themeOpt.bg,
                        borderColor: themeOpt.border,
                        color: themeOpt.text,
                      }}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div
                          className="rounded border px-1.5 py-1"
                          style={{
                            backgroundColor: themeOpt.surface,
                            borderColor: themeOpt.border,
                          }}
                        >
                          <div
                            className={`${themeOpt.fontClass} text-xs leading-none tabular-nums sm:text-sm ${
                              isThin ? 'font-medium' : 'font-black'
                            }`}
                          >
                            124{' '}
                            <span
                              className={`text-[8px] ${isThin ? 'font-normal' : 'font-bold'}`}
                              style={{ color: themeOpt.muted }}
                            >
                              km/h
                            </span>
                          </div>
                        </div>

                        <div
                          className="rounded border px-1.5 py-1 text-right"
                          style={{
                            backgroundColor: themeOpt.card,
                            borderColor: isThin ? themeOpt.border : themeOpt.accent,
                          }}
                        >
                          <div
                            className={`${themeOpt.fontClass} text-xs leading-none tabular-nums sm:text-sm ${
                              isThin ? 'font-medium' : 'font-black'
                            }`}
                            style={{ color: themeOpt.accent2 }}
                          >
                            -0.42s
                          </div>
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-1 pt-1" style={{ borderTop: `1px solid ${themeOpt.border}` }}>
                        <span
                          className={`truncate font-mono text-[8px] uppercase ${
                            isThin ? 'font-normal' : 'font-semibold'
                          }`}
                          style={{ color: themeOpt.muted }}
                        >
                          Paleta
                        </span>
                        <div className="flex items-center gap-1">
                          {[themeOpt.bg, themeOpt.surface, themeOpt.card, themeOpt.accent, themeOpt.accent2].map((hex, idx) => (
                            <span
                              key={idx}
                              className="h-2.5 w-2.5 rounded-full border border-black/25 ring-1 ring-white/20"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Barra LED inferior estilo FT */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px]"
                      style={{
                        backgroundColor: themeOpt.accent,
                        opacity: isActive ? 1 : 0.45,
                      }}
                    />
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* SUBMENU 1: PLANILHAS & LIVROS DE BORDO */}
      {activeMenu === 'roadbooks' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold text-[var(--ps-text)] uppercase">
                  Importar Prova / Planilha (.PITSTOP / .TPL / .NBP / .KMZ / .GPX)
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ps-muted)]">
                  Importe pacotes de prova (.pitstop) ou livros de bordo (.tpl, .nbp, .kmz, .kml, .gpx, .txt) para navegar offline.
                </p>
              </div>
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={loadingSample}
                className="pitstop-btn-metal inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold whitespace-nowrap shrink-0"
              >
                <FileText className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>{loadingSample ? 'Carregando...' : 'Testar com Modelo'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {IMPORT_FORMAT_OPTIONS.map((opt) => {
                const selected = importFormat === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setImportFormat(opt.id);
                      setRbError(null);
                    }}
                    className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-[var(--ps-accent)] bg-[#E10600]/15 text-[var(--ps-text)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:border-[var(--ps-border-strong)]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--ps-muted)]">{opt.hint}</div>
                    </div>
                    <span className="ml-3 font-mono text-[11px] font-bold text-[var(--ps-accent)] shrink-0">
                      {opt.ext}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-5 py-6 text-center transition-colors hover:border-[var(--ps-accent)] hover:bg-[#E10600]/5">
              <Upload className="h-7 w-7 text-[var(--ps-accent)]" />
              <span className="mt-2 text-sm font-bold text-[var(--ps-text)]">
                Selecionar Prova ou Planilha (.PITSTOP, .TPL, .NBP, .KMZ, .KML, .GPX)
              </span>
              <span className="mt-1 text-xs text-[var(--ps-muted)]">
                Suporta pacotes completos (.pitstop), tulipas (.tpl, .nbp) e trilhas geográficas (.kmz, .kml, .gpx) com distâncias, médias e tempos.
              </span>
              <input
                type="file"
                accept=".pitstop,.tpl,.nbp,.zip,.kml,.kmz,.gpx,.geojson,.txt,.csv,.xml,.json,.db,.sqlite,.sqlite3,application/zip,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleRoadbookFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </label>

            {rbError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-500/45 bg-red-500/12 p-3 text-xs font-semibold text-[var(--ps-danger)]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-danger)]" />
                <span>{rbError}</span>
              </div>
            )}

            {rbSuccess && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/12 p-3 text-xs font-semibold text-[var(--ps-emerald)]">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ps-emerald)]" />
                  <span>{rbSuccess}</span>
                </div>
                {onOpenNavigation && (
                  <button
                    type="button"
                    onClick={onOpenNavigation}
                    className="pitstop-btn-red inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold uppercase"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    <span>Ir para Regularidade</span>
                  </button>
                )}
              </div>
            )}

            {/* Diagnostic .NBP structure inspector */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs text-[var(--ps-muted)]">
                <FileSearch className="h-4 w-4 text-[var(--ps-muted)] shrink-0" />
                <span>Inspeção técnica do arquivo .NBP / .NBP.ZIP</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="pitstop-btn-metal inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold">
                  <FileSearch className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Inspecionar .NBP</span>
                  <input
                    type="file"
                    accept=".nbp,.zip,.kml,.kmz,.gpx,.geojson,.txt,.csv,.xml,.json,.db,.sqlite,.sqlite3,application/zip"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleInspectFileOnly(f);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                {fileStructureReport && (
                  <button
                    type="button"
                    onClick={() => setShowStructureReport((v) => !v)}
                    className="rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ps-text)]"
                  >
                    {showStructureReport ? 'Ocultar' : 'Ver Estrutura'}
                  </button>
                )}
              </div>
            </div>

            {showStructureReport && fileStructureReport && (
              <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-[var(--ps-accent)] uppercase">
                    Estrutura Detectada
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadDiagnosticTxt}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-muted)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Baixar .TXT</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyStructureReport}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-muted)]"
                    >
                      {copiedReport ? <Check className="h-3.5 w-3.5 text-[var(--ps-emerald)]" /> : <Copy className="h-3.5 w-3.5 text-[var(--ps-accent)]" />}
                      <span>{copiedReport ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
                <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-[var(--ps-muted)]">
                  {fileStructureReport}
                </pre>
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
            <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[var(--ps-accent)]" />
                <h3 className="font-['Barlow_Condensed'] text-lg font-bold text-[var(--ps-text)] uppercase">
                  Livros de Bordo Salvos ({savedRoadbooks.length})
                </h3>
              </div>
              <span className="text-[11px] text-[var(--ps-muted)]">Base offline</span>
            </div>

            {savedRoadbooks.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--ps-muted)]">
                Nenhuma planilha importada ainda. Envie um arquivo .NBP ou carregue o modelo acima.
              </div>
            ) : (
              <div className="divide-y divide-[var(--ps-border)]">
                {savedRoadbooks.map((item) => {
                  const itemKey = item.id ?? item.fileName;
                  const isActive = item.id === activeRoadbookId;
                  const hasGeoCoords =
                    (item.geoTracks && item.geoTracks.length > 0) ||
                    (item.geoWaypoints && item.geoWaypoints.length > 0) ||
                    item.tulipas.some((t) => t.lat !== 0 || t.lon !== 0);
                  const isMapOpen = previewMapRoadbookId === itemKey;

                  const mapLayers: MapPolylineLayer[] =
                    isMapOpen && item.geoTracks && item.geoTracks.length > 0
                      ? item.geoTracks.map((gt, gIdx) => ({
                          id: gt.id,
                          name: gt.name,
                          description: gt.description,
                          color: gt.color || DEFAULT_TRACK_PALETTE[gIdx % DEFAULT_TRACK_PALETTE.length],
                          trace: gt.coords.map((c, cIdx) => ({
                            lat: c.lat,
                            lon: c.lon,
                            speedKmh: 0,
                            accuracyM: 5,
                            headingDeg: null,
                            altitudeM: null,
                            timestampMs: cIdx * 1000,
                            distKm: 0,
                            stageElapsedMs: cIdx * 1000,
                          })),
                        }))
                      : [];

                  const fallbackTrace: VelocitySample[] =
                    isMapOpen && mapLayers.length === 0
                      ? item.tulipas
                          .filter((t) => t.lat !== 0 || t.lon !== 0)
                          .map((t, idx) => ({
                            lat: t.lat,
                            lon: t.lon,
                            speedKmh: t.avgSpeedKmh ?? 0,
                            accuracyM: 5,
                            headingDeg: t.cap,
                            altitudeM: null,
                            timestampMs: idx * 1000,
                            distKm: t.totalKm,
                            stageElapsedMs: idx * 1000,
                          }))
                      : [];

                  return (
                    <div
                      key={itemKey}
                      className={`px-4 py-3.5 ${isActive ? 'bg-[var(--ps-accent-soft)]' : ''}`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-['Barlow_Condensed'] text-lg font-bold text-[var(--ps-text)] truncate">
                              {item.eventName}
                            </span>
                            <span className="font-mono text-[10px] font-bold uppercase text-[var(--ps-accent)]">
                              {item.sourceFormat || 'TXT'}
                            </span>
                            {item.geoTracks && item.geoTracks.length > 1 && (
                              <span className="font-mono text-[10px] font-bold text-sky-400">
                                · {item.geoTracks.length} especiais
                              </span>
                            )}
                            {isActive && (
                              <span className="font-mono text-[10px] font-extrabold text-[var(--ps-emerald)] uppercase">
                                · Ativa
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                            <span>{item.tulipas.length} refs</span>
                            <span>{item.totalKm.toFixed(2)} km</span>
                            <span>
                              V:{item.countV} · D:{item.countD} · N:{item.countN}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {hasGeoCoords && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewMapRoadbookId((prev) => (prev === itemKey ? null : itemKey))
                              }
                              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-bold ${
                                isMapOpen
                                  ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                                  : 'border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                              }`}
                            >
                              <MapPin className="h-3.5 w-3.5 text-sky-400" />
                              <span>{isMapOpen ? 'Ocultar Mapa' : 'Ver Mapa'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleActivateRoadbook(item, true)}
                            className="pitstop-btn-red inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-extrabold tracking-wide uppercase"
                          >
                            <Navigation className="h-3.5 w-3.5" />
                            <span>{isActive ? 'Navegar' : 'Trocar e Navegar'}</span>
                          </button>
                          {item.id && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSaved(item.id!)}
                              title="Remover da base interna"
                              className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:border-[var(--ps-accent)] hover:text-[#FF2A2A]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isMapOpen && hasGeoCoords && (
                        <div className="mt-3 space-y-2">
                          {item.geoTracks && item.geoTracks.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              {item.geoTracks.map((gt, gIdx) => (
                                <span
                                  key={gt.id}
                                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-2 py-0.5 text-[var(--ps-text)]"
                                >
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{
                                      backgroundColor:
                                        gt.color ||
                                        DEFAULT_TRACK_PALETTE[gIdx % DEFAULT_TRACK_PALETTE.length],
                                    }}
                                  />
                                  <span className="font-semibold">{gt.name}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          <VelocityMapboxView
                            trackId={`rb-map-${itemKey}`}
                            editableTrace={fallbackTrace}
                            multiTraces={mapLayers.length > 0 ? mapLayers : undefined}
                            waypoints={item.geoWaypoints}
                            orderedTraps={[]}
                            postEditIdx={0}
                            currentPos={null}
                            containerClassName="relative h-64 w-full overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[#000000] sm:h-72"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUBMENU 2: PAREAMENTO NAVEGADOR <-> PILOTO (MESTRE -> ESCRAVO) */}
      {activeMenu === 'pairing' && (
        <div className="space-y-3">
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase sm:text-xl">
                  Droid Piloto · Mestre → Escravo
                </h2>
                <p className="text-[11px] text-[var(--ps-muted)]">
                  Navegador (Mestre) envia hodômetro, PMM, TNAV e alertas para 1 ou 2+ celulares Piloto.
                </p>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 py-1.5 text-xs font-bold text-[var(--ps-text)]">
                <input
                  type="checkbox"
                  checked={settings.pairing.enabled}
                  onChange={(e) =>
                    updateSettings({
                      pairing: { ...settings.pairing, enabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 accent-[var(--ps-accent)]"
                />
                <span>{settings.pairing.enabled ? 'Ativo' : 'Desligado'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <span className="block text-[10px] font-semibold text-[var(--ps-muted)] uppercase">
                  Papel do Aparelho
                </span>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({ pairing: { ...settings.pairing, role: 'navigator' } })
                    }
                    className={`min-h-[36px] rounded-md text-xs font-bold whitespace-nowrap ${
                      settings.pairing.role === 'navigator'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'text-[var(--ps-muted)]'
                    }`}
                  >
                    Navegador
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({ pairing: { ...settings.pairing, role: 'pilot' } })
                    }
                    className={`min-h-[36px] rounded-md text-xs font-bold whitespace-nowrap ${
                      settings.pairing.role === 'pilot'
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'text-[var(--ps-muted)]'
                    }`}
                  >
                    Piloto
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="pairing-room-code"
                  className="block text-[10px] font-semibold text-[var(--ps-muted)] uppercase"
                >
                  Código da Sala &amp; PIN
                </label>
                <div className="mt-1 flex gap-1.5">
                  <input
                    id="pairing-room-code"
                    type="text"
                    value={settings.pairing.roomCode}
                    onChange={(e) =>
                      updateSettings({
                        pairing: {
                          ...settings.pairing,
                          roomCode: normalizeRoomCode(e.target.value),
                        },
                      })
                    }
                    placeholder="PS-4821"
                    className="w-24 sm:w-28 min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 font-mono text-sm font-black tracking-wider text-[var(--ps-text)] uppercase focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                  <input
                    id="pairing-room-pin"
                    type="text"
                    aria-label="PIN de segurança da sala"
                    value={settings.pairing.roomPin || ''}
                    onChange={(e) =>
                      updateSettings({
                        pairing: {
                          ...settings.pairing,
                          roomPin: normalizeRoomPin(e.target.value),
                        },
                      })
                    }
                    placeholder="PIN"
                    className="flex-1 min-w-[74px] min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 font-mono text-sm font-black tracking-wider text-[var(--ps-emerald)] uppercase focus:border-[var(--ps-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({
                        pairing: {
                          ...settings.pairing,
                          roomCode: generatePairingRoomCode(),
                          roomPin: generatePairingRoomPin(),
                        },
                      })
                    }
                    className="pitstop-btn-metal min-h-[38px] rounded-lg px-2.5 text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    Gerar
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3 py-2 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--ps-muted)]">Status</span>
                  <span
                    className={`font-mono font-bold ${
                      !settings.pairing.enabled
                        ? 'text-[var(--ps-muted)]'
                        : pairingPresence.status === 'connected'
                          ? 'text-[var(--ps-emerald)]'
                          : pairingPresence.status === 'connecting'
                            ? 'text-[var(--ps-amber)]'
                            : 'text-[var(--ps-danger)]'
                    }`}
                  >
                    {!settings.pairing.enabled
                      ? 'Off'
                      : pairingPresence.status === 'connected'
                        ? pairingPresence.transport === 'bt_spp'
                          ? 'BT SPP'
                          : pairingPresence.transport === 'local'
                            ? 'Local'
                            : 'Wi-Fi WS'
                        : pairingPresence.status === 'connecting'
                          ? 'Conectando...'
                          : 'Aguardando'}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                  Mestre: {pairingPresence.navigators} · Pilotos: {pairingPresence.pilots}
                </div>
              </div>
            </div>

            {/* Transport Selector + Quick Pilot Launcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-3">
              <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1 text-[11px] font-bold">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'bluetooth_spp', label: 'BT Clássico' },
                    { id: 'wifi_ws', label: 'Wi-Fi / Web' },
                  ] as { id: PairingTransportMode; label: string }[]
                ).map((modeOpt) => (
                  <button
                    key={modeOpt.id}
                    type="button"
                    onClick={() =>
                      updateSettings({
                        pairing: { ...settings.pairing, transportMode: modeOpt.id },
                      })
                    }
                    className={`min-h-[34px] rounded-md px-2.5 transition-colors whitespace-nowrap ${
                      settings.pairing.transportMode === modeOpt.id
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {modeOpt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => playPairingBell()}
                  className="pitstop-btn-metal inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold whitespace-nowrap"
                >
                  <Bell className="h-3.5 w-3.5 text-[var(--ps-amber)]" />
                  <span>Testar Sinetinha</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyPilotLink}
                  className="pitstop-btn-metal inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold whitespace-nowrap"
                >
                  {copiedPilotLink ? (
                    <Check className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5 text-sky-500" />
                  )}
                  <span>{copiedPilotLink ? 'Copiado!' : 'Copiar Link Piloto'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenPilotDisplay}
                  className="pitstop-btn-red inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Abrir Visor Droid Piloto</span>
                </button>
              </div>
            </div>

            {/* Bluetooth Pairing Picker (Native SPP Multi-Pilot + Wake Lock) */}
            <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--ps-border)] pt-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Bluetooth className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span className="text-xs font-bold text-[var(--ps-text)] uppercase">
                      {isNativeBluetoothSppAvailable()
                        ? 'Pilotos Bluetooth (SPP)'
                        : 'Bluetooth / Wi-Fi'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={loadingBtList}
                    onClick={handleSelectBluetoothDevice}
                    className="pitstop-btn-metal rounded-lg px-2.5 py-1 text-xs font-bold whitespace-nowrap"
                  >
                    {loadingBtList ? 'Buscando...' : 'Listar Pareados'}
                  </button>
                </div>

                {bondedBtList.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {bondedBtList.map((dev) => {
                      const selected = (settings.pairing.bluetoothDevices || []).some(
                        (d) => d.address === dev.address
                      );
                      return (
                        <button
                          key={dev.address}
                          type="button"
                          onClick={() => handleToggleBondedBtDevice(dev)}
                          className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-bold transition-colors ${
                            selected
                              ? 'border-emerald-500/60 bg-emerald-500/15 text-[var(--ps-emerald)]'
                              : 'border-[var(--ps-border-strong)] bg-[var(--ps-surface)] text-[var(--ps-muted)]'
                          }`}
                        >
                          {selected ? '✓ ' : '+ '}
                          {dev.name}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="font-mono text-[11px] text-[var(--ps-muted)]">
                    {(settings.pairing.bluetoothDevices || []).length > 0
                      ? `Alvos: ${settings.pairing.bluetoothDevices.map((d) => d.name).join(', ')}`
                      : settings.pairing.bluetoothDeviceName
                        ? `Selecionado: ${settings.pairing.bluetoothDeviceName}`
                        : 'Nenhum aparelho Bluetooth selecionado'}
                  </p>
                )}

                {btStatusMsg && <p className="text-[11px] text-[var(--ps-amber)]">{btStatusMsg}</p>}
              </div>

              <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Smartphone className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span className="text-xs font-bold text-[var(--ps-text)] uppercase">
                      Tela Sempre Ativa
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleWakeLock}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      wakeLockActive ? 'bg-emerald-600 text-[#FFFFFF]' : 'pitstop-btn-metal'
                    }`}
                  >
                    {wakeLockActive ? 'Ativa' : 'Manter Acesa'}
                  </button>
                </div>
                <p className="text-[11px] text-[var(--ps-muted)]">
                  Impede que o painel do Piloto ou Navegador apague durante a prova.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3 py-2 text-[11px] text-[var(--ps-muted)]">
              <Wifi className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>
                No APK Android, <strong className="text-[var(--ps-text)]">Bluetooth Clássico SPP</strong> conecta direto 1 ou 2 Pilotos sem internet; no navegador use Hotspot Wi-Fi + mesma Sala.
              </span>
            </div>
          </section>
        </div>
      )}

      {/* SUBMENU 3: TELA DO PILOTO (PERSONALIZAÇÃO REGULARIDADE + COCKPIT VELOCIDADE APENAS NO MODO VELOCIDADE) */}
      {activeMenu === 'pilot' && (
        <div className="space-y-4">
          {rallyMode !== 'regularidade' && (
            <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                    Cockpit Ao Vivo · Aba Velocidade (13 Modelos + Customizado)
                  </h2>
                  <p className="text-xs text-[var(--ps-muted)]">
                    Escolha um dos 13 layouts prontos ou monte o seu painel com ordem, tamanho P/M/G e widgets ativos.
                  </p>
                </div>
              </div>
              <VelocityCockpitLayoutEditor />
            </section>
          )}

          {rallyMode === 'regularidade' && (
            <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                    Layouts do Cockpit (Regularidade)
                  </h2>
                  <p className="text-xs text-[var(--ps-muted)]">
                    Selecione o perfil de layout usado em tela cheia na prova (ajuste fino direto no menu do cockpit).
                  </p>
                </div>
                {onOpenNavigation && (
                  <button
                    type="button"
                    onClick={onOpenNavigation}
                    className="pitstop-btn-metal rounded-lg px-3 py-1.5 text-xs font-extrabold uppercase"
                  >
                    Abrir Cockpit
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {regLayoutsStore.profiles.map((profile) => {
                  const isCurrent = regLayoutsStore.activeProfileId === profile.id;
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      onClick={() => {
                        const nextStore: RegularityLayoutsStore = {
                          ...regLayoutsStore,
                          activeProfileId: profile.id,
                        };
                        setRegLayoutsStore(nextStore);
                        saveRegularityLayoutsStore(nextStore);
                      }}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                        isCurrent
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12'
                          : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] hover:border-[var(--ps-border-strong)]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase text-[var(--ps-text)]">
                          {profile.name}
                        </span>
                        {isCurrent && (
                          <span className="rounded bg-[var(--ps-accent)] px-1.5 py-0.5 font-mono text-[9px] font-black text-[var(--ps-accent-text)] uppercase">
                            Ativo
                          </span>
                        )}
                      </div>
                      {profile.description && (
                        <span className="text-[11px] text-[var(--ps-muted)] leading-snug">
                          {profile.description}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Campos Visíveis na Tela do Piloto (Regularidade)
                </h2>
                <p className="text-xs text-[var(--ps-muted)]">
                  Escolha exatamente o que aparece para o piloto na aba Regularidade &gt; Piloto.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateSettings({ pilotDisplay: getDefaultPilotDisplay() })}
                  className="rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 py-1.5 text-xs font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                >
                  Completo
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({
                      pilotDisplay: {
                        showDistance: true,
                        showOdometer: false,
                        showSpeed: true,
                        showTargetSpeed: true,
                        showTnav: true,
                        showColorBar: true,
                        showDeltaMeters: false,
                        showClock: false,
                        showDesenho: true,
                        showCap: false,
                        showObs: true,
                      },
                    })
                  }
                  className="rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 py-1.5 text-xs font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                >
                  Essencial Piloto
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({
                      pilotDisplay: {
                        showDistance: false,
                        showOdometer: false,
                        showSpeed: true,
                        showTargetSpeed: true,
                        showTnav: true,
                        showColorBar: true,
                        showDeltaMeters: false,
                        showClock: false,
                        showDesenho: false,
                        showCap: false,
                        showObs: false,
                      },
                    })
                  }
                  className="rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 py-1.5 text-xs font-bold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                >
                  Minimalista (Vel/Média/TNAV)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
              {([
                { key: 'showSpeed', label: 'Velocidade Atual (km/h)' },
                { key: 'showTargetSpeed', label: 'Média Ideal (PMM)' },
                { key: 'showTnav', label: 'TNAV (Adiantado / Atrasado)' },
                { key: 'showColorBar', label: 'Barra de Cores (Verde/Cinza/Verm.)' },
                { key: 'showDistance', label: 'Distância Regressiva (m/km)' },
                { key: 'showOdometer', label: 'Hodômetro Total' },
                { key: 'showDeltaMeters', label: 'Diferença em Metros (+/- m)' },
                { key: 'showClock', label: 'Hora Oficial' },
                { key: 'showDesenho', label: 'Desenho da Tulipa (Quadrado)' },
                { key: 'showCap', label: 'CAP° / Número do Trecho' },
                { key: 'showObs', label: 'Observação (Retângulo + Texto)' },
              ] as const).map((item) => (
                <label
                  key={item.key}
                  className="flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3.5 py-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-border-strong)]"
                >
                  <input
                    type="checkbox"
                    checked={settings.pilotDisplay[item.key]}
                    onChange={(e) =>
                      updateSettings({
                        pilotDisplay: {
                          ...settings.pilotDisplay,
                          [item.key]: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 accent-[var(--ps-accent)]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* SUBMENU 4: AFERIÇÃO DO HODÔMETRO & W FINO */}
      {activeMenu === 'calibration' && (
        <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                Aferição do Hodômetro, W Fino &amp; Pista de Calibração
              </h2>
              <p className="mt-1 text-xs text-[var(--ps-muted)]">
                <strong className="text-[var(--ps-text)]">W maior</strong> → odômetro marca mais distância ·{' '}
                <strong className="text-[var(--ps-text)]">W menor</strong> → odômetro marca menos distância.
              </p>
            </div>

            <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => updateSettings({ sensorMode: 'gps' })}
                className={`rounded-md px-3 py-1.5 font-semibold whitespace-nowrap shrink-0 ${
                  settings.sensorMode === 'gps'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                    : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                GPS (CAL%)
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ sensorMode: 'blue' })}
                className={`rounded-md px-3 py-1.5 font-semibold whitespace-nowrap shrink-0 ${
                  settings.sensorMode === 'blue'
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                    : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                Sensor Blue (W)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-7 grid grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2">
              <button
                type="button"
                onClick={() => handleAdjustCalPct(-1)}
                className="min-h-[44px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 font-mono text-xs font-extrabold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                -1%
              </button>
              <button
                type="button"
                onClick={() => handleAdjustCalPct(-0.1)}
                className="min-h-[44px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3.5 font-mono text-base font-black text-[var(--ps-text)]"
              >
                −
              </button>

              {editingW ? (
                <input
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  value={wInputText}
                  onChange={(e) => setWInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCommitWEditor();
                    if (e.key === 'Escape') setEditingW(false);
                  }}
                  onBlur={handleCommitWEditor}
                  className="w-full min-h-[44px] rounded-lg border border-[var(--ps-accent)] bg-[var(--ps-card-deep)] px-2 text-center font-mono text-base font-black text-[var(--ps-text)] focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={handleOpenWEditor}
                  className="flex min-h-[44px] flex-col items-center justify-center rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2 hover:border-[var(--ps-accent)]"
                >
                  <span className="font-mono text-lg font-black text-[var(--ps-text)] tabular-nums">
                    {settings.sensorMode === 'blue'
                      ? `W ${activeW}`
                      : `${settings.calibrationPct.toFixed(2)}%`}
                  </span>
                  <span className="text-[9px] font-semibold tracking-wider text-[var(--ps-muted)] uppercase">
                    Toque para digitar
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleAdjustCalPct(0.1)}
                className="min-h-[44px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3.5 font-mono text-base font-black text-[var(--ps-text)]"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => handleAdjustCalPct(1)}
                className="min-h-[44px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 font-mono text-xs font-extrabold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                +1%
              </button>
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
              <label htmlFor="w-base-cfg" className="text-xs font-semibold text-[var(--ps-muted)] whitespace-nowrap">
                W Base (100%):
              </label>
              <input
                id="w-base-cfg"
                type="number"
                min={500}
                max={99999}
                value={settings.wBaseValue}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 500) updateSettings({ wBaseValue: v });
                }}
                className="w-24 min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 font-mono text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => updateSettings({ calibrationPct: 100 })}
                className="ml-auto inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] px-3 text-xs font-semibold text-[var(--ps-muted)] hover:text-[var(--ps-text)] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Zerar 100%</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold tracking-wider text-[var(--ps-muted)] uppercase">
                Passagens em Pista de Aferição (Passagem 1 / 2 / 3)
              </span>
              {settings.wPasses.length > 0 && (
                <button
                  type="button"
                  onClick={() => updateSettings({ wPasses: [] })}
                  className="text-[11px] font-semibold text-[#FF2A2A] hover:underline"
                >
                  Limpar passagens
                </button>
              )}
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="number"
                inputMode="decimal"
                placeholder="Distância oficial (m) ex: 1000"
                value={passOfficialM}
                onChange={(e) => setPassOfficialM(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-xs text-[var(--ps-text)] placeholder:text-zinc-500 focus:border-[var(--ps-accent)] focus:outline-none"
              />
              <input
                type="number"
                inputMode="decimal"
                placeholder="Medida no hodômetro (m) ex: 992"
                value={passMeasuredM}
                onChange={(e) => setPassMeasuredM(e.target.value)}
                className="min-h-[42px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-xs text-[var(--ps-text)] placeholder:text-zinc-500 focus:border-[var(--ps-accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCalibrationPass}
                className="pitstop-btn-metal min-h-[42px] rounded-lg px-3 text-xs font-bold whitespace-nowrap"
              >
                + Registrar Passagem ({Math.min(3, settings.wPasses.length + 1)}/3)
              </button>
            </div>

            {settings.wPasses.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ps-border)] pt-3">
                <div className="flex flex-wrap gap-2">
                  {settings.wPasses.map((p, idx) => (
                    <span
                      key={p.id}
                      className="rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--ps-muted)]"
                    >
                      P{idx + 1}: {p.measuredM}m / {p.officialM}m →{' '}
                      <strong className="text-[var(--ps-text)]">W {p.suggestedW}</strong>
                    </span>
                  ))}
                </div>
                {averageCalibrationSuggestion && (
                  <button
                    type="button"
                    onClick={handleApplyAverageW}
                    className="pitstop-btn-red inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-extrabold whitespace-nowrap shrink-0"
                  >
                    <span>
                      Aplicar Média W {averageCalibrationSuggestion.avgW} ({averageCalibrationSuggestion.avgPct.toFixed(2)}% · Erro{' '}
                      {averageCalibrationSuggestion.errorMPerKm >= 0 ? '+' : ''}
                      {averageCalibrationSuggestion.errorMPerKm.toFixed(1)} m/km)
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* SUBMENU 5: ALERTAS, ROAD BOOK & ATALHOS */}
      {activeMenu === 'alerts' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-[var(--ps-accent)]" />
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Alertas &amp; Voz Offline (pt-BR)
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await unlockAudioAndVoice();
                    playStartCountdownBeep(false);
                    window.setTimeout(() => playStartCountdownBeep(false), 450);
                    window.setTimeout(() => playStartCountdownBeep(true), 900);
                    setVoiceTestStatus('Bipes de largada disparados (5s → Vai!).');
                  }}
                  className="min-h-[36px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--ps-text)] whitespace-nowrap hover:border-[var(--ps-accent)]"
                >
                  Testar Bipe Largada
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await testAlertSound(settings.alertStyle, {
                      rate: settings.voiceRate,
                      testText: settings.voiceTestText,
                    });
                    const diag = await getVoiceEngineDiagnostic();
                    setVoiceDiag(diag);
                    setVoiceTestStatus(
                      ok
                        ? `Disparado via ${diag.engineLabel}`
                        : 'Falha ao falar — verifique o volume de mídia do aparelho.'
                    );
                  }}
                  className="pitstop-btn-metal min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-bold whitespace-nowrap"
                >
                  Testar Voz Agora
                </button>
              </div>
            </div>

            {voiceDiag && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3 py-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      voiceDiag.engineKind === 'capacitor_android_tts'
                        ? 'bg-emerald-400'
                        : voiceDiag.engineKind === 'web_speech'
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                    }`}
                  />
                  <span className="font-bold text-[var(--ps-text)]">{voiceDiag.engineLabel}</span>
                  {voiceDiag.selectedVoiceName && (
                    <span className="text-[var(--ps-muted)] truncate max-w-[180px]">
                      · {voiceDiag.selectedVoiceName}
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10px] font-bold text-emerald-400 uppercase">
                  {voiceDiag.ptBrSupported ? 'pt-BR Ativo' : 'Modo Bipe'}
                </span>
              </div>
            )}

            {voiceTestStatus && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-semibold text-emerald-300">
                {voiceTestStatus}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([
                { id: 'voice', label: 'Voz pt-BR' },
                { id: 'beep_short', label: 'Bipe Curto' },
                { id: 'beep_long', label: 'Bipe Longo' },
                { id: 'vibration', label: 'Vibração' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateSettings({ alertStyle: opt.id, voiceEnabled: true })}
                  className={`min-h-[38px] rounded-lg text-xs font-bold whitespace-nowrap ${
                    settings.alertStyle === opt.id
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ps-muted)]">
                  <label htmlFor="cfg-voice-rate">Velocidade da Voz</label>
                  <span className="font-mono font-bold text-[var(--ps-text)]">
                    {settings.voiceRate.toFixed(2)}x
                  </span>
                </div>
                <input
                  id="cfg-voice-rate"
                  type="range"
                  min={0.8}
                  max={2.0}
                  step={0.05}
                  value={settings.voiceRate}
                  onChange={(e) =>
                    updateSettings({ voiceRate: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-[var(--ps-accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor="cfg-voice-test-text"
                  className="block text-[11px] font-semibold text-[var(--ps-muted)]"
                >
                  Frase de Teste
                </label>
                <input
                  id="cfg-voice-test-text"
                  type="text"
                  value={settings.voiceTestText}
                  onChange={(e) => updateSettings({ voiceTestText: e.target.value })}
                  placeholder="Ex.: Em 50 metros, curva à esquerda..."
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="cfg-cantada-dist"
                  className="block text-[11px] font-semibold text-[var(--ps-muted)]"
                >
                  Distâncias / Gatilhos
                </label>
                <input
                  id="cfg-cantada-dist"
                  type="text"
                  value={thresholdsInput}
                  onChange={(e) => setThresholdsInput(e.target.value)}
                  onBlur={() => handleCommitThresholds(thresholdsInput)}
                  placeholder="100, 50, 20"
                  className="mt-1 w-full min-h-[40px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 font-mono text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-[11px] font-semibold text-[var(--ps-muted)]">Unidade</span>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1">
                  <button
                    type="button"
                    onClick={() => updateSettings({ voiceUnit: 'meters' })}
                    className={`min-h-[32px] rounded-md text-xs font-bold ${
                      settings.voiceUnit === 'meters' ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]' : 'text-[var(--ps-muted)]'
                    }`}
                  >
                    Metros
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ voiceUnit: 'seconds' })}
                    className={`min-h-[32px] rounded-md text-xs font-bold ${
                      settings.voiceUnit === 'seconds' ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]' : 'text-[var(--ps-muted)]'
                    }`}
                  >
                    Segundos
                  </button>
                </div>
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--ps-text)]">
              <input
                type="checkbox"
                checked={settings.voiceEnabled}
                onChange={(e) => updateSettings({ voiceEnabled: e.target.checked })}
                className="h-4 w-4 accent-[var(--ps-accent)]"
              />
              <span>Ativar sistema de alertas e voz durante a prova</span>
            </label>

            <div className="space-y-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5">
              <div className="text-[10px] font-black uppercase tracking-wider text-[var(--ps-muted)]">
                Gatilhos Individuais de Voz &amp; Bipes
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {([
                  { key: 'proximityCountdown', label: 'Contagem regressiva de distância (100m, 50m, 20m)' },
                  { key: 'startCountdownBeeps', label: 'Bipes & contagem de largada (5, 4, 3, 2, 1, Vai!)' },
                  { key: 'speedChange', label: 'Anunciar troca de média horária (PMM)' },
                  { key: 'resetAndNeutral', label: 'Zerar odômetro, aferição e entrada de neutro' },
                  { key: 'readObservation', label: 'Ler observação (notas da tulipa) a 50m' },
                ] as const).map((trig) => (
                  <label
                    key={trig.key}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[11px] text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
                  >
                    <input
                      type="checkbox"
                      checked={settings.voiceTriggers[trig.key]}
                      onChange={(e) =>
                        updateSettings({
                          voiceTriggers: {
                            ...settings.voiceTriggers,
                            [trig.key]: e.target.checked,
                          },
                        })
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-[var(--ps-accent)]"
                    />
                    <span className="leading-tight">{trig.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-[var(--ps-accent)]" />
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Teclas de Atalho / Controle Bluetooth
                </h2>
              </div>
              <button
                type="button"
                onClick={() => updateSettings({ shortcuts: getDefaultShortcuts() })}
                className="text-[11px] font-semibold text-[var(--ps-muted)] hover:text-[var(--ps-text)]"
              >
                Padrão
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {([
                { key: 'syncHere', label: 'Zerar / OK Lap' },
                { key: 'toggleRun', label: 'Iniciar / Pausar' },
                { key: 'odoPlus', label: 'Hodômetro +Passo' },
                { key: 'odoMinus', label: 'Hodômetro -Passo' },
                { key: 'nextTulipa', label: 'Próxima Tulipa' },
                { key: 'prevTulipa', label: 'Tulipa Anterior' },
              ] as const).map((item) => {
                const isCap = capturingShortcut === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setCapturingShortcut(isCap ? null : item.key)}
                    className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors ${
                      isCap
                        ? 'border-[var(--ps-accent)] bg-[#E10600]/15'
                        : 'border-[var(--ps-border)] bg-[var(--ps-card-deep)] hover:border-zinc-600'
                    }`}
                  >
                    <span className="text-[10px] font-semibold text-[var(--ps-muted)] uppercase">
                      {item.label}
                    </span>
                    <span className="mt-0.5 font-mono text-xs font-bold text-[var(--ps-text)]">
                      {isCap ? 'Pressione uma tecla...' : formatKeyLabel(settings.shortcuts[item.key])}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3 lg:col-span-2">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[var(--ps-accent)]" />
              <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                Exibição do Road Book Digital
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateSettings({ activeRowLine: 1 })}
                className={`min-h-[38px] rounded-lg text-xs font-bold ${
                  settings.activeRowLine === 1
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                }`}
              >
                Ref. da Vez: Linha 1 (Topo)
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ activeRowLine: 2 })}
                className={`min-h-[38px] rounded-lg text-xs font-bold ${
                  settings.activeRowLine === 2
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                }`}
              >
                Ref. da Vez: Linha 2
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--ps-muted)]">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={settings.reducePassedRow}
                  onChange={(e) => updateSettings({ reducePassedRow: e.target.checked })}
                  className="h-4 w-4 accent-[var(--ps-accent)]"
                />
                <span>Reduzir passada</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={settings.showPassedTick}
                  onChange={(e) => updateSettings({ showPassedTick: e.target.checked })}
                  className="h-4 w-4 accent-[var(--ps-accent)]"
                />
                <span>✓ Verde na passada</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs font-semibold text-[var(--ps-muted)]">Tema da Referência:</span>
              <div className="flex gap-1.5">
                {([
                  { id: 'yellow', label: 'Amarelo' },
                  { id: 'blue', label: 'Azul' },
                  { id: 'green', label: 'Verde' },
                ] as { id: HighlightTheme; label: string }[]).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updateSettings({ highlightTheme: t.id })}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      settings.highlightTheme === t.id
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--ps-muted)]">
                <span>Troca Antecipada</span>
                <span className="font-mono text-[var(--ps-text)]">{settings.transitionAdvanceM} m</span>
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                {[0, 5, 10, 20].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => updateSettings({ transitionAdvanceM: m })}
                    className={`min-h-[34px] rounded-lg font-mono text-xs font-bold ${
                      settings.transitionAdvanceM === m
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)]'
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBMENU: AJUSTE DE HORA (MANUAL OU AUTOMÁTICA) */}
      {activeMenu === 'clock' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Hora Oficial da Prova
                </h2>
                <p className="text-xs text-[var(--ps-muted)]">
                  Escolha entre sincronização automática (GPS / Rede) ou ajuste manual até o segundo para alinhar com a cronometragem.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1 text-xs">
                <button
                  type="button"
                  onClick={handleSyncGpsClock}
                  className={`min-h-[36px] rounded-md px-3 font-bold ${
                    clockMode === 'auto' ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]' : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  Automática (GPS)
                </button>
                <button
                  type="button"
                  onClick={() => setClockMode('manual')}
                  className={`min-h-[36px] rounded-md px-3 font-bold ${
                    clockMode === 'manual' ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]' : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  Manual
                </button>
              </div>
            </div>

            {/* Live Big Clock Preview */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-5 text-center">
              <p className="font-mono text-[11px] font-bold tracking-widest text-[var(--ps-accent)] uppercase">
                {clockMode === 'auto' && settings.clockOffsetMs === 0
                  ? 'RELÓGIO AUTOMÁTICO ATIVO'
                  : `MODO ${clockMode === 'auto' ? 'GPS' : 'MANUAL'} · DESVIO ${settings.clockOffsetMs >= 0 ? '+' : ''}${(settings.clockOffsetMs / 1000).toFixed(1)}s`}
              </p>
              <div className="mt-1 font-mono text-4xl font-black tracking-tight text-[var(--ps-text)] tabular-nums sm:text-5xl">
                {formatClockOnly(nowMs + settings.clockOffsetMs)}
              </div>
            </div>

            {clockMode === 'auto' ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-4">
                <div className="text-xs text-[var(--ps-muted)]">
                  <strong className="text-[var(--ps-text)] block">Sincronização Automática</strong>
                  Usa o timestamp preciso do satélite GPS ou do relógio oficial do aparelho.
                </div>
                <button
                  type="button"
                  onClick={handleSyncGpsClock}
                  className="pitstop-btn-red min-h-[40px] rounded-lg px-4 text-xs font-extrabold uppercase"
                >
                  Sincronizar Agora
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-4 space-y-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[160px]">
                    <label
                      htmlFor="manual-clock-input"
                      className="block text-[11px] font-bold text-[var(--ps-muted)] uppercase"
                    >
                      Digitar Hora Manual (HH:MM:SS)
                    </label>
                    <input
                      id="manual-clock-input"
                      type="text"
                      value={manualTimeInput}
                      onChange={(e) => setManualTimeInput(e.target.value)}
                      placeholder="14:30:00"
                      className="mt-1 w-full min-h-[42px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 font-mono text-base font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleApplyManualClock(manualTimeInput)}
                    className="pitstop-btn-red min-h-[42px] rounded-lg px-4 text-xs font-extrabold uppercase"
                  >
                    Aplicar Hora
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClockMode('auto');
                      updateSettings({ clockOffsetMs: 0 });
                      setManualTimeInput(formatClockOnly(Date.now()));
                      setClockSyncFeedback('Ajuste zerado para hora do aparelho.');
                    }}
                    className="pitstop-btn-metal min-h-[42px] rounded-lg px-3 text-xs font-bold uppercase"
                  >
                    Zerar
                  </button>
                </div>

                <div>
                  <span className="block text-[11px] font-semibold text-[var(--ps-muted)] mb-1.5">
                    Ajuste Fino Rápido:
                  </span>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 font-mono text-xs font-bold">
                    {[
                      { label: '-1h', ms: -3600000 },
                      { label: '-1m', ms: -60000 },
                      { label: '-1s', ms: -1000 },
                      { label: '+1s', ms: 1000 },
                      { label: '+1m', ms: 60000 },
                      { label: '+1h', ms: 3600000 },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        onClick={() => handleAdjustClockDeltaMs(btn.ms)}
                        className="min-h-[38px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {clockSyncFeedback && (
              <p className="text-xs font-semibold text-[var(--ps-emerald)]">{clockSyncFeedback}</p>
            )}
          </section>
        </div>
      )}

      {/* SUBMENU: CÂMERAS GOPRO (OPEN GOPRO BLE) */}
      {activeMenu === 'gopro' && <GoProBlePanel />}

      {/* SUBMENU: PERFIL, SISTEMA & LICENÇA */}
      {(activeMenu === 'system' || activeMenu === 'account') && (
        <div className="space-y-3">
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-[var(--ps-accent)]" />
                <div>
                  <h2 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase">
                    Perfil &amp; Conta de Acesso
                  </h2>
                  <p className="text-[11px] text-[var(--ps-muted)]">
                    Este e-mail identifica automaticamente sua dupla, categoria e permissão de organizador.
                  </p>
                </div>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-black uppercase ${
                  adminLicenseSession
                    ? 'bg-amber-400/20 text-amber-300'
                    : isOrganizerAccount
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {adminLicenseSession
                  ? 'Admin'
                  : isOrganizerAccount
                    ? 'Organizador'
                    : 'Competidor'}
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = normalizeEmail(emailDraft);
                saveCompetitorEmail(cleaned);
                setCompetitorEmail(cleaned);
                setEmailDraft(cleaned);
                setEmailSavedFeedback(
                  cleaned
                    ? `Conta atualizada para ${cleaned}.`
                    : 'Conta desconectada deste aparelho.'
                );
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="email"
                value={emailDraft}
                onChange={(e) => {
                  setEmailDraft(e.target.value);
                  setEmailSavedFeedback(null);
                }}
                placeholder="seu.email@exemplo.com"
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-sm font-semibold text-[var(--ps-text)] placeholder:text-[var(--ps-muted)] focus:border-[var(--ps-accent)] focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="pitstop-btn-red min-h-[44px] flex-1 sm:flex-none rounded-xl px-4 text-xs font-black uppercase"
                >
                  Trocar Conta
                </button>
                {activeAccountEmail && (
                  <button
                    type="button"
                    onClick={() => {
                      saveCompetitorEmail('');
                      setCompetitorEmail('');
                      setEmailDraft('');
                      setEmailSavedFeedback('Conta removida deste aparelho.');
                    }}
                    className="pitstop-btn-metal min-h-[44px] rounded-xl px-3 text-xs font-bold uppercase"
                  >
                    Sair
                  </button>
                )}
              </div>
            </form>

            {emailSavedFeedback && (
              <p className="text-xs font-semibold text-[var(--ps-emerald)]">
                {emailSavedFeedback}
              </p>
            )}
          </section>

          <AccountSubscriptionPanel
            deviceLicense={effectiveDeviceLicense}
            checkingDeviceLicense={effectiveCheckingLicense}
            onRecheckDeviceLicense={() => {
              void handleRecheckDeviceLicense();
            }}
          />

          {/* Linha compacta de 2 colunas: Sinal do GPS + Bateria (Telemetry Pro discreto) */}
          <section className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Satellite className="h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
                  <h2 className="font-['Barlow_Condensed'] text-[15px] font-bold tracking-wide text-[var(--ps-text)] uppercase">
                    Sinal do GPS
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={readSingleGpsFix}
                  disabled={refreshingGps}
                  aria-label="Atualizar sinal GPS"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)] shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingGps ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="flex items-baseline justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 font-['Barlow_Condensed'] text-xl font-extrabold leading-none text-[var(--ps-text)]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      gps.status === 'active'
                        ? 'bg-emerald-400'
                        : gps.status === 'denied'
                          ? 'bg-red-500'
                          : 'bg-amber-400'
                    }`}
                  />
                  <span>
                    {gps.status === 'active'
                      ? gpsQuality.label
                      : gps.status === 'denied'
                        ? 'Bloqueado'
                        : 'Buscando'}
                  </span>
                </span>
                <span className="font-mono text-[13px] text-[var(--ps-muted)] tabular-nums">
                  {gps.accuracyM !== null ? `±${gps.accuracyM}m` : '--'}
                </span>
              </div>

              {gps.message && <p className="text-xs text-[var(--ps-muted)] leading-snug">{gps.message}</p>}
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  {renderBatteryIcon()}
                  <h2 className="font-['Barlow_Condensed'] text-[15px] font-bold tracking-wide text-[var(--ps-text)] uppercase">
                    Bateria
                  </h2>
                </div>
                <span className="font-mono text-xs font-semibold text-[var(--ps-muted)] shrink-0">
                  {battery.charging ? 'Carregando' : battery.supported ? 'Interna' : 'N/D'}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-1.5">
                <span className="font-mono text-2xl font-extrabold text-[var(--ps-text)] tabular-nums leading-none">
                  {battery.supported && battery.levelPct !== null ? `${battery.levelPct}%` : '--'}
                </span>
                <span className="text-xs text-[var(--ps-muted)]">
                  {battery.levelPct !== null && battery.levelPct <= 25
                    ? 'Ligar carregador'
                    : 'Estável'}
                </span>
              </div>
            </div>
          </section>

          {/* Screen Orientation Lock + Device Permissions */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[var(--ps-accent)]" />
                <h2 className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Orientação &amp; Trava de Tela
                </h2>
              </div>
              <p className="text-[13px] text-[var(--ps-muted)]">
                Trave a rotação no painel do carro (Retrato / Paisagem) ou deixe automática conforme o sensor do aparelho.
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['auto', 'Automática'],
                    ['portrait', 'Retrato'],
                    ['landscape', 'Paisagem'],
                  ] as [ScreenOrientationLock, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => updateSettings({ screenOrientation: id })}
                    className={`min-h-[42px] rounded-lg text-[13px] font-bold ${
                      settings.screenOrientation === id
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-text)]'
                        : 'border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[var(--ps-accent)]" />
                  <h2 className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase">
                    Permissões do Aparelho
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleRequestDevicePermissions}
                  disabled={requestingPerms}
                  className="pitstop-btn-red rounded-lg px-3 py-1.5 text-[13px] font-bold whitespace-nowrap"
                >
                  {requestingPerms ? 'Solicitando...' : 'Solicitar Acessos'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-[13px]">
                {(
                  [
                    ['Localização GPS', permSnapshot?.location],
                    ['Microfone (Voz)', permSnapshot?.microphone],
                    ['Pastas / Arquivos', permSnapshot?.storage],
                    ['Bluetooth BLE', permSnapshot?.bluetooth],
                  ] as const
                ).map(([label, status]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3 py-2"
                  >
                    <span className="truncate text-[var(--ps-muted)]">{label}</span>
                    <span
                      className={`font-bold uppercase ${
                        status === 'granted'
                          ? 'text-[var(--ps-emerald)]'
                          : status === 'denied'
                            ? 'text-[#FF2A2A]'
                            : 'text-[var(--ps-amber)]'
                      }`}
                    >
                      {status === 'granted'
                        ? 'OK'
                        : status === 'denied'
                          ? 'Negado'
                          : status === 'unsupported'
                            ? 'N/A'
                            : 'Pedir'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-[var(--ps-accent)]" />
                <h2 className="font-['Barlow_Condensed'] text-xl font-bold tracking-wide text-[var(--ps-text)] uppercase">
                  Base PitStop-Sports &amp; Portal Web de Apuração
                </h2>
              </div>
              <button
                type="button"
                onClick={handleTestBaseConnection}
                disabled={healthState.checking}
                className="pitstop-btn-red inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold whitespace-nowrap"
              >
                <Server className="h-3.5 w-3.5" />
                <span>{healthState.checking ? 'Verificando...' : 'Testar Base'}</span>
              </button>
            </div>

            <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 text-xs text-[var(--ps-muted)] space-y-2.5">
              <p className="font-bold text-[var(--ps-text)] uppercase text-[11px]">
                Como acessar o Portal Web de Apuração (Separado do APK do Competidor):
              </p>
              <p>
                No navegador web do organizador, adicione{' '}
                <code className="rounded border border-[var(--ps-border)] bg-[var(--ps-card)] px-1.5 py-0.5 font-mono text-[var(--ps-accent)]">?apuracao=1</code>{' '}
                ao final do endereço (ex.:{' '}
                <code className="font-mono text-[var(--ps-text)]">https://seusite/?apuracao=1</code>) ou clique no botão abaixo.
                O APK compilado para competidores oculta essa tela automaticamente para segurança da prova.
              </p>
              {onOpenApuracao && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={onOpenApuracao}
                    className="pitstop-btn-red inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-xs font-extrabold uppercase tracking-wide"
                  >
                    <Server className="h-4 w-4" />
                    <span>Abrir Portal Web de Apuração</span>
                  </button>
                </div>
              )}
            </div>

            {healthState.message && (
              <p
                className={`flex items-center gap-1.5 text-xs ${
                  healthState.ok ? 'text-[var(--ps-emerald)]' : 'text-[var(--ps-amber)]'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{healthState.message}</span>
              </p>
            )}

            {pendingQueue.length > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-[var(--ps-amber)]">
                <span>{pendingQueue.length} coleta(s) na fila offline aguardando envio</span>
                <button
                  type="button"
                  disabled={retryingQueue}
                  onClick={handleRetryQueue}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-amber-400 px-3 text-xs font-extrabold text-zinc-950"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>{retryingQueue ? 'Enviando...' : 'Reenviar Agora'}</span>
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUBMENU 9: COLETOR & ENVIO PARA ADMIN */}
      {activeMenu === 'collector' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Server className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <div className="min-w-0">
                  <p className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase leading-tight">
                    Envio Direto para Base / Admin
                  </p>
                  <p className="text-[11px] text-[var(--ps-muted)] truncate">
                    Colete a passagem dos PCs por GPS e envie direto ao organizador.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestBaseConnection}
                  disabled={healthState.checking}
                  className="pitstop-btn-metal inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold whitespace-nowrap"
                >
                  <Server className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>{healthState.checking ? 'Verificando...' : 'Testar Base'}</span>
                </button>
                {onOpenApuracao && (
                  <button
                    type="button"
                    onClick={onOpenApuracao}
                    className="pitstop-btn-red inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold uppercase whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Portal Admin</span>
                  </button>
                )}
              </div>
            </div>

            {healthState.message && (
              <p
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs ${
                  healthState.ok
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-[var(--ps-emerald)]'
                    : 'border-amber-500/35 bg-amber-500/12 text-[var(--ps-amber)]'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{healthState.message}</span>
              </p>
            )}
          </section>

          <CompetitorCollector />
        </div>
      )}

      {/* SUBMENU 10: BIBLIOTECA ONLINE DE PISTAS + BACKUP EXCLUSIVO DE PISTAS */}
      {activeMenu === 'backup' && (
        <div className="space-y-4">
          {/* Card Destaque: Biblioteca Online de Pistas (Coluna Única + Visão Expandida Natural) */}
          <section className="rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-4 space-y-3.5">
            <div className="w-full space-y-1.5">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 shrink-0 text-[var(--ps-emerald)]" />
                <h2 className="font-['Barlow_Condensed'] text-lg font-extrabold tracking-wide text-[var(--ps-text)] uppercase sm:text-xl">
                  Biblioteca Online de Pistas
                </h2>
              </div>
              <p className="w-full text-xs leading-relaxed text-[var(--ps-muted)]">
                Explore e baixe especiais para uso offline ou compartilhe suas pistas com a comunidade.
              </p>
            </div>

            <button
              type="button"
              onClick={handleOpenOnlineLibrary}
              className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-extrabold uppercase tracking-wide transition-colors ${
                cloudLibOpen
                  ? 'border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] text-[var(--ps-text)]'
                  : 'pitstop-btn-red'
              }`}
            >
              <Globe className="h-4 w-4 shrink-0" />
              <span>{cloudLibOpen ? 'Fechar Biblioteca' : 'Abrir Biblioteca'}</span>
            </button>

            {cloudLibOpen && (
              <div className="space-y-3 border-t border-[var(--ps-border)] pt-3.5">
                {/* Sub-abas: Explorar & Baixar | Enviar Minhas Pistas | Minhas Sessões na Nuvem */}
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-1 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setCloudLibTab('explore');
                      setCloudLibFeedback(null);
                    }}
                    className={`min-h-[38px] rounded-lg px-1.5 font-extrabold transition-colors ${
                      cloudLibTab === 'explore'
                        ? 'bg-[#EF233C] text-white'
                        : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    Explorar &amp; Baixar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCloudLibTab('upload');
                      setCloudLibFeedback(null);
                    }}
                    className={`min-h-[38px] rounded-lg px-1.5 font-extrabold transition-colors ${
                      cloudLibTab === 'upload'
                        ? 'bg-[#EF233C] text-white'
                        : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    Enviar Pistas
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCloudLibTab('sessions');
                      setCloudLibFeedback(null);
                      void loadPilotCloudSessionsList();
                    }}
                    className={`min-h-[38px] rounded-lg px-1.5 font-extrabold transition-colors ${
                      cloudLibTab === 'sessions'
                        ? 'bg-[#EF233C] text-white'
                        : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    Minhas Sessões
                  </button>
                </div>

                {cloudLibFeedback && (
                  <div
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${
                      cloudLibFeedback.ok
                        ? 'border-emerald-500/40 bg-emerald-500/12 text-[var(--ps-emerald)]'
                        : 'border-red-500/40 bg-red-500/12 text-red-400'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{cloudLibFeedback.message}</span>
                  </div>
                )}

                {cloudLibMissingTable && (
                  <div className="rounded-xl border border-amber-500/40 bg-[var(--bg-card)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="text-xs font-extrabold text-amber-300 uppercase">
                          Tabela pistas_nuvem não configurada no Supabase
                        </p>
                        <p className="text-[11px] text-[var(--ps-muted)]">
                          Crie a tabela no SQL Editor do Supabase e toque em Atualizar.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyCloudSetupSql()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-extrabold text-amber-300 hover:bg-amber-500/25"
                      >
                        {copiedCloudSql ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedCloudSql ? 'SQL Copiado' : 'Copiar SQL'}</span>
                      </button>
                    </div>
                    <pre className="rounded-lg border border-[var(--ps-border)] bg-[var(--bg-elevated)] p-2 font-mono text-[10px] leading-relaxed text-[var(--text-primary)] select-all whitespace-pre-wrap break-all">
                      {PISTAS_NUVEM_SETUP_SQL}
                    </pre>
                  </div>
                )}

                {cloudLibTab === 'explore' ? (
                  <>
                    <div className="space-y-2">
                      <div className="relative w-full">
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ps-muted)]" />
                        <input
                          type="text"
                          value={cloudLibSearch}
                          onChange={(e) => setCloudLibSearch(e.target.value)}
                          placeholder="Buscar pista ou cidade..."
                          className="min-h-[42px] w-full rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] pr-3 pl-9 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={cloudLibLoading}
                          onClick={() => void loadOnlineTrackLibrary()}
                          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-[var(--ps-muted)] ${cloudLibLoading ? 'animate-spin' : ''}`}
                          />
                          <span>Atualizar</span>
                        </button>

                        <button
                          type="button"
                          disabled={downloadingAllCloud || cloudLibTracks.length === 0}
                          onClick={() => void handleDownloadAllCloudTracks()}
                          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3 text-xs font-extrabold text-[var(--ps-emerald)] hover:bg-emerald-500/25 disabled:opacity-40"
                        >
                          {downloadingAllCloud ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>Baixar Todas</span>
                        </button>
                      </div>
                    </div>

                    {cloudLibError && !cloudLibMissingTable && (
                      <div className="rounded-lg border border-red-500/35 bg-[var(--ps-card-deep)] px-3 py-2 text-xs text-red-300">
                        {cloudLibError}
                      </div>
                    )}

                    {cloudLibLoading && cloudLibTracks.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--ps-muted)]">
                        <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-emerald)]" />
                        <span>Carregando pistas aprovadas da nuvem...</span>
                      </div>
                    ) : (
                      (() => {
                        const q = cloudLibSearch.trim().toLowerCase();
                        const visibleTracks = q
                          ? cloudLibTracks.filter(
                              (t) =>
                                t.nome.toLowerCase().includes(q) ||
                                (t.cidade_estado ?? '').toLowerCase().includes(q) ||
                                (t.folder_name ?? '').toLowerCase().includes(q) ||
                                (t.pasta_nome ?? '').toLowerCase().includes(q) ||
                                (t.piso ?? '').toLowerCase().includes(q)
                            )
                          : cloudLibTracks;

                        const folderGroups = groupCloudTracksByFolder(visibleTracks, {
                          excludeLegacyPlaceholders: true,
                        });

                        if (folderGroups.length === 0 && !cloudLibMissingTable) {
                          return (
                            <div className="py-6 text-center text-xs text-[var(--ps-muted)]">
                              Nenhuma pista online encontrada.
                            </div>
                          );
                        }
                        if (folderGroups.length === 0) return null;

                        return (
                          <div className="w-full space-y-3">
                            {folderGroups.map((group) => {
                              const isExpanded = expandedCloudFolders[group.folderName] !== false;
                              const isDownloadingFolder =
                                downloadingCloudFolder === group.folderName;
                              const allInFolderOffline = group.tracks.every((r) =>
                                isCloudTrackAlreadyDownloaded(r, localTracksSnapshot)
                              );

                              return (
                                <div
                                  key={group.folderName}
                                  className="w-full overflow-hidden rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)]"
                                >
                                  {/* Cabeçalho da Pasta na Biblioteca Online */}
                                  <div className="space-y-2 border-b border-[var(--ps-border)] border-l-4 border-l-[var(--ps-accent)] bg-[#1E222B] px-3.5 py-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedCloudFolders((prev) => ({
                                            ...prev,
                                            [group.folderName]: !isExpanded,
                                          }))
                                        }
                                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                      >
                                        {isExpanded ? (
                                          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
                                        ) : (
                                          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ps-muted)]" />
                                        )}
                                        <Folder
                                          className={`h-4 w-4 shrink-0 ${
                                            group.isDefaultAvulsa
                                              ? 'text-zinc-400'
                                              : 'text-[var(--ps-accent)]'
                                          }`}
                                        />
                                        <div className="min-w-0 flex-1">
                                          <p className="truncate text-xs font-extrabold tracking-wide text-white uppercase sm:text-sm">
                                            {group.folderName}
                                          </p>
                                          <p className="font-mono text-[10px] font-semibold text-[var(--ps-muted)] tabular-nums">
                                            {group.tracks.length}{' '}
                                            {group.tracks.length === 1 ? 'especial' : 'especiais'}
                                          </p>
                                        </div>
                                      </button>

                                      {allInFolderOffline ? (
                                        <span className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 font-mono text-[11px] font-bold text-[var(--ps-emerald)]">
                                          <Check className="h-3.5 w-3.5" />
                                          <span>Pasta Offline</span>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={isDownloadingFolder || downloadingAllCloud}
                                          onClick={() =>
                                            void handleDownloadCloudFolder(
                                              group.folderName,
                                              group.tracks
                                            )
                                          }
                                          className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 text-[11px] font-extrabold text-[var(--ps-emerald)] hover:bg-emerald-500/25 disabled:opacity-50 whitespace-nowrap"
                                        >
                                          {isDownloadingFolder ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                          ) : (
                                            <Download className="h-3.5 w-3.5" />
                                          )}
                                          <span>Baixar Pasta Completa</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {/* Especiais / Pistas da Pasta */}
                                  {isExpanded && (
                                    <div className="divide-y divide-[var(--ps-border)]">
                                      {group.tracks.map((row, idx) => {
                                        const rowKey =
                                          row.id !== undefined && row.id !== null
                                            ? String(row.id)
                                            : `${row.device_id}_${row.nome}_${idx}`;
                                        const alreadyLocal = isCloudTrackAlreadyDownloaded(
                                          row,
                                          localTracksSnapshot
                                        );
                                        const isBusy = downloadingCloudKey === rowKey;
                                        const metaSummary = [
                                          row.piso ? row.piso.toUpperCase() : null,
                                          `${row.distancia.toFixed(2).replace('.', ',')} km`,
                                          `${row.parciais.length} marcos`,
                                        ]
                                          .filter(Boolean)
                                          .join(' • ');

                                        return (
                                          <div key={rowKey} className="w-full px-3.5 py-3">
                                            <p className="w-full text-[14px] font-bold leading-snug text-[var(--ps-text)]">
                                              {row.nome}
                                            </p>

                                            <div className="mt-1.5 flex items-center justify-between gap-3">
                                              <p className="min-w-0 flex-1 truncate font-mono text-[11px] font-medium text-[var(--ps-muted)] tabular-nums">
                                                {metaSummary}
                                              </p>

                                              {alreadyLocal ? (
                                                <span className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 font-mono text-[11px] font-bold text-[var(--ps-emerald)]">
                                                  <Check className="h-3.5 w-3.5" />
                                                  <span>Offline</span>
                                                </span>
                                              ) : (
                                                <button
                                                  type="button"
                                                  disabled={
                                                    isBusy ||
                                                    isDownloadingFolder ||
                                                    downloadingAllCloud
                                                  }
                                                  onClick={() =>
                                                    void handleDownloadSingleCloudTrack(row, rowKey)
                                                  }
                                                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-emerald)] disabled:opacity-50"
                                                >
                                                  {isBusy ? (
                                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ps-emerald)]" />
                                                  ) : (
                                                    <Download className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                                                  )}
                                                  <span>Baixar Pista</span>
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()
                    )}
                  </>
                ) : cloudLibTab === 'sessions' ? (
                  <div className="space-y-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                    <div className="space-y-1">
                      <p className="text-xs font-extrabold text-[var(--ps-text)] uppercase">
                        Minhas Sessões na Nuvem (Celular ↔ PC)
                      </p>
                      <p className="text-[11px] leading-relaxed text-[var(--ps-muted)]">
                        Use o mesmo código no celular e no computador para enviar suas voltas gravadas e mesclar no PC sem apagar dados locais.
                      </p>
                    </div>

                    <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                      <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                        Código de Sincronização do Piloto
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          value={pilotSyncCode}
                          onChange={(e) => {
                            const norm = normalizePilotSyncCode(e.target.value);
                            setPilotSyncCode(norm);
                            if (norm.length >= 4) savePilotSyncCode(norm);
                          }}
                          placeholder="PILOTO-XXXX"
                          className="min-h-[40px] flex-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 font-mono text-sm font-black tracking-wider text-[var(--ps-text)] uppercase focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyPilotSyncCode()}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                        >
                          {copiedSyncCode ? (
                            <Check className="h-3.5 w-3.5 text-[var(--ps-emerald)]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-[var(--ps-muted)]" />
                          )}
                          <span>{copiedSyncCode ? 'Copiado' : 'Copiar'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={loadingCloudSessions}
                          onClick={() => void loadPilotCloudSessionsList()}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-emerald)] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-[var(--ps-emerald)] ${
                              loadingCloudSessions ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Buscar</span>
                        </button>
                      </div>

                      <div className="pt-1.5 space-y-1.5">
                        <input
                          type="text"
                          value={pilotSessionLabel}
                          onChange={(e) => setPilotSessionLabel(e.target.value)}
                          placeholder="Identificação opcional (ex: Treino Sabado · Carro #14)"
                          className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={uploadingPilotSessions}
                          onClick={() => void handleUploadPilotSessionsToCloud()}
                          className="pitstop-btn-red inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-black uppercase tracking-wide disabled:opacity-50"
                        >
                          {uploadingPilotSessions ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <UploadCloud className="h-4 w-4" />
                          )}
                          <span>
                            {uploadingPilotSessions
                              ? 'Enviando Sessões...'
                              : 'Enviar Minhas Pistas e Passagens para a Nuvem'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {loadingCloudSessions && cloudSessions.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--ps-muted)]">
                        <Loader2 className="h-4 w-4 animate-spin text-[var(--ps-emerald)]" />
                        <span>Buscando sessões na nuvem para {pilotSyncCode}...</span>
                      </div>
                    ) : cloudSessions.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--ps-border)] py-6 px-3 text-center text-xs text-[var(--ps-muted)]">
                        Nenhuma sessão enviada para o código <strong className="text-[var(--ps-text)]">{pilotSyncCode}</strong>. Envie do celular ou cole o código usado no outro aparelho e toque em Buscar.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {cloudSessions.map((sess) => {
                          const isMerging = mergingCloudSessionId === sess.id;
                          const isDeleting = deletingCloudSessionId === sess.id;
                          const dt = new Date(sess.uploadedAt);
                          const dateStr = Number.isNaN(dt.getTime())
                            ? sess.uploadedAt
                            : dt.toLocaleString('pt-BR', {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              });

                          return (
                            <div
                              key={String(sess.id)}
                              className="rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-3 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <p className="truncate text-sm font-extrabold text-[var(--ps-text)]">
                                    {sess.pilotLabel}
                                  </p>
                                  <p className="font-mono text-[11px] text-[var(--ps-muted)] tabular-nums">
                                    {dateStr} · {sess.tracksCount}{' '}
                                    {sess.tracksCount === 1 ? 'pista' : 'pistas'} · {sess.runsCount}{' '}
                                    {sess.runsCount === 1 ? 'passagem' : 'passagens'}
                                  </p>
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  {sess.bestLapMs && (
                                    <span className="rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 font-mono text-[11px] font-black text-[var(--ps-emerald)] tabular-nums">
                                      Melhor: {formatSessionLapMs(sess.bestLapMs)}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isDeleting || isMerging}
                                    onClick={() => void handleDeleteCloudSessionItem(sess.id)}
                                    aria-label="Excluir sessão da nuvem"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-card-deep)] text-[var(--ps-muted)] hover:border-red-500/50 hover:text-red-400 disabled:opacity-40"
                                  >
                                    {isDeleting ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>

                              {sess.trackNames.length > 0 && (
                                <p className="truncate font-mono text-[10px] text-[var(--ps-muted)]">
                                  Pistas: {sess.trackNames.join(' · ')}
                                </p>
                              )}

                              <button
                                type="button"
                                disabled={isMerging || isDeleting}
                                onClick={() => void handleMergeCloudSession(sess)}
                                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 text-xs font-extrabold text-[var(--ps-emerald)] hover:bg-emerald-500/25 disabled:opacity-50"
                              >
                                {isMerging ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Download className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {isMerging ? 'Mesclando...' : 'Baixar & Mesclar no Aparelho'}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Bloco rápido de Sync Pessoal de Sessões dentro da aba Enviar Pistas */}
                    <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-extrabold text-[var(--ps-emerald)] uppercase">
                            Backup &amp; Sync Privado (Código {pilotSyncCode})
                          </p>
                          <p className="text-[11px] text-[var(--ps-muted)]">
                            Envia todas as pistas + passagens gravadas para acessar direto no PC.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={uploadingPilotSessions}
                        onClick={() => void handleUploadPilotSessionsToCloud()}
                        className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/20 px-4 text-xs font-black uppercase tracking-wide text-[var(--ps-emerald)] hover:bg-emerald-500/30 disabled:opacity-50"
                      >
                        {uploadingPilotSessions ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <UploadCloud className="h-4 w-4" />
                        )}
                        <span>
                          {uploadingPilotSessions
                            ? 'Sincronizando Sessões...'
                            : 'Enviar Minhas Pistas e Passagens para a Nuvem'}
                        </span>
                      </button>
                    </div>

                    <form onSubmit={handleUploadSelectedTrackToCloud} className="space-y-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3">
                    {localTracksSnapshot.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--ps-muted)]">
                        Nenhuma pista local encontrada. Importe um KML/GPX ou crie uma pista no cockpit primeiro.
                      </p>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                            Pasta Completa ou Pista / Especial Local
                          </label>
                          <select
                            value={uploadSelectionValue}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setUploadSelectionValue(nextVal);
                              if (nextVal.startsWith('folder::')) {
                                const fName = nextVal.slice('folder::'.length);
                                setUploadTitle(fName);
                                setUploadFolderName(fName);
                              } else if (nextVal.startsWith('track::')) {
                                const tId = nextVal.slice('track::'.length);
                                setUploadTrackId(tId);
                                const chosen = localTracksSnapshot.find((t) => t.id === tId);
                                if (chosen) {
                                  setUploadTitle(chosen.name);
                                  setUploadFolderName(normalizeCloudFolderName(chosen.folderName));
                                }
                              }
                            }}
                            className="min-h-[42px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                          >
                            {localUploadFolders.length > 0 && (
                              <optgroup label="📁 PASTAS COMPLETAS">
                                {localUploadFolders.map((f) => (
                                  <option key={`folder::${f.folderName}`} value={`folder::${f.folderName}`}>
                                    {`📁 ${f.folderName} (${f.tracks.length} ${
                                      f.tracks.length === 1 ? 'especial' : 'especiais'
                                    })`}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label="🏁 ESPECIAIS INDIVIDUAIS">
                              {localTracksSnapshot.map((t) => {
                                const isCloud = Boolean(
                                  t.isFromCloud || t.cloudId || t.id.startsWith('cloud_')
                                );
                                return (
                                  <option key={`track::${t.id}`} value={`track::${t.id}`}>
                                    {isCloud ? '[Nuvem] ' : ''}
                                    {t.folderName ? `[${t.folderName}] ` : ''}
                                    {t.name} ({t.referenceDistanceKm.toFixed(2)} km)
                                  </option>
                                );
                              })}
                            </optgroup>
                          </select>
                        </div>

                        {selectedFolderForUpload ? (
                          <div className="rounded-xl border border-emerald-500/30 bg-[var(--ps-surface)] p-3 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-emerald)]">
                                <Folder className="h-3.5 w-3.5 shrink-0" />
                                <span>Pacote de Pasta Completa</span>
                              </span>
                              <span className="font-mono text-[11px] font-bold text-[var(--ps-muted)] tabular-nums">
                                {selectedFolderForUpload.tracks.length}{' '}
                                {selectedFolderForUpload.tracks.length === 1
                                  ? 'especial'
                                  : 'especiais'}{' '}
                                · {selectedFolderForUpload.totalDistanceKm.toFixed(1).replace('.', ',')} km
                                {selectedFolderForUpload.waypoints.length > 0
                                  ? ` · ${selectedFolderForUpload.waypoints.length} POIs`
                                  : ''}
                              </span>
                            </div>
                            <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                              {selectedFolderForUpload.tracks.map((tr, idx) => {
                                const isFromCloud = Boolean(
                                  tr.isFromCloud || tr.cloudId || tr.id.startsWith('cloud_')
                                );
                                return (
                                  <div
                                    key={tr.id}
                                    className="flex items-center justify-between gap-2 rounded-md bg-[var(--ps-card-deep)] px-2.5 py-1.5 text-[11px]"
                                  >
                                    <span className="truncate font-semibold text-[var(--ps-text)]">
                                      {idx + 1}. {tr.name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-[var(--ps-muted)] tabular-nums">
                                      {tr.referenceDistanceKm.toFixed(2).replace('.', ',')} km
                                      {isFromCloud ? ' · Nuvem' : ''}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                            {selectedFolderForUpload.eligibleCount < selectedFolderForUpload.tracks.length && (
                              <p className="text-[11px] text-amber-300">
                                {selectedFolderForUpload.eligibleCount === 0
                                  ? 'Todas as especiais desta pasta já vieram da nuvem.'
                                  : `${selectedFolderForUpload.eligibleCount} especial(is) local(is) será(ão) enviada(s); itens já da nuvem serão preservados.`}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                              Pasta / Evento na Nuvem (folder_name)
                            </label>
                            <input
                              type="text"
                              value={uploadFolderName}
                              onChange={(e) => setUploadFolderName(e.target.value)}
                              placeholder={CLOUD_DEFAULT_FOLDER_NAME}
                              className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                              {selectedFolderForUpload
                                ? 'Nome da Pasta na Biblioteca'
                                : 'Título na Biblioteca'}
                            </label>
                            <input
                              type="text"
                              value={uploadTitle}
                              onChange={(e) => {
                                setUploadTitle(e.target.value);
                                if (selectedFolderForUpload) {
                                  setUploadFolderName(e.target.value);
                                }
                              }}
                              placeholder={
                                selectedFolderForUpload
                                  ? 'Ex: ERB2026 - Mapa Oficial'
                                  : 'Ex: SS-01 Barra Grande'
                              }
                              className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                              Cidade / Estado
                            </label>
                            <input
                              type="text"
                              value={uploadCityState}
                              onChange={(e) => setUploadCityState(e.target.value)}
                              placeholder="Ex: Erechim / RS"
                              className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                              Tipo de Piso
                            </label>
                            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] p-1">
                              {(['Terra', 'Asfalto', 'Misto'] as const).map((surf) => (
                                <button
                                  key={surf}
                                  type="button"
                                  onClick={() => setUploadSurface(surf)}
                                  className={`min-h-[32px] rounded-md text-xs font-extrabold transition-colors ${
                                    uploadSurface === surf
                                      ? 'bg-[#EF233C] text-white'
                                      : 'text-[var(--ps-muted)] hover:text-[var(--ps-text)]'
                                  }`}
                                >
                                  {surf}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block font-mono text-[10px] font-bold text-[var(--ps-muted)] uppercase">
                              Autor / Piloto
                            </label>
                            <input
                              type="text"
                              value={uploadAuthor}
                              onChange={(e) => setUploadAuthor(e.target.value)}
                              placeholder="Ex: Anderson Graeff"
                              className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={uploadingToCloud}
                          className="pitstop-btn-red inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-black uppercase tracking-wide disabled:opacity-50"
                        >
                          {uploadingToCloud ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <UploadCloud className="h-4 w-4" />
                          )}
                          <span>
                            {uploadingToCloud
                              ? 'Enviando...'
                              : selectedFolderForUpload
                                ? 'Publicar Pasta Completa na Nuvem'
                                : 'Publicar na Biblioteca Online'}
                          </span>
                        </button>
                      </>
                    )}
                    </form>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Resumo Offline + Exportar / Restaurar Backup Exclusivo de Pistas & Sessões (.JSON) em Coluna Única */}
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-4">
            <div className="w-full space-y-1.5">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <h2 className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase sm:text-xl">
                  Backup Exclusivo de Pistas (.JSON)
                </h2>
              </div>
              <p className="w-full text-xs leading-relaxed text-[var(--ps-muted)]">
                Exporta suas pistas, pastas e todas as passagens gravadas com telemetria completa para levar do celular ao PC (mesclagem inteligente sem apagar dados existentes).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 text-center">
                <p className="text-[10px] font-bold text-[var(--ps-muted)] uppercase">Pistas / SS Salvas</p>
                <p className="mt-1 text-2xl font-black text-[var(--ps-text)]">{velocityStats.tracksCount}</p>
              </div>
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-3 text-center">
                <p className="text-[10px] font-bold text-[var(--ps-muted)] uppercase">Passagens Gravadas</p>
                <p className="mt-1 text-2xl font-black text-[var(--ps-amber)]">{velocityStats.runsCount}</p>
              </div>
            </div>

            {backupFeedback && (
              <div
                className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold ${
                  backupFeedback.ok
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-[var(--ps-emerald)]'
                    : 'border-red-500/40 bg-red-500/12 text-red-500'
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{backupFeedback.message}</span>
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleExportBackup}
                className="pitstop-btn-red inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-extrabold uppercase tracking-wide"
              >
                <Download className="h-4 w-4" />
                <span>Exportar Pistas (.JSON)</span>
              </button>

              <label className="pitstop-btn-metal inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold uppercase tracking-wide">
                <Upload className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Importar Pistas (.JSON)</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportBackup(f);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>
          </section>

          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <h3 className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase">
              Limpeza &amp; Manutenção
            </h3>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={handleClearVelocityRuns}
                disabled={velocityStats.runsCount === 0}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-muted)] hover:border-amber-500/60 hover:text-[var(--ps-amber)] disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
                <span>Limpar Passagens de Velocidade</span>
              </button>

              {!confirmResetDefaults ? (
                <button
                  type="button"
                  onClick={() => setConfirmResetDefaults(true)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-muted)] hover:border-red-500/60 hover:text-[var(--ps-danger)]"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Restaurar Ajustes Padrão</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/12 px-3 py-1.5">
                  <span className="flex-1 text-xs font-semibold text-[var(--ps-danger)]">
                    Confirmar reset?
                  </span>
                  <button
                    type="button"
                    onClick={handleResetDefaultSettings}
                    className="min-h-[36px] rounded-lg bg-[var(--ps-accent)] px-3 py-1.5 text-xs font-extrabold text-[var(--ps-accent-text)]"
                  >
                    Sim
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetDefaults(false)}
                    className="min-h-[36px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 py-1.5 text-xs text-[var(--ps-muted)]"
                  >
                    Não
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Gerenciamento de Mapas Offline (Cache Local estilo Maps.me) */}
          <section className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-emerald-400" />
                  <h3 className="font-['Barlow_Condensed'] text-lg font-bold tracking-wide text-[var(--ps-text)] uppercase">
                    Mapas Offline (Cache Local)
                  </h3>
                </div>
                <p className="text-xs text-[var(--ps-muted)]">
                  Quadrantes de satélite/ruas, elevação DEM e rotas de deslocamento salvos para navegação sem internet.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5 text-center">
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Espaço Usado</p>
                <p className="mt-0.5 text-base font-black text-emerald-400">
                  {offlineMapsSummary ? formatBytesCompact(offlineMapsSummary.totalBytes) : '0 MB'}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5 text-center">
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Quadrantes</p>
                <p className="mt-0.5 text-base font-black text-[var(--ps-text)]">
                  {offlineMapsSummary?.cachedTilesCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-card-deep)] p-2.5 text-center">
                <p className="text-[9px] font-bold text-[var(--ps-muted)] uppercase">Provas / Rotas</p>
                <p className="mt-0.5 text-base font-black text-[var(--ps-amber)]">
                  {offlineMapsSummary?.packsCount ?? 0} / {offlineMapsSummary?.routesCount ?? 0}
                </p>
              </div>
            </div>

            {offlineMapsNotice && (
              <p className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300">
                {offlineMapsNotice}
              </p>
            )}

            {!confirmClearOfflineMaps ? (
              <button
                type="button"
                disabled={
                  clearingOfflineMaps ||
                  ((offlineMapsSummary?.cachedTilesCount ?? 0) === 0 &&
                    (offlineMapsSummary?.packsCount ?? 0) === 0 &&
                    (offlineMapsSummary?.routesCount ?? 0) === 0)
                }
                onClick={() => setConfirmClearOfflineMaps(true)}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-4 text-xs font-bold text-[var(--ps-muted)] hover:border-red-500/60 hover:text-[var(--ps-danger)] disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
                <span>Limpar Cache de Mapas Offline</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/12 px-3 py-2">
                <span className="flex-1 text-xs font-semibold text-[var(--ps-danger)]">
                  Apagar todos os mapas e rotas offline salvos?
                </span>
                <button
                  type="button"
                  disabled={clearingOfflineMaps}
                  onClick={() => {
                    setClearingOfflineMaps(true);
                    void clearOfflineMapsCache()
                      .then(() => {
                        setConfirmClearOfflineMaps(false);
                        setOfflineMapsNotice('Cache de mapas offline limpo com sucesso.');
                        refreshOfflineMapsSummary();
                      })
                      .finally(() => setClearingOfflineMaps(false));
                  }}
                  className="min-h-[34px] rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-extrabold text-[var(--ps-accent-text)]"
                >
                  Sim
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearOfflineMaps(false)}
                  className="min-h-[34px] rounded-lg border border-[var(--ps-border-strong)] bg-[var(--ps-card-deep)] px-2.5 text-xs text-[var(--ps-muted)]"
                >
                  Não
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
