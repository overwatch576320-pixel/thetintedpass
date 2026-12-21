import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import worker from "../src/index.js";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { createAdminSession, syncAdminUserRecord } from "../src/utils/sessionAuth.js";

function makePngBytes(width = 16, height = 12) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  return bytes;
}

function makeJpegBytes(width = 12, height = 10) {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

function makeWebpVp8lBytes(width = 8, height = 6) {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes[4] = 22;
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x4c], 12);
  bytes[16] = 10;
  bytes[20] = 0x2f;
  const packed = ((height - 1) << 14) | (width - 1);
  bytes[21] = packed & 0xff;
  bytes[22] = (packed >> 8) & 0xff;
  bytes[23] = (packed >> 16) & 0xff;
  bytes[24] = (packed >> 24) & 0xff;
  return bytes;
}

function createPhase2bDb({ failMediaInsert = false } = {}) {
  const tables = {
    admin_users: new Map(),
    sessions: new Map(),
    site_content: new Map(),
    media_assets: new Map(),
    rate_limits: new Map(),
    audit_logs: [],
  };

  function makeStmt(sql) {
    let params = [];
    const stmt = {
      bind(...args) {
        params = args;
        return stmt;
      },
      async first() {
        const res = await stmt.all();
        return res.results[0] || null;
      },
      async all() {
        const n = sql.replace(/\s+/g, " ").trim();
        if (n.startsWith("SELECT 1")) return { results: [{ healthy: 1 }] };
        if (n.includes("FROM sessions s JOIN admin_users u ON u.id = s.user_id WHERE s.id = ?")) {
          const s = tables.sessions.get(params[0]);
          if (!s) return { results: [] };
          const u = tables.admin_users.get(s.user_id);
          if (!u) return { results: [] };
          return {
            results: [
              {
                session_id: s.id,
                user_id: s.user_id,
                csrf_token_hash: s.csrf_token_hash,
                session_token_version: s.token_version,
                expires_at: s.expires_at,
                revoked_at: s.revoked_at,
                user_email: u.email,
                user_name: u.display_name,
                user_role: u.role,
                user_token_version: u.token_version,
                user_is_active: u.is_active,
                user_mfa_enabled: u.mfa_enabled ?? 1,
              },
            ],
          };
        }
        if (n.includes("FROM admin_users") && n.includes("WHERE email = ?")) {
          const match = Array.from(tables.admin_users.values()).find((u) => u.email === params[0]);
          return { results: match ? [match] : [] };
        }
        if (n.includes("FROM rate_limits WHERE key = ?")) {
          const r = tables.rate_limits.get(params[0]);
          return { results: r ? [r] : [] };
        }
        if (n.includes("FROM media_assets WHERE status != 'deleted'")) {
          const results = Array.from(tables.media_assets.values())
            .filter((r) => r.status !== "deleted")
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
          return { results };
        }
        if (n.includes("FROM media_assets WHERE imagekit_file_id = ?")) {
          const row = Array.from(tables.media_assets.values()).find(
            (r) => r.imagekit_file_id === params[0]
          );
          return { results: row ? [row] : [] };
        }
        if (n.includes("FROM media_assets WHERE id = ?")) {
          const row = tables.media_assets.get(params[0]);
          return { results: row ? [row] : [] };
        }
        if (n === "SELECT key, value_json FROM site_content") {
          return { results: Array.from(tables.site_content.values()) };
        }
        if (n.includes("FROM site_content WHERE key IN ('content:draft', 'content:published')")) {
          return {
            results: ["content:draft", "content:published"]
              .map((k) => tables.site_content.get(k))
              .filter(Boolean),
          };
        }
        if (n.includes("FROM site_content WHERE key IN ('content:published', 'sketchbook:published')")) {
          return {
            results: ["content:published", "sketchbook:published"]
              .map((k) => tables.site_content.get(k))
              .filter(Boolean),
          };
        }
        if (n.includes("FROM site_content WHERE key = 'content:draft'")) {
          const r = tables.site_content.get("content:draft");
          return { results: r ? [r] : [] };
        }
        return { results: [] };
      },
      async run() {
        const n = sql.replace(/\s+/g, " ").trim();
        if (n.startsWith("INSERT INTO admin_users")) {
          const [id, email, username, displayName, digest, salt, algo, iters, lastLogin, createdAt, updatedAt] = params;
          tables.admin_users.set(id, {
            id, email, username, display_name: displayName, role: "admin",
            password_hash: digest, password_salt: salt, password_algo: algo, password_iterations: iters,
            token_version: 1, is_active: 1, last_login_at: lastLogin, created_at: createdAt, updated_at: updatedAt,
          });
          return { success: true };
        }
        if (n.startsWith("UPDATE admin_users")) {
          const id = params[params.length - 1];
          const prev = tables.admin_users.get(id);
          if (prev) tables.admin_users.set(id, { ...prev, last_login_at: params[4], updated_at: params[5] });
          return { success: true };
        }
        if (n.startsWith("INSERT INTO sessions")) {
          const [id, userId, csrfHash, tokenVersion, createdAt, lastSeenAt, expiresAt] = params;
          tables.sessions.set(id, {
            id, user_id: userId, csrf_token_hash: csrfHash, token_version: tokenVersion,
            created_at: createdAt, last_seen_at: lastSeenAt, expires_at: expiresAt, revoked_at: null,
          });
          return { success: true };
        }
        if (n.startsWith("UPDATE sessions SET last_seen_at = ?")) {
          const [lastSeen, id] = params;
          const prev = tables.sessions.get(id);
          if (prev) tables.sessions.set(id, { ...prev, last_seen_at: lastSeen });
          return { success: true };
        }
        if (n.startsWith("INSERT INTO rate_limits")) {
          const [key, startedAt, resetAt] = params;
          tables.rate_limits.set(key, { key, attempts: 1, window_started_at: startedAt, window_reset_at: resetAt, locked_until: null });
          return { success: true };
        }
        if (n.startsWith("UPDATE rate_limits SET attempts = ?, locked_until = ?")) {
          const [attempts, lockedUntil, key] = params;
          const prev = tables.rate_limits.get(key);
          if (prev) tables.rate_limits.set(key, { ...prev, attempts, locked_until: lockedUntil });
          return { success: true };
        }
        if (n.startsWith("UPDATE rate_limits SET attempts = ? WHERE key = ?")) {
          const [attempts, key] = params;
          const prev = tables.rate_limits.get(key);
          if (prev) tables.rate_limits.set(key, { ...prev, attempts });
          return { success: true };
        }
        if (n.startsWith("INSERT INTO media_assets")) {
          if (failMediaInsert) {
            throw new Error("Simulated D1 media write error");
          }
          const isUrl = n.includes("VALUES (?, ?, ?, 'url'");
          if (isUrl) {
            const [
              id, slotId, context, fileId, ikPath, url, origName, storedName,
              title, desc, folder, mimeType, width, height, entityRef,
              uploadedBy, uploadedByEmail, createdAt, updatedAt,
            ] = params;
            tables.media_assets.set(id, {
              id, slot_id: slotId, context, source_type: "url",
              imagekit_file_id: fileId, imagekit_path: ikPath, url,
              original_filename: origName, stored_filename: storedName,
              title, description: desc, folder, mime_type: mimeType,
              size_bytes: null, width, height, entity_ref: entityRef,
              status: "active", uploaded_by: uploadedBy, uploaded_by_email: uploadedByEmail,
              created_at: createdAt, updated_at: updatedAt, archived_at: null, deleted_at: null,
            });
          } else {
            const [
              id, slotId, context, fileId, ikPath, url, origName, storedName,
              title, desc, folder, mimeType, sizeBytes, width, height, entityRef,
              uploadedBy, uploadedByEmail, createdAt, updatedAt,
            ] = params;
            tables.media_assets.set(id, {
              id, slot_id: slotId, context, source_type: "upload",
              imagekit_file_id: fileId, imagekit_path: ikPath, url,
              original_filename: origName, stored_filename: storedName,
              title, description: desc, folder, mime_type: mimeType,
              size_bytes: sizeBytes, width, height, entity_ref: entityRef,
              status: "active", uploaded_by: uploadedBy, uploaded_by_email: uploadedByEmail,
              created_at: createdAt, updated_at: updatedAt, archived_at: null, deleted_at: null,
            });
          }
          return { success: true };
        }
        if (n.startsWith("UPDATE media_assets SET title = ?, description = ?")) {
          const [title, desc, folder, context, slotId, entityRef, status, archivedAt, updatedAt, id] = params;
          const prev = tables.media_assets.get(id);
          if (prev) {
            tables.media_assets.set(id, {
              ...prev, title, description: desc, folder, context, slot_id: slotId,
              entity_ref: entityRef, status, archived_at: archivedAt, updated_at: updatedAt,
            });
          }
          return { success: true };
        }
        if (n.startsWith("UPDATE media_assets SET slot_id = COALESCE")) {
          const [slotId, entityRef, updatedAt, id] = params;
          const prev = tables.media_assets.get(id);
          if (prev) {
            tables.media_assets.set(id, {
              ...prev,
              slot_id: slotId || prev.slot_id,
              entity_ref: entityRef || prev.entity_ref,
              updated_at: updatedAt,
            });
          }
          return { success: true };
        }
        if (n.startsWith("UPDATE media_assets SET status = 'deleted'")) {
          const [deletedAt, updatedAt, id] = params;
          const prev = tables.media_assets.get(id);
          if (prev) {
            tables.media_assets.set(id, {
              ...prev, status: "deleted", deleted_at: deletedAt, updated_at: updatedAt, slot_id: null,
            });
          }
          return { success: true };
        }
        if (n.startsWith("INSERT INTO site_content") && n.includes("'content:draft'")) {
          const [valueJson, updatedBy, updatedByEmail, updatedAt] = params;
          const prev = tables.site_content.get("content:draft");
          tables.site_content.set("content:draft", {
            key: "content:draft", value_json: valueJson,
            version: prev ? Number(prev.version) + 1 : 1,
            updated_by: updatedBy, updated_by_email: updatedByEmail,
            updated_at: updatedAt, published_at: null,
          });
          return { success: true };
        }
        if (n.startsWith("INSERT INTO site_content") && n.includes("'content:published'")) {
          const [valueJson, updatedBy, updatedByEmail, updatedAt, publishedAt] = params;
          const prev = tables.site_content.get("content:published");
          tables.site_content.set("content:published", {
            key: "content:published", value_json: valueJson,
            version: prev ? Number(prev.version) + 1 : 1,
            updated_by: updatedBy, updated_by_email: updatedByEmail,
            updated_at: updatedAt, published_at: publishedAt,
          });
          return { success: true };
        }
        if (n.startsWith("INSERT INTO audit_logs")) {
          tables.audit_logs.push({ sql: n, params });
          return { success: true };
        }
        return { success: true };
      },
    };
    return stmt;
  }

  return {
    _tables: tables,
    prepare(sql) {
      return makeStmt(sql);
    },
    async batch(statements) {
      for (const st of statements) await st.run();
      return statements.map(() => ({ success: true }));
    },
  };
}

