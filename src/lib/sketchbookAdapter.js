import { bookCollection, homepageBookSlides } from "../data/bookCollection";
import { defaultSketchbookConfig } from "../data/defaultSketchbook";

export const PERMANENT_BOOK_ORDER = homepageBookSlides.map((b) => b.id);
const BASE_BOOKS_BY_ID = new Map(bookCollection.map((b) => [b.id, b]));
const LEGACY_CONTENT_STORAGE_KEY = "the_tinted_pass_recreation_content_v3";

export const SKETCHBOOK_PAGE_TYPES = [
  { id: "full_artwork", label: "Full-Page Artwork" },
  { id: "photo_field_notes", label: "Photo & Field Notes" },
  { id: "sketch_annotation", label: "Sketch & Annotations" },
  { id: "two_image_spread", label: "Two-Image Spread" },
  { id: "map_route", label: "Map & Route Study" },
  { id: "material_study", label: "Material & Pigment Study" },
  { id: "editorial", label: "Editorial Folio" },
  { id: "blank_cotton", label: "Blank Cotton Paper" },
];

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function isSafeSketchbookUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeAdditionalImages(rawList, legacySecondary = null) {
  const normalized = [];
  if (Array.isArray(rawList)) {
    for (let i = 0; i < rawList.length; i += 1) {
      const entry = rawList[i];
      if (typeof entry === "string" && isSafeSketchbookUrl(entry)) {
        normalized.push({
          id: `extra-${i + 1}`,
          url: entry.trim(),
          mediaId: null,
          caption: "",
        });
      } else if (isPlainObject(entry) && typeof entry.url === "string" && isSafeSketchbookUrl(entry.url)) {
        normalized.push({
          id: entry.id || `extra-${i + 1}`,
          url: entry.url.trim(),
          mediaId: entry.mediaId || null,
          caption: typeof entry.caption === "string" ? entry.caption : "",
        });
      }
    }
  }
  if (normalized.length === 0 && typeof legacySecondary === "string" && isSafeSketchbookUrl(legacySecondary)) {
    normalized.push({
      id: "extra-secondary",
      url: legacySecondary.trim(),
      mediaId: null,
      caption: "",
    });
  }
  return normalized.slice(0, 6);
}

export function normalizePageRecord(page, idx = 0) {
  const p = isPlainObject(page) ? page : {};
  const mainImage =
    isSafeSketchbookUrl(p.imageUrl)
      ? p.imageUrl.trim()
      : isSafeSketchbookUrl(p.image)
      ? p.image.trim()
      : null;
  const template = p.template || p.pageType || (p.isBlank ? "blank_cotton" : "full_artwork");
  const isBlank = Boolean(p.isBlank || template === "blank_cotton");
  const fullBleed =
    typeof p.fullBleed === "boolean" ? p.fullBleed : template === "full_artwork";
  const order = Number.isInteger(p.order)
    ? p.order
    : Number.isInteger(p.pageNumber)
    ? p.pageNumber
    : idx + 1;

  const additionalImages = normalizeAdditionalImages(p.additionalImages, p.secondaryImage);

  return {
    ...p,
    id: typeof p.id === "string" && p.id.trim() ? p.id.trim() : `page-${idx + 1}`,
    title: typeof p.title === "string" ? p.title : `Folio ${idx + 1}`,
    template,
    pageType: template,
    text:
      typeof p.text === "string"
        ? p.text
        : typeof p.description === "string"
        ? p.description
        : "",
    imageUrl: mainImage,
    image: mainImage,
    imageMediaId: typeof p.imageMediaId === "string" ? p.imageMediaId : null,
    additionalImages,
    secondaryImage: additionalImages[0]?.url || (isSafeSketchbookUrl(p.secondaryImage) ? p.secondaryImage.trim() : null),
    caption: typeof p.caption === "string" ? p.caption : "",
    credits: typeof p.credits === "string" ? p.credits : "",
    location: typeof p.location === "string" ? p.location : "",
    date: typeof p.date === "string" ? p.date : "",
    pullQuote: typeof p.pullQuote === "string" ? p.pullQuote : typeof p.quote === "string" ? p.quote : "",
    order,
    pageNumber: order,
    published: p.published === false ? false : true,
    isBlank,
    fullBleed,
    annotations: Array.isArray(p.annotations) ? p.annotations : [],
    swatches: Array.isArray(p.swatches) ? p.swatches : [],
  };
}

