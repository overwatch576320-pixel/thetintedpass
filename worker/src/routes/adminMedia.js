import { ensureAccessAdminUser, sha256Hex } from "../utils/db.js";
import { validateWebsiteContentDocument } from "../utils/contentSchema.js";
import {
  ImageKitConfigError,
  ImageKitRequestError,
  deleteFromImageKit,
  uploadToImageKit,
} from "../utils/imagekitClient.js";
import {
  ALLOWED_IMAGEKIT_FOLDERS,
  MAX_IMAGE_UPLOAD_BYTES,
  folderToContext,
  inspectAndValidateImageBinary,
  isAllowedFolder,
  normalizeFolder,
  validateTrustedImageKitUrl,
} from "../utils/mediaValidation.js";
import {
  loadContentReferenceIndex,
  resolveAssetReferences,
} from "../utils/mediaReferences.js";
import { checkAndConsumeRateLimit } from "../utils/rateLimit.js";
import { errorResponse, jsonResponse } from "../utils/response.js";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const MAX_MULTIPART_ENVELOPE_BYTES = MAX_IMAGE_UPLOAD_BYTES + 262_144;
const SLOT_TO_SECTION = {
  homeLandscape: "Home",
  philosophyManifesto: "Philosophy",
  philosophyPleinAir: "Philosophy",
  philosophyPigments: "Philosophy",
  philosophyJournal: "Philosophy",
  journeyExp1: "Journey",
  journeyExp2: "Journey",
  journeyExp3: "Journey",
  journeyExp4: "Journey",
  journeyDetailCover: "Journey Detail",
  exploreMapArea: "Explore Ladakh",
  exploreStationCover1: "Explore Ladakh",
  exploreStationCover2: "Explore Ladakh",
  exploreStationCover3: "Explore Ladakh",
};

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function cleanText(value, maxLen) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed || null;
}

function inferSectionFromAsset(row, refs) {
  if (row.slot_id && SLOT_TO_SECTION[row.slot_id]) {
    return SLOT_TO_SECTION[row.slot_id];
  }
  if (row.context === "sketchbook" || String(row.folder || "").startsWith("books/")) {
    return "Sketchbook";
  }
  if (refs?.references?.length > 0) {
    const firstPath = refs.references[0].path || "";
    const slotMatch = Object.keys(SLOT_TO_SECTION).find((slot) => firstPath.includes(slot));
    if (slotMatch) return SLOT_TO_SECTION[slotMatch];
    if (refs.inSketchbook) return "Sketchbook";
  }
  return "Unassigned";
}

function serializeMediaAsset(row, refs = null) {
  const safeRefs = refs || {
    referenced: false,
    referenceCount: 0,
    inPublishedContent: false,
    inDraftContent: false,
    inSketchbook: false,
    references: [],
  };

  return {
    id: row.id,
    slotId: row.slot_id || null,
    context: row.context || "cms",
    sourceType: row.source_type || "upload",
    imagekitFileId: row.imagekit_file_id,
    imagekitPath: row.imagekit_path,
    url: row.url,
    originalFilename: row.original_filename || row.stored_filename || null,
    storedFilename: row.stored_filename || row.original_filename || null,
    title: row.title || row.original_filename || "Untitled Image",
    description: row.description || "",
    folder: row.folder || "",
    section: inferSectionFromAsset(row, safeRefs),
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes === null || row.size_bytes === undefined ? null : Number(row.size_bytes),
    width: row.width === null || row.width === undefined ? null : Number(row.width),
    height: row.height === null || row.height === undefined ? null : Number(row.height),
    entityRef: row.entity_ref || null,
    status: row.status || "active",
    uploadedByEmail: row.uploaded_by_email || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || row.created_at || null,
    archivedAt: row.archived_at || null,
    referenced: safeRefs.referenced,
    referenceCount: safeRefs.referenceCount,
    inPublishedContent: safeRefs.inPublishedContent,
    inDraftContent: safeRefs.inDraftContent,
    inSketchbook: safeRefs.inSketchbook,
    references: safeRefs.references,
  };
}

