import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const USERSCRIPT_PATH = process.env.MXM_USERSCRIPT_PATH
  ? path.resolve(process.env.MXM_USERSCRIPT_PATH)
  : path.join(REPO_ROOT, 'Musixmatch-Contributor-Viewer.user.js');
const IMG_DIR = path.join(REPO_ROOT, 'img');
const SCREENSHOT_DIR = process.env.MXM_SCREENSHOT_DIR || '';
const DEFAULT_PLAYWRIGHT_PATH = '/private/tmp/mxm-viewer-concept/node_modules/playwright-core/index.mjs';

const EXPECTED_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1nwL399kduU9pGyRBNgDcOhwt1DlQ5kSWI_Bj7jByJKE/htmlview/sheet?gid=0';
const OLD_SHEET_ID = '1p_8KtGQG1F4ztIy_yGKGIo-T6Le_d5HmXuMERAhBIZM';
const STALE_INDICATOR_RE = /stale|out[- ]of[- ]date|outdated|cached|last[- ]known|saved copy|couldn.t refresh|failed to refresh|refresh failed|offline|older permission/i;

const STUDIO_HTML = `<!doctype html><html><meta charset="utf-8"><body style="background:#131313;color:white;font:16px Arial">
<button id="send" onclick="window.sent++">Send</button>
<div id="studio" style="width:360px;height:650px;background:#202020;border:1px solid #363636;border-radius:16px;overflow:hidden;margin:30px">
<div id="head" style="padding:16px;display:flex;justify-content:space-between"><div dir="auto">Assistant</div><button aria-label="Minimize">−</button></div>
<div id="scroll" style="overflow-y:auto;height:560px"><div style="padding:16px"><b dir="auto">Start your contribution</b></div></div></div></body></html>`;

async function loadPlaywright() {
  try {
    return await import('playwright-core');
  } catch {
    const fallback = process.env.PLAYWRIGHT_CORE_PATH || DEFAULT_PLAYWRIGHT_PATH;
    return await import(pathToFileURL(fallback).href);
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function googleRedirect(target, encode = true) {
  const q = encode ? encodeURIComponent(target) : target;
  return `https://www.google.com/url?q=${q}&sa=D&source=editors&ust=1700000000000000&usg=SYNTHETIC`;
}

function renderSpecialistCell(name, mxmUrl, slackUrl, { encode = true } = {}) {
  const safeMxm = mxmUrl ? escapeHtml(googleRedirect(mxmUrl, encode)) : '';
  const safeSlack = slackUrl ? escapeHtml(googleRedirect(slackUrl, encode)) : '';
  if (safeMxm && safeSlack) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `<a target="_blank" href="${safeMxm}">${escapeHtml(parts[0])}</a> <a target="_blank" href="${safeSlack}">${escapeHtml(parts.slice(1).join(' '))}</a>`;
    }
    return `<a target="_blank" href="${safeMxm}">${escapeHtml(name)}</a> <a target="_blank" href="${safeSlack}">Slack</a>`;
  }
  if (safeMxm) return `<a target="_blank" href="${safeMxm}">${escapeHtml(name)}</a>`;
  if (safeSlack) return `<a target="_blank" href="${safeSlack}">${escapeHtml(name)}</a>`;
  return escapeHtml(name);
}

function buildSheetHtml(rows) {
  const bodyRows = rows.map((row, index) => {
    const r = index + 2;
    const cellB = renderSpecialistCell(row.name, row.mxmUrl, row.slackUrl, { encode: row.encode !== false });
    return `<tr>
      <th id="0R${index + 1}" class="row-headers-background"><div class="row-header-wrapper">${r}</div></th>
      <td class="s1">${escapeHtml(row.language)}</td>
      <td class="s2">${cellB}</td>
      <td class="s3">${escapeHtml(row.permission)}</td>
      <td class="s4">${escapeHtml(row.note || '')}</td>
    </tr>`;
  }).join('\n');

  return `<!doctype html><html><head><meta charset="utf-8"><title>Synthetic Permissions Sheet</title></head><body>
<div id="sheets-viewport"><div id="0" class="grid-container">
<table class="waffle" cellspacing="0" cellpadding="0">
<thead><tr>
  <th class="row-header freezebar-origin-ltr"></th>
  <th id="0C0" class="column-headers-background">A</th>
  <th id="0C1" class="column-headers-background">B</th>
  <th id="0C2" class="column-headers-background">C</th>
  <th id="0C3" class="column-headers-background">D</th>
</tr></thead>
<tbody>
  <tr style="height:0px"><th class="freezebar-cell"></th><td class="freezebar-cell"></td><td class="freezebar-cell"></td><td class="freezebar-cell"></td><td class="freezebar-cell"></td></tr>
  <tr><th id="0R0" class="row-headers-background"><div class="row-header-wrapper">1</div></th><td class="s0">Language</td><td class="s0">Specialist</td><td class="s0">Permission</td><td class="s0">Note</td></tr>
  <tr><th class="row-headers-background"></th><td></td><td></td><td></td><td></td></tr>
  ${bodyRows}
</tbody></table></div></div></body></html>`;
}

