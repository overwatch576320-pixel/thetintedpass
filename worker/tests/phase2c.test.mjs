import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../src/index.js";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { createAdminSession, syncAdminUserRecord } from "../src/utils/sessionAuth.js";

function createRealSqliteD1({ upToMigration = 4 } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const migrationsDir = path.resolve(process.cwd(), "migrations");
  const files = [
    "0001_initial_schema.sql",
    "0002_cms_refinements.sql",
    "0003_media_library.sql",
    "0004_enquiries_management.sql",
  ].slice(0, upToMigration);

  for (const f of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, f), "utf8"));
  }

  function makeStmt(sql) {
    let params = [];
    const convertParams = (args) =>
      args.map((v) => (v === undefined ? null : v));

    const stmt = {
      bind(...args) {
        params = convertParams(args);
        return stmt;
      },
      async first() {
        const prepared = sqlite.prepare(sql);
        const row = prepared.get(...params);
        return row || null;
      },
      async all() {
        const prepared = sqlite.prepare(sql);
        const results = prepared.all(...params);
        return { results };
      },
      async run() {
        const prepared = sqlite.prepare(sql);
        const info = prepared.run(...params);
        return { success: true, meta: { changes: Number(info.changes || 0) } };
      },
    };
    return stmt;
  }

  return {
    _sqlite: sqlite,
    prepare(sql) {
      return makeStmt(sql);
    },
    async batch(statements) {
      sqlite.exec("BEGIN;");
      try {
        const out = [];
        for (const st of statements) {
          out.push(await st.run());
        }
        sqlite.exec("COMMIT;");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK;");
        throw err;
      }
    },
  };
}

const TEST_HASH_PROMISE = hashPassword("phase2c-test-Secret!2026");

async function makeEnv(db, overrides = {}) {
  return {
    ENVIRONMENT: "development",
    ADMIN_EMAIL: "director@thetintedpass.in",
    ADMIN_PASSWORD_HASH: await TEST_HASH_PROMISE,
    MFA_ENCRYPTION_KEY: "phase2c-mfa-test-encryption-key-32b!!",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
    RATE_LIMIT_SALT: "phase2c-test-salt",
    DB: db,
    ...overrides,
  };
}

async function makeAuthHeaders(db, email = "director@thetintedpass.in") {
  const hashMeta = parsePasswordHash(await TEST_HASH_PROMISE);
  const user = await syncAdminUserRecord(db, { email, passwordHashMeta: hashMeta });
  db._sqlite.prepare("UPDATE admin_users SET mfa_enabled = 1 WHERE id = ?").run(user.id);
  const session = await createAdminSession(db, { userId: user.id, tokenVersion: user.tokenVersion });
  return {
    Origin: "https://thetintedpass.in",
    Cookie: `ttp_admin_session=${session.rawToken}`,
    "X-CSRF-Token": session.csrfToken,
  };
}

test("Phase2C Auth & Security: Unauthenticated, bad-CSRF, and untrusted-origin requests to /api/admin/enquiries* are rejected", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  for (const [method, p] of [
    ["GET", "/api/admin/enquiries"],
    ["GET", "/api/admin/enquiries/enq-1"],
    ["PATCH", "/api/admin/enquiries/enq-1"],
    ["DELETE", "/api/admin/enquiries/enq-1"],
  ]) {
    const unauth = await worker.fetch(
      new Request(`https://api.thetintedpass.in${p}`, {
        method,
        headers: { Origin: "https://thetintedpass.in" },
      }),
      env,
      {}
    );
    assert.equal(unauth.status, 401);
    assert.equal(unauth.headers.get("Cache-Control"), "no-store");
  }

  const badOriginPatch = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-1", {
      method: "PATCH",
      headers: { ...authHeaders, Origin: "https://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "contacted" }),
    }),
    env,
    {}
  );
  assert.equal(badOriginPatch.status, 403);

  const badCsrfDelete = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-1", {
      method: "DELETE",
      headers: { Origin: "https://thetintedpass.in", Cookie: authHeaders.Cookie },
    }),
    env,
    {}
  );
  assert.equal(badCsrfDelete.status, 403);

  // Public route stays completely closed to reading/deleting enquiries
  const publicGet = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", { method: "GET" }),
    env,
    {}
  );
  assert.equal(publicGet.status, 405);

  const publicDelete = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", { method: "DELETE" }),
    env,
    {}
  );
  assert.equal(publicDelete.status, 405);
});

