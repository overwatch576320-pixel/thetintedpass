import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../src/index.js";
import { decryptTotpSecret, generateTotpCodeAt } from "../src/utils/mfa.js";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { syncAdminUserRecord } from "../src/utils/sessionAuth.js";

const WORKER_ROOT = path.resolve(import.meta.dirname, "..");

function createRealAuthDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const migrationsDir = path.join(WORKER_ROOT, "migrations");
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

const TEST_PASSWORD = "ephemeral-Strong-Test-Password!2026";
const TEST_PEPPER = "test-server-pepper-key";
const TEST_MFA_KEY = "test-mfa-encryption-key-32-bytes-minimum!";
const TEST_BOOTSTRAP_CODE = "test-bootstrap-code-2026-secure!";
const VALID_HASH_PROMISE = hashPassword(TEST_PASSWORD, { pepper: TEST_PEPPER });

async function makeEnv(db, overrides = {}) {
  const hash = overrides.ADMIN_PASSWORD_HASH !== undefined ? overrides.ADMIN_PASSWORD_HASH : await VALID_HASH_PROMISE;
  const email = overrides.ADMIN_EMAIL !== undefined ? overrides.ADMIN_EMAIL : "admin@example.invalid";
  const parsedHash = parsePasswordHash(hash);
  if (!overrides.skipInitialAdmin && db && parsedHash && email && email.includes("@")) {
    const existing = db._sqlite.prepare("SELECT id FROM admin_users WHERE email = ?").get(email.trim().toLowerCase());
    if (!existing) {
      await syncAdminUserRecord(db, { email, passwordHashMeta: parsedHash, allowAutoCreate: true });
    }
  }
  return {
    ENVIRONMENT: "production",
    ALLOWED_ORIGINS: "https://thetintedpass.in",
    ADMIN_EMAIL: "admin@example.invalid",
    ADMIN_PASSWORD_HASH: await VALID_HASH_PROMISE,
    ADMIN_PASSWORD_PEPPER: TEST_PEPPER,
    MFA_ENCRYPTION_KEY: TEST_MFA_KEY,
    MFA_BOOTSTRAP_CODE: TEST_BOOTSTRAP_CODE,
    RATE_LIMIT_SALT: "test-rate-limit-salt",
    IMAGEKIT_PRIVATE_KEY: "ik_test_secret",
    DB: db,
    ...overrides,
  };
}

function extractCookieValue(setCookieHeader, name = "ttp_admin_session") {
  if (!setCookieHeader) return null;
  const match = new RegExp(`${name}=([^;]+)`).exec(setCookieHeader);
  return match ? `${name}=${match[1]}` : null;
}

async function performLogin(env, { email = "admin@example.invalid", password = TEST_PASSWORD, origin = "https://thetintedpass.in", ip = "198.51.100.1" } = {}) {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (origin !== null) {
    headers.Origin = origin;
  }
  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/auth/login", {
      method: "POST",
      headers,
      body: JSON.stringify({ email, password }),
    }),
    env,
    {}
  );
  const body = await res.json().catch(() => null);
  const setCookie = res.headers.get("Set-Cookie");
  return {
    res,
    body,
    setCookie,
    cookie: extractCookieValue(setCookie),
    csrfToken: body?.csrfToken || "",
  };
}

