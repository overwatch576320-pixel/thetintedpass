const DEFAULT_PROD_API_BASE = "https://api.thetintedpass.in";
const REQUEST_TIMEOUT_MS = 8000;

// Strictly in-memory CSRF token tied to the server-side D1 session.
// Never persisted in localStorage, sessionStorage, or JavaScript-readable cookies.
let inMemoryCsrfToken = "";

export function getAdminCsrfToken() {
  return inMemoryCsrfToken;
}

export function setAdminCsrfToken(token) {
  inMemoryCsrfToken = typeof token === "string" ? token.trim() : "";
}

export function clearAdminCsrfToken() {
  inMemoryCsrfToken = "";
}

function isLocalhostHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function sanitizeApiBase(rawValue) {
  if (typeof rawValue !== "string") return null;
  const trimmed = rawValue.trim().replace(/\/+$/, "");
  if (!trimmed) return "";

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.origin;
    }
    if (parsed.protocol === "http:" && isLocalhostHost(parsed.hostname)) {
      return parsed.origin;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Resolves the Worker API base URL.
 * - Uses `VITE_API_BASE_URL` when explicitly provided (valid https:// or localhost URL).
 * - On localhost/127.0.0.1 without an explicit override, returns "" so requests use Vite's `/api` proxy.
 * - In deployed browser environments, defaults to `https://api.thetintedpass.in`.
 */
export function getApiBaseUrl() {
  const configured = sanitizeApiBase(import.meta.env.VITE_API_BASE_URL);
  if (configured !== null) {
    return configured;
  }

  if (
    import.meta.env?.DEV ||
    (typeof window !== "undefined" && isLocalhostHost(window.location.hostname))
  ) {
    return "";
  }

  return DEFAULT_PROD_API_BASE;
}

export function clearLegacyClientAuthState() {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("tp_admin_auth");
    }
  } catch {
    // Ignore storage access restrictions
  }
}

async function fetchWithTimeout(url, options = {}, externalSignal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function probePublicWorkerHealth(apiBase, externalSignal) {
  try {
    const res = await fetchWithTimeout(
      `${apiBase}/api/health`,
      {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      },
      externalSignal
    );
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !contentType.includes("application/json")) {
      return false;
    }
    const data = await res.json();
    return Boolean(data?.ok && data?.service === "thetintedpass-api");
  } catch {
    return false;
  }
}

/**
 * Verifies administrator authentication via `GET /api/admin/session` using HttpOnly session cookie.
 */
