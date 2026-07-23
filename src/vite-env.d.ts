/**
 * Vite client typings: ImportMetaEnv keys consumed by the Studio frontend build.
 */

/// <reference types="vite/client" />

/** Injected from package.json via vite.config.ts `define`. */
declare const __RIFFBASE_APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_APP_TITLE?: string;
  readonly VITE_BRAND_TITLE?: string;
  readonly VITE_STORAGE_PREFIX?: string;
  readonly VITE_PUBLIC_BASE?: string;
  readonly VITE_API_BASE?: string;
  readonly VITE_NAV_BASE?: string;
  readonly VITE_ROUTE_INDEX?: string;
  readonly VITE_ROUTE_CALENDAR?: string;
  readonly VITE_ROUTE_SONGS?: string;
  readonly VITE_ROUTE_SETLISTS?: string;
  readonly VITE_ROUTE_ALBUMS?: string;
  readonly VITE_ROUTE_PHOTOS?: string;
  readonly VITE_ROUTE_NEW_LYRICS?: string;
  readonly VITE_LOCALE_FIXED?: string;
  readonly VITE_APP_RUNTIME?: string;
  readonly VITE_BILLING_ENABLED?: string;
  readonly VITE_SAAS_PORTAL_ENABLED?: string;
  readonly VITE_SAAS_CONTROL_PLANE?: string;
  readonly VITE_MULTITENANCY_ENABLED?: string;
  readonly VITE_BAND_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "virtual:pwa-register" {
  export function registerSW(options?: {
    immediate?: boolean;
    onNeedRefresh?: () => void;
    onOfflineReady?: () => void;
    onRegistered?: (registration: ServiceWorkerRegistration | undefined) => void;
    onRegisteredSW?: (swUrl: string | undefined, registration: ServiceWorkerRegistration | undefined) => void;
    onRegisterError?: (error: unknown) => void;
  }): (reloadPage?: boolean) => Promise<void>;
}