/**
 * Builds the canonical five-book document matching exact homepage book identities,
 * cover artwork, ImageKit folders, and display ordering (`homepageBookSlides`).
 */
export function buildBaselineSketchbookDocument() {
  const now = new Date().toISOString();
  const books = homepageBookSlides.map((baseBook, idx) => ({
    id: baseBook.id,
    title: baseBook.title,
    subtitle: (baseBook.categories || []).slice(0, 2).join(" · "),
    description: "",
    endpaperTitle: baseBook.title,
    spineTitle: baseBook.title,
    cover: baseBook.cover,
    coverImage: baseBook.cover,
    coverMediaId: null,
    fallbackCover: baseBook.fallbackCover || null,
    coverColor: baseBook.coverColor,
    edgeColor: baseBook.edgeColor,
    assetFolder: baseBook.assetFolder,
    categories: Array.isArray(baseBook.categories) ? [...baseBook.categories] : [],
    displayOrder: idx + 1,
    published: true,
    createdAt: now,
    updatedAt: now,
    pages: Array.isArray(baseBook.pages)
      ? baseBook.pages.map((p, pIdx) => normalizePageRecord(p, pIdx))
      : [],
  }));

  return {
    enabled: defaultSketchbookConfig.enabled !== false,
    sectionEyebrow: "FIELD NOTES FROM THE HIMALAYAS",
    sectionHeading: "A Journal of Seeing",
    sectionIntro:
      "An interactive, tactile record of field sketches, mineral pigment washes, and high-altitude observations made along the passes.",
    bookTitle: defaultSketchbookConfig.bookTitle,
    bookSubtitle: defaultSketchbookConfig.bookSubtitle,
    coverEyebrow: "TRANS-HIMALAYAN ATELIER · 2026",
    coverColor: defaultSketchbookConfig.coverColor,
    coverImage: defaultSketchbookConfig.coverImage,
    books,
    pages: defaultSketchbookConfig.pages.map((p, i) => normalizePageRecord(p, i)),
  };
}

/**
 * Merges a raw D1/storage document onto the 5 permanent book identities cleanly,
 * ensuring all 5 canonical books exist with unique `1..5` displayOrder & normalized pages.
 */
export function normalizeFiveBookDocument(rawDoc) {
  const baseline = buildBaselineSketchbookDocument();
  if (!isPlainObject(rawDoc)) return baseline;

  const incomingBooks = Array.isArray(rawDoc.books) ? rawDoc.books : [];
  const incomingById = new Map(
    incomingBooks.filter((b) => isPlainObject(b) && b.id).map((b) => [b.id, b])
  );

  const usedOrders = new Set();
  const mergedBooks = baseline.books.map((baseBook, defaultIdx) => {
    const incoming = incomingById.get(baseBook.id);
    if (!incoming) return baseBook;

    const rawCover = incoming.cover ?? incoming.coverImage;
    const resolvedCover =
      rawCover === null
        ? null
        : isSafeSketchbookUrl(rawCover)
        ? rawCover.trim()
        : baseBook.cover;

    const rawFallback = isSafeSketchbookUrl(incoming.fallbackCover)
      ? incoming.fallbackCover.trim()
      : baseBook.fallbackCover;

    let displayOrder = Number(incoming.displayOrder);
    if (!Number.isInteger(displayOrder) || displayOrder < 1 || displayOrder > 5 || usedOrders.has(displayOrder)) {
      displayOrder = defaultIdx + 1;
      while (usedOrders.has(displayOrder) && displayOrder <= 5) {
        displayOrder += 1;
      }
    }
    usedOrders.add(displayOrder);

    const normalizedPages = Array.isArray(incoming.pages)
      ? incoming.pages.map((p, pIdx) => normalizePageRecord(p, pIdx))
      : baseBook.pages;

    return {
      ...baseBook,
      ...incoming,
      id: baseBook.id,
      title:
        typeof incoming.title === "string" && incoming.title.trim()
          ? incoming.title.trim()
          : baseBook.title,
      subtitle: typeof incoming.subtitle === "string" ? incoming.subtitle : baseBook.subtitle,
      description: typeof incoming.description === "string" ? incoming.description : baseBook.description,
      endpaperTitle:
        typeof incoming.endpaperTitle === "string" && incoming.endpaperTitle.trim()
          ? incoming.endpaperTitle.trim()
          : typeof incoming.title === "string" && incoming.title.trim()
          ? incoming.title.trim()
          : baseBook.endpaperTitle,
      spineTitle:
        typeof incoming.spineTitle === "string" && incoming.spineTitle.trim()
          ? incoming.spineTitle.trim()
          : typeof incoming.title === "string" && incoming.title.trim()
          ? incoming.title.trim()
          : baseBook.spineTitle,
      cover: resolvedCover || baseBook.cover,
      coverImage: resolvedCover || baseBook.coverImage,
      coverMediaId: typeof incoming.coverMediaId === "string" ? incoming.coverMediaId : null,
      fallbackCover: rawFallback,
      coverColor: typeof incoming.coverColor === "string" && incoming.coverColor ? incoming.coverColor : baseBook.coverColor,
      edgeColor: typeof incoming.edgeColor === "string" && incoming.edgeColor ? incoming.edgeColor : baseBook.edgeColor,
      assetFolder: BASE_BOOKS_BY_ID.get(baseBook.id)?.assetFolder || baseBook.assetFolder,
      categories: Array.isArray(incoming.categories) ? incoming.categories : baseBook.categories,
      displayOrder,
      published: typeof incoming.published === "boolean" ? incoming.published : true,
      createdAt: typeof incoming.createdAt === "string" ? incoming.createdAt : baseBook.createdAt,
      updatedAt: typeof incoming.updatedAt === "string" ? incoming.updatedAt : baseBook.updatedAt,
      pages: normalizedPages,
    };
  });

  mergedBooks.sort((a, b) => a.displayOrder - b.displayOrder);

  return {
    ...baseline,
    ...rawDoc,
    enabled: typeof rawDoc.enabled === "boolean" ? rawDoc.enabled : baseline.enabled,
    coverImage: isSafeSketchbookUrl(rawDoc.coverImage) ? rawDoc.coverImage.trim() : baseline.coverImage,
    books: mergedBooks,
    pages: Array.isArray(rawDoc.pages)
      ? rawDoc.pages.map((p, idx) => normalizePageRecord(p, idx))
      : baseline.pages,
  };
}

