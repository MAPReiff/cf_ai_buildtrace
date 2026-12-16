import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function config(name: string) {
  return JSON.parse(readFileSync(name, "utf8"));
}

test("production routes API calls ahead of assets and enables Workers AI and SQLite", () => {
  const prod = config("wrangler.jsonc");
  assert.equal(prod.assets.directory, "./public");
  assert.ok(prod.assets.run_worker_first.includes("/api/*"));
  assert.equal(prod.ai.binding, "AI");
  assert.deepEqual(prod.migrations[0].new_sqlite_classes, ["ChatSession"]);
  assert.equal(prod.durable_objects.bindings[0].name, "SESSIONS");
  assert.equal(prod.ratelimits[0].name, "CHAT_LIMIT");
});

test("offline config matches production except for Workers AI", () => {
  const { ai, ...shared } = config("wrangler.jsonc");
  assert.deepEqual(config("wrangler.local.jsonc"), shared);
});
