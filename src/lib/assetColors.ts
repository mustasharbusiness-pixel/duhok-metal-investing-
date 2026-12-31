// Fixed display color per asset, used by allocation charts wherever an asset breakdown is
// shown (admin fund-wide allocation, investor's own allocation). Kept separate from the asset
// metadata in dmex.ts since it's purely a chart-color concern.
export const ASSET_COLORS: Record<string, string> = {
  XAU: '#d4b46a', // gold
  XAG: '#b9c2cc', // silver
  USD: '#4ade80', // green
  IQD: '#60a5fa', // blue
}

export const colorForAsset = (code: string) => ASSET_COLORS[code] || '#9ca3af'
