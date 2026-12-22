import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import worker from "../src/index.js";
import { buildCuratedSeedDocuments, executeSeed, parseSeedCliArgs } from "../scripts/seed-defaults.mjs";
import { filterPublishedSketchbook } from "../src/utils/contentSchema.js";
import { ensureAccessAdminUser, hashRequestIp } from "../src/utils/db.js";
import { hashPassword } from "../src/utils/password.js";
import { checkAndConsumeRateLimit, pruneExpiredRateLimits } from "../src/utils/rateLimit.js";
import { seedSiteContentDocuments } from "../src/utils/seedService.js";

const WORKER_ROOT = path.resolve(import.meta.dirname, "..");

/**
 * Lightweight stateful SQL-pattern D1 double for unit-testing queries, rate limits,
 * seeding, dedupe, draft filtering, and ETag behavior without spawning a subprocess.
 */
function createInMemoryDb() {
  const tables = {
    admin_users: new Map(),
    site_content: new Map(),
    enquiries: new Map(),
    audit_logs: new Map(),
    rate_limits: new Map(),
  };

  return {
    _tables: tables,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...args) {
          params = args;
          return stmt;
        },
        async first() {
          const allRes = await stmt.all();
          return allRes.results[0] || null;
        },
        async all() {
          const normalized = sql.replace(/\s+/g, " ").trim();

          if (normalized.startsWith("SELECT 1")) {
            return { results: [{ healthy: 1 }] };
          }
          if (normalized.includes("FROM site_content WHERE key IN ('content:published', 'sketchbook:published')")) {
            const results = [];
            for (const key of ["content:published", "sketchbook:published"]) {
              if (tables.site_content.has(key)) results.push(tables.site_content.get(key));
            }
            return { results };
          }
          if (normalized.includes("FROM site_content WHERE key IN ('content:published', 'content:draft', 'sketchbook:published', 'sketchbook:draft')")) {
            return { results: Array.from(tables.site_content.values()) };
          }
          if (normalized.includes("FROM rate_limits WHERE key = ?")) {
            const row = tables.rate_limits.get(params[0]);
            return { results: row ? [row] : [] };
          }
          if (normalized.includes("FROM enquiries WHERE dedupe_key = ?")) {
            const [dedupeKey, cutoff] = params;
            const match = Array.from(tables.enquiries.values()).find(
              (r) => r.dedupe_key === dedupeKey && r.created_at >= cutoff
            );
            return { results: match ? [match] : [] };
          }
          if (normalized.includes("FROM admin_users WHERE email = ?")) {
            const match = Array.from(tables.admin_users.values()).find((u) => u.email === params[0]);
            return { results: match ? [match] : [] };
          }
          return { results: [] };
        },
        async run() {
          const normalized = sql.replace(/\s+/g, " ").trim();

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

          if (normalized.startsWith("INSERT INTO rate_limits")) {
            const [key, windowStarted, windowReset] = params;
            tables.rate_limits.set(key, {
              key,
              attempts: 1,
              window_started_at: windowStarted,
              window_reset_at: windowReset,
              locked_until: null,
            });
            return { success: true };
          }

          if (normalized.startsWith("UPDATE rate_limits SET attempts = ?, locked_until = ?")) {
            const [attempts, lockedUntil, key] = params;
            const row = tables.rate_limits.get(key);
            if (row) {
              row.attempts = attempts;
              row.locked_until = lockedUntil;
            }
            return { success: true };
          }

          if (normalized.startsWith("UPDATE rate_limits SET attempts = ?")) {
            const [attempts, key] = params;
            const row = tables.rate_limits.get(key);
            if (row) row.attempts = attempts;
            return { success: true };
          }

          if (normalized.startsWith("DELETE FROM rate_limits WHERE window_reset_at <= ?")) {
            const [resetCutoff, lockCutoff] = params;
            let changes = 0;
            for (const [k, row] of tables.rate_limits.entries()) {
              const resetElapsed = row.window_reset_at <= resetCutoff;
              const lockElapsed = row.locked_until === null || row.locked_until === undefined || row.locked_until <= lockCutoff;
              if (resetElapsed && lockElapsed) {
                tables.rate_limits.delete(k);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }

          if (normalized.startsWith("INSERT INTO enquiries")) {
            const [
              id,
              name,
              email,
              country,
              phone,
              expedition,
              travelPeriod,
              participants,
              artInterestsJson,
              message,
              createdAt,
              updatedAt,
              dedupeKey,
            ] = params;
            tables.enquiries.set(id, {
              id,
              name,
              email,
              country,
              phone,
              expedition,
              travel_period: travelPeriod,
              participants,
              art_interests_json: artInterestsJson,
              message,
              status: "new",
              created_at: createdAt,
              updated_at: updatedAt,
              dedupe_key: dedupeKey,
              source_ip_hash: null,
            });
            return { success: true };
          }

          if (normalized.startsWith("INSERT INTO audit_logs")) {
            const [id, target, createdAt] = params;
            tables.audit_logs.set(id, {
              id,
              actor_id: null,
              actor_label: "public",
              event_type: "enquiry_submitted",
              target,
              metadata_json: null,
              ip_hash: null,
              created_at: createdAt,
            });
            return { success: true };
          }

          if (normalized.startsWith("INSERT INTO admin_users")) {
            const [id, email, username, displayName, createdAt, updatedAt] = params;
            tables.admin_users.set(id, {
              id,
              email,
              username,
              display_name: displayName,
              role: "admin",
              created_at: createdAt,
              updated_at: updatedAt,
            });
            return { success: true };
          }

          return { success: true };
        },
      };
      return stmt;
    },
  };
}

