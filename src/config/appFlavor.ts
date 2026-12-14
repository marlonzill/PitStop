export type AppFlavor = 'regularity' | 'velocity' | 'admin';

const ADMIN_FLAVOR_OVERRIDE_KEY = 'pitstop_admin_flavor_override_v1';
const FLAVOR_EVENT = 'pitstop:app-flavor-updated';

function normalizeFlavor(raw: string | null | undefined): AppFlavor | null {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'regularity' || clean === 'regularidade') return 'regularity';
  if (clean === 'velocity' || clean === 'velocidade') return 'velocity';
  if (clean === 'admin' || clean === 'global') return 'admin';
  return null;
}

export function getBaseAppFlavor(): AppFlavor {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = normalizeFlavor(params.get('app'));
      if (fromUrl) return fromUrl;
    } catch {
      // ignore URL parse error
    }
  }
  const fromEnv = normalizeFlavor(
    (import.meta.env as Record<string, string | undefined>).VITE_APP_FLAVOR
  );
  return fromEnv || 'admin';
}

export function getAdminFlavorOverride(): AppFlavor | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeFlavor(window.localStorage.getItem(ADMIN_FLAVOR_OVERRIDE_KEY));
  } catch {
    return null;
  }
}

export function setAdminFlavorOverride(flavor: AppFlavor | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (flavor) {
      window.localStorage.setItem(ADMIN_FLAVOR_OVERRIDE_KEY, flavor);
    } else {
      window.localStorage.removeItem(ADMIN_FLAVOR_OVERRIDE_KEY);
    }
    window.dispatchEvent(new CustomEvent(FLAVOR_EVENT, { detail: flavor }));
  } catch {
    // ignore storage errors
  }
}

export function resolveEffectiveFlavor(isSuperAdmin: boolean): AppFlavor {
  if (isSuperAdmin) {
    const override = getAdminFlavorOverride();
    if (override) return override;
  }
  return getBaseAppFlavor();
}

export function isFlavorModuleAllowed(
  effectiveFlavor: AppFlavor,
  module: 'regularity' | 'velocity'
): boolean {
  return effectiveFlavor === 'admin' || effectiveFlavor === module;
}

export function subscribeAdminFlavorChanges(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => cb();
  const onStorage = (e: StorageEvent) => {
    if (e.key === ADMIN_FLAVOR_OVERRIDE_KEY) cb();
  };
  window.addEventListener(FLAVOR_EVENT, handler);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(FLAVOR_EVENT, handler);
    window.removeEventListener('storage', onStorage);
  };
}
