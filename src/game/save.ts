import type {
  KapcaiStyle,
  Lang,
  PhotoEntry,
  QualityTier,
  SaveState,
} from '../core/types.ts';

export const SAVE_KEY = 'rempit_kl_save_v1';
export const MAX_ALBUM_PHOTOS = 18;
export const SAVE_VERSION = 1;

const VALID_STICKERS: readonly KapcaiStyle['sticker'][] = [
  'none',
  'racing',
  'stripe',
  'flame',
];
const VALID_EXHAUSTS: readonly KapcaiStyle['exhaust'][] = [
  'stock',
  'open',
  'racing',
];
const VALID_LANGS: readonly Lang[] = ['en', 'bm'];
const VALID_QUALITIES: readonly QualityTier[] = ['low', 'high'];
const MAX_DATA_URL_LEN = 250_000;
// Allow only base64 raster image data URLs in album thumbnails.
export const SAFE_PHOTO_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,/i;

// Baseline save aligned with the authoritative SaveState schema in src/core/types.ts.
export const DEFAULT_SAVE: SaveState = Object.freeze({
  version: SAVE_VERSION,
  cash: 250,
  finesPaid: 0,
  style: Object.freeze({
    paint: 0x1d70b8,
    rim: 0xd9e1ea,
    sticker: 'stripe' as const,
    exhaust: 'stock' as const,
  }) as KapcaiStyle,
  ownedPaints: Object.freeze([0x1d70b8]) as unknown as number[],
  ownedRims: Object.freeze([0xd9e1ea]) as unknown as number[],
  ownedStickers: Object.freeze(['none', 'stripe']) as unknown as KapcaiStyle['sticker'][],
  ownedExhausts: Object.freeze(['stock']) as unknown as KapcaiStyle['exhaust'][],
  album: Object.freeze([]) as unknown as PhotoEntry[],
  bestSprintMs: null,
  deliveriesDone: 0,
  lang: 'en' as const,
  showGloss: true,
  quality: 'high' as const,
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sanitizeHexColor(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  if (v < 0 || v > 0xffffff) return fallback;
  return Math.floor(v);
}

function sanitizeNonNegInt(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return fallback;
  return Math.round(v);
}

function sanitizeEnum<T extends string>(
  v: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v)
    ? (v as T)
    : fallback;
}

function dedupeAppend<T>(items: T[], required: readonly T[]): T[] {
  const out: T[] = [];
  const seen = new Set<T>();
  for (const item of [...required, ...items]) {
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function sanitizePhotoEntry(raw: unknown): PhotoEntry | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (typeof raw.landmarkId !== 'string' || raw.landmarkId.length === 0) return null;
  const stars = raw.stars;
  if (stars !== 1 && stars !== 2 && stars !== 3) return null;
  const timestamp =
    typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) && raw.timestamp >= 0
      ? Math.floor(raw.timestamp)
      : 0;
  const title =
    typeof raw.title === 'string' && raw.title.length > 0 ? raw.title : raw.landmarkId;

  const entry: PhotoEntry = {
    id: raw.id,
    landmarkId: raw.landmarkId,
    title,
    stars,
    timestamp,
  };
  if (
    typeof raw.dataUrl === 'string' &&
    raw.dataUrl.length <= MAX_DATA_URL_LEN &&
    SAFE_PHOTO_DATA_URL_RE.test(raw.dataUrl)
  ) {
    entry.dataUrl = raw.dataUrl;
  }
  return entry;
}

// Keeps the highest-star entries (newest wins ties) when album exceeds MAX_ALBUM_PHOTOS.
function capAlbum(entries: PhotoEntry[]): PhotoEntry[] {
  if (entries.length <= MAX_ALBUM_PHOTOS) return entries;
  const ranked = entries.map((entry, idx) => ({ entry, idx }));
  ranked.sort((a, b) => {
    if (b.entry.stars !== a.entry.stars) return b.entry.stars - a.entry.stars;
    if (b.entry.timestamp !== a.entry.timestamp) return b.entry.timestamp - a.entry.timestamp;
    return b.idx - a.idx;
  });
  const keepIndices = new Set(ranked.slice(0, MAX_ALBUM_PHOTOS).map((r) => r.idx));
  return entries.filter((_, idx) => keepIndices.has(idx));
}

function sanitizeAlbum(raw: unknown): PhotoEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: PhotoEntry[] = [];
  const byLandmark = new Map<string, number>();

  for (const item of raw) {
    const clean = sanitizePhotoEntry(item);
    if (!clean) continue;
    const existingIdx = byLandmark.get(clean.landmarkId);
    if (existingIdx !== undefined) {
      if (clean.stars > out[existingIdx].stars) {
        out[existingIdx] = clean;
      }
      continue;
    }
    byLandmark.set(clean.landmarkId, out.length);
    out.push(clean);
  }
  return capAlbum(out);
}

// Deep-clones DEFAULT_SAVE so callers can safely mutate the returned SaveState.
function cloneDefaultSave(): SaveState {
  return {
    version: DEFAULT_SAVE.version,
    cash: DEFAULT_SAVE.cash,
    finesPaid: DEFAULT_SAVE.finesPaid,
    style: { ...DEFAULT_SAVE.style },
    ownedPaints: [...DEFAULT_SAVE.ownedPaints],
    ownedRims: [...DEFAULT_SAVE.ownedRims],
    ownedStickers: [...DEFAULT_SAVE.ownedStickers],
    ownedExhausts: [...DEFAULT_SAVE.ownedExhausts],
    album: [],
    bestSprintMs: null,
    deliveriesDone: DEFAULT_SAVE.deliveriesDone,
    lang: DEFAULT_SAVE.lang,
    showGloss: DEFAULT_SAVE.showGloss,
    quality: DEFAULT_SAVE.quality,
  };
}