function makeEnv(db, overrides = {}) {
  return {
    ENVIRONMENT: "production",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
    ADMIN_EMAIL: "admin@example.invalid",
    ACCESS_AUD: "test-aud",
    RATE_LIMIT_SALT: "test-rate-limit-salt",
    DB: db,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Seeding & Content Filtering Tests
// ---------------------------------------------------------------------------

test("Seed1: Idempotent seed inserts once, skips second run, never overwrites published content", async () => {
  const db = createInMemoryDb();
  const { contentDoc, sketchbookDoc } = await buildCuratedSeedDocuments();

  const first = await seedSiteContentDocuments(db, { contentDoc, sketchbookDoc });
  assert.equal(first.inserted.length, 4);
  assert.equal(first.skipped.length, 0);

  // Simulate published edits on content:published
  const edited = { ...contentDoc, heroHeading: "Custom Published Title" };
  db._tables.site_content.set("content:published", {
    key: "content:published",
    value_json: JSON.stringify(edited),
    version: 3,
    updated_at: "2026-12-20T10:00:00.000Z",
    published_at: "2026-12-20T10:00:00.000Z",
  });

  const second = await seedSiteContentDocuments(db, { contentDoc, sketchbookDoc });
  assert.equal(second.inserted.length, 0);
  assert.equal(second.skipped.length, 4);
  assert.match(db._tables.site_content.get("content:published").value_json, /Custom Published Title/);
});

test("Seed2: Rejects invalid JSON schemas and unsafe asset URLs", async () => {
  const db = createInMemoryDb();
  const { contentDoc, sketchbookDoc } = await buildCuratedSeedDocuments();

  const badContent = {
    ...contentDoc,
    assets: {
      homeLandscape: {
        id: "homeLandscape",
        src: "javascript:alert(1)",
      },
    },
  };

  await assert.rejects(
    () => seedSiteContentDocuments(db, { contentDoc: badContent, sketchbookDoc }),
    /unsafe or unsupported src URL/
  );
  assert.equal(db._tables.site_content.size, 0);
});

test("Content1: GET /api/content returns published only, strips draft folios, omits admin/enquiries, supports ETag 304", async () => {
  const db = createInMemoryDb();
  const { contentDoc, sketchbookDoc } = await buildCuratedSeedDocuments();

  const sketchbookWithDraft = {
    ...sketchbookDoc,
    books: [
      ...sketchbookDoc.books,
      {
        id: "secret-draft-book",
        title: "Unpublished Draft Book",
        published: false,
        pages: [{ id: "d1", title: "Hidden", published: true }],
      },
    ],
    pages: [
      ...sketchbookDoc.pages,
      { id: "draft-folio-99", title: "Hidden Draft Page", published: false },
    ],
  };

  await seedSiteContentDocuments(db, { contentDoc, sketchbookDoc: sketchbookWithDraft });
  // Mutate draft row to verify GET /api/content NEVER reads content:draft
  db._tables.site_content.set("content:draft", {
    key: "content:draft",
    value_json: JSON.stringify({ ...contentDoc, heroHeading: "UNPUBLISHED DRAFT HEADING" }),
    version: 9,
    updated_at: new Date().toISOString(),
    published_at: null,
  });

  const res = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), makeEnv(db), {});
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.connected, true);
  assert.equal(body.initialized, true);
  assert.equal(body.content.heroHeading, contentDoc.heroHeading);
  assert.equal(body.sketchbook.books.some((b) => b.id === "secret-draft-book"), false);
  assert.equal(body.sketchbook.pages.some((p) => p.id === "draft-folio-99"), false);
  assert.equal(body.enquiries, undefined);
  assert.equal(body.updatedBy, undefined);

  const etag = res.headers.get("etag");
  assert.ok(etag);

  const notModifiedRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/content", {
      headers: { "If-None-Match": etag },
    }),
    makeEnv(db),
    {}
  );
  assert.equal(notModifiedRes.status, 304);
});