const TEST_HASH_PROMISE = hashPassword("phase2b-test-Secret!2026");

async function makeEnv(db, overrides = {}) {
  return {
    ENVIRONMENT: "development",
    ADMIN_EMAIL: "director@thetintedpass.in",
    ADMIN_PASSWORD_HASH: await TEST_HASH_PROMISE,
    MFA_ENCRYPTION_KEY: "phase2b-mfa-test-encryption-key-32b!!",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
    IMAGEKIT_PRIVATE_KEY: "ik_private_super_secret_do_not_expose",
    DB: db,
    ...overrides,
  };
}

async function makeAuthHeaders(db, email = "director@thetintedpass.in") {
  const hashMeta = parsePasswordHash(await TEST_HASH_PROMISE);
  const user = await syncAdminUserRecord(db, { email, passwordHashMeta: hashMeta });
  const session = await createAdminSession(db, { userId: user.id, tokenVersion: user.tokenVersion });
  return {
    Origin: "https://thetintedpass.in",
    Cookie: `ttp_admin_session=${session.rawToken}`,
    "X-CSRF-Token": session.csrfToken,
  };
}

function withMockedImageKitFetch(fn) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("https://upload.imagekit.io/api/v1/files/upload")) {
      const form = init.body;
      const folder = String(form.get("folder") || "");
      const fileName = String(form.get("fileName") || "img.png");
      const fileId = `ik_file_${calls.length + 1}`;
      calls.push({ type: "upload", url, auth: init.headers?.Authorization, folder, fileName, fileId });
      return new Response(
        JSON.stringify({
          fileId,
          name: fileName,
          filePath: `${folder}/${fileName}`,
          url: `https://ik.imagekit.io/thetintedpass${folder}/${fileName}`,
          width: 16,
          height: 12,
          size: 24,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.startsWith("https://api.imagekit.io/v1/files/")) {
      const fileId = decodeURIComponent(url.split("/").pop());
      calls.push({ type: "delete", url, auth: init.headers?.Authorization, fileId });
      return new Response(null, { status: 204 });
    }
    return originalFetch(input, init);
  };
  return Promise.resolve()
    .then(() => fn(calls))
    .finally(() => {
      globalThis.fetch = originalFetch;
    });
}

test("Phase2B Auth: Unauthenticated, bad-CSRF, and untrusted-origin requests to /api/admin/media* are rejected", async () => {
  const db = createPhase2bDb();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  for (const [method, p] of [
    ["GET", "/api/admin/media"],
    ["POST", "/api/admin/media/upload"],
    ["POST", "/api/admin/media/register-url"],
    ["PATCH", "/api/admin/media/abc"],
    ["DELETE", "/api/admin/media/abc"],
  ]) {
    const unauth = await worker.fetch(
      new Request(`https://api.thetintedpass.in${p}`, { method, headers: { Origin: "https://thetintedpass.in" } }),
      env,
      {}
    );
    assert.equal(unauth.status, 401);
  }

  const badOrigin = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/media/register-url", {
      method: "POST",
      headers: { ...authHeaders, Origin: "https://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://ik.imagekit.io/thetintedpass/thetintedpass/site/brand/logo.png" }),
    }),
    env,
    {}
  );
  assert.equal(badOrigin.status, 403);

  const missingCsrf = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/media/register-url", {
      method: "POST",
      headers: { Origin: "https://thetintedpass.in", Cookie: authHeaders.Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://ik.imagekit.io/thetintedpass/thetintedpass/site/brand/logo.png" }),
    }),
    env,
    {}
  );
  assert.equal(missingCsrf.status, 403);
});

