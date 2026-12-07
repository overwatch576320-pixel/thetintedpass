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
