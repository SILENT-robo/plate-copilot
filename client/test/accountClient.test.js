import test from "node:test";
import assert from "node:assert/strict";
import {
  AccountError,
  deleteAccountState,
  fetchAccountState,
  fetchMe,
  loginAccount,
  logoutAccount,
  saveAccountState,
  signupAccount
} from "../src/lib/accountClient.js";

function makeMockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

test("accountClient sends credentials same-origin on all endpoints", async () => {
  const { fetchImpl, calls } = makeMockFetch(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true })
  }));

  await fetchMe({ fetchImpl });
  await signupAccount({ email: "a@b.com", password: "secret", displayName: "Asha", fetchImpl });
  await loginAccount({ email: "a@b.com", password: "secret", fetchImpl });
  await logoutAccount({ fetchImpl });
  await fetchAccountState({ fetchImpl });
  await saveAccountState({ version: 4, meals: [] }, { fetchImpl });
  await deleteAccountState({ fetchImpl });

  assert.equal(calls.length, 7);
  for (const call of calls) {
    assert.equal(call.init.credentials, "same-origin");
  }

  assert.equal(calls[0].url, "/api/auth/me");
  assert.equal(calls[0].init.method, "GET");

  assert.equal(calls[1].url, "/api/auth/signup");
  assert.equal(calls[1].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    email: "a@b.com",
    password: "secret",
    displayName: "Asha"
  });

  assert.equal(calls[2].url, "/api/auth/login");
  assert.equal(calls[3].url, "/api/auth/logout");
  assert.equal(calls[4].url, "/api/account/state");
  assert.equal(calls[5].url, "/api/account/state");
  assert.equal(calls[5].init.method, "PUT");
  assert.deepEqual(JSON.parse(calls[5].init.body), { state: { version: 4, meals: [] } });
  assert.equal(calls[6].url, "/api/account/state");
  assert.equal(calls[6].init.method, "DELETE");
});

test("accountClient maps HTTP errors and network failures into typed AccountError", async () => {
  const authFailFetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { code: "INVALID_CREDENTIALS", message: "Wrong password." } })
  });

  await assert.rejects(
    () => loginAccount({ email: "a@b.com", password: "bad", fetchImpl: authFailFetch }),
    (err) => {
      assert.ok(err instanceof AccountError);
      assert.equal(err.code, "INVALID_CREDENTIALS");
      assert.equal(err.message, "Wrong password.");
      assert.equal(err.status, 401);
      return true;
    }
  );

  const networkFailFetch = async () => {
    throw new TypeError("Failed to fetch");
  };

  await assert.rejects(
    () => fetchMe({ fetchImpl: networkFailFetch }),
    (err) => {
      assert.ok(err instanceof AccountError);
      assert.equal(err.code, "NETWORK_ERROR");
      assert.equal(err.status, 0);
      return true;
    }
  );
});