async function performFullMfaLogin(
  env,
  { email = "admin@example.invalid", password = TEST_PASSWORD, origin = "https://thetintedpass.in", ip = "198.51.100.1", totpSecret = null, nowOffsetMs = 0 } = {}
) {
  const step1 = await performLogin(env, { email, password, origin, ip });
  if (step1.res.status !== 200) return step1;

  if (step1.body?.mfaEnrollmentRequired && step1.body?.enrollmentToken) {
    const startRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/auth/mfa/enroll/start", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": ip },
        body: JSON.stringify({
          enrollmentToken: step1.body.enrollmentToken,
          bootstrapCode: env.MFA_BOOTSTRAP_CODE || TEST_BOOTSTRAP_CODE,
        }),
      }),
      env,
      {}
    );
    const startBody = await startRes.json();
    assert.equal(startRes.status, 200);
    const activeSecret = startBody.manualEntryKey.replace(/\s+/g, "");
    const code = await generateTotpCodeAt(activeSecret, Date.now() + nowOffsetMs);

    const verifyRes = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/auth/mfa/enroll/verify", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": ip },
        body: JSON.stringify({
          enrollmentToken: step1.body.enrollmentToken,
          bootstrapCode: env.MFA_BOOTSTRAP_CODE || TEST_BOOTSTRAP_CODE,
          code,
        }),
      }),
      env,
      {}
    );
    const verifyBody = await verifyRes.json().catch(() => null);
    const setCookie = verifyRes.headers.get("Set-Cookie");
    return {
      res: verifyRes,
      body: verifyBody,
      setCookie,
      cookie: extractCookieValue(setCookie),
      csrfToken: verifyBody?.csrfToken || "",
      totpSecret: activeSecret,
      recoveryCodes: verifyBody?.recoveryCodes || [],
    };
  }

  let secretToUse = totpSecret;
  if (!secretToUse) {
    const row = env.DB._sqlite.prepare("SELECT id, totp_secret_enc FROM admin_users LIMIT 1").get();
    const dec = await decryptTotpSecret(row.totp_secret_enc, { userId: row.id, expectedPurpose: "active" }, env.MFA_ENCRYPTION_KEY);
    secretToUse = dec.secretBase32;
  }
  const code = await generateTotpCodeAt(secretToUse, Date.now() + nowOffsetMs);
  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/auth/mfa/verify", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: JSON.stringify({ challengeToken: step1.body.challengeToken, code }),
    }),
    env,
    {}
  );
  const body = await res.json().catch(() => null);
  const setCookie = res.headers.get("Set-Cookie");
  return {
    res,
    body,
    setCookie,
    cookie: extractCookieValue(setCookie),
    csrfToken: body?.csrfToken || "",
    totpSecret: secretToUse,
  };
}

// ---------------------------------------------------------------------------
// A. Public routes remain accessible without authentication
// ---------------------------------------------------------------------------

test("A1: GET /api/health works without authentication and reports safe phase metadata", async () => {
  const db = createRealAuthDb();
  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/health"),
    await makeEnv(db),
    {}
  );
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.service, "thetintedpass-api");
  assert.equal(body.phase, "3a");
  assert.equal(body.status, "healthy");
  assert.equal(body.database, "ready");
  assert.equal(body.env, undefined);
});

test("A2: GET /api/content works publicly and returns no sensitive admin data", async () => {
  const db = createRealAuthDb();
  const res = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/content"),
    await makeEnv(db),
    {}
  );
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.initialized, false);
  assert.equal(body.admin, undefined);
  assert.equal(body.enquiries, undefined);
});

test("A3: POST /api/enquiries remains publicly accessible without admin session while GET stays disallowed", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);
  const postRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries", {
      method: "POST",
      headers: {
        Origin: "https://thetintedpass.in",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.7",
      },
      body: JSON.stringify({
        name: "Public Visitor",
        email: "visitor@example.invalid",
        message: "Enquiring about upcoming season.",
      }),
    }),
    env,
    {}
  );
  assert.equal(postRes.status, 201);

  const getRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/enquiries"),
    env,
    {}
  );
  assert.equal(getRes.status, 405);
});

// ---------------------------------------------------------------------------
// B. Login, Password Security, Cookie Flags & Brute-Force Protection
// ---------------------------------------------------------------------------

