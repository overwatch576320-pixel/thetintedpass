import { sha256Hex } from "./db.js";
import { timingSafeEqualStrings } from "./password.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 chars (256 % 32 === 0 -> unbiased)
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const RECOVERY_CODE_COUNT = 10;

export const MFA_ENROLL_TTL_SECONDS = 10 * 60;
export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60;
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;

export function isMfaKeyValid(mfaKey) {
  return typeof mfaKey === "string" && mfaKey.trim().length >= 32;
}

export function isBootstrapCodeValid(bootstrapCode) {
  return typeof bootstrapCode === "string" && bootstrapCode.trim().length >= 12;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(input) {
  if (typeof input !== "string" || !input) return null;
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  try {
    const binary = atob(`${normalized}${"=".repeat(padLen)}`);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function bytesToBase32(bytes) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32ToBytes(secret) {
  if (typeof secret !== "string") return null;
  const clean = secret.toUpperCase().replace(/[\s=-]+/g, "");
  if (!clean || !/^[A-Z2-7]+$/.test(clean)) return null;

  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

async function deriveSubkeys(mfaKey) {
  if (!isMfaKeyValid(mfaKey)) {
    throw new Error("MFA_ENCRYPTION_KEY is missing or too short");
  }
  const ikm = await crypto.subtle.importKey(
    "raw",
    encoder.encode(mfaKey.trim()),
    "HKDF",
    false,
    ["deriveKey"]
  );
  const zeroSalt = new Uint8Array(32);

  const [aesKey, challengeMacKey, recoveryMacKey] = await Promise.all([
    crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: zeroSalt,
        info: encoder.encode("ttp-mfa-totp-aes256gcm-v1"),
      },
      ikm,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    ),
    crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: zeroSalt,
        info: encoder.encode("ttp-mfa-challenge-hmac-v1"),
      },
      ikm,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign", "verify"]
    ),
    crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: zeroSalt,
        info: encoder.encode("ttp-mfa-recovery-hmac-v1"),
      },
      ikm,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign", "verify"]
    ),
  ]);

  return { aesKey, challengeMacKey, recoveryMacKey };
}

export function generateTotpSecretBase32() {
  const random = crypto.getRandomValues(new Uint8Array(20));
  return bytesToBase32(random);
}

export function formatManualTotpKey(secretBase32) {
  return String(secretBase32 || "")
    .replace(/\s+/g, "")
    .replace(/(.{4})/g, "$1 ")
    .trim();
}