function buildMainRows({ updatedMaya = false } = {}) {
  const named = [
    {
      language: 'English',
      name: 'Maya Chen',
      mxmUrl: 'https://www.musixmatch.com/profile/maya-chen-synth',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH001',
      permission: updatedMaya ? 'Yes' : 'Ask',
      note: updatedMaya ? 'Fresh sheet note 2026' : '<img src=x onerror="window.__xss=1"> Check timing & phrasing.',
      encode: true
    },
    {
      language: 'All',
      name: 'Maya Chen',
      mxmUrl: 'https://www.musixmatch.com/profile/maya-chen-synth',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH001',
      permission: 'Yes',
      note: 'Fallback outside English.',
      encode: false
    },
    {
      language: 'Portuguese',
      name: 'Ana Silva',
      mxmUrl: 'https://www.musixmatch.com/profile/ana-silva-synth',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH002',
      permission: 'Yes',
      note: 'Standard Portuguese ok.'
    },
    {
      language: 'Brazilian Portuguese',
      name: 'Ana Silva',
      mxmUrl: 'https://www.musixmatch.com/profile/ana-silva-synth',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH002',
      permission: 'No / Notify',
      note: 'Please notify before changing pt-BR.'
    },
    {
      language: 'Spanish',
      name: 'Nina Park',
      mxmUrl: 'https://www.musixmatch.com/profile/nina-park-synth',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH003',
      permission: 'Yes',
      note: 'Spanish contributor note.'
    },
    {
      language: 'English',
      name: 'Samira Patel',
      mxmUrl: 'https://www.musixmatch.com/profile/samira-patel-synth',
      slackUrl: '',
      permission: 'No / Notify',
      note: 'Notify via profile.'
    },
    {
      language: 'English',
      name: 'Devon Lee',
      mxmUrl: '',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH004',
      permission: 'Staff',
      note: 'Staff discretion applies.'
    },
    {
      language: 'English',
      name: 'Luca R.',
      mxmUrl: '',
      slackUrl: '',
      permission: 'Ask',
      note: 'Initial-period matching.'
    },
    {
      language: 'Brazilian',
      name: 'Carlos Mendes',
      mxmUrl: 'https://www.musixmatch.com/profile/carlos-mendes-synth',
      slackUrl: 'https://lyricscurators.slack.com/team/U00SYNTH005',
      permission: 'No / Notify',
      note: 'Short Brazilian label.'
    }
  ];

  // Match verified shared-sheet distribution: 259 rows, 257 MXM URLs, 250 Slack URLs, 249 both.
  const filler = [];
  for (let i = 1; i <= 243; i++) {
    const id = String(i).padStart(3, '0');
    filler.push({
      language: 'English',
      name: `Synth User ${id}`,
      mxmUrl: `https://www.musixmatch.com/profile/synth-user-${id}`,
      slackUrl: `https://lyricscurators.slack.com/team/U00SYNTH${id}`,
      permission: 'Yes',
      note: `Synthetic filler note ${id}.`
    });
  }
  for (let i = 244; i <= 250; i++) {
    const id = String(i).padStart(3, '0');
    filler.push({
      language: 'English',
      name: `Synth User ${id}`,
      mxmUrl: `https://www.musixmatch.com/profile/synth-user-${id}`,
      slackUrl: '',
      permission: 'Yes',
      note: `Synthetic MXM-only note ${id}.`
    });
  }

  const rows = [...named, ...filler];
  const withMxm = rows.filter(r => r.mxmUrl).length;
  const withSlack = rows.filter(r => r.slackUrl).length;
  const withBoth = rows.filter(r => r.mxmUrl && r.slackUrl).length;
  assert.equal(rows.length, 259);
  assert.equal(withMxm, 257);
  assert.equal(withSlack, 250);
  assert.equal(withBoth, 249);
  return rows;
}