test("B1: Password alone never creates a session; full MFA login sets HttpOnly/SameSite=Lax/Path=/api/admin/Secure cookie", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);

  // Step 1: password alone must NOT issue session cookie or create sessions row
  const pwOnly = await performLogin(env, { email: "  ADMIN@Example.Invalid ", ip: "198.51.100.10" });
  assert.equal(pwOnly.res.status, 200);
  assert.equal(pwOnly.body.authenticated, false);
  assert.equal(pwOnly.body.mfaRequired, true);
  assert.equal(pwOnly.body.mfaEnrollmentRequired, true);
  assert.equal(pwOnly.setCookie, null);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);

  // Full password + TOTP MFA completes sign-in cleanly
  const { res, body, setCookie, cookie, csrfToken, totpSecret, recoveryCodes } = await performFullMfaLogin(env, {
    email: "  ADMIN@Example.Invalid ",
    ip: "198.51.100.11",
  });

  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.authenticated, true);
  assert.equal(body.role, "admin");
  assert.equal(body.admin.email, "admin@example.invalid");
  assert.equal(body.mfaEnabled, true);
  assert.equal(recoveryCodes.length, 10);
  assert.ok(csrfToken.length >= 32);
  assert.ok(body.expiresAt);
  assert.equal(body.passwordHash, undefined);
  assert.equal(body.admin.passwordHash, undefined);
  assert.ok(cookie);

  // Verify strict cookie security attributes (no Domain attribute)
  assert.match(setCookie, /ttp_admin_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Path=\/api\/admin\b/i);
  assert.match(setCookie, /Secure/i);
  assert.equal(/Domain=/i.test(setCookie), false, "Cookie must not emit unnecessary Domain attribute");

  // Verify D1 stores ONLY hashed session ID, CSRF hash, encrypted TOTP secret, and hashed recovery codes
  const rawToken = cookie.split("=")[1];
  const sessionRow = db._sqlite.prepare("SELECT * FROM sessions LIMIT 1").get();
  assert.ok(sessionRow);
  assert.notEqual(sessionRow.id, rawToken);
  assert.match(sessionRow.id, /^[0-9a-f]{64}$/);
  assert.notEqual(sessionRow.csrf_token_hash, csrfToken);
  assert.match(sessionRow.csrf_token_hash, /^[0-9a-f]{64}$/);
  assert.equal(sessionRow.revoked_at, null);

  const userRow = db._sqlite.prepare("SELECT * FROM admin_users LIMIT 1").get();
  assert.ok(userRow);
  assert.equal(userRow.email, "admin@example.invalid");
  assert.equal(userRow.mfa_enabled, 1);
  assert.notEqual(userRow.password_hash, TEST_PASSWORD);
  assert.equal(userRow.totp_secret_enc.includes(totpSecret), false, "TOTP secret must never be stored in plaintext");
  assert.equal(userRow.recovery_codes_hash.includes(recoveryCodes[0].replace(/-/g, "")), false, "Recovery codes must be hashed");
});

test("B2: Invalid password & unknown email return identical generic 401 errors (enumeration resistant)", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);

  const badPassword = await performLogin(env, {
    email: "admin@example.invalid",
    password: "Wrong-Password-Attempt-1",
    ip: "198.51.100.11",
  });
  const badEmail = await performLogin(env, {
    email: "nonexistent@example.invalid",
    password: TEST_PASSWORD,
    ip: "198.51.100.12",
  });

  assert.equal(badPassword.res.status, 401);
  assert.equal(badEmail.res.status, 401);
  assert.equal(badPassword.body.error, "Invalid email or password.");
  assert.equal(badEmail.body.error, badPassword.body.error);
  assert.equal(badPassword.setCookie, null);
  assert.equal(badEmail.setCookie, null);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);
});

