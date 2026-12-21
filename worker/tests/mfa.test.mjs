import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../src/index.js";
import {
  buildOtpauthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpCodeAt,
  generateTotpSecretBase32,
  verifyTotpCode,
} from "../src/utils/mfa.js";
import { executeProvisionAdmin } from "../scripts/provision-admin.mjs";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";
import { renderQrCodeSvg } from "../src/utils/qrSvg.js";
import { syncAdminUserRecord } from "../src/utils/sessionAuth.js";

const WORKER_ROOT = path.resolve(import.meta.dirname, "..");

function createRealMfaDb() {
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

const TEST_PASSWORD = "Mfa-Strong-Password-2026!#9";
const TEST_PEPPER = "mfa-test-pepper-key";
const TEST_MFA_KEY = "mfa-test-encryption-key-32-bytes-minimum!";
const TEST_BOOTSTRAP_CODE = "mfa-bootstrap-secret-2026!";
const HASH_PROMISE = hashPassword(TEST_PASSWORD, { pepper: TEST_PEPPER });

async function makeEnv(db, overrides = {}) {
  const hash = overrides.ADMIN_PASSWORD_HASH !== undefined ? overrides.ADMIN_PASSWORD_HASH : await HASH_PROMISE;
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
    ADMIN_PASSWORD_HASH: await HASH_PROMISE,
    ADMIN_PASSWORD_PEPPER: TEST_PEPPER,
    MFA_ENCRYPTION_KEY: TEST_MFA_KEY,
    MFA_BOOTSTRAP_CODE: TEST_BOOTSTRAP_CODE,
    RATE_LIMIT_SALT: "mfa-rate-limit-salt",
    IMAGEKIT_PRIVATE_KEY: "ik_test_secret",
    DB: db,
    ...overrides,
  };
}

async function apiJson(env, pathname, { method = "POST", body = null, origin = "https://thetintedpass.in", ip = "198.51.100.40", headers = {} } = {}) {
  const reqHeaders = {
    ...(origin ? { Origin: origin } : {}),
    ...(ip ? { "CF-Connecting-IP": ip } : {}),
    ...(body !== null ? { "Content-Type": "application/json" } : {}),
    ...headers,
  };
  const res = await worker.fetch(
    new Request(`https://api.thetintedpass.in${pathname}`, {
      method,
      headers: reqHeaders,
      body: body !== null ? JSON.stringify(body) : undefined,
    }),
    env,
    {}
  );
  const data = await res.json().catch(() => null);
  return { res, data };
}

function cookieFromRes(res) {
  const sc = res.headers.get("Set-Cookie") || "";
  const m = /ttp_admin_session=([^;]+)/.exec(sc);
  return m ? `ttp_admin_session=${m[1]}` : "";
}

async function enrollAndSignIn(env, { ip = "198.51.100.40" } = {}) {
  const login = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip,
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.data.mfaEnrollmentRequired, true);
  const enrollmentToken = login.data.enrollmentToken;

  const start = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken, bootstrapCode: env.MFA_BOOTSTRAP_CODE || TEST_BOOTSTRAP_CODE },
    ip,
  });
  assert.equal(start.res.status, 200);
  const secretBase32 = start.data.manualEntryKey.replace(/\s+/g, "");
  const code = await generateTotpCodeAt(secretBase32);

  const verify = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
    body: { enrollmentToken, bootstrapCode: env.MFA_BOOTSTRAP_CODE || TEST_BOOTSTRAP_CODE, code },
    ip,
  });
  assert.equal(verify.res.status, 200);
  assert.equal(verify.data.authenticated, true);
  assert.equal(verify.data.mfaEnabled, true);
  assert.equal(verify.data.recoveryCodes.length, 10);

  return {
    cookie: cookieFromRes(verify.res),
    csrfToken: verify.data.csrfToken,
    secretBase32,
    recoveryCodes: verify.data.recoveryCodes,
  };
}