function buildSecuritySheetHtml() {
  return buildSheetHtml([
    {
      language: 'English',
      name: 'XSS Tester',
      mxmUrl: 'javascript:window.__xss=2',
      slackUrl: 'data:text/html,<script>window.__xss=3</script>',
      permission: 'Ask',
      note: '<img src=x onerror="window.__xss=1"><script>window.__xss=4</script>Unsafe note.'
    }
  ]);
}

function parseUserscriptMetadata(source) {
  const match = source.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  assert.ok(match, 'Userscript metadata block missing');
  const connects = [];
  const grants = [];
  for (const line of match[1].split('\n')) {
    const connectMatch = line.match(/^\/\/\s*@connect\s+(\S+)/);
    if (connectMatch) connects.push(connectMatch[1]);
    const grantMatch = line.match(/^\/\/\s*@grant\s+(\S+)/);
    if (grantMatch) grants.push(grantMatch[1]);
  }
  return { connects, grants };
}

function assertSheetMetadata(source, meta) {
  assert.ok(meta.connects.includes('docs.google.com'), `Expected @connect docs.google.com, got: ${meta.connects.join(', ')}`);
  assert.ok(!meta.connects.includes('opensheet.elk.sh'), 'Unexpected @connect opensheet.elk.sh');
  assert.ok(!source.includes('opensheet.elk.sh'), 'Userscript still references opensheet.elk.sh');
  assert.ok(!source.includes(OLD_SHEET_ID), `Userscript still references old personal sheet ID ${OLD_SHEET_ID}`);
}

function assertAnonymousSharedSheetRequest(req) {
  const parsed = new URL(req.url);
  assert.equal(parsed.origin + parsed.pathname + parsed.search, EXPECTED_SHEET_URL, `Unexpected sheet URL: ${req.url}`);
  assert.equal((req.method || 'GET').toUpperCase(), 'GET', 'Shared sheet request must use GET');
  assert.equal(req.anonymous, true, 'Shared sheet GM_xmlhttpRequest must set anonymous: true');
  assert.notEqual(req.withCredentials, true, 'Shared sheet request must not send credentials');
  const headerNames = Object.keys(req.headers || {});
  assert.ok(!headerNames.some(name => /^(authorization|cookie)$/i.test(name)), `Unexpected auth/cookie header: ${headerNames.join(', ')}`);
}

