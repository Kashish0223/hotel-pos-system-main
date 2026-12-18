import { v4 as uuidv4 } from "uuid";

// Client side of the finance idempotency contract (server: lib/finance/idempotency.js).
//
// An "action" is one thing staff mean to do once, e.g. "pay ₹500 on this bill".
// If the answer is lost and they press the button again with the same details,
// the same key goes out and the server replays its first result instead of
// recording the payment a second time.

export function createIdempotentAction() {
  let pending = null; // { signature, key } for an attempt whose outcome is unknown

  return {
    keyFor(payload) {
      const signature = JSON.stringify(payload);
      if (!pending || pending.signature !== signature) {
        pending = { signature, key: uuidv4() };
      }
      return pending.key;
    },
    // The server gave a definite answer, so the next press is a new action.
    settle() {
      pending = null;
    },
  };
}

/**
 * POSTs JSON with an X-Idempotency-Key header.
 *
 * - No response (network error) or a 5xx: the outcome is unknown, so the key
 *   is kept and a retry with the same details is recognised by the server.
 * - 429: the first request is still running; keep the key.
 * - Anything else (success or a validation error): the action is settled.
 */
export async function postWithIdempotency(action, url, payload, token) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-Idempotency-Key": action.keyFor(payload),
    },
    body: JSON.stringify(payload),
  });
  if (response.status < 500 && response.status !== 429) action.settle();
  return response;
}
