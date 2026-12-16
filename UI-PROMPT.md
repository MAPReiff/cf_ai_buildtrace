# BuildTrace UI Prompt Record

## Model

Gemini 4 Neon

## Exact Request

```text
Build polished responsive accessible BuildTrace CI log troubleshooting chat app. Own only public/ (vanilla HTML CSS JS, no external assets) and ui-test/ and UI-PROMPT.md. Distinctive developer console with readable light workspace, dark log editor, original small SVG pipeline mark, well-spaced typography, clear diagnostic conversation, sample CI failures to load, paste, send, follow up, restore, clear, error and pending states. Warn against confidential logs and secrets. Render untrusted content safely. POST /api/chat JSON {message} returns {reply}, GET /api/history returns {messages:[{role:'user'|'assistant',content}]}, DELETE /api/history clears, JSON errors {error}. Same origin cookies. Strict TDD red then green per behavior with browser tests using local test fixtures; document rerun. Record this exact request in UI-PROMPT.md with model. No other agents, private info, push or deployment. Commit locally.
```

## Rerunning UI Tests

See [ui-test/README.md](ui-test/README.md) for full instructions. In short:

```bash
cd ui-test
npm install
npm test
```
