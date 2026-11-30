import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface ApkDownloadProgressEvent {
  progress: number;
  bytesRead: number;
  totalBytes: number;
}

export interface DownloadAndInstallApkResult {
  launched: boolean;
  needsPermission?: boolean;
}

export interface InstalledAppVersionResult {
  versionCode: number;
  versionName: string;
}

export interface FetchUrlNoCacheResult {
  status: number;
  body: string;
}

interface AppUpdaterPluginInterface {
  downloadAndInstallApk(options: { url: string }): Promise<DownloadAndInstallApkResult>;
  getInstalledAppVersion(): Promise<InstalledAppVersionResult>;
  fetchUrlNoCache(options: { url: string; accept?: string }): Promise<FetchUrlNoCacheResult>;
  addListener(
    eventName: 'apkDownloadProgress',
    listenerFunc: (event: ApkDownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const AppUpdater = registerPlugin<AppUpdaterPluginInterface>('AppUpdater');

export async function downloadAndInstallNativeApk(
  apkUrl: string,
  onProgress?: (progressPct: number) => void
): Promise<DownloadAndInstallApkResult> {
  if (!Capacitor.isNativePlatform()) {
    window.location.assign(apkUrl);
    return { launched: true, needsPermission: false };
  }

  let listenerHandle: PluginListenerHandle | null = null;
  if (onProgress) {
    try {
      listenerHandle = await AppUpdater.addListener('apkDownloadProgress', (ev) => {
        if (typeof ev?.progress === 'number' && ev.progress >= 0) {
          onProgress(ev.progress);
        }
      });
    } catch {
      // Ignore listener setup error if running on fallback
    }
  }

  try {
    return await AppUpdater.downloadAndInstallApk({ url: apkUrl });
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
  }
}

export async function getNativeInstalledAppVersion(): Promise<InstalledAppVersionResult | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await AppUpdater.getInstalledAppVersion();
  } catch {
    return null;
  }
}

export async function fetchUrlNoCacheNative(
  url: string,
  accept = 'application/json,application/vnd.github+json,*/*'
): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await AppUpdater.fetchUrlNoCache({ url, accept });
    return typeof res?.body === 'string' ? res.body : null;
  } catch {
    return null;
  }
}
