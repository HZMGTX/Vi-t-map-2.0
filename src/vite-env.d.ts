/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_MAP_PROVIDER?: 'open' | 'vietmap'
  readonly VITE_VIETMAP_API_KEY?: string
  readonly VITE_PMTILES_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
