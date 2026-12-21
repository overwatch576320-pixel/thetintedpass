import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../src/index.js";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { createAdminSession, syncAdminUserRecord } from "../src/utils/sessionAuth.js";

function createRealSqliteD1({ failPublishBatch = false } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const migrationsDir = path.resolve(process.cwd(), "migrations");
  for (const f of [
    "0001_initial_schema.sql",
    "0002_cms_refinements.sql",
    "0003_media_library.sql",
    "0004_enquiries_management.sql",
  ]) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, f), "utf8"));
  }

  function makeStmt(sql) {
    let params = [];
    const stmt = {
      bind(...args) {
        params = args.map((v) => (v === undefined ? null : v));
        return stmt;
      },
      async first() {
        return sqlite.prepare(sql).get(...params) || null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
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
      if (failPublishBatch) {
        const hasPub = sqlite.prepare("SELECT key FROM site_content WHERE key = 'sketchbook:draft'").get();
        if (hasPub) throw new Error("Simulated sketchbook publish batch failure");
      }
      sqlite.exec("BEGIN;");
      try {
        const out = [];
        for (const st of statements) out.push(await st.run());
        sqlite.exec("COMMIT;");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK;");
        throw err;
      }
    },
  };
}

const TEST_HASH_PROMISE = hashPassword("phase2d-test-Secret!2026");

