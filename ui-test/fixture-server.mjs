import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function defaultDiagnosticReply(message, turnCount) {
  const firstLine = message.trim().split('\n')[0].slice(0, 80);
  return [
    `Diagnosis (turn ${turnCount}): analyzed "${firstLine}"`,
    '',
    'Likely root cause:',
    '- Dependency or environment mismatch detected in the build step.',
    '',
    'Suggested fix:',
    '```sh',
    'npm ci && npm test',
    '```',
  ].join('\n');
}

export async function startFixtureServer() {
  const sessions = new Map();
  let nextSeededHistory = null;
  let chatHandler = null;
  let forcedErrors = {};
  let chatDelayMs = 0;
  let historyDelayMs = 0;
  const requests = [];

  function getOrCreateSession(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    let sessionId = cookies.bt_session;
    let isNew = false;

    if (!sessionId || !sessions.has(sessionId)) {
      sessionId = crypto.randomBytes(8).toString('hex');
      const initial = nextSeededHistory ? structuredClone(nextSeededHistory) : [];
      nextSeededHistory = null;
      sessions.set(sessionId, initial);
      isNew = true;
    }

    if (isNew) {
      res.setHeader(
        'Set-Cookie',
        `bt_session=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax`,
      );
    }

    return { sessionId, messages: sessions.get(sessionId), hadCookie: Boolean(cookies.bt_session) };
  }

  function sendJson(res, statusCode, payload) {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(payload));
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      const record = {
        method: req.method,
        pathname,
        cookie: req.headers.cookie || '',
        body: null,
      };
      requests.push(record);

      const { sessionId, messages } = getOrCreateSession(req, res);

      if (pathname === '/api/history' && req.method === 'GET') {
        if (historyDelayMs > 0) {
          await new Promise((r) => setTimeout(r, historyDelayMs));
        }
        if (forcedErrors.getHistory) {
          const err = forcedErrors.getHistory;
          return sendJson(res, err.status || 500, { error: err.error || 'Failed to load history' });
        }
        return sendJson(res, 200, { messages });
      }

      if (pathname === '/api/history' && req.method === 'DELETE') {
        if (forcedErrors.deleteHistory) {
          const err = forcedErrors.deleteHistory;
          return sendJson(res, err.status || 500, { error: err.error || 'Failed to clear history' });
        }
        sessions.set(sessionId, []);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/chat' && req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { error: 'Invalid JSON request body.' });
        }
        record.body = body;

        if (chatDelayMs > 0) {
          await new Promise((r) => setTimeout(r, chatDelayMs));
        }

        if (forcedErrors.postChat) {
          const err = forcedErrors.postChat;
          return sendJson(res, err.status || 500, { error: err.error || 'Chat service unavailable' });
        }

        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message) {
          return sendJson(res, 400, { error: 'Message must not be empty.' });
        }

        const turnCount = messages.filter((m) => m.role === 'user').length + 1;
        const reply = chatHandler
          ? await chatHandler(message, messages, turnCount)
          : defaultDiagnosticReply(message, turnCount);

        messages.push({ role: 'user', content: message });
        messages.push({ role: 'assistant', content: reply });

        return sendJson(res, 200, { reply });
      }

      return sendJson(res, 404, { error: `Unknown endpoint: ${req.method} ${pathname}` });
    }

    // Serve static files from public/
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, relPath);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    try {
      const data = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.end(data);
    } catch {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not Found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    requests,
    reset() {
      sessions.clear();
      nextSeededHistory = null;
      chatHandler = null;
      forcedErrors = {};
      chatDelayMs = 0;
      historyDelayMs = 0;
      requests.length = 0;
    },
    seedNextSession(messages) {
      nextSeededHistory = messages;
    },
    setChatHandler(fn) {
      chatHandler = fn;
    },
    setChatDelay(ms) {
      chatDelayMs = ms;
    },
    setHistoryDelay(ms) {
      historyDelayMs = ms;
    },
    setForcedErrors(errors) {
      forcedErrors = { ...errors };
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