test("Phase2C Listing, Search, Status/Date Filtering, Sorting & Pagination", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  // Insert 3 test enquiries spanning statuses & dates (plus public POST /api/enquiries insert)
  const insertStmt = db.prepare(
    `INSERT INTO enquiries (
      id, name, email, country, phone, expedition, travel_period,
      participants, art_interests_json, message, status, created_at, updated_at,
      dedupe_key, source_ip_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'secret_dedupe', 'legacy_ip_hash')`
  );

  await insertStmt
    .bind(
      "enq-1",
      "Aarav Sharma",
      "aarav@example.com",
      "India",
      "+91 98111 22334",
      "The First Light",
      "June 2026",
      "2 Artists",
      JSON.stringify(["Plein Air"]),
      "Interested in painting at Pangong Tso.",
      "new",
      "2026-05-01T10:00:00.000Z",
      "2026-05-01T10:00:00.000Z"
    )
    .run();

  await insertStmt
    .bind(
      "enq-2",
      "Elena Rostova",
      "elena@studio.org",
      "Germany",
      "+49 30 901820",
      "Beyond the Blue",
      "August 2026",
      "1 Solo",
      JSON.stringify(["Mineral Pigments"]),
      "100% keen on Alchi monastery sketches.",
      "contacted",
      "2026-05-10T14:30:00.000Z",
      "2026-05-10T14:30:00.000Z"
    )
    .run();

  await insertStmt
    .bind(
      "enq-3",
      "Kenji Sato",
      "kenji@atelier.jp",
      "Japan",
      "+81 3 5555 0199",
      "The Grand Traverse",
      "September 2026",
      "4 Guests",
      JSON.stringify(["Field Journals"]),
      "Booked and finalized itinerary.",
      "resolved",
      "2026-05-20T08:00:00.000Z",
      "2026-05-20T08:00:00.000Z"
    )
    .run();

  // Public POST /api/enquiries still works seamlessly & reaches admin listing
  const pubRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.10" },
      body: JSON.stringify({
        name: "Maya Lin",
        email: "maya@lin.art",
        phone: "+1 415 555 0123",
        country: "USA",
        expedition: "The Heartland Passage",
        message: "Would love cohort dates for autumn.",
      }),
    }),
    env,
    {}
  );
  assert.equal(pubRes.status, 201);
  const createdId = (await pubRes.json()).id;

  // Verify default list (newest first) + summary counts + omission of internal hashes
  const listRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries?page=1&pageSize=2", {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(listRes.status, 200);
  assert.equal(listRes.headers.get("Cache-Control"), "no-store");
  const listJson = await listRes.json();
  assert.deepEqual(listJson.summary, { total: 4, new: 2, contacted: 1, resolved: 1 });
  assert.equal(listJson.pagination.filteredTotal, 4);
  assert.equal(listJson.pagination.totalPages, 2);
  assert.equal(listJson.enquiries.length, 2);
  assert.equal(listJson.enquiries[0].id, createdId);
  assert.equal("dedupeKey" in listJson.enquiries[0], false);
  assert.equal("dedupe_key" in listJson.enquiries[0], false);
  assert.equal("source_ip_hash" in listJson.enquiries[0], false);

  // Page 2
  const page2Res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries?page=2&pageSize=2", {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  const page2Json = await page2Res.json();
  assert.deepEqual(
    page2Json.enquiries.map((e) => e.id),
    ["enq-2", "enq-1"]
  );

  // Sort oldest first
  const oldestRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries?sort=oldest", {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  const oldestJson = await oldestRes.json();
  assert.equal(oldestJson.enquiries[0].id, "enq-1");

  // Search by literal "%" wildcard (must escape safely!)
  const pctSearch = await worker.fetch(
    new Request(`https://api.thetintedpass.in/api/admin/enquiries?q=${encodeURIComponent("100%")}`, {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  const pctJson = await pctSearch.json();
  assert.deepEqual(
    pctJson.enquiries.map((e) => e.id),
    ["enq-2"]
  );

  // Search by phone fragment
  const phoneSearch = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries?q=98111", {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.deepEqual(
    (await phoneSearch.json()).enquiries.map((e) => e.id),
    ["enq-1"]
  );

  // Filter by status
  const resolvedRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries?status=resolved", {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.deepEqual(
    (await resolvedRes.json()).enquiries.map((e) => e.id),
    ["enq-3"]
  );

  // Filter by date range
  const dateRangeRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries?from=2026-05-05&to=2026-05-15", {
      method: "GET",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.deepEqual(
    (await dateRangeRes.json()).enquiries.map((e) => e.id),
    ["enq-2"]
  );

  // Invalid query parameters rejected cleanly (400)
  for (const badQuery of [
    "?status=bogus",
    "?sort=random",
    "?from=not-a-date",
    "?page=0",
    "?pageSize=500",
    `?q=${"x".repeat(121)}`,
  ]) {
    const r = await worker.fetch(
      new Request(`https://api.thetintedpass.in/api/admin/enquiries${badQuery}`, { headers: authHeaders }),
      env,
      {}
    );
    assert.equal(r.status, 400, `Expected 400 for ${badQuery}`);
  }
});

