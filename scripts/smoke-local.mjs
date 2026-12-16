import assert from "node:assert/strict";

const origin = "http://127.0.0.1:" + (process.env.PORT || "8787");
const page = await fetch(origin);
assert.equal(page.status, 200);
assert.match(await page.text(), /BuildTrace/);

const start = await fetch(origin + "/api/history");
assert.deepEqual(await start.json(), { messages: [] });
const cookie = start.headers.get("set-cookie").split(";")[0];

async function api(path, method, message) {
  const res = await fetch(origin + path, {
    method,
    headers: { cookie, origin, "Content-Type": "application/json" },
    body: message && JSON.stringify({ message }),
  });
  const data = await res.json();
  assert.equal(res.status, 200, data.error);
  return data;
}

const log =
  "npm ci\nnpm ERR! code EUSAGE\nnpm ERR! Missing: lodash@4.17.21 from lock file\nProcess completed with exit code 1.";
const followUp = "Which package was mentioned in the missing dependency error?";
try {
  const first = await api("/api/chat", "POST", log);
  assert.ok(first.reply?.trim());
  console.log(first.reply);
  const second = await api("/api/chat", "POST", followUp);
  console.log(second.reply);
  assert.match(second.reply, /lodash/i);
  assert.deepEqual(await api("/api/history", "GET"), {
    messages: [
      { role: "user", content: log },
      { role: "assistant", content: first.reply },
      { role: "user", content: followUp },
      { role: "assistant", content: second.reply },
    ],
  });
} finally {
  await api("/api/history", "DELETE");
  assert.deepEqual(await api("/api/history", "GET"), { messages: [] });
}
console.log("Local smoke test passed.");
