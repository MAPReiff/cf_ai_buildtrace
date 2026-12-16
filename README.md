# BuildTrace

**[Try the live demo](https://buildtrace.mapr323.workers.dev/)** · Click a sample failure, then **Analyze log**. No sign-in required.

Paste a short, sanitized CI failure into BuildTrace. It asks a model for a line of evidence, a likely cause, a minimal fix and a way to verify it. Ask a follow-up in the same browser session to keep the relevant context. The application has no shell, repository access or CI credentials.

## Quickstart with local inference

Use Node.js 22.19+ and npm. The complete app needs the frontend's `public/` directory alongside `src/`. The automated Worker tests run independently of those assets.

1. Run `npm ci` and `cp .dev.vars.example .dev.vars`.
2. Start a trusted local, OpenAI-compatible chat server with an instruction-tuned model. Set **both** values in the ignored `.dev.vars` to match the running server. For example, a llama.cpp server listening on loopback with the alias `qwen2.5-coder` uses the following settings.

   ```dotenv
   LOCAL_AI_URL=http://127.0.0.1:8080/v1/chat/completions
   LOCAL_MODEL=qwen2.5-coder
   ```

3. Run `npm run dev` and open [localhost:8787](http://localhost:8787). Keep the same hostname for the entire session. If your browser drops secure cookies on loopback, use `npm run dev -- --local-protocol https` and open the HTTPS URL.
4. With the default HTTP server still running, run `npm run test:local` in another terminal. This checks the page, submits a synthetic failure, asks the model to recall a package, checks both turns and clears its own session. Set `PORT` if you changed Wrangler's port. A small model can fail the recall check even when the transport works.

`npm run dev` selects [wrangler.local.jsonc](wrangler.local.jsonc), which omits the AI binding. The Worker passes the **full** URL to fetch without appending a path. The server must accept non-streaming chat requests and return `choices[0].message.content`. Only server configuration selects the endpoint and model. There is no automatic cloud fallback. Keep the endpoint local for offline inference. A 502 can mean missing settings, an unreachable server, a context window that is too small, a timeout or an invalid response.

## Demo

Paste this synthetic excerpt.

```text
npm ci
npm ERR! code EUSAGE
npm ERR! Missing: lodash@4.17.21 from lock file
Process completed with exit code 1.
```

A useful diagnosis quotes the missing-entry line and suggests that the manifest and lockfile might disagree. Check the intended dependency changes and npm version first. If the manifest is correct, update the lockfile with the project's npm version, review its diff and rerun `npm ci` in a clean checkout. The excerpt alone cannot establish whether lodash is a direct dependency.

Ask “Which package was missing, and what should I check before editing anything?” Reload to confirm the conversation persists. Clear it, reload again and verify the conversation is empty.

## Architecture and API

Cloudflare [static assets](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) serve the files in `public/`. Requests to `/api` and `/api/*` go to the TypeScript Worker first. [The router](src/index.ts) checks browser origin headers, validates and redacts input, and uses a 256-bit random session ID to select one [SQLite Durable Object](src/session.ts).

| Request | Success body |
| --- | --- |
| `POST /api/chat` with `Content-Type: application/json` and `{"message":"..."}` | `{"reply":"..."}` |
| `GET /api/history` | `{"messages":[{"role":"user","content":"..."},{"role":"assistant","content":"..."}]}` |
| `DELETE /api/history` | `{"messages":[]}` |

Clients should get history first and retain the cookie. API responses use `Cache-Control: no-store`. Errors return `{"error":"..."}`. Invalid input uses 400, 413 or 415. Origin failures use 403, unknown paths 404, unsupported methods 405, overlapping writes 409, rate limits 429, inference failures 502 and unavailable sessions 503.

The object allows one chat at a time. While inference is pending, history reads see committed pairs and competing sends or clears get 409. Successful turns are written as one row, with trimming in the same SQLite transaction. Failed inference leaves no partial conversation. An alarm removes expired rows and reads filter them even if the alarm is late.

[The model adapter](src/model.ts) uses [Llama 3.3 70B Instruct on Workers AI](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) whenever the AI binding is present. The system instructions are separate from user messages. Logs are untrusted data. There are no model tools or command execution paths.

## Limits and safety

| Resource | Limit |
| --- | --- |
| Request | 32 KiB of JSON, including escaping. Up to 12,000 UTF-16 code units per message before and after redaction. |
| Conversation | Newest six completed pairs. Each expires 24 hours after it was written. Clearing removes all pairs immediately. |
| Inference | Up to 24,000 UTF-16 code units of conversation including the new message, dropping the oldest pairs first. The system prompt is separate. |
| Answer | 640 requested output tokens, 4,000 UTF-16 code units returned at most, 60-second cancellation signal. |
| Chat attempts | 10 per rolling minute per session including model failures. Clearing history preserves this limit. An additional [edge limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) targets 30 per minute per client IP and Cloudflare location, approximately. |

- **Use sanitized excerpts only.** [Redaction](src/redact.ts) covers common credential assignments, authorization and cookie headers, private keys, URL credentials and several provider token formats. It runs before inference on input and before storing or returning replies. It can miss encoded, split or unfamiliar values. Remove personal data, private source, secrets and internal identifiers yourself.
- **Review model advice.** System instructions forbid bypass shortcuts such as `--force`, `--legacy-peer-deps`, `--no-verify`, deleting lockfiles, skipping hooks or disabling checks, but models can still follow malicious log text, invent context or recommend unsafe changes. Verify the quoted line, inspect the applicable files and review any proposed command before running it. Never give a model secrets. The app does not execute its answers.
- **Protect the session.** The host-only `__Host-buildtrace` cookie uses `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/`. Possession grants access to the conversation. There is no user authentication. Browser requests with conflicting origin or fetch metadata are rejected. Clients without those headers can still call the API. Restrict access before exposing a private instance.
- **Know where data goes.** Production sends redacted context to Workers AI. Local inference sends it to the configured server. Check provider and server logging policies. Deleting app history cannot retract a model request. Local Wrangler state lives under ignored `.wrangler/`.

## Tests and deployment

```sh
npm ci
npm test
npm run typecheck
npx wrangler deploy --dry-run
```

The automated suite uses Node's test runner, Miniflare, real SQLite Durable Objects and controlled model responses. It needs no Cloudflare login or model. Use `npm run test:local` separately for live local inference. See [UI tests](ui-test/README.md) for browser coverage.

For an intentional deployment, review [wrangler.jsonc](wrangler.jsonc), the Worker name, rate-limit namespace and account quotas. Authenticate with `npx wrangler login`, then run `npx wrangler deploy` from the complete checkout. The production configuration includes the AI binding and the initial SQLite class migration. Keep the local configuration and `.dev.vars` out of deployments.

[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) includes 100,000 daily requests on Free. Paid starts at US$5 per account per month. [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) have separate request, duration and SQLite allowances. [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) includes 10,000 neurons per day. Additional usage requires Paid and costs US$0.011 per 1,000 neurons at the published rate. Follow-ups resend context and can cost more than short initial requests. Check current rates and monitor usage. Rate limits do not guarantee a spending cap.

See [the Worker prompt and authorship record](PROMPTS.md) and [the UI prompt record](UI-PROMPT.md).
