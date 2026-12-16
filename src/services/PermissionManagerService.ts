import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';

export type PermissionStepId =
  | 'notifications'
  | 'fine_location'
  | 'background_location'
  | 'battery_optimization';

export type StepStatus = 'granted' | 'pending' | 'denied' | 'not_applicable';

export interface AndroidPermissionSnapshot {
  isNativeAndroid: boolean;
  sdkInt: number;
  notifications: StepStatus;
  fineLocation: StepStatus;
  backgroundLocation: StepStatus;
  batteryOptimization: StepStatus;
  allRequiredGranted: boolean;
  fullyHardened: boolean;
  nextPendingStep: PermissionStepId | null;
}

interface PitStopPermissionsNativePlugin {
  getAndroidPermissionSnapshot(): Promise<{
    sdkInt: number;
    notificationsGranted: boolean;
    fineLocationGranted: boolean;
    coarseLocationGranted: boolean;
    backgroundLocationGranted: boolean;
    batteryOptimizationIgnored: boolean;
  }>;
  requestNotificationsPermission(): Promise<{ granted: boolean }>;
  requestFineLocationPermission(): Promise<{ granted: boolean }>;
  openBackgroundLocationSettings(): Promise<void>;
  requestIgnoreBatteryOptimizations(): Promise<{
    ignored: boolean;
    openedSettings?: boolean;
  }>;
}

const PitStopPermissions =
  registerPlugin<PitStopPermissionsNativePlugin>('PitStopPermissions');

const BackgroundGeolocation =
  registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

function isNativeAndroidPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

async function queryWebPermission(name: string): Promise<StepStatus> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'pending';
  }
  try {
    const res = await navigator.permissions.query({ name: name as PermissionName });
    if (res.state === 'granted') return 'granted';
    if (res.state === 'denied') return 'denied';
    return 'pending';
  } catch {
    return 'pending';
  }
}

export class PermissionManagerService {
  private static instance: PermissionManagerService | null = null;

  static getInstance(): PermissionManagerService {
    if (!PermissionManagerService.instance) {
      PermissionManagerService.instance = new PermissionManagerService();
    }
    return PermissionManagerService.instance;
  }

  /**
   * Consulta o estado real das 4 etapas no Android nativo (SDK 29/33/34+)
   * ou fallback seguro no navegador Web.
   */
  async getSnapshot(): Promise<AndroidPermissionSnapshot> {
    if (isNativeAndroidPlatform()) {
      try {
        const native = await PitStopPermissions.getAndroidPermissionSnapshot();
        const notifications: StepStatus =
          native.sdkInt < 33
            ? 'not_applicable'
            : native.notificationsGranted
              ? 'granted'
              : 'pending';
        const fineLocation: StepStatus = native.fineLocationGranted ? 'granted' : 'pending';
        const backgroundLocation: StepStatus =
          native.sdkInt < 29
            ? 'not_applicable'
            : native.backgroundLocationGranted
              ? 'granted'
              : 'pending';
        const batteryOptimization: StepStatus =
          native.sdkInt < 23
            ? 'not_applicable'
            : native.batteryOptimizationIgnored
              ? 'granted'
              : 'pending';

        const notifOk = notifications === 'granted' || notifications === 'not_applicable';
        const fineOk = fineLocation === 'granted';
        const bgOk =
          backgroundLocation === 'granted' || backgroundLocation === 'not_applicable';
        const batOk =
          batteryOptimization === 'granted' || batteryOptimization === 'not_applicable';

        const nextPendingStep: PermissionStepId | null = !notifOk
          ? 'notifications'
          : !fineOk
            ? 'fine_location'
            : !bgOk
              ? 'background_location'
              : !batOk
                ? 'battery_optimization'
                : null;

        return {
          isNativeAndroid: true,
          sdkInt: native.sdkInt,
          notifications,
          fineLocation,
          backgroundLocation,
          batteryOptimization,
          allRequiredGranted: notifOk && fineOk && bgOk,
          fullyHardened: notifOk && fineOk && bgOk && batOk,
          nextPendingStep,
        };
      } catch {
        // Fallback if native plugin bridge is unavailable
      }
    }

    // Ambiente Web / PWA fallback
    let notifications: StepStatus = 'not_applicable';
    if (typeof window !== 'undefined' && 'Notification' in window) {
      notifications =
        Notification.permission === 'granted'
          ? 'granted'
          : Notification.permission === 'denied'
            ? 'denied'
            : 'pending';
    }
    const fineLocation = await queryWebPermission('geolocation');
    const allRequiredGranted = fineLocation === 'granted';

    return {
      isNativeAndroid: false,
      sdkInt: 0,
      notifications,
      fineLocation,
      backgroundLocation: 'not_applicable',
      batteryOptimization: 'not_applicable',
      allRequiredGranted,
      fullyHardened: allRequiredGranted,
      nextPendingStep:
        notifications === 'pending'
          ? 'notifications'
          : fineLocation !== 'granted'
            ? 'fine_location'
            : null,
    };
  }