function sanitizeSave(raw: unknown): SaveState {
  if (!isRecord(raw)) return cloneDefaultSave();

  const rawStyle = isRecord(raw.style) ? raw.style : {};
  const style: KapcaiStyle = {
    paint: sanitizeHexColor(rawStyle.paint, DEFAULT_SAVE.style.paint),
    rim: sanitizeHexColor(rawStyle.rim, DEFAULT_SAVE.style.rim),
    sticker: sanitizeEnum(rawStyle.sticker, VALID_STICKERS, DEFAULT_SAVE.style.sticker),
    exhaust: sanitizeEnum(rawStyle.exhaust, VALID_EXHAUSTS, DEFAULT_SAVE.style.exhaust),
  };

  const ownedPaintsRaw = Array.isArray(raw.ownedPaints)
    ? raw.ownedPaints
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 0xffffff)
        .map((v) => Math.floor(v))
    : [];
  const ownedRimsRaw = Array.isArray(raw.ownedRims)
    ? raw.ownedRims
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 0xffffff)
        .map((v) => Math.floor(v))
    : [];
  const ownedStickersRaw = Array.isArray(raw.ownedStickers)
    ? raw.ownedStickers.filter(
        (v): v is KapcaiStyle['sticker'] =>
          typeof v === 'string' && (VALID_STICKERS as readonly string[]).includes(v),
      )
    : [];
  const ownedExhaustsRaw = Array.isArray(raw.ownedExhausts)
    ? raw.ownedExhausts.filter(
        (v): v is KapcaiStyle['exhaust'] =>
          typeof v === 'string' && (VALID_EXHAUSTS as readonly string[]).includes(v),
      )
    : [];

  const bestSprintMs =
    typeof raw.bestSprintMs === 'number' &&
    Number.isFinite(raw.bestSprintMs) &&
    raw.bestSprintMs >= 0
      ? Math.round(raw.bestSprintMs)
      : null;

  return {
    version: SAVE_VERSION,
    cash: sanitizeNonNegInt(raw.cash, DEFAULT_SAVE.cash),
    finesPaid: sanitizeNonNegInt(raw.finesPaid, DEFAULT_SAVE.finesPaid),
    style,
    ownedPaints: dedupeAppend(ownedPaintsRaw, [DEFAULT_SAVE.style.paint, style.paint]),
    ownedRims: dedupeAppend(ownedRimsRaw, [DEFAULT_SAVE.style.rim, style.rim]),
    ownedStickers: dedupeAppend(ownedStickersRaw, [
      'none',
      DEFAULT_SAVE.style.sticker,
      style.sticker,
    ]),
    ownedExhausts: dedupeAppend(ownedExhaustsRaw, [DEFAULT_SAVE.style.exhaust, style.exhaust]),
    album: sanitizeAlbum(raw.album),
    bestSprintMs,
    deliveriesDone: sanitizeNonNegInt(raw.deliveriesDone, DEFAULT_SAVE.deliveriesDone),
    lang: sanitizeEnum(raw.lang, VALID_LANGS, DEFAULT_SAVE.lang),
    showGloss: typeof raw.showGloss === 'boolean' ? raw.showGloss : DEFAULT_SAVE.showGloss,
    quality: sanitizeEnum(raw.quality, VALID_QUALITIES, DEFAULT_SAVE.quality),
  };
}

// Accessing globalThis.localStorage itself can throw SecurityError in locked-down browsers.
function safeGetLocalStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Reports whether a save entry already exists in storage before first-visit defaults run.
export function hasSavedState(storage?: Pick<Storage, 'getItem'>): boolean {
  const store = storage ?? safeGetLocalStorage();
  if (!store) return false;
  try {
    return store.getItem(SAVE_KEY) !== null;
  } catch {
    return false;
  }
}

// Loads and deeply sanitizes SaveState from localStorage (never throws on corruption).
export function loadSave(storage?: Pick<Storage, 'getItem'>): SaveState {
  const store = storage ?? safeGetLocalStorage();
  if (!store) return cloneDefaultSave();
  try {
    const raw = store.getItem(SAVE_KEY);
    if (typeof raw !== 'string' || raw.length === 0) {
      return cloneDefaultSave();
    }
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSave(parsed);
  } catch {
    return cloneDefaultSave();
  }
}

// Sanitizes, caps album to MAX_ALBUM_PHOTOS, and writes JSON safely to storage.
export function persistSave(
  s: SaveState,
  storage?: Pick<Storage, 'setItem'>,
): boolean {
  const store = storage ?? safeGetLocalStorage();
  if (!store) return false;
  try {
    const clean = sanitizeSave(s);
    store.setItem(SAVE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

// Replaces lower-star photo for the same landmark or appends, keeping album capped at 18.
export function addAlbumPhoto(s: SaveState, entry: PhotoEntry): SaveState {
  const next = sanitizeSave(s);
  const clean = sanitizePhotoEntry(entry);
  if (!clean) return next;

  const existingIdx = next.album.findIndex((p) => p.landmarkId === clean.landmarkId);
  if (existingIdx >= 0) {
    if (clean.stars > next.album[existingIdx].stars) {
      next.album[existingIdx] = clean;
    }
  } else {
    next.album.push(clean);
  }
  next.album = capAlbum(next.album);
  return next;
}