/**
 * Prepares a five-book document for D1 persistence and detects any forbidden inline `data:` blobs.
 */
export function prepareSketchbookForD1(sketchbookDoc) {
  const normalized = normalizeFiveBookDocument(sketchbookDoc);
  const dataUriLocations = [];

  for (const book of normalized.books) {
    for (const key of ["cover", "coverImage", "fallbackCover"]) {
      const val = book[key];
      if (typeof val === "string" && val.trim().startsWith("data:")) {
        dataUriLocations.push(`${book.title} (${key})`);
      }
    }
    for (const page of book.pages || []) {
      for (const key of ["image", "imageUrl", "secondaryImage"]) {
        const val = page[key];
        if (typeof val === "string" && val.trim().startsWith("data:")) {
          dataUriLocations.push(`${book.title} · ${page.title || page.id} (${key})`);
        }
      }
      for (const extra of page.additionalImages || []) {
        if (typeof extra?.url === "string" && extra.url.trim().startsWith("data:")) {
          dataUriLocations.push(`${book.title} · ${page.title || page.id} (additional image)`);
        }
      }
    }
  }

  return { payload: normalized, dataUriLocations };
}

function slideSignature(slides) {
  return JSON.stringify(
    slides.map((b) => ({
      id: b.id,
      title: b.title,
      subtitle: b.subtitle || "",
      cover: b.cover || "",
      coverColor: b.coverColor || "",
      edgeColor: b.edgeColor || "",
      pages: (b.pages || []).map((p) => ({
        id: p.id,
        order: p.order,
        title: p.title || "",
        caption: p.caption || "",
        text: p.text || "",
        imageUrl: p.imageUrl || p.image || "",
        template: p.template || p.pageType || "full_artwork",
        fullBleed: p.fullBleed !== false,
        isBlank: Boolean(p.isBlank),
      })),
    }))
  );
}

const BASELINE_SLIDES_SIGNATURE = slideSignature(homepageBookSlides);

/**
 * Pure Data Adapter:
 * Converts CMS five-book Sketchbook data into exact slide props expected by
 * `SwiperCoverflowCarousel` -> `PhysicalBook3D` -> `ReferenceSketchbookReader`.
 * Strictly filters hidden books/pages unless `allowUnpublished` is true (Admin Preview).
 * Preserves the exact `homepageBookSlides` reference when unchanged so initial D1 sync
 * causes zero Swiper re-mounts or visual flicker.
 */
