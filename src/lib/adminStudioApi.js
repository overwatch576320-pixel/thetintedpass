import { clearAdminCsrfToken, getAdminCsrfToken, getApiBaseUrl, resyncAdminCsrfToken } from "./adminAuth";
import { CONTACT_CUSTOM_TEXT_KEYS } from "../data/contactDefaults";

const PROBE_TIMEOUT_MS = 4500;
const MUTATION_TIMEOUT_MS = 10000;
const LEGACY_CONTENT_STORAGE_KEY = "the_tinted_pass_recreation_content_v3";

const LEGACY_EMAIL_HASH = 2054060914;
const LEGACY_PHONE_HASHES = new Set([4005464630, 1377141300]);

function fnv1a32(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function isLegacyStarterField(field, value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (field === "contactEmail") return fnv1a32(trimmed.toLowerCase()) === LEGACY_EMAIL_HASH;
  if (field === "contactPhone" || field === "whatsappNumber" || field === "whatsappLink") {
    return LEGACY_PHONE_HASHES.has(fnv1a32(trimmed.replace(/[^0-9]/g, "")));
  }
  return false;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = PROBE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);

  const externalSignal = options.signal || null;
  const onAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onAbort, { once: true });
    }
  }

  try {
    const method = String(options.method || "GET").toUpperCase();
    const csrfToken = getAdminCsrfToken();
    const requestHeaders = {
      ...(options.headers || {}),
    };
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && csrfToken) {
      requestHeaders["X-CSRF-Token"] = csrfToken;
    }

    const res = await fetch(url, {
      ...options,
      headers: requestHeaders,
      signal: controller.signal,
    });
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const isJson = contentType.includes("application/json");
    const data = isJson ? await res.json().catch(() => null) : null;
    if (res.status === 401) {
      clearAdminCsrfToken();
    } else if (res.status === 403 && data?.error && /CSRF/i.test(data.error)) {
      // Multi-tab CSRF token rotation recovery: refresh in-memory CSRF token without wiping draft edits
      await resyncAdminCsrfToken().catch(() => false);
    }
    return { ok: res.ok, status: res.status, isJson, data, networkError: false };
  } catch (err) {
    const aborted = externalSignal?.aborted && err?.name === "AbortError";
    return {
      ok: false,
      status: 0,
      isJson: false,
      data: null,
      aborted,
      networkError: !aborted,
      timedOut: err?.message === "timeout",
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onAbort);
    }
  }
}

function normalizeAdminApiError(res, fallbackMessage) {
  if (res.aborted) {
    return { ok: false, aborted: true, authError: false, error: "" };
  }
  if (res.status === 403 && res.data?.error && /CSRF/i.test(res.data.error)) {
    return {
      ok: false,
      authError: false,
      csrfError: true,
      status: 403,
      error:
        "Your security token was refreshed in another tab. Your draft edits are preserved—please click the action again.",
    };
  }
  if (res.status === 401 || res.status === 403 || (res.status === 0 && res.isJson === false && !res.networkError)) {
    return {
      ok: false,
      authError: true,
      status: res.status,
      error: "Your administrator session has expired or is unauthorized. Please sign in again.",
    };
  }
  if (res.networkError) {
    return {
      ok: false,
      authError: false,
      networkError: true,
      status: 0,
      error: res.timedOut
        ? "The request to the Cloudflare Worker timed out. Please try again."
        : "Unable to reach the Cloudflare Worker API. Check that the backend service is running.",
    };
  }
  if (res.status === 503) {
    return {
      ok: false,
      authError: false,
      status: 503,
      error: res.data?.error || "D1 database service is currently unavailable.",
    };
  }
  return {
    ok: false,
    authError: false,
    status: res.status,
    error: res.data?.error || fallbackMessage,
  };
}

/**
 * Strips frontend-only properties (`sketchbook`) and build-hashed Vite bundled asset paths
 * so only canonical D1 website content fields and safe URLs are written to `content:draft`.
 */
export function prepareContentForD1(editorContent, baseDefaultContent) {
  const safe = { ...(editorContent || {}) };
  delete safe.sketchbook;

  const baseAssets = baseDefaultContent?.assets || {};
  const cleanedAssets = {};
  const dataUriSlots = [];

  for (const [slotId, slot] of Object.entries(safe.assets || {})) {
    if (!slot || typeof slot !== "object") continue;
    const rawSrc = typeof slot.src === "string" ? slot.src.trim() : slot.src;

    if (typeof rawSrc === "string" && rawSrc.startsWith("data:")) {
      dataUriSlots.push(slotId);
      cleanedAssets[slotId] = { ...slot, src: null };
      continue;
    }

    const defaultSrc = baseAssets[slotId]?.src || null;
    const isBundledDefaultAsset =
      typeof rawSrc === "string" &&
      defaultSrc &&
      rawSrc === defaultSrc &&
      !rawSrc.startsWith("https://");

    cleanedAssets[slotId] = {
      ...slot,
      src: isBundledDefaultAsset ? null : rawSrc || null,
    };
  }

  safe.assets = cleanedAssets;
  return { payload: safe, dataUriSlots };
}

