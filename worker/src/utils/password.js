const encoder = new TextEncoder();

export const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_KEY_BYTES = 32;

// Fixed pre-computed dummy PBKDF2 parameters for constant-work timing-safe resistance
// when the supplied email does not match ADMIN_EMAIL or credentials are incomplete.
const DUMMY_SALT = new Uint8Array([
  0x54, 0x50, 0x2d, 0x41, 0x75, 0x74, 0x68, 0x2d,
  0x44, 0x75, 0x6d, 0x6d, 0x79, 0x2d, 0x53, 0x31,
]);
const DUMMY_DIGEST = new Uint8Array(DERIVED_KEY_BYTES);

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

export function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function timingSafeEqualStrings(a, b) {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(a ?? ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(b ?? ""))),
  ]);
  return timingSafeEqualBytes(new Uint8Array(hashA), new Uint8Array(hashB));
}

async function hmacSha256Raw(secret, dataBytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, dataBytes);
  return new Uint8Array(sig);
}

async function derivePbkdf2Sha256(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBytes,
      iterations,
    },
    baseKey,
    DERIVED_KEY_BYTES * 8
  );
  return new Uint8Array(bits);
}

/**
 * Generates a salted Web Crypto PBKDF2-HMAC-SHA256 credential hash string.
 * Supports optional server-side `pepper` (`pbkdf2-sha256-pepper-v1`) or standalone
 * Worker-secret `pbkdf2-sha256` format.
 */
export async function hashPassword(password, { iterations = PBKDF2_ITERATIONS, pepper = "" } = {}) {
  if (typeof password !== "string" || password.length < 8 || password.length > 256) {
    throw new Error("Password must be between 8 and 256 characters.");
  }
  const safeIters = Math.max(PBKDF2_ITERATIONS, Math.floor(Number(iterations) || PBKDF2_ITERATIONS));
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  let derived = await derivePbkdf2Sha256(password, salt, safeIters);

  const cleanPepper = typeof pepper === "string" ? pepper.trim() : "";
  const algo = cleanPepper ? "pbkdf2-sha256-pepper-v1" : "pbkdf2-sha256";
  if (cleanPepper) {
    derived = await hmacSha256Raw(cleanPepper, derived);
  }

  return `$${algo}$i=${safeIters}$${bytesToBase64Url(salt)}$${bytesToBase64Url(derived)}`;
}

/**
 * Parses a PHC-formatted PBKDF2 hash string:
 * `$pbkdf2-sha256$i=100000$<saltB64Url>$<hashB64Url>`
 * or `$pbkdf2-sha256-pepper-v1$i=100000$<saltB64Url>$<hashB64Url>`.
 */
export function parsePasswordHash(encoded) {
  if (typeof encoded !== "string") return null;
  const trimmed = encoded.trim();
  const parts = trimmed.split("$");
  // Leading "$" creates empty parts[0]
  if (parts.length !== 5 || parts[0] !== "") return null;

  const [, algo, paramPart, saltPart, digestPart] = parts;
  if (algo !== "pbkdf2-sha256" && algo !== "pbkdf2-sha256-pepper-v1") {
    return null;
  }

  const iterMatch = /^i=(\d+)$/.exec(paramPart);
  if (!iterMatch) return null;
  const iterations = Number(iterMatch[1]);
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 100_000) {
    // Cloudflare Workers Web Crypto enforces 100,000 PBKDF2 iterations cap.
    return null;
  }

  const salt = base64UrlToBytes(saltPart);
  const digest = base64UrlToBytes(digestPart);
  if (!salt || salt.length < 16 || !digest || digest.length !== DERIVED_KEY_BYTES) {
    return null;
  }

  return {
    algo,
    iterations,
    salt,
    saltText: saltPart,
    digest,
    digestText: digestPart,
  };
}

/**
 * Performs dummy constant-work PBKDF2 derivation so rejected unknown emails
 * take comparable CPU work to real password verifications.
 */
export async function runDummyPasswordWork(password = "") {
  const derived = await derivePbkdf2Sha256(String(password || "dummy"), DUMMY_SALT, PBKDF2_ITERATIONS);
  return timingSafeEqualBytes(derived, DUMMY_DIGEST) && false;
}

/**
 * Verifies a plaintext login password against a parsed PHC hash string.
 */
export async function verifyPasswordHash(password, encodedHash, { pepper = "" } = {}) {
  const parsed = parsePasswordHash(encodedHash);
  if (!parsed || typeof password !== "string" || !password || password.length > 256) {
    await runDummyPasswordWork(password);
    return false;
  }

  let candidate = await derivePbkdf2Sha256(password, parsed.salt, parsed.iterations);
  if (parsed.algo === "pbkdf2-sha256-pepper-v1") {
    const cleanPepper = typeof pepper === "string" ? pepper.trim() : "";
    if (!cleanPepper) {
      return false;
    }
    candidate = await hmacSha256Raw(cleanPepper, candidate);
  }

  return timingSafeEqualBytes(candidate, parsed.digest);
}