test("B3: Brute-force throttling returns 429 with Retry-After temporarily and resets upon valid sign-in", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);

  for (let i = 0; i < 5; i += 1) {
    const attempt = await performLogin(env, {
      password: `wrong-pass-${i}`,
      ip: `203.0.113.${20 + i}`,
    });
    assert.equal(attempt.res.status, 401);
  }

  // 6th attempt on account hits temporary rate-limit lockout (429)
  const blocked = await performLogin(env, {
    password: "wrong-pass-final",
    ip: "203.0.113.99",
  });
  assert.equal(blocked.res.status, 429);
  assert.ok(Number(blocked.res.headers.get("Retry-After")) >= 60);
  assert.match(blocked.body.error, /Too many sign-in attempts/i);

  // Simulate rate-limit window expiry (not permanent lockout), record one failed attempt from .100,
  // then verify legitimate sign-in from .100 succeeds and clears both the account counter and that IP counter.
  db._sqlite.prepare("UPDATE rate_limits SET window_reset_at = ?, locked_until = ?").run(
    "2020-01-01T00:00:00.000Z",
    "2020-01-01T00:00:00.000Z"
  );

  const preFail = await performLogin(env, { password: "wrong-pass-ip", ip: "203.0.113.100" });
  assert.equal(preFail.res.status, 401);

  const recovered = await performLogin(env, { ip: "203.0.113.100" });
  assert.equal(recovered.res.status, 200);
  assert.equal(recovered.body.mfaRequired, true);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM rate_limits WHERE key LIKE 'login:acct:%'").get().c, 0);
  const { hashRequestIp } = await import("../src/utils/db.js");
  const recoveredIpHash = await hashRequestIp(
    new Request("https://api.thetintedpass.in", { headers: { "CF-Connecting-IP": "203.0.113.100" } }),
    env
  );
  assert.equal(
    db._sqlite.prepare("SELECT COUNT(*) AS c FROM rate_limits WHERE key = ?").get(`login:ip:${recoveredIpHash}`).c,
    0
  );
});

test("B4: Missing server credentials, pepper, or MFA encryption key fail closed (503)", async () => {
  const db = createRealAuthDb();
  for (const overrides of [
    { ADMIN_EMAIL: "" },
    { ADMIN_PASSWORD_HASH: "" },
    { ADMIN_PASSWORD_HASH: "plaintext-not-phc" },
    { ADMIN_PASSWORD_PEPPER: "" },
    { MFA_ENCRYPTION_KEY: "" },
    { MFA_ENCRYPTION_KEY: "too-short" },
    { MFA_BOOTSTRAP_CODE: "" },
    { MFA_BOOTSTRAP_CODE: "short" },
    { RATE_LIMIT_SALT: "" },
  ]) {
    const env = await makeEnv(db, overrides);
    const { res } = await performLogin(env);
    assert.equal(res.status, 503);
  }
});

// ---------------------------------------------------------------------------
// C. Session Verification, Expiry, Revocation, Logout & Access Control
// ---------------------------------------------------------------------------

test("C1: Session verification, expiry, revocation, token_version bump, and logout invalidation", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);

  const { cookie, csrfToken: initialCsrf, totpSecret } = await performFullMfaLogin(env, { ip: "198.51.100.28" });
  assert.ok(cookie);

  // Valid GET /api/admin/session succeeds and rotates CSRF token cleanly
  const sessionCheck = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/session", {
      method: "GET",
      headers: { Origin: "https://thetintedpass.in", Cookie: cookie },
    }),
    env,
    {}
  );
  const sessionBody = await sessionCheck.json();
  assert.equal(sessionCheck.status, 200);
  assert.equal(sessionBody.authenticated, true);
  assert.equal(sessionBody.mfaEnabled, true);
  assert.ok(sessionBody.csrfToken);
  assert.notEqual(sessionBody.csrfToken, initialCsrf);

  // Logout revokes session and clears cookie
  const logoutRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/auth/logout", {
      method: "POST",
      headers: { Origin: "https://thetintedpass.in", Cookie: cookie },
    }),
    env,
    {}
  );
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get("Set-Cookie") || "", /Max-Age=0/i);

  // Reusing revoked session cookie immediately returns 401
  const afterLogout = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/session", {
      headers: { Cookie: cookie },
    }),
    env,
    {}
  );
  assert.equal(afterLogout.status, 401);

  // New MFA login (advance +30s step so previous step replay guard isn't hit) -> test expiration & token_version revocation
  const login2 = await performFullMfaLogin(env, { ip: "198.51.100.30", totpSecret, nowOffsetMs: 30_000 });
  db._sqlite.prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z'").run();
  const expiredRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/session", {
      headers: { Cookie: login2.cookie },
    }),
    env,
    {}
  );
  assert.equal(expiredRes.status, 401);

  const login3 = await performFullMfaLogin(env, { ip: "198.51.100.31", totpSecret, nowOffsetMs: 60_000 });
  db._sqlite.prepare("UPDATE admin_users SET token_version = token_version + 1").run();
  const bumpedRes = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/session", {
      headers: { Cookie: login3.cookie },
    }),
    env,
    {}
  );
  assert.equal(bumpedRes.status, 401);
});