test("Phase2C Detail, Status Transitions, Notes, Visitor Read-Only Guard, Deletion & Audit Logs", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  await db
    .prepare(
      `INSERT INTO enquiries (
        id, name, email, phone, message, status, created_at, updated_at
      ) VALUES ('enq-detail-1', 'Sora Takahashi', 'sora@example.com', '+81 90 1234 5678', 'Original visitor message here.', 'new', '2026-05-12T10:00:00.000Z', '2026-05-12T10:00:00.000Z')`
    )
    .run();

  // Valid detail fetch
  const getOne = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", { headers: authHeaders }),
    env,
    {}
  );
  assert.equal(getOne.status, 200);
  const detail = (await getOne.json()).enquiry;
  assert.equal(detail.message, "Original visitor message here.");
  assert.equal(detail.contactedAt, null);

  // Invalid ID & missing ID
  const badId = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/bad$id!", { headers: authHeaders }),
    env,
    {}
  );
  assert.equal(badId.status, 400);

  const missing = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/nonexistent-id", { headers: authHeaders }),
    env,
    {}
  );
  assert.equal(missing.status, 404);

  // Reject invalid status or attempts to overwrite visitor fields
  const badStatus = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", {
      method: "PATCH",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "spam" }),
    }),
    env,
    {}
  );
  assert.equal(badStatus.status, 400);

  const overwriteVisitor = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", {
      method: "PATCH",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "contacted", message: "Tampered message!" }),
    }),
    env,
    {}
  );
  assert.equal(overwriteVisitor.status, 400);

  // Mark contacted + add admin notes
  const patchContacted = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", {
      method: "PATCH",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "contacted", adminNotes: "Sent Autumn brochure via email." }),
    }),
    env,
    {}
  );
  assert.equal(patchContacted.status, 200);
  const contactedJson = (await patchContacted.json()).enquiry;
  assert.equal(contactedJson.status, "contacted");
  assert.equal(contactedJson.adminNotes, "Sent Autumn brochure via email.");
  assert.equal(contactedJson.message, "Original visitor message here.");
  assert.ok(contactedJson.contactedAt);
  assert.ok(contactedJson.reviewedAt);
  assert.equal(contactedJson.reviewedByEmail, "director@thetintedpass.in");

  // Transition to resolved while preserving contactedAt & notes
  const patchResolved = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", {
      method: "PATCH",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "resolved" }),
    }),
    env,
    {}
  );
  assert.equal(patchResolved.status, 200);
  const resolvedJson = (await patchResolved.json()).enquiry;
  assert.equal(resolvedJson.status, "resolved");
  assert.equal(resolvedJson.contactedAt, contactedJson.contactedAt);
  assert.equal(resolvedJson.adminNotes, "Sent Autumn brochure via email.");

  // Delete enquiry -> audit log recorded WITHOUT visitor PII
  const delRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", {
      method: "DELETE",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(delRes.status, 200);

  const afterDel = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", { headers: authHeaders }),
    env,
    {}
  );
  assert.equal(afterDel.status, 404);

  const delMissing = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/enquiries/enq-detail-1", {
      method: "DELETE",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(delMissing.status, 404);

  // Confirm audit logs exist without storing email/phone/message
  const logs = await db
    .prepare("SELECT event_type, target, metadata_json FROM audit_logs ORDER BY created_at ASC")
    .all();
  assert.ok(logs.results.some((l) => l.event_type === "enquiry_updated" && l.target === "enq-detail-1"));
  assert.ok(logs.results.some((l) => l.event_type === "enquiry_deleted" && l.target === "enq-detail-1"));
  const serializedLogs = JSON.stringify(logs.results);
  assert.equal(serializedLogs.includes("sora@example.com"), false);
  assert.equal(serializedLogs.includes("Original visitor message"), false);
});

test("Phase2C D1 Migration 0004 preserves pre-existing enquiries and enables resolved status & notes", async () => {
  const db = createRealSqliteD1({ upToMigration: 3 });

  await db
    .prepare(
      `INSERT INTO enquiries (
        id, name, email, phone, message, status, created_at, updated_at, reviewed_at, reviewed_by_email
      ) VALUES ('hist-1', 'Historical Visitor', 'hist@example.com', '+91 7051490997', 'Preserved historic note', 'contacted', '2026-04-01T00:00:00.000Z', '2026-04-02T00:00:00.000Z', '2026-04-02T00:00:00.000Z', 'director@thetintedpass.in')`
    )
    .run();

  const mig04 = fs.readFileSync(
    path.resolve(process.cwd(), "migrations", "0004_enquiries_management.sql"),
    "utf8"
  );
  db._sqlite.exec(mig04);

  const row = await db.prepare("SELECT * FROM enquiries WHERE id = 'hist-1'").first();
  assert.equal(row.name, "Historical Visitor");
  assert.equal(row.message, "Preserved historic note");
  assert.equal(row.contacted_at, "2026-04-02T00:00:00.000Z");

  await db
    .prepare("UPDATE enquiries SET status = 'resolved', admin_notes = 'Completed trip' WHERE id = 'hist-1'")
    .run();
  const updated = await db.prepare("SELECT status, admin_notes FROM enquiries WHERE id = 'hist-1'").first();
  assert.equal(updated.status, "resolved");
  assert.equal(updated.admin_notes, "Completed trip");
});
