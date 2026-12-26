import { createContext, useContext, useState, useEffect, useRef } from "react";
import { fetchPublishedContent, submitPublicEnquiry } from "../lib/publicApi";
import { journeyItineraries, expeditionLandmarks, artisticPractices, fieldNotesJournal } from "../data/siteData";
import { CONTACT_CUSTOM_TEXT_DEFAULTS, CONTACT_CUSTOM_TEXT_KEYS } from "../data/contactDefaults";
import { defaultAssetConfig } from "../data/assets";
import { defaultSketchbookConfig } from "../data/defaultSketchbook";
// Legacy Supabase client (src/lib.js) is retained temporarily until Stage 3G transition,
// and disabled at runtime in Stage 3C so public traffic uses the Worker + D1 API exclusively.
const supabase = null;

const SiteContentContext = createContext(null);

const STORAGE_KEY = "the_tinted_pass_recreation_content_v3";
const ENQUIRIES_KEY = "the_tinted_pass_enquiries_v3";
const PUBLIC_SNAPSHOT_KEY = "the_tinted_pass_published_snapshot_v1";

const SAFE_TEXT_FIELDS = [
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
  ...CONTACT_CUSTOM_TEXT_KEYS
];

const SAFE_ARRAY_FIELDS = ["expeditions", "landmarks", "artPractices", "journalEntries"];

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafePublicUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function pickNonEmptyString(incoming, fallback) {
  return typeof incoming === "string" && incoming.trim().length > 0 ? incoming : fallback;
}

// Legacy starter-template contact values stored in older browser localStorage
// snapshots should not override updated brand contact defaults.
const LEGACY_EMAIL_HASH = 2054060914;
const LEGACY_PHONE_HASHES = new Set([4005464630, 1377141300]);