export async function checkAdminSession({ hadSession = false, signal = null } = {}) {
  const apiBase = getApiBaseUrl();

  let res;
  try {
    res = await fetchWithTimeout(
      `${apiBase}/api/admin/session`,
      {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      },
      signal
    );
  } catch (err) {
    if (signal?.aborted) {
      return { status: "aborted", admin: null, message: "" };
    }

    const isTimeout = err?.name === "AbortError";
    if (isTimeout) {
      return {
        status: "network_error",
        admin: null,
        message: "The authentication request timed out. Please check your connection and retry.",
      };
    }

    const apiReachable = await probePublicWorkerHealth(apiBase, signal);
    if (!apiReachable) {
      return {
        status: "network_error",
        admin: null,
        message:
          "Unable to reach the authentication service. The backend API may be offline or unreachable.",
      };
    }

    return {
      status: "network_error",
      admin: null,
      message: "Unable to verify administrator session due to a network or cross-origin error.",
    };
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const isJson = contentType.includes("application/json");
  const data = isJson ? await res.json().catch(() => null) : null;

  if (res.status === 401) {
    clearAdminCsrfToken();
    return {
      status: hadSession ? "expired" : "unauthenticated",
      admin: null,
      message: hadSession
        ? "Your administrator session has expired. Sign in again to continue."
        : "",
    };
  }

  if (res.status === 403) {
    clearAdminCsrfToken();
    return {
      status: "unauthorized",
      admin: null,
      message: data?.error || "Administrator access is restricted for this request.",
    };
  }

  if (res.status >= 500) {
    clearAdminCsrfToken();
    return {
      status: "network_error",
      admin: null,
      message:
        res.status === 503
          ? "Administrator authentication is not configured on the backend service yet."
          : "The administrator authentication service is temporarily unavailable.",
    };
  }

  if (res.ok && isJson && data?.ok === true && data?.authenticated === true && data?.role === "admin" && data?.admin?.email) {
    setAdminCsrfToken(data.csrfToken || "");
    return {
      status: "authenticated",
      admin: {
        email: data.admin.email,
        name: data.admin.name || null,
        recoveryCodesAcknowledged:
          typeof data.recoveryCodesAcknowledged === "boolean"
            ? data.recoveryCodesAcknowledged
            : true,
      },
      message: "",
    };
  }

  clearAdminCsrfToken();
  return {
    status: "network_error",
    admin: null,
    message: "Received an unexpected response from the authentication service.",
  };
}

/**
 * Step 1 of authentication: verifies email + password via `POST /api/admin/auth/login`.
 * Never establishes a session by password alone; returns either `mfa_challenge_required`
 * or `mfa_enrollment_required`.
 */
export async function loginAdmin({ email, password, signal = null }) {
  const apiBase = getApiBaseUrl();
  clearAdminCsrfToken();

  let res;
  try {
    res = await fetchWithTimeout(
      `${apiBase}/api/admin/auth/login`,
      {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          email: typeof email === "string" ? email.trim() : "",
          password: typeof password === "string" ? password : "",
        }),
      },
      signal
    );
  } catch (err) {
    if (signal?.aborted) {
      return { ok: false, status: "aborted", admin: null, message: "" };
    }
    const isTimeout = err?.name === "AbortError";
    return {
      ok: false,
      status: "network_error",
      admin: null,
      message: isTimeout
        ? "Sign-in request timed out. Please check your connection and try again."
        : "Unable to reach the authentication service. Please check that the Worker backend is running.",
    };
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const data = contentType.includes("application/json") ? await res.json().catch(() => null) : null;

  if (res.ok && data?.ok === true && data?.mfaRequired === true) {
    if (data.mfaEnrollmentRequired === true && data.enrollmentToken) {
      return {
        ok: true,
        status: "mfa_enrollment_required",
        enrollmentToken: data.enrollmentToken,
        bootstrapRequired: Boolean(data.bootstrapRequired ?? true),
        expiresAt: data.expiresAt || null,
        admin: null,
        message: "",
      };
    }

    if (data.challengeToken) {
      return {
        ok: true,
        status: "mfa_challenge_required",
        challengeToken: data.challengeToken,
        expiresAt: data.expiresAt || null,
        admin: null,
        message: "",
      };
    }
  }

  if (res.status === 429) {
    const retryHeader = Number(res.headers.get("Retry-After") || 0);
    return {
      ok: false,
      status: "rate_limited",
      retryAfterSeconds: Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 60,
      admin: null,
      message:
        data?.error ||
        "Too many sign-in attempts. Please wait a few minutes before trying again.",
    };
  }

  if (res.status === 503 || res.status >= 500) {
    return {
      ok: false,
      status: "network_error",
      admin: null,
      message:
        res.status === 503
          ? "Administrator authentication credentials are not configured on the backend."
          : "Authentication service error. Please try again shortly.",
    };
  }

  return {
    ok: false,
    status: "invalid_credentials",
    admin: null,
    message: data?.error || "Invalid email or password.",
  };
}

/**
 * Step 2A (enrolled admin): verifies TOTP or single-use recovery code against a pre-auth challenge.
 */
