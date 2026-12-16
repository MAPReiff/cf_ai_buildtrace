import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnose } from "../src/model.ts";
import { redact } from "../src/redact.ts";

test("Workers AI takes precedence over local variables", async () => {
  const AI = {
    async run(name: string, input: { messages: { role: string }[] }) {
      assert.match(name, /^@cf\//);
      assert.equal(input.messages[0]?.role, "system");
      return { response: "Cloud answer" };
    },
  } as unknown as Ai;
  const answer = await diagnose({ AI, LOCAL_AI_URL: "invalid", LOCAL_MODEL: "ignored" }, []);
  assert.equal(answer, "Cloud answer");
});

test("diagnostic instructions protect tracked files and avoid destructive shortcuts", async () => {
  let system = "";
  const AI = {
    async run(_name: string, input: { messages: { content: string }[] }) {
      system = input.messages[0]!.content;
      return { response: "diagnosis" };
    },
  } as unknown as Ai;
  await diagnose({ AI }, []);
  assert.match(system, /never (?:recommend|suggest).*destructive/i);
  assert.match(system, /verify.*before.*edit/i);
  assert.match(system, /lockfile/i);
  for (const forbidden of [
    /--force\b/i,
    /--legacy-peer-deps\b/i,
    /--no-verify\b/i,
    /deleting lockfiles?/i,
    /skipping hooks/i,
    /disabling checks/i,
  ]) {
    assert.match(system, forbidden);
  }
  assert.match(system, /peer[\s\S]*compatible/i);
  assert.match(system, /maintainers/i);
});

test("bounds replies even if the provider ignores the token budget", async () => {
  const AI = { run: async () => ({ response: "a".repeat(5_000) }) } as unknown as Ai;
  const reply = await diagnose({ AI }, []);
  assert.ok(reply.length <= 4_000);
  assert.match(reply, /truncated/);
});

test("Workers AI calls carry a cancellation deadline", async () => {
  const AI = {
    async run(_name: string, _input: unknown, options: { signal?: AbortSignal }) {
      assert.ok(options?.signal instanceof AbortSignal);
      return { response: "ok" };
    },
  } as unknown as Ai;
  await diagnose({ AI }, []);
});