function fnv1a32(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function isLegacyStarterContactField(field, value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (field === "contactEmail") {
    return fnv1a32(trimmed.toLowerCase()) === LEGACY_EMAIL_HASH;
  }
  if (field === "contactPhone" || field === "whatsappNumber" || field === "whatsappLink") {
    const digits = trimmed.replace(/[^0-9]/g, "");
    return LEGACY_PHONE_HASHES.has(fnv1a32(digits));
  }
  return false;
}

function mergeAssetSlots(baseAssets, incomingAssets) {
  const safeIncoming = isPlainObject(incomingAssets) ? incomingAssets : {};
  const merged = {};

  for (const [slotId, defSlot] of Object.entries(baseAssets || {})) {
    const incomingSlot = isPlainObject(safeIncoming[slotId]) ? safeIncoming[slotId] : null;
    if (!incomingSlot) {
      merged[slotId] = defSlot;
      continue;
    }
    merged[slotId] = {
      ...defSlot,
      title: pickNonEmptyString(incomingSlot.title, defSlot.title),
      page: pickNonEmptyString(incomingSlot.page, defSlot.page),
      placeholderColor: pickNonEmptyString(incomingSlot.placeholderColor, defSlot.placeholderColor),
      placeholderBorder: pickNonEmptyString(incomingSlot.placeholderBorder, defSlot.placeholderBorder),
      borderRadius: pickNonEmptyString(incomingSlot.borderRadius, defSlot.borderRadius),
      aspectRatio: pickNonEmptyString(incomingSlot.aspectRatio, defSlot.aspectRatio),
      alt: pickNonEmptyString(incomingSlot.alt, defSlot.alt),
      src: isSafePublicUrl(incomingSlot.src) ? incomingSlot.src.trim() : defSlot.src
    };
  }

  for (const [slotId, slot] of Object.entries(safeIncoming)) {
    if (merged[slotId] || !isPlainObject(slot)) continue;
    merged[slotId] = {
      ...slot,
      src: isSafePublicUrl(slot.src) ? slot.src.trim() : null
    };
  }

  return merged;
}

function sanitizeSketchbookBook(book) {
  if (!isPlainObject(book)) return null;
  const sanitized = { ...book };
  for (const key of ["cover", "coverImage", "fallbackCover"]) {
    if (sanitized[key] !== undefined && sanitized[key] !== null && !isSafePublicUrl(sanitized[key])) {
      sanitized[key] = null;
    }
  }
  if (Array.isArray(book.pages)) {
    sanitized.pages = book.pages.map(sanitizeSketchbookPage).filter(Boolean);
  }
  return sanitized;
}

function sanitizeSketchbookPage(page) {
  if (!isPlainObject(page)) return null;
  const sanitized = { ...page };
  for (const key of ["image", "imageUrl", "secondaryImage"]) {
    if (sanitized[key] !== undefined && sanitized[key] !== null && !isSafePublicUrl(sanitized[key])) {
      sanitized[key] = null;
    }
  }
  if (Array.isArray(sanitized.additionalImages)) {
    sanitized.additionalImages = sanitized.additionalImages.filter((item) => {
      if (typeof item === "string") return isSafePublicUrl(item);
      if (isPlainObject(item)) return !item.url || isSafePublicUrl(item.url);
      return false;
    });
  }
  return sanitized;
}

function mergeSketchbook(baseSketchbook, incomingSketchbook) {
  const safeBase = baseSketchbook || defaultSketchbookConfig;
  if (!isPlainObject(incomingSketchbook)) return safeBase;

  const incomingPages = Array.isArray(incomingSketchbook.pages)
    ? incomingSketchbook.pages.map(sanitizeSketchbookPage).filter(Boolean)
    : null;

  const incomingBooks = Array.isArray(incomingSketchbook.books)
    ? incomingSketchbook.books.map(sanitizeSketchbookBook).filter(Boolean)
    : null;

  return {
    ...safeBase,
    enabled:
      typeof incomingSketchbook.enabled === "boolean"
        ? incomingSketchbook.enabled
        : safeBase.enabled,
    sectionEyebrow: pickNonEmptyString(incomingSketchbook.sectionEyebrow, safeBase.sectionEyebrow),
    sectionHeading: pickNonEmptyString(incomingSketchbook.sectionHeading, safeBase.sectionHeading),
    sectionIntro: pickNonEmptyString(incomingSketchbook.sectionIntro, safeBase.sectionIntro),
    bookTitle: pickNonEmptyString(incomingSketchbook.bookTitle, safeBase.bookTitle),
    bookSubtitle: pickNonEmptyString(incomingSketchbook.bookSubtitle, safeBase.bookSubtitle),
    coverEyebrow: pickNonEmptyString(incomingSketchbook.coverEyebrow, safeBase.coverEyebrow),
    coverColor: pickNonEmptyString(incomingSketchbook.coverColor, safeBase.coverColor),
    coverImage: isSafePublicUrl(incomingSketchbook.coverImage)
      ? incomingSketchbook.coverImage.trim()
      : safeBase.coverImage,
    ...(incomingBooks ? { books: incomingBooks } : {}),
    pages: incomingPages && incomingPages.length > 0 ? incomingPages : safeBase.pages
  };
}

function mergePublishedContent(baseContent, apiContent, apiSketchbook) {
  const safeContent = isPlainObject(apiContent) ? apiContent : {};
  const next = { ...baseContent };

  for (const field of SAFE_TEXT_FIELDS) {
    const incomingVal = safeContent[field];
    next[field] = isLegacyStarterContactField(field, incomingVal)
      ? baseContent[field]
      : pickNonEmptyString(incomingVal, baseContent[field]);
  }

  if (
    typeof safeContent.whatsappLink === "string" &&
    safeContent.whatsappLink.trim().startsWith("https://") &&
    !isLegacyStarterContactField("whatsappLink", safeContent.whatsappLink)
  ) {
    next.whatsappLink = safeContent.whatsappLink.trim();
  }

  for (const arrayField of SAFE_ARRAY_FIELDS) {
    if (Array.isArray(safeContent[arrayField]) && safeContent[arrayField].length > 0) {
      next[arrayField] = safeContent[arrayField];
    }
  }

  next.assets = mergeAssetSlots(baseContent.assets, safeContent.assets);
  next.sketchbook = mergeSketchbook(
    baseContent.sketchbook,
    isPlainObject(apiSketchbook) ? apiSketchbook : safeContent.sketchbook
  );

  return next;
}

function loadLegacyContentFallback(baseContent) {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved);
    if (!isPlainObject(parsed)) return null;
    return mergePublishedContent(baseContent, parsed, parsed.sketchbook);
  } catch (e) {
    console.warn("Could not load stored content from localStorage:", e);
    return null;
  }
}

