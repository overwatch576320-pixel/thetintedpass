const PROD_IMAGEKIT_UPLOAD_URL = "https://upload.imagekit.io/api/v1/files/upload";
const PROD_IMAGEKIT_DELETE_BASE = "https://api.imagekit.io/v1/files";

export class ImageKitConfigError extends Error {
  constructor(message = "ImageKit backend credentials are not configured.") {
    super(message);
    this.name = "ImageKitConfigError";
  }
}

export class ImageKitRequestError extends Error {
  constructor(message = "ImageKit upload request failed.", status = 502) {
    super(message);
    this.name = "ImageKitRequestError";
    this.status = status;
  }
}

function getPrivateKey(env) {
  const key = typeof env?.IMAGEKIT_PRIVATE_KEY === "string" ? env.IMAGEKIT_PRIVATE_KEY.trim() : "";
  if (!key) {
    throw new ImageKitConfigError(
      "ImageKit upload service is not configured yet. Configure the IMAGEKIT_PRIVATE_KEY Worker secret to enable direct uploads."
    );
  }
  return key;
}

function resolveEndpoint(candidateUrl, fallbackUrl, env) {
  if (env?.ENVIRONMENT === "development" && typeof candidateUrl === "string" && candidateUrl.trim()) {
    try {
      const parsed = new URL(candidateUrl.trim());
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
        return parsed.toString().replace(/\/+$/, "");
      }
    } catch {
      // Ignore malformed dev override and use production endpoint
    }
  }
  return fallbackUrl;
}

function basicAuthHeader(privateKey) {
  return `Basic ${btoa(`${privateKey}:`)}`;
}

/**
 * Uploads validated image bytes directly from the Cloudflare Worker to ImageKit's Upload API v1.
 * Private key never leaves Worker secrets or appears in logs/responses.
 */
export async function uploadToImageKit({
  fileBytes,
  fileName,
  mimeType,
  folder,
  tags = [],
  env,
  fetchImpl = fetch,
}) {
  const privateKey = getPrivateKey(env);
  const uploadUrl = resolveEndpoint(env?.IMAGEKIT_UPLOAD_URL, PROD_IMAGEKIT_UPLOAD_URL, env);

  const form = new FormData();
  form.append("file", new Blob([fileBytes], { type: mimeType }), fileName);
  form.append("fileName", fileName);
  form.append("folder", `/thetintedpass/${folder}`);
  form.append("useUniqueFileName", "true");
  if (Array.isArray(tags) && tags.length > 0) {
    form.append("tags", tags.join(","));
  }

  let response;
  try {
    response = await fetchImpl(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: basicAuthHeader(privateKey),
      },
      body: form,
    });
  } catch {
    throw new ImageKitRequestError(
      "Unable to reach ImageKit upload service. Please try again in a moment.",
      502
    );
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.fileId || !data?.url) {
    const safeDetail =
      typeof data?.message === "string" && data.message.length < 140
        ? data.message
        : `HTTP ${response.status}`;
    throw new ImageKitRequestError(`ImageKit rejected the upload (${safeDetail}).`, 502);
  }

  return {
    fileId: String(data.fileId),
    url: String(data.url),
    filePath: String(data.filePath || `/thetintedpass/${folder}/${data.name || fileName}`),
    name: String(data.name || fileName),
    width: Number.isFinite(Number(data.width)) ? Number(data.width) : null,
    height: Number.isFinite(Number(data.height)) ? Number(data.height) : null,
    size: Number.isFinite(Number(data.size)) ? Number(data.size) : null,
  };
}

/**
 * Permanently removes an uploaded asset from ImageKit using its stored `fileId`.
 * Treats 404 as already removed.
 */
export async function deleteFromImageKit({ fileId, env, fetchImpl = fetch }) {
  if (!fileId || String(fileId).startsWith("url:")) {
    return { ok: true, skipped: true };
  }

  const privateKey = getPrivateKey(env);
  const deleteBase = resolveEndpoint(
    env?.IMAGEKIT_DELETE_URL,
    PROD_IMAGEKIT_DELETE_BASE,
    env
  );
  const targetUrl = `${deleteBase}/${encodeURIComponent(fileId)}`;

  let response;
  try {
    response = await fetchImpl(targetUrl, {
      method: "DELETE",
      headers: {
        Authorization: basicAuthHeader(privateKey),
      },
    });
  } catch {
    throw new ImageKitRequestError(
      "Unable to reach ImageKit deletion service. D1 record was preserved.",
      502
    );
  }

  if (response.ok || response.status === 404) {
    return { ok: true, deletedFromImageKit: true };
  }

  throw new ImageKitRequestError(`ImageKit deletion failed (HTTP ${response.status}).`, 502);
}
