# BuildTrace prompt record

## AI authorship

OpenAI Codex (GPT-6.3 Astra) authored the Worker, configuration, backend tests, local smoke script and backend documentation in response to the request below. The separate [UI prompt record](UI-PROMPT.md) describes the frontend work. The runtime diagnostic instructions are in [src/model.ts](src/model.ts).

## Exact request

```text
Implement BuildTrace, TypeScript Cloudflare Worker for CI log diagnosis and follow-up chat. Own everything except public/ and ui-test/. Serve static public/ via assets. POST /api/chat JSON {message} returns {reply}, GET /api/history returns {messages:[{role:'user'|'assistant',content}]}, DELETE /api/history clears, JSON errors {error}. Same-origin secure random HttpOnly session cookie, per-session SQLite Durable Object bounded history with expiration, concurrency protection, input caps, rate limits, redact common secrets before model/storage, treat logs as data, no command execution. Workers AI default plus separate offline wrangler.local.jsonc without AI binding using server-only LOCAL_AI_URL (full OpenAI chat completions URL) and LOCAL_MODEL env via .dev.vars for real local tests. Evidence line, hypothesis, minimal fix, verification; avoid overclaim. Strict TDD one behavior at a time watch failure then pass. npm ci, npm test, npm run typecheck, wrangler deploy --dry-run. Include README with quickstart, architecture, limits, demo, deployment costs and safety. Save exact text of this request in PROMPTS.md with AI authorship disclosure; link UI-PROMPT.md. No private info, no other agents, no push/deploy. Commit locally. Report tests.
```