test("Phase2B Upload Validation: Accepts JPEG/PNG/WebP magic bytes, sanitizes filename, rejects SVG, MIME spoofing, oversized & invalid folder", async () => {
  const db = createPhase2bDb();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  await withMockedImageKitFetch(async (ikCalls) => {
    const pngForm = new FormData();
    pngForm.append("file", new File([makePngBytes(16, 12)], "../../Field Study!.PNG", { type: "image/png" }));
    pngForm.append("folder", "site/shared-images");
    pngForm.append("title", "Pangong Sketch");
    const pngRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: pngForm,
      }),
      env,
      {}
    );
    assert.equal(pngRes.status, 201);
    const pngJson = await pngRes.json();
    assert.equal(pngJson.asset.storedFilename, "field-study.png");
    assert.equal(pngJson.asset.width, 16);
    assert.equal(pngJson.asset.height, 12);
    assert.equal(ikCalls[0].folder, "/thetintedpass/site/shared-images");
    assert.ok(!JSON.stringify(pngJson).includes("ik_private_super_secret"));

    for (const [bytes, name, mime, ext] of [
      [makeJpegBytes(20, 15), "sunset.JPG", "image/jpeg", "jpg"],
      [makeWebpVp8lBytes(14, 10), "monastery.webp", "image/webp", "webp"],
    ]) {
      const f = new FormData();
      f.append("file", new File([bytes], name, { type: mime }));
      f.append("folder", "journeys/expedition-images");
      const r = await worker.fetch(
        new Request("https://api.thetintedpass.in/api/admin/media/upload", {
          method: "POST",
          headers: authHeaders,
          body: f,
        }),
        env,
        {}
      );
      assert.equal(r.status, 201);
      const j = await r.json();
      assert.ok(j.asset.storedFilename.endsWith(`.${ext}`));
    }

    const svgForm = new FormData();
    svgForm.append("file", new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "xss.svg", { type: "image/svg+xml" }));
    svgForm.append("folder", "site/brand");
    const svgRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: svgForm,
      }),
      env,
      {}
    );
    assert.equal(svgRes.status, 415);

    const spoofForm = new FormData();
    spoofForm.append("file", new File(['<svg><script>alert(1)</script></svg>'], "evil.jpg", { type: "image/jpeg" }));
    spoofForm.append("folder", "site/brand");
    const spoofRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: spoofForm,
      }),
      env,
      {}
    );
    assert.equal(spoofRes.status, 415);

    const mismatchForm = new FormData();
    mismatchForm.append("file", new File([makePngBytes()], "wrong.jpg", { type: "image/jpeg" }));
    mismatchForm.append("folder", "site/brand");
    const mismatchRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: mismatchForm,
      }),
      env,
      {}
    );
    assert.equal(mismatchRes.status, 415);

    const bigBytes = new Uint8Array(8 * 1024 * 1024 + 32);
    bigBytes.set(makePngBytes(), 0);
    const bigForm = new FormData();
    bigForm.append("file", new File([bigBytes], "huge.png", { type: "image/png" }));
    bigForm.append("folder", "site/backgrounds");
    const bigRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: bigForm,
      }),
      env,
      {}
    );
    assert.equal(bigRes.status, 413);

    const badFolderForm = new FormData();
    badFolderForm.append("file", new File([makePngBytes()], "ok.png", { type: "image/png" }));
    badFolderForm.append("folder", "../secrets");
    const badFolderRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: badFolderForm,
      }),
      env,
      {}
    );
    assert.equal(badFolderRes.status, 400);

    const malformed = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      env,
      {}
    );
    assert.equal(malformed.status, 415);
  });
});

