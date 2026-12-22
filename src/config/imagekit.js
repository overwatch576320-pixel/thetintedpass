/**
 * Central ImageKit configuration and asset structure for The Tinted Pass.
 *
 * Expected ImageKit folder hierarchy:
 * thetintedpass/
 * ├── books/
 * │   ├── 01-artist-behind-the-pass/ (cover.jpg, pages/)
 * │   ├── 02-the-journeys/           (cover.jpg, pages/)
 * │   ├── 03-the-living-atlas/       (cover.jpg, pages/)
 * │   ├── 04-artists-fieldwork/      (cover.jpg, pages/)
 * │   └── 05-field-notes-and-stories/(cover.jpg, pages/)
 * ├── site/
 * │   ├── backgrounds/
 * │   ├── brand/
 * │   └── shared-images/
 * └── journeys/
 *     ├── maps/
 *     └── expedition-images/
 *
 * Future page image naming convention:
 * page-001-description.jpg, page-002-description.jpg, page-003-description.jpg
 */

export const IMAGEKIT_BASE_URL = "https://ik.imagekit.io/thetintedpass/thetintedpass";

export const IMAGEKIT_FOLDERS = {
  books: {
    artistBehindThePass: "books/01-artist-behind-the-pass",
    theJourneys: "books/02-the-journeys",
    theLivingAtlas: "books/03-the-living-atlas",
    artistsFieldwork: "books/04-artists-fieldwork",
    fieldNotesAndStories: "books/05-field-notes-and-stories",
  },
  site: {
    backgrounds: "site/backgrounds",
    brand: "site/brand",
    sharedImages: "site/shared-images",
  },
  journeys: {
    maps: "journeys/maps",
    expeditionImages: "journeys/expedition-images",
  },
};

/**
 * Resolves a future ImageKit asset path with optional transformation parameters.
 * Never invents URLs for un-uploaded local paths, and applies transformations
 * only when explicitly requested and an actual ImageKit URL or uploaded path exists.
 *
 * @param {string | null | undefined} imagePath
 * @param {number} [width=720]
 * @param {{ transform?: boolean, quality?: number }} [options]
 * @returns {string | null}
 */
export function getOptimizedImageUrl(imagePath, width = 720, options = {}) {
  if (!imagePath || typeof imagePath !== "string") return null;

  const trimmed = imagePath.trim();
  if (!trimmed) return null;

  const { transform = false, quality = 82 } = options;
  const isRemoteImageKit = trimmed.startsWith(IMAGEKIT_BASE_URL);

  // Leave local/relative assets untouched (do not guess un-uploaded ImageKit paths)
  if (!isRemoteImageKit && (trimmed.startsWith("/") || trimmed.startsWith("http"))) {
    return trimmed;
  }

  const fullUrl = isRemoteImageKit
    ? trimmed
    : `${IMAGEKIT_BASE_URL}/${trimmed.replace(/^\/+/, "")}`;

  if (!transform || fullUrl.includes("?tr=")) {
    return fullUrl;
  }

  const separator = fullUrl.includes("?") ? "&" : "?";
  return `${fullUrl}${separator}tr=w-${width},f-auto,q-${quality}`;
}

/**
 * Applies fast ImageKit format/quality/resize transforms (`f-auto`, WebP/AVIF)
 * to any ImageKit asset URL under `https://ik.imagekit.io/thetintedpass/`,
 * while leaving bundled/relative fallback URLs untouched.
 */
export function resolveCmsImageUrl(src, { width = 1200, quality = 84 } = {}) {
  if (!src || typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("https://ik.imagekit.io/thetintedpass/")) {
    if (trimmed.includes("?tr=") || trimmed.includes("&tr=")) {
      return trimmed;
    }
    const separator = trimmed.includes("?") ? "&" : "?";
    return `${trimmed}${separator}tr=w-${width},f-auto,q-${quality}`;
  }

  return trimmed;
}

export const DEFAULT_EXPLORE_MAP_SRC = "/editorial/himalayan_landscape_painting_v2_1796665678063.jpg";
export const DEFAULT_EXPLORE_MARKER_SRC = "/editorial/artist-easel-marker.png";

/**
 * Pre-fetches and decodes Explore Ladakh map assets off the main thread
 * so route transitions render the map immediately without visual lag.
 */
export function preloadExploreMapAssets(content = null, isMobile = false) {
  if (typeof window === "undefined") return;
  const width = isMobile ? 1080 : 1440;
  const cmsMapSrc = resolveCmsImageUrl(content?.assets?.exploreMapArea?.src, { width, quality: 84 });
  if (cmsMapSrc) {
    loadDecodedImage(cmsMapSrc, DEFAULT_EXPLORE_MAP_SRC);
  } else {
    loadDecodedImage(DEFAULT_EXPLORE_MAP_SRC);
  }
  loadDecodedImage(DEFAULT_EXPLORE_MARKER_SRC);
}

