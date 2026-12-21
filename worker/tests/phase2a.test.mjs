import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { buildCuratedSeedDocuments } from "../scripts/seed-defaults.mjs";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { seedSiteContentDocuments } from "../src/utils/seedService.js";
import { createAdminSession, syncAdminUserRecord } from "../src/utils/sessionAuth.js";

function createPhase2aDb({ failBatch = false } = {}) {
  const tables = {
    admin_users: new Map(),
    sessions: new Map(),
    site_content: new Map(),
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
        const normalized = sql.replace(/\s+/g, " ").trim();

        if (normalized.startsWith("SELECT 1")) {
          return { results: [{ healthy: 1 }] };
        }
        if (normalized.includes("FROM sessions s JOIN admin_users u ON u.id = s.user_id WHERE s.id = ?")) {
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
        if (normalized.includes("FROM admin_users") && normalized.includes("WHERE email = ?")) {
          const match = Array.from(tables.admin_users.values()).find((u) => u.email === params[0]);
          return { results: match ? [match] : [] };
        }
        if (normalized.includes("FROM site_content WHERE key IN ('content:published', 'sketchbook:published')")) {
          const results = [];
          for (const k of ["content:published", "sketchbook:published"]) {
            if (tables.site_content.has(k)) results.push(tables.site_content.get(k));
          }
          return { results };
        }
        if (normalized.includes("FROM site_content WHERE key IN ('content:draft', 'content:published')")) {
          const results = [];
          for (const k of ["content:draft", "content:published"]) {
            if (tables.site_content.has(k)) results.push(tables.site_content.get(k));
          }
          return { results };
        }
        if (normalized.includes("FROM site_content WHERE key = 'content:draft'")) {
          const row = tables.site_content.get("content:draft");
          return { results: row ? [row] : [] };
        }
        if (normalized.includes("FROM site_content WHERE key IN ('content:published', 'content:draft', 'sketchbook:published', 'sketchbook:draft')")) {
          return { results: Array.from(tables.site_content.values()) };
        }
        return { results: [] };
      },
      async run() {
        const normalized = sql.replace(/\s+/g, " ").trim();

        if (normalized.startsWith("INSERT INTO admin_users")) {
          const [id, email, username, displayName, digest, salt, algo, iters, lastLogin, createdAt, updatedAt] = params;
          tables.admin_users.set(id, {
            id,
            email,
            username,
            display_name: displayName,
            role: "admin",
            password_hash: digest,
            password_salt: salt,
            password_algo: algo,
            password_iterations: iters,
            token_version: 1,
            is_active: 1,
            last_login_at: lastLogin,
            created_at: createdAt,
            updated_at: updatedAt,
          });
          return { success: true };
        }

        if (normalized.startsWith("UPDATE admin_users")) {
          const id = params[params.length - 1];
          const prev = tables.admin_users.get(id);
          if (prev) {
            tables.admin_users.set(id, { ...prev, last_login_at: params[4], updated_at: params[5] });
          }
          return { success: true };
        }

        if (normalized.startsWith("INSERT INTO sessions")) {
          const [id, userId, csrfHash, tokenVersion, createdAt, lastSeenAt, expiresAt] = params;
          tables.sessions.set(id, {
            id,
            user_id: userId,
            csrf_token_hash: csrfHash,
            token_version: tokenVersion,
            created_at: createdAt,
            last_seen_at: lastSeenAt,
            expires_at: expiresAt,
            revoked_at: null,
          });
          return { success: true };
        }

        if (normalized.startsWith("UPDATE sessions SET last_seen_at = ?")) {
          const [lastSeen, id] = params;
          const prev = tables.sessions.get(id);
          if (prev) tables.sessions.set(id, { ...prev, last_seen_at: lastSeen });
          return { success: true };
        }

        if (normalized.startsWith("INSERT OR IGNORE INTO site_content")) {
          const [key, valueJson, updatedAt, publishedAt] = params;
          if (!tables.site_content.has(key)) {
            tables.site_content.set(key, {
              key,
              value_json: valueJson,
              version: 1,
              updated_by: null,
              updated_by_email: "seed-script",
              updated_at: updatedAt,
              published_at: publishedAt,
            });
          }
          return { success: true };
        }

        if (normalized.startsWith("INSERT INTO site_content") && normalized.includes("'content:draft'")) {
          const [valueJson, updatedBy, updatedByEmail, updatedAt] = params;
          const prev = tables.site_content.get("content:draft");
          tables.site_content.set("content:draft", {
            key: "content:draft",
            value_json: valueJson,
            version: prev ? Number(prev.version) + 1 : 1,
            updated_by: updatedBy,
            updated_by_email: updatedByEmail,
            updated_at: updatedAt,
            published_at: null,
          });
          return { success: true };
        }

        if (normalized.startsWith("INSERT INTO site_content") && normalized.includes("'content:published'")) {
          const [valueJson, updatedBy, updatedByEmail, updatedAt, publishedAt] = params;
          const prev = tables.site_content.get("content:published");
          tables.site_content.set("content:published", {
            key: "content:published",
            value_json: valueJson,
            version: prev ? Number(prev.version) + 1 : 1,
            updated_by: updatedBy,
            updated_by_email: updatedByEmail,
            updated_at: updatedAt,
            published_at: publishedAt,
          });
          return { success: true };
        }

        if (normalized.startsWith("INSERT INTO audit_logs")) {
          tables.audit_logs.push({ sql: normalized, params });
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
      if (failBatch) {
        throw new Error("Simulated atomic batch failure");
      }
      for (const st of statements) {
        await st.run();
      }
      return statements.map(() => ({ success: true }));
    },
  };
}

const TEST_HASH_PROMISE = hashPassword("phase2a-test-Secret!2026");

async function makeEnv(db, overrides = {}) {
  return {
    ENVIRONMENT: "development",
    ADMIN_EMAIL: "director@thetintedpass.in",
    ADMIN_PASSWORD_HASH: await TEST_HASH_PROMISE,
    MFA_ENCRYPTION_KEY: "phase2a-mfa-test-encryption-key-32b!!",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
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

test("Phase2A Auth: Unauthenticated, bad-CSRF, and untrusted-origin requests to /api/admin/content and /api/admin/publish are rejected", async () => {
  const db = createPhase2aDb();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  for (const [method, path] of [
    ["GET", "/api/admin/content"],
    ["PUT", "/api/admin/content"],
    ["POST", "/api/admin/publish"],
  ]) {
    const unauth = await worker.fetch(
      new Request(`https://api.thetintedpass.in${path}`, {
        method,
        headers: { Origin: "https://thetintedpass.in" },
      }),
      env,
      {}
    );
    assert.equal(unauth.status, 401, `${method} ${path} unauthenticated must be 401`);

    if (method === "PUT" || method === "POST") {
      const badOrigin = await worker.fetch(
        new Request(`https://api.thetintedpass.in${path}`, {
          method,
          headers: { ...authHeaders, Origin: "https://evil.example" },
        }),
        env,
        {}
      );
      assert.equal(badOrigin.status, 403, `${method} ${path} disallowed Origin must be 403`);

      const missingCsrf = await worker.fetch(
        new Request(`https://api.thetintedpass.in${path}`, {
          method,
          headers: { Origin: "https://thetintedpass.in", Cookie: authHeaders.Cookie },
        }),
        env,
        {}
      );
      assert.equal(missingCsrf.status, 403, `${method} ${path} missing CSRF must be 403`);
    }
  }
});

test("Phase2A Draft Save: Valid PUT /api/admin/content saves draft, keeps published intact, and writes audit log", async () => {
  const db = createPhase2aDb();
  const seeds = await buildCuratedSeedDocuments();
  await seedSiteContentDocuments(db, seeds);
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  const updatedDraft = {
    ...seeds.contentDoc,
    heroHeading: "Draft Himalayan Headline",
    contactEmail: "thetintedpass@gmail.com",
  };

  const putRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "PUT",
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        content: updatedDraft,
        email: "attacker@evil.example",
      }),
    }),
    env,
    {}
  );

  assert.equal(putRes.status, 200);
  const putJson = await putRes.json();
  assert.equal(putJson.ok, true);
  assert.equal(putJson.status, "draft_saved");
  assert.equal(putJson.draftVersion, 2);
  assert.equal(putJson.updatedByEmail, "director@thetintedpass.in");

  // Confirm GET /api/admin/content returns saved draft separately from intact published
  const getAdminRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", { method: "GET", headers: authHeaders }),
    env,
    {}
  );
  assert.equal(getAdminRes.status, 200);
  const adminJson = await getAdminRes.json();
  assert.equal(adminJson.draft.version, 2);
  assert.equal(adminJson.draft.content.heroHeading, "Draft Himalayan Headline");
  assert.equal(adminJson.published.version, 1);
  assert.equal(adminJson.published.content.heroHeading, "Beyond Generic Sightseeing");

  // Confirm public GET /api/content still serves v1 published ONLY (draft never leaks)
  const pubRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/content", { method: "GET" }),
    env,
    {}
  );
  const pubJson = await pubRes.json();
  assert.equal(pubJson.content.heroHeading, "Beyond Generic Sightseeing");
  assert.equal(JSON.stringify(pubJson).includes("Draft Himalayan Headline"), false);

  // Confirm audit log captured verified session email
  assert.equal(db._tables.audit_logs.length, 1);
  assert.equal(db._tables.audit_logs[0].params[2], "director@thetintedpass.in");
});