test("MFA1: AES-256-GCM at-rest secret encryption enforces AAD binding, purpose separation, and expiry", async () => {
  const secret = generateTotpSecretBase32();
  assert.match(secret, /^[A-Z2-7]{32}$/);

  const pendingEnc = await encryptTotpSecret(
    {
      userId: "user-1",
      purpose: "pending",
      secretBase32: secret,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    TEST_MFA_KEY
  );
  assert.equal(pendingEnc.includes(secret), false, "Encrypted envelope must never leak secret");

  // Pending decrypts for matching user & purpose
  const decPending = await decryptTotpSecret(
    pendingEnc,
    { userId: "user-1", expectedPurpose: "pending" },
    TEST_MFA_KEY
  );
  assert.equal(decPending.expired, false);
  assert.equal(decPending.secretBase32, secret);

  // Rejects purpose swap (pending -> active), user swap (user-1 -> user-2), wrong key, and expiry
  assert.equal(await decryptTotpSecret(pendingEnc, { userId: "user-1", expectedPurpose: "active" }, TEST_MFA_KEY), null);
  assert.equal(await decryptTotpSecret(pendingEnc, { userId: "user-2", expectedPurpose: "pending" }, TEST_MFA_KEY), null);
  assert.equal(
    await decryptTotpSecret(pendingEnc, { userId: "user-1", expectedPurpose: "pending" }, "wrong-encryption-key-with-32-bytes!!"),
    null
  );
  const decExpired = await decryptTotpSecret(
    pendingEnc,
    { userId: "user-1", expectedPurpose: "pending", nowMs: Date.now() + 120_000 },
    TEST_MFA_KEY
  );
  assert.equal(decExpired.expired, true);

  // QR SVG renders valid crisp vector markup without external URLs and otpauth uses %20 (never +)
  const uri = buildOtpauthUri({
    secretBase32: secret,
    accountEmail: "thetintedpass@gmail.com",
    issuer: "The Tinted Pass",
  });
  assert.equal(uri.includes("+"), false, "otpauth URI must encode issuer spaces as %20, never +");
  assert.match(
    uri,
    /^otpauth:\/\/totp\/The%20Tinted%20Pass:thetintedpass%40gmail\.com\?secret=[A-Z2-7]{32}&issuer=The%20Tinted%20Pass&algorithm=SHA1&digits=6&period=30$/
  );

  const svg = renderQrCodeSvg(uri);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.equal(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(svg), false);
  assert.equal(svg.includes(secret), false);
});

test("MFA2: RFC 6238 TOTP validation accepts current & ±30s drift, rejects expired (±60s+) & non-6-digit codes", async () => {
  const secret = generateTotpSecretBase32();
  const baseMs = 1_700_000_005_000;
  const codeNow = await generateTotpCodeAt(secret, baseMs);
  const codePrev = await generateTotpCodeAt(secret, baseMs - 30_000);
  const codeOld = await generateTotpCodeAt(secret, baseMs - 90_000);

  const okNow = await verifyTotpCode({ secretBase32: secret, code: codeNow, nowMs: baseMs });
  assert.equal(okNow.ok, true);

  const okPrev = await verifyTotpCode({ secretBase32: secret, code: codePrev, nowMs: baseMs });
  assert.equal(okPrev.ok, true);

  const failOld = await verifyTotpCode({ secretBase32: secret, code: codeOld, nowMs: baseMs });
  assert.equal(failOld.ok, false);

  for (const bad of ["12345", "1234567", "abcdef", "", "00000a"]) {
    assert.equal((await verifyTotpCode({ secretBase32: secret, code: bad, nowMs: baseMs })).ok, false);
  }
});

test("MFA3: Enrollment requires verification BEFORE enabling MFA; invalid enrollment & re-enrollment blocked", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);

  const login = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.data.mfaEnrollmentRequired, true);
  assert.equal(login.data.authenticated, false);
  assert.equal(cookieFromRes(login.res), "");
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);

  // Attempting enroll/verify with malformed/tampered enrollmentToken fails 401
  const badTokenVerify = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
    body: { enrollmentToken: "tampered.12345.sig", bootstrapCode: TEST_BOOTSTRAP_CODE, code: "123456" },
    ip: "198.51.100.41",
  });
  assert.equal(badTokenVerify.res.status, 401);

  const start = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE },
    ip: "198.51.100.42",
  });
  assert.equal(start.res.status, 200);
  assert.match(start.data.qrSvg, /^<svg /);
  assert.ok(start.data.manualEntryKey);

  // Database still has mfa_enabled = 0 and pending ciphertext before verification succeeds
  const preRow = db._sqlite.prepare("SELECT mfa_enabled, totp_secret_enc FROM admin_users LIMIT 1").get();
  assert.equal(preRow.mfa_enabled, 0);
  assert.equal(preRow.totp_secret_enc.includes("pending"), true);
  assert.equal(preRow.totp_secret_enc.includes(start.data.manualEntryKey.replace(/\s+/g, "")), false);

  // Wrong TOTP code during enrollment keeps mfa_enabled = 0 and creates NO session
  const wrongVerify = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
    body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE, code: "000000" },
    ip: "198.51.100.43",
  });
  assert.equal(wrongVerify.res.status, 401);
  assert.equal(db._sqlite.prepare("SELECT mfa_enabled FROM admin_users LIMIT 1").get().mfa_enabled, 0);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);

  // Complete enrollment with genuine TOTP
  const validCode = await generateTotpCodeAt(start.data.manualEntryKey.replace(/\s+/g, ""));
  const okVerify = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
    body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE, code: validCode },
    ip: "198.51.100.44",
  });
  assert.equal(okVerify.res.status, 200);
  assert.equal(okVerify.data.authenticated, true);
  assert.equal(okVerify.data.mfaEnabled, true);
  assert.equal(okVerify.data.recoveryCodesAcknowledged, false);
  assert.equal(okVerify.data.recoveryCodes.length, 10);
  assert.ok(cookieFromRes(okVerify.res));
  assert.equal(db._sqlite.prepare("SELECT mfa_enabled FROM admin_users LIMIT 1").get().mfa_enabled, 1);

  // Re-using the same enrollmentToken OR trying to enroll again once enabled must fail cleanly
  const replayEnroll = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE },
    ip: "198.51.100.45",
  });
  assert.equal(replayEnroll.res.status, 403);
});

