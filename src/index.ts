import { redact } from "./redact";
import type { ModelEnv } from "./model";
import { ChatSession } from "./session";
export { ChatSession };

interface Env extends ModelEnv {
  CHAT_LIMIT: RateLimit;
  SESSIONS: DurableObjectNamespace<ChatSession>;
}

const MAX_MESSAGE = 12_000;

async function readBody(request: Request) {
  const max = 32 * 1024;
  if (Number(request.headers.get("Content-Length")) > max) return "oversize";
  if (!request.body) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let bytes = 0;
  let json = "";
  for await (const chunk of request.body) {
    bytes += chunk.byteLength;
    if (bytes > max) return "oversize";
    json += decoder.decode(chunk, { stream: true });
  }
  const data: unknown = JSON.parse(json + decoder.decode());
  if (!data || typeof data !== "object" || !("message" in data) || typeof data.message !== "string")
    return null;
  if (data.message.length > MAX_MESSAGE) return "oversize";
  if (!data.message.trim()) return null;
  const message = redact(data.message);
  return message.length > MAX_MESSAGE ? "oversize" : { message };
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const site = request.headers.get("Sec-Fetch-Site");
    const headers = new Headers({ "Cache-Control": "no-store" });
    const error = (status: number, error: string) =>
      Response.json(
        { error },
        {
          status,
          headers,
        },
      );
    if (
      (origin !== null && origin !== url.origin) ||
      (site !== null && site !== "same-origin" && site !== "none")
    ) {
      return error(403, "Cross-origin request denied.");
    }
    const chat = url.pathname === "/api/chat";
    if (!chat && url.pathname !== "/api/history") return error(404, "Unknown route.");
    if (chat ? request.method !== "POST" : !["GET", "DELETE"].includes(request.method)) {
      return error(405, "Method not allowed.");
    }
    let message = "";
    if (chat) {
      if (
        request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
        "application/json"
      ) {
        return error(415, "Expected application/json.");
      }
      const data = await readBody(request).catch(() => null);
      if (data === "oversize") return error(413, "Send a smaller log excerpt.");
      if (!data) {
        return error(400, "Provide a non-empty message.");
      }
      message = data.message;
    }
    const existing = request.headers
      .get("cookie")
      ?.match(/(?:^|;\s*)__Host-buildtrace=([a-f0-9]{64})(?:;|$)/)?.[1];
    const id =
      existing ??
      Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    if (!existing)
      headers.set(
        "Set-Cookie",
        `__Host-buildtrace=${id}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      );
    const conflict = () => error(409, "Wait for the current reply before trying again.");
    try {
      const session = env.SESSIONS.getByName(id);
      if (chat) {
        const key = request.headers.get("CF-Connecting-IP") ?? "local";
        if (!(await env.CHAT_LIMIT.limit({ key })).success) {
          return error(429, "Too many attempts. Wait a minute.");
        }
        const result = await session.chat(message);
        if (result.status === 409) return conflict();
        if (result.status === 429) return error(429, "Too many attempts. Wait a minute.");
        if (result.status === 502) return error(502, "Could not get a diagnosis. Try again later.");
        return Response.json({ reply: result.reply }, { headers });
      }
      if (request.method === "DELETE") {
        if (!(await session.clear())) return conflict();
        return Response.json({ messages: [] }, { headers });
      }
      return Response.json({ messages: await session.history() }, { headers });
    } catch {
      return error(503, "Session unavailable. Try again later.");
    }
  },
} satisfies ExportedHandler<Env>;
