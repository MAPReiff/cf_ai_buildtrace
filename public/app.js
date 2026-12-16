(() => {
  'use strict';

  const conversationLog = document.getElementById('conversation-log');
  const messageCount = document.getElementById('message-count');
  const sessionStatus = document.getElementById('session-status');
  const errorBanner = document.getElementById('error-banner');
  const errorMessage = document.getElementById('error-message');
  const errorDismiss = document.getElementById('error-dismiss');
  const samplesList = document.getElementById('samples-list');
  const chatForm = document.getElementById('chat-form');
  const logInput = document.getElementById('log-input');
  const editorMeta = document.getElementById('editor-meta');
  const sendBtn = document.getElementById('send-btn');
  const clearBtn = document.getElementById('clear-btn');

  const SAMPLE_FAILURES = [
    {
      label: 'npm ERESOLVE',
      log: [
        'Run npm ci',
        'npm error code ERESOLVE',
        'npm error ERESOLVE could not resolve',
        'npm error While resolving: web-app@2.4.0',
        'npm error Found: react@19.0.0',
        'npm error Could not resolve dependency:',
        'npm error peer react@"^18.0.0" from @acme/charts@3.1.2',
        'Error: Process completed with exit code 1.',
      ].join('\n'),
    },
    {
      label: 'TypeScript TS2322',
      log: [
        'Run npm run typecheck',
        '> tsc --noEmit',
        "src/api/session.ts(42,14): error TS2322: Type 'string | undefined' is not assignable to type 'string'.",
        "  Type 'undefined' is not assignable to type 'string'.",
        'Found 1 error in src/api/session.ts:42',
        'Error: Process completed with exit code 2.',
      ].join('\n'),
    },
    {
      label: 'Docker Build Fail',
      log: [
        '#8 [builder 4/6] RUN npm run build',
        '#8 14.82 FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory',
        '#8 14.83 Aborted (core dumped)',
        'ERROR: process "/bin/sh -c npm run build" did not complete successfully: exit code: 134',
      ].join('\n'),
    },
    {
      label: 'CI Test Timeout',
      log: [
        'FAIL test/integration/worker.test.js',
        '  ● Worker queue › flushes batch on shutdown',
        '    thrown: "Exceeded timeout of 5000 ms for a test."',
        '    at test/integration/worker.test.js:88:3',
        'Test Suites: 1 failed, 14 passed, 15 total',
      ].join('\n'),
    },
  ];

  const state = {
    messages: [],
    pending: false,
    generation: 0,
  };

  function setStatus(label, statusKind = 'ready') {
    sessionStatus.textContent = label;
    sessionStatus.dataset.state = statusKind;
  }

  function showError(msg) {
    errorMessage.textContent = msg;
    errorBanner.hidden = false;
    setStatus('Error', 'error');
  }

  function clearError() {
    errorMessage.textContent = '';
    errorBanner.hidden = true;
    if (!state.pending) {
      setStatus('Ready', 'ready');
    }
  }

  function appendInlineText(container, text) {
    const parts = text.split(/(`[^`]+`)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        const code = document.createElement('code');
        code.className = 'message-inline-code';
        code.textContent = part.slice(1, -1);
        container.appendChild(code);
      } else {
        container.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderStructuredContent(bodyEl, content) {
    const text = String(content ?? '');
    const fenceRegex = /```[^\n]*\n([\s\S]*?)```/g;
    let lastIndex = 0;
    let match;

    const appendProse = (prose) => {
      const blocks = prose.split(/\n{2,}/);
      for (const rawBlock of blocks) {
        const block = rawBlock.trim();
        if (!block) continue;
        const lines = block.split('\n');
        const allBullets = lines.every((line) => /^\s*[-*]\s+/.test(line));
        if (allBullets) {
          const ul = document.createElement('ul');
          for (const line of lines) {
            const li = document.createElement('li');
            appendInlineText(li, line.replace(/^\s*[-*]\s+/, ''));
            ul.appendChild(li);
          }
          bodyEl.appendChild(ul);
        } else {
          const p = document.createElement('p');
          appendInlineText(p, block);
          bodyEl.appendChild(p);
        }
      }
    };

    while ((match = fenceRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        appendProse(text.slice(lastIndex, match.index));
      }
      const pre = document.createElement('pre');
      pre.className = 'message-code-block';
      const code = document.createElement('code');
      code.textContent = match[1].replace(/\n$/, '');
      pre.appendChild(code);
      bodyEl.appendChild(pre);
      lastIndex = fenceRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      appendProse(text.slice(lastIndex));
    }
  }

  function renderMessages() {
    conversationLog.textContent = '';

    if (state.messages.length === 0 && !state.pending) {
      const empty = document.createElement('div');
      empty.id = 'empty-state';
      empty.className = 'empty-state';

      const title = document.createElement('p');
      title.className = 'empty-title';
      title.textContent = 'No CI logs analyzed yet';

      const body = document.createElement('p');
      body.className = 'empty-body';
      body.textContent =
        'Load a sample failure below or paste a failing build log into the dark editor to start diagnosing root causes and fixes.';

      empty.appendChild(title);
      empty.appendChild(body);
      conversationLog.appendChild(empty);
    } else {
      for (const msg of state.messages) {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const article = document.createElement('article');
        article.className = `message-card role-${role}`;

        const header = document.createElement('div');
        header.className = 'message-header';

        const roleBadge = document.createElement('span');
        roleBadge.className = 'message-role';
        roleBadge.textContent = role === 'user' ? 'You' : 'BuildTrace';
        header.appendChild(roleBadge);

        const body = document.createElement('div');
        body.className = 'message-body';
        if (role === 'user' && String(msg.content).includes('\n')) {
          const pre = document.createElement('pre');
          pre.className = 'message-code-block';
          const code = document.createElement('code');
          code.textContent = String(msg.content);
          pre.appendChild(code);
          body.appendChild(pre);
        } else {
          renderStructuredContent(body, msg.content);
        }

        article.appendChild(header);
        article.appendChild(body);
        conversationLog.appendChild(article);
      }

      if (state.pending) {
        const pendingEl = document.createElement('div');
        pendingEl.className = 'pending-indicator';
        pendingEl.setAttribute('aria-live', 'polite');
        pendingEl.textContent = 'Analyzing CI log…';
        conversationLog.appendChild(pendingEl);
      }
    }

    const count = state.messages.length;
    messageCount.textContent = `${count} ${count === 1 ? 'message' : 'messages'}`;
    conversationLog.scrollTop = conversationLog.scrollHeight;
  }

  function setPending(isPending, statusText = 'Analyzing…') {
    state.pending = isPending;
    sendBtn.disabled = isPending;
    clearBtn.disabled = isPending;
    logInput.disabled = isPending;
    sendBtn.textContent = isPending ? 'Analyzing…' : 'Analyze log';
    conversationLog.setAttribute('aria-busy', isPending ? 'true' : 'false');
    for (const btn of samplesList.querySelectorAll('button')) {
      btn.disabled = isPending;
    }
    if (isPending) {
      setStatus(statusText, 'pending');
    } else if (errorBanner.hidden) {
      setStatus('Ready', 'ready');
    }
  }

  function renderSamples() {
    samplesList.textContent = '';
    for (const sample of SAMPLE_FAILURES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sample-chip';
      btn.textContent = sample.label;
      btn.addEventListener('click', () => {
        if (state.pending) return;
        logInput.value = sample.log;
        updateEditorMeta();
        clearError();
        logInput.focus();
      });
      samplesList.appendChild(btn);
    }
  }

  function updateEditorMeta() {
    const val = logInput.value;
    const lines = val ? val.split('\n').length : 0;
    editorMeta.textContent = `${lines} ${lines === 1 ? 'line' : 'lines'} · ${val.length} chars`;
  }

  async function parseApiJson(res) {
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { error: `Unexpected server response (${res.status}).` };
    }
  }

  async function loadHistory() {
    const loadGen = state.generation;
    setStatus('Loading history…', 'pending');
    try {
      const res = await fetch('/api/history', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      const data = await parseApiJson(res);
      if (state.generation !== loadGen) return;
      if (!res.ok) {
        throw new Error(data.error || `Failed to load history (${res.status}).`);
      }
      state.messages = Array.isArray(data.messages) ? data.messages : [];
      clearError();
      renderMessages();
      setStatus('Ready', 'ready');
    } catch (err) {
      if (state.generation !== loadGen) return;
      state.messages = [];
      renderMessages();
      showError(err instanceof Error ? err.message : 'Unable to load conversation history.');
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (state.pending) return;

    const message = logInput.value.trim();
    if (!message) {
      showError('Please paste a CI log or enter a follow-up question before sending.');
      logInput.focus();
      return;
    }

    state.generation += 1;
    clearError();
    const userMessage = { role: 'user', content: message };
    state.messages.push(userMessage);
    setPending(true, 'Analyzing…');
    renderMessages();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ message }),
      });
      const data = await parseApiJson(res);
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status}).`);
      }
      if (typeof data.reply !== 'string') {
        throw new Error('Server returned an unexpected reply format.');
      }

      state.messages.push({ role: 'assistant', content: data.reply });
      logInput.value = '';
      updateEditorMeta();
      setPending(false);
      renderMessages();
      logInput.focus();
    } catch (err) {
      const idx = state.messages.lastIndexOf(userMessage);
      if (idx !== -1) state.messages.splice(idx, 1);
      setPending(false);
      renderMessages();
      showError(err instanceof Error ? err.message : 'Unable to reach troubleshooting service.');
      logInput.focus();
    }
  }

  async function clearHistory() {
    if (state.pending) return;

    state.generation += 1;
    clearError();
    setPending(true, 'Clearing…');
    try {
      const res = await fetch('/api/history', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      const data = await parseApiJson(res);
      if (!res.ok) {
        throw new Error(data.error || `Failed to clear history (${res.status}).`);
      }

      state.messages = [];
      setPending(false);
      renderMessages();
      logInput.focus();
    } catch (err) {
      setPending(false);
      renderMessages();
      showError(err instanceof Error ? err.message : 'Unable to clear conversation history.');
    }
  }

  errorDismiss.addEventListener('click', clearError);
  clearBtn.addEventListener('click', clearHistory);
  logInput.addEventListener('input', updateEditorMeta);
  logInput.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      chatForm.requestSubmit();
    }
  });
  chatForm.addEventListener('submit', sendMessage);

  renderSamples();
  updateEditorMeta();
  loadHistory();
})();