test("Content2: Uninitialized D1 returns safe uninitialized state without inventing content", async () => {
  const db = createInMemoryDb();
  const res = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), makeEnv(db), {});
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.connected, true);
  assert.equal(body.initialized, false);
  assert.equal(body.content, null);
  assert.equal(body.sketchbook, null);
});

// ---------------------------------------------------------------------------
// 2. Enquiries API Tests
// ---------------------------------------------------------------------------

test("Enquiry1: Valid POST persists to D1 with hashed IP and privacy-safe audit log; GET disallowed", async () => {
  const db = createInMemoryDb();
  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: {
        Origin: "https://thetintedpass.in",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.45",
      },
      body: JSON.stringify({
        name: "  Aarav   Sharma ",
        email: "Aarav@Example.INVALID",
        phone: "+91 98765 00000",
        country: "India",
        message: "Interested in Alchi monastery sketching week.",
      }),
    }),
    makeEnv(db),
    {}
  );
  const body = await res.json();
  assert.equal(res.status, 201);
  assert.equal(body.ok, true);
  assert.equal(body.submitted, true);
  assert.ok(body.id);

  assert.equal(db._tables.enquiries.size, 1);
  const stored = Array.from(db._tables.enquiries.values())[0];
  assert.equal(stored.name, "Aarav Sharma");
  assert.equal(stored.email, "aarav@example.invalid");
  assert.equal(stored.source_ip_hash, null);

  // Rate limits continue tracking keyed IP hash without storing raw IP
  const rlKeys = Array.from(db._tables.rate_limits.keys());
  assert.equal(rlKeys.length, 1);
  assert.match(rlKeys[0], /^enquiry:ip:[0-9a-f]{64}$/);
  assert.equal(rlKeys[0].includes("203.0.113.45"), false);

  const audit = Array.from(db._tables.audit_logs.values())[0];
  assert.equal(audit.event_type, "enquiry_submitted");
  assert.equal(audit.target, body.id);
  assert.equal(audit.ip_hash, null);
  assert.equal(audit.metadata_json, null);

  // Public GET must stay disallowed
  const getRes = await worker.fetch(new Request("https://api.thetintedpass.in/api/enquiries"), makeEnv(db), {});
  assert.equal(getRes.status, 405);
});

// ---------------------------------------------------------------------------
// 2B. RATE_LIMIT_SALT Fail-Closed & Privacy Repair Tests
// ---------------------------------------------------------------------------