test("C2: Direct unauthenticated access and forged headers/cookies are rejected (401) across every protected route", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);

  const protectedRoutes = [
    ["GET", "/api/admin/session"],
    ["GET", "/api/admin/content"],
    ["PUT", "/api/admin/content"],
    ["POST", "/api/admin/publish"],
    ["GET", "/api/admin/media"],
    ["POST", "/api/admin/media/upload"],
    ["POST", "/api/admin/media/register-url"],
    ["PATCH", "/api/admin/media/item-1"],
    ["DELETE", "/api/admin/media/item-1"],
    ["GET", "/api/admin/enquiries"],
    ["GET", "/api/admin/enquiries/enq-1"],
    ["PATCH", "/api/admin/enquiries/enq-1"],
    ["DELETE", "/api/admin/enquiries/enq-1"],
    ["GET", "/api/admin/sketchbook"],
    ["PUT", "/api/admin/sketchbook"],
    ["POST", "/api/admin/sketchbook/publish"],
    ["GET", "/api/admin/mfa/status"],
    ["POST", "/api/admin/mfa/recovery-codes/regenerate"],
    ["POST", "/api/admin/mfa/disable"],
  ];

  for (const [method, routePath] of protectedRoutes) {
    const directRes = await worker.fetch(
      new Request(`https://api.thetintedpass.in${routePath}`, { method }),
      env,
      {}
    );
    assert.equal(directRes.status, 401, `${method} ${routePath} without session must return 401`);

    const forgedRes = await worker.fetch(
      new Request(`https://api.thetintedpass.in${routePath}`, {
        method,
        headers: {
          Origin: "https://thetintedpass.in",
          "X-Admin-Email": "admin@example.invalid",
          "Cf-Access-Authenticated-User-Email": "admin@example.invalid",
          "Cf-Access-Jwt-Assertion": "forged.jwt.token",
          Authorization: "Bearer forged-token",
          Cookie: "tp_admin_auth=true; ttp_admin_session=forged_invalid_token_value_1234567890",
        },
      }),
      env,
      { access: { aud: "test", async getIdentity() { return { email: "admin@example.invalid" }; } } }
    );
    assert.equal(forgedRes.status, 401, `${method} ${routePath} with forged Access/headers must return 401`);
  }
});

// ---------------------------------------------------------------------------
// D. CSRF & Strict Origin Validation + Cross-Origin CORS
// ---------------------------------------------------------------------------

test("D1: Admin mutations reject missing/invalid CSRF token (403) and missing/malformed/unapproved Origins (403)", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);
  const { cookie, csrfToken } = await performFullMfaLogin(env);

  // Missing X-CSRF-Token even with valid session cookie + valid Origin -> 403
  const missingCsrf = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: { Origin: "https://thetintedpass.in", Cookie: cookie },
    }),
    env,
    {}
  );
  assert.equal(missingCsrf.status, 403);
  assert.match((await missingCsrf.json()).error, /CSRF/i);

  // Wrong X-CSRF-Token -> 403
  const wrongCsrf = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: {
        Origin: "https://thetintedpass.in",
        Cookie: cookie,
        "X-CSRF-Token": "wrong-csrf-token-value-1234567890123456",
      },
    }),
    env,
    {}
  );
  assert.equal(wrongCsrf.status, 403);

  // Valid CSRF + Missing / Malformed / Unapproved Origin -> 403
  for (const badOrigin of [
    null,
    "null",
    "not-a-url",
    "https://thetintedpass.in/admin",
    "https://evil.example",
    "http://thetintedpass.in",
  ]) {
    const headers = { Cookie: cookie, "X-CSRF-Token": csrfToken };
    if (badOrigin !== null) headers.Origin = badOrigin;
    const res = await worker.fetch(
      new Request("https://api.thetintedpass.in/api/admin/publish", { method: "POST", headers }),
      env,
      {}
    );
    assert.equal(res.status, 403, `Origin=${String(badOrigin)} must return 403`);
  }

  // Valid Origin + Valid CSRF passes Origin/CSRF gate cleanly (reaches publish handler -> 404 no draft yet)
  const validMutation = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/publish", {
      method: "POST",
      headers: {
        Origin: "https://thetintedpass.in",
        Cookie: cookie,
        "X-CSRF-Token": csrfToken,
      },
    }),
    env,
    {}
  );
  assert.equal(validMutation.status, 404);

  // Login endpoint itself rejects missing/bad Origin (403)
  const loginMissingOrigin = await performLogin(env, { origin: null, ip: "198.51.100.80" });
  assert.equal(loginMissingOrigin.res.status, 403);
  const loginEvilOrigin = await performLogin(env, { origin: "https://evil.example", ip: "198.51.100.81" });
  assert.equal(loginEvilOrigin.res.status, 403);
});

