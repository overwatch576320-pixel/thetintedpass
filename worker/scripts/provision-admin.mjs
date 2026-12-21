/**
 * One-time safe CLI utility to provision the single initial administrator record in Cloudflare D1 (`admin_users`).
 *
 * Security invariants:
 * - Never embeds, stores, or logs plaintext passwords or PHC hash secrets in source/Git/output.
 * - Never creates sessions (`sessions` remains empty) and never bypasses TOTP MFA (`mfa_enabled = 0`).
 * - Refuses to run if ANY row already exists in `admin_users` (prevents duplicates/overwrites).
 * - Requires `--local` OR (`--remote --confirm-production-admin`), blocking placeholder database_id values.
 *
 * Usage (local):
 *   cd worker && ADMIN_PASSWORD_HASH="<phc>" npm run db:provision-admin:local
 * Or interactive password prompt (non-echo TTY):
 *   cd worker && node scripts/provision-admin.mjs --local --email=thetintedpass@gmail.com
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { hashPassword, parsePasswordHash } from "../src/utils/password.js";

const WORKER_ROOT = path.resolve(import.meta.dirname, "..");
const WRANGLER_TOML_PATH = path.join(WORKER_ROOT, "wrangler.toml");
const DATABASE_NAME = "thetintedpass_db";
const PLACEHOLDER_DB_ID = "00000000-0000-0000-0000-000000000000";
const DEFAULT_ADMIN_EMAIL = "thetintedpass@gmail.com";

function sqlString(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function parseConfiguredDatabaseId(wranglerTomlText) {
  const match = /database_name\s*=\s*"thetintedpass_db"[\s\S]*?database_id\s*=\s*"([^"]+)"/.exec(
    wranglerTomlText
  );
  return match ? match[1].trim() : "";
}

function isPlausibleEmail(email) {
  if (!email || email.length < 3 || email.length > 254) return false;
  const atIndex = email.indexOf("@");
  return atIndex > 0 && atIndex === email.lastIndexOf("@") && email.indexOf(".", atIndex) > atIndex + 1;
}

function runWranglerD1(args) {
  const wranglerJs = path.join(WORKER_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  if (!fs.existsSync(wranglerJs)) {
    throw new Error("Wrangler CLI not found in worker/node_modules. Run `npm --prefix worker install`.");
  }
  return execFileSync(process.execPath, [wranglerJs, ...args], {
    cwd: WORKER_ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_HIDE_BANNER: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr,
      terminal: Boolean(process.stdin.isTTY),
    });

    if (process.stdin.isTTY) {
      const origWrite = rl._writeToOutput;
      rl._writeToOutput = function maskedWrite(str) {
        if (str.includes(question)) {
          origWrite.call(this, question);
        } else {
          origWrite.call(this, "*");
        }
      };
    }

    rl.question(question, (answer) => {
      rl.close();
      process.stderr.write("\n");
      resolve(answer);
    });
  });
}

export function parseProvisionCliArgs(argv = [], wranglerTomlText = null) {
  let target = null;
  let confirmRemote = false;
  let email = DEFAULT_ADMIN_EMAIL;

  for (const arg of argv) {
    if (arg === "--local") {
      if (target && target !== "local") throw new Error("Cannot combine --local and --remote.");
      target = "local";
    } else if (arg === "--remote") {
      if (target && target !== "remote") throw new Error("Cannot combine --local and --remote.");
      target = "remote";
    } else if (arg === "--confirm-production-admin") {
      confirmRemote = true;
    } else if (arg.startsWith("--email=")) {
      email = arg.slice("--email=".length).trim().toLowerCase();
    } else if (arg.startsWith("--password")) {
      throw new Error(
        "Plaintext --password CLI arguments are disallowed. Set ADMIN_PASSWORD_HASH env var or use the hidden prompt."
      );
    } else {
      throw new Error(`Unrecognized option "${arg}". Supported options: --local, --remote --confirm-production-admin, --email=<address>.`);
    }
  }

  if (!target) {
    throw new Error("Specify either --local or (--remote --confirm-production-admin).");
  }

  if (target === "remote" && !confirmRemote) {
    throw new Error("Remote provisioning blocked: pass both --remote and --confirm-production-admin.");
  }

  if (!isPlausibleEmail(email)) {
    throw new Error(`Invalid administrator email "${email}".`);
  }

  const toml = wranglerTomlText ?? fs.readFileSync(WRANGLER_TOML_PATH, "utf8");
  const databaseId = parseConfiguredDatabaseId(toml);
  if (!databaseId) {
    throw new Error("Could not locate database_id for thetintedpass_db in worker/wrangler.toml.");
  }
  if (target === "remote" && databaseId === PLACEHOLDER_DB_ID) {
    throw new Error("Remote provisioning blocked: database_id in worker/wrangler.toml is still placeholder UUID.");
  }

  return {
    target,
    wranglerFlag: target === "remote" ? "--remote" : "--local",
    environment: target === "remote" ? "production" : "local",
    database: DATABASE_NAME,
    databaseId,
    email,
  };
}

export async function resolveProvisionPasswordHash({
  encodedHash = process.env.ADMIN_PASSWORD_HASH,
  pepper = process.env.ADMIN_PASSWORD_PEPPER || "",
  promptFn = promptHidden,
} = {}) {
  const candidate = typeof encodedHash === "string" ? encodedHash.trim() : "";
  if (candidate) {
    const parsed = parsePasswordHash(candidate);
    if (!parsed) {
      throw new Error("Provided ADMIN_PASSWORD_HASH is not a valid PBKDF2-SHA256 (100,000 iter) PHC hash.");
    }
    return parsed;
  }

  if (!process.stdin.isTTY && promptFn === promptHidden) {
    throw new Error(
      "Missing ADMIN_PASSWORD_HASH in non-interactive mode. Generate one via `npm run hash:password` and pass ADMIN_PASSWORD_HASH."
    );
  }

  const pw1 = await promptFn("Enter initial administrator password (min 12 chars): ");
  if (!pw1 || pw1.length < 12) {
    throw new Error("Password must be at least 12 characters.");
  }
  const pw2 = await promptFn("Confirm initial administrator password: ");
  if (pw1 !== pw2) {
    throw new Error("Passwords do not match.");
  }

  const generated = await hashPassword(pw1, { pepper });
  const parsed = parsePasswordHash(generated);
  if (!parsed) {
    throw new Error("Generated password hash failed validation.");
  }
  return parsed;
}

export async function executeProvisionAdmin({
  argv = [],
  wranglerTomlText = null,
  encodedHash = process.env.ADMIN_PASSWORD_HASH,
  pepper = process.env.ADMIN_PASSWORD_PEPPER || "",
  promptFn = promptHidden,
  runD1 = runWranglerD1,
  log = console.log,
} = {}) {
  const plan = parseProvisionCliArgs(argv, wranglerTomlText);
  log(
    `[provision-admin] Target environment=${plan.environment} mode=${plan.target} database=${plan.database} email=${plan.email}`
  );

  // Check existing admin_users count BEFORE accepting or hashing credentials
  const existingRaw = await runD1([
    "d1",
    "execute",
    plan.database,
    plan.wranglerFlag,
    "--json",
    "--command",
    "SELECT id, email, mfa_enabled, is_active FROM admin_users;",
  ]);
  const parsedExisting = JSON.parse(existingRaw);
  const existingRows = parsedExisting?.[0]?.results || [];

  if (existingRows.length > 0) {
    throw new Error(
      `Refusing to provision: admin_users already contains ${existingRows.length} record(s). Duplicate administrator creation is blocked.`
    );
  }

  const parsedHash = await resolveProvisionPasswordHash({ encodedHash, pepper, promptFn });
  const adminId = crypto.randomUUID();
  const username = plan.email.split("@")[0] || "atelier-admin";
  const nowIso = new Date().toISOString();

  const auditId = crypto.randomUUID();

  // Atomic database-level guard: the INSERT itself refuses to insert a second row even if
  // concurrent invocations pass the preliminary SELECT check at the same time.
  const sql = [
    `INSERT INTO admin_users (`,
    `  id, email, username, display_name, role,`,
    `  password_hash, password_salt, password_algo, password_iterations,`,
    `  mfa_enabled, totp_secret_enc, recovery_codes_hash,`,
    `  token_version, is_active, last_login_at, created_at, updated_at`,
    `)`,
    `SELECT`,
    `  ${sqlString(adminId)}, ${sqlString(plan.email)}, ${sqlString(username)}, 'Atelier Administrator', 'admin',`,
    `  ${sqlString(parsedHash.digestText)}, ${sqlString(parsedHash.saltText)}, ${sqlString(parsedHash.algo)}, ${parsedHash.iterations},`,
    `  0, NULL, NULL,`,
    `  1, 1, NULL, ${sqlString(nowIso)}, ${sqlString(nowIso)}`,
    `WHERE NOT EXISTS (SELECT 1 FROM admin_users);`,
    `INSERT INTO audit_logs (`,
    `  id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at`,
    `)`,
    `SELECT`,
    `  ${sqlString(auditId)}, ${sqlString(adminId)}, ${sqlString(plan.email)},`,
    `  'admin_account_provisioned', 'admin_users', '{"mfaEnabled":false}', NULL, ${sqlString(nowIso)}`,
    `WHERE EXISTS (`,
    `  SELECT 1 FROM admin_users WHERE id = ${sqlString(adminId)}`,
    `);`,
  ].join("\n");

  const uniqueSuffix = `${process.pid}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const tmpSqlPath = path.join(os.tmpdir(), `ttp-provision-admin-${uniqueSuffix}.sql`);
  fs.writeFileSync(tmpSqlPath, sql, { encoding: "utf8", mode: 0o600 });
  let writeRaw = "";
  try {
    writeRaw = await runD1([
      "d1",
      "execute",
      plan.database,
      plan.wranglerFlag,
      "--json",
      `--file=${tmpSqlPath}`,
    ]);
  } finally {
    fs.rmSync(tmpSqlPath, { force: true });
  }

  // If Wrangler returned structured statement metadata showing 0 changes on the conditional INSERT,
  // or if our newly generated adminId did not become the single row in admin_users, refuse clearly.
  let insertedByChanges = null;
  try {
    const parsedWrite = JSON.parse(writeRaw);
    if (Array.isArray(parsedWrite) && typeof parsedWrite[0]?.meta?.changes === "number") {
      insertedByChanges = Number(parsedWrite[0].meta.changes);
    }
  } catch {
    // Non-JSON / custom runner outputs are verified via the post-write SELECT below.
  }

  if (insertedByChanges === 0) {
    throw new Error(
      "Refusing to provision: an administrator record already exists (concurrent or prior provisioning blocked; existing administrator record was preserved)."
    );
  }

  const verifyRaw = await runD1([
    "d1",
    "execute",
    plan.database,
    plan.wranglerFlag,
    "--json",
    "--command",
    "SELECT id, email FROM admin_users;",
  ]);
  const verifyRows = JSON.parse(verifyRaw)?.[0]?.results || [];
  const createdHere = verifyRows.some((row) => row?.id === adminId);
  if (!createdHere || verifyRows.length !== 1) {
    throw new Error(
      `Refusing to provision: administrator provisioning did not create the sole administrator record (found ${verifyRows.length} record(s); existing records were preserved).`
    );
  }

  const summary = {
    ok: true,
    target: plan.target,
    environment: plan.environment,
    database: plan.database,
    adminId,
    email: plan.email,
    mfaEnabled: false,
    sessionsCreated: 0,
    passwordAlgo: parsedHash.algo,
    passwordIterations: parsedHash.iterations,
  };
  log(JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  await executeProvisionAdmin({ argv: process.argv.slice(2) });
}

const isDirectExecution =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(path.resolve(import.meta.filename)).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error("Provision failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
