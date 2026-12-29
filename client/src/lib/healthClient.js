/**
 * Free Gemini backup key privacy copy and lightweight /api/health client.
 */

export const FREE_GEMINI_CAMERA_PRIVACY_TEXT =
  "If Google's paid service is down, photos go to its free one, which may use them to improve its products.";

export const FREE_GEMINI_ACCOUNT_PRIVACY_TEXT =
  "If Google's paid service is down, photos, menus and requests can go to Google's free Gemini service, which may use them to improve its products, and people may review them. Don't photograph faces or personal papers.";

/**
 * Fetches server health flags (e.g. backupConfigured, careful).
 * Returns parsed JSON object or null on network/parse error.
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 */
export async function fetchServerHealth({ signal, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") return null;
  try {
    const res = await fetchImpl("/api/health", {
      method: "GET",
      credentials: "same-origin",
      signal
    });
    if (!res?.ok) return null;
    const data = await res.json();
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}