test("D2: Cross-origin CORS preflight allows only exact website origins with credentials (never wildcard)", async () => {
  const db = createRealAuthDb();
  const env = await makeEnv(db);

  const goodPreflight = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "OPTIONS",
      headers: { Origin: "https://thetintedpass.in" },
    }),
    env,
    {}
  );
  assert.equal(goodPreflight.status, 204);
  assert.equal(goodPreflight.headers.get("Access-Control-Allow-Origin"), "https://thetintedpass.in");
  assert.equal(goodPreflight.headers.get("Access-Control-Allow-Credentials"), "true");
  assert.match(goodPreflight.headers.get("Access-Control-Allow-Headers") || "", /X-CSRF-Token/i);
  assert.equal(/Cf-Access-Jwt-Assertion/i.test(goodPreflight.headers.get("Access-Control-Allow-Headers") || ""), false);

  const devEnv = await makeEnv(db, {
    ENVIRONMENT: "development",
    ALLOWED_ORIGINS: "https://thetintedpass.in,http://localhost:5173",
  });
  const devPreflight = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    }),
    devEnv,
    {}
  );
  assert.equal(devPreflight.status, 204);
  assert.equal(devPreflight.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");

  const badPreflight = await worker.fetch(
    new Request("https://api.thetintedpass.in/api/admin/content", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
    env,
    {}
  );
  assert.equal(badPreflight.status, 403);
  assert.equal(badPreflight.headers.get("Access-Control-Allow-Origin"), null);
});

// ---------------------------------------------------------------------------
// E. Live Local Wrangler Runtime Verification (`workerd`)
// ---------------------------------------------------------------------------