async function readAllNonDeletedAssets(db) {
  const res = await db
    .prepare(
      `SELECT id, slot_id, context, source_type, imagekit_file_id, imagekit_path, url,
              original_filename, stored_filename, title, description, folder, mime_type,
              size_bytes, width, height, entity_ref, status, uploaded_by, uploaded_by_email,
              created_at, updated_at, archived_at, deleted_at
       FROM media_assets
       WHERE status != 'deleted'
       ORDER BY created_at DESC`
    )
    .all();
  return res?.results || [];
}

async function loadHydratedAssetById(db, id, env) {
  const allAssets = await readAllNonDeletedAssets(db);
  const row = allAssets.find((a) => a.id === id);
  if (!row) return null;
  const refIndex = await loadContentReferenceIndex(db, env);
  const refs = resolveAssetReferences(row, refIndex, allAssets, env);
  return { row, asset: serializeMediaAsset(row, refs), refs };
}

/**
 * GET /api/admin/media
 */
async function handleListMedia(request, env) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const folderFilter = normalizeFolder(url.searchParams.get("folder") || "");
  const sectionFilter = (url.searchParams.get("section") || "").trim();
  const statusFilter = (url.searchParams.get("status") || "all").trim().toLowerCase();

  const [allAssets, refIndex] = await Promise.all([
    readAllNonDeletedAssets(env.DB),
    loadContentReferenceIndex(env.DB, env),
  ]);

  const hydratedAll = allAssets.map((row) => {
    const refs = resolveAssetReferences(row, refIndex, allAssets, env);
    return serializeMediaAsset(row, refs);
  });

  const filtered = hydratedAll.filter((item) => {
    if (statusFilter && statusFilter !== "all" && item.status !== statusFilter) {
      return false;
    }
    if (folderFilter && folderFilter !== "all" && item.folder !== folderFilter) {
      return false;
    }
    if (sectionFilter && sectionFilter !== "All" && item.section !== sectionFilter) {
      return false;
    }
    if (q) {
      const hay = [
        item.title,
        item.description,
        item.originalFilename,
        item.storedFilename,
        item.folder,
        item.slotId,
        item.url,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeCount = hydratedAll.filter((i) => i.status === "active").length;
  const archivedCount = hydratedAll.filter((i) => i.status === "archived").length;
  const referencedCount = hydratedAll.filter((i) => i.referenced).length;

  return jsonResponse(
    {
      ok: true,
      assets: filtered,
      folders: ALLOWED_IMAGEKIT_FOLDERS,
      summary: {
        totalCount: hydratedAll.length,
        activeCount,
        archivedCount,
        referencedCount,
      },
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * POST /api/admin/media/upload
 */
async function handleUploadMedia(request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const rateLimitMax = Math.max(1, Number(env?.MEDIA_UPLOAD_RATE_LIMIT || 20));
  const rateLimit = await checkAndConsumeRateLimit(env.DB, {
    key: `media-upload:${auth.admin.email.toLowerCase()}`,
    maxAttempts: rateLimitMax,
    windowSeconds: 60,
    blockSeconds: 60,
  });

  if (!rateLimit.allowed) {
    return errorResponse(
      429,
      `Upload limit reached temporarily. Please wait ${rateLimit.retryAfterSeconds} seconds before uploading again.`,
      request,
      env,
      {
        ...NO_STORE_HEADERS,
        "Retry-After": String(rateLimit.retryAfterSeconds),
      }
    );
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return errorResponse(
      415,
      "Image uploads must use multipart/form-data.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_MULTIPART_ENVELOPE_BYTES) {
      return errorResponse(
        413,
        "Image file exceeds the 8 MB upload limit. Please optimize it and try again.",
        request,
        env,
        NO_STORE_HEADERS
      );
    }
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return errorResponse(400, "Malformed multipart upload request.", request, env, NO_STORE_HEADERS);
  }

  const file = form.get("file");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
    return errorResponse(400, "Please attach an image file to upload.", request, env, NO_STORE_HEADERS);
  }

  if (typeof file.size === "number" && file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return errorResponse(
      413,
      "Image file exceeds the 8 MB upload limit. Please optimize it and try again.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const folder = normalizeFolder(form.get("folder"));
  if (!isAllowedFolder(folder)) {
    return errorResponse(
      400,
      "Please select one of the valid ImageKit website or book folders.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const validation = inspectAndValidateImageBinary(fileBytes, file.type, file.name);
  if (!validation.ok) {
    return errorResponse(validation.status, validation.error, request, env, NO_STORE_HEADERS);
  }

  const title = cleanText(form.get("title") || form.get("name"), 120) || validation.safeFilename;
  const description = cleanText(form.get("description"), 500);
  const slotId = cleanText(form.get("slotId"), 64);
  const entityRef = cleanText(form.get("entityRef"), 160);
  const context = folderToContext(folder);

  let ikResult;
  try {
    ikResult = await uploadToImageKit({
      fileBytes,
      fileName: validation.safeFilename,
      mimeType: validation.mimeType,
      folder,
      tags: ["thetintedpass", context, folder.replace(/\//g, ":")],
      env,
    });
  } catch (err) {
    if (err instanceof ImageKitConfigError) {
      return errorResponse(503, err.message, request, env, NO_STORE_HEADERS);
    }
    if (err instanceof ImageKitRequestError) {
      return errorResponse(err.status, err.message, request, env, NO_STORE_HEADERS);
    }
    return errorResponse(502, "Unexpected ImageKit upload error.", request, env, NO_STORE_HEADERS);
  }

  const now = new Date().toISOString();
  const assetId = crypto.randomUUID();
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);
  const width = validation.width || ikResult.width || null;
  const height = validation.height || ikResult.height || null;

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO media_assets (
          id, slot_id, context, source_type, imagekit_file_id, imagekit_path, url,
          original_filename, stored_filename, title, description, folder, mime_type,
          size_bytes, width, height, entity_ref, status, uploaded_by, uploaded_by_email,
          created_at, updated_at, archived_at, deleted_at
        ) VALUES (?, ?, ?, 'upload', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, NULL)`
      ).bind(
        assetId,
        slotId,
        context,
        ikResult.fileId,
        ikResult.filePath,
        ikResult.url,
        cleanText(file.name, 160) || validation.safeFilename,
        ikResult.name || validation.safeFilename,
        title,
        description,
        folder,
        validation.mimeType,
        validation.sizeBytes,
        width,
        height,
        entityRef,
        adminUserId,
        auth.admin.email,
        now,
        now
      ),
      env.DB.prepare(
        `INSERT INTO audit_logs (
          id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
        ) VALUES (?, ?, ?, 'media_asset_uploaded', ?, ?, NULL, ?)`
      ).bind(
        crypto.randomUUID(),
        adminUserId,
        auth.admin.email,
        assetId,
        JSON.stringify({
          folder,
          mimeType: validation.mimeType,
          sizeBytes: validation.sizeBytes,
          imagekitFileId: ikResult.fileId,
        }),
        now
      ),
    ]);
  } catch {
    let rollbackSucceeded = false;
    try {
      await deleteFromImageKit({ fileId: ikResult.fileId, env });
      rollbackSucceeded = true;
    } catch {
      rollbackSucceeded = false;
    }

    try {
      await env.DB.prepare(
        `INSERT INTO audit_logs (
          id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
        ) VALUES (?, ?, ?, 'media_upload_d1_failure', ?, ?, NULL, ?)`
      )
        .bind(
          crypto.randomUUID(),
          adminUserId,
          auth.admin.email,
          ikResult.fileId,
          JSON.stringify({ folder, rollbackAttempted: true, rollbackSucceeded }),
          now
        )
        .run();
    } catch {
      // Do not fail recovery response if audit insert also fails
    }

    return errorResponse(
      500,
      rollbackSucceeded
        ? "Image uploaded to ImageKit, but registering it in D1 failed. The orphan ImageKit upload was automatically cleaned up; please retry."
        : "Image uploaded to ImageKit, but registering it in D1 and automatic cleanup both failed. Please verify the ImageKit dashboard before retrying.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const hydrated = await loadHydratedAssetById(env.DB, assetId, env);
  return jsonResponse(
    {
      ok: true,
      asset: hydrated?.asset || null,
    },
    { status: 201, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * POST /api/admin/media/register-url
 */
async function handleRegisterUrlMedia(request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(415, "Content-Type must be application/json.", request, env, NO_STORE_HEADERS);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Invalid JSON payload.", request, env, NO_STORE_HEADERS);
  }

  const urlCheck = validateTrustedImageKitUrl(body?.url, env);
  if (!urlCheck.ok) {
    return errorResponse(400, urlCheck.error, request, env, NO_STORE_HEADERS);
  }

  const explicitFolder = body?.folder !== undefined && body?.folder !== null && String(body.folder).trim() !== "";
  let folder = urlCheck.inferredFolder || "site/shared-images";
  if (explicitFolder) {
    const normalized = normalizeFolder(body.folder);
    if (!isAllowedFolder(normalized)) {
      return errorResponse(400, "Invalid ImageKit folder category.", request, env, NO_STORE_HEADERS);
    }
    folder = normalized;
  }

  // Deduplicate existing non-deleted registrations matching the same ImageKit asset
  const existingRows = await readAllNonDeletedAssets(env.DB);
  const existingMatch = existingRows.find(
    (row) =>
      row.imagekit_path === urlCheck.imagekitPath ||
      row.url === urlCheck.url ||
      row.url === urlCheck.canonicalUrl
  );

  if (existingMatch) {
    const hydratedExisting = await loadHydratedAssetById(env.DB, existingMatch.id, env);
    return jsonResponse(
      {
        ok: true,
        created: false,
        duplicate: true,
        message: "This ImageKit image is already registered in your Media Library.",
        asset: hydratedExisting?.asset || serializeMediaAsset(existingMatch),
      },
      { status: 200, request, env, headers: NO_STORE_HEADERS }
    );
  }

  const now = new Date().toISOString();
  const title = cleanText(body?.title || body?.name, 120) || urlCheck.filename;
  const description = cleanText(body?.description, 500);
  const slotId = cleanText(body?.slotId, 64);
  const entityRef = cleanText(body?.entityRef, 160);
  const width =
    Number.isInteger(body?.width) && body.width > 0 && body.width <= 10_000 ? body.width : null;
  const height =
    Number.isInteger(body?.height) && body.height > 0 && body.height <= 10_000 ? body.height : null;

  const urlDigest = await sha256Hex(urlCheck.imagekitPath);
  const syntheticFileId = `url:${urlDigest}`;
  const context = folderToContext(folder);
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);

  const deletedPrior = await env.DB.prepare(
    "SELECT id FROM media_assets WHERE imagekit_file_id = ? LIMIT 1"
  )
    .bind(syntheticFileId)
    .first();

  const assetId = deletedPrior?.id || crypto.randomUUID();

  if (deletedPrior?.id) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE media_assets
         SET slot_id = ?, context = ?, source_type = 'url', imagekit_path = ?, url = ?,
             original_filename = ?, stored_filename = ?, title = ?, description = ?,
             folder = ?, mime_type = ?, size_bytes = NULL, width = ?, height = ?,
             entity_ref = ?, status = 'active', uploaded_by = ?, uploaded_by_email = ?,
             updated_at = ?, archived_at = NULL, deleted_at = NULL
         WHERE id = ?`
      ).bind(
        slotId,
        context,
        urlCheck.imagekitPath,
        urlCheck.url,
        urlCheck.filename,
        urlCheck.filename,
        title,
        description,
        folder,
        urlCheck.mimeType,
        width,
        height,
        entityRef,
        adminUserId,
        auth.admin.email,
        now,
        assetId
      ),
      env.DB.prepare(
        `INSERT INTO audit_logs (
          id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
        ) VALUES (?, ?, ?, 'media_asset_registered_url', ?, ?, NULL, ?)`
      ).bind(
        crypto.randomUUID(),
        adminUserId,
        auth.admin.email,
        assetId,
        JSON.stringify({ folder, imagekitPath: urlCheck.imagekitPath, reactivated: true }),
        now
      ),
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO media_assets (
          id, slot_id, context, source_type, imagekit_file_id, imagekit_path, url,
          original_filename, stored_filename, title, description, folder, mime_type,
          size_bytes, width, height, entity_ref, status, uploaded_by, uploaded_by_email,
          created_at, updated_at, archived_at, deleted_at
        ) VALUES (?, ?, ?, 'url', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, NULL)`
      ).bind(
        assetId,
        slotId,
        context,
        syntheticFileId,
        urlCheck.imagekitPath,
        urlCheck.url,
        urlCheck.filename,
        urlCheck.filename,
        title,
        description,
        folder,
        urlCheck.mimeType,
        width,
        height,
        entityRef,
        adminUserId,
        auth.admin.email,
        now,
        now
      ),
      env.DB.prepare(
        `INSERT INTO audit_logs (
          id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
        ) VALUES (?, ?, ?, 'media_asset_registered_url', ?, ?, NULL, ?)`
      ).bind(
        crypto.randomUUID(),
        adminUserId,
        auth.admin.email,
        assetId,
        JSON.stringify({ folder, imagekitPath: urlCheck.imagekitPath }),
        now
      ),
    ]);
  }

  const hydrated = await loadHydratedAssetById(env.DB, assetId, env);
  return jsonResponse(
    {
      ok: true,
      created: true,
      duplicate: false,
      asset: hydrated?.asset || null,
    },
    { status: 201, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * GET /api/admin/media/:id
 */
async function handleGetMediaDetail(assetId, request, env) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }
  const hydrated = await loadHydratedAssetById(env.DB, assetId, env);
  if (!hydrated) {
    return errorResponse(404, "Media asset not found.", request, env, NO_STORE_HEADERS);
  }
  return jsonResponse({ ok: true, asset: hydrated.asset }, { status: 200, request, env, headers: NO_STORE_HEADERS });
}

/**
 * PATCH /api/admin/media/:id
 */
async function handlePatchMedia(assetId, request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(415, "Content-Type must be application/json.", request, env, NO_STORE_HEADERS);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Invalid JSON payload.", request, env, NO_STORE_HEADERS);
  }

  const existing = await loadHydratedAssetById(env.DB, assetId, env);
  if (!existing) {
    return errorResponse(404, "Media asset not found.", request, env, NO_STORE_HEADERS);
  }

  const { row } = existing;
  let nextTitle = row.title;
  if (body.title !== undefined) {
    nextTitle = cleanText(body.title, 120) || row.original_filename || "Untitled Image";
  }

  let nextDescription = row.description;
  if (body.description !== undefined) {
    nextDescription = cleanText(body.description, 500);
  }

  let nextFolder = row.folder;
  let nextContext = row.context;
  if (body.folder !== undefined) {
    const normalized = normalizeFolder(body.folder);
    if (normalized && !isAllowedFolder(normalized)) {
      return errorResponse(400, "Invalid ImageKit folder category.", request, env, NO_STORE_HEADERS);
    }
    nextFolder = normalized || null;
    if (normalized) nextContext = folderToContext(normalized);
  }

  let nextSlotId = row.slot_id;
  if (body.slotId !== undefined) {
    nextSlotId = cleanText(body.slotId, 64);
  }

  let nextEntityRef = row.entity_ref;
  if (body.entityRef !== undefined) {
    nextEntityRef = cleanText(body.entityRef, 160);
  }

  let nextStatus = row.status;
  let nextArchivedAt = row.archived_at;
  const now = new Date().toISOString();

  if (body.status !== undefined) {
    if (body.status !== "active" && body.status !== "archived") {
      return errorResponse(
        400,
        "Media status can only transition between 'active' and 'archived'. Use DELETE for permanent deletion.",
        request,
        env,
        NO_STORE_HEADERS
      );
    }
    nextStatus = body.status;
    nextArchivedAt = nextStatus === "archived" ? row.archived_at || now : null;
  }

  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE media_assets
       SET title = ?, description = ?, folder = ?, context = ?, slot_id = ?, entity_ref = ?,
           status = ?, archived_at = ?, updated_at = ?
       WHERE id = ?`
    ).bind(
      nextTitle,
      nextDescription,
      nextFolder,
      nextContext,
      nextSlotId,
      nextEntityRef,
      nextStatus,
      nextArchivedAt,
      now,
      assetId
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      nextStatus !== row.status
        ? nextStatus === "archived"
          ? "media_asset_archived"
          : "media_asset_restored"
        : "media_asset_updated",
      assetId,
      JSON.stringify({ status: nextStatus, folder: nextFolder, slotId: nextSlotId }),
      now
    ),
  ]);

  const updated = await loadHydratedAssetById(env.DB, assetId, env);
  return jsonResponse({ ok: true, asset: updated?.asset || null }, { status: 200, request, env, headers: NO_STORE_HEADERS });
}

/**
 * POST /api/admin/media/:id/assign
 * Associates an active media asset with a website slot and optionally writes it to `content:draft`.
 * Never modifies `content:published`.
 */
async function handleAssignMedia(assetId, request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(415, "Content-Type must be application/json.", request, env, NO_STORE_HEADERS);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Invalid JSON payload.", request, env, NO_STORE_HEADERS);
  }

  const slotId = cleanText(body?.slotId, 64);
  const entityRef = cleanText(body?.entityRef, 160);
  const updateDraft = body?.updateDraft !== false;

  if (!slotId && !entityRef) {
    return errorResponse(400, "Specify a website slotId or entityRef to assign.", request, env, NO_STORE_HEADERS);
  }

  const existing = await loadHydratedAssetById(env.DB, assetId, env);
  if (!existing) {
    return errorResponse(404, "Media asset not found.", request, env, NO_STORE_HEADERS);
  }
  if (existing.row.status !== "active") {
    return errorResponse(
      400,
      "Archived assets cannot be assigned. Restore the image first.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const now = new Date().toISOString();
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);
  const statements = [
    env.DB.prepare(
      `UPDATE media_assets
       SET slot_id = COALESCE(?, slot_id), entity_ref = COALESCE(?, entity_ref), updated_at = ?
       WHERE id = ?`
    ).bind(slotId, entityRef, now, assetId),
  ];

  let nextDraftVersion = null;
  if (updateDraft && slotId) {
    const contentRows = await env.DB.prepare(
      "SELECT key, value_json, version FROM site_content WHERE key IN ('content:draft', 'content:published')"
    ).all();
    const byKey = new Map((contentRows?.results || []).map((r) => [r.key, r]));
    const draftRow = byKey.get("content:draft") || byKey.get("content:published") || null;
    const baseDoc = parseJsonSafe(draftRow?.value_json) || {};
    const currentAssets = baseDoc.assets && typeof baseDoc.assets === "object" ? baseDoc.assets : {};
    const prevSlot = currentAssets[slotId] && typeof currentAssets[slotId] === "object" ? currentAssets[slotId] : { id: slotId };
    const updatedDoc = {
      ...baseDoc,
      assets: {
        ...currentAssets,
        [slotId]: {
          ...prevSlot,
          id: slotId,
          src: existing.row.url,
        },
      },
    };

    const validated = validateWebsiteContentDocument(updatedDoc);
    if (!validated.ok) {
      return errorResponse(400, validated.error, request, env, NO_STORE_HEADERS);
    }

    const existingDraftRow = byKey.get("content:draft");
    nextDraftVersion = existingDraftRow ? Number(existingDraftRow.version || 0) + 1 : 1;

    statements.push(
      env.DB.prepare(
        `INSERT INTO site_content (
          key, value_json, version, updated_by, updated_by_email, updated_at, published_at
        ) VALUES ('content:draft', ?, 1, ?, ?, ?, NULL)
        ON CONFLICT(key) DO UPDATE SET
          value_json = excluded.value_json,
          version = site_content.version + 1,
          updated_by = excluded.updated_by,
          updated_by_email = excluded.updated_by_email,
          updated_at = excluded.updated_at,
          published_at = NULL`
      ).bind(validated.json, adminUserId, auth.admin.email, now)
    );
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, 'media_asset_assigned', ?, ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      assetId,
      JSON.stringify({ slotId, entityRef, updatedDraft: Boolean(updateDraft && slotId) }),
      now
    )
  );

  await env.DB.batch(statements);
  const updated = await loadHydratedAssetById(env.DB, assetId, env);

  return jsonResponse(
    {
      ok: true,
      asset: updated?.asset || null,
      draftUpdated: Boolean(updateDraft && slotId),
      draftVersion: nextDraftVersion,
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * DELETE /api/admin/media/:id
 * Permanently deletes an unreferenced media asset. Refuses (`409`) whenever any active
 * draft, published content, sketchbook, or media reference exists.
 */
async function handleDeleteMedia(assetId, request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Media database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const existing = await loadHydratedAssetById(env.DB, assetId, env);
  if (!existing) {
    return errorResponse(404, "Media asset not found.", request, env, NO_STORE_HEADERS);
  }

  if (existing.refs.referenced) {
    return jsonResponse(
      {
        ok: false,
        error: "This image is still referenced and cannot be permanently deleted. Archive it instead or remove its active references first.",
        references: existing.refs.references,
        canArchive: true,
      },
      { status: 409, request, env, headers: NO_STORE_HEADERS }
    );
  }

  if (existing.row.source_type === "upload" && !String(existing.row.imagekit_file_id).startsWith("url:")) {
    try {
      await deleteFromImageKit({ fileId: existing.row.imagekit_file_id, env });
    } catch (err) {
      if (err instanceof ImageKitConfigError) {
        return errorResponse(503, err.message, request, env, NO_STORE_HEADERS);
      }
      if (err instanceof ImageKitRequestError) {
        return errorResponse(err.status, err.message, request, env, NO_STORE_HEADERS);
      }
      return errorResponse(502, "Failed to delete asset from ImageKit.", request, env, NO_STORE_HEADERS);
    }
  }

  const now = new Date().toISOString();
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE media_assets
       SET status = 'deleted', deleted_at = ?, updated_at = ?, slot_id = NULL
       WHERE id = ?`
    ).bind(now, now, assetId),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, 'media_asset_deleted', ?, ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      assetId,
      JSON.stringify({
        sourceType: existing.row.source_type,
        imagekitFileId: existing.row.imagekit_file_id,
      }),
      now
    ),
  ]);

  return jsonResponse(
    {
      ok: true,
      deletedId: assetId,
      status: "deleted",
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * Dispatcher for `/api/admin/media/*` routes.
 */
export async function handleAdminMediaRequest(pathname, request, env, auth) {
  if (pathname === "/api/admin/media") {
    if (request.method === "GET") {
      return await handleListMedia(request, env);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "GET, OPTIONS",
    });
  }

  if (pathname === "/api/admin/media/upload") {
    if (request.method === "POST") {
      return await handleUploadMedia(request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "POST, OPTIONS",
    });
  }

  if (pathname === "/api/admin/media/register-url") {
    if (request.method === "POST") {
      return await handleRegisterUrlMedia(request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "POST, OPTIONS",
    });
  }

  const assignMatch = pathname.match(/^\/api\/admin\/media\/([^/]+)\/assign$/);
  if (assignMatch) {
    const assetId = decodeURIComponent(assignMatch[1]);
    if (request.method === "POST") {
      return await handleAssignMedia(assetId, request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "POST, OPTIONS",
    });
  }

  const itemMatch = pathname.match(/^\/api\/admin\/media\/([^/]+)$/);
  if (itemMatch) {
    const assetId = decodeURIComponent(itemMatch[1]);
    if (request.method === "GET") {
      return await handleGetMediaDetail(assetId, request, env);
    }
    if (request.method === "PATCH") {
      return await handlePatchMedia(assetId, request, env, auth);
    }
    if (request.method === "DELETE") {
      return await handleDeleteMedia(assetId, request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "GET, PATCH, DELETE, OPTIONS",
    });
  }

  return errorResponse(404, "Admin media endpoint not found.", request, env, NO_STORE_HEADERS);
}