export async function verifyAdminMfaChallenge({ challengeToken, code, signal = null }) {
  const apiBase = getApiBaseUrl();
  clearAdminCsrfToken();

  let res;
  try {
    res = await fetchWithTimeout(
      `${apiBase}/api/admin/auth/mfa/verify`,
      {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          challengeToken,
          code: typeof code === "string" ? code.trim() : "",
        }),
      },
      signal
    );
  } catch (err) {
    if (signal?.aborted) {
      return { ok: false, status: "aborted", admin: null, message: "" };
    }
    return {
      ok: false,
      status: "network_error",
      admin: null,
      message:
        err?.name === "AbortError"
          ? "Verification timed out. Please try again."
          : "Unable to reach the verification service.",
    };
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const data = contentType.includes("application/json") ? await res.json().catch(() => null) : null;

  if (res.ok && data?.ok === true && data?.authenticated === true && data?.admin?.email) {
    setAdminCsrfToken(data.csrfToken || "");
    return {
      ok: true,
      status: "authenticated",
      admin: {
        email: data.admin.email,
        name: data.admin.name || null,
      },
      recoveryCodeUsed: Boolean(data.recoveryCodeUsed),
      recoveryCodesRemaining:
        typeof data.recoveryCodesRemaining === "number" ? data.recoveryCodesRemaining : null,
      message: "",
    };
  }

  if (res.status === 429) {
    return {
      ok: false,
      status: "rate_limited",
      admin: null,
      message: data?.error || "Too many verification attempts. Please wait before trying again.",
    };
  }

  if (res.status >= 500) {
    return {
      ok: false,
      status: "network_error",
      admin: null,
      message: data?.error || "Verification service error.",
    };
  }

  const errMsg = data?.error || "Invalid verification code.";
  const challengeInvalid = /expired|maximum attempts|already been consumed|restart/i.test(errMsg);
  return {
    ok: false,
    status: challengeInvalid ? "challenge_expired" : "invalid_code",
    admin: null,
    message: errMsg,
  };
}

/**
 * Step 2B-1 (first-time setup): requests an authenticator setup QR & manual key for a pending enrollment token
 * authorized by the one-time server MFA_BOOTSTRAP_CODE.
 */
export async function startAdminMfaEnrollment({
  enrollmentToken,
  bootstrapCode,
  regenerate = false,
  signal = null,
}) {
  const apiBase = getApiBaseUrl();
  let res;
  try {
    res = await fetchWithTimeout(
      `${apiBase}/api/admin/auth/mfa/enroll/start`,
      {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          enrollmentToken,
          bootstrapCode: typeof bootstrapCode === "string" ? bootstrapCode.trim() : "",
          regenerate: Boolean(regenerate),
        }),
      },
      signal
    );
  } catch (err) {
    if (signal?.aborted) return { ok: false, status: "aborted", message: "" };
    return {
      ok: false,
      status: "network_error",
      message: "Unable to initialize authenticator setup. Check your connection and retry.",
    };
  }

  const data = await res.json().catch(() => null);
  if (res.ok && data?.ok === true && data?.qrSvg && data?.manualEntryKey) {
    return {
      ok: true,
      issuer: data.issuer || "The Tinted Pass",
      accountName: data.accountName || "",
      manualEntryKey: data.manualEntryKey,
      qrSvg: data.qrSvg,
      expiresAt: data.expiresAt || null,
    };
  }

  const errMsg = data?.error || "Unable to initialize authenticator setup.";
  const isChallengeExpired = /enrollment session expired|invalid enrollment session/i.test(errMsg);
  return {
    ok: false,
    status: res.status === 429 ? "rate_limited" : isChallengeExpired ? "challenge_expired" : "error",
    message: errMsg,
  };
}

/**
 * Step 2B-2 (first-time setup): verifies initial 6-digit TOTP code + bootstrap code
 * before enabling MFA, consuming bootstrap authorization, and creating a session.
 */