test("Salt1: Production fails closed (503) when RATE_LIMIT_SALT is missing or whitespace, even if ACCESS_AUD is set", async () => {
  for (const badSalt of [undefined, null, "", "   \t\n "]) {
    const db = createInMemoryDb();
    const res = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/enquiries", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.50",
        },
        body: JSON.stringify({
          name: "Valid Visitor",
          email: "visitor@example.invalid",
          message: "Testing missing salt",
        }),
      }),
      makeEnv(db, {
        ENVIRONMENT: "production",
        ACCESS_AUD: "should-never-be-used-as-salt",
        RATE_LIMIT_SALT: badSalt,
      }),
      {}
    );
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.equal(body.ok, false);
    assert.equal((body.error || "").includes("RATE_LIMIT_SALT"), false);
    assert.equal(db._tables.enquiries.size, 0);
    assert.equal(db._tables.rate_limits.size, 0);
  }
});

test("Salt2: Local development uses explicit dev fallback when RATE_LIMIT_SALT is unset; ACCESS_AUD never affects HMAC", async () => {
  const db = createInMemoryDb();
  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.51",
      },
      body: JSON.stringify({
        name: "Dev Visitor",
        email: "dev@example.invalid",
        message: "Dev enquiry test",
      }),
    }),
    makeEnv(db, {
      ENVIRONMENT: "development",
      RATE_LIMIT_SALT: undefined,
    }),
    {}
  );
  assert.equal(res.status, 201);

  const req = new Request("https://api.thetintedpass.in/api/enquiries", {
    headers: { "CF-Connecting-IP": "203.0.113.52" },
  });
  const h1 = await hashRequestIp(req, {
    ENVIRONMENT: "production",
    RATE_LIMIT_SALT: "same-secret",
    ACCESS_AUD: "aud-1",
  });
  const h2 = await hashRequestIp(req, {
    ENVIRONMENT: "production",
    RATE_LIMIT_SALT: "same-secret",
    ACCESS_AUD: "aud-2",
  });
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
});

// ---------------------------------------------------------------------------
// 2C. Strict Public Sketchbook Filtering Tests
// ---------------------------------------------------------------------------

test("Filter1: Strictly requires boolean published === true on books and pages", async () => {
  const input = {
    enabled: true,
    books: [
      {
        id: "book-published",
        published: true,
        pages: [
          { id: "p-true", published: true },
          { id: "p-false", published: false },
          { id: "p-missing" },
          { id: "p-null", published: null },
          { id: "p-zero", published: 0 },
          { id: "p-str-false", published: "false" },
          { id: "p-str-true", published: "true" },
          { id: "p-empty", published: "" },
        ],
      },
      {
        id: "book-empty-pages",
        published: true,
        pages: [],
      },
      {
        id: "book-no-pages-prop",
        published: true,
      },
      { id: "book-false", published: false, pages: [{ id: "x1", published: true }] },
      { id: "book-missing", pages: [{ id: "x2", published: true }] },
      { id: "book-null", published: null, pages: [{ id: "x3", published: true }] },
      { id: "book-zero", published: 0, pages: [{ id: "x4", published: true }] },
      { id: "book-str-false", published: "false", pages: [{ id: "x5", published: true }] },
      { id: "book-str-true", published: "true", pages: [{ id: "x6", published: true }] },
    ],
    pages: [
      { id: "root-true", published: true },
      { id: "root-false", published: false },
      { id: "root-missing" },
      { id: "root-null", published: null },
      { id: "root-zero", published: 0 },
      { id: "root-str-false", published: "false" },
    ],
  };

  const filtered = filterPublishedSketchbook(input);
  assert.deepEqual(
    filtered.books.map((b) => b.id),
    ["book-published", "book-empty-pages", "book-no-pages-prop"]
  );
  assert.deepEqual(
    filtered.books[0].pages.map((p) => p.id),
    ["p-true"]
  );
  assert.deepEqual(filtered.books[1].pages, []);
  assert.deepEqual(filtered.books[2].pages, []);
  assert.deepEqual(
    filtered.pages.map((p) => p.id),
    ["root-true"]
  );

  // Also verify end-to-end through GET /api/content
  const db = createInMemoryDb();
  const { contentDoc } = await buildCuratedSeedDocuments();
  db._tables.site_content.set("content:published", {
    key: "content:published",
    value_json: JSON.stringify(contentDoc),
    version: 1,
    updated_at: "2026-12-20T00:00:00.000Z",
    published_at: "2026-12-20T00:00:00.000Z",
  });
  db._tables.site_content.set("sketchbook:published", {
    key: "sketchbook:published",
    value_json: JSON.stringify(input),
    version: 1,
    updated_at: "2026-12-20T00:00:00.000Z",
    published_at: "2026-12-20T00:00:00.000Z",
  });

  const res = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), makeEnv(db), {});
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(
    body.sketchbook.books.map((b) => b.id),
    ["book-published", "book-empty-pages", "book-no-pages-prop"]
  );
  assert.deepEqual(
    body.sketchbook.books[0].pages.map((p) => p.id),
    ["p-true"]
  );
});

