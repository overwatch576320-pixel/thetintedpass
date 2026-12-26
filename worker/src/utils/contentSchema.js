const MAX_D1_DOCUMENT_BYTES = 1_500_000;
const MAX_TEXT_FIELD_LENGTH = 20_000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const encoder = new TextEncoder();

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasForbiddenObjectKeys(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenObjectKeys(item, depth + 1));
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenObjectKeys(value[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Validates that any image or link URL is either null/empty, a root-relative path,
 * or an HTTPS URL (plus http://localhost in dev if needed). Rejects `javascript:` and inline `data:` blobs.
 */
export function isSafeAssetUrl(value) {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateSerializedByteLimit(obj) {
  const json = JSON.stringify(obj);
  const bytes = encoder.encode(json).byteLength;
  if (bytes > MAX_D1_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: `Document exceeds maximum safe D1 JSON size (${bytes} > ${MAX_D1_DOCUMENT_BYTES} bytes)`,
    };
  }
  return { ok: true, json, bytes };
}

export function validateWebsiteContentDocument(doc) {
  if (!isPlainObject(doc)) {
    return { ok: false, error: "Website content document must be a JSON object" };
  }

  if (hasForbiddenObjectKeys(doc)) {
    return { ok: false, error: "Website content document contains disallowed property names" };
  }

  const textFields = [
    "seasonalLabel",
    "geoStrip",
    "headerWordmark",
    "heroHeading",
    "heroParagraph",
    "philosophyHeadline",
    "philosophyIntro",
    "manifestoHeading",
    "manifestoBody",
    "journeyHeading",
    "journeyIntro",
    "exploreHeading",
    "exploreIntro",
    "artHeading",
    "artIntro",
    "contactHeading",
    "contactIntro",
    "contactEmail",
    "contactPhone",
    "whatsappNumber",
    "instagramHandle",
    "contactAddress",
    "contactEyebrow",
    "contactCohortLabel",
    "contactCohortStatus",
    "contactCohortCount",
    "contactCohortUnit",
    "contactPhoneLabel",
    "contactPhoneTitle",
    "contactWhatsappLabel",
    "contactWhatsappTitle",
    "contactWhatsappSubtitle",
    "contactWhatsappMessage",
    "contactEmailLabel",
    "contactFormTitle",
    "contactFormSubtitle",
    "contactFormBadge",
    "contactFormNameLabel",
    "contactFormNamePlaceholder",
    "contactFormEmailLabel",
    "contactFormEmailPlaceholder",
    "contactFormPhoneLabel",
    "contactFormPhonePlaceholder",
    "contactFormCountryLabel",
    "contactFormCountryPlaceholder",
    "contactFormNoteLabel",
    "contactFormNotePlaceholder",
    "contactSubmitLabel",
    "contactWhatsappButtonLabel",
    "contactSuccessTitle",
    "contactSuccessBody",
    "contactResetButtonLabel",
  ];

  for (const field of textFields) {
    if (doc[field] !== undefined && doc[field] !== null) {
      if (typeof doc[field] !== "string") {
        return { ok: false, error: `Website content field '${field}' must be text` };
      }
      if (doc[field].length > MAX_TEXT_FIELD_LENGTH) {
        return {
          ok: false,
          error: `Website content field '${field}' exceeds maximum length (${MAX_TEXT_FIELD_LENGTH} chars)`,
        };
      }
    }
  }

  if (doc.whatsappLink !== undefined && !isSafeAssetUrl(doc.whatsappLink)) {
    return { ok: false, error: "WhatsApp link must be an HTTPS URL or empty" };
  }

  if (doc.assets !== undefined) {
    if (!isPlainObject(doc.assets)) {
      return { ok: false, error: "Website content assets must be an object map" };
    }
    for (const [slotId, slot] of Object.entries(doc.assets)) {
      if (!isPlainObject(slot)) {
        return { ok: false, error: `Asset slot '${slotId}' must be an object` };
      }
      if (!isSafeAssetUrl(slot.src)) {
        return { ok: false, error: `Asset slot '${slotId}' contains an unsafe or unsupported src URL` };
      }
    }
  }

  for (const arrayField of ["expeditions", "landmarks", "artPractices", "journalEntries"]) {
    if (doc[arrayField] !== undefined && !Array.isArray(doc[arrayField])) {
      return { ok: false, error: `Website content '${arrayField}' must be an array` };
    }
  }

  return validateSerializedByteLimit(doc);
}

export const PERMANENT_BOOK_IDS = [
  "artist-behind-the-pass",
  "the-journeys",
  "the-living-atlas",
  "artists-fieldwork",
  "field-notes-and-stories",
];
const PERMANENT_BOOK_ID_SET = new Set(PERMANENT_BOOK_IDS);
const SAFE_PAGE_ID_REGEX = /^[A-Za-z0-9_-]{1,80}$/;

function validatePageObject(page, bookLabel, { strictPages = false, seenPageIds = null } = {}) {
  if (!isPlainObject(page)) {
    return `${bookLabel} contains an invalid page entry`;
  }

  if (strictPages) {
    if (typeof page.id !== "string" || !SAFE_PAGE_ID_REGEX.test(page.id.trim())) {
      return `${bookLabel} contains a page with an invalid or missing id`;
    }
    const cleanId = page.id.trim();
    if (seenPageIds) {
      if (seenPageIds.has(cleanId)) {
        return `Duplicate page id '${cleanId}' detected across the sketchbook collection`;
      }
      seenPageIds.add(cleanId);
    }

    const orderVal = page.order ?? page.pageNumber;
    if (orderVal !== undefined && (!Number.isInteger(orderVal) || orderVal < 1 || orderVal > 500)) {
      return `${bookLabel} page '${cleanId}' has an invalid display order`;
    }
    if (typeof page.published !== "boolean") {
      return `${bookLabel} page '${cleanId}' must declare a boolean published status`;
    }
  }

  if (page.fullBleed !== undefined && typeof page.fullBleed !== "boolean") {
    return `${bookLabel} page 'fullBleed' must be a boolean`;
  }

  const textCaps = [
    ["title", 180],
    ["caption", 500],
    ["text", 8000],
    ["description", 8000],
    ["pullQuote", 600],
    ["quote", 600],
    ["credits", 240],
    ["location", 180],
    ["date", 100],
  ];
  for (const [field, maxLen] of textCaps) {
    if (page[field] !== undefined && page[field] !== null) {
      if (typeof page[field] !== "string") {
        return `${bookLabel} page field '${field}' must be text`;
      }
      if (page[field].length > maxLen) {
        return `${bookLabel} page field '${field}' exceeds maximum length (${maxLen} chars)`;
      }
    }
  }

  if (!isSafeAssetUrl(page.image) || !isSafeAssetUrl(page.imageUrl) || !isSafeAssetUrl(page.secondaryImage)) {
    return `${bookLabel} contains a page with an unsafe image URL`;
  }

  if (page.additionalImages !== undefined) {
    if (!Array.isArray(page.additionalImages) || page.additionalImages.length > 6) {
      return `${bookLabel} page 'additionalImages' must be an array of at most 6 images`;
    }
    for (const extra of page.additionalImages) {
      if (typeof extra === "string") {
        if (!isSafeAssetUrl(extra)) {
          return `${bookLabel} page contains an unsafe additional image URL`;
        }
      } else if (isPlainObject(extra)) {
        if (!isSafeAssetUrl(extra.url)) {
          return `${bookLabel} page contains an unsafe additional image URL`;
        }
      } else {
        return `${bookLabel} page 'additionalImages' contains an invalid entry`;
      }
    }
  }

  return null;
}

export function validateSketchbookDocument(doc, { strictFiveBooks = false } = {}) {
  if (!isPlainObject(doc)) {
    return { ok: false, error: "Sketchbook document must be a JSON object" };
  }

  if (hasForbiddenObjectKeys(doc)) {
    return { ok: false, error: "Sketchbook document contains disallowed property names" };
  }

  if (doc.coverImage !== undefined && !isSafeAssetUrl(doc.coverImage)) {
    return { ok: false, error: "Sketchbook coverImage must use https:// or a relative path" };
  }

  if (strictFiveBooks && !Array.isArray(doc.books)) {
    return { ok: false, error: "Sketchbook document must contain the five-book collection array" };
  }

  if (doc.books !== undefined) {
    if (!Array.isArray(doc.books)) {
      return { ok: false, error: "Sketchbook 'books' must be an array" };
    }

    const seenBookIds = new Set();
    const seenOrders = new Set();
    const seenPageIds = new Set();

    if (strictFiveBooks && doc.books.length !== PERMANENT_BOOK_IDS.length) {
      return {
        ok: false,
        error: `Sketchbook collection must contain exactly the ${PERMANENT_BOOK_IDS.length} permanent books`,
      };
    }

    for (const book of doc.books) {
      if (!isPlainObject(book) || typeof book.id !== "string" || !book.id.trim()) {
        return { ok: false, error: "Each sketchbook book must have a non-empty string id" };
      }

      if (strictFiveBooks) {
        if (!PERMANENT_BOOK_ID_SET.has(book.id)) {
          return { ok: false, error: `Unknown book identity '${book.id}'` };
        }
        if (seenBookIds.has(book.id)) {
          return { ok: false, error: `Duplicate book identity '${book.id}'` };
        }
        seenBookIds.add(book.id);

        if (typeof book.title !== "string" || !book.title.trim() || book.title.length > 140) {
          return { ok: false, error: `Book '${book.id}' requires a title between 1 and 140 characters` };
        }
        if (typeof book.published !== "boolean") {
          return { ok: false, error: `Book '${book.id}' must specify boolean visibility (published)` };
        }
        if (!Number.isInteger(book.displayOrder) || book.displayOrder < 1 || book.displayOrder > 5) {
          return { ok: false, error: `Book '${book.id}' displayOrder must be an integer between 1 and 5` };
        }
        if (seenOrders.has(book.displayOrder)) {
          return { ok: false, error: `Duplicate book displayOrder '${book.displayOrder}'` };
        }
        seenOrders.add(book.displayOrder);
      }

      for (const [field, maxLen] of [
        ["subtitle", 240],
        ["description", 2500],
        ["endpaperTitle", 140],
        ["spineTitle", 80],
      ]) {
        if (book[field] !== undefined && book[field] !== null) {
          if (typeof book[field] !== "string" || book[field].length > maxLen) {
            return { ok: false, error: `Book '${book.id}' field '${field}' is invalid or exceeds ${maxLen} chars` };
          }
        }
      }

      if (!isSafeAssetUrl(book.cover) || !isSafeAssetUrl(book.fallbackCover) || !isSafeAssetUrl(book.coverImage)) {
        return { ok: false, error: `Book '${book.id}' contains an unsafe image URL` };
      }

      if (book.pages !== undefined) {
        if (!Array.isArray(book.pages)) {
          return { ok: false, error: `Book '${book.id}' pages must be an array` };
        }
        for (const page of book.pages) {
          const pageErr = validatePageObject(page, `Book '${book.id}'`, {
            strictPages: strictFiveBooks,
            seenPageIds: strictFiveBooks ? seenPageIds : null,
          });
          if (pageErr) {
            return { ok: false, error: pageErr };
          }
        }
      }
    }

    if (strictFiveBooks) {
      for (const requiredId of PERMANENT_BOOK_IDS) {
        if (!seenBookIds.has(requiredId)) {
          return { ok: false, error: `Missing required permanent book '${requiredId}'` };
        }
      }
    }
  }

  if (doc.pages !== undefined) {
    if (!Array.isArray(doc.pages)) {
      return { ok: false, error: "Sketchbook 'pages' must be an array" };
    }
    for (const page of doc.pages) {
      const pageErr = validatePageObject(page, "Sketchbook");
      if (pageErr) {
        return { ok: false, error: pageErr };
      }
    }
  }

  return validateSerializedByteLimit(doc);
}

/**
 * Strictly allows ONLY books and pages with explicit boolean `published === true`.
 * Missing, null, false, zero, empty string, or malformed values are treated as unpublished.
 * Preserves book `displayOrder` and page `order`/`pageNumber` sorting cleanly.
 */
export function filterPublishedSketchbook(doc) {
  if (!isPlainObject(doc)) return null;

  const filterAndSortPages = (pages) =>
    Array.isArray(pages)
      ? pages
          .filter((p) => isPlainObject(p) && p.published === true)
          .map((p, idx) => ({ p, idx }))
          .sort((a, b) => {
            const ordA = Number(a.p.order ?? a.p.pageNumber ?? a.idx + 1);
            const ordB = Number(b.p.order ?? b.p.pageNumber ?? b.idx + 1);
            return ordA - ordB || a.idx - b.idx;
          })
          .map(({ p }) => p)
      : [];

  const result = { ...doc };

  if (Array.isArray(doc.books)) {
    result.books = doc.books
      .filter((book) => isPlainObject(book) && book.published === true)
      .map((book, idx) => ({ book, idx }))
      .sort((a, b) => {
        const ordA = Number(a.book.displayOrder ?? a.idx + 1);
        const ordB = Number(b.book.displayOrder ?? b.idx + 1);
        return ordA - ordB || a.idx - b.idx;
      })
      .map(({ book }) => ({
        ...book,
        pages: filterAndSortPages(book.pages),
      }));
  }

  if (Array.isArray(doc.pages)) {
    result.pages = filterAndSortPages(doc.pages);
  }

  return result;
}
