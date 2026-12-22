import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../src/index.js";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { createAdminSession, syncAdminUserRecord } from "../src/utils/sessionAuth.js";

function createRealSqliteD1({ upToMigration = 5 } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const migrationsDir = path.resolve(process.cwd(), "migrations");
  const files = [
    "0001_initial_schema.sql",
    "0002_cms_refinements.sql",
    "0003_media_library.sql",
    "0004_enquiries_management.sql",
    "0005_visitor_analytics.sql",
  ].slice(0, upToMigration);

  for (const f of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, f), "utf8"));
  }

  function makeStmt(sql) {
    let params = [];
    const convertParams = (args) => args.map((v) => (v === undefined ? null : v));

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

const TEST_HASH_PROMISE = hashPassword("analytics-test-Secret!2026");

async function makeEnv(db, overrides = {}) {
  return {
    ENVIRONMENT: "development",
    ADMIN_EMAIL: "director@thetintedpass.in",
    ADMIN_PASSWORD_HASH: await TEST_HASH_PROMISE,
    MFA_ENCRYPTION_KEY: "analytics-mfa-test-encryption-key-32b!!",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
    RATE_LIMIT_SALT: "analytics-test-salt",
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

function makeCfRequest(url, options, cf = {}) {
  const req = new Request(url, options);
  Object.defineProperty(req, "cf", { value: cf, configurable: true });
  return req;
}

test("Analytics Security: GET /api/admin/analytics denies unauthenticated access", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);

  const res = await worker.fetch(new Request("https://api.thetintedpass.in/api/admin/analytics"), env);
  assert.equal(res.status, 401);
});

test("Analytics Pipeline: records Edge country/pageviews, ignores /admin & bots, masks IP, and aggregates business metrics", async () => {
  const db = createRealSqliteD1();
  const env = await makeEnv(db);
  const authHeaders = await makeAuthHeaders(db);

  // 1. Admin route should be ignored
  const adminPv = await worker.fetch(
    makeCfRequest(
      "https://api.thetintedpass.in/api/analytics/pageview",
      {
        method: "POST",
        headers: {
          Origin: "https://thetintedpass.in",
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile",
          "CF-Connecting-IP": "203.0.113.10",
        },
        body: JSON.stringify({ path: "/admin", referrer: "" }),
      },
      { country: "IN", city: "Mumbai" }
    ),
    env
  );
  assert.equal(adminPv.status, 200);
  const adminBody = await adminPv.json();
  assert.equal(adminBody.ignored, true);

  // 2. Crawler bot should be ignored
  const botPv = await worker.fetch(
    makeCfRequest(
      "https://api.thetintedpass.in/api/analytics/pageview",
      {
        method: "POST",
        headers: {
          Origin: "https://thetintedpass.in",
          "Content-Type": "application/json",
          "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)",
          "CF-Connecting-IP": "66.249.66.1",
        },
        body: JSON.stringify({ path: "/" }),
      },
      { country: "US" }
    ),
    env
  );
  assert.equal(botPv.status, 200);
  assert.equal((await botPv.json()).ignored, true);

  // 3. Real visitor 1 (India mobile, 2 pages from Instagram)
  for (const p of ["/", "/journeys?utm_source=ig"]) {
    const res = await worker.fetch(
      makeCfRequest(
        "https://api.thetintedpass.in/api/analytics/pageview",
        {
          method: "POST",
          headers: {
            Origin: "https://thetintedpass.in",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 (Linux; Android 14) Mobile Chrome/120.0",
            "CF-Connecting-IP": "49.36.120.5",
          },
          body: JSON.stringify({ path: p, referrer: "https://www.instagram.com/thetintedpass/" }),
        },
        { country: "IN", city: "Bengaluru" }
      ),
      env
    );
    assert.equal(res.status, 201);
  }

  // 4. Real visitor 2 (US desktop direct)
  const usRes = await worker.fetch(
    makeCfRequest(
      "https://api.thetintedpass.in/api/analytics/pageview",
      {
        method: "POST",
        headers: {
          Origin: "https://thetintedpass.in",
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
          "CF-Connecting-IP": "198.51.100.42",
        },
        body: JSON.stringify({ path: "/explore", referrer: "" }),
      },
      { country: "US", city: "New York" }
    ),
    env
  );
  assert.equal(usRes.status, 201);

  // Verify raw IP was never stored in D1 page_views
  const storedRows = db._sqlite.prepare("SELECT * FROM page_views").all();
  assert.equal(storedRows.length, 3);
  for (const row of storedRows) {
    assert.doesNotMatch(JSON.stringify(row), /49\.36\.120\.5|198\.51\.100\.42|utm_source/);
  }

  // Seed one matching D1 enquiry to test conversion rate & expedition demand
  db._sqlite
    .prepare(
      `INSERT INTO enquiries (id, name, email, country, expedition, status, created_at, updated_at)
       VALUES ('enq-a1', 'Riya Sen', 'riya@example.com', 'India', 'Nubra & Sham Sketchbook', 'new', ?, ?)`
    )
    .run(new Date().toISOString(), new Date().toISOString());

  // Fetch protected analytics summary
  const statsRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/analytics?days=7", {
      method: "GET",
      headers: authHeaders,
    }),
    env
  );
  assert.equal(statsRes.status, 200);
  const stats = await statsRes.json();
  assert.equal(stats.ok, true);
  assert.equal(stats.days, 7);
  assert.equal(stats.summary.totalViews, 3);
  assert.equal(stats.summary.uniqueVisitors, 2);
  assert.equal(stats.summary.viewsToday, 3);
  assert.equal(stats.summary.enquiriesInPeriod, 1);
  assert.equal(stats.summary.conversionRatePct, 50);

  assert.equal(stats.topCountries[0].country, "IN");
  assert.equal(stats.topCountries[0].name, "India");
  assert.equal(stats.topCountries[0].views, 2);
  assert.equal(stats.topCountries[1].country, "US");
  assert.equal(stats.topCountries[1].views, 1);

  assert.equal(stats.topPages.some((p) => p.path === "/journeys"), true);
  assert.equal(stats.topReferrers[0].source, "instagram.com");
  assert.equal(stats.expeditionDemand[0].expedition, "Nubra & Sham Sketchbook");
  assert.equal(stats.expeditionDemand[0].count, 1);
});