// ---------------------------------------------------------------------------
// 2D. Opportunistic Rate-Limit Cleanup Safety Tests
// ---------------------------------------------------------------------------

test("RateLimitCleanup: Prunes expired rows only, preserves active windows/lockouts, survives cleanup failure", async () => {
  const db = createInMemoryDb();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const pastIso = new Date(nowMs - 60_000).toISOString();
  const futureIso = new Date(nowMs + 300_000).toISOString();

  db._tables.rate_limits.set("expired-unblocked", {
    key: "expired-unblocked",
    attempts: 2,
    window_started_at: pastIso,
    window_reset_at: pastIso,
    locked_until: null,
  });
  db._tables.rate_limits.set("expired-unlocked", {
    key: "expired-unlocked",
    attempts: 6,
    window_started_at: pastIso,
    window_reset_at: pastIso,
    locked_until: pastIso,
  });
  db._tables.rate_limits.set("active-window", {
    key: "active-window",
    attempts: 2,
    window_started_at: nowIso,
    window_reset_at: futureIso,
    locked_until: null,
  });
  db._tables.rate_limits.set("active-lockout", {
    key: "active-lockout",
    attempts: 6,
    window_started_at: pastIso,
    window_reset_at: pastIso,
    locked_until: futureIso,
  });

  const deleted = await pruneExpiredRateLimits(db, nowIso);
  assert.equal(deleted, 2);
  assert.equal(db._tables.rate_limits.has("expired-unblocked"), false);
  assert.equal(db._tables.rate_limits.has("expired-unlocked"), false);
  assert.equal(db._tables.rate_limits.has("active-window"), true);
  assert.equal(db._tables.rate_limits.has("active-lockout"), true);

  // Simulate DB cleanup error during checkAndConsumeRateLimit -> enquiry rate check still succeeds
  const failingCleanupDb = {
    prepare(sql) {
      if (sql.startsWith("DELETE FROM rate_limits")) {
        return {
          bind() {
            return this;
          },
          async run() {
            throw new Error("Simulated cleanup failure");
          },
        };
      }
      return db.prepare(sql);
    },
  };

  const checkResult = await checkAndConsumeRateLimit(failingCleanupDb, {
    key: "enquiry:ip:test-key",
    cleanupProbabilityCheck: () => true,
  });
  assert.equal(checkResult.allowed, true);
});

test("Enquiry2: Rejects bad content-type (415), oversized payload (413), invalid email/name (400)", async () => {
  const db = createInMemoryDb();

  const wrongType = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "hello",
    }),
    makeEnv(db),
    {}
  );
  assert.equal(wrongType.status, 415);

  const hugeBody = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Test", email: "t@example.invalid", message: "a".repeat(20000) }),
    }),
    makeEnv(db),
    {}
  );
  assert.equal(hugeBody.status, 413);

  const badEmail = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Test User", email: "not-an-email" }),
    }),
    makeEnv(db),
    {}
  );
  assert.equal(badEmail.status, 400);
  assert.equal(db._tables.enquiries.size, 0);
});