/**
 * Inspects legacy `localStorage` content non-destructively and builds a candidate
 * import summary comparing local browser edits against the current D1 draft.
 */
export function inspectLegacyLocalContent(currentD1Draft, baseDefaultContent) {
  try {
    if (typeof localStorage === "undefined") {
      return { hasLegacyRecord: false, hasImportableChanges: false, changedKeys: [], excludedBase64Slots: [] };
    }
    const raw = localStorage.getItem(LEGACY_CONTENT_STORAGE_KEY);
    if (!raw) {
      return { hasLegacyRecord: false, hasImportableChanges: false, changedKeys: [], excludedBase64Slots: [] };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { hasLegacyRecord: false, hasImportableChanges: false, changedKeys: [], excludedBase64Slots: [] };
    }

    const baseline = prepareContentForD1(currentD1Draft || baseDefaultContent, baseDefaultContent).payload;
    const candidate = { ...baseline };
    const changedKeys = [];
    const excludedBase64Slots = [];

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
      "whatsappLink",
      "instagramHandle",
      "contactAddress",
      ...CONTACT_CUSTOM_TEXT_KEYS,
    ];

    for (const key of textFields) {
      const val = parsed[key];
      if (typeof val !== "string" || !val.trim()) continue;
      if (isLegacyStarterField(key, val)) continue;
      if (val !== (baseline[key] || "")) {
        candidate[key] = val;
        changedKeys.push(key);
      }
    }

    for (const arrayKey of ["expeditions", "landmarks", "artPractices", "journalEntries"]) {
      if (Array.isArray(parsed[arrayKey]) && parsed[arrayKey].length > 0) {
        if (JSON.stringify(parsed[arrayKey]) !== JSON.stringify(baseline[arrayKey] || [])) {
          candidate[arrayKey] = parsed[arrayKey];
          changedKeys.push(arrayKey);
        }
      }
    }

    if (parsed.assets && typeof parsed.assets === "object") {
      const nextAssets = { ...(candidate.assets || {}) };
      for (const [slotId, legacySlot] of Object.entries(parsed.assets)) {
        if (!legacySlot || typeof legacySlot !== "object") continue;
        const rawSrc = typeof legacySlot.src === "string" ? legacySlot.src.trim() : "";
        if (!rawSrc) continue;
        if (rawSrc.startsWith("data:")) {
          excludedBase64Slots.push(slotId);
          continue;
        }
        const defaultSrc = baseDefaultContent?.assets?.[slotId]?.src || null;
        if (rawSrc === defaultSrc) continue;
        if (rawSrc !== (baseline.assets?.[slotId]?.src || "")) {
          nextAssets[slotId] = { ...(nextAssets[slotId] || legacySlot), src: rawSrc };
          changedKeys.push(`assets.${slotId}`);
        }
      }
      candidate.assets = nextAssets;
    }

    return {
      hasLegacyRecord: true,
      hasImportableChanges: changedKeys.length > 0,
      changedKeys,
      excludedBase64Slots,
      importCandidate: candidate,
    };
  } catch {
    return { hasLegacyRecord: false, hasImportableChanges: false, changedKeys: [], excludedBase64Slots: [] };
  }
}

export async function fetchBackendOverview({ signal } = {}) {
  const apiBase = getApiBaseUrl();
  const [healthRes, contentRes] = await Promise.all([
    fetchJsonWithTimeout(`${apiBase}/api/health`, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    }),
    fetchJsonWithTimeout(`${apiBase}/api/content`, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    }),
  ]);

  const backendConnected = Boolean(
    healthRes.ok && healthRes.data?.ok === true && healthRes.data?.service === "thetintedpass-api"
  );
  const contentData = contentRes.ok && contentRes.data?.ok === true ? contentRes.data : null;

  return {
    backendConnected,
    databaseStatus: healthRes.data?.database || (backendConnected ? "unknown" : "unreachable"),
    contentInitialized: Boolean(contentData?.initialized),
    publishedVersion: typeof contentData?.version === "number" ? contentData.version : null,
    lastPublishedAt: typeof contentData?.updatedAt === "string" ? contentData.updatedAt : null,
    publishedContent:
      contentData?.content && typeof contentData.content === "object" ? contentData.content : null,
    publishedSketchbook:
      contentData?.sketchbook && typeof contentData.sketchbook === "object"
        ? contentData.sketchbook
        : null,
  };
}