async function makeEnv(db, overrides = {}) {
  return {
    ENVIRONMENT: "development",
    ADMIN_EMAIL: "director@thetintedpass.in",
    ADMIN_PASSWORD_HASH: await TEST_HASH_PROMISE,
    MFA_ENCRYPTION_KEY: "phase2d-mfa-test-encryption-key-32b!!",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
    RATE_LIMIT_SALT: "phase2d-test-salt",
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

function buildValidFiveBooksDoc(overrides = {}) {
  const base = [
    {
      id: "artist-behind-the-pass",
      title: "The Artist Behind the Pass",
      subtitle: "Biography & Studies",
      description: "Field drawings and personal sketches.",
      cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/01-artist-behind-the-pass/cover",
      fallbackCover: "/editorial/cover-the-artist-behind-the-pass.jpg",
      coverColor: "#54524d",
      edgeColor: "#2d2c28",
      assetFolder: "books/01-artist-behind-the-pass",
      displayOrder: 1,
      published: true,
      pages: [
        {
          id: "abp-p1",
          title: "Basgo Courtyard",
          pageType: "full_artwork",
          imageUrl: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/01-artist-behind-the-pass/page-1.jpg",
          caption: "Morning study at Basgo.",
          text: "Notes on mineral ochre.",
          order: 1,
          published: true,
        },
        {
          id: "abp-p2-hidden",
          title: "Secret Draft Sketch",
          pageType: "field_note",
          imageUrl: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/01-artist-behind-the-pass/draft-page.jpg",
          order: 2,
          published: false,
        },
      ],
    },
    {
      id: "the-living-atlas",
      title: "The Living Atlas",
      cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/03-the-living-atlas/cover",
      fallbackCover: "/editorial/cover-the-living-atlas.jpg",
      assetFolder: "books/03-the-living-atlas",
      displayOrder: 2,
      published: true,
      pages: [],
    },
    {
      id: "the-journeys",
      title: "The Journeys",
      cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/02-the-journeys/cover",
      fallbackCover: "/editorial/cover-the-journeys.jpg",
      assetFolder: "books/02-the-journeys",
      displayOrder: 3,
      published: true,
      pages: [],
    },
    {
      id: "artists-fieldwork",
      title: "The Artist's Fieldwork",
      cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/04-artists-fieldwork/cover",
      fallbackCover: "/editorial/cover-the-artists-fieldwork.jpg",
      assetFolder: "books/04-artists-fieldwork",
      displayOrder: 4,
      published: true,
      pages: [],
    },
    {
      id: "field-notes-and-stories",
      title: "Field Notes & Stories",
      cover: "https://ik.imagekit.io/thetintedpass/thetintedpass/books/05-field-notes-and-stories/cover",
      fallbackCover: "/editorial/cover-field-notes-and-stories.jpg",
      assetFolder: "books/05-field-notes-and-stories",
      displayOrder: 5,
      published: false,
      pages: [],
    },
  ];
  return {
    enabled: true,
    books: base,
    pages: [],
    ...overrides,
  };
}

test("Phase2D Auth: Unauthenticated, bad-CSRF, and bad-origin requests to /api/admin/sketchbook* are rejected", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  for (const [method, p] of [
    ["GET", "/api/admin/sketchbook"],
    ["PUT", "/api/admin/sketchbook"],
    ["POST", "/api/admin/sketchbook/publish"],
  ]) {
    const unauth = await worker.fetch(
      new Request(`https://api.thetintedpass.in${p}`, { method, headers: { Origin: "https://thetintedpass.in" } }),
      env,
      {}
    );
    assert.equal(unauth.status, 401);

    if (method !== "GET") {
      const badOrig = await worker.fetch(
        new Request(`https://api.thetintedpass.in${p}`, {
          method,
          headers: { ...authHeaders, Origin: "https://evil.example", "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        {}
      );
      assert.equal(badOrig.status, 403);

      const badCsrf = await worker.fetch(
        new Request(`https://api.thetintedpass.in${p}`, {
          method,
          headers: { Origin: "https://thetintedpass.in", Cookie: authHeaders.Cookie, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        {}
      );
      assert.equal(badCsrf.status, 403);
    }
  }
});

test("Phase2D Validation: Rejects missing books, invalid book IDs, duplicate page IDs, unsafe URLs, duplicate displayOrder, and oversized docs", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  const sendDraft = (payload) =>
    worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/sketchbook", {
        method: "PUT",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ sketchbook: payload }),
      }),
      env,
      {}
    );

  // Missing a permanent book
  const missingBook = buildValidFiveBooksDoc();
  missingBook.books = missingBook.books.slice(0, 4);
  assert.equal((await sendDraft(missingBook)).status, 400);

  // Unknown book ID
  const badBookId = buildValidFiveBooksDoc();
  badBookId.books[4].id = "unknown-volume";
  assert.equal((await sendDraft(badBookId)).status, 400);

  // Duplicate page ID across two different books
  const dupPage = buildValidFiveBooksDoc();
  dupPage.books[1].pages.push({
    id: "abp-p1",
    title: "Duplicate Page ID",
    order: 1,
    published: true,
  });
  assert.equal((await sendDraft(dupPage)).status, 400);

  // Unsafe javascript: or data: URL inside page image or additionalImages
  const unsafeUrl = buildValidFiveBooksDoc();
  unsafeUrl.books[0].pages[0].imageUrl = "data:image/png;base64,AAAA";
  assert.equal((await sendDraft(unsafeUrl)).status, 400);

  const unsafeExtra = buildValidFiveBooksDoc();
  unsafeExtra.books[0].pages[0].additionalImages = [{ id: "e1", url: "javascript:alert(1)" }];
  assert.equal((await sendDraft(unsafeExtra)).status, 400);

  // Duplicate displayOrder
  const dupOrder = buildValidFiveBooksDoc();
  dupOrder.books[1].displayOrder = 1;
  assert.equal((await sendDraft(dupOrder)).status, 400);

  // Oversized JSON payload > 1.5 MB
  const giant = buildValidFiveBooksDoc();
  giant.books[0].pages[0].text = "A".repeat(7990);
  for (let i = 0; i < 200; i += 1) {
    giant.books[2].pages.push({
      id: `bulk-${i}`,
      title: `Page ${i}`,
      text: "B".repeat(7900),
      order: i + 1,
      published: true,
    });
  }
  const giantRes = await sendDraft(giant);
  assert.equal(giantRes.status === 400 || giantRes.status === 413, true);
});

test("Phase2D Draft Saving, Isolation, Atomic Publish, Strict Filtering & Media Reference Protection", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  // Seed an older published sketchbook v1 so we verify draft changes do not leak before publish
  const initialPub = buildValidFiveBooksDoc();
  initialPub.books[0].title = "Original Published Volume";
  initialPub.books[4].published = true;
  await db
    .prepare(
      "INSERT INTO site_content (key, value_json, version, updated_by_email, published_at) VALUES ('sketchbook:published', ?, 1, 'seed-script', '2026-05-01T00:00:00.000Z')"
    )
    .bind(JSON.stringify(initialPub))
    .run();

  // Save draft v1 with renamed title, hidden 5th book, and draft hidden page (`abp-p2-hidden`)
  const draftDoc = buildValidFiveBooksDoc();
  draftDoc.books[0].title = "Atelier Volume One (Draft)";
  const putRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/sketchbook", {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ sketchbook: draftDoc }),
    }),
    env,
    {}
  );
  assert.equal(putRes.status, 200);
  const putJson = await putRes.json();
  assert.equal(putJson.draftVersion, 1);

  // Public GET /api/content MUST STILL return "Original Published Volume" before publishing!
  const pubBefore = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), env, {});
  const pubBeforeJson = await pubBefore.json();
  const beforeEtag = pubBefore.headers.get("ETag");
  assert.equal(pubBeforeJson.sketchbook.books[0].title, "Original Published Volume");
  assert.equal(pubBeforeJson.sketchbook.books.length, 5);

  // Admin GET /api/admin/sketchbook returns BOTH separate draft and published docs
  const adminGet = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/sketchbook", { headers: authHeaders }),
    env,
    {}
  );
  assert.equal(adminGet.status, 200);
  const adminJson = await adminGet.json();
  assert.equal(adminJson.draft.version, 1);
  assert.equal(adminJson.draft.sketchbook.books[0].title, "Atelier Volume One (Draft)");
  assert.equal(adminJson.published.version, 1);
  assert.equal(adminJson.published.sketchbook.books[0].title, "Original Published Volume");

  // Register a D1 Media Library asset used in draft sketchbook page -> DELETE MUST return 409 Conflict!
  await db
    .prepare(
      `INSERT INTO media_assets (
        id, slot_id, context, source_type, imagekit_file_id, imagekit_path, url,
        original_filename, stored_filename, title, folder, mime_type, size_bytes, status
      ) VALUES (
        'media-sb-1', NULL, 'sketchbook', 'upload', 'ik_sb_1',
        '/thetintedpass/books/01-artist-behind-the-pass/page-1.jpg',
        'https://ik.imagekit.io/thetintedpass/thetintedpass/books/01-artist-behind-the-pass/page-1.jpg',
        'page-1.jpg', 'page-1.jpg', 'Basgo Study', 'books/01-artist-behind-the-pass', 'image/jpeg', 1024, 'active'
      )`
    )
    .run();

  const refBlockRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/media/media-sb-1", {
      method: "DELETE",
      headers: authHeaders,
    }),
    env,
    {}
  );
  assert.equal(refBlockRes.status, 409);
  const refBlockJson = await refBlockRes.json();
  assert.equal(refBlockJson.canArchive, true);
  assert.ok(refBlockJson.references.some((r) => r.documentKey === "sketchbook:draft"));

  // Publish draft -> version increments to v2, ETag changes, hidden 5th book & hidden page filtered publicly!
  const pubRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/sketchbook/publish", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    {}
  );
  assert.equal(pubRes.status, 200);
  const pubResJson = await pubRes.json();
  assert.equal(pubResJson.publishedVersion, 2);

  const pubAfter = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), env, {});
  const pubAfterJson = await pubAfter.json();
  assert.notEqual(pubAfter.headers.get("ETag"), beforeEtag);
  assert.equal(pubAfterJson.sketchbook.books[0].title, "Atelier Volume One (Draft)");
  assert.equal(pubAfterJson.sketchbook.books.length, 4, "Hidden 5th book must not appear publicly");
  assert.equal(pubAfterJson.sketchbook.books[0].pages.length, 1, "Hidden draft page must not appear publicly");
  assert.equal(pubAfterJson.sketchbook.books[0].pages[0].id, "abp-p1");

  // Audit logs recorded both save and publish events
  const auditLogs = await db
    .prepare("SELECT event_type, target FROM audit_logs ORDER BY created_at ASC")
    .all();
  assert.ok(auditLogs.results.some((l) => l.event_type === "sketchbook_draft_saved"));
  assert.ok(auditLogs.results.some((l) => l.event_type === "sketchbook_published"));
});

test("Phase2D Publish Failure Rollback preserves existing published collection intact", async () => {
  const db = createRealSqliteD1({ failPublishBatch: true });
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  const origPub = buildValidFiveBooksDoc();
  origPub.books[0].title = "Safe Published Book";
  await db
    .prepare(
      "INSERT INTO site_content (key, value_json, version, updated_by_email, published_at) VALUES ('sketchbook:published', ?, 3, 'seed-script', '2026-05-01T00:00:00.000Z')"
    )
    .bind(JSON.stringify(origPub))
    .run();

  const newDraft = buildValidFiveBooksDoc();
  newDraft.books[0].title = "Failed Batch Draft";
  await db
    .prepare(
      "INSERT INTO site_content (key, value_json, version, updated_by_email) VALUES ('sketchbook:draft', ?, 1, 'director@thetintedpass.in')"
    )
    .bind(JSON.stringify(newDraft))
    .run();

  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/sketchbook/publish", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    env,
    {}
  );
  assert.equal(res.status, 500);

  const pubCheck = await worker.fetch(new Request("https://api.thetintedpass.in/api/content"), env, {});
  const pubCheckJson = await pubCheck.json();
  assert.equal(pubCheckJson.sketchbook.books[0].title, "Safe Published Book");
});
