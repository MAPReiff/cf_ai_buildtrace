# BuildTrace UI Browser Tests

End-to-end browser tests for the `public/` BuildTrace CI log troubleshooting console using Node's built-in test runner (`node:test`), `playwright-core`, and a local in-process fixture HTTP server (`fixture-server.mjs`) that serves `../public` and stubs `/api/history` and `/api/chat` with same-origin cookie sessions.

## Prerequisites

- Node.js 20+ (tested on Node.js 22)
- A Chromium binary (Playwright Chromium cache or system Chromium/Chrome; override with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if needed)

## How to Rerun

```bash
cd ui-test
npm install
npm test
```

If Playwright does not already have a cached Chromium binary on your machine, install Chromium once:

```bash
cd ui-test
npx playwright-core install chromium
npm test
```

## What Is Covered

- Semantic shell, original inline SVG pipeline mark, light workspace + dark log editor contrast, and zero external asset requests
- Confidential logs and secrets warning banner
- Restoring existing session history from `GET /api/history` on load/reload
- Loading sample CI failures into the dark log editor, pasting custom logs, sending via `POST /api/chat`, pending UI states, and multi-turn follow-up questions
- Clearing conversation via `DELETE /api/history`
- Handling JSON `{ error }` responses from `/api/history`, `/api/chat`, and `DELETE /api/history` cleanly
- Same-origin cookie transmission across requests
- Safe rendering of untrusted user and assistant content (XSS defense)
- Responsive layout across desktop and mobile viewports and keyboard accessibility