export async function fetchAdminContent({ signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/content`,
    {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    PROBE_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      draft: res.data.draft || null,
      published: res.data.published || null,
    };
  }

  return normalizeAdminApiError(res, "Unable to load D1 draft and published content.");
}

export async function saveAdminDraft(contentPayload, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/content`,
    {
      method: "PUT",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ content: contentPayload }),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      draftVersion: Number(res.data.draftVersion || 1),
      updatedAt: res.data.updatedAt || new Date().toISOString(),
      updatedByEmail: res.data.updatedByEmail || null,
    };
  }

  return normalizeAdminApiError(res, "Failed to save draft changes to D1.");
}

export async function publishAdminDraft({ signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/publish`,
    {
      method: "POST",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({}),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      publishedVersion: Number(res.data.publishedVersion || 1),
      publishedAt: res.data.publishedAt || new Date().toISOString(),
      publishedByEmail: res.data.publishedByEmail || null,
      content: res.data.content || null,
    };
  }

  return normalizeAdminApiError(res, "Failed to publish draft content to the live website.");
}

export const IMAGEKIT_FOLDER_OPTIONS = [
  { value: "site/backgrounds", label: "Site — Backgrounds (site/backgrounds)" },
  { value: "site/brand", label: "Site — Brand (site/brand)" },
  { value: "site/shared-images", label: "Site — Shared Images (site/shared-images)" },
  { value: "journeys/maps", label: "Journeys — Maps (journeys/maps)" },
  { value: "journeys/expedition-images", label: "Journeys — Expedition Images (journeys/expedition-images)" },
  { value: "books/01-artist-behind-the-pass", label: "Book 01 — The Artist Behind the Pass" },
  { value: "books/02-the-journeys", label: "Book 02 — The Journeys" },
  { value: "books/03-the-living-atlas", label: "Book 03 — The Living Atlas" },
  { value: "books/04-artists-fieldwork", label: "Book 04 — The Artist's Fieldwork" },
  { value: "books/05-field-notes-and-stories", label: "Book 05 — Field Notes & Stories" },
];

export const MAX_MEDIA_UPLOAD_BYTES = 8 * 1024 * 1024;

/**
 * Validates that a pasted URL uses HTTPS and belongs strictly to The Tinted Pass
 * ImageKit endpoint (`https://ik.imagekit.io/thetintedpass/...`).
 */
export function validateTrustedImageKitUrlClient(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "Enter an ImageKit HTTPS URL." };
  }
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "Only HTTPS ImageKit URLs are allowed (https://...)." };
    }
    if (parsed.hostname.toLowerCase() !== "ik.imagekit.io") {
      return {
        ok: false,
        error: "URL host must be ik.imagekit.io (The Tinted Pass ImageKit account).",
      };
    }
    if (!parsed.pathname.startsWith("/thetintedpass/") || parsed.pathname === "/thetintedpass/") {
      return {
        ok: false,
        error: "URL must point inside https://ik.imagekit.io/thetintedpass/...",
      };
    }
    return { ok: true, url: parsed.toString(), imagekitPath: parsed.pathname };
  } catch {
    return { ok: false, error: "Enter a valid https://ik.imagekit.io/thetintedpass/... URL." };
  }
}