function loadPublicSnapshotFallback(baseContent) {
  try {
    const raw = localStorage.getItem(PUBLIC_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed) || !isPlainObject(parsed.content)) return null;
    return mergePublishedContent(baseContent, parsed.content, parsed.sketchbook);
  } catch {
    return null;
  }
}

const defaultContent = {
  // Global Header & Geo Strip
  seasonalLabel: "ATELIER SEASON 2026",
  geoStrip: "LADAKH, TRANS-HIMALAYAS · 34°09′09″ N, 77°34′30″ E · 3,500M - 5,360M",
  headerWordmark: "THE TINTED PASS",

  // Page 01 — Home
  heroHeading: "Beyond Generic Sightseeing",
  heroParagraph: "Curated, art-led expeditions across the mountain sanctuaries, ancient mural monasteries, and ultramarine salt lakes of Ladakh. We explore with sketchbooks, sable brushes, and pure Himalayan mineral pigments.",

  // Page 02 — Philosophy
  philosophyHeadline: "Art is the Antidote for Life",
  philosophyIntro: "We do not travel to conquer the passes; we travel to paint them, to listen to the silence of 1,000-year-old mud-brick monasteries, and to leave with a bound book of our own seeing.",
  manifestoHeading: "THE MANIFESTO",
  manifestoBody: "Most Himalayan travel is measured in kilometres rushed and summits counted. We measure it in hours spent sitting quietly with an open sketchbook, studying the geometry of prayer flags, and grinding natural mineral pigments beside ancient apricot groves.",

  // Page 03 — Journey
  journeyHeading: "Four Trans-Himalayan Journeys-",
  journeyIntro: "Carefully paced itineraries with authentic monastic access, low-altitude village stays, and dedicated daily creative hours. Capped at 6 to 10 participants per cohort.",

  // Page 04 — Explore Ladakh
  exploreHeading: "Topography of the Trans-Himalayas",
  exploreIntro: "An interactive cartographic exploration of Ladakh’s mountain sanctuaries, high passes, and endorheic lakes. Select a route to trace its path across the terrain, or inspect individual stations for their historical figures and mineral pigments.",

  // Page 05 — Art Experience
  artHeading: "The Art of Seeing: Himalayan Studio Practice",
  artIntro: "An expedition is not only a passage through landscapes. It is an opportunity to slow down, observe, interpret and create with mineral pigments and sable brushes.",

  // Page 06 — Journey Contact
  contactHeading: "Begin Your Journey",
  contactIntro: "Every journey begins with an open conversation. Cohorts are strictly limited to 6 to 10 participants to preserve monastic intimacy and individual studio mentoring.",
  contactEmail: "thetintedpass@gmail.com",
  contactPhone: "+91 7051490997",
  whatsappNumber: "+91 7051490997",
  instagramHandle: "@thetintedpass",
  contactAddress: "Old Town Heritage Precinct, Leh, Ladakh 194101",
  ...CONTACT_CUSTOM_TEXT_DEFAULTS,

  // Core Structured Datasets
  expeditions: journeyItineraries,
  landmarks: expeditionLandmarks,
  artPractices: artisticPractices,
  journalEntries: fieldNotesJournal,

  // Image Asset Slots with Solid-Colour Defaults
  assets: defaultAssetConfig,

  // 3D Sketchbook Configuration
  sketchbook: defaultSketchbookConfig
};