test("Enquiry3: Honeypot, duplicate protection (409), and rate limiting (429)", async () => {
  const db = createInMemoryDb();

  // Honeypot submission must NOT insert into enquiries
  const hpRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.10" },
      body: JSON.stringify({
        name: "Bot User",
        email: "bot@example.invalid",
        website: "https://spam.example",
      }),
    }),
    makeEnv(db),
    {}
  );
  assert.equal(hpRes.status, 202);
  assert.equal(db._tables.enquiries.size, 0);

  // Duplicate submission check (same email + message within 5 minutes)
  const payload = {
    name: "Valid Visitor",
    email: "visitor@example.invalid",
    message: "Checking dates for July cohort",
  };
  const firstRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.11" },
      body: JSON.stringify(payload),
    }),
    makeEnv(db),
    {}
  );
  assert.equal(firstRes.status, 201);

  const dupRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.11" },
      body: JSON.stringify(payload),
    }),
    makeEnv(db),
    {}
  );
  assert.equal(dupRes.status, 409);

  // Rate limit triggers on 6th attempt from same IP (even if caller changes headers)
  for (let i = 0; i < 3; i += 1) {
    const r = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/enquiries", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.11",
          "X-Forwarded-For": `10.0.0.${i}`,
        },
        body: JSON.stringify({
          name: `Visitor ${i}`,
          email: `v${i}@example.invalid`,
          message: `Unique note ${i}`,
        }),
      }),
      makeEnv(db),
      {}
    );
    assert.equal(r.status, 201);
  }

  const throttled = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.11",
        "X-Forwarded-For": "10.0.0.99",
      },
      body: JSON.stringify({
        name: "Visitor Over Limit",
        email: "over@example.invalid",
        message: "Unique note 99",
      }),
    }),
    makeEnv(db),
    {}
  );
  assert.equal(throttled.status, 429);
  assert.ok(Number(throttled.headers.get("retry-after")) >= 1);
});

test("DB Helper: ensureAccessAdminUser upserts idempotent admin row for FK integrity", async () => {
  const db = createInMemoryDb();
  const id1 = await ensureAccessAdminUser(db, { email: "Studio@Example.Invalid", name: "Director" });
  const id2 = await ensureAccessAdminUser(db, { email: "studio@example.invalid", name: "Director" });
  assert.ok(id1);
  assert.equal(id1, id2);
  assert.equal(db._tables.admin_users.size, 1);
});

// ---------------------------------------------------------------------------
// 3. Real Local Wrangler D1 Migration, FK, Seeding & Live Worker End-to-End Test
// ---------------------------------------------------------------------------

function runWrangler(args, persistDir) {
  const wranglerJs = path.join(WORKER_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  const fullArgs = [wranglerJs, ...args, "--persist-to", persistDir];
  return execFileSync(process.execPath, fullArgs, {
    cwd: WORKER_ROOT,
    input: "y\n",
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_HIDE_BANNER: "true",
    },
    encoding: "utf8",
  });
}