export async function fetchAdminMedia(filters = {}, { signal } = {}) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.folder && filters.folder !== "all") params.set("folder", filters.folder);
  if (filters.section && filters.section !== "All") params.set("section", filters.section);
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  const qs = params.toString() ? `?${params.toString()}` : "";

  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/media${qs}`,
    {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    PROBE_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      assets: Array.isArray(res.data.assets) ? res.data.assets : [],
      folders: Array.isArray(res.data.folders) ? res.data.folders : [],
      summary: res.data.summary || {
        totalCount: 0,
        activeCount: 0,
        archivedCount: 0,
        referencedCount: 0,
      },
    };
  }

  return normalizeAdminApiError(res, "Unable to load D1 Media Library.");
}

/**
 * Uploads an image file to the Worker (`POST /api/admin/media/upload`) with real
 * upload progress reporting via XHR and clean credential/timeout handling.
 */
export function uploadAdminMediaFile({
  file,
  folder,
  title = "",
  description = "",
  slotId = "",
  onProgress = null,
  signal = null,
}) {
  return new Promise((resolve) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", folder);
    if (title) formData.append("title", title);
    if (description) formData.append("description", description);
    if (slotId) formData.append("slotId", slotId);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${getApiBaseUrl()}/api/admin/media/upload`, true);
    xhr.withCredentials = true;
    xhr.timeout = 45000;
    xhr.setRequestHeader("Accept", "application/json");
    const csrfToken = getAdminCsrfToken();
    if (csrfToken) {
      xhr.setRequestHeader("X-CSRF-Token", csrfToken);
    }

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve(result);
    };

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // ignore abort error
      }
      finish({ ok: false, aborted: true, authError: false, error: "" });
    };

    if (signal) {
      if (signal.aborted) {
        finish({ ok: false, aborted: true, authError: false, error: "" });
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && typeof onProgress === "function") {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      let data = null;
      const contentType = (xhr.getResponseHeader("Content-Type") || "").toLowerCase();
      if (contentType.includes("application/json")) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
      }

      if (xhr.status >= 200 && xhr.status < 300 && data?.ok === true) {
        if (typeof onProgress === "function") onProgress(100);
        finish({ ok: true, authError: false, asset: data.asset || null });
        return;
      }

      if (xhr.status === 403 && data?.error && /CSRF/i.test(data.error)) {
        resyncAdminCsrfToken().catch(() => false);
        finish({
          ok: false,
          authError: false,
          csrfError: true,
          status: 403,
          error:
            "Your security token was refreshed in another tab. Please click Upload again.",
        });
        return;
      }

      if (xhr.status === 401 || xhr.status === 403 || (xhr.status === 0 && !data)) {
        finish({
          ok: false,
          authError: true,
          status: xhr.status,
          error: "Your administrator session has expired or is unauthorized. Please sign in again.",
        });
        return;
      }

      finish({
        ok: false,
        authError: false,
        status: xhr.status,
        error: data?.error || "Image upload failed. Please check the file and try again.",
      });
    };

    xhr.onerror = () => {
      finish({
        ok: false,
        authError: false,
        networkError: true,
        status: 0,
        error: "Network error while uploading image to Cloudflare Worker.",
      });
    };

    xhr.ontimeout = () => {
      finish({
        ok: false,
        authError: false,
        networkError: true,
        status: 0,
        error: "The image upload timed out. Check your connection and try again.",
      });
    };

    xhr.onabort = () => {
      finish({ ok: false, aborted: true, authError: false, error: "" });
    };

    xhr.send(formData);
  });
}

export async function registerAdminMediaUrl(payload, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/media/register-url`,
    {
      method: "POST",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      created: Boolean(res.data.created),
      duplicate: Boolean(res.data.duplicate),
      message: res.data.message || null,
      asset: res.data.asset || null,
    };
  }

  return normalizeAdminApiError(res, "Failed to register ImageKit URL.");
}

export async function updateAdminMediaMetadata(assetId, patch, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/media/${encodeURIComponent(assetId)}`,
    {
      method: "PATCH",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(patch),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return { ok: true, authError: false, asset: res.data.asset || null };
  }

  return normalizeAdminApiError(res, "Unable to update media metadata.");
}

export async function assignAdminMediaToSlot(assetId, { slotId, entityRef, updateDraft = false }, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/media/${encodeURIComponent(assetId)}/assign`,
    {
      method: "POST",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ slotId, entityRef, updateDraft }),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      asset: res.data.asset || null,
      draftUpdated: Boolean(res.data.draftUpdated),
    };
  }

  return normalizeAdminApiError(res, "Unable to assign media asset.");
}

export async function deleteAdminMediaPermanently(assetId, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/media/${encodeURIComponent(assetId)}`,
    {
      method: "DELETE",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return { ok: true, authError: false, deletedId: res.data.deletedId || assetId };
  }

  if (res.status === 409 && res.data) {
    return {
      ok: false,
      authError: false,
      status: 409,
      referenced: true,
      references: Array.isArray(res.data.references) ? res.data.references : [],
      canArchive: Boolean(res.data.canArchive),
      error: res.data.error || "Image is still referenced and cannot be permanently deleted.",
    };
  }

  return normalizeAdminApiError(res, "Failed to delete media asset.");
}