export function SiteContentProvider({ children }) {
  const hasLegacySessionEditRef = useRef(false);
  const pendingLegacyContentSaveRef = useRef(false);
  const pendingLegacyEnquirySaveRef = useRef(false);
  const latestFetchSeqRef = useRef(0);

  const [content, setContent] = useState(() => {
    const publicSnapshot = loadPublicSnapshotFallback(defaultContent);
    if (publicSnapshot) return publicSnapshot;

    const legacyContent = loadLegacyContentFallback(defaultContent);
    if (legacyContent) return legacyContent;

    return defaultContent;
  });

  const [enquiries, setEnquiries] = useState(() => {
    try {
      const saved = localStorage.getItem(ENQUIRIES_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.warn("Could not load stored enquiries from localStorage:", e);
    }
    return [];
  });

  // Load published public content from the Worker + D1 backend in the background.
  // Bundled defaults (or a cached public snapshot / legacy fallback) render immediately.
  const applyPublishedFetchResult = (result, { allowLegacyOverride = false } = {}) => {
    if (result.status !== "ok") {
      return false;
    }
    if (!allowLegacyOverride && hasLegacySessionEditRef.current) {
      return false;
    }

    if (result.content || result.sketchbook) {
      try {
        const snapshotPayload = JSON.stringify({
          content: result.content || {},
          sketchbook: result.sketchbook || null,
          version: result.version || 1,
          updatedAt: result.updatedAt || null
        });
        if (localStorage.getItem(PUBLIC_SNAPSHOT_KEY) !== snapshotPayload) {
          localStorage.setItem(PUBLIC_SNAPSHOT_KEY, snapshotPayload);
        }
      } catch (e) {
        console.warn("Could not cache public content snapshot:", e);
      }
    }

    hasLegacySessionEditRef.current = false;
    setContent(mergePublishedContent(defaultContent, result.content, result.sketchbook));
    return true;
  };

  useEffect(() => {
    const controller = new AbortController();
    const requestSeq = ++latestFetchSeqRef.current;

    async function syncPublishedContent() {
      const result = await fetchPublishedContent({ signal: controller.signal });
      if (controller.signal.aborted || requestSeq !== latestFetchSeqRef.current) {
        return;
      }
      applyPublishedFetchResult(result);
    }

    syncPublishedContent();

    return () => {
      controller.abort();
    };
  }, []);

  const refreshPublishedContent = async ({ signal } = {}) => {
    const requestSeq = ++latestFetchSeqRef.current;
    const result = await fetchPublishedContent({ signal, cacheMode: "reload" });
    if (signal?.aborted || requestSeq !== latestFetchSeqRef.current) {
      return false;
    }
    return applyPublishedFetchResult(result, { allowLegacyOverride: true });
  };

  // Only persist legacy CMS content key when a local CMS mutator explicitly runs
  // (so public D1 loads never overwrite preserved user-created localStorage content).
  useEffect(() => {
    if (!pendingLegacyContentSaveRef.current) return;
    pendingLegacyContentSaveRef.current = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(content));
    } catch (e) {
      console.warn("Could not save content to localStorage:", e);
    }
  }, [content]);

  useEffect(() => {
    if (!pendingLegacyEnquirySaveRef.current) return;
    pendingLegacyEnquirySaveRef.current = false;
    try {
      localStorage.setItem(ENQUIRIES_KEY, JSON.stringify(enquiries));
    } catch (e) {
      console.warn("Could not save enquiries to localStorage:", e);
    }
  }, [enquiries]);

  // Methods
  const updateContentItem = (key, value) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const updated = { ...prev, [key]: value };
      if (supabase) {
        supabase
          .from("site_content")
          .upsert({ id: "main_content", content: updated, updated_at: new Date().toISOString() })
          .catch(console.error);
      }
      return updated;
    });
  };

  const updateAsset = (slotId, newConfig) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const currentAssets = prev.assets || defaultAssetConfig;
      const updatedSlot = { ...(currentAssets[slotId] || defaultAssetConfig[slotId] || {}), ...newConfig };
      const updated = {
        ...prev,
        assets: {
          ...currentAssets,
          [slotId]: updatedSlot
        }
      };
      if (supabase) {
        supabase
          .from("site_content")
          .upsert({ id: "main_content", content: updated, updated_at: new Date().toISOString() })
          .catch(console.error);
      }
      return updated;
    });
  };

  const resetAsset = (slotId) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const currentAssets = prev.assets || defaultAssetConfig;
      const defaultSlot = defaultAssetConfig[slotId];
      if (!defaultSlot) return prev;
      const updated = {
        ...prev,
        assets: {
          ...currentAssets,
          [slotId]: defaultSlot
        }
      };
      return updated;
    });
  };

  const updateFullContent = (newContent) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const updated = { ...prev, ...newContent };
      if (supabase) {
        supabase
          .from("site_content")
          .upsert({ id: "main_content", content: updated, updated_at: new Date().toISOString() })
          .catch(console.error);
      }
      return updated;
    });
  };

  const resetContent = () => {
    setContent(defaultContent);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      console.error(e);
    }
  };

  const addEnquiry = async (enquiryData) => {
    const result = await submitPublicEnquiry(enquiryData);
    if (!result.ok) {
      throw new Error(
        result.error ||
          "We could not submit your enquiry right now. Please try again or reach out via WhatsApp."
      );
    }

    return {
      id: result.id || "enq-" + Date.now(),
      ...enquiryData,
      status: "new",
      createdAt: result.createdAt || new Date().toISOString()
    };
  };

  const updateEnquiryStatus = (id, newStatus) => {
    pendingLegacyEnquirySaveRef.current = true;
    setEnquiries((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: newStatus } : item))
    );
    if (supabase) {
      supabase.from("enquiries").update({ status: newStatus }).eq("id", id).catch(console.error);
    }
  };

  const deleteEnquiry = (id) => {
    pendingLegacyEnquirySaveRef.current = true;
    setEnquiries((prev) => prev.filter((item) => item.id !== id));
    if (supabase) {
      supabase.from("enquiries").delete().eq("id", id).catch(console.error);
    }
  };

  const updateSketchbookSettings = (newSettings) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const currentBook = prev.sketchbook || defaultSketchbookConfig;
      const updated = {
        ...prev,
        sketchbook: {
          ...currentBook,
          ...newSettings
        }
      };
      if (supabase) {
        supabase
          .from("site_content")
          .upsert({ id: "main_content", content: updated, updated_at: new Date().toISOString() })
          .catch(console.error);
      }
      return updated;
    });
  };

  const updateSketchbookPages = (newPages) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const currentBook = prev.sketchbook || defaultSketchbookConfig;
      const updated = {
        ...prev,
        sketchbook: {
          ...currentBook,
          pages: newPages
        }
      };
      if (supabase) {
        supabase
          .from("site_content")
          .upsert({ id: "main_content", content: updated, updated_at: new Date().toISOString() })
          .catch(console.error);
      }
      return updated;
    });
  };

  const saveSketchbook = (newSketchbook) => {
    pendingLegacyContentSaveRef.current = true;
    hasLegacySessionEditRef.current = true;
    setContent((prev) => {
      const updated = {
        ...prev,
        sketchbook: {
          ...defaultSketchbookConfig,
          ...newSketchbook
        }
      };
      if (supabase) {
        supabase
          .from("site_content")
          .upsert({ id: "main_content", content: updated, updated_at: new Date().toISOString() })
          .catch(console.error);
      }
      return updated;
    });
  };

  return (
    <SiteContentContext.Provider
      value={{
        content,
        enquiries,
        updateContentItem,
        updateAsset,
        resetAsset,
        updateFullContent,
        resetContent,
        addEnquiry,
        updateEnquiryStatus,
        deleteEnquiry,
        updateSketchbookSettings,
        updateSketchbookPages,
        saveSketchbook,
        refreshPublishedContent
      }}
    >
      {children}
    </SiteContentContext.Provider>
  );
}

export function useSiteContent() {
  const context = useContext(SiteContentContext);
  if (!context) {
    throw new Error("useSiteContent must be used within a SiteContentProvider");
  }
  return context;
}

export { defaultContent, mergePublishedContent };
