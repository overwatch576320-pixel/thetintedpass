import { getApiBaseUrl } from "./adminAuth";

const CONTENT_TIMEOUT_MS = 4500;
const ENQUIRY_TIMEOUT_MS = 8000;

function combineSignals(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }
  };
}

/**
 * Fetches published public site content and sketchbook from GET /api/content.
 * Never throws: degrades cleanly so the public site renders bundled defaults offline.
 */
export async function fetchPublishedContent({ signal, cacheMode = "default" } = {}) {
  const requestSignal = combineSignals(signal, CONTENT_TIMEOUT_MS);
  try {
    const response = await fetch(`${getApiBaseUrl()}/api/content`, {
      method: "GET",
      credentials: "omit",
      cache: cacheMode,
      headers: {
        Accept: "application/json"
      },
      signal: requestSignal.signal
    });

    if (!response.ok) {
      return { status: "unavailable" };
    }

    const data = await response.json().catch(() => null);
    if (!data || data.ok !== true) {
      return { status: "unavailable" };
    }

    if (data.initialized === false || (!data.content && !data.sketchbook)) {
      return {
        status: "uninitialized",
        version: typeof data.version === "number" ? data.version : 0,
        updatedAt: data.updatedAt || null
      };
    }

    return {
      status: "ok",
      content: data.content && typeof data.content === "object" ? data.content : null,
      sketchbook: data.sketchbook && typeof data.sketchbook === "object" ? data.sketchbook : null,
      version: typeof data.version === "number" ? data.version : 1,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null
    };
  } catch (error) {
    if (error?.name === "AbortError" && signal?.aborted && !requestSignal.didTimeout()) {
      return { status: "aborted" };
    }
    return { status: "unavailable" };
  } finally {
    requestSignal.cleanup();
  }
}

/**
 * Submits a public enquiry to POST /api/enquiries.
 * Returns normalized result without exposing internal server details.
 */
export async function submitPublicEnquiry(payload, { signal } = {}) {
  const requestSignal = combineSignals(signal, ENQUIRY_TIMEOUT_MS);
  try {
    const response = await fetch(`${getApiBaseUrl()}/api/enquiries`, {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(payload),
      signal: requestSignal.signal
    });

    const data = await response.json().catch(() => null);

    if (response.ok && data?.ok === true) {
      return {
        ok: true,
        id: typeof data.id === "string" ? data.id : null,
        createdAt: typeof data.createdAt === "string" ? data.createdAt : null
      };
    }

    if (response.status === 400) {
      return {
        ok: false,
        status: 400,
        isNetworkError: false,
        error: data?.error || "Please check your name, email address, and message and try again."
      };
    }

    if (response.status === 409) {
      return {
        ok: false,
        status: 409,
        isNetworkError: false,
        error:
          data?.error ||
          "This enquiry was already received a moment ago. Please allow us time to respond, or reach us directly via WhatsApp."
      };
    }

    if (response.status === 429) {
      return {
        ok: false,
        status: 429,
        isNetworkError: false,
        error:
          data?.error ||
          "Too many enquiry submissions in a short period. Please try again in a few minutes or write to us directly."
      };
    }

    return {
      ok: false,
      status: response.status,
      isNetworkError: false,
      error:
        "We could not submit your enquiry right now. Please try again shortly or reach out via email or WhatsApp."
    };
  } catch (error) {
    if (error?.name === "AbortError" && signal?.aborted && !requestSignal.didTimeout()) {
      return { ok: false, status: 0, isNetworkError: false, aborted: true, error: "" };
    }
    return {
      ok: false,
      status: 0,
      isNetworkError: true,
      error:
        requestSignal.didTimeout()
          ? "The enquiry request timed out. Please check your connection and try again, or contact us via WhatsApp."
          : "Unable to reach the enquiry server right now. Please check your connection or reach us directly via email or WhatsApp."
    };
  } finally {
    requestSignal.cleanup();
  }
}
