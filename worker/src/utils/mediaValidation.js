export const MAX_IMAGE_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_IMAGE_DIMENSION = 10_000;
export const MAX_IMAGE_PIXELS = 40_000_000; // 40 MP cap against pixel-bomb payloads
export const DEFAULT_IMAGEKIT_URL_ENDPOINT = "https://ik.imagekit.io/thetintedpass/thetintedpass";

export const ALLOWED_IMAGEKIT_FOLDERS = [
  "site/backgrounds",
  "site/brand",
  "site/shared-images",
  "journeys/maps",
  "journeys/expedition-images",
  "books/01-artist-behind-the-pass",
  "books/02-the-journeys",
  "books/03-the-living-atlas",
  "books/04-artists-fieldwork",
  "books/05-field-notes-and-stories",
];

const ALLOWED_FOLDER_SET = new Set(ALLOWED_IMAGEKIT_FOLDERS);
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXT_BY_MIME = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

export function isAllowedFolder(folder) {
  return typeof folder === "string" && ALLOWED_FOLDER_SET.has(folder.trim());
}

export function normalizeFolder(folder) {
  if (typeof folder !== "string") return "";
  return folder.trim().replace(/^\/+|\/+$/g, "");
}

export function folderToContext(folder) {
  const clean = normalizeFolder(folder);
  if (clean.startsWith("books/")) return "sketchbook";
  if (clean.startsWith("site/") || clean.startsWith("journeys/")) return "cms";
  return "other";
}

export function normalizeDeclaredMimeType(rawMime) {
  if (typeof rawMime !== "string") return "";
  const cleaned = rawMime.split(";")[0].trim().toLowerCase();
  if (cleaned === "image/jpg" || cleaned === "image/pjpeg") return "image/jpeg";
  return cleaned;
}

export function sanitizeFilename(rawName, ext = "jpg") {
  const base = String(rawName || "")
    .split(/[\\/]/)
    .pop()
    .replace(/\.[a-z0-9]{1,8}$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);

  const safeBase = base || "tinted-pass-image";
  const safeExt = ext === "png" || ext === "webp" ? ext : "jpg";
  return `${safeBase}.${safeExt}`;
}

function readAscii(bytes, start, length) {
  if (start + length > bytes.length) return "";
  let out = "";
  for (let i = start; i < start + length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function looksLikeMarkupOrScript(bytes) {
  const head = readAscii(bytes, 0, Math.min(bytes.length, 256))
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith("<svg") ||
    head.startsWith("<?xml") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<script") ||
    head.startsWith("#!")
  );
}

function parsePngDimensions(bytes) {
  if (bytes.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig[i]) return null;
  }
  if (readAscii(bytes, 12, 4) !== "IHDR") return null;
  const width =
    ((bytes[16] << 24) >>> 0) + (bytes[17] << 16) + (bytes[18] << 8) + bytes[19];
  const height =
    ((bytes[20] << 24) >>> 0) + (bytes[21] << 16) + (bytes[22] << 8) + bytes[23];
  return { mimeType: "image/png", width, height };
}

function parseJpegDimensions(bytes) {
  if (bytes.length < 4) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;

  let pos = 2;
  while (pos + 1 < bytes.length) {
    while (pos < bytes.length && bytes[pos] !== 0xff) pos += 1;
    while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
    if (pos >= bytes.length) break;

    const marker = bytes[pos++];
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd9)
    ) {
      continue;
    }
    if (marker === 0xda) {
      break;
    }
    if (pos + 2 > bytes.length) return null;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > bytes.length) return null;

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segLen < 7 || pos + 7 > bytes.length) return null;
      const height = (bytes[pos + 3] << 8) | bytes[pos + 4];
      const width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      return { mimeType: "image/jpeg", width, height };
    }
    pos += segLen;
  }

  return null;
}

function parseWebpDimensions(bytes) {
  if (bytes.length < 30) return null;
  if (readAscii(bytes, 0, 4) !== "RIFF" || readAscii(bytes, 8, 4) !== "WEBP") {
    return null;
  }

  const chunk = readAscii(bytes, 12, 4);
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
    return { mimeType: "image/webp", width, height };
  }

  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const val =
      bytes[21] |
      (bytes[22] << 8) |
      (bytes[23] << 16) |
      ((bytes[24] << 24) >>> 0);
    const width = (val & 0x3fff) + 1;
    const height = ((val >> 14) & 0x3fff) + 1;
    return { mimeType: "image/webp", width, height };
  }

  if (chunk === "VP8X") {
    const width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
    const height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    return { mimeType: "image/webp", width, height };
  }

  return null;
}

/**
 * Inspects uploaded file binary signature (magic bytes), declared MIME type, size,
 * and parsed dimensions to reject non-images, SVGs/scripts, and malformed payloads.
 */
