import test from "node:test";
import assert from "node:assert/strict";
import { createIdempotentAction, postWithIdempotency } from "../../lib/finance/idempotent-post.js";

// Replaces fetch with a queue of outcomes and records the key each call sent.
function fakeFetch(outcomes) {
  const keys = [];
  globalThis.fetch = async (url, init) => {
    keys.push(init.headers["X-Idempotency-Key"]);
    const next = outcomes.shift();
    if (next instanceof Error) throw next;
    return { status: next, ok: next < 300 };
  };
  return keys;
}

const pay = { invoiceId: "bill-1", paymentMethod: "cash", amount: 100 };

test("same details reuse the key until the server answers; changed details get a new key", () => {
  const action = createIdempotentAction();
  const first = action.keyFor(pay);
  assert.equal(action.keyFor({ ...pay }), first);
  assert.notEqual(action.keyFor({ ...pay, amount: 150 }), first);
});

test("a lost response keeps the key, so pressing again is recognised by the server", async () => {
  const action = createIdempotentAction();
  const keys = fakeFetch([new TypeError("Failed to fetch"), 200]);
  await assert.rejects(postWithIdempotency(action, "/api/finance/payments", pay, "t"));
  const res = await postWithIdempotency(action, "/api/finance/payments", pay, "t");
  assert.equal(res.status, 200);
  assert.equal(keys[0], keys[1]);
});

test("5xx and 429 keep the key; success and validation errors settle it", async () => {
  const action = createIdempotentAction();
  const keys = fakeFetch([500, 429, 200, 400, 201]);
  for (let i = 0; i < 5; i++) await postWithIdempotency(action, "/x", pay, "t");
  // 500 → 429 → 200 share one key; after 200 a new key; after 400 another new key.
  assert.equal(keys[0], keys[1]);
  assert.equal(keys[1], keys[2]);
  assert.notEqual(keys[3], keys[2]);
  assert.notEqual(keys[4], keys[3]);
  assert.equal(new Set(keys).size, 3);
});

test("sends the key header with the JSON body and token", async () => {
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, init };
    return { status: 200 };
  };
  await postWithIdempotency(createIdempotentAction(), "/api/finance/sessions", { registerId: "R1" }, "tok");
  assert.equal(seen.url, "/api/finance/sessions");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers.Authorization, "Bearer tok");
  assert.match(seen.init.headers["X-Idempotency-Key"], /^[0-9a-f-]{36}$/);
  assert.equal(seen.init.body, JSON.stringify({ registerId: "R1" }));
});
