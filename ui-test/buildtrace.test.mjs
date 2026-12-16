import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { launchBrowser } from './browser-helper.mjs';
import { startFixtureServer } from './fixture-server.mjs';

describe('BuildTrace UI', () => {
  let server;
  let browser;
  let context;
  let page;

  before(async () => {
    server = await startFixtureServer();
    browser = await launchBrowser();
  });

  after(async () => {
    await browser?.close();
    await server?.close();
  });

  beforeEach(async () => {
    server.reset();
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    page = await context.newPage();
    page.setDefaultTimeout(5000);
  });

  after(async () => {
    // Cleanup handled in outer after
  });

  it('renders accessible shell, original SVG pipeline mark, light workspace, dark log editor, secrets warning, and zero external requests', async () => {
    const externalRequests = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith(server.baseUrl) && !url.startsWith('data:')) {
        externalRequests.push(url);
      }
    });

    const response = await page.goto(server.baseUrl, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200, 'index.html should load with 200');

    // Brand heading and original inline SVG pipeline mark
    const heading = page.getByRole('heading', { level: 1, name: /BuildTrace/i });
    assert.equal(await heading.isVisible(), true, 'h1 BuildTrace heading should be visible');

    const svgCount = await page.locator('header svg').count();
    assert.ok(svgCount >= 1, 'header should include an inline SVG pipeline mark');

    // Confidential logs and secrets warning
    const warning = page.getByRole('note', { name: /confidential|security|secrets/i });
    assert.equal(await warning.isVisible(), true, 'confidential/secrets warning should be visible');
    const warningText = await warning.textContent();
    assert.match(warningText, /confidential/i);
    assert.match(warningText, /secrets|tokens|credentials/i);

    // Light workspace background vs dark log editor background
    const colors = await page.evaluate(() => {
      const parseRgb = (str) => {
        const m = str.match(/\d+/g);
        return m ? m.slice(0, 3).map(Number) : [0, 0, 0];
      };
      const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const textarea = document.querySelector('textarea');
      const editorBg = textarea ? getComputedStyle(textarea).backgroundColor : 'rgb(255,255,255)';
      return {
        bodyLum: luminance(parseRgb(bodyBg)),
        editorLum: luminance(parseRgb(editorBg)),
      };
    });

    assert.ok(colors.bodyLum > 190, `workspace should be light (lum=${colors.bodyLum})`);
    assert.ok(colors.editorLum < 70, `log editor should be dark (lum=${colors.editorLum})`);
    assert.deepEqual(externalRequests, [], 'app must not load external assets');

    await context.close();
  });

  it('restores existing conversation history from GET /api/history on load', async () => {
    server.seedNextSession([
      { role: 'user', content: 'ERR! ERESOLVE unable to resolve dependency tree' },
      { role: 'assistant', content: 'Diagnosis: peer dependency conflict.\n\nRun `npm ls` to inspect.' },
    ]);

    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    const logRegion = page.getByRole('log');
    assert.equal(await logRegion.isVisible(), true, 'conversation log region should be visible');
    await page.getByText('ERR! ERESOLVE unable to resolve dependency tree').waitFor({ state: 'visible' });
    await page.getByText(/Diagnosis: peer dependency conflict/).waitFor({ state: 'visible' });

    const historyReqs = server.requests.filter((r) => r.method === 'GET' && r.pathname === '/api/history');
    assert.equal(historyReqs.length, 1, 'should call GET /api/history once on load');

    await context.close();
  });

  it('loads sample CI failures into the dark log editor and focuses it', async () => {
    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    const sampleRegion = page.getByRole('region', { name: /Sample CI failures/i });
    const sampleButtons = sampleRegion.getByRole('button');
    const count = await sampleButtons.count();
    assert.ok(count >= 3, `expected at least 3 sample CI failures, got ${count}`);

    await sampleButtons.first().click();

    const editor = page.getByRole('textbox', { name: /CI Log/i });
    const value = await editor.inputValue();
    assert.ok(value.length > 40, 'sample CI failure should populate the log editor with realistic log lines');
    assert.equal(await editor.evaluate((el) => document.activeElement === el), true, 'editor should be focused after loading sample');

    await context.close();
  });

  it('supports pasting logs, pending state during POST /api/chat, rendering reply, and sending follow-ups', async () => {
    server.setChatDelay(250);
    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    const editor = page.getByRole('textbox', { name: /CI Log/i });
    const sendBtn = page.getByRole('button', { name: /Analyze log|Analyzing/i });

    const pastedLog = 'Step 4/8 : RUN npm ci\nnpm ERR! code EINTEGRITY\nnpm ERR! sha512 checksum mismatch';
    await editor.fill(pastedLog);

    await sendBtn.click();

    // Pending state should be visible while request is in flight
    await page.getByText(/Analyzing CI log/i).waitFor({ state: 'visible' });
    assert.equal(await sendBtn.isDisabled(), true, 'send button should be disabled while pending');
    assert.equal(await page.getByRole('log').getAttribute('aria-busy'), 'true', 'conversation log should be aria-busy while pending');

    // Wait for reply to arrive
    await page.getByText(/Diagnosis \(turn 1\)/).waitFor({ state: 'visible' });
    assert.equal(await sendBtn.isDisabled(), false, 'send button should re-enable after reply');
    assert.equal(await editor.inputValue(), '', 'editor should clear after successful send');

    // Follow-up via keyboard shortcut Ctrl+Enter
    await editor.fill('How do I verify the lockfile hash locally?');
    await editor.press('Control+Enter');

    await page.getByText(/Diagnosis \(turn 2\)/).waitFor({ state: 'visible' });
    await page.getByText('How do I verify the lockfile hash locally?', { exact: true }).waitFor({ state: 'visible' });

    const chatReqs = server.requests.filter((r) => r.method === 'POST' && r.pathname === '/api/chat');
    assert.equal(chatReqs.length, 2, 'should have sent two POST /api/chat requests');
    assert.deepEqual(chatReqs[0].body, { message: pastedLog });
    assert.deepEqual(chatReqs[1].body, { message: 'How do I verify the lockfile hash locally?' });

    await context.close();
  });

  it('persists session with same-origin cookies across reload and clears via DELETE /api/history', async () => {
    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    const editor = page.getByRole('textbox', { name: /CI Log/i });
    const sendBtn = page.getByRole('button', { name: /Analyze log|Analyzing/i });

    await editor.fill('Error: Cannot find module "./config"');
    await sendBtn.click();
    await page.getByText(/Diagnosis \(turn 1\)/).waitFor({ state: 'visible' });

    // Reload page and confirm history is restored via same-origin cookie
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('Error: Cannot find module "./config"', { exact: true }).waitFor({ state: 'visible' });
    await page.getByText(/Diagnosis \(turn 1\)/).waitFor({ state: 'visible' });

    const postReq = server.requests.find((r) => r.method === 'POST' && r.pathname === '/api/chat');
    const secondHistoryReq = server.requests.filter((r) => r.method === 'GET' && r.pathname === '/api/history')[1];
    assert.match(postReq.cookie, /bt_session=/, 'POST /api/chat must send same-origin session cookie');
    assert.match(secondHistoryReq.cookie, /bt_session=/, 'reload GET /api/history must send same-origin session cookie');

    // Clear session via DELETE /api/history
    const clearBtn = page.getByRole('button', { name: /Clear session/i });
    await clearBtn.click();

    await page.getByText(/No CI logs analyzed yet/i).waitFor({ state: 'visible' });
    const deleteReqs = server.requests.filter((r) => r.method === 'DELETE' && r.pathname === '/api/history');
    assert.equal(deleteReqs.length, 1, 'should send DELETE /api/history once');
    assert.match(deleteReqs[0].cookie, /bt_session=/, 'DELETE /api/history must send same-origin session cookie');

    // Reload again and verify history stays empty
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText(/No CI logs analyzed yet/i).waitFor({ state: 'visible' });

    await context.close();
  });

  it('surfaces JSON {error} responses for chat, history load, and clear without losing user draft', async () => {
    // 1. GET /api/history error
    server.setForcedErrors({ getHistory: { status: 503, error: 'Session store unreachable' } });
    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    const alert = page.getByRole('alert');
    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.textContent(), /Session store unreachable/);

    // Dismiss error
    await page.getByRole('button', { name: /Dismiss error/i }).click();
    assert.equal(await alert.isVisible(), false, 'error banner should hide after dismiss');

    // 2. POST /api/chat error preserves user draft
    server.setForcedErrors({ postChat: { status: 429, error: 'Rate limit exceeded' } });
    const editor = page.getByRole('textbox', { name: /CI Log/i });
    const draft = 'fatal: repository not found';
    await editor.fill(draft);
    await page.getByRole('button', { name: /Analyze log|Analyzing/i }).click();

    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.textContent(), /Rate limit exceeded/);
    assert.equal(await editor.inputValue(), draft, 'user draft should be preserved when POST /api/chat fails');

    // 3. Succeed, then fail DELETE /api/history
    server.setForcedErrors({});
    await page.getByRole('button', { name: /Analyze log|Analyzing/i }).click();
    await page.getByText(/Diagnosis \(turn 1\)/).waitFor({ state: 'visible' });

    server.setForcedErrors({ deleteHistory: { status: 500, error: 'Could not clear session' } });
    await page.getByRole('button', { name: /Clear session/i }).click();
    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.textContent(), /Could not clear session/);
    await page.getByText(/Diagnosis \(turn 1\)/).waitFor({ state: 'visible' });

    await context.close();
  });

  it('renders untrusted user and assistant content safely without executing scripts or injecting HTML', async () => {
    const userPayload = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
    const assistantPayload = [
      'Check `<svg onload="window.__xss=3">` in your build output.',
      '',
      '```html',
      '<script>window.__xss=4</script><iframe src="javascript:window.__xss=5"></iframe>',
      '```',
    ].join('\n');

    server.setChatHandler(() => assistantPayload);
    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    const editor = page.getByRole('textbox', { name: /CI Log/i });
    await editor.fill(userPayload);
    await page.getByRole('button', { name: /Analyze log|Analyzing/i }).click();

    await page.getByText(userPayload, { exact: true }).waitFor({ state: 'visible' });
    await page.getByText('<svg onload="window.__xss=3">', { exact: true }).waitFor({ state: 'visible' });

    const safetyCheck = await page.evaluate(() => {
      const log = document.getElementById('conversation-log');
      return {
        xss: window.__xss ?? null,
        imgCount: log.querySelectorAll('img').length,
        scriptCount: log.querySelectorAll('script').length,
        iframeCount: log.querySelectorAll('iframe').length,
        svgCount: log.querySelectorAll('svg').length,
      };
    });

    assert.equal(safetyCheck.xss, null, 'untrusted content must never execute scripts');
    assert.equal(safetyCheck.imgCount, 0, 'untrusted HTML must not inject <img>');
    assert.equal(safetyCheck.scriptCount, 0, 'untrusted HTML must not inject <script>');
    assert.equal(safetyCheck.iframeCount, 0, 'untrusted HTML must not inject <iframe>');
    assert.equal(safetyCheck.svgCount, 0, 'untrusted HTML must not inject <svg>');

    await context.close();
  });

  it('blocks empty whitespace submission with an accessible alert and works cleanly on mobile viewports', async () => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    // Empty submission validation
    const editor = page.getByRole('textbox', { name: /CI Log/i });
    await editor.fill('   \n  ');
    await page.getByRole('button', { name: /Analyze log|Analyzing/i }).click();

    const alert = page.getByRole('alert');
    await alert.waitFor({ state: 'visible' });
    const postReqs = server.requests.filter((r) => r.method === 'POST' && r.pathname === '/api/chat');
    assert.equal(postReqs.length, 0, 'whitespace-only submission must not call POST /api/chat');

    // No horizontal overflow on 375px mobile viewport
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(
      overflow.scrollWidth <= overflow.innerWidth,
      `mobile viewport should not overflow horizontally (${overflow.scrollWidth} > ${overflow.innerWidth})`,
    );

    // Verify skip link points to log editor
    const skipHref = await page.locator('a.skip-link').getAttribute('href');
    assert.equal(skipHref, '#log-input');

    await context.close();
  });

  it('does not let a late GET /api/history response erase a message sent before history finishes', async () => {
    server.setHistoryDelay(600);
    server.setChatDelay(100);

    const historyResponsePromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/history') && res.request().method() === 'GET',
    );

    await page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' });

    const editor = page.getByRole('textbox', { name: /CI Log/i });
    const sendBtn = page.getByRole('button', { name: /Analyze log|Analyzing/i });
    const messageText = 'ERR! race-condition build failure log';

    await editor.fill(messageText);
    await sendBtn.click();

    // Wait for both the chat reply and the late GET /api/history response to finish
    await page.getByText(/Diagnosis \(turn 1\)/).waitFor({ state: 'visible' });
    await historyResponsePromise;
    // Allow microtasks/render from history response to settle
    await page.waitForTimeout(100);

    assert.equal(
      await page.getByText(messageText, { exact: true }).isVisible(),
      true,
      'sent user message must remain visible after late GET /api/history resolves',
    );
    assert.equal(
      await page.getByText(/Diagnosis \(turn 1\)/).isVisible(),
      true,
      'assistant reply must remain visible after late GET /api/history resolves',
    );

    await context.close();
  });
});