export function buildOtpauthUri({ secretBase32, accountEmail, issuer = "The Tinted Pass" }) {
  const encIssuer = encodeURIComponent(String(issuer));
  const encEmail = encodeURIComponent(String(accountEmail));
  return `otpauth://totp/${encIssuer}:${encEmail}?secret=${encodeURIComponent(
    String(secretBase32)
  )}&issuer=${encIssuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}

export async function generateTotpCodeForCounter(secretBase32, counter) {
  const secretBytes = base32ToBytes(secretBase32);
  if (!secretBytes || secretBytes.length < 16) {
    throw new Error("Invalid TOTP secret");
  }

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBuf));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(binCode % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export async function generateTotpCodeAt(secretBase32, nowMs = Date.now()) {
  const counter = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  return generateTotpCodeForCounter(secretBase32, counter);
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code with ±1 step (±30s) drift tolerance.
 * Returns `{ ok: true, step }` so callers can enforce single-use replay prevention per step.
 */
export async function verifyTotpCode({ secretBase32, code, nowMs = Date.now(), windowSteps = 1 }) {
  if (typeof code !== "string") {
    return { ok: false };
  }
  const normalized = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) {
    return { ok: false };
  }

  const baseCounter = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const offsets = [0];
  for (let d = 1; d <= windowSteps; d += 1) {
    offsets.push(-d, d);
  }

  let matchedStep = null;
  for (const delta of offsets) {
    const step = baseCounter + delta;
    if (step < 0) continue;
    const expected = await generateTotpCodeForCounter(secretBase32, step);
    if (await timingSafeEqualStrings(normalized, expected)) {
      matchedStep = step;
    }
  }

  if (matchedStep !== null) {
    return { ok: true, step: matchedStep };
  }
  return { ok: false };
}

/**
 * Encrypts a TOTP secret using AES-256-GCM bound via AAD to `(userId, purpose)`.
 */
export async function encryptTotpSecret(
  { userId, purpose, secretBase32, expiresAt = null, enrollTokenHash = null },
  mfaKey
) {
  if (!userId || (purpose !== "pending" && purpose !== "active")) {
    throw new Error("Invalid TOTP encryption parameters");
  }
  const { aesKey } = await deriveSubkeys(mfaKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = encoder.encode(`ttp:mfa:${userId}:${purpose}`);
  const payload = encoder.encode(
    JSON.stringify({
      secretBase32,
      purpose,
      expiresAt,
      enrollTokenHash,
      createdAt: new Date().toISOString(),
    })
  );

  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    aesKey,
    payload
  );

  return JSON.stringify({
    v: 1,
    alg: "AES-256-GCM",
    purpose,
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(cipherBuf)),
    expiresAt,
  });
}

export async function decryptTotpSecret(
  encodedEnvelope,
  { userId, expectedPurpose, nowMs = Date.now() },
  mfaKey
) {
  if (!encodedEnvelope || typeof encodedEnvelope !== "string" || !userId || !isMfaKeyValid(mfaKey)) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(encodedEnvelope);
  } catch {
    return null;
  }

  if (
    !parsed ||
    parsed.v !== 1 ||
    parsed.alg !== "AES-256-GCM" ||
    parsed.purpose !== expectedPurpose
  ) {
    return null;
  }

  const iv = base64UrlToBytes(parsed.iv);
  const ct = base64UrlToBytes(parsed.ct);
  if (!iv || iv.length !== 12 || !ct || ct.length < 16) {
    return null;
  }

  try {
    const { aesKey } = await deriveSubkeys(mfaKey);
    const aad = encoder.encode(`ttp:mfa:${userId}:${expectedPurpose}`);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      aesKey,
      ct
    );
    const payload = JSON.parse(decoder.decode(plainBuf));
    if (
      !payload ||
      payload.purpose !== expectedPurpose ||
      typeof payload.secretBase32 !== "string" ||
      !base32ToBytes(payload.secretBase32)
    ) {
      return null;
    }

    if (expectedPurpose === "pending") {
      const expMs = Date.parse(payload.expiresAt || parsed.expiresAt || "");
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        return { expired: true };
      }
    }

    return {
      expired: false,
      secretBase32: payload.secretBase32,
      expiresAt: payload.expiresAt || parsed.expiresAt || null,
      enrollTokenHash: payload.enrollTokenHash || null,
    };
  } catch {
    return null;
  }
}

export function normalizeRecoveryCode(raw) {
  if (typeof raw !== "string") return "";
  return raw.toUpperCase().replace(/[\s-]+/g, "");
}

export function isPlausibleRecoveryCodeFormat(raw) {
  return /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/.test(normalizeRecoveryCode(raw));
}

async function hashRecoveryCode(normalizedCode, saltB64, recoveryMacKey) {
  const sig = await crypto.subtle.sign(
    "HMAC",
    recoveryMacKey,
    encoder.encode(`${normalizedCode}:${saltB64}`)
  );
  return bytesToBase64Url(new Uint8Array(sig));
}

/**
 * Generates 10 single-use recovery codes (60 bits CSPRNG entropy each) and
 * returns `{ plaintextCodes, hashedJson }` where `hashedJson` stores salted HMAC digests only.
 */
export async function generateRecoveryCodes(mfaKey, count = RECOVERY_CODE_COUNT, { acknowledgedAt = null } = {}) {
  const { recoveryMacKey } = await deriveSubkeys(mfaKey);
  const plaintextCodes = [];
  const entries = [];

  for (let i = 0; i < count; i += 1) {
    const rawChars = crypto.getRandomValues(new Uint8Array(12));
    let raw = "";
    for (let j = 0; j < 12; j += 1) {
      raw += RECOVERY_ALPHABET[rawChars[j] & 31];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
    const salt = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await hashRecoveryCode(raw, salt, recoveryMacKey);

    plaintextCodes.push(formatted);
    entries.push({
      id: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(8))),
      salt,
      hash,
      usedAt: null,
    });
  }

  return {
    plaintextCodes,
    hashedJson: JSON.stringify({ v: 1, acknowledgedAt, codes: entries }),
  };
}

export function getRecoveryCodeStats(recoveryCodesJson) {
  if (!recoveryCodesJson || typeof recoveryCodesJson !== "string") {
    return { total: 0, remaining: 0, acknowledged: true };
  }
  try {
    const parsed = JSON.parse(recoveryCodesJson);
    const list = Array.isArray(parsed?.codes) ? parsed.codes : [];
    const remaining = list.filter((c) => c && c.usedAt === null).length;
    const acknowledged = parsed?.acknowledgedAt !== null;
    return { total: list.length, remaining, acknowledged };
  } catch {
    return { total: 0, remaining: 0, acknowledged: true };
  }
}

export function markRecoveryCodesAcknowledgedJson(recoveryCodesJson, nowIso = new Date().toISOString()) {
  if (!recoveryCodesJson || typeof recoveryCodesJson !== "string") return null;
  try {
    const parsed = JSON.parse(recoveryCodesJson);
    if (!parsed || !Array.isArray(parsed.codes)) return null;
    if (parsed.acknowledgedAt) return recoveryCodesJson;
    return JSON.stringify({ ...parsed, acknowledgedAt: nowIso });
  } catch {
    return null;
  }
}

export async function verifyAndConsumeRecoveryCode(
  recoveryCodesJson,
  candidateCode,
  mfaKey,
  nowIso = new Date().toISOString()
) {
  if (!recoveryCodesJson || typeof recoveryCodesJson !== "string" || !isMfaKeyValid(mfaKey)) {
    return { ok: false };
  }

  const normalized = normalizeRecoveryCode(candidateCode);
  if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/.test(normalized)) {
    return { ok: false };
  }

  let parsed;
  try {
    parsed = JSON.parse(recoveryCodesJson);
  } catch {
    return { ok: false };
  }

  const entries = Array.isArray(parsed?.codes) ? parsed.codes : null;
  if (!entries || entries.length === 0) {
    return { ok: false };
  }

  const { recoveryMacKey } = await deriveSubkeys(mfaKey);
  let matchedIndex = -1;
  let matchedUsed = false;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || typeof entry.salt !== "string" || typeof entry.hash !== "string") {
      continue;
    }
    const computed = await hashRecoveryCode(normalized, entry.salt, recoveryMacKey);
    if (await timingSafeEqualStrings(computed, entry.hash)) {
      if (entry.usedAt === null) {
        matchedIndex = i;
      } else {
        matchedUsed = true;
      }
    }
  }

  if (matchedIndex < 0 || matchedUsed) {
    return { ok: false };
  }

  const nextCodes = entries.map((entry, idx) =>
    idx === matchedIndex ? { ...entry, usedAt: nowIso } : entry
  );
  const remainingCount = nextCodes.filter((c) => c && c.usedAt === null).length;

  return {
    ok: true,
    codeId: entries[matchedIndex].id,
    updatedJson: JSON.stringify({
      v: 1,
      acknowledgedAt: parsed.acknowledgedAt ?? nowIso,
      codes: nextCodes,
    }),
    remainingCount,
  };
}

/**
 * Signs an opaque pre-session MFA token (`challenge` or `enroll`) bound to `(purpose, userId, tokenVersion)`.
 * Never embeds the user ID or secret inside the token; D1 stores the SHA-256 of `tokenId`.
 */
export async function issueSignedMfaToken(
  { purpose, userId, tokenVersion, ttlSeconds },
  mfaKey
) {
  const { challengeMacKey } = await deriveSubkeys(mfaKey);
  const tokenId = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(24)));
  const expiresMs = Date.now() + ttlSeconds * 1000;
  const expiresAt = new Date(expiresMs).toISOString();

  const message = `${tokenId}|${purpose}|${userId}|${tokenVersion}|${expiresMs}`;
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", challengeMacKey, encoder.encode(message))
  );
  const sig = bytesToBase64Url(sigBytes);
  const tokenIdHash = await sha256Hex(tokenId);

  return {
    token: `${tokenId}.${expiresMs}.${sig}`,
    tokenIdHash,
    expiresAt,
  };
}

export async function verifySignedMfaToken(
  rawToken,
  { expectedPurpose, userId, tokenVersion, nowMs = Date.now() },
  mfaKey
) {
  if (typeof rawToken !== "string" || !userId || !isMfaKeyValid(mfaKey)) {
    return { ok: false };
  }
  const parts = rawToken.trim().split(".");
  if (parts.length !== 3) {
    return { ok: false };
  }
  const [tokenId, expiresMsStr, sig] = parts;
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(tokenId) || !/^\d+$/.test(expiresMsStr) || !/^[A-Za-z0-9_-]{32,64}$/.test(sig)) {
    return { ok: false };
  }

  const expiresMs = Number(expiresMsStr);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { ok: false, expired: true };
  }

  const { challengeMacKey } = await deriveSubkeys(mfaKey);
  const message = `${tokenId}|${expectedPurpose}|${userId}|${tokenVersion}|${expiresMsStr}`;
  const expectedSigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", challengeMacKey, encoder.encode(message))
  );
  const expectedSig = bytesToBase64Url(expectedSigBytes);

  if (!(await timingSafeEqualStrings(sig, expectedSig))) {
    return { ok: false };
  }

  const tokenIdHash = await sha256Hex(tokenId);
  return { ok: true, tokenIdHash, expiresAt: new Date(expiresMs).toISOString() };
}