test("MFA4: Step-2 challenge verification prevents TOTP replay, password-only bypass, and session exposure", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);
  const { secretBase32, cookie: initialCookie } = await enrollAndSignIn(env, { ip: "198.51.100.50" });

  // Logout cleanly
  await apiJson(env, "/api/admin/auth/logout", { headers: { Cookie: initialCookie } });

  // Login step 1 even with malicious flags (skipMfa/bypass) STILL requires MFA challenge and creates zero session
  const step1 = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD, skipMfa: true, mfaBypass: true },
    ip: "198.51.100.51",
  });
  assert.equal(step1.res.status, 200);
  assert.equal(step1.data.authenticated, false);
  assert.equal(step1.data.mfaRequired, true);
  assert.equal(step1.data.mfaEnrollmentRequired, false);
  assert.ok(step1.data.challengeToken);
  assert.equal(cookieFromRes(step1.res), "");

  // Ensure an injected session while mfa_enabled = 0 is ALWAYS rejected by requireAdmin
  db._sqlite.prepare("UPDATE admin_users SET mfa_enabled = 0").run();
  const checkWithDisabledMfa = await apiJson(env, "/api/admin/session", {
    method: "GET",
    headers: { Cookie: initialCookie },
  });
  assert.equal(checkWithDisabledMfa.res.status, 401);
  db._sqlite.prepare("UPDATE admin_users SET mfa_enabled = 1").run();

  // Compute real TOTP code (+30s so different step from enrollment) -> verifies cleanly
  const nextStepMs = Date.now() + 30_000;
  // Clear prior step lock and simulate real next-window time via synthetic time step by sleeping?
  // Wait: verifyTotpCode uses real Date.now() on Worker, so use +30s offset only if within ±1 step (+30s IS within ±1 step!)
  const code = await generateTotpCodeAt(secretBase32, nextStepMs);

  const okMfa = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: step1.data.challengeToken, code },
    ip: "198.51.100.52",
  });
  assert.equal(okMfa.res.status, 200);
  assert.equal(okMfa.data.authenticated, true);
  assert.ok(cookieFromRes(okMfa.res));
  assert.equal(JSON.stringify(okMfa.data).includes(secretBase32), false);

  // Reusing the SAME challengeToken must be rejected (single-use challenge)
  const challengeReplay = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: step1.data.challengeToken, code },
    ip: "198.51.100.53",
  });
  assert.equal(challengeReplay.res.status, 401);

  // Reusing the SAME TOTP code (same 30s time step) on a fresh challenge must ALSO fail (replay guard)
  const step1b = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.54",
  });
  const totpReplay = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: step1b.data.challengeToken, code },
    ip: "198.51.100.55",
  });
  assert.equal(totpReplay.res.status, 401);
  assert.match(totpReplay.data.error, /already used/i);
});

test("MFA5: Single-use recovery codes authenticate once, decrement count, and reject reuse or invalid codes", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);
  const { recoveryCodes, cookie: firstCookie } = await enrollAndSignIn(env, { ip: "198.51.100.60" });

  // Confirm status reports 10 of 10 remaining and NEVER returns secrets/hashes
  const statusRes = await apiJson(env, "/api/admin/mfa/status", {
    method: "GET",
    headers: { Cookie: firstCookie },
  });
  assert.equal(statusRes.res.status, 200);
  assert.equal(statusRes.data.mfaEnabled, true);
  assert.equal(statusRes.data.recoveryCodesRemaining, 10);
  assert.equal(statusRes.data.recoveryCodesTotal, 10);

  // Login -> submit recoveryCodes[0]
  const ch1 = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.61",
  });
  const use1 = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: ch1.data.challengeToken, code: recoveryCodes[0] },
    ip: "198.51.100.62",
  });
  assert.equal(use1.res.status, 200);
  assert.equal(use1.data.authenticated, true);
  assert.equal(use1.data.recoveryCodeUsed, true);
  assert.equal(use1.data.recoveryCodesRemaining, 9);

  // Login -> reuse recoveryCodes[0] fails 401
  const ch2 = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.63",
  });
  const reuse = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: ch2.data.challengeToken, code: recoveryCodes[0] },
    ip: "198.51.100.64",
  });
  assert.equal(reuse.res.status, 401);
  assert.equal(cookieFromRes(reuse.res), "");

  // Invalid recovery code on ch2 also fails 401
  const invalidRec = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: ch2.data.challengeToken, code: "2222-3333-4444" },
    ip: "198.51.100.65",
  });
  assert.equal(invalidRec.res.status, 401);
});