export function inspectAndValidateImageBinary(bytes, declaredMimeType, originalFilename) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return { ok: false, status: 400, error: "The selected image file is empty." };
  }

  if (bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: "Image file exceeds the 8 MB upload limit. Please optimize it and try again.",
    };
  }

  const declared = normalizeDeclaredMimeType(declaredMimeType);
  if (declared && !ALLOWED_MIME_TYPES.has(declared)) {
    return {
      ok: false,
      status: 415,
      error: "Unsupported file format. Only JPEG, PNG, and WebP images are allowed.",
    };
  }

  if (looksLikeMarkupOrScript(bytes)) {
    return {
      ok: false,
      status: 415,
      error: "SVG, HTML, and script files cannot be uploaded as images.",
    };
  }

  const parsed =
    parsePngDimensions(bytes) || parseJpegDimensions(bytes) || parseWebpDimensions(bytes);

  if (!parsed) {
    return {
      ok: false,
      status: 415,
      error: "File contents do not match a valid JPEG, PNG, or WebP image.",
    };
  }

  if (declared && declared !== parsed.mimeType) {
    return {
      ok: false,
      status: 415,
      error: "The file extension or MIME header does not match the actual image contents.",
    };
  }

  const { width, height, mimeType } = parsed;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      status: 400,
      error: `Image dimensions (${width}×${height}) exceed safe web limits (max ${MAX_IMAGE_DIMENSION}px per side, 40MP total).`,
    };
  }

  const ext = EXT_BY_MIME[mimeType];
  return {
    ok: true,
    mimeType,
    ext,
    width,
    height,
    sizeBytes: bytes.byteLength,
    safeFilename: sanitizeFilename(originalFilename, ext),
  };
}

export function resolveTrustedImageKitEndpoint(env) {
  const raw =
    typeof env?.IMAGEKIT_URL_ENDPOINT === "string" && env.IMAGEKIT_URL_ENDPOINT.trim()
      ? env.IMAGEKIT_URL_ENDPOINT.trim()
      : DEFAULT_IMAGEKIT_URL_ENDPOINT;

  try {
    const parsed = new URL(raw);
    const isDevLocal =
      env?.ENVIRONMENT === "development" &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    if (parsed.protocol !== "https:" && !isDevLocal) {
      return new URL(DEFAULT_IMAGEKIT_URL_ENDPOINT);
    }
    return parsed;
  } catch {
    return new URL(DEFAULT_IMAGEKIT_URL_ENDPOINT);
  }
}

export function inferFolderFromPath(imagekitPath) {
  const normalized = String(imagekitPath || "");
  for (const folder of ALLOWED_IMAGEKIT_FOLDERS) {
    if (normalized.includes(`/${folder}/`)) {
      return folder;
    }
  }
  return "";
}

/**
 * Validates that a pasted URL uses HTTPS (dev localhost endpoint only in dev tests)
 * and points strictly to the configured trusted ImageKit host & tenant prefix.
 */
export function validateTrustedImageKitUrl(rawUrl, env) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "Please enter an ImageKit HTTPS URL." };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { ok: false, error: "ImageKit URL is too long." };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid ImageKit URL." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "URL credentials are not permitted." };
  }

  const expected = resolveTrustedImageKitEndpoint(env);
  const isDevLocal =
    env?.ENVIRONMENT === "development" &&
    expected.protocol === "http:" &&
    parsed.origin === expected.origin;

  if (parsed.protocol !== "https:" && !isDevLocal) {
    return { ok: false, error: "Only HTTPS ImageKit URLs are permitted." };
  }

  if (parsed.origin.toLowerCase() !== expected.origin.toLowerCase()) {
    return {
      ok: false,
      error: `Only trusted ImageKit URLs under ${expected.origin} are permitted.`,
    };
  }

  const expectedPrefix = expected.pathname.replace(/\/+$/, "");
  if (
    !parsed.pathname.startsWith(`${expectedPrefix}/`) ||
    parsed.pathname === `${expectedPrefix}/`
  ) {
    return {
      ok: false,
      error: `URL must point to an image inside ${expected.origin}${expectedPrefix}/.`,
    };
  }

  const relativePath = parsed.pathname.slice(expectedPrefix.length);
  if (relativePath.includes("..")) {
    return { ok: false, error: "ImageKit path contains invalid segments." };
  }

  const cleanParams = new URLSearchParams(parsed.search);
  cleanParams.delete("updatedAt");
  const normalizedUrl = parsed.toString();
  const canonicalUrl = `${parsed.origin}${parsed.pathname}${
    cleanParams.toString() ? `?${cleanParams.toString()}` : ""
  }`;

  const filename = parsed.pathname.split("/").pop() || "imagekit-asset";
  const inferredFolder = inferFolderFromPath(parsed.pathname);
  const lowerPath = parsed.pathname.toLowerCase();
  let mimeType = "image/jpeg";
  if (lowerPath.endsWith(".png")) mimeType = "image/png";
  else if (lowerPath.endsWith(".webp")) mimeType = "image/webp";

  return {
    ok: true,
    url: normalizedUrl,
    canonicalUrl,
    imagekitPath: parsed.pathname,
    filename,
    inferredFolder,
    mimeType,
  };
}