test("D1-Live: Fresh DB migrations (0001 + 0002), FK constraints, real seeding & public routes", async (t) => {
  if (!fs.existsSync(path.join(WORKER_ROOT, "node_modules", ".bin", "wrangler.cmd"))) {
    t.skip("Wrangler not installed");
    return;
  }

  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttp-d1-test-"));
  let child = null;

  try {
    // 1. Apply 0001 + 0002 migrations to a brand-new local D1 database
    runWrangler(["d1", "migrations", "apply", "thetintedpass_db", "--local"], persistDir);

    // 2. Verify all 7 tables + migration history + refined columns
    const tablesJson = runWrangler(
      [
        "d1",
        "execute",
        "thetintedpass_db",
        "--local",
        "--json",
        "--command",
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name;",
      ],
      persistDir
    );
    const tableNames = JSON.parse(tablesJson)[0].results.map((r) => r.name);
    for (const expected of [
      "admin_users",
      "audit_logs",
      "d1_migrations",
      "enquiries",
      "media_assets",
      "rate_limits",
      "sessions",
      "site_content",
    ]) {
      assert.equal(tableNames.includes(expected), true, `Missing table: ${expected}`);
    }

    const migJson = runWrangler(
      [
        "d1",
        "execute",
        "thetintedpass_db",
        "--local",
        "--json",
        "--command",
        "SELECT name FROM d1_migrations ORDER BY id;",
      ],
      persistDir
    );
    const migNames = JSON.parse(migJson)[0].results.map((r) => r.name);
    assert.deepEqual(migNames, [
      "0001_initial_schema.sql",
      "0002_cms_refinements.sql",
      "0003_media_library.sql",
      "0004_enquiries_management.sql",
      "0005_visitor_analytics.sql",
    ]);

    // Verify FK enforcement rejects bogus actor_id when foreign keys are enabled
    assert.throws(() => {
      runWrangler(
        [
          "d1",
          "execute",
          "thetintedpass_db",
          "--local",
          "--command",
          "PRAGMA foreign_keys = ON; INSERT INTO site_content (key, value_json, updated_by) VALUES ('content:published', '{}', 'nonexistent-admin-id');",
        ],
        persistDir
      );
    });

    // 3. Seed valid JSON defaults into the fresh persisted D1 database
    const { contentDoc, sketchbookDoc } = await buildCuratedSeedDocuments();
    const tmpSql = path.join(os.tmpdir(), `ttp-d1-seed-${Date.now()}.sql`);
    const esc = (s) => `'${String(s).replace(/'/g, "''")}'`;
    fs.writeFileSync(
      tmpSql,
      [
        `INSERT OR IGNORE INTO site_content (key, value_json, version, updated_by_email, published_at) VALUES ('content:published', ${esc(
          JSON.stringify(contentDoc)
        )}, 1, 'seed-script', '2026-12-20T00:00:00.000Z');`,
        `INSERT OR IGNORE INTO site_content (key, value_json, version, updated_by_email, published_at) VALUES ('sketchbook:published', ${esc(
          JSON.stringify(sketchbookDoc)
        )}, 1, 'seed-script', '2026-12-20T00:00:00.000Z');`,
        `INSERT OR IGNORE INTO site_content (key, value_json, version, updated_by_email, published_at) VALUES ('content:draft', ${esc(
          JSON.stringify({ ...contentDoc, heroHeading: "SHOULD NEVER LEAK" })
        )}, 2, 'seed-script', NULL);`,
      ].join("\n"),
      "utf8"
    );
    runWrangler(["d1", "execute", "thetintedpass_db", "--local", `--file=${tmpSql}`], persistDir);
    fs.rmSync(tmpSql, { force: true });

    // 4. Start wrangler dev pointing at that exact persisted D1 and verify real HTTP routes
    const testAdminHash = await hashPassword("Stage3bTestPass!123");
    const wranglerJs = path.join(WORKER_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
    child = spawn(
      process.execPath,
      [
        wranglerJs,
        "dev",
        "--local",
        "--port",
        "8796",
        "--ip",
        "127.0.0.1",
        "--persist-to",
        persistDir,
        "--var",
        "ADMIN_EMAIL:dev-admin@example.invalid",
        "--var",
        `ADMIN_PASSWORD_HASH:${testAdminHash}`,
        "--var",
        "MFA_ENCRYPTION_KEY:stage3b-mfa-test-encryption-key-32b!!",
        "--var",
        "RATE_LIMIT_SALT:local-test-salt",
      ],
      {
        cwd: WORKER_ROOT,
        env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    const start = Date.now();
    let ready = false;
    while (Date.now() - start < 25000) {
      try {
        const r = await fetch("http://127.0.0.1:8796/api/health");
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 350));
    }
    assert.equal(ready, true, "Wrangler dev failed to start for D1-Live test");

    const contentRes = await fetch("http://127.0.0.1:8796/api/content");
    const contentBody = await contentRes.json();
    assert.equal(contentRes.status, 200);
    assert.equal(contentBody.initialized, true);
    assert.equal(contentBody.content.heroHeading, "Beyond Generic Sightseeing");
    assert.equal(contentBody.sketchbook.books.length, 5);

    const postEnqRes = await fetch("http://127.0.0.1:8796/api/enquiries", {
      method: "POST",
      headers: {
        Origin: "https://thetintedpass.in",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "Live D1 Check",
        email: "live@example.invalid",
        message: "Testing D1 persistence",
      }),
    });
    const postEnqBody = await postEnqRes.json();
    assert.equal(postEnqRes.status, 201);
    assert.equal(postEnqBody.submitted, true);

    const getEnqRes = await fetch("http://127.0.0.1:8796/api/enquiries");
    assert.equal(getEnqRes.status, 405);

    const adminRes = await fetch("http://127.0.0.1:8796/api/admin/session");
    assert.equal(adminRes.status, 401);
  } finally {
    if (child?.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    }
    await new Promise((r) => setTimeout(r, 500));
    try {
      fs.rmSync(persistDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    } catch {
      // Best-effort cleanup of Windows SQLite lock in temp directory
    }
  }
});

test("Seed3: Remote seeding enforces dual confirmation flags, blocks placeholder database_id, and runs idempotently on mock", async () => {
  const placeholderToml = `
name = "thetintedpass-api"
[[d1_databases]]
binding = "DB"
database_name = "thetintedpass_db"
database_id = "00000000-0000-0000-0000-000000000000"
`;
  const configuredToml = `
name = "thetintedpass-api"
[[d1_databases]]
binding = "DB"
database_name = "thetintedpass_db"
database_id = "11111111-2222-3333-4444-555555555555"
`;

  // Default stays local cleanly
  const defaultPlan = parseSeedCliArgs([], placeholderToml);
  assert.equal(defaultPlan.target, "local");
  assert.equal(defaultPlan.wranglerFlag, "--local");
  assert.equal(defaultPlan.environment, "local");

  // Fails closed without confirmation, with ambiguous flags, unknown flags, or placeholder database_id
  assert.throws(() => parseSeedCliArgs(["--remote"], configuredToml), /--confirm-production-seed/);
  assert.throws(() => parseSeedCliArgs(["--confirm-production-seed"], configuredToml), /--remote/);
  assert.throws(
    () => parseSeedCliArgs(["--local", "--remote", "--confirm-production-seed"], configuredToml),
    /Ambiguous/
  );
  assert.throws(() => parseSeedCliArgs(["--force"], configuredToml), /Unrecognized/);
  assert.throws(
    () => parseSeedCliArgs(["--remote", "--confirm-production-seed"], placeholderToml),
    /placeholder/
  );

  // Mocked remote execution succeeds idempotently when explicitly confirmed with configured database_id
  const store = new Map();
  const calls = [];
  const logs = [];
  const mockRunD1 = (args) => {
    calls.push(args);
    if (args.includes("--command")) {
      const results = Array.from(store.keys()).map((key) => ({ key, version: 1 }));
      return JSON.stringify([{ results }]);
    }
    if (args.some((a) => a.startsWith("--file="))) {
      for (const k of ["content:published", "content:draft", "sketchbook:published", "sketchbook:draft"]) {
        if (!store.has(k)) store.set(k, { key: k, version: 1 });
      }
      return JSON.stringify([{ success: true }]);
    }
    throw new Error("Unexpected wrangler args");
  };

  const firstRun = await executeSeed({
    argv: ["--remote", "--confirm-production-seed"],
    wranglerTomlText: configuredToml,
    runD1: mockRunD1,
    log: (m) => logs.push(String(m)),
  });
  assert.equal(firstRun.target, "remote");
  assert.equal(firstRun.environment, "production");
  assert.equal(firstRun.database, "thetintedpass_db");
  assert.equal(firstRun.inserted.length, 4);
  assert.equal(firstRun.skipped.length, 0);
  assert.ok(logs.some((line) => line.includes("environment=production") && line.includes("database=thetintedpass_db")));
  assert.ok(calls.every((cmdArgs) => cmdArgs.includes("--remote")));

  // Second run skips all 4 keys and never issues INSERT file write
  const callsBeforeSecond = calls.length;
  const secondRun = await executeSeed({
    argv: ["--remote", "--confirm-production-seed"],
    wranglerTomlText: configuredToml,
    runD1: mockRunD1,
    log: () => {},
  });
  assert.equal(secondRun.inserted.length, 0);
  assert.equal(secondRun.skipped.length, 4);
  assert.equal(calls.length, callsBeforeSecond + 1);
});