  /**
   * Etapa 1 (Android 13+): Solicita POST_NOTIFICATIONS para o Foreground Service.
   */
  async requestStep1Notifications(): Promise<boolean> {
    if (isNativeAndroidPlatform()) {
      try {
        const res = await PitStopPermissions.requestNotificationsPermission();
        return Boolean(res.granted);
      } catch {
        return false;
      }
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const perm = await Notification.requestPermission();
        return perm === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  /**
   * Etapa 2: Solicita ACCESS_FINE_LOCATION ("Durante o uso do app").
   */
  async requestStep2FineLocation(): Promise<boolean> {
    if (isNativeAndroidPlatform()) {
      try {
        const res = await PitStopPermissions.requestFineLocationPermission();
        return Boolean(res.granted);
      } catch {
        return false;
      }
    }
    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      return new Promise<boolean>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve(true),
          () => resolve(false),
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
        );
      });
    }
    return false;
  }

  /**
   * Etapa 3 (Android 10+): Redireciona para as configurações do sistema após o modal explicativo
   * orientando o piloto a selecionar "Permitir o tempo todo" (ACCESS_BACKGROUND_LOCATION).
   */
  async openStep3BackgroundLocationSettings(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await PitStopPermissions.openBackgroundLocationSettings();
      return;
    } catch {
      // Fallback to BackgroundGeolocation plugin settings opener
    }
    try {
      await BackgroundGeolocation.openSettings();
    } catch {
      // Ignore settings open failure
    }
  }

  /**
   * Etapa 4: Verifica e solicita desativação da otimização de bateria ("Sem restrições").
   */
  async requestStep4BatteryOptimizationExemption(): Promise<boolean> {
    if (!isNativeAndroidPlatform()) return true;
    try {
      const res = await PitStopPermissions.requestIgnoreBatteryOptimizations();
      return Boolean(res.ignored);
    } catch {
      return false;
    }
  }

  /**
   * Executa validação sequencial estrita antes de iniciar o datalogger:
   * 1. POST_NOTIFICATIONS
   * 2. ACCESS_FINE_LOCATION
   * 3. ACCESS_BACKGROUND_LOCATION (requer fluxo explicativo -> configurações)
   * 4. Bateria Sem Restrições
   */
  async runSequentialPreflight(): Promise<{
    snapshot: AndroidPermissionSnapshot;
    needsInteractiveModal: boolean;
  }> {
    let snap = await this.getSnapshot();

    if (snap.notifications === 'pending') {
      await this.requestStep1Notifications();
      snap = await this.getSnapshot();
    }

    if (snap.fineLocation !== 'granted') {
      await this.requestStep2FineLocation();
      snap = await this.getSnapshot();
    }

    const needsInteractiveModal =
      snap.isNativeAndroid &&
      (snap.notifications === 'pending' ||
        snap.fineLocation !== 'granted' ||
        snap.backgroundLocation === 'pending' ||
        snap.batteryOptimization === 'pending');

    return {
      snapshot: snap,
      needsInteractiveModal,
    };
  }
}

export const permissionManager = PermissionManagerService.getInstance();