function buildTrackFixture(trackId) {
  const makeHistory = (latestName, role = 'specialist', count = 35) =>
    Array.from({ length: count }, (_, i) => ({
      name: i < 3 ? latestName : i === 3 ? 'Luca Rossi' : i === 4 ? 'Nina Park' : `Name ${i}`,
      role: i === 3 ? 'curator' : role,
      contributionType: ['track_structure', 'lyrics_changed', 'lyrics_missing', 'lyrics_changed', 'lyrics_subtitle_added'][i] || 'unknown',
      date: new Date(Date.UTC(2026, 11, 18, 19, 20) - 1000 * (i < 3 ? i * 8 : i * 86400)).toISOString()
    }));

  switch (trackId) {
    case '11': return { data: makeHistory('Maya Chen'), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
    case '22': return { data: makeHistory('Other 22'), lyrics: { language: 'en', languageDescription: 'English' }, delay: 1100 };
    case '33': return { data: makeHistory('Other 33'), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
    case '44': return { data: makeHistory('Maya Chen', 'specialist', 5), lyrics: { language: 'fr', languageDescription: 'French' }, delay: 25 };
    case '55': return { data: makeHistory('Ana Silva', 'specialist', 5), lyrics: { language: 'pt-BR', languageDescription: 'Portuguese (Brazil)' }, delay: 25 };
    case '66': return { data: makeHistory('Ana Silva', 'specialist', 5), lyrics: { language: 'pt', languageDescription: 'Portuguese' }, delay: 25 };
    case '77': return { data: makeHistory('Carlos Mendes', 'specialist', 5), lyrics: { language: 'pt-BR', languageDescription: 'Portuguese (Brazil)' }, delay: 25 };
    case '88': return { data: makeHistory('Samira Patel', 'specialist', 5), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
    case '99': return { data: makeHistory('Devon Lee', 'specialist', 5), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
    case '100': return { data: makeHistory('Luca Rossi', 'specialist', 5), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
    case '101': return { data: makeHistory('XSS Tester', 'specialist', 5), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
    default: return { data: makeHistory(`Other ${trackId}`, 'specialist', 5), lyrics: { language: 'en', languageDescription: 'English' }, delay: 25 };
  }
}

async function setupRoutes(page) {
  await page.route('**/*', route => {
    const req = route.request();
    if (req.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: STUDIO_HTML });
    }
    if (req.url().includes('/img/')) {
      const fileName = req.url().split('/img/')[1].split('?')[0];
      return route.fulfill({ path: path.join(IMG_DIR, fileName) });
    }
    return route.abort();
  });
}

function createSheetController(initialMode) {
  const payloads = {
    ok: buildSheetHtml(buildMainRows({ updatedMaya: false })),
    updated: buildSheetHtml(buildMainRows({ updatedMaya: true })),
    security: buildSecuritySheetHtml(),
    loginHtml: '<!doctype html><html><head><title>Sign in - Google Accounts</title></head><body><form action="/signin">Sign in to continue</form></body></html>',
    malformed: '<!doctype html><html><body><div>Not a spreadsheet table</div></body></html>'
  };
  return {
    mode: initialMode,
    requests: [],
    completed: 0,
    payloads
  };
}

async function mountScenario(context, source, grants, controller, gmStore = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await setupRoutes(page);

  await page.exposeFunction('__mxmTestGetSheet', (meta) => {
    controller.requests.push(meta);
    return { mode: controller.mode, body: controller.payloads[controller.mode] || '' };
  });
  await page.exposeFunction('__mxmTestSheetDone', () => {
    controller.completed++;
  });
  await page.exposeFunction('__mxmTestGmWrite', (key, value, del) => {
    if (del) delete gmStore[key];
    else gmStore[key] = value;
  });

  const inject = async () => {
    await page.evaluate(({ initialGm, declaredGrants, trackFixtures }) => {
      window.sent = 0;
      window.calls = {};
      if (declaredGrants.includes('GM_getValue')) {
        const store = { ...initialGm };
        window.GM_getValue = (key, fallback) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : fallback);
        if (declaredGrants.includes('GM_setValue')) {
          window.GM_setValue = (key, value) => {
            store[key] = value;
            window.__mxmTestGmWrite(key, value, false);
          };
        }
        if (declaredGrants.includes('GM_deleteValue')) {
          window.GM_deleteValue = (key) => {
            delete store[key];
            window.__mxmTestGmWrite(key, undefined, true);
          };
        }
        if (declaredGrants.includes('GM_listValues')) {
          window.GM_listValues = () => Object.keys(store);
        }
      }

      window.GM_xmlhttpRequest = ({ url, method, anonymous, withCredentials, headers, onload, onerror, ontimeout }) => {
        if (url.includes('opensheet.elk.sh') || url.includes('docs.google.com')) {
          const meta = { url, method: method || 'GET', anonymous, withCredentials, headers: headers || {} };
          window.__mxmTestGetSheet(meta).then(({ mode, body }) => {
            setTimeout(() => {
              try {
                if (mode === 'timeout') {
                  ontimeout?.({ type: 'timeout' });
                } else if (mode === 'error') {
                  onerror?.({ status: 0, error: 'Network error' });
                } else if (mode === 'http500') {
                  onload?.({ status: 500, statusText: 'Internal Server Error', finalUrl: url, responseHeaders: 'content-type: text/html\r\n', readyState: 4, responseText: '<html>500</html>' });
                } else {
                  onload?.({ status: 200, statusText: 'OK', finalUrl: url, responseHeaders: 'content-type: text/html; charset=utf-8\r\n', readyState: 4, responseText: body });
                }
              } finally {
                window.__mxmTestSheetDone();
              }
            }, 15);
          });
          return;
        }

        const id = url.split('/').at(-1);
        window.calls[id] = (window.calls[id] || 0) + 1;
        const fixture = trackFixtures[id];
        const nextData = {
          props: {
            pageProps: {
              data: {
                crowdTrackHistoryGet: { data: fixture.data },
                trackInfo: { data: { track: { commonTrackId: id }, lyrics: fixture.lyrics } }
              }
            }
          }
        };
        setTimeout(() => onload?.({
          status: 200,
          statusText: 'OK',
          finalUrl: url,
          responseHeaders: 'content-type: text/html\r\n',
          readyState: 4,
          responseText: `<script type="application/json" id="__NEXT_DATA__">${JSON.stringify(nextData)}</script>`
        }), fixture.delay);
      };
    }, {
      initialGm: gmStore,
      declaredGrants: grants,
      trackFixtures: Object.fromEntries(['11', '22', '33', '44', '55', '66', '77', '88', '99', '100', '101'].map(id => [id, buildTrackFixture(id)]))
    });
    await page.addScriptTag({ content: source });
  };

  return { page, errors, inject };
}

async function switchTrack(page, trackId, expectedName, expectedStatusPattern = '') {
  await page.evaluate(id => history.pushState({}, '', `?commontrack_id=${id}`), trackId);
  const panel = page.locator('.mxm-panel');
  const btn = page.locator('.mxm-main-btn');
  const check = ({ name, statusPattern }) => {
    const mostRecent = document.querySelector('.mxm-most-recent');
    const who = mostRecent?.querySelector('.mxm-who-name');
    if (!who || who.textContent.trim() !== name) return false;
    if (!statusPattern) return true;
    const status = mostRecent.querySelector('.mxm-status');
    return Boolean(status && new RegExp(statusPattern, 'i').test(status.textContent || ''));
  };
  await page.waitForFunction(check, { name: expectedName, statusPattern: expectedStatusPattern }, { timeout: 4000 }).catch(async () => {
    if (!await panel.isVisible()) await btn.click();
    await page.waitForFunction(check, { name: expectedName, statusPattern: expectedStatusPattern }, { timeout: 4000 });
  });
}

async function getStaleIndicatorText(page) {
  return page.evaluate(() => {
    const roots = [
      document.querySelector('.mxm-panel'),
      document.querySelector('.mxm-contributor-data-wrapper')
    ].filter(Boolean);
    const bits = [];
    for (const root of roots) {
      bits.push(root.innerText || '');
      for (const el of root.querySelectorAll('[role="status"], [aria-label], [title]')) {
        bits.push(el.getAttribute('aria-label') || '');
        bits.push(el.getAttribute('title') || '');
      }
    }
    return bits.join(' ');
  });
}

async function getMostRecentLinks(page) {
  return page.locator('.mxm-most-recent a[href]').evaluateAll(els => els.map(el => el.getAttribute('href') || ''));
}

async function getMostRecentStatusBlob(page) {
  return page.locator('.mxm-most-recent').evaluate(root => {
    const parts = [root.innerText || ''];
    for (const el of root.querySelectorAll('[aria-label], [title]')) {
      parts.push(el.getAttribute('aria-label') || '');
      parts.push(el.getAttribute('title') || '');
    }
    return parts.join(' ');
  });
}

async function assertSendBlocked(page) {
  const before = await page.evaluate(() => window.sent);
  await page.locator('#send').click();
  await page.locator('#mxm-overwrite-title').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.sent), before, 'Send should have been blocked by overwrite warning');
  await page.locator('#mxm-cancel-overwrite').click();
  await page.locator('#mxm-overwrite-title').waitFor({ state: 'hidden' });
}

async function assertSendAllowed(page) {
  const before = await page.evaluate(() => window.sent);
  await page.locator('#send').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#mxm-overwrite-title').count(), 0, 'Unexpected overwrite warning popup');
  assert.equal(await page.evaluate(() => window.sent), before + 1, 'Expected Send to proceed without warning');
}

async function maybeShot(page, name) {
  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, name) });
  }
}

