/** Design tokens & limits. */
export const COLORS = {
  cream: '#FAF6ED',
  pink: '#E8B9C9',
  lavender: '#C8B8E0',
  mint: '#B9D5C4',
  butter: '#EAD4A0',
  cocoa: '#897568',
} as const;

export const LIMITS = {
  nicknameMin: 2,
  nicknameMax: 15,
  passwordMin: 8,
  uploadMaxBytes: 5 * 1024 * 1024,
  uploadMimes: ['image/png', 'image/jpeg', 'image/webp'] as const,
  budgetMax: 1_000_000,
  priceMax: 100_000,
  stockMax: 9_999,
  shelvesMax: 8,
  decalsMax: 30,
  autosaveDebounceMs: 1500,
} as const;

/** Bundled library images under public/assets. */
export const LIBRARY = {
  brand: ['logo-symbol.png', 'app-icon.png', 'logo-full.png', 'logo-wordmark.png'],
  characters: [
    'character-hamster.png',
    'character-penguin.png',
    'character-tiger.png',
    'character-vending.png',
  ],
  stickers: [
    'sticker-ribbon.png',
    'sticker-heart.png',
    'sticker-star.png',
    'sticker-flower.png',
    'sticker-strawberry.png',
    'sticker-cherry.png',
    'sticker-cloud.png',
    'sticker-moon.png',
    'sticker-candy.png',
    'sticker-sparkle.png',
  ],
} as const;

/** URL for a bundled asset, respecting Vite base (GitHub Pages sub-path). */
export function libraryUrl(file: string): string {
  return `${import.meta.env.BASE_URL}assets/${file}`;
}
