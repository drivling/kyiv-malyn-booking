/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Тайли публічної карти /transport — за замовчуванням OpenStreetMap (див. RouteMap.tsx) */
  readonly VITE_MAP_TILES_URL?: string;
  readonly VITE_MAP_TILES_ATTRIBUTION?: string;
  /** Числовий id пікселя Meta (Events Manager); без нього піксель не вантажиться (analytics/metaPixel.ts) */
  readonly VITE_META_PIXEL_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