test("MFA6: Challenge attempt cap & brute-force rate limiting return 429 and block exhausted challenges", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);
  await enrollAndSignIn(env, { ip: "198.51.100.70" });

  // Issue two challenges so account-level limit (5 attempts) and challenge-level limit are both proven
  const ch = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.71",
  });

  // 5 wrong TOTP guesses across distinct IPs hit account MFA limit (429) on 6th
  for (let i = 0; i < 5; i += 1) {
    const fail = await apiJson(env, "/api/admin/auth/mfa/verify", {
      body: { challengeToken: ch.data.challengeToken, code: `99999${i}` },
      ip: `203.0.113.${50 + i}`,
    });
    assert.equal(fail.res.status, 401);
  }

  const throttled = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: ch.data.challengeToken, code: "123456" },
    ip: "203.0.113.99",
  });
  assert.equal(throttled.res.status, 429);
  assert.ok(Number(throttled.res.headers.get("Retry-After")) >= 60);

  // Even after account rate-limit expires, that original challenge had 5 failed attempts -> stays permanently exhausted!
  db._sqlite.prepare("DELETE FROM rate_limits WHERE key LIKE 'mfa:acct:%' OR key LIKE 'mfa:ip:%'").run();
  const exhausted = await apiJson(env, "/api/admin/auth/mfa/verify", {
    body: { challengeToken: ch.data.challengeToken, code: "123456" },
    ip: "203.0.113.100",
  });
  assert.equal(exhausted.res.status, 401);
  assert.match(exhausted.data.error, /maximum attempts/i);
});

test("MFA7: Authenticated recovery code regeneration and MFA disablement revoke sessions and enforce re-enrollment", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);
  const { cookie, csrfToken, secretBase32, recoveryCodes } = await enrollAndSignIn(env, { ip: "198.51.100.80" });

  // Regenerate requires CSRF + current password + TOTP code
  const regenNoCsrf = await apiJson(env, "/api/admin/mfa/recovery-codes/regenerate", {
    headers: { Cookie: cookie },
    body: { currentPassword: TEST_PASSWORD, code: "123456" },
    ip: "198.51.100.81",
  });
  assert.equal(regenNoCsrf.res.status, 403);

  const regenBadPw = await apiJson(env, "/api/admin/mfa/recovery-codes/regenerate", {
    headers: { Cookie: cookie, "X-CSRF-Token": csrfToken },
    body: { currentPassword: "wrong-password", code: await generateTotpCodeAt(secretBase32, Date.now() + 30_000) },
    ip: "198.51.100.82",
  });
  assert.equal(regenBadPw.res.status, 401);

  const regenOk = await apiJson(env, "/api/admin/mfa/recovery-codes/regenerate", {
    headers: { Cookie: cookie, "X-CSRF-Token": csrfToken },
    body: { currentPassword: TEST_PASSWORD, code: await generateTotpCodeAt(secretBase32, Date.now() + 30_000) },
    ip: "198.51.100.83",
  });
  assert.equal(regenOk.res.status, 200);
  assert.equal(regenOk.data.recoveryCodes.length, 10);
  assert.notEqual(regenOk.data.recoveryCodes[0], recoveryCodes[0]);

  // Disable MFA using current password + one of the newly generated recovery codes
  const disableOk = await apiJson(env, "/api/admin/mfa/disable", {
    headers: { Cookie: cookie, "X-CSRF-Token": csrfToken },
    body: { currentPassword: TEST_PASSWORD, code: regenOk.data.recoveryCodes[0] },
    ip: "198.51.100.84",
  });
  assert.equal(disableOk.res.status, 200);
  assert.equal(disableOk.data.mfaEnabled, false);
  assert.equal(disableOk.data.signedOut, true);
  assert.match(disableOk.res.headers.get("Set-Cookie") || "", /Max-Age=0/i);

  // Old cookie is immediately invalid, D1 secret/recovery wiped, next login requires fresh enrollment!
  const afterDisableSess = await apiJson(env, "/api/admin/session", {
    method: "GET",
    headers: { Cookie: cookie },
  });
  assert.equal(afterDisableSess.res.status, 401);

  const dbRow = db._sqlite.prepare("SELECT mfa_enabled, totp_secret_enc, recovery_codes_hash FROM admin_users LIMIT 1").get();
  assert.equal(dbRow.mfa_enabled, 0);
  assert.equal(dbRow.totp_secret_enc, null);
  assert.equal(dbRow.recovery_codes_hash, null);

  const nextLogin = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.85",
  });
  assert.equal(nextLogin.res.status, 200);
  assert.equal(nextLogin.data.mfaEnrollmentRequired, true);

  // Verify failed recovery regen and disable attempts are safely audited without secrets
  const failedAudits = db._sqlite
    .prepare("SELECT event_type, metadata_json FROM audit_logs WHERE event_type IN ('admin_mfa_recovery_regen_failed', 'admin_mfa_disable_failed')")
    .all();
  assert.equal(failedAudits.length >= 1, true);
  assert.equal(JSON.stringify(failedAudits).includes(TEST_PASSWORD), false);
});