test("Phase2A Validation: Rejects malformed, base64, javascript: URL, prototype keys, and oversized payloads", async () => {
  const db = createPhase2aDb();
  const seeds = await buildCuratedSeedDocuments();
  await seedSiteContentDocuments(db, seeds);
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  // Bad Content-Type -> 415
  const badCt = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "text/plain" },
      body: JSON.stringify({ content: seeds.contentDoc }),
    }),
    env,
    {}
  );
  assert.equal(badCt.status, 415);

  // Base64 data:image blob rejected -> 400
  const badBase64 = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        content: {
          ...seeds.contentDoc,
          assets: { homeLandscape: { id: "homeLandscape", src: "data:image/png;base64,AAAA" } },
        },
      }),
    }),
    env,
    {}
  );
  assert.equal(badBase64.status, 400);

  // Prototype pollution key rejected -> 400
  const protoRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: '{"content":{"heroHeading":"Test","__proto__":{"polluted":true}}}',
    }),
    env,
    {}
  );
  assert.equal(protoRes.status, 400);

  // Oversized payload rejected -> 413
  const huge = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ content: { heroHeading: "a".repeat(1_650_000) } }),
    }),
    env,
    {}
  );
  assert.equal(huge.status, 413);
});

test("Phase2A Publish: POST /api/admin/publish promotes validated draft atomically and updates GET /api/content + ETag", async () => {
  const db = createPhase2aDb();
  const seeds = await buildCuratedSeedDocuments();
  await seedSiteContentDocuments(db, seeds);
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  const pubBeforeRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/content", { method: "GET" }),
    env,
    {}
  );
  const etagBefore = pubBeforeRes.headers.get("ETag");

  // Save draft first
  await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        content: { ...seeds.contentDoc, heroHeading: "Promoted Live Heading" },
      }),
    }),
    env,
    {}
  );

  const pubAction = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: "{}",
    }),
    env,
    {}
  );
  assert.equal(pubAction.status, 200);
  const pubActionJson = await pubAction.json();
  assert.equal(pubActionJson.ok, true);
  assert.equal(pubActionJson.publishedVersion, 2);
  assert.equal(pubActionJson.publishedByEmail, "director@thetintedpass.in");
  assert.ok(pubActionJson.publishedAt);

  // Confirm GET /api/content now serves updated published content & rotated ETag
  const pubAfterRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/content", {
      method: "GET",
      headers: { "If-None-Match": etagBefore },
    }),
    env,
    {}
  );
  assert.equal(pubAfterRes.status, 200);
  assert.notEqual(pubAfterRes.headers.get("ETag"), etagBefore);
  const pubAfterJson = await pubAfterRes.json();
  assert.equal(pubAfterJson.content.heroHeading, "Promoted Live Heading");
});