async function runWithWrangler({ port, envName, persistDir, vars }, fn) {
  const wranglerBin = path.join(WORKER_ROOT, "node_modules", ".bin", "wrangler.cmd");
  const args = ["dev", "--local", "--port", String(port), "--ip", "127.0.0.1"];
  if (envName) args.push("--env", envName);
  if (persistDir) args.push("--persist-to", persistDir);
  for (const [k, v] of Object.entries(vars || {})) {
    args.push("--var", `${k}:${v}`);
  }

  const child = spawn(wranglerBin, args, {
    cwd: WORKER_ROOT,
    shell: true,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const start = Date.now();
  let ready = false;
  while (Date.now() - start < 25000) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }

  try {
    assert.equal(ready, true, `Wrangler did not start cleanly on port ${port}`);
    await fn(baseUrl);
  } finally {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

test("E1: Live Wrangler workerd executes PBKDF2 login, D1 session, CSRF rotation & logout", async (t) => {
  if (!fs.existsSync(path.join(WORKER_ROOT, "node_modules", ".bin", "wrangler.cmd"))) {
    t.skip("Wrangler not installed");
    return;
  }

  const runtimePassword = `workerd-${crypto.randomUUID()}`;
  const runtimeHash = await hashPassword(runtimePassword);
  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttp-auth-e1-"));
  const { execFileSync } = await import("node:child_process");
  const wranglerJs = path.join(WORKER_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  execFileSync(
    process.execPath,
    [wranglerJs, "d1", "migrations", "apply", "thetintedpass_db", "--local", "--env", "dev_local", "--persist-to", persistDir],
    {
      cwd: WORKER_ROOT,
      input: "y\n",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
      stdio: ["pipe", "pipe", "pipe"],
    }
  );

  try {
    await runWithWrangler(
      {
        port: 8794,
        envName: "dev_local",
        persistDir,
        vars: {
          ADMIN_EMAIL: "dev-admin@example.invalid",
          ADMIN_PASSWORD_HASH: runtimeHash,
          MFA_ENCRYPTION_KEY: TEST_MFA_KEY,
          MFA_BOOTSTRAP_CODE: TEST_BOOTSTRAP_CODE,
          RATE_LIMIT_SALT: "local-dev-runtime-salt",
        },
      },
      async (baseUrl) => {
        // Public routes work
        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);

        // Unauthenticated session fails 401
        const unauthSession = await fetch(`${baseUrl}/api/admin/session`);
        assert.equal(unauthSession.status, 401);

        // Step 1: password login inside workerd requires MFA enrollment (no session cookie yet)
        const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
          method: "POST",
          headers: {
            Origin: "http://localhost:5173",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "dev-admin@example.invalid", password: runtimePassword }),
        });
        const loginBody = await loginRes.json();
        assert.equal(loginRes.status, 200);
        assert.equal(loginBody.authenticated, false);
        assert.equal(loginBody.mfaEnrollmentRequired, true);
        assert.equal(loginRes.headers.get("Set-Cookie"), null);

        // Step 2: start + verify TOTP enrollment in live workerd
        const startRes = await fetch(`${baseUrl}/api/admin/auth/mfa/enroll/start`, {
          method: "POST",
          headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
          body: JSON.stringify({
            enrollmentToken: loginBody.enrollmentToken,
            bootstrapCode: TEST_BOOTSTRAP_CODE,
          }),
        });
        const startBody = await startRes.json();
        assert.equal(startRes.status, 200);
        const totpCode = await generateTotpCodeAt(startBody.manualEntryKey.replace(/\s+/g, ""));

        const verifyRes = await fetch(`${baseUrl}/api/admin/auth/mfa/enroll/verify`, {
          method: "POST",
          headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
          body: JSON.stringify({
            enrollmentToken: loginBody.enrollmentToken,
            bootstrapCode: TEST_BOOTSTRAP_CODE,
            code: totpCode,
          }),
        });
        const verifyBody = await verifyRes.json();
        assert.equal(verifyRes.status, 200);
        assert.equal(verifyBody.authenticated, true);
        assert.equal(verifyBody.mfaEnabled, true);
        assert.equal(verifyBody.recoveryCodes.length, 10);
        const cookie = extractCookieValue(verifyRes.headers.get("Set-Cookie"));
        assert.ok(cookie);
        assert.ok(verifyBody.csrfToken);

        // Verified session check
        const sessRes = await fetch(`${baseUrl}/api/admin/session`, {
          headers: { Origin: "http://localhost:5173", Cookie: cookie },
        });
        assert.equal(sessRes.status, 200);
        const sessBody = await sessRes.json();
        assert.equal(sessBody.admin.email, "dev-admin@example.invalid");
        assert.equal(sessBody.mfaEnabled, true);

        // Logout revokes session
        const outRes = await fetch(`${baseUrl}/api/admin/auth/logout`, {
          method: "POST",
          headers: { Origin: "http://localhost:5173", Cookie: cookie },
        });
        assert.equal(outRes.status, 200);

        const postOutRes = await fetch(`${baseUrl}/api/admin/session`, {
          headers: { Origin: "http://localhost:5173", Cookie: cookie },
        });
        assert.equal(postOutRes.status, 401);
      }
    );
  } finally {
    try {
      fs.rmSync(persistDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    } catch {
      // Best-effort temp cleanup
    }
  }
});