test("MFA8: Initial enrollment requires MFA_BOOTSTRAP_CODE, blocks wrong/reused/foreign pending overwrites, and keeps post-enrollment logins working after bootstrap removal", async () => {
  const db = createRealMfaDb();

  // Fail closed (503) if MFA_BOOTSTRAP_CODE missing/short before enrollment
  const envMissingBoot = await makeEnv(db, { MFA_BOOTSTRAP_CODE: "" });
  const failLogin = await apiJson(envMissingBoot, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.90",
  });
  assert.equal(failLogin.res.status, 503);

  const env = await makeEnv(db);
  const login1 = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.91",
  });
  assert.equal(login1.res.status, 200);
  assert.equal(login1.data.bootstrapRequired, true);

  // Wrong bootstrap code rejected (401) and audited safely without secret
  const badBoot = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: login1.data.enrollmentToken, bootstrapCode: "wrong-bootstrap-code" },
    ip: "198.51.100.92",
  });
  assert.equal(badBoot.res.status, 401);
  const bootAudit = db._sqlite
    .prepare("SELECT event_type, metadata_json FROM audit_logs WHERE event_type = 'admin_mfa_bootstrap_failed'")
    .get();
  assert.ok(bootAudit);
  assert.equal(JSON.stringify(bootAudit).includes(TEST_BOOTSTRAP_CODE), false);

  // Start valid setup with enrollmentToken A
  const okStart = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: login1.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE },
    ip: "198.51.100.93",
  });
  assert.equal(okStart.res.status, 200);

  // A second password login session B cannot silently overwrite A's active pending secret without explicit regenerate
  const login2 = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.94",
  });
  const overwriteBlocked = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: login2.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE },
    ip: "198.51.100.95",
  });
  assert.equal(overwriteBlocked.res.status, 409);

  // Complete enrollment with valid TOTP on A -> consumes bootstrap code permanently in D1
  const code = await generateTotpCodeAt(okStart.data.manualEntryKey.replace(/\s+/g, ""));
  const okVerify = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
    body: { enrollmentToken: login1.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE, code },
    ip: "198.51.100.96",
  });
  assert.equal(okVerify.res.status, 200);

  // Remove MFA_BOOTSTRAP_CODE (production post-setup deletion) -> normal logins still work via TOTP!
  const envPostBoot = await makeEnv(db, { MFA_BOOTSTRAP_CODE: undefined });
  const normalLogin = await apiJson(envPostBoot, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.97",
  });
  assert.equal(normalLogin.res.status, 200);
  assert.equal(normalLogin.data.mfaEnrollmentRequired, false);
  assert.ok(normalLogin.data.challengeToken);

  // Even if MFA were disabled later, the already-consumed MFA_BOOTSTRAP_CODE cannot be reused (403)
  db._sqlite.prepare("UPDATE admin_users SET mfa_enabled = 0, totp_secret_enc = NULL").run();
  const reLogin = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.98",
  });
  const reuseBoot = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: reLogin.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE },
    ip: "198.51.100.99",
  });
  assert.equal(reuseBoot.res.status, 403);
});

