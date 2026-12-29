// The presets and their sizes come from T3 Code (MIT, Copyright (c) 2026
// T3 Tools Inc.), which took them from Chromium. See THIRD_PARTY_NOTICES.

export const viewportPresets = {
  "iphone-se": { label: "iPhone SE", width: 375, height: 667 },
  "iphone-xr": { label: "iPhone XR", width: 414, height: 896 },
  "iphone-12-pro": { label: "iPhone 12 Pro", width: 390, height: 844 },
  "iphone-14-pro-max": { label: "iPhone 14 Pro Max", width: 430, height: 932 },
  "pixel-7": { label: "Pixel 7", width: 412, height: 915 },
  "samsung-galaxy-s8-plus": {
    label: "Samsung Galaxy S8+",
    width: 360,
    height: 740,
  },
  "samsung-galaxy-s20-ultra": {
    label: "Samsung Galaxy S20 Ultra",
    width: 412,
    height: 915,
  },
  "ipad-mini": { label: "iPad Mini", width: 768, height: 1024 },
  "ipad-air": { label: "iPad Air", width: 820, height: 1180 },
  "ipad-pro": { label: "iPad Pro", width: 1024, height: 1366 },
  "surface-pro-7": { label: "Surface Pro 7", width: 912, height: 1368 },
} as const

export type ViewportPreset = keyof typeof viewportPresets

export const viewportPresetIds = Object.keys(
  viewportPresets
) as ViewportPreset[]

export type Size = { width: number; height: number }

/** How large a tab's page is: what shows it, or a size of its own. */
export type Viewport =
  | { mode: "fill" }
  | ({ mode: "freeform" } & Size)
  | { mode: "preset"; preset: ViewportPreset; isLandscape: boolean }

export const FILL: Viewport = { mode: "fill" }
/** The page's size until something shows it. */
export const DEFAULT_SIZE: Size = { width: 1280, height: 800 }
export const MIN_SIDE = 240
export const MAX_SIDE = 3840

/** The page's size in CSS pixels, given the room of whatever shows it. */
export function pageSize(viewport: Viewport, room: Size | undefined): Size {
  if (viewport.mode === "freeform") {
    return { width: viewport.width, height: viewport.height }
  }
  if (viewport.mode === "preset") {
    const { width, height } = viewportPresets[viewport.preset]
    return viewport.isLandscape
      ? { width: height, height: width }
      : { width, height }
  }
  const side = (value: number) =>
    Math.round(Math.min(MAX_SIDE, Math.max(MIN_SIDE, value)))
  const { width, height } = room ?? DEFAULT_SIZE
  return { width: side(width), height: side(height) }
}

/** Fits a page in the room there is, centered and never enlarged. */
export function fitPage(page: Size, room: Size): Size & { scale: number } {
  const scale = Math.min(1, room.width / page.width, room.height / page.height)
  return { width: page.width * scale, height: page.height * scale, scale }
}

export function describeViewport(viewport: Viewport): string {
  if (viewport.mode === "fill") return "Fill the view"
  if (viewport.mode === "freeform") {
    return `${viewport.width} × ${viewport.height}`
  }
  return viewportPresets[viewport.preset].label
}
