import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, isRetryable, readJson, retryDelay } from "./api.ts";

test("readJson: a plain-text 500 becomes a friendly retryable error, never a JSON parse error", async () => {
  const res = new Response("Internal Server Error", { status: 500, headers: { "content-type": "text/plain" } });
  await assert.rejects(readJson(res, "live rates"), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.message, "Couldn't load live rates (server error 500).");
    assert.doesNotMatch(e.message, /Unexpected token|JSON/);
    assert.equal(isRetryable(e), true);
    return true;
  });
});

test("readJson: route errors keep their message; 200 with non-JSON is caught; good JSON passes", async () => {
  await assert.rejects(readJson(new Response('{"error":"Unknown currency"}', { status: 400 })), (e: unknown) => {
    assert.equal((e as Error).message, "Unknown currency");
    assert.equal(isRetryable(e), false); // a bad request won't fix itself
    return true;
  });
  await assert.rejects(readJson(new Response("<html>proxy</html>", { status: 200 }), "the ticker"), /unexpected reply/);
  assert.deepEqual(await readJson(new Response('{"history":[[1,2]]}', { status: 200 })), { history: [[1, 2]] });
  assert.equal(isRetryable(new TypeError("Failed to fetch")), true); // network down
  assert.equal(isRetryable(new ApiError("slow down", 429)), true);
});

test("retry delays back off, then settle at 30 s", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(retryDelay), [2000, 5000, 10000, 20000, 30000, 30000]);
});