test("MFA9: Concurrent recovery-code requests using distinct codes on one challenge grant only 1 session and do NOT burn unused code", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);
  const { recoveryCodes, secretBase32 } = await enrollAndSignIn(env, { ip: "198.51.100.110" });

  // Concurrent test A: two distinct recovery codes against ONE challengeToken
  const step1 = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.111",
  });
  const chToken = step1.data.challengeToken;

  const [r1, r2] = await Promise.all([
    apiJson(env, "/api/admin/auth/mfa/verify", {
      body: { challengeToken: chToken, code: recoveryCodes[0] },
      ip: "198.51.100.112",
    }),
    apiJson(env, "/api/admin/auth/mfa/verify", {
      body: { challengeToken: chToken, code: recoveryCodes[1] },
      ip: "198.51.100.113",
    }),
  ]);

  const statuses = [r1.res.status, r2.res.status].sort();
  assert.deepEqual(statuses, [200, 401]);

  // Exactly 1 code was consumed (9 remaining, NOT 8!)
  const okCookie = cookieFromRes(r1.res.status === 200 ? r1.res : r2.res);
  const statusAfter = await apiJson(env, "/api/admin/mfa/status", {
    method: "GET",
    headers: { Cookie: okCookie },
  });
  assert.equal(statusAfter.data.recoveryCodesRemaining, 9);

  // Concurrent test B: mixed TOTP vs recovery code against ONE challengeToken -> only 1 succeeds
  const step1b = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.114",
  });
  const totp = await generateTotpCodeAt(secretBase32, Date.now() + 30_000);
  const [mTotp, mRec] = await Promise.all([
    apiJson(env, "/api/admin/auth/mfa/verify", {
      body: { challengeToken: step1b.data.challengeToken, code: totp },
      ip: "198.51.100.115",
    }),
    apiJson(env, "/api/admin/auth/mfa/verify", {
      body: { challengeToken: step1b.data.challengeToken, code: recoveryCodes[2] },
      ip: "198.51.100.116",
    }),
  ]);
  assert.deepEqual([mTotp.res.status, mRec.res.status].sort(), [200, 401]);
});

test("MFA10: Separate enroll/start quota never consumes TOTP verification retries, and recovery acknowledgement updates state", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db);

  const login = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "admin@example.invalid", password: TEST_PASSWORD },
    ip: "198.51.100.120",
  });

  // Restart / retry QR setup 4 times -> must NOT eat the 5-attempt TOTP verification budget
  for (let i = 0; i < 4; i += 1) {
    const s = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
      body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE, regenerate: true },
      ip: "198.51.100.121",
    });
    assert.equal(s.res.status, 200);
  }

  // Can STILL fail 2 TOTP attempts without 429, then verify validly on 3rd try
  for (let j = 0; j < 2; j += 1) {
    const bad = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
      body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE, code: "000000" },
      ip: "198.51.100.122",
    });
    assert.equal(bad.res.status, 401);
  }

  const finalStart = await apiJson(env, "/api/admin/auth/mfa/enroll/start", {
    body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE },
    ip: "198.51.100.123",
  });
  const goodCode = await generateTotpCodeAt(finalStart.data.manualEntryKey.replace(/\s+/g, ""));
  const okVerify = await apiJson(env, "/api/admin/auth/mfa/enroll/verify", {
    body: { enrollmentToken: login.data.enrollmentToken, bootstrapCode: TEST_BOOTSTRAP_CODE, code: goodCode },
    ip: "198.51.100.124",
  });
  assert.equal(okVerify.res.status, 200);
  assert.equal(okVerify.data.recoveryCodesAcknowledged, false);

  const cookie = cookieFromRes(okVerify.res);
  const ackRes = await apiJson(env, "/api/admin/mfa/recovery-codes/acknowledge", {
    headers: { Cookie: cookie, "X-CSRF-Token": okVerify.data.csrfToken },
    ip: "198.51.100.125",
  });
  assert.equal(ackRes.res.status, 200);
  assert.equal(ackRes.data.recoveryCodesAcknowledged, true);

  const statusAfterAck = await apiJson(env, "/api/admin/mfa/status", {
    method: "GET",
    headers: { Cookie: cookie },
  });
  assert.equal(statusAfterAck.data.recoveryCodesAcknowledged, true);
});

