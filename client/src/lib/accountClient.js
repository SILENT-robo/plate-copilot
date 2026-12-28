export class AccountError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "AccountError";
    this.code = code || "ACCOUNT_ERROR";
    this.status = status;
  }
}

async function requestJson(url, { method = "GET", body, signal, fetchImpl = globalThis.fetch } = {}) {
  const headers = {};
  const init = {
    method,
    credentials: "same-origin",
    headers,
    signal
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new AccountError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again.",
      0
    );
  }

  if (!response.ok) {
    let errorBody = null;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = null;
    }
    const code = errorBody?.error?.code || (response.status === 401 ? "UNAUTHORIZED" : "SERVER_ERROR");
    const message =
      errorBody?.error?.message || "Could not reach your account right now. Please try again.";
    throw new AccountError(code, message, response.status);
  }

  if (response.status === 204) {
    return null;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (data?.error) {
    throw new AccountError(data.error.code, data.error.message, response.status);
  }

  return data;
}

/**
 * Check current authenticated account session.
 */
export async function fetchMe({ signal, fetchImpl } = {}) {
  return requestJson("/api/auth/me", { method: "GET", signal, fetchImpl });
}

/**
 * Create a new synced account and establish session cookie.
 */
export async function signupAccount({ email, password, displayName, signal, fetchImpl } = {}) {
  return requestJson("/api/auth/signup", {
    method: "POST",
    body: { email, password, displayName },
    signal,
    fetchImpl
  });
}

/**
 * Sign in to an existing account and establish session cookie.
 */
export async function loginAccount({ email, password, signal, fetchImpl } = {}) {
  return requestJson("/api/auth/login", {
    method: "POST",
    body: { email, password },
    signal,
    fetchImpl
  });
}

/**
 * Log out and clear the session cookie.
 */
export async function logoutAccount({ signal, fetchImpl } = {}) {
  return requestJson("/api/auth/logout", {
    method: "POST",
    signal,
    fetchImpl
  });
}

/**
 * Fetch the signed-in account's stored app state.
 */
export async function fetchAccountState({ signal, fetchImpl } = {}) {
  return requestJson("/api/account/state", {
    method: "GET",
    signal,
    fetchImpl
  });
}

/**
 * Save the signed-in account's app state.
 */
export async function saveAccountState(state, { signal, fetchImpl } = {}) {
  return requestJson("/api/account/state", {
    method: "PUT",
    body: { state },
    signal,
    fetchImpl
  });
}

/**
 * Delete the signed-in account's backed-up app state.
 */
export async function deleteAccountState({ signal, fetchImpl } = {}) {
  return requestJson("/api/account/state", {
    method: "DELETE",
    signal,
    fetchImpl
  });
}