export async function fetchAdminEnquiries(
  { q = "", status = "all", from = "", to = "", sort = "newest", page = 1, pageSize = 20 } = {},
  { signal } = {}
) {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set("q", q.trim());
  if (status && status !== "all") params.set("status", status);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (sort) params.set("sort", sort);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));

  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/enquiries?${params.toString()}`,
    {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    PROBE_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      enquiries: Array.isArray(res.data.enquiries) ? res.data.enquiries : [],
      summary: res.data.summary || { total: 0, new: 0, contacted: 0, resolved: 0 },
      pagination: res.data.pagination || {
        page: 1,
        pageSize: 20,
        filteredTotal: 0,
        totalPages: 1,
      },
    };
  }

  return normalizeAdminApiError(res, "Unable to load D1 enquiries.");
}

export async function fetchAdminEnquiryDetail(enquiryId, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/enquiries/${encodeURIComponent(enquiryId)}`,
    {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    PROBE_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      enquiry: res.data.enquiry || null,
    };
  }

  return normalizeAdminApiError(res, "Unable to load enquiry details.");
}

export async function updateAdminEnquiry(enquiryId, patch, { signal } = {}) {
  const payload = {};
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.adminNotes !== undefined) payload.adminNotes = patch.adminNotes;

  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/enquiries/${encodeURIComponent(enquiryId)}`,
    {
      method: "PATCH",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      enquiry: res.data.enquiry || null,
    };
  }

  return normalizeAdminApiError(res, "Failed to update enquiry.");
}

export async function deleteAdminEnquiry(enquiryId, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/enquiries/${encodeURIComponent(enquiryId)}`,
    {
      method: "DELETE",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      deletedId: res.data.deletedId || enquiryId,
    };
  }

  return normalizeAdminApiError(res, "Failed to delete enquiry.");
}

export async function fetchAdminSketchbook({ signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/sketchbook`,
    {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    PROBE_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      draft: res.data.draft || null,
      published: res.data.published || null,
    };
  }

  return normalizeAdminApiError(res, "Unable to load five-book D1 Sketchbook.");
}

export async function saveAdminSketchbookDraft(sketchbookPayload, { signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/sketchbook`,
    {
      method: "PUT",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ sketchbook: sketchbookPayload }),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      draftVersion: Number(res.data.draftVersion || 1),
      updatedAt: res.data.updatedAt || new Date().toISOString(),
      updatedByEmail: res.data.updatedByEmail || null,
    };
  }

  return normalizeAdminApiError(res, "Failed to save Sketchbook draft to Cloudflare D1.");
}

export async function publishAdminSketchbook({ signal } = {}) {
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/sketchbook/publish`,
    {
      method: "POST",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({}),
      signal,
    },
    MUTATION_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      publishedVersion: Number(res.data.publishedVersion || 1),
      publishedAt: res.data.publishedAt || new Date().toISOString(),
      publishedByEmail: res.data.publishedByEmail || null,
      sketchbook: res.data.sketchbook || null,
    };
  }

  return normalizeAdminApiError(res, "Failed to publish Sketchbook to live website.");
}

export async function fetchAdminAnalytics({ days = 30, signal = null } = {}) {
  const safeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const res = await fetchJsonWithTimeout(
    `${getApiBaseUrl()}/api/admin/analytics?days=${safeDays}`,
    {
      method: "GET",
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    },
    PROBE_TIMEOUT_MS
  );

  if (res.ok && res.data?.ok === true) {
    return {
      ok: true,
      authError: false,
      days: Number(res.data.days || safeDays),
      generatedAt: res.data.generatedAt || new Date().toISOString(),
      summary: res.data.summary || {
        totalViews: 0,
        uniqueVisitors: 0,
        viewsToday: 0,
        uniqueToday: 0,
        enquiriesInPeriod: 0,
        conversionRatePct: 0,
      },
      dailySeries: Array.isArray(res.data.dailySeries) ? res.data.dailySeries : [],
      topCountries: Array.isArray(res.data.topCountries) ? res.data.topCountries : [],
      topCities: Array.isArray(res.data.topCities) ? res.data.topCities : [],
      topPages: Array.isArray(res.data.topPages) ? res.data.topPages : [],
      topReferrers: Array.isArray(res.data.topReferrers) ? res.data.topReferrers : [],
      deviceSplit: Array.isArray(res.data.deviceSplit) ? res.data.deviceSplit : [],
      expeditionDemand: Array.isArray(res.data.expeditionDemand) ? res.data.expeditionDemand : [],
      enquiryCountries: Array.isArray(res.data.enquiryCountries) ? res.data.enquiryCountries : [],
    };
  }

  return normalizeAdminApiError(res, "Unable to load visitor analytics from D1.");
}