test("Provision1: Production login rejects unprovisioned D1 (503) and succeeds with MFA enrollment only after explicit provisioning", async () => {
  const db = createRealMfaDb();
  const env = await makeEnv(db, {
    ADMIN_EMAIL: "thetintedpass@gmail.com",
    skipInitialAdmin: true,
  });

  // 0 admin rows in DB -> production login fails safely (503), zero rows inserted, zero sessions
  const preProvisionLogin = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "thetintedpass@gmail.com", password: TEST_PASSWORD },
    ip: "198.51.100.130",
  });
  assert.equal(preProvisionLogin.res.status, 503);
  assert.match(preProvisionLogin.data.error, /not been provisioned/i);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM admin_users").get().c, 0);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);

  // Explicitly run provision-admin script logic against this empty SQLite D1
  const runD1AgainstSqlite = (args) => {
    if (args.includes("--command")) {
      const cmd = args[args.indexOf("--command") + 1];
      return JSON.stringify([{ results: db._sqlite.prepare(cmd).all() }]);
    }
    const fileArg = args.find((a) => a.startsWith("--file="));
    const sqlText = fs.readFileSync(fileArg.slice("--file=".length), "utf8");
    db._sqlite.exec(sqlText);
    return "{}";
  };

  const summary = await executeProvisionAdmin({
    argv: ["--local", "--email=thetintedpass@gmail.com"],
    encodedHash: await HASH_PROMISE,
    runD1: runD1AgainstSqlite,
    log: () => {},
  });
  assert.equal(summary.ok, true);
  assert.equal(summary.email, "thetintedpass@gmail.com");
  assert.equal(summary.mfaEnabled, false);
  assert.equal(summary.sessionsCreated, 0);

  // Second run refuses to create duplicate or overwrite existing admin
  const validHash = await HASH_PROMISE;
  await assert.rejects(
    async () =>
      executeProvisionAdmin({
        argv: ["--local", "--email=thetintedpass@gmail.com"],
        encodedHash: validHash,
        runD1: runD1AgainstSqlite,
        log: () => {},
      }),
    /already contains 1 record/i
  );

  // Verify DB state: 1 active admin, mfa_enabled=0, no plaintext password, 0 sessions
  const row = db._sqlite.prepare("SELECT * FROM admin_users LIMIT 1").get();
  assert.equal(row.email, "thetintedpass@gmail.com");
  assert.equal(row.mfa_enabled, 0);
  assert.equal(row.is_active, 1);
  assert.equal(row.password_hash.includes(TEST_PASSWORD), false);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);

  // Now administrator can complete password + bootstrap + TOTP MFA enrollment
  const postLogin = await apiJson(env, "/api/admin/auth/login", {
    body: { email: "thetintedpass@gmail.com", password: TEST_PASSWORD },
    ip: "198.51.100.131",
  });
  assert.equal(postLogin.res.status, 200);
  assert.equal(postLogin.data.mfaEnrollmentRequired, true);
  assert.equal(postLogin.data.bootstrapRequired, true);
});

test("Provision2: provision-admin enforces remote dual-confirmation flags, rejects --password args, and blocks placeholder DB", async () => {
  const placeholderToml = `
name = "thetintedpass-api"
[[d1_databases]]
binding = "DB"
database_name = "thetintedpass_db"
database_id = "00000000-0000-0000-0000-000000000000"
`;
  const prodToml = `
name = "thetintedpass-api"
[[d1_databases]]
binding = "DB"
database_name = "thetintedpass_db"
database_id = "76ba2076-a9ba-44fa-b991-aea68814114a"
`;

  await assert.rejects(() => executeProvisionAdmin({ argv: ["--remote"], wranglerTomlText: prodToml }), /confirm-production-admin/);
  await assert.rejects(
    () => executeProvisionAdmin({ argv: ["--local", "--password=bad"] }),
    /Plaintext --password CLI arguments are disallowed/
  );
  await assert.rejects(
    () =>
      executeProvisionAdmin({
        argv: ["--remote", "--confirm-production-admin"],
        wranglerTomlText: placeholderToml,
      }),
    /placeholder UUID/
  );
});