export async function completeAdminMfaEnrollment({
  enrollmentToken,
  bootstrapCode,
  code,
  signal = null,
}) {
  const apiBase = getApiBaseUrl();
  clearAdminCsrfToken();

  let res;
  try {
    res = await fetchWithTimeout(
      `${apiBase}/api/admin/auth/mfa/enroll/verify`,
      {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          enrollmentToken,
          bootstrapCode: typeof bootstrapCode === "string" ? bootstrapCode.trim() : "",
          code: typeof code === "string" ? code.trim() : "",
        }),
      },
      signal
    );
  } catch (err) {
    if (signal?.aborted) return { ok: false, status: "aborted", admin: null, message: "" };
    return {
      ok: false,
      status: "network_error",
      admin: null,
      message: "Unable to verify authenticator code. Check your connection and retry.",
    };
  }

  const data = await res.json().catch(() => null);
  if (res.ok && data?.ok === true && data?.authenticated === true && data?.admin?.email) {
    setAdminCsrfToken(data.csrfToken || "");
    return {
      ok: true,
      status: "authenticated",
      admin: {
        email: data.admin.email,
        name: data.admin.name || null,
        recoveryCodesAcknowledged: Boolean(data.recoveryCodesAcknowledged),
      },
      recoveryCodes: Array.isArray(data.recoveryCodes) ? data.recoveryCodes : [],
      recoveryCodesRemaining:
        typeof data.recoveryCodesRemaining === "number" ? data.recoveryCodesRemaining : 0,
      message: "",
    };
  }

  const errMsg = data?.error || "Invalid verification code.";
  const challengeInvalid = /expired|reached max attempts|already been consumed|conflict/i.test(errMsg);
  return {
    ok: false,
    status: res.status === 429 ? "rate_limited" : challengeInvalid ? "challenge_expired" : "invalid_code",
    admin: null,
    message: errMsg,
  };
}

export async function acknowledgeAdminRecoveryCodes() {
  const apiBase = getApiBaseUrl();
  const csrf = getAdminCsrfToken();
  try {
    const res = await fetchWithTimeout(`${apiBase}/api/admin/mfa/recovery-codes/acknowledge`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function resyncAdminCsrfToken() {
  const res = await checkAdminSession({ hadSession: true });
  return res.status === "authenticated";
}

export async function fetchAdminMfaStatus() {
  const apiBase = getApiBaseUrl();
  const res = await fetchWithTimeout(`${apiBase}/api/admin/mfa/status`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `Failed to load MFA status (${res.status})`);
  }
  return data;
}

export async function regenerateAdminRecoveryCodes({ currentPassword, code }) {
  const apiBase = getApiBaseUrl();
  const csrf = getAdminCsrfToken();
  const res = await fetchWithTimeout(`${apiBase}/api/admin/mfa/recovery-codes/regenerate`, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    body: JSON.stringify({ currentPassword, code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    if (res.status === 403 && data?.error && /CSRF/i.test(data.error)) {
      await resyncAdminCsrfToken().catch(() => false);
      throw new Error("Your security token was refreshed in another tab. Please click Generate 10 New Codes again.");
    }
    throw new Error(data?.error || `Failed to regenerate recovery codes (${res.status})`);
  }
  return data;
}

export async function disableAdminMfa({ currentPassword, code }) {
  const apiBase = getApiBaseUrl();
  const csrf = getAdminCsrfToken();
  const res = await fetchWithTimeout(`${apiBase}/api/admin/mfa/disable`, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    body: JSON.stringify({ currentPassword, code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    if (res.status === 403 && data?.error && /CSRF/i.test(data.error)) {
      await resyncAdminCsrfToken().catch(() => false);
      throw new Error("Your security token was refreshed in another tab. Please submit again.");
    }
    throw new Error(data?.error || `Failed to disable MFA (${res.status})`);
  }
  clearAdminCsrfToken();
  return data;
}

/**
 * Terminates the server-side D1 session via `POST /api/admin/auth/logout` and clears in-memory CSRF token.
 */
export async function logoutAdmin() {
  const apiBase = getApiBaseUrl();
  const csrf = getAdminCsrfToken();
  clearAdminCsrfToken();

  try {
    await fetchWithTimeout(`${apiBase}/api/admin/auth/logout`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      },
    });
  } catch {
    // Best-effort network call; in-memory state is already cleared
  }
}