test("Phase2B Upload Rate Limiting & D1 Failure Compensating Rollback", async () => {
  const rlDb = createPhase2bDb();
  const rlEnv = await makeEnv(rlDb, { MEDIA_UPLOAD_RATE_LIMIT: "2" });
  const rlHeaders = await makeAuthHeaders(rlDb);

  await withMockedImageKitFetch(async () => {
    for (let i = 0; i < 2; i += 1) {
      const f = new FormData();
      f.append("file", new File([makePngBytes()], `rl-${i}.png`, { type: "image/png" }));
      f.append("folder", "site/shared-images");
      const r = await worker.fetch(
        new Request("https://api.thetintedpass.in/api/admin/media/upload", {
          method: "POST",
          headers: rlHeaders,
          body: f,
        }),
        rlEnv,
        {}
      );
      assert.equal(r.status, 201);
    }

    const blockedForm = new FormData();
    blockedForm.append("file", new File([makePngBytes()], "rl-3.png", { type: "image/png" }));
    blockedForm.append("folder", "site/shared-images");
    const blocked = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: rlHeaders,
        body: blockedForm,
      }),
      rlEnv,
      {}
    );
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("Retry-After"));
  });

  const failDb = createPhase2bDb({ failMediaInsert: true });
  const failEnv = await makeEnv(failDb);
  const failHeaders = await makeAuthHeaders(failDb);
  await withMockedImageKitFetch(async (ikCalls) => {
    const f = new FormData();
    f.append("file", new File([makePngBytes()], "rollback.png", { type: "image/png" }));
    f.append("folder", "site/shared-images");
    const res = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: failHeaders,
        body: f,
      }),
      failEnv,
      {}
    );
    assert.equal(res.status, 500);
    assert.equal(failDb._tables.media_assets.size, 0, "Failed D1 insert must leave zero media_assets rows");
    assert.equal(ikCalls.some((c) => c.type === "upload"), true);
    assert.equal(ikCalls.some((c) => c.type === "delete" && c.fileId === "ik_file_1"), true);
  });
});