export function adaptPublishedSketchbookToSlides(sketchbookDoc, { allowUnpublished = false } = {}) {
  if (!isPlainObject(sketchbookDoc) || !Array.isArray(sketchbookDoc.books) || sketchbookDoc.books.length === 0) {
    return {
      slides: homepageBookSlides,
      isBaselineDefault: true,
      signature: BASELINE_SLIDES_SIGNATURE,
    };
  }

  const normalized = normalizeFiveBookDocument(sketchbookDoc);
  const adapted = normalized.books
    .filter((book) => allowUnpublished || book.published === true)
    .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0))
    .map((book) => {
      const baseBook = BASE_BOOKS_BY_ID.get(book.id);
      const visiblePages = (Array.isArray(book.pages) ? book.pages : [])
        .filter((p) => allowUnpublished || (p && p.published === true))
        .map((p, idx) => normalizePageRecord(p, idx))
        .sort((a, b) => Number(a.order || 0) - Number(b.order || 0));

      return {
        ...(baseBook || {}),
        id: book.id,
        title: book.title,
        subtitle: book.subtitle || "",
        description: book.description || "",
        endpaperTitle: book.endpaperTitle || book.title,
        spineTitle: book.spineTitle || book.title,
        assetFolder: book.assetFolder || baseBook?.assetFolder || "",
        categories: Array.isArray(book.categories) ? book.categories : baseBook?.categories || [],
        cover: book.cover || book.coverImage || baseBook?.cover || null,
        fallbackCover: book.fallbackCover || baseBook?.fallbackCover || null,
        coverColor: book.coverColor || baseBook?.coverColor || "#54524d",
        edgeColor: book.edgeColor || baseBook?.edgeColor || "#2d2c28",
        pages: visiblePages,
      };
    });

  const sig = slideSignature(adapted);
  if (sig === BASELINE_SLIDES_SIGNATURE) {
    return {
      slides: homepageBookSlides,
      isBaselineDefault: true,
      signature: BASELINE_SLIDES_SIGNATURE,
    };
  }

  return {
    slides: adapted,
    isBaselineDefault: false,
    signature: sig,
  };
}

/**
 * Inspects legacy Sketchbook data (`localStorage.the_tinted_pass_recreation_content_v3.sketchbook`
 * and curated `defaultSketchbookConfig.pages`) non-destructively against the D1 draft.
 */
export function inspectLegacySketchbookForImport(currentDraftDoc) {
  const normalizedDraft = normalizeFiveBookDocument(currentDraftDoc);
  const existingPageIds = new Set();
  for (const b of normalizedDraft.books) {
    for (const p of b.pages || []) {
      if (p?.id) existingPageIds.add(p.id);
    }
  }

  let legacyLocalSketchbook = null;
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(LEGACY_CONTENT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isPlainObject(parsed?.sketchbook)) {
          legacyLocalSketchbook = parsed.sketchbook;
        }
      }
    }
  } catch {
    legacyLocalSketchbook = null;
  }

  const rawPages = Array.isArray(legacyLocalSketchbook?.pages) && legacyLocalSketchbook.pages.length > 0
    ? legacyLocalSketchbook.pages
    : defaultSketchbookConfig.pages;

  const sourceLabel = legacyLocalSketchbook ? "Browser localStorage Sketchbook" : "Curated Legacy Folio Set (defaultSketchbook)";
  const unmappedBase64Pages = [];
  const importablePages = [];

  rawPages.forEach((raw, idx) => {
    if (!isPlainObject(raw)) return;
    const candidateId = raw.id && !existingPageIds.has(`legacy-${raw.id}`)
      ? `legacy-${String(raw.id).replace(/[^A-Za-z0-9_-]/g, "-")}`
      : `legacy-folio-${idx + 1}`;
    if (existingPageIds.has(candidateId)) return;

    const rawImg = raw.imageUrl || raw.image || "";
    const isBase64 = typeof rawImg === "string" && rawImg.trim().startsWith("data:");
    if (isBase64) {
      unmappedBase64Pages.push(raw.title || `Folio ${idx + 1}`);
    }

    const mapped = normalizePageRecord(
      {
        ...raw,
        id: candidateId,
        order: idx + 1,
        pageNumber: idx + 1,
        image: isBase64 ? null : rawImg || null,
        imageUrl: isBase64 ? null : rawImg || null,
        published: raw.published !== false,
      },
      idx
    );
    importablePages.push(mapped);
  });

  return {
    sourceLabel,
    hasLegacyLocalRecord: Boolean(legacyLocalSketchbook),
    hasImportablePages: importablePages.length > 0,
    importablePages,
    unmappedBase64Pages,
  };
}
