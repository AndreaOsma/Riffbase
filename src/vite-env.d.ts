/**
 * Vite client typings: ImportMetaEnv keys consumed by the Studio frontend build.
 */

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_TITLE?: string;
  readonly VITE_BRAND_STUDIO_TITLE?: string;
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
  readonly VITE_SHOW_LANGUAGE_SELECTOR?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