test("Phase2B URL Registration, Duplicate Prevention, Replacement, Reference Protection & Archive Lifecycle", async () => {
  const db = createPhase2bDb();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  const oldPubUrl = "https://ik.imagekit.io/thetintedpass/thetintedpass/site/backgrounds/old-hero.jpg";
  db._tables.site_content.set("content:published", {
    key: "content:published",
    version: 1,
    value_json: JSON.stringify({
      heroHeading: "Beyond Generic Sightseeing",
      assets: { homeLandscape: { id: "homeLandscape", src: oldPubUrl } },
    }),
  });
  db._tables.site_content.set("content:draft", {
    key: "content:draft",
    version: 1,
    value_json: JSON.stringify({
      heroHeading: "Beyond Generic Sightseeing",
      assets: { homeLandscape: { id: "homeLandscape", src: oldPubUrl } },
    }),
  });

  for (const badUrl of [
    "http://ik.imagekit.io/thetintedpass/thetintedpass/site/shared-images/test.jpg",
    "https://evil.example.com/test.jpg",
    "https://ik.imagekit.io/otheraccount/test.jpg",
    "javascript:alert(1)",
  ]) {
    const badRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/register-url", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ url: badUrl, folder: "site/shared-images" }),
      }),
      env,
      {}
    );
    assert.equal(badRes.status, 400);
  }

  const regOld = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/media/register-url", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        url: oldPubUrl,
        title: "Old Hero Mountain",
        folder: "site/backgrounds",
        slotId: "homeLandscape",
      }),
    }),
    env,
    {}
  );
  assert.equal(regOld.status, 201);
  const oldAsset = (await regOld.json()).asset;
  assert.equal(oldAsset.inPublishedContent, true);
  assert.equal(oldAsset.referenced, true);

  const dupRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/media/register-url", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${oldPubUrl}?updatedAt=99999`,
        title: "Old Hero Mountain Duplicate",
      }),
    }),
    env,
    {}
  );
  assert.equal(dupRes.status, 200);
  const dupJson = await dupRes.json();
  assert.equal(dupJson.duplicate, true);
  assert.equal(db._tables.media_assets.size, 1);

  const blockedDelete = await worker.fetch(
    new Request(`https://api.thetintedpass.in/api/admin/media/${oldAsset.id}`, {
      method: "DELETE",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(blockedDelete.status, 409);
  const blockedDeleteJson = await blockedDelete.json();
  assert.equal(blockedDeleteJson.canArchive, true);
  assert.ok(blockedDeleteJson.references.length >= 1);

  const archiveRes = await worker.fetch(
    new Request(`https://api.thetintedpass.in/api/admin/media/${oldAsset.id}`, {
      method: "PATCH",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Archived Old Hero", status: "archived" }),
    }),
    env,
    {}
  );
  assert.equal(archiveRes.status, 200);
  assert.equal((await archiveRes.json()).asset.status, "archived");

  await withMockedImageKitFetch(async (ikCalls) => {
    const upForm = new FormData();
    upForm.append("file", new File([makePngBytes(32, 18)], "new-hero.png", { type: "image/png" }));
    upForm.append("folder", "site/backgrounds");
    upForm.append("title", "New Spring Hero");
    const upRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: upForm,
      }),
      env,
      {}
    );
    assert.equal(upRes.status, 201);
    const newAsset = (await upRes.json()).asset;

    const assignRes = await worker.fetch(
      new Request(`https://api.thetintedpass.in/api/admin/media/${newAsset.id}/assign`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ slotId: "homeLandscape", updateDraft: true }),
      }),
      env,
      {}
    );
    assert.equal(assignRes.status, 200);

    const publicBefore = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), env, {});
    const publicBeforeJson = await publicBefore.json();
    assert.equal(publicBeforeJson.content.assets.homeLandscape.src, oldPubUrl);

    const blockDraftAsset = await worker.fetch(
      new Request(`https://api.thetintedpass.in/api/admin/media/${newAsset.id}`, {
        method: "DELETE",
        headers: authHeaders,
      }),
      env,
      {}
    );
    assert.equal(blockDraftAsset.status, 409);

    const pubRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/publish", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      env,
      {}
    );
    assert.equal(pubRes.status, 200);

    const publicAfter = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), env, {});
    const publicAfterJson = await publicAfter.json();
    assert.equal(publicAfterJson.content.assets.homeLandscape.src, newAsset.url);

    const unrefDelete = await worker.fetch(
      new Request(`https://api.thetintedpass.in/api/admin/media/${oldAsset.id}`, {
        method: "DELETE",
        headers: authHeaders,
      }),
      env,
      {}
    );
    assert.equal(unrefDelete.status, 200);

    const tempForm = new FormData();
    tempForm.append("file", new File([makePngBytes()], "temp.png", { type: "image/png" }));
    tempForm.append("folder", "site/shared-images");
    const tempUp = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/media/upload", {
        method: "POST",
        headers: authHeaders,
        body: tempForm,
      }),
      env,
      {}
    );
    const tempAsset = (await tempUp.json()).asset;
    const tempDel = await worker.fetch(
      new Request(`https://api.thetintedpass.in/api/admin/media/${tempAsset.id}`, {
        method: "DELETE",
        headers: authHeaders,
      }),
      env,
      {}
    );
    assert.equal(tempDel.status, 200);
    assert.equal(ikCalls.some((c) => c.type === "delete" && c.fileId === tempAsset.imagekitFileId), true);
  });
});