test("Phase2A Publish Failure Safety: Invalid or missing draft or batch failure leaves existing published content untouched", async () => {
  const db = createPhase2aDb();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  // No draft row exists -> 404
  const noDraft = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(noDraft.status, 404);

  // Seed valid published, then inject corrupt draft row -> must fail 422 without overwriting published
  const seeds = await buildCuratedSeedDocuments();
  await seedSiteContentDocuments(db, seeds);
  db._tables.site_content.set("content:draft", {
    key: "content:draft",
    value_json: JSON.stringify({
      ...seeds.contentDoc,
      assets: { badSlot: { id: "badSlot", src: "javascript:alert(1)" } },
    }),
    version: 9,
    updated_at: new Date().toISOString(),
  });

  const invalidPub = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(invalidPub.status, 422);
  const stillPublished = JSON.parse(db._tables.site_content.get("content:published").value_json);
  assert.equal(stillPublished.heroHeading, "Beyond Generic Sightseeing");
  assert.equal(db._tables.site_content.get("content:published").version, 1);

  // Batch failure returns 500 cleanly without altering published row
  const failingDb = createPhase2aDb({ failBatch: true });
  await seedSiteContentDocuments(failingDb, seeds);
  const failHeaders = await makeAuthHeaders(failingDb);
  const failRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: failHeaders,
    }),
    await makeEnv(failingDb),
    {}
  );
  assert.equal(failRes.status, 500);
  assert.equal(failingDb._tables.site_content.get("content:published").version, 1);
});