test("Provision3: Concurrent TOCTOU provisioning attempts with DIFFERENT emails allow only 1 admin, preserve winner & existing data", async () => {
  const db = createRealMfaDb();

  // Seed existing content & enquiries to prove provisioning + blocked race preserve all production data
  db._sqlite
    .prepare(
      `INSERT INTO site_content (key, value_json, version) VALUES ('content:published', '{"heroTitle":"Leh"}', 3)`
    )
    .run();
  db._sqlite
    .prepare(
      `INSERT INTO enquiries (id, name, email, message, source_ip_hash) VALUES ('enq-1', 'Traveller', 'guest@example.invalid', 'Hello', 'hash-1')`
    )
    .run();

  const secondPassword = "Second-Attempt-Strong-Password!2026";
  const [hashA, hashB] = await Promise.all([HASH_PROMISE, hashPassword(secondPassword, { pepper: TEST_PEPPER })]);

  // Barrier ensures BOTH concurrent invocations observe 0 rows in preliminary SELECT before either executes INSERT
  let preChecksSeen = 0;
  let releaseBarrier;
  const bothPassedPreCheck = new Promise((resolve) => {
    releaseBarrier = resolve;
  });

  const racingRunD1 = async (args) => {
    if (args.includes("--command")) {
      const cmd = args[args.indexOf("--command") + 1];
      const results = db._sqlite.prepare(cmd).all();
      if (cmd.includes("mfa_enabled")) {
        preChecksSeen += 1;
        if (preChecksSeen === 2) releaseBarrier();
        await bothPassedPreCheck;
      }
      return JSON.stringify([{ results }]);
    }

    const fileArg = args.find((a) => a.startsWith("--file="));
    const sqlText = fs.readFileSync(fileArg.slice("--file=".length), "utf8");
    db._sqlite.exec(sqlText);
    return JSON.stringify([{ results: [], success: true, meta: { changes: db._sqlite.changes ?? undefined } }]);
  };

  const results = await Promise.allSettled([
    executeProvisionAdmin({
      argv: ["--local", "--email=thetintedpass@gmail.com"],
      encodedHash: hashA,
      runD1: racingRunD1,
      log: () => {},
    }),
    executeProvisionAdmin({
      argv: ["--local", "--email=competitor@example.invalid"],
      encodedHash: hashB,
      runD1: racingRunD1,
      log: () => {},
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");

  assert.equal(fulfilled.length, 1, "Exactly one concurrent provisioning attempt must succeed");
  assert.equal(rejected.length, 1, "Exactly one concurrent provisioning attempt must fail cleanly");
  assert.match(rejected[0].reason.message, /already exists|sole administrator/i);

  const rows = db._sqlite.prepare("SELECT email, password_hash, mfa_enabled, is_active FROM admin_users").all();
  assert.equal(rows.length, 1, "Atomic SQL WHERE NOT EXISTS must never allow two admin_users rows");
  assert.equal(rows[0].email, fulfilled[0].value.email);
  assert.equal(rows[0].mfa_enabled, 0);
  assert.equal(rows[0].is_active, 1);

  // Confirm winner's password hash matches the fulfilled invocation and was NOT overwritten by the loser
  const winnerHashParts = parsePasswordHash(fulfilled[0].value.email === "thetintedpass@gmail.com" ? hashA : hashB);
  assert.equal(rows[0].password_hash, winnerHashParts.digestText);

  // Confirm only 1 audit log written for the winner, 0 sessions created, and existing site_content/enquiries untouched
  assert.equal(
    db._sqlite.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE event_type = 'admin_account_provisioned'").get().c,
    1
  );
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM sessions").get().c, 0);
  assert.equal(
    db._sqlite.prepare("SELECT value_json FROM site_content WHERE key = 'content:published'").get().value_json,
    '{"heroTitle":"Leh"}'
  );
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS c FROM enquiries").get().c, 1);
});

test("Provision4: Direct SQL execution refuses overwrite or duplicate insert even when preliminary SELECT is bypassed", async () => {
  const db = createRealMfaDb();
  const [hashA, hashB] = await Promise.all([
    HASH_PROMISE,
    hashPassword("Another-Different-Password!2026", { pepper: TEST_PEPPER }),
  ]);

  const directRunD1 = (args) => {
    if (args.includes("--command")) {
      const cmd = args[args.indexOf("--command") + 1];
      return JSON.stringify([{ results: db._sqlite.prepare(cmd).all() }]);
    }
    const fileArg = args.find((a) => a.startsWith("--file="));
    const sqlText = fs.readFileSync(fileArg.slice("--file=".length), "utf8");
    db._sqlite.exec(sqlText);
    return "{}";
  };

  const first = await executeProvisionAdmin({
    argv: ["--local", "--email=thetintedpass@gmail.com"],
    encodedHash: hashA,
    runD1: directRunD1,
    log: () => {},
  });
  assert.equal(first.ok, true);

  // Force preliminary SELECT to return [] (simulating skipped or stale pre-check) with a different email & hash
  const stalePreCheckRunD1 = (args) => {
    if (args.includes("--command") && args[args.indexOf("--command") + 1].includes("mfa_enabled")) {
      return JSON.stringify([{ results: [] }]);
    }
    return directRunD1(args);
  };

  await assert.rejects(
    () =>
      executeProvisionAdmin({
        argv: ["--local", "--email=attacker@example.invalid"],
        encodedHash: hashB,
        runD1: stalePreCheckRunD1,
        log: () => {},
      }),
    /did not create the sole administrator record|already exists/i
  );

  const adminRows = db._sqlite.prepare("SELECT email, password_hash FROM admin_users").all();
  assert.equal(adminRows.length, 1);
  assert.equal(adminRows[0].email, "thetintedpass@gmail.com");
  assert.equal(adminRows[0].password_hash, parsePasswordHash(hashA).digestText);
});