test("Phase2B D1 Migration 0003 preserves existing media_assets records on real SQLite database", async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ttp-phase2b-mig-"));
  const persistDir = path.join(tempRoot, "state");
  const workerDir = path.resolve(process.cwd());
  const wranglerBin = path.join(workerDir, "node_modules", ".bin", "wrangler.cmd");
  const execEnv = { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };

  try {
    const m01 = fs.readFileSync(path.join(workerDir, "migrations", "0001_initial_schema.sql"), "utf8");
    const m02 = fs.readFileSync(path.join(workerDir, "migrations", "0002_cms_refinements.sql"), "utf8");
    const m03 = fs.readFileSync(path.join(workerDir, "migrations", "0003_media_library.sql"), "utf8");

    const initSqlPath = path.join(tempRoot, "pre_0003.sql");
    fs.writeFileSync(
      initSqlPath,
      `${m01}\n${m02}\nINSERT INTO media_assets (id, slot_id, context, imagekit_file_id, imagekit_path, url, mime_type, size_bytes, original_filename, status, uploaded_by_email) VALUES ('legacy-row-1', 'homeLandscape', 'cms', 'ik_legacy_1', '/thetintedpass/site/backgrounds/legacy.jpg', 'https://ik.imagekit.io/thetintedpass/thetintedpass/site/backgrounds/legacy.jpg', 'image/jpeg', 42000, 'legacy.jpg', 'active', 'director@thetintedpass.in');`,
      "utf8"
    );

    const step1 = spawnSync(
      wranglerBin,
      ["d1", "execute", "thetintedpass_db", "--local", "--persist-to", persistDir, "--file", initSqlPath],
      { cwd: workerDir, env: execEnv, shell: true, encoding: "utf8" }
    );
    assert.equal(step1.status, 0, step1.stderr || step1.stdout);

    const step2 = spawnSync(
      wranglerBin,
      [
        "d1", "execute", "thetintedpass_db", "--local", "--persist-to", persistDir,
        "--file", path.join(workerDir, "migrations", "0003_media_library.sql"),
      ],
      { cwd: workerDir, env: execEnv, shell: true, encoding: "utf8" }
    );
    assert.equal(step2.status, 0, step2.stderr || step2.stdout);

    const verifySql = path.join(tempRoot, "verify.sql");
    fs.writeFileSync(
      verifySql,
      `UPDATE media_assets SET status = 'archived', title = 'Preserved Legacy Asset' WHERE id = 'legacy-row-1';
       SELECT id, title, status, original_filename, stored_filename, size_bytes FROM media_assets WHERE id = 'legacy-row-1';`,
      "utf8"
    );
    const step3 = spawnSync(
      wranglerBin,
      ["d1", "execute", "thetintedpass_db", "--local", "--persist-to", persistDir, "--file", verifySql],
      { cwd: workerDir, env: execEnv, shell: true, encoding: "utf8" }
    );
    assert.equal(step3.status, 0, step3.stderr || step3.stdout);
    assert.ok(step3.stdout.includes("Preserved Legacy Asset"));
    assert.ok(step3.stdout.includes("archived"));
    assert.ok(m03.includes("DROP TABLE media_assets"));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