export const MOBILE_COVER_IMAGE_WIDTH = 560;
export const DESKTOP_COVER_IMAGE_WIDTH = 640;

/**
 * Resolves the responsive ImageKit cover URL (w-560 on mobile, w-640 on desktop,
 * f-auto, q-84) while preserving local fallback paths untouched.
 */
export function getResponsiveBookCoverUrl(book = {}, isMobile = false) {
  const width = isMobile ? MOBILE_COVER_IMAGE_WIDTH : DESKTOP_COVER_IMAGE_WIDTH;
  const primary = getOptimizedImageUrl(book.cover || book.image, width, {
    transform: true,
    quality: 84,
  });
  return primary || book.fallbackCover || null;
}

const decodedImageCache = new Map();
const pendingImageDecodes = new Map();

/**
 * Stores an already-loaded HTMLImageElement after ensuring off-thread decode
 * completes cleanly so subsequent canvas/WebGL consumers can draw synchronously.
 */
export function cacheDecodedImage(src, imgEl) {
  if (!src || !imgEl || !imgEl.complete || imgEl.naturalWidth <= 0) {
    return Promise.resolve(null);
  }
  const existing = decodedImageCache.get(src);
  if (existing && existing.complete && existing.naturalWidth > 0) {
    return Promise.resolve(existing);
  }

  if (pendingImageDecodes.has(src)) {
    return pendingImageDecodes.get(src);
  }

  const promise = (typeof imgEl.decode === "function"
    ? imgEl.decode().catch(() => {})
    : Promise.resolve()
  )
    .then(() => {
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        decodedImageCache.set(src, imgEl);
        return imgEl;
      }
      return null;
    })
    .finally(() => {
      pendingImageDecodes.delete(src);
    });

  pendingImageDecodes.set(src, promise);
  return promise;
}

/**
 * Returns a previously decoded HTMLImageElement synchronously if resident in cache.
 */
export function getCachedDecodedImage(src) {
  if (!src) return null;
  const cached = decodedImageCache.get(src);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  return null;
}

function fetchAndDecodeSingle(src) {
  if (!src) return Promise.resolve(null);
  const cached = getCachedDecodedImage(src);
  if (cached) return Promise.resolve(cached);

  if (pendingImageDecodes.has(src)) {
    return pendingImageDecodes.get(src);
  }

  const promise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";

    const finalize = () => {
      if (img.naturalWidth <= 0) {
        resolve(null);
        return;
      }
      if (typeof img.decode === "function") {
        img
          .decode()
          .catch(() => {})
          .finally(() => {
            if (img.complete && img.naturalWidth > 0) {
              decodedImageCache.set(src, img);
              resolve(img);
            } else {
              resolve(null);
            }
          });
      } else {
        decodedImageCache.set(src, img);
        resolve(img);
      }
    };

    img.onload = finalize;
    img.onerror = () => resolve(null);
    img.src = src;

    if (img.complete && img.naturalWidth > 0) {
      finalize();
    }
  }).finally(() => {
    pendingImageDecodes.delete(src);
  });

  pendingImageDecodes.set(src, promise);
  return promise;
}

/**
 * Loads and decodes an image off the main thread, deduplicating concurrent requests
 * and falling back gracefully to a local asset if provided.
 */
export async function loadDecodedImage(primarySrc, fallbackSrc = null) {
  const cachedPrimary = getCachedDecodedImage(primarySrc);
  if (cachedPrimary) return cachedPrimary;

  if (primarySrc) {
    const primaryImg = await fetchAndDecodeSingle(primarySrc);
    if (primaryImg) return primaryImg;
  }

  if (fallbackSrc && fallbackSrc !== primarySrc) {
    const cachedFallback = getCachedDecodedImage(fallbackSrc);
    if (cachedFallback) return cachedFallback;
    return fetchAndDecodeSingle(fallbackSrc);
  }

  return null;
}

/**
 * Sorts a book's pages array using explicit numeric page order (`order` / `pageNumber`)
 * rather than alphabetical filename sorting.
 *
 * @param {Array} [pages=[]]
 * @returns {Array}
 */
export function sortBookPages(pages = []) {
  if (!Array.isArray(pages) || pages.length === 0) return [];
  return pages
    .map((page, idx) => ({ page, idx }))
    .sort((a, b) => {
      const orderA = a.page?.order ?? a.page?.pageNumber ?? a.idx + 1;
      const orderB = b.page?.order ?? b.page?.pageNumber ?? b.idx + 1;
      return orderA - orderB || a.idx - b.idx;
    })
    .map(({ page }) => page);
}