async function waitForRefreshAfter(page, controller, previousCompleted) {
  if (controller.completed === previousCompleted && controller.requests.length === controller.completed) {
    await page.locator('.mxm-refresh-btn').click();
  }
  const deadline = Date.now() + 4000;
  while (controller.completed <= previousCompleted && Date.now() < deadline) {
    await page.waitForTimeout(25);
  }
  assert.ok(controller.completed > previousCompleted, 'Expected a completed sheet GM_xmlhttpRequest');
  await page.locator('.mxm-most-recent').waitFor({ state: 'visible' });
  await page.waitForTimeout(150);
}

const { chromium } = await loadPlaywright();
const source = fs.readFileSync(USERSCRIPT_PATH, 'utf8');
const meta = parseUserscriptMetadata(source);
assertSheetMetadata(source, meta);

const browser = await chromium.launch({
  channel: process.env.MXM_CHROME_CHANNEL || 'chrome',
  headless: true
});

try {
  // Scenario 1: Core smoke + 259-row shared sheet + language rules + No/Notify + persistent cache + stale + refresh recovery
  {
    const controller = createSheetController('ok');
    const gmStore = {};
    const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const { page, errors, inject } = await mountScenario(context, source, meta.grants, controller, gmStore);
    const btn = page.locator('.mxm-main-btn');
    const panel = page.locator('.mxm-panel');
    const card = page.locator('.mxm-contributor-data-wrapper');

    await page.goto('https://curators.musixmatch.com/tool?commontrack_id=11');
    await inject();
    await page.waitForTimeout(850);
    await btn.click();
    await panel.locator('.mxm-most-recent').waitFor({ state: 'visible' });
    await maybeShot(page, 'panel.png');

    // Verify direct anonymous GET to the shared sheet
    assert.ok(controller.requests.length >= 1, 'Expected at least one shared sheet GM_xmlhttpRequest');
    for (const req of controller.requests) assertAnonymousSharedSheetRequest(req);

    // Core smoke assertions preserved from check.mjs
    assert.equal((await panel.innerText()).match(/Maya Chen/g)?.length, 1);
    assert.equal(await page.locator('a[href^="javascript:"],a[href^="data:"],img[src=x]').count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);

    // Expand Most Recent to verify unwrapped Musixmatch + Slack links & XSS-safe note
    const recentToggle = panel.locator('.mxm-most-recent .mxm-who');
    await recentToggle.click();
    assert.equal(await recentToggle.getAttribute('aria-expanded'), 'true');
    const mayaLinks = await getMostRecentLinks(page);
    assert.ok(!mayaLinks.some(href => href.includes('google.com/url')), `Links should be unwrapped: ${mayaLinks.join(', ')}`);
    assert.ok(mayaLinks.includes('https://www.musixmatch.com/profile/maya-chen-synth'), `Missing MXM link: ${mayaLinks.join(', ')}`);
    assert.ok(mayaLinks.includes('https://lyricscurators.slack.com/team/U00SYNTH001'), `Missing Slack link: ${mayaLinks.join(', ')}`);

    await panel.locator('.mxm-theme-toggle').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('mxmTheme')), 'light');
    await panel.locator('.mxm-load-more').click();
    assert.equal(await panel.locator('.mxm-contributor-entry').count(), 32);
    await btn.click({ button: 'right' });
    await page.locator('.mxm-menu').getByText('Reset Panel Size').click();

    // Non-English Send button + Go back / Proceed Anyway / Set My Name
    await page.locator('#send').evaluate(el => { el.innerText = 'Enviar'; });
    await page.locator('#send').click();
    await page.locator('#mxm-overwrite-title').waitFor({ state: 'visible' });
    await maybeShot(page, 'warning.png');
    await page.locator('#mxm-cancel-overwrite').click();
    assert.equal(await page.evaluate(() => window.sent), 0);
    await page.locator('#send').click();
    await page.locator('#mxm-confirm-overwrite').click();
    assert.equal(await page.evaluate(() => window.sent), 1);
    await page.evaluate(() => {
      localStorage.setItem('mxmMyName', 'Maya Chen');
      document.querySelector('#send').click();
      localStorage.removeItem('mxmMyName');
    });
    assert.equal(await page.evaluate(() => window.sent), 2);

    // Track switch race (22 slow -> 33 fast)
    await page.evaluate(() => history.pushState({}, '', '?commontrack_id=22'));
    await page.waitForTimeout(550);
    await page.evaluate(() => history.pushState({}, '', '?commontrack_id=33'));
    await page.waitForTimeout(1350);
    if (!await panel.isVisible()) await btn.click();
    assert.match(await panel.innerText(), /Other 33/);
    await assertSendAllowed(page);
    assert.equal(await card.count(), 1);
    assert.match(await card.innerText(), /Other 33/);

    // Assistant card hide/reopen/clone/home
    await page.evaluate(() => { document.querySelector('#scroll').style.display = 'none'; studio.style.height = '52px'; });
    await page.waitForTimeout(650);
    assert.equal(await card.isVisible(), false);
    await page.evaluate(() => { document.querySelector('#scroll').style.display = 'block'; studio.style.height = '650px'; });
    await page.waitForTimeout(700);
    assert.equal(await card.isVisible(), true);
    await page.evaluate(() => {
      const x = document.querySelector('#scroll');
      x.querySelector('.mxm-contributor-data-wrapper')?.remove();
      x.replaceWith(x.cloneNode(true));
    });
    await page.waitForTimeout(700);
    assert.equal(await card.count(), 1);

    // General fallback rule: Maya Chen on French track matches All -> Yes
    await switchTrack(page, '44', 'Maya Chen', 'allowed');
    await assertSendAllowed(page);

    // Brazilian Portuguese matching: Ana Silva on pt-BR matches Brazilian Portuguese -> No / Notify
    await switchTrack(page, '55', 'Ana Silva', 'no / notify');
    await panel.locator('.mxm-most-recent .mxm-who').click();
    const anaBrStatus = await getMostRecentStatusBlob(page);
    assert.match(anaBrStatus, /no \/ notify/i, `Expected No / Notify for pt-BR, got: ${anaBrStatus}`);
    assert.match(anaBrStatus, /it would be nice to notify/i, `Expected legend notification wording for No / Notify, got: ${anaBrStatus}`);
    await assertSendBlocked(page);

    // Plain Portuguese matching: Ana Silva on pt matches Portuguese -> Yes
    await switchTrack(page, '66', 'Ana Silva', 'allowed');
    await assertSendAllowed(page);

    // Short "Brazilian" label matching on pt-BR
    await switchTrack(page, '77', 'Carlos Mendes', 'no / notify');
    await panel.locator('.mxm-most-recent .mxm-who').click();
    assert.match(await getMostRecentStatusBlob(page), /it would be nice to notify/i, 'Expected legend notify metadata for Carlos Mendes');
    await assertSendBlocked(page);

    // Musixmatch-only row + No / Notify
    await switchTrack(page, '88', 'Samira Patel', 'no / notify');
    await panel.locator('.mxm-most-recent .mxm-who').click();
    const samiraLinks = await getMostRecentLinks(page);
    assert.ok(samiraLinks.includes('https://www.musixmatch.com/profile/samira-patel-synth'));
    assert.ok(!samiraLinks.some(href => href.includes('slack.com')));
    assert.match(await getMostRecentStatusBlob(page), /it would be nice to notify/i, 'Expected legend notify metadata for Samira Patel');
    await assertSendBlocked(page);

    // Slack-only row + Staff discretion (no overwrite block)
    await switchTrack(page, '99', 'Devon Lee', 'staff');
    await panel.locator('.mxm-most-recent .mxm-who').click();
    const devonLinks = await getMostRecentLinks(page);
    assert.ok(!devonLinks.some(href => href.includes('musixmatch.com')));
    assert.ok(devonLinks.includes('https://lyricscurators.slack.com/team/U00SYNTH004'));
    assert.match(await getMostRecentStatusBlob(page), /staff/i);
    await assertSendAllowed(page);

    // Name normalization ("Luca R." in sheet vs "Luca Rossi" in history) + neither link
    await switchTrack(page, '100', 'Luca Rossi', 'ask first');
    await panel.locator('.mxm-most-recent .mxm-who').click();
    const lucaLinks = await getMostRecentLinks(page);
    assert.equal(lucaLinks.length, 0);
    await assertSendBlocked(page);

    // Return to /home hides button and card
    await page.evaluate(() => history.pushState({}, '', '/home'));
    await page.waitForTimeout(650);
    assert.equal(await card.isVisible(), false);
    assert.equal(await btn.isVisible(), false);

    // Verify something beyond mxmTheme/mxmPanelWidth/mxmMyName was persisted
    const persistedKeys = await page.evaluate(() => Object.keys(localStorage));
    const nonUiKeys = persistedKeys.filter(k => !['mxmTheme', 'mxmPanelWidth', 'mxmMyName'].includes(k));
    assert.ok(nonUiKeys.length > 0 || Object.keys(gmStore).length > 0, 'Expected persistent last-known-good permission cache in storage');

    // Reload with HTTP 500 -> last-known-good cache survives + stale indicator shown
    controller.mode = 'http500';
    let completedBefore = controller.completed;
    await page.goto('https://curators.musixmatch.com/tool?commontrack_id=11');
    await inject();
    await btn.waitFor({ state: 'visible' });
    await page.waitForTimeout(550);
    await btn.click();
    await panel.locator('.mxm-most-recent').waitFor({ state: 'visible' });
    await waitForRefreshAfter(page, controller, completedBefore);
    assert.match(await panel.locator('.mxm-most-recent').innerText(), /ask first/i, 'Cached Ask first missing during HTTP 500');
    assert.match(await getStaleIndicatorText(page), STALE_INDICATOR_RE, 'Expected stale indicator after HTTP 500 fallback');
    await assertSendBlocked(page);

    // Reload with Google sign-in HTML (200 OK) -> must NOT clobber cache + stale indicator shown
    controller.mode = 'loginHtml';
    completedBefore = controller.completed;
    await page.goto('https://curators.musixmatch.com/tool?commontrack_id=11');
    await inject();
    await btn.waitFor({ state: 'visible' });
    await page.waitForTimeout(550);
    await btn.click();
    await panel.locator('.mxm-most-recent').waitFor({ state: 'visible' });
    await waitForRefreshAfter(page, controller, completedBefore);
    assert.match(await panel.locator('.mxm-most-recent').innerText(), /ask first/i, 'Cached Ask first clobbered by sign-in HTML');
    assert.match(await getStaleIndicatorText(page), STALE_INDICATOR_RE, 'Expected stale indicator after sign-in HTML fallback');
    await assertSendBlocked(page);

    // Recover with fresh updated 200 OK HTML -> stale indicator clears & updated row takes effect
    controller.mode = 'updated';
    completedBefore = controller.completed;
    await page.locator('.mxm-refresh-btn').click();
    await waitForRefreshAfter(page, controller, completedBefore);
    await page.waitForFunction(() => {
      const mostRecent = document.querySelector('.mxm-most-recent');
      return mostRecent && /allowed/i.test(mostRecent.innerText || '');
    }, null, { timeout: 4000 });
    await panel.locator('.mxm-most-recent .mxm-who').click();
    assert.match(await panel.locator('.mxm-most-recent').innerText(), /Fresh sheet note 2026/);
    assert.ok(!STALE_INDICATOR_RE.test(await getStaleIndicatorText(page)), 'Stale indicator should clear after successful refresh');
    await assertSendAllowed(page);

    for (const req of controller.requests) assertAnonymousSharedSheetRequest(req);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Scenario 2: Unsafe Google-redirect links (javascript:, data:) and HTML injection in notes
  {
    const controller = createSheetController('security');
    const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const { page, errors, inject } = await mountScenario(context, source, meta.grants, controller);
    await page.goto('https://curators.musixmatch.com/tool?commontrack_id=101');
    await inject();
    await page.waitForTimeout(650);
    await page.locator('.mxm-main-btn').click();
    await page.locator('.mxm-most-recent').waitFor({ state: 'visible' });
    await page.locator('.mxm-most-recent .mxm-who').click();
    assert.equal(await page.locator('a[href^="javascript:"],a[href^="data:"],img[src=x]').count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal((await getMostRecentLinks(page)).length, 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Scenario 3: Cold start timeout (no cache)
  {
    const controller = createSheetController('timeout');
    const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const { page, errors, inject } = await mountScenario(context, source, meta.grants, controller);
    await page.goto('https://curators.musixmatch.com/tool?commontrack_id=11');
    await inject();
    await page.waitForTimeout(650);
    await page.locator('.mxm-main-btn').click();
    await page.locator('.mxm-most-recent').waitFor({ state: 'visible' });
    assert.match(await page.locator('.mxm-most-recent').innerText(), /Maya Chen/);
    assert.match(await page.locator('.mxm-most-recent').innerText(), /no info/i);
    await assertSendAllowed(page);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Scenario 4: Cold start malformed HTML (no cache)
  {
    const controller = createSheetController('malformed');
    const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    const { page, errors, inject } = await mountScenario(context, source, meta.grants, controller);
    await page.goto('https://curators.musixmatch.com/tool?commontrack_id=11');
    await inject();
    await page.waitForTimeout(650);
    await page.locator('.mxm-main-btn').click();
    await page.locator('.mxm-most-recent').waitFor({ state: 'visible' });
    assert.match(await page.locator('.mxm-most-recent').innerText(), /Maya Chen/);
    assert.match(await page.locator('.mxm-most-recent').innerText(), /no info/i);
    await assertSendAllowed(page);
    assert.deepEqual(errors, []);
    await context.close();
  }

  console.log('PASS');
} finally {
  await browser.close();
}
