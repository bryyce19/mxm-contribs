// ==UserScript==
// @name         Musixmatch-Contributor-Viewer
// @author       Bryce
// @namespace    http://tampermonkey.net/
// @version      5.6.0
// @description  View contributor history and overwrite preferences in Musixmatch Studio.
// @icon         https://raw.githubusercontent.com/bryyce19/mxm-contribs/refs/heads/main/img/finallogosquare.png
// @match        https://curators.musixmatch.com/*
// @match        https://curators-beta.musixmatch.com/*
// @grant        GM_xmlhttpRequest
// @connect      musixmatch.com
// @connect      docs.google.com
// @updateURL    https://github.com/bryyce19/mxm-contribs/raw/refs/heads/main/Musixmatch-Contributor-Viewer.user.js
// @downloadURL  https://github.com/bryyce19/mxm-contribs/raw/refs/heads/main/Musixmatch-Contributor-Viewer.user.js
// ==/UserScript==

(function () {
  'use strict';
  if (window.name === 'mxm-profile-preview' && window !== window.top) return;

  const SHEET_ID = '1nwL399kduU9pGyRBNgDcOhwt1DlQ5kSWI_Bj7jByJKE';
  const SHEET_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/htmlview/sheet?gid=0`;
  const PERMISSION_CACHE_KEY = 'mxmPermissionCacheV1';
  const PERMISSION_CACHE_VERSION = 1;
  const ALLOWED_MXM_HOSTS = new Set(['www.musixmatch.com', 'musixmatch.com']);
  const ALLOWED_SLACK_HOSTS = new Set(['musixmatch-community.slack.com', 'lyricscurators.slack.com']);
  const GOOGLE_REDIRECT_HOSTS = new Set(['www.google.com', 'google.com']);
  const roleIcons = {
    specialist: 'https://github.com/bryyce19/mxm-contribs/blob/main/img/spec1.png?raw=true',
    curator: 'https://github.com/bryyce19/mxm-contribs/blob/main/img/curator1.png?raw=true',
    fallback: 'https://github.com/bryyce19/mxm-contribs/blob/main/img/grad1.png?raw=true'
  };
  const emojiFallback = { editor: '✍️', admin: '🛡' };
  let lastLyricsUrl = '', lastTaskId = '',
    isDark = localStorage.getItem('mxmTheme') === null ? true : localStorage.getItem('mxmTheme') === 'dark',
    permissionData = Object.create(null);
  let permissionRowCount = 0;
  let lastPermissionFetch = 0;
  let permissionCacheSource = 'none'; // 'none' | 'live' | 'cache'
  let permissionFetchFailed = false;
  let permissionFetchError = '';
  let permissionFetchPromise = null;
  let permissionVersion = 0;
  let permissionRowsSignature = '';
  let lastPermissionRowsChanged = false;
  const PERMISSION_CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
  let confirmedSendButton = null;
  let debugMode = false;
  let currentPageContributors = []; // track contributors for current page only
  // Simple resize variables
  let isResizing = false;
  let startX = 0;
  let startWidth = 0;
  const MIN_WIDTH = 300; // Minimum width

  // Opt-in diagnostic logging
  const debugLog = (...args) => {
    if (debugMode) {
      const timestamp = new Date().toISOString();
      const location = new Error().stack.split('\n')[2].trim();
      console.log(`[MXM Debug ${timestamp}]`, ...args);
      console.log(`[MXM Debug Location] ${location}`);

      // Log additional context if available
      if (args[0]?.includes('Error') || args[0]?.includes('Failed')) {
        console.log('[MXM Debug Context]', {
          currentPage: window.location.href,
          lastLyricsUrl,
          lastTaskId,
          currentContributors: currentPageContributors,
          permissionDataSize: Object.keys(permissionData).length,
          confirmedSendButton,
          isDark
        });
      }
    }
  };

  // Add debug state tracking
  const debugState = {
    lastAction: null,
    lastError: null,
    actionCount: 0,
    errorCount: 0,
    startTime: Date.now()
  };

  // Enhanced error logging
  const debugError = (error, context = {}) => {
    if (debugMode) {
      debugState.lastError = error;
      debugState.errorCount++;

      console.error('[MXM Debug Error]', {
        error: error.toString(),
        stack: error.stack,
        context,
        state: {
          ...debugState,
          uptime: Date.now() - debugState.startTime
        }
      });
    }
  };

  // Add performance tracking
  const debugPerformance = (label, startTime) => {
    if (debugMode) {
      const duration = Date.now() - startTime;
      console.log(`[MXM Debug Performance] ${label}: ${duration}ms`);
    }
  };

  const PERMISSION_EMOJI_RE = /(?:\p{Extended_Pictographic}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Emoji_Modifier}|[\uFE0E\uFE0F])*(?:\u200D\p{Extended_Pictographic}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Emoji_Modifier}|[\uFE0E\uFE0F])*)*|\p{Regional_Indicator}+|[#*0-9][\uFE0E\uFE0F]?\u20E3)/gu;
  const PERMISSION_EMOJI_MOD_RE = /[\uFE0E\uFE0F]|\p{Emoji_Modifier}/gu;
  const normalizePermissionName = name => String(name ?? '')
    .replace(PERMISSION_EMOJI_RE, ' ')
    .replace(PERMISSION_EMOJI_MOD_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  const normalizeName = name => {
    const cleaned = normalizePermissionName(name);
    if (!cleaned) return '';
    const parts = cleaned.split(' ').filter(part => part.length > 0);
    if (parts.length === 0) return '';
    if (parts.length === 1) return parts[0];

    // Handle cases where second part is just a single letter (with or without period)
    const secondPart = parts[1].replace(/\.$/, ''); // Remove trailing period
    if (secondPart.length === 1) {
      return `${parts[0]} ${secondPart}`;
    }
    if (secondPart.length > 1) {
      return `${parts[0]} ${secondPart[0]}`;
    }
    // If secondPart is empty, just return the first part
    return parts[0];
  };

  const cleanSheetText = (value, preserveNewlines = false) => {
    const stripped = String(value ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '');
    if (preserveNewlines) {
      return stripped
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .trim();
    }
    return stripped.replace(/\s+/g, ' ').trim();
  };

  const parseSheetName = (rawSpecialist) => {
    const text = cleanSheetText(rawSpecialist);
    if (!text) return '';
    return text.split(/\s*\/\s*|\s+@/)[0].replace(/\s+/g, ' ').trim();
  };

  const classifyValidatedSheetUrl = (parsed) => {
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_MXM_HOSTS.has(host) && /^\/profile\/[A-Za-z0-9._~-]+\/?$/.test(parsed.pathname)) {
      return { type: 'musixmatch', url: parsed.href };
    }
    if (ALLOWED_SLACK_HOSTS.has(host) && /^\/(?:team|archives)\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)) {
      return { type: 'slack', url: parsed.href };
    }
    return null;
  };

  const unwrapAndClassifySheetLink = (rawHref) => {
    if (typeof rawHref !== 'string') return null;
    const trimmed = rawHref.trim();
    if (!trimmed) return null;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
    if (GOOGLE_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase()) && parsed.pathname === '/url') {
      const target = (parsed.searchParams.get('q') || parsed.searchParams.get('url') || '').trim();
      if (!target) return null;
      try {
        parsed = new URL(target);
      } catch {
        return null;
      }
      // Do not follow nested redirects.
      return classifyValidatedSheetUrl(parsed);
    }
    return classifyValidatedSheetUrl(parsed);
  };

  const sanitizePermissionLink = (rawHref, expectedType) => {
    const classified = unwrapAndClassifySheetLink(rawHref);
    return classified && classified.type === expectedType ? classified.url : '';
  };

  const sanitizePermissionRow = (row) => {
    if (!row || typeof row !== 'object') return null;
    const name = cleanSheetText(row.name);
    if (!name) return null;
    return {
      language: cleanSheetText(row.language),
      name,
      permission: cleanSheetText(row.permission).toLowerCase(),
      note: cleanSheetText(row.note, true),
      musixmatch_link: sanitizePermissionLink(row.musixmatch_link, 'musixmatch'),
      slack_link: sanitizePermissionLink(row.slack_link, 'slack')
    };
  };

  const isAllowedSheetResponseUrl = (url) => {
    if (typeof url !== 'string' || !url.trim()) return true;
    try {
      const parsed = new URL(url.trim());
      return parsed.protocol === 'https:'
        && !parsed.username
        && !parsed.password
        && !parsed.port
        && parsed.hostname.toLowerCase() === 'docs.google.com'
        && parsed.pathname.startsWith(`/spreadsheets/d/${SHEET_ID}/`);
    } catch {
      return false;
    }
  };

  const parsePermissionSheet = (html) => {
    if (typeof html !== 'string' || !html.trim()) {
      throw new Error('Empty spreadsheet response');
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tables = [...doc.querySelectorAll('table.waffle')];
    if (!tables.length) {
      throw new Error('Spreadsheet table not found');
    }

    let headerValidated = false;
    let headerHasRowNum = false;
    const records = [];

    for (const table of tables) {
      const rows = table.tBodies.length
        ? [...table.tBodies].flatMap((tb) => [...tb.rows])
        : [...table.rows].filter((r) => r.parentElement?.tagName !== 'THEAD');

      for (const tr of rows) {
        const cells = [...tr.cells];
        if (!cells.length || cells.every((c) => c.classList.contains('freezebar-cell'))) continue;

        const firstIsRowNum = cells[0].tagName === 'TH' && /^\d*$/.test(cleanSheetText(cells[0].textContent));
        const offset = headerValidated ? (headerHasRowNum ? 1 : 0) : (firstIsRowNum ? 1 : 0);
        if (headerValidated && headerHasRowNum && cells[0].tagName !== 'TH') continue;
        if (cells.length < offset + 3) continue;

        const aText = cleanSheetText(cells[offset]?.textContent);
        const bText = cleanSheetText(cells[offset + 1]?.textContent);
        const cText = cleanSheetText(cells[offset + 2]?.textContent);
        const dText = cells[offset + 3] ? cleanSheetText(cells[offset + 3].textContent, true) : '';
        if (!aText && !bText && !cText && !dText) continue;

        if (!headerValidated) {
          if (cells.length < offset + 4) {
            throw new Error('Unexpected spreadsheet headers');
          }
          for (let i = offset; i < offset + 4; i++) {
            if (cells[i].colSpan > 1 || cells[i].rowSpan > 1) {
              throw new Error('Unexpected merged header cell');
            }
          }
          const hA = aText.toLowerCase();
          const hB = bText.toLowerCase();
          const hC = cText.toLowerCase();
          const hD = dText.toLowerCase();
          if (hA !== 'language' || hB !== 'specialist' || !/^permission\b/.test(hC) || !/^notes?\b/.test(hD)) {
            throw new Error('Unexpected spreadsheet headers');
          }
          headerValidated = true;
          headerHasRowNum = firstIsRowNum;
          continue;
        }

        if (cells[offset].colSpan > 1 || cells[offset + 1].colSpan > 1 || cells[offset + 2].colSpan > 1) {
          throw new Error('Unexpected merged spreadsheet cell');
        }

        const name = parseSheetName(bText);
        if (!name) continue;

        let musixmatch_link = '';
        let slack_link = '';
        cells[offset + 1].querySelectorAll('a[href]').forEach((anchor) => {
          const link = unwrapAndClassifySheetLink(anchor.getAttribute('href'));
          if (!link) return;
          if (link.type === 'musixmatch' && !musixmatch_link) musixmatch_link = link.url;
          if (link.type === 'slack' && !slack_link) slack_link = link.url;
        });

        records.push({
          language: aText,
          name,
          permission: cText.toLowerCase(),
          note: dText,
          musixmatch_link,
          slack_link
        });
      }
    }

    if (!headerValidated) {
      throw new Error('Spreadsheet headers not found');
    }
    if (!records.length) {
      throw new Error('No permission records found');
    }
    return records;
  };

  const buildPermissionMap = (rows) => {
    const data = Object.create(null);
    rows.forEach((row) => {
      const key = normalizePermissionName(row.name);
      if (!key) return;

      const entry = {
        permission: (row.permission || '').trim().toLowerCase(),
        note: row.note || '',
        language: row.language || '',
        musixmatch_link: row.musixmatch_link || '',
        slack_link: row.slack_link || ''
      };

      // Store under raw key (lowercased)
      if (!data[key]) data[key] = [];
      data[key].push(entry);

      // Also store under normalized key to handle "Name M." vs "Name M" issues
      const normalizedKey = normalizeName(row.name);
      if (normalizedKey && normalizedKey !== key) {
        if (!data[normalizedKey]) data[normalizedKey] = [];
        data[normalizedKey].push(entry);
      }
    });
    return data;
  };

  const applyPermissionSnapshot = (rows, fetchedAt, source) => {
    const signature = JSON.stringify(rows);
    const rowsChanged = signature !== permissionRowsSignature;
    permissionData = buildPermissionMap(rows);
    permissionRowCount = rows.length;
    lastPermissionFetch = fetchedAt;
    permissionCacheSource = source;
    permissionRowsSignature = signature;
    permissionVersion++;
    return rowsChanged;
  };

  const readPermissionCache = () => {
    try {
      const raw = localStorage.getItem(PERMISSION_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (parsed.version !== PERMISSION_CACHE_VERSION || parsed.sourceUrl !== SHEET_URL) return null;
      if (!Number.isFinite(parsed.fetchedAt) || parsed.fetchedAt <= 0) return null;
      if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
      const rows = parsed.rows.map(sanitizePermissionRow).filter(Boolean);
      if (!rows.length) return null;
      return { fetchedAt: parsed.fetchedAt, rows };
    } catch (error) {
      debugError(error, { context: 'readPermissionCache' });
      return null;
    }
  };

  const writePermissionCache = (rows, fetchedAt) => {
    try {
      localStorage.setItem(PERMISSION_CACHE_KEY, JSON.stringify({
        version: PERMISSION_CACHE_VERSION,
        sourceUrl: SHEET_URL,
        fetchedAt,
        rows
      }));
    } catch (error) {
      debugError(error, { context: 'writePermissionCache' });
    }
  };

  const hydratePermissionCache = () => {
    if (permissionRowCount > 0) return;
    const cached = readPermissionCache();
    if (!cached) return;
    applyPermissionSnapshot(cached.rows, cached.fetchedAt, 'cache');
    debugLog(`Hydrated ${cached.rows.length} permission records from cache`);
  };

  const isPermissionCacheFresh = (now = Date.now()) => (
    permissionRowCount > 0 &&
    !permissionFetchFailed &&
    lastPermissionFetch > 0 &&
    lastPermissionFetch <= now + 60 * 1000 &&
    (now - lastPermissionFetch) < PERMISSION_CACHE_DURATION
  );

  const formatPermissionCacheTime = (timestamp) => {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
    const dt = mxFormatDateTime(new Date(timestamp));
    if (dt.date === '—') return '';
    return dt.time ? `${dt.date}, ${dt.time}` : dt.date;
  };

  const getPermissionCacheBannerState = (now = Date.now()) => {
    if (permissionRowCount > 0) {
      const isExpired = lastPermissionFetch <= 0
        || lastPermissionFetch > now + 60 * 1000
        || (now - lastPermissionFetch) >= PERMISSION_CACHE_DURATION;
      if (permissionFetchFailed || (permissionCacheSource === 'cache' && isExpired && !permissionFetchPromise)) {
        const savedAt = formatPermissionCacheTime(lastPermissionFetch);
        return {
          kind: 'stale',
          text: savedAt ? `Using cached preferences · Saved ${savedAt}` : 'Using cached preferences',
          note: savedAt ? `Using cached preferences (saved ${savedAt}).` : 'Using cached preferences.',
          error: permissionFetchError
        };
      }
      return null;
    }
    if (permissionFetchFailed) {
      return {
        kind: 'error',
        text: 'Couldn’t load preferences.',
        note: 'Preferences unavailable.',
        error: permissionFetchError
      };
    }
    return null;
  };

  hydratePermissionCache();

  const fetchPermissionData = ({ force = false } = {}) => {
    const startTime = Date.now();
    if (permissionFetchPromise) return permissionFetchPromise;

    const now = Date.now();
    if (!force && isPermissionCacheFresh(now)) {
      debugLog('Using fresh permission data cache');
      debugPerformance('Permission data cache hit', startTime);
      return Promise.resolve(permissionData);
    }

    debugLog('Fetching permission data...');
    const previousSignature = permissionRowsSignature;
    lastPermissionRowsChanged = false;

    permissionFetchPromise = new Promise((resolve) => {
      const fail = (reason, error) => {
        permissionFetchFailed = true;
        permissionFetchError = reason;
        permissionVersion++;
        if (error) debugError(error, { url: SHEET_URL, reason });
        else debugLog('Permission fetch failed:', reason);
        resolve(permissionData);
      };

      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: SHEET_URL,
          anonymous: true,
          timeout: 12000,
          ontimeout: () => fail('Permission sheet request timed out'),
          onerror: (error) => fail('Couldn’t reach permission sheet', error),
          onload: (res) => {
            try {
              if (!(res && res.status >= 200 && res.status < 300)) {
                fail(`Permission sheet returned ${res?.status ?? 'no status'}`);
                return;
              }
              if (!isAllowedSheetResponseUrl(res.finalUrl)) {
                fail('Unexpected spreadsheet redirect');
                return;
              }
              const rows = parsePermissionSheet(res.responseText);
              const fetchedAt = Date.now();
              permissionFetchFailed = false;
              permissionFetchError = '';
              applyPermissionSnapshot(rows, fetchedAt, 'live');
              lastPermissionRowsChanged = permissionRowsSignature !== previousSignature;
              writePermissionCache(rows, fetchedAt);
              debugLog(`Successfully loaded ${rows.length} permission records for ${Object.keys(permissionData).length} lookup keys`);
              debugPerformance('Permission data fetch', startTime);
              resolve(permissionData);
            } catch (error) {
              fail(error?.message || 'Couldn’t parse permission sheet', error);
            }
          }
        });
      } catch (error) {
        fail(error?.message || 'Couldn’t request permission sheet', error);
      }
    }).finally(() => {
      permissionFetchPromise = null;
    });

    return permissionFetchPromise;
  };

  // --- SHARED HELPERS & STYLES ---
  const MXM_ICONS = {
    search: '<circle cx="10" cy="10" r="6.75"/><path d="m15 15 6 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    moon: '<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>',
    clip: '<rect x="8" y="2" width="8" height="5" rx="1.6"/><path d="M8 4.5H6a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6.5a2 2 0 0 0-2-2h-2"/>',
    x: '<path d="m6 6 12 12M6 18 18 6"/>',
    ask: '<path d="M7 13V6a1.5 1.5 0 0 1 3 0v5-7.5a1.5 1.5 0 0 1 3 0V11 5a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-12 4l-4-6a1.6 1.6 0 0 1 2.6-1.8L7 13Z"/>',
    no: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    yes: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0m-4 8v2"/>',
    users: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-18a4 4 0 0 1 0 8m2 3a5 5 0 0 1 4 5v2"/>',
    profile: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="9" r="3"/><path d="M5 19c2-6 12-6 14 0"/>',
    slack: '<g stroke-width="3.8"><path d="M9 3v6M3 9h.1M15 9h6M15 3h.1M15 15v6M21 15h-.1M9 15H3M9 21h-.1"/></g>',
    arrow: '<path d="M6 18 18 6H7m11 0v11"/>',
    site: '<circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/>',
    book: '<path d="M12 6c-3-2-6-2-10-2v15q6-1 10 1 4-2 10-1V4q-6 0-10 2v14"/>',
    bug: '<rect x="7" y="6" width="10" height="15" rx="5"/><path d="M3 8l4 2m10 0 4-2M3 14h4m10 0h4M3 20l4-2m10 0 4 2M8 3l2 3m6-3-2 3"/>',
    size: '<path d="m3 12 4-4m-4 4 4 4m14-4-4-4m4 4-4 4M3 12h18"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    staff: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
    alert: '<path d="M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3.5h.01"/>',
    code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-2-13-4 16"/>',
    bulb: '<path d="M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.7.5 1 1.3 1 2.1h5c0-.8.3-1.6 1-2.1A6 6 0 0 0 12 3Z"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>'
  };

  const MXM_STATUS = {
    ask: ['ask', 'Ask first', 'Ask before overwriting', 'ask'],
    no: ['no', 'Don’t overwrite', 'Does not allow overwrites', 'no'],
    'no opinion': ['info', 'No opinion', 'No overwrite opinion stated', 'unknown'],
    yes: ['yes', 'Allowed', 'Allows overwrites', 'yes'],
    staff: ['staff', 'Staff', 'Overwrite at your discretion', 'staff']
  };

  const mxHas = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  const mxEscape = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));

  const mxSafeUrl = (value) => {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!/^(https?:)?\/\//i.test(trimmed)) return '';
    try {
      const parsed = new URL(trimmed, window.location.href);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
    } catch {
      return '';
    }
  };

  const mxIcon = (key, className = '') => {
    if (!mxHas(MXM_ICONS, key)) return '';
    const cls = className ? `mxm-icon ${mxEscape(className)}` : 'mxm-icon';
    return `<svg aria-hidden="true" class="${cls}" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${MXM_ICONS[key]}</svg>`;
  };

  const mxStatus = (permission) => {
    const key = normalizePermission(permission);
    const [iconKey, label, title, mod] = mxHas(MXM_STATUS, key)
      ? MXM_STATUS[key]
      : ['info', 'No info', 'No overwrite info', 'unknown'];
    return `<span class="mxm-status mxm-status-${mod}" aria-label="${mxEscape(title)}" title="${mxEscape(title)}">${mxIcon(iconKey)}${mxEscape(label)}</span>`;
  };

  const mxContacts = (entry) => {
    if (!entry) return '';
    const links = [
      ['profile', 'Profile', mxSafeUrl(entry.musixmatch_link)],
      ['slack', 'Slack', mxSafeUrl(entry.slack_link)]
    ].filter(([, , href]) => href);
    if (!links.length) return '';
    return `<div class="mxm-links">${links.map(([iconKey, label, href]) =>
      `<a class="mxm-link" href="${mxEscape(href)}" target="_blank" rel="noopener noreferrer">${mxIcon(iconKey)}${mxEscape(label)}${mxIcon('arrow', 'mxm-icon-arrow')}</a>`
    ).join('')}</div>`;
  };

  const mxRole = (contributor) => {
    const rawRole = String(contributor?.role ?? '').trim();
    const roleKey = rawRole.toLowerCase();
    const label = rawRole ? rawRole.charAt(0).toUpperCase() + rawRole.slice(1) : 'Contributor';
    const src = mxHas(roleIcons, roleKey)
      ? roleIcons[roleKey]
      : (mxHas(emojiFallback, roleKey) ? emojiFallback[roleKey] : roleIcons.fallback);
    const safeSrc = mxSafeUrl(src);
    if (safeSrc) {
      return `<img class="mxm-role-icon" src="${mxEscape(safeSrc)}" alt="${mxEscape(label)}" title="${mxEscape(label)}" draggable="false">`;
    }
    return `<span class="mxm-role-icon" role="img" aria-label="${mxEscape(label)}" title="${mxEscape(label)}">${mxEscape(src)}</span>`;
  };

  // Use the recording's lyrics language, never the browser or Studio UI locale.
  let trackLanguages = [];
  let trackLanguageLabel = '';
  const normalizePermission = value => String(value ?? '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^no\s*\/\s*notify$/, 'no');
  const isWarningPermission = permission =>
    permission === 'no' || permission === 'ask';
  const languageKey = value => String(value ?? '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .toLowerCase()
    .replaceAll('_', '-')
    .replace(/\s+/g, ' ');
  // Maps sheet language names, ISO 639 codes, and verified Musixmatch identifiers
  // (e.g. z1 for Traditional Chinese). Avoids ISO collisions such as br (Breton).
  const MXM_LANGUAGE_ALIASES = Object.create(null);
  [
    ['ar', ['arabic', 'ara']],
    ['as', ['assamese', 'asm']],
    ['bn', ['bengali', 'ben', 'bangla']],
    ['bcl', ['bikol', 'bik', 'central bikol']],
    ['pt-br', ['brazilian', 'brazilian portuguese', 'portuguese (brazil)', 'portuguese (brazilian)', 'portuguese - brazil', 'portuguese-brazil', 'portuguese brazil', 'portuguese, brazil', 'portuguese, brazilian']],
    ['bg', ['bulgarian', 'bul']],
    ['ceb', ['cebuano']],
    ['zh', ['chinese', 'zho', 'chi', 'z1', 'cmn', 'mandarin', 'mandarin chinese', 'simplified chinese', 'traditional chinese', 'chinese (simplified)', 'chinese (traditional)', 'chinese - simplified', 'chinese - traditional']],
    ['hr', ['croatian', 'hrv']],
    ['cs', ['czech', 'ces', 'cze']],
    ['da', ['danish', 'dan']],
    ['nl', ['dutch', 'nld', 'dut']],
    ['en', ['english', 'eng']],
    ['fi', ['finnish', 'fin']],
    ['fr', ['french', 'fra', 'fre']],
    ['de', ['german', 'deu', 'ger']],
    ['el', ['greek', 'ell', 'gre', 'modern greek']],
    ['ht', ['haitian', 'hat', 'haitian creole', 'haitian, haitian creole', 'kreyol ayisyen']],
    ['bgc', ['haryanvi']],
    ['ha', ['hausa', 'hau']],
    ['he', ['hebrew', 'heb', 'iw']],
    ['hi', ['hindi', 'hin']],
    ['hu', ['hungarian', 'hun']],
    ['ig', ['igbo', 'ibo']],
    ['id', ['indonesian', 'ind', 'in', 'bahasa indonesia']],
    ['it', ['italian', 'ita']],
    ['ja', ['japanese', 'jpn']],
    ['jv', ['javanese', 'jav']],
    ['kn', ['kannada', 'kan']],
    ['ko', ['korean', 'kor']],
    ['ln', ['lingala', 'lin']],
    ['ms', ['malay', 'msa', 'may', 'bahasa melayu']],
    ['ml', ['malayalam', 'mal']],
    ['mr', ['marathi', 'mar']],
    ['ne', ['nepali', 'nep']],
    ['no', ['norwegian', 'nor', 'nb', 'nn', 'nob', 'nno', 'norwegian bokmal', 'norwegian nynorsk', 'norwegian (bokmal)', 'norwegian (nynorsk)', 'bokmal', 'nynorsk']],
    ['or', ['odia', 'ori', 'oriya']],
    ['fa', ['persian', 'fas', 'per', 'farsi']],
    ['pl', ['polish', 'pol']],
    ['pt', ['portuguese', 'por']],
    ['pt-pt', ['european portuguese', 'portuguese (portugal)', 'portuguese - portugal', 'portuguese-portugal', 'portuguese portugal', 'portuguese, portugal']],
    ['pa', ['punjabi', 'pan', 'panjabi', 'punjabi, panjabi']],
    ['ro', ['romanian', 'ron', 'rum']],
    ['ru', ['russian', 'rus']],
    ['sa', ['sanskrit', 'san']],
    ['sn', ['shona', 'sna']],
    ['sk', ['slovak', 'slk', 'slo']],
    ['es', ['spanish', 'spa', 'castilian', 'spanish, castilian']],
    ['su', ['sundanese', 'sun']],
    ['sv', ['swedish', 'swe']],
    ['tl', ['tagalog', 'tgl', 'fil', 'filipino']],
    ['ta', ['tamil', 'tam']],
    ['te', ['telugu', 'tel']],
    ['th', ['thai', 'tha']],
    ['ts', ['tsonga', 'tso']],
    ['tr', ['turkish', 'tur']],
    ['uk', ['ukrainian', 'ukr']],
    ['ur', ['urdu', 'urd']],
    ['ve', ['venda', 'ven']],
    ['vi', ['vietnamese', 'vie']],
    ['xh', ['xhosa', 'xho']],
    ['yo', ['yoruba', 'yor']],
    ['zu', ['zulu', 'zul']]
  ].forEach(([canonical, aliases]) => {
    MXM_LANGUAGE_ALIASES[canonical] = canonical;
    aliases.forEach(alias => { MXM_LANGUAGE_ALIASES[alias] = canonical; });
  });
  const canonicalLanguage = value => {
    const key = languageKey(value);
    if (!key) return '';
    if (mxHas(MXM_LANGUAGE_ALIASES, key)) return MXM_LANGUAGE_ALIASES[key];
    if (/^[a-z]{2,3}(-[a-z0-9]{2,8})+$/.test(key)) {
      const parts = key.split('-');
      const head = parts[0];
      const rest = parts.slice(1);
      if (head === 'zh' && rest.includes('yue')) return 'yue';
      if (head === 'pt' || head === 'por') {
        if (rest.includes('br')) return 'pt-br';
        if (rest.includes('pt')) return 'pt-pt';
      }
    }
    return key;
  };
  const languageBase = canon => {
    if (!canon || !/^[a-z]{2,3}(-[a-z0-9]{2,8})+$/.test(canon)) return canon;
    const head = canon.split('-')[0];
    return mxHas(MXM_LANGUAGE_ALIASES, head) ? MXM_LANGUAGE_ALIASES[head] : head;
  };
  const getTrackLanguageProfile = (languages = trackLanguages) => {
    const exact = new Set();
    const base = new Set();
    for (const value of languages) {
      const canon = canonicalLanguage(value);
      if (!canon || canon === 'und') continue;
      exact.add(canon);
      base.add(languageBase(canon));
    }
    const hasSpecificPtRegion = [...exact].some(tag => tag.startsWith('pt-'));
    const hasExactPtBr = exact.has('pt-br');
    const hasExactPtPt = exact.has('pt-pt');
    const hasGenericPt = exact.has('pt') && !hasSpecificPtRegion;
    return { exact, base, hasExactPtBr, hasExactPtPt, hasGenericPt, size: exact.size };
  };
  const rowLanguageParts = row => {
    const whole = languageKey(row?.language);
    if (!whole) return [];
    if (mxHas(MXM_LANGUAGE_ALIASES, whole)) return [MXM_LANGUAGE_ALIASES[whole]];
    return String(row.language).split(/[,;/|]/).map(canonicalLanguage).filter(Boolean);
  };
  const rowMatchLevel = (row, profile = getTrackLanguageProfile()) => {
    if (!profile.size) return 0;
    let best = 0;
    for (const part of rowLanguageParts(row)) {
      if (part === 'pt') {
        if (profile.hasExactPtPt || profile.hasGenericPt) return 3;
        if (profile.hasExactPtBr) best = Math.max(best, 2);
        else if (profile.base.has('pt')) return 3;
        continue;
      }
      if (part === 'pt-br') {
        if (profile.hasExactPtBr) return 3;
        if (profile.hasGenericPt) best = Math.max(best, 2);
        continue;
      }
      if (profile.exact.has(part) || profile.base.has(part)) return 3;
    }
    return best;
  };
  const generalRule = row => ['', '*', 'all', 'any', 'all languages'].includes(languageKey(row.language));
  const matchingRule = row => rowMatchLevel(row) > 0;
  const isRegionFallbackOnly = rows => {
    const profile = getTrackLanguageProfile();
    if (!profile.size || !rows.length) return false;
    return rows.every(row => !generalRule(row) && rowMatchLevel(row, profile) === 2);
  };
  function relevantRows(rows) {
    const profile = getTrackLanguageProfile();
    if (!profile.size) return rows;
    const exact = rows.filter(row => rowMatchLevel(row, profile) === 3);
    if (exact.length) return exact;
    const fallback = rows.filter(row => rowMatchLevel(row, profile) === 2);
    if (fallback.length) return fallback;
    return rows.filter(generalRule);
  }

  function permissionFor(rows) {
    if (!rows || !rows.length) return '';
    const flags = new Set(rows.map(row => normalizePermission(row?.permission)));
    if (flags.has('no')) return 'no';
    if (flags.has('ask')) return 'ask';
    return flags.size === 1 ? [...flags][0] : '';
  }

  // Keep the role in place until the profile image actually loads.
  function addAvatar(item, url, assistant = false) {
    if (!url || !item) return;
    const photo = new Image();
    photo.alt = '';
    photo.referrerPolicy = 'no-referrer';
    photo.draggable = false;
    photo.className = 'mxm-profile-photo';
    photo.onload = () => {
      const badge = item.querySelector('.mxm-role-icon');
      if (!badge) return;
      const portrait = document.createElement('span');
      portrait.className = 'mxm-portrait';
      if (assistant) {
        badge.parentElement.remove();
        const wash = photo.cloneNode();
        wash.className = 'mxm-profile-wash';
        item.parentElement.prepend(wash);
      }
      portrait.append(photo, badge);
      item.prepend(portrait);
    };
    photo.src = url;
  }

  // Measure on hover so resizing the panel also updates the tooltip.
  function enableClippedNameHint(root) {
    root.addEventListener('pointerover', event => {
      const name = event.target.closest('.mxm-who-name, .mxm-asst-name');
      if (!name) return;
      if (name.scrollWidth > name.clientWidth) name.title = name.textContent;
      else name.removeAttribute('title');
    });
  }

  const mxGetPermissionRows = (name) => {
    const safeName = String(name ?? '');
    const keyExact = normalizePermissionName(safeName);
    const keyInit = normalizeName(safeName);
    const exactRows = keyExact && mxHas(permissionData, keyExact) ? permissionData[keyExact] : null;
    const initRows = keyInit && mxHas(permissionData, keyInit) ? permissionData[keyInit] : null;
    const rows = (exactRows?.length ? exactRows : initRows) || [];
    const primary = relevantRows(rows);
    return [...primary, ...rows.filter(row => !primary.includes(row))];
  };

  const formatLanguageCode = (value) => {
    const canon = canonicalLanguage(value);
    if (!canon || canon === 'und') return '';
    try {
      const display = new Intl.DisplayNames(['en'], { type: 'language' }).of(canon);
      if (display && display.toLowerCase() !== canon.toLowerCase()) return display;
    } catch {}
    return canon;
  };

  const getCurrentTrackLanguageLabel = () => {
    const profile = getTrackLanguageProfile();
    if (!profile.size) return '';
    if (trackLanguageLabel && !/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(trackLanguageLabel)) {
      return trackLanguageLabel;
    }
    const labels = [...new Set([...profile.exact].map(formatLanguageCode).filter(Boolean))];
    return labels.join(', ') || trackLanguageLabel;
  };

  const buildPopupLinkPairs = (rows) => {
    const mxLinks = [...new Set(rows.map((r) => mxSafeUrl(r.musixmatch_link)).filter(Boolean))];
    const slLinks = [...new Set(rows.map((r) => mxSafeUrl(r.slack_link)).filter(Boolean))];
    const count = Math.max(mxLinks.length, slLinks.length);
    const pairs = [];
    for (let i = 0; i < count; i++) {
      pairs.push({ musixmatch_link: mxLinks[i] || '', slack_link: slLinks[i] || '' });
    }
    return pairs;
  };

  const groupLanguageRows = (matchRows) => {
    const groups = Object.create(null);
    const unlabelled = [];

    for (let i = 0; i < matchRows.length; i++) {
      const row = matchRows[i];
      if (!row || typeof row !== 'object') continue;
      const lang = typeof row.language === 'string' ? row.language.trim() : '';
      if (lang) {
        if (!groups[lang]) groups[lang] = [];
        groups[lang].push(row);
      } else {
        unlabelled.push(row);
      }
    }

    const entries = Object.entries(groups);
    if (unlabelled.length) entries.push(['', unlabelled]);
    return entries;
  };

  const buildOtherLanguageFallbackModel = (matchRows) => {
    if (!Array.isArray(matchRows) || !matchRows.length) return null;
    if (!getTrackLanguageProfile().size) return null;
    if (relevantRows(matchRows).length > 0) return null;

    const groups = groupLanguageRows(matchRows).map(([language, entries]) => {
      const permissions = [...new Set(
        entries
          .map((e) => normalizePermission(e?.permission))
          .filter(Boolean)
      )];
      const notes = [...new Set(
        entries
          .map((e) => (e && typeof e.note === 'string' ? e.note.trim() : ''))
          .filter(Boolean)
      )];
      const linkPairs = buildPopupLinkPairs(entries);
      return { language, permissions, notes, linkPairs };
    });
    if (!groups.length) return null;

    const firstWithNote = groups.findIndex((g) => g.notes.length > 0);
    const primaryIndex = firstWithNote >= 0 ? firstWithNote : 0;
    const primaryGroup = groups[primaryIndex];
    const extraGroups = groups.filter((_, i) => i !== primaryIndex);

    const nonEmptyLinkSigs = new Set(
      groups.filter((g) => g.linkPairs.length > 0).map((g) => JSON.stringify(g.linkPairs))
    );
    const showLinksPerGroup = nonEmptyLinkSigs.size > 1;
    const sharedLinkPairs = showLinksPerGroup ? [] : buildPopupLinkPairs(matchRows);

    const trackLanguage = getCurrentTrackLanguageLabel() || 'this language';
    return {
      trackLanguage,
      totalGroups: groups.length,
      primaryGroup,
      extraGroups,
      showLinksPerGroup,
      sharedLinkPairs
    };
  };

  const renderFallbackLinks = (pairs, asAssistant) => {
    const html = pairs.map((entry) => mxContacts(entry)).filter(Boolean).join('');
    if (!html) return '';
    return `<div class="${asAssistant ? 'mxm-asst-contacts ' : ''}mxm-other-pref-group-links">${html}</div>`;
  };

  const renderFallbackGroupHtml = (group, { asAssistant = false, showLinks = false } = {}) => {
    const badgesHtml = group.permissions.length > 0
      ? group.permissions.map((p) => mxStatus(p)).join('')
      : (asAssistant ? `<span class="mxm-asst-status-none">${mxIcon('info')}No data</span>` : mxStatus(''));
    const noteClass = asAssistant ? 'mxm-asst-note mxm-other-pref-note' : 'mxm-detail-note mxm-other-pref-note';
    const notesHtml = group.notes.length > 0
      ? `<div class="mxm-other-pref-notes">${group.notes.map((note) => `<p class="${noteClass}"><span class="mxm-note-label">Note</span>${mxEscape(note)}</p>`).join('')}</div>`
      : '';
    const linksHtml = showLinks ? renderFallbackLinks(group.linkPairs, asAssistant) : '';
    return `
      <div class="mxm-other-pref-line">
        <strong class="mxm-other-pref-lang">${mxEscape(group.language || 'Other language')}</strong>
        <span class="mxm-other-pref-badges">${badgesHtml}</span>
      </div>
      ${notesHtml}
      ${linksHtml}
    `;
  };

  const getOtherPrefToggleLabel = (count) =>
    `${count} other listed ${count === 1 ? 'preference' : 'preferences'}`;

  const renderOtherLanguageFallbackHtml = (fallback, { asAssistant = false, includeSharedLinks = true } = {}) => {
    const caption = fallback.totalGroups === 1
      ? 'Listed for another language'
      : 'Listed for other languages';
    const primaryHtml = renderFallbackGroupHtml(fallback.primaryGroup, {
      asAssistant,
      showLinks: fallback.showLinksPerGroup
    });
    const extraCount = fallback.extraGroups.length;
    const moreHtml = extraCount > 0 ? `
      <div class="mxm-other-pref-more">
        <button type="button" class="mxm-other-pref-toggle" aria-expanded="false">
          <span>${mxEscape(getOtherPrefToggleLabel(extraCount))}</span>
          ${mxIcon('down', 'mxm-icon-down')}
        </button>
        <div class="${asAssistant ? 'mxm-asst-disclosure' : 'mxm-disclosure'} mxm-other-pref-disclosure" aria-hidden="true" inert>
          <div class="mxm-disclosure-inner">
            <div class="mxm-other-pref-list">
              ${fallback.extraGroups.map((group) => `
                <div class="mxm-other-pref-extra">
                  ${renderFallbackGroupHtml(group, { asAssistant, showLinks: fallback.showLinksPerGroup })}
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    ` : '';
    const sharedLinksHtml = includeSharedLinks && !fallback.showLinksPerGroup && fallback.sharedLinkPairs.length > 0
      ? `<div class="mxm-other-pref-contacts">${fallback.sharedLinkPairs.map((entry) => mxContacts(entry)).filter(Boolean).join('')}</div>`
      : '';
    return `
      <div class="mxm-other-pref${asAssistant ? ' mxm-asst-other-pref' : ''}">
        <p class="mxm-other-pref-msg">No preference listed for ${mxEscape(fallback.trackLanguage)}.</p>
        <div class="mxm-other-pref-card">
          <div class="mxm-other-pref-caption">${caption}</div>
          ${primaryHtml}
        </div>
        ${moreHtml}
        ${sharedLinksHtml}
      </div>
    `;
  };

  const mxFormatDateTime = (date) => {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      return { date: '—', time: '', full: '', month: 'Unknown date' };
    }
    const nowYear = new Date().getFullYear();
    const dateOpts = date.getFullYear() === nowYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' };
    return {
      date: date.toLocaleDateString('en-US', dateOpts),
      time: date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
      full: date.toLocaleString('en-US'),
      month: date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    };
  };

  const STYLES = `
    .mxm-panel,
    .mxm-main-btn,
    .mxm-popup,
    .mxm-menu,
    .mxm-contributor-data-wrapper {
      --mxm-cv-bg: #ffffff;
      --mxm-cv-hover: #f1f1f4;
      --mxm-cv-text: #222326;
      --mxm-cv-text-secondary: #66686f;
      --mxm-cv-border: #dedfe3;
      --mxm-cv-accent: var(--mxm-paletteBrand100, #FC532E);
      --mxm-cv-divider: #eaeaed;
      --mxm-cv-well: #f7f7f9;
      --mxm-cv-well-border: #eaeaed;
      --mxm-cv-orange: var(--mxm-paletteBrand100, #FC532E);
      --mxm-cv-primary-bg: var(--mxm-paletteBrand100, #FC532E);
      --mxm-cv-ask: #905400;
      --mxm-cv-ask-bg: #fff0d5;
      --mxm-cv-no: #ad3434;
      --mxm-cv-no-bg: #ffebea;
      --mxm-cv-ok: #10724e;
      --mxm-cv-ok-bg: #e0f6ed;
      --mxm-cv-staff: #1e5288;
      --mxm-cv-staff-bg: #e6f0fb;
      --mxm-cv-unknown-bg: #f1f1f4;
      --mxm-cv-shadow: 0 6px 15px -8px rgba(23, 23, 27, 0.16), 0 2px 4px rgba(23, 23, 27, 0.03);
      --mxm-cv-scrollbar-thumb: #d0d2d7;
      --mxm-cv-ease: cubic-bezier(0.22, 1, 0.36, 1);
      color: var(--mxm-cv-text);
      font-family: -apple-system, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .mxm-panel[data-mxm-theme="dark"],
    .mxm-main-btn[data-mxm-theme="dark"],
    .mxm-popup[data-mxm-theme="dark"],
    .mxm-menu[data-mxm-theme="dark"],
    .mxm-contributor-data-wrapper[data-mxm-theme="dark"] {
      --mxm-cv-bg: #1f1f1f;
      --mxm-cv-hover: #323232;
      --mxm-cv-text: #ffffff;
      --mxm-cv-text-secondary: #bdbdbd;
      --mxm-cv-border: #343434;
      --mxm-cv-accent: var(--mxm-paletteBrand100, #FC532E);
      --mxm-cv-divider: #303030;
      --mxm-cv-well: #292929;
      --mxm-cv-well-border: #343434;
      --mxm-cv-orange: var(--mxm-paletteBrand100, #FC532E);
      --mxm-cv-primary-bg: var(--mxm-paletteBrand100, #FC532E);
      --mxm-cv-ask: #ffcb72;
      --mxm-cv-ask-bg: #46351e;
      --mxm-cv-no: #ff9d9a;
      --mxm-cv-no-bg: #482627;
      --mxm-cv-ok: #84e2bb;
      --mxm-cv-ok-bg: #163d31;
      --mxm-cv-staff: #99c8ff;
      --mxm-cv-staff-bg: #1f3045;
      --mxm-cv-unknown-bg: #333333;
      --mxm-cv-shadow: 0 10px 24px -10px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.3);
      --mxm-cv-scrollbar-thumb: #454545;
    }

    .mxm-panel, .mxm-panel *, .mxm-panel *::before, .mxm-panel *::after,
    .mxm-main-btn, .mxm-popup, .mxm-popup *, .mxm-popup *::before, .mxm-popup *::after,
    .mxm-menu, .mxm-menu *, .mxm-menu *::before, .mxm-menu *::after,
    .mxm-contributor-data-wrapper, .mxm-contributor-data-wrapper *, .mxm-contributor-data-wrapper *::before, .mxm-contributor-data-wrapper *::after {
      box-sizing: border-box;
    }

    @keyframes mxm-fadeIn {
      from { opacity: 0; transform: translateY(6px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes mxm-bounce {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-4px); }
    }

    .mxm-fade-in {
      animation: mxm-fadeIn 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    /* Shared inline icon */
    .mxm-icon {
      display: inline-block;
      width: 17px;
      height: 17px;
      flex: none;
      vertical-align: middle;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
      fill: none;
    }

    /* Panel */
    .mxm-panel {
      position: fixed;
      /* Keep the launcher reachable even in shorter desktop windows. */
      --mxm-panel-top: clamp(12px, calc(100vh - 460px), 72px);
      top: var(--mxm-panel-top);
      right: 20px;
      max-width: calc(100vw - 32px);
      max-height: min(76vh, calc(100vh - var(--mxm-panel-top) - 132px));
      overscroll-behavior: contain;
      overflow-y: auto !important;
      overflow-x: hidden;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text);
      font-size: 14px;
      line-height: 1.4;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 17px;
      padding: 16px;
      box-shadow: var(--mxm-cv-shadow);
      display: none;
      z-index: 9999999 !important;
      pointer-events: auto !important;
      transform-origin: top right;
      scrollbar-width: thin;
      scrollbar-color: var(--mxm-cv-scrollbar-thumb) transparent;
    }
    .mxm-panel::-webkit-scrollbar { width: 6px; }
    .mxm-panel::-webkit-scrollbar-thumb { background-color: var(--mxm-cv-scrollbar-thumb); border-radius: 8px; }
    .mxm-panel::-webkit-scrollbar-track { background: transparent; }
    .mxm-panel.resizable-left { cursor: ew-resize; user-select: none; }

    .mxm-resize-handle {
      position: absolute;
      top: 0;
      left: 0;
      width: 10px;
      height: 100%;
      cursor: ew-resize;
      z-index: 10;
      background: transparent;
    }

    /* Header & Controls */
    .mxm-panel-header {
      position: sticky;
      top: 0;
      z-index: 5;
      background: var(--mxm-cv-bg);
      margin: 0 -16px;
      padding: 16px 16px 9px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      flex-wrap: wrap;
    }
    .mxm-panel-header .mxm-field {
      order: 1;
      flex-basis: 100%;
      margin: 4px 0 0;
    }
    .mxm-panel { container-type: inline-size; padding-top: 0; scroll-padding-top: 104px; overflow-anchor: none; }
    .mxm-panel-title {
      margin: 0;
      font-size: 16px;
      font-family: gordita-bold, -apple-system, system-ui, sans-serif;
      font-weight: 400;
      letter-spacing: normal;
      line-height: 1.3;
      color: var(--mxm-cv-text);
    }
    .mxm-refresh-indicator {
      margin-left: 6px;
      font-size: 12px;
      font-weight: 500;
      letter-spacing: 0;
      color: var(--mxm-cv-orange);
    }
    .mxm-header-controls {
      display: flex;
      align-items: center;
      gap: 2px;
      flex: none;
      z-index: 100000;
    }
    .mxm-btn-icon {
      width: 29px;
      height: 29px;
      padding: 0;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--mxm-cv-text-secondary);
      display: grid;
      place-items: center;
      cursor: pointer;
      flex: none;
      font: inherit;
      transition: background-color 150ms ease, color 150ms ease, transform 140ms var(--mxm-cv-ease, cubic-bezier(0.22, 1, 0.36, 1));
    }
    .mxm-btn-icon:hover {
      background: var(--mxm-cv-hover);
      color: var(--mxm-cv-text);
    }
    .mxm-btn-icon:active {
      transform: scale(0.94);
    }
    .mxm-theme-toggle {
      margin: 0;
    }

    /* Launcher */
    .mxm-main-btn {
      position: fixed;
      bottom: 80px;
      right: 20px;
      width: 40px;
      height: 40px;
      padding: 0;
      background: var(--mxm-cv-well);
      color: var(--mxm-cv-text);
      font-size: 18px;
      line-height: 38px;
      text-align: center;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 9px;
      box-shadow: var(--mxm-cv-shadow);
      cursor: pointer;
      z-index: 99999;
      display: none;
      transition: background-color 150ms ease, border-color 150ms ease, transform 140ms var(--mxm-cv-ease);
    }
    .mxm-main-btn:hover {
      background: var(--mxm-cv-hover);
      transform: translateY(-1px);
    }
    .mxm-main-btn:active {
      transform: scale(0.95);
    }

    /* Focus rings scoped to extension roots */
    .mxm-panel :is(button, a):focus-visible,
    .mxm-main-btn:focus-visible,
    .mxm-popup :is(button, a):focus-visible,
    .mxm-menu :is(button, a):focus-visible,
    .mxm-contributor-data-wrapper :is(button, a):focus-visible {
      outline: 2px solid var(--mxm-cv-accent);
      outline-offset: 2px;
    }

    /* Most Recent Well */
    .mxm-most-recent {
      padding: 9px 11px;
      background: var(--mxm-cv-well);
      border-radius: 9px;
    }
    .mxm-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .mxm-eyebrow {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 550;
      color: var(--mxm-cv-text-secondary);
      white-space: nowrap;
    }
    .mxm-eyebrow .mxm-icon {
      width: 15px;
      height: 15px;
      color: var(--mxm-cv-orange);
    }
    .mxm-most-recent .mxm-line + .mxm-item {
      margin-top: 5px;
    }

    /* Status Pills */
    .mxm-status {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11.5px;
      font-weight: 600;
      line-height: 15px;
      padding: 4px 8px;
      border-radius: 7px;
      white-space: nowrap;
      flex: none;
    }
    .mxm-status .mxm-icon {
      width: 14px;
      height: 14px;
    }
    .mxm-status-ask { color: var(--mxm-cv-ask); background: var(--mxm-cv-ask-bg); }
    .mxm-status-no { color: var(--mxm-cv-no); background: var(--mxm-cv-no-bg); }
    .mxm-status-yes { color: var(--mxm-cv-ok); background: var(--mxm-cv-ok-bg); }
    .mxm-status-staff { color: var(--mxm-cv-staff); background: var(--mxm-cv-staff-bg); }
    .mxm-status-unknown { color: var(--mxm-cv-text-secondary); background: var(--mxm-cv-unknown-bg); }

    /* Contributor Rows */
    .mxm-contributor-entry {
      padding: 11px 2px;
    }
    .mxm-contributor-entry + .mxm-contributor-entry {
      border-top: 1px solid var(--mxm-cv-divider);
    }
    .mxm-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .mxm-item-main {
      min-width: 0;
      flex: 1;
    }
    .mxm-who {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      max-width: 100%;
      padding: 0;
      border: 0;
      background: none;
      color: var(--mxm-cv-text);
      font: inherit;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: normal;
      line-height: 1.35;
      text-align: left;
      transition: color 150ms ease, transform 140ms var(--mxm-cv-ease);
    }
    .mxm-who-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    button.mxm-who {
      cursor: pointer;
    }
    button.mxm-who:hover,
    button.mxm-who:hover .mxm-icon-down {
      color: var(--mxm-cv-orange);
    }
    button.mxm-who:active {
      transform: scale(0.985);
    }
    .mxm-role-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 17px;
      height: 17px;
      flex: none;
      object-fit: contain;
      border-radius: 3px;
      font-size: 15px;
      line-height: 1;
    }
    .mxm-portrait {
      position: relative;
      flex: none;
      width: 28px;
      height: 28px;
    }
    .mxm-portrait .mxm-profile-photo {
      display: block;
      width: 100%;
      height: 100%;
      border-radius: 50%;
      object-fit: cover;
    }
    .mxm-portrait > .mxm-role-icon {
      position: absolute;
      right: -4px;
      bottom: -3px;
      width: 17px;
      height: 17px;
      font-size: 12px;
      padding: 2px;
      border-radius: 50%;
      background: var(--mxm-cv-well);
    }
    .mxm-most-recent .mxm-portrait + .mxm-item-main .mxm-meta { margin-left: 0; }
    .mxm-who .mxm-icon-down {
      width: 15px;
      height: 15px;
      color: var(--mxm-cv-text-secondary);
      stroke-width: 2;
      transition: transform 180ms var(--mxm-cv-ease), color 150ms ease;
    }
    .mxm-who[aria-expanded="true"] .mxm-icon-down {
      transform: rotate(180deg);
    }
    .mxm-most-recent .mxm-who {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: normal;
    }
    .mxm-most-recent .mxm-who .mxm-role-icon {
      width: 19px;
      height: 19px;
      font-size: 17px;
    }
    .mxm-meta {
      margin: 3px 0 0 24px;
      font-size: 12px;
      font-weight: 400;
      color: var(--mxm-cv-text-secondary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .mxm-most-recent .mxm-meta {
      margin-left: 26px;
    }
    .mxm-date {
      flex: none;
      font-size: 12px;
      font-weight: 510;
      font-variant-numeric: tabular-nums;
      text-align: right;
      color: var(--mxm-cv-text);
      white-space: nowrap;
    }
    .mxm-date span {
      display: block;
      margin-top: 3px;
      font-size: 11.5px;
      font-weight: 400;
      color: var(--mxm-cv-text-secondary);
    }
    .mxm-month-header {
      display: flex;
      align-items: center;
      gap: 11px;
      margin: 19px 0 4px;
      font-size: 12px;
      font-weight: 600;
      color: var(--mxm-cv-text-secondary);
      white-space: nowrap;
    }
    .mxm-month-header::after {
      content: "";
      flex: 1;
      height: 1px;
      background: var(--mxm-cv-divider);
    }

    /* Animated Disclosure */
    .mxm-disclosure {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      visibility: hidden;
      transition: grid-template-rows 180ms var(--mxm-cv-ease), opacity 160ms ease, visibility 0s linear 180ms;
    }
    .mxm-disclosure.is-open {
      grid-template-rows: 1fr;
      opacity: 1;
      visibility: visible;
      transition: grid-template-rows 180ms var(--mxm-cv-ease), opacity 160ms ease, visibility 0s;
    }
    .mxm-disclosure-inner {
      overflow: hidden;
      min-height: 0;
    }
    .mxm-details {
      padding: 9px 11px;
      margin-top: 8px;
      background: var(--mxm-cv-well);
      border-radius: 9px;
      font-size: 13px;
      line-height: 1.5;
    }
    .mxm-detail-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .mxm-detail-line > span:first-child {
      color: var(--mxm-cv-text-secondary);
    }
    .mxm-detail-line strong {
      font-weight: 600;
      text-align: right;
      overflow-wrap: anywhere;
    }
    .mxm-detail-note {
      margin: 7px 0 12px;
      color: var(--mxm-cv-text);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .mxm-detail-divider {
      border: 0;
      border-top: 1px solid var(--mxm-cv-divider);
      margin: 12px 0;
    }

    /* Contact Links */
    .mxm-links {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .mxm-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 7px 10px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 9px;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text);
      font-size: 12px;
      font-weight: 550;
      line-height: 1.2;
      text-decoration: none;
      cursor: pointer;
      transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease, transform 140ms var(--mxm-cv-ease);
    }
    .mxm-link:hover {
      background: var(--mxm-cv-hover);
      color: var(--mxm-cv-text);
    }
    .mxm-link:active {
      transform: scale(0.975);
    }
    .mxm-link .mxm-icon {
      width: 15px;
      height: 15px;
    }
    .mxm-link .mxm-icon-arrow {
      width: 12px;
      height: 12px;
      color: var(--mxm-cv-text-secondary);
    }

    /* Load More */
    .mxm-load-more {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      width: 100%;
      height: 36px;
      margin-top: 12px;
      padding: 0 12px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 9px;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text);
      font: inherit;
      font-size: 13px;
      font-weight: 550;
      cursor: pointer;
      transition: background-color 150ms ease, border-color 150ms ease, transform 140ms var(--mxm-cv-ease);
    }
    .mxm-load-more:hover {
      background: var(--mxm-cv-hover);
    }
    .mxm-load-more:active {
      transform: scale(0.985);
    }
    .mxm-load-more span {
      font-size: 12px;
      font-weight: 400;
      color: var(--mxm-cv-text-secondary);
    }

    .mxm-most-recent .mxm-details {
      padding: 8px 0 0;
      border-radius: 0;
      border-top: 1px solid var(--mxm-cv-border);
    }
    .mxm-other-pref {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--mxm-cv-border);
      font-size: 12px;
      line-height: 1.45;
    }
    .mxm-other-pref-msg {
      margin: 0 0 7px;
      font-size: 12px;
      line-height: 1.4;
      color: var(--mxm-cv-text-secondary);
      overflow-wrap: anywhere;
    }
    .mxm-other-pref-card {
      padding: 8px 9px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 8px;
      background: var(--mxm-cv-bg);
    }
    .mxm-other-pref-caption {
      margin: 0 0 5px;
      font-size: 11px;
      font-weight: 500;
      line-height: 1.3;
      color: var(--mxm-cv-text-secondary);
    }
    .mxm-other-pref-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      min-width: 0;
    }
    .mxm-other-pref-lang {
      font-size: 12.5px;
      font-weight: 600;
      line-height: 1.35;
      text-align: left;
      color: var(--mxm-cv-text);
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .mxm-other-pref-badges {
      display: inline-flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 4px;
      flex: 0 1 auto;
    }
    .mxm-other-pref-notes {
      margin-top: 6px;
    }
    .mxm-panel .mxm-other-pref-note {
      margin: 0;
      font-size: 12px;
      line-height: 1.45;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .mxm-other-pref-note + .mxm-other-pref-note {
      margin-top: 5px;
    }
    .mxm-other-pref-more {
      margin-top: 7px;
    }
    .mxm-other-pref-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      padding: 6px 9px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 8px;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text-secondary);
      font: inherit;
      font-size: 11.5px;
      font-weight: 550;
      line-height: 1.3;
      text-align: left;
      cursor: pointer;
      transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
    }
    .mxm-other-pref-toggle:hover {
      background: var(--mxm-cv-hover);
      color: var(--mxm-cv-text);
    }
    .mxm-other-pref-toggle:focus-visible {
      outline: 2px solid var(--mxm-cv-accent);
      outline-offset: 2px;
    }
    .mxm-other-pref-toggle .mxm-icon-down {
      width: 14px;
      height: 14px;
      flex: none;
      stroke-width: 2;
      transition: transform 180ms var(--mxm-cv-ease);
    }
    .mxm-other-pref-toggle[aria-expanded="true"] .mxm-icon-down {
      transform: rotate(180deg);
    }
    .mxm-other-pref-list {
      margin-top: 6px;
      padding: 8px 9px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 8px;
      background: var(--mxm-cv-bg);
    }
    .mxm-other-pref-extra + .mxm-other-pref-extra {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--mxm-cv-divider);
    }
    .mxm-other-pref-contacts {
      margin-top: 8px;
    }
    .mxm-other-pref-group-links {
      margin-top: 7px;
    }
    .mxm-panel .mxm-detail-note { margin: 5px 0 8px; }
    .mxm-panel .mxm-detail-note:last-child { margin-bottom: 0; }
    .mxm-note-label { display: block; text-align: left; font-weight: 400; margin-bottom: 2px; color: var(--mxm-cv-text-secondary); }
    .mxm-panel .mxm-detail-line { margin: 0; }
    .mxm-panel .mxm-detail-line strong { text-align: left; }
    .mxm-panel .mxm-summary {
      margin: 13px 0 1px;
      text-align: center;
      font-size: 12px;
      color: var(--mxm-cv-text-secondary);
    }
    .mxm-cache-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 0 0 10px;
      padding: 8px 10px;
      border-radius: 9px;
      border: 1px solid var(--mxm-cv-border);
      background: var(--mxm-cv-ask-bg);
      color: var(--mxm-cv-ask);
      font-size: 12px;
      line-height: 1.35;
    }
    .mxm-cache-banner.is-error {
      background: var(--mxm-cv-no-bg);
      color: var(--mxm-cv-no);
    }
    .mxm-cache-banner-text {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .mxm-cache-banner-btn {
      flex: none;
      font: inherit;
      font-size: 11.5px;
      font-weight: 600;
      line-height: 1.2;
      padding: 5px 9px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 7px;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text);
      cursor: pointer;
      transition: background-color 140ms ease, border-color 140ms ease;
    }
    .mxm-cache-banner-btn:hover:not(:disabled) {
      background: var(--mxm-cv-hover);
      border-color: var(--mxm-cv-accent);
    }
    .mxm-cache-banner-btn:disabled {
      opacity: 0.6;
      cursor: default;
    }
    .mxm-cache-note {
      margin: 8px 0 0;
      font-size: 11.5px;
      line-height: 1.4;
      color: var(--mxm-cv-text-secondary);
    }
    .mxm-popup .mxm-cache-note {
      margin: 10px 0 0;
    }
    .mxm-panel .mxm-field, .mxm-popup .mxm-field {
      display: block;
      width: 100%;
      background: var(--mxm-cv-well);
      border: 1px solid var(--mxm-cv-border);
      border-radius: 8px;
      color: var(--mxm-cv-text);
      padding: 8px 10px;
      font: inherit;
      font-size: 14px;
      margin-bottom: 10px;
      user-select: text;
    }
    .mxm-field:focus { outline: 2px solid var(--mxm-cv-accent); outline-offset: 1px; }
    .mxm-panel [hidden] { display: none !important; }
    .mxm-panel .mxm-search-toggle[aria-expanded=true] { color: var(--mxm-cv-accent); }
    .mxm-panel .mxm-search-tools {
      order: 1;
      flex-basis: 100%;
      display: flex;
      flex-direction: column;
      gap: 7px;
      margin-top: 4px;
    }
    .mxm-panel .mxm-search-tools .mxm-field {
      order: 0;
      flex-basis: auto;
      margin: 0;
    }
    .mxm-panel:has(.mxm-search-tools:not([hidden])) {
      scroll-padding-top: 144px;
    }
    .mxm-panel .mxm-filter-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .mxm-panel .mxm-filter-chip,
    .mxm-panel .mxm-filter-clear {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 28px;
      padding: 0 9px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 7px;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text-secondary);
      font: inherit;
      font-size: 12px;
      font-weight: 550;
      line-height: 1;
      white-space: nowrap;
      cursor: pointer;
      transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 140ms var(--mxm-cv-ease);
    }
    .mxm-panel .mxm-filter-chip:hover,
    .mxm-panel .mxm-filter-clear:hover {
      background: var(--mxm-cv-hover);
      color: var(--mxm-cv-text);
    }
    .mxm-panel .mxm-filter-chip:active,
    .mxm-panel .mxm-filter-clear:active {
      transform: scale(0.96);
    }
    .mxm-panel .mxm-filter-chip[aria-pressed="true"],
    .mxm-panel .mxm-filter-chip[aria-pressed="true"]:hover {
      background: color-mix(in srgb, var(--mxm-cv-accent) 13%, var(--mxm-cv-bg));
      border-color: color-mix(in srgb, var(--mxm-cv-accent) 65%, var(--mxm-cv-border));
      color: var(--mxm-cv-text);
    }
    .mxm-panel .mxm-filter-chip[aria-pressed="true"]:hover {
      opacity: 0.9;
    }
    .mxm-panel .mxm-filter-clear {
      border-color: transparent;
      background: transparent;
      padding: 0 6px;
    }
    .mxm-state { padding: 12px 0 0; text-align: center; }
    .mxm-state > .mxm-icon { width: 22px; height: 22px; color: var(--mxm-cv-text-secondary); }
    .mxm-state h3 { color: inherit; font: 600 15px/20px system-ui,sans-serif; margin: 7px 0 5px; }
    .mxm-state p, .mxm-name-help { color: var(--mxm-cv-text-secondary); font-size: 13px; line-height: 1.5; margin: 0 0 13px; }
    .mxm-state .mxm-links { justify-content: center; }
    .mxm-tech {
      margin-top: 16px;
      background: var(--mxm-cv-well);
      border-radius: 14px;
      text-align: left;
      font-size: 12px;
    }
    .mxm-tech-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      padding: 12px 14px;
      border: none;
      border-radius: inherit;
      background: transparent;
      color: inherit;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .mxm-tech-toggle .mxm-icon { transition: transform 180ms ease; }
    .mxm-tech-toggle[aria-expanded="true"] .mxm-icon { transform: rotate(180deg); }
    .mxm-tech-body { padding: 0 14px 14px; }
    .mxm-tech dl {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 7px 14px;
      border-top: 1px solid var(--mxm-cv-border);
      padding-top: 11px;
      margin: 0 0 12px;
      user-select: text;
    }
    .mxm-tech dt { font-weight: 600; }
    .mxm-tech dd { margin: 0; overflow-wrap: anywhere; color: var(--mxm-cv-text-secondary); }
    dialog.mxm-popup.mxm-name { margin: 0; color: var(--mxm-cv-text); background: var(--mxm-cv-bg); }
    dialog.mxm-name::backdrop { background: rgb(0 0 0 / 55%); }
    .mxm-name .mxm-popup-btn:disabled { opacity: .45; cursor: default; }
    .mxm-name [hidden] { display: none !important; }
    .mxm-name label { display: block; font-size: 13px; font-weight: 600; margin: 12px 0 6px; }
    .mxm-name .mxm-popup-title { margin-top: 0; }
    .mxm-name .mxm-popup-actions { flex-wrap: wrap; }
    .mxm-name .mxm-popup-btn { min-width: 75px; padding-inline: 9px; }
    dialog.mxm-name .mxm-field { margin-bottom: 0; }
    .mxm-name [hidden] { display: none !important; }
    .mxm-name-detected {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 8px;
      padding: 7px 9px;
      border: 1px solid var(--mxm-ctl-divider, var(--mxm-cv-border));
      border-radius: 8px;
      background: var(--mxm-ctl-well, var(--mxm-cv-well));
      font-size: 12px;
      line-height: 1.35;
      color: var(--mxm-cv-text-secondary);
    }
    .mxm-name-detected-text { min-width: 0; overflow-wrap: anywhere; }
    .mxm-name-detected-text strong { color: var(--mxm-cv-text); font-weight: 600; }
    .mxm-name-use {
      flex: none;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.2;
      padding: 5px 9px;
      border: 1px solid var(--mxm-cv-border);
      border-radius: 6px;
      background: var(--mxm-cv-bg);
      color: var(--mxm-cv-text);
      cursor: pointer;
      transition: background-color 150ms ease, border-color 150ms ease;
    }
    .mxm-name-use:hover {
      background: var(--mxm-cv-hover);
      border-color: var(--mxm-cv-accent);
    }
    .mxm-name-note {
      margin: 8px 0 0;
      font-size: 12px;
      line-height: 1.4;
      color: var(--mxm-cv-text-secondary);
    }

    /* Loading */
    .mxm-loading-dots {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .mxm-loading-dots span {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--mxm-cv-accent);
      animation: mxm-bounce 0.6s infinite;
    }
    .mxm-loading-dots span:nth-child(2) { animation-delay: 0.15s; }
    .mxm-loading-dots span:nth-child(3) { animation-delay: 0.3s; }

    /* Shared Popup/Menu Base */
    .mxm-popup,
    .mxm-menu {
      background: var(--mxm-cv-bg);
      border: 1px solid var(--mxm-cv-border);
      box-shadow: var(--mxm-cv-shadow);
    }

    @media (prefers-reduced-motion: reduce) {
      .mxm-fade-in,
      .mxm-panel .mxm-disclosure,
      .mxm-panel .mxm-who,
      .mxm-panel .mxm-who .mxm-icon-down,
      .mxm-panel .mxm-tech-toggle,
      .mxm-panel .mxm-tech-toggle .mxm-icon,
      .mxm-panel .mxm-other-pref-toggle,
      .mxm-panel .mxm-other-pref-toggle .mxm-icon-down,
      .mxm-panel .mxm-load-more,
      .mxm-panel .mxm-link,
      .mxm-panel .mxm-filter-chip,
      .mxm-panel .mxm-filter-clear,
      .mxm-panel .mxm-loading-dots span,
      .mxm-btn-icon,
      .mxm-main-btn,
      .mxm-popup .mxm-link,
      .mxm-name-use,
      .mxm-cache-banner-btn,
      .mxm-contributor-data-wrapper .mxm-link {
        animation: none !important;
        transition: none !important;
      }
    }
  `;

  const injectStyles = () => {
    if (document.getElementById('mxm-cv-styles')) return;
    const styleEl = document.createElement('style');
    styleEl.id = 'mxm-cv-styles';
    styleEl.textContent = STYLES;
    document.head.appendChild(styleEl);
  };
  injectStyles();

  // Saved panel width or 360px default
  const getMaxPanelWidth = () => Math.max(MIN_WIDTH, Math.floor(window.innerWidth / 2));
  const savedWidth = parseInt(localStorage.getItem('mxmPanelWidth') || '', 10);
  const panelWidth = Number.isFinite(savedWidth)
    ? Math.max(MIN_WIDTH, Math.min(getMaxPanelWidth(), savedWidth))
    : 360;

  const panel = document.createElement('div');
  panel.className = 'mxm-panel';
  enableClippedNameHint(panel);
  panel.style.width = `${panelWidth}px`;
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'mxm-resize-handle';
  panel.appendChild(resizeHandle);
  document.body.appendChild(panel);

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '👥';
  button.title = 'View Contributors';
  button.setAttribute('aria-label', 'View Contributors');
  button.className = 'mxm-main-btn';
  document.body.appendChild(button);

  const themeToggle = document.createElement('button');
  themeToggle.type = 'button';
  themeToggle.className = 'mxm-theme-toggle mxm-btn-icon';

  const themeElements = [panel, button];

  const syncThemeToggle = () => {
    const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';
    themeToggle.innerHTML = mxIcon(isDark ? 'sun' : 'moon');
    themeToggle.title = label;
    themeToggle.setAttribute('aria-label', label);
  };

  const setElementTheme = (el, dark) => {
    if (el) el.setAttribute('data-mxm-theme', dark ? 'dark' : 'light');
  };

  const updateTheme = () => {
    isDark = !isDark;
    localStorage.setItem('mxmTheme', isDark ? 'dark' : 'light');
    debugLog('Theme updated:', { isDark });
    themeElements.forEach((el) => setElementTheme(el, isDark));
    syncThemeToggle();
  };

  const applyTheme = () => {
    debugLog('Applying initial theme:', { isDark });
    themeElements.forEach((el) => setElementTheme(el, isDark));
    syncThemeToggle();
  };

  applyTheme();

  // Resize from left edge
  const startResize = (e) => {
    if (e.button !== 0) return;
    const rect = panel.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    if (clickX >= 0 && clickX <= 10) {
      e.preventDefault();
      isResizing = true;
      startX = e.clientX;
      startWidth = parseInt(panel.style.width, 10) || Math.round(rect.width) || 360;
      panel.classList.add('resizable-left');
    }
  };

  const doResize = (e) => {
    if (!isResizing) return;
    const deltaX = startX - e.clientX;
    const newWidth = Math.max(MIN_WIDTH, Math.min(getMaxPanelWidth(), startWidth + deltaX));
    panel.style.width = `${newWidth}px`;
  };

  const stopResize = () => {
    if (isResizing) {
      const finalWidth = parseInt(panel.style.width, 10);
      if (Number.isFinite(finalWidth)) {
        localStorage.setItem('mxmPanelWidth', String(finalWidth));
      }
    }
    isResizing = false;
    panel.classList.remove('resizable-left');
  };

  panel.addEventListener('mousedown', startResize);
  document.addEventListener('mousemove', doResize);
  document.addEventListener('mouseup', stopResize);

  panel.onclick = (e) => {
    e.stopPropagation();
  };

  themeToggle.onclick = updateTheme;

  const renderDropdown = (entries = [], showStatus = true) => {
    const el = document.createElement('div');
    el.className = 'mxm-dropdown-content mxm-details';
    el.innerHTML = entries.map((entry, i) => {
      const language = entry?.language ? String(entry.language) : 'Language unspecified';
      const note = String(entry?.note ?? '').trim();
      const contacts = mxContacts(entry);
      return `
        <div class="mxm-detail-line"><strong>${mxEscape(language)}</strong>${showStatus ? mxStatus(entry?.permission) : ''}</div>
        ${note ? `<p class="mxm-detail-note"><span class="mxm-note-label">Note</span>${mxEscape(note)}</p>` : ''}
        ${contacts}
        ${i < entries.length - 1 ? '<hr class="mxm-detail-divider">' : ''}
      `;
    }).join('');
    return el;
  };

  const attachDisclosure = (container, toggleBtn, contentEl) => {
    const wrap = document.createElement('div');
    wrap.className = 'mxm-disclosure';
    wrap.inert = true;
    wrap.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('div');
    inner.className = 'mxm-disclosure-inner';
    inner.appendChild(contentEl);
    wrap.appendChild(inner);
    container.appendChild(wrap);

    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.onclick = (e) => {
      e.stopPropagation();
      const open = !wrap.classList.contains('is-open');
      wrap.inert = !open;
      wrap.classList.toggle('is-open', open);
      wrap.setAttribute('aria-hidden', String(!open));
      toggleBtn.setAttribute('aria-expanded', String(open));
    };
    return wrap;
  };

  const buildPermissionBanner = () => {
    const state = getPermissionCacheBannerState();
    if (!state) return null;
    const banner = document.createElement('div');
    banner.className = state.kind === 'error' ? 'mxm-cache-banner is-error' : 'mxm-cache-banner';
    if (state.error) banner.title = state.error;

    const text = document.createElement('span');
    text.className = 'mxm-cache-banner-text';
    text.setAttribute('role', 'status');
    text.textContent = state.text;

    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'mxm-cache-banner-btn';
    refresh.textContent = 'Refresh';
    refresh.setAttribute('aria-label', 'Refresh overwrite preferences');
    refresh.onclick = async (e) => {
      e.stopPropagation();
      const trackId = lastTaskId;
      const token = activePanelFetchToken;
      refresh.disabled = true;
      refresh.textContent = 'Refreshing…';
      await fetchPermissionData({ force: true });
      updateContributorDataCard();
      if (token === activePanelFetchToken && trackId === activeTrack() && panel.style.display === 'block' && currentPageContributors.length > 0) {
        renderContributors(currentPageContributors, true);
      }
    };

    banner.append(text, refresh);
    return banner;
  };

  const syncPermissionBanner = () => {
    const existing = panel.querySelector('.mxm-cache-banner');
    const next = buildPermissionBanner();
    if (!next) {
      existing?.remove();
      return;
    }
    if (existing) {
      existing.replaceWith(next);
      return;
    }
    const header = panel.querySelector('.mxm-panel-header');
    if (header) header.insertAdjacentElement('afterend', next);
  };

  const renderContributors = (filtered, isAutoRefresh = false) => {
    if (!filtered || filtered.length === 0) {
      showMessage('empty');
      return;
    }

    debugLog('Rendering contributors:', {
      totalContributors: filtered.length,
      firstContributor: filtered[0],
      allContributors: filtered.map((c) => ({ name: c.name, role: c.role, type: c.type })),
      isAutoRefresh
    });

    panel.replaceChildren(resizeHandle);
    panel.scrollTop = 0;

    const header = document.createElement('div');
    header.className = 'mxm-panel-header';
    header.innerHTML = '<h2 class="mxm-panel-title">Contributors</h2>';
    panel.appendChild(header);
    const cacheBanner = buildPermissionBanner();
    if (cacheBanner) panel.appendChild(cacheBanner);
    const tools = document.createElement('div');
    tools.id = 'mxm-search-tools';
    tools.className = 'mxm-search-tools mxm-fade-in';
    tools.setAttribute('role', 'group');
    tools.setAttribute('aria-label', 'Search, filter and refresh');
    tools.hidden = true;
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'mxm-field';
    search.placeholder = 'Search contributors';
    search.setAttribute('aria-label', search.placeholder);
    const filterRow = document.createElement('div');
    filterRow.className = 'mxm-filter-row';
    const specialistBtn = document.createElement('button');
    specialistBtn.type = 'button';
    specialistBtn.className = 'mxm-filter-chip';
    specialistBtn.textContent = 'Specialists';
    specialistBtn.setAttribute('aria-label', 'Specialists only');
    specialistBtn.setAttribute('aria-pressed', 'false');
    const uniqueBtn = document.createElement('button');
    uniqueBtn.type = 'button';
    uniqueBtn.className = 'mxm-filter-chip';
    uniqueBtn.textContent = 'Unique';
    uniqueBtn.setAttribute('aria-label', 'Unique contributors (latest per name)');
    uniqueBtn.setAttribute('aria-pressed', 'false');
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'mxm-filter-clear';
    clearBtn.textContent = 'Clear';
    clearBtn.setAttribute('aria-label', 'Clear search and filters');
    clearBtn.hidden = true;
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'mxm-btn-icon mxm-refresh-btn';
    refreshBtn.title = 'Refresh contributor history';
    refreshBtn.setAttribute('aria-label', refreshBtn.title);
    refreshBtn.innerHTML = mxIcon('refresh');
    filterRow.append(specialistBtn, uniqueBtn, clearBtn);
    tools.append(search, filterRow);
    header.appendChild(tools);

    const buildItemRow = (contributor, isRecent = false, recentPermission = '', allowExpand = true) => {
      const name = String(contributor?.name ?? '');
      const typeText = String(contributor?.type ?? '').trim();
      const isSpecialist = String(contributor?.role ?? '').trim().toLowerCase() === 'specialist';
      const matchRows = mxGetPermissionRows(name);
      const expandable = allowExpand && isSpecialist && matchRows.length > 0;
      const dt = mxFormatDateTime(contributor?.date);

      const item = document.createElement('div');
      item.className = 'mxm-item';

      const main = document.createElement('div');
      main.className = 'mxm-item-main';

      const who = document.createElement(expandable ? 'button' : 'div');
      who.className = 'mxm-who';
      if (expandable) who.type = 'button';
      who.innerHTML = `${mxRole(contributor)}<span class="mxm-who-name">${mxEscape(name)}</span>${expandable ? mxIcon('down', 'mxm-icon-down') : ''}`;
      main.appendChild(who);

      if (typeText) {
        const meta = document.createElement('div');
        meta.className = 'mxm-meta';
        meta.textContent = typeText;
        main.appendChild(meta);
      }

      const dateBlock = document.createElement('div');
      dateBlock.className = 'mxm-date';
      if (dt.full) dateBlock.title = dt.full;
      dateBlock.innerHTML = `${mxEscape(dt.date)}${dt.time ? `<span>${mxEscape(dt.time)}</span>` : ''}`;

      item.appendChild(main);
      item.appendChild(dateBlock);
      if (isRecent) addAvatar(item, contributor.avatar);

      return { item, who, expandable, matchRows, dt, showStatus: !isRecent || matchRows.length > 1 || !recentPermission };
    };

    // Most recent card (index 0)
    const mostRecent = filtered[0];
    const recentRows = mxGetPermissionRows(mostRecent?.name);
    const recentRelevant = relevantRows(recentRows);
    const recentFallback = buildOtherLanguageFallbackModel(recentRows);
    const rawRecentPermission = permissionFor(recentRelevant);
    const recentPermission = isRegionFallbackOnly(recentRelevant) && !isWarningPermission(rawRecentPermission)
      ? ''
      : rawRecentPermission;
    const mostRecentSection = document.createElement('div');
    mostRecentSection.className = 'mxm-most-recent';
    mostRecentSection.innerHTML = `<div class="mxm-line"><div class="mxm-eyebrow">${mxIcon('clock')}Most recent</div>${mxStatus(recentPermission)}</div>`;

    const recentBuilt = buildItemRow(mostRecent, true, recentPermission, !recentFallback);
    mostRecentSection.appendChild(recentBuilt.item);
    if (recentFallback) {
      const fallbackHolder = document.createElement('div');
      fallbackHolder.innerHTML = renderOtherLanguageFallbackHtml(recentFallback, { asAssistant: false, includeSharedLinks: true });
      const fallbackEl = fallbackHolder.firstElementChild;
      if (fallbackEl) {
        const toggleBtn = fallbackEl.querySelector('.mxm-other-pref-toggle');
        const disclosure = fallbackEl.querySelector('.mxm-other-pref-disclosure');
        if (toggleBtn && disclosure) {
          toggleBtn.onclick = (e) => {
            e.stopPropagation();
            const open = !disclosure.classList.contains('is-open');
            disclosure.inert = !open;
            disclosure.classList.toggle('is-open', open);
            disclosure.setAttribute('aria-hidden', String(!open));
            toggleBtn.setAttribute('aria-expanded', String(open));
          };
        }
        mostRecentSection.appendChild(fallbackEl);
      }
    } else if (recentBuilt.expandable) {
      attachDisclosure(mostRecentSection, recentBuilt.who, renderDropdown(recentBuilt.matchRows, recentBuilt.showStatus));
    }
    panel.appendChild(mostRecentSection);

    // Monthly history (skip index 0)
    const earlier = filtered.slice(1);
    let history = earlier;
    const BATCH_SIZE = 20;
    let currentMonth = null;
    let displayedCount = 0;

    const historyContainer = document.createElement('div');
    historyContainer.className = 'mxm-history';
    panel.appendChild(historyContainer);

    const loadMoreBtn = document.createElement('button');
    loadMoreBtn.type = 'button';
    loadMoreBtn.className = 'mxm-load-more';

    const loadMoreContributors = () => {
      const startIndex = displayedCount;
      const endIndex = Math.min(startIndex + BATCH_SIZE, history.length);
      const frag = document.createDocumentFragment();
      const animateNew = startIndex > 0;

      for (let i = startIndex; i < endIndex; i++) {
        const contributor = history[i];
        const built = buildItemRow(contributor, false);
        if (built.dt.month !== currentMonth) {
          currentMonth = built.dt.month;
          const monthHeader = document.createElement('div');
          monthHeader.className = 'mxm-month-header';
          monthHeader.textContent = currentMonth;
          frag.appendChild(monthHeader);
        }

        const entry = document.createElement('div');
        entry.className = animateNew ? 'mxm-contributor-entry mxm-fade-in' : 'mxm-contributor-entry';
        entry.appendChild(built.item);
        if (built.expandable) {
          attachDisclosure(entry, built.who, renderDropdown(built.matchRows, true));
        }
        frag.appendChild(entry);
        displayedCount++;
      }

      historyContainer.appendChild(frag);

      const remaining = history.length - displayedCount;
      if (remaining > 0) {
        loadMoreBtn.innerHTML = `Load More <span>(${remaining} remaining)</span>`;
        if (!loadMoreBtn.parentNode) panel.appendChild(loadMoreBtn);
      } else if (loadMoreBtn.parentNode) {
        loadMoreBtn.remove();
      }
    };

    loadMoreBtn.onclick = loadMoreContributors;
    const summary = document.createElement('p');
    summary.className = 'mxm-summary';
    summary.setAttribute('role', 'status');
    panel.insertBefore(summary, historyContainer);
    summary.hidden = earlier.length > 0;
    summary.textContent = 'No earlier contributions on this track.';
    loadMoreContributors();
    renderHeaderControls(panel);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'mxm-btn-icon mxm-search-toggle';
    toggle.title = 'Search and filter contributors';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-controls', tools.id);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = mxIcon('search');
    panel.querySelector('.mxm-header-controls').prepend(toggle, refreshBtn);

    let specialistOnly = false;
    let uniqueOnly = false;
    const normalize = name => String(name ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const exactNameKey = name => String(name ?? '').trim().toLowerCase();
    const isSpecialist = row => String(row?.role ?? '').trim().toLowerCase() === 'specialist';

    const applyFilters = () => {
      panel.scrollTop = 0;
      const query = normalize(search.value.trim());
      const hasFilter = Boolean(query || specialistOnly || uniqueOnly);
      const matches = row => (!query || normalize(row?.name).includes(query)) && (!specialistOnly || isSpecialist(row));
      const seen = uniqueOnly ? new Set() : null;

      const mostRecentMatches = matches(mostRecent);
      mostRecentSection.hidden = !mostRecentMatches;
      if (mostRecentMatches && seen) {
        const key = exactNameKey(mostRecent?.name);
        if (key) seen.add(key);
      }

      history = hasFilter
        ? earlier.filter(row => {
          if (!matches(row)) return false;
          if (seen) {
            const key = exactNameKey(row?.name);
            if (key) {
              if (seen.has(key)) return false;
              seen.add(key);
            }
          }
          return true;
        })
        : earlier;

      clearBtn.hidden = !hasFilter;
      const count = history.length + Number(!mostRecentSection.hidden);
      if (!hasFilter) {
        summary.hidden = earlier.length > 0;
        summary.textContent = 'No earlier contributions on this track.';
      } else {
        summary.hidden = false;
        if (!count) {
          summary.textContent = query
            ? 'No matching contributors. Try another name or clear filters.'
            : 'No matching contributors. Clear filters to see all.';
        } else if (uniqueOnly) {
          summary.textContent = count + (count === 1 ? ' unique contributor' : ' unique contributors');
        } else {
          summary.textContent = count + (count === 1 ? ' matching entry' : ' matching entries');
        }
      }

      historyContainer.replaceChildren();
      displayedCount = 0;
      currentMonth = null;
      loadMoreContributors();
    };

    const resetFilters = (focusSearch = false) => {
      search.value = '';
      specialistOnly = false;
      uniqueOnly = false;
      specialistBtn.setAttribute('aria-pressed', 'false');
      uniqueBtn.setAttribute('aria-pressed', 'false');
      applyFilters();
      if (focusSearch) search.focus();
    };

    search.oninput = applyFilters;
    specialistBtn.onclick = () => {
      specialistOnly = !specialistOnly;
      specialistBtn.setAttribute('aria-pressed', String(specialistOnly));
      applyFilters();
    };
    uniqueBtn.onclick = () => {
      uniqueOnly = !uniqueOnly;
      uniqueBtn.setAttribute('aria-pressed', String(uniqueOnly));
      applyFilters();
    };
    clearBtn.onclick = () => resetFilters(true);
    refreshBtn.onclick = (e) => {
      e.stopPropagation();
      refreshTrack();
    };
    toggle.onclick = () => {
      const opening = tools.hidden;
      tools.hidden = !opening;
      toggle.setAttribute('aria-expanded', String(opening));
      if (!opening) {
        resetFilters(false);
        toggle.focus();
      } else {
        search.focus();
      }
    };
    search.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); toggle.click(); }
    };
    tools.onkeydown = e => {
      if (e.key === 'Escape' && !tools.hidden) {
        e.preventDefault();
        e.stopPropagation();
        toggle.click();
      }
    };
    setupClickOutsideClose(panel, button, themeToggle);
  };

  function showLoading() {
    panel.innerHTML = `
      <div class="mxm-panel-header"><h2 class="mxm-panel-title">Contributors</h2></div>
      <div class="mxm-loading-state mxm-fade-in" role="status">
        <div class="mxm-loading-dots" aria-hidden="true"><span></span><span></span><span></span></div>
        <span>Loading contributors…</span>
      </div>`;
    renderHeaderControls(panel);
    setupClickOutsideClose(panel, button, themeToggle);
  }

  function showMessage(state) {
    const empty = state === 'empty';
    const title = empty ? 'No contributor history' : 'Couldn’t load history';
    const guidance = empty
      ? 'Musixmatch returned no dated contributions. Check the song page before overwriting existing work.'
      : 'Check your connection and try again. If this continues, copy the technical details to include in a bug report.';
    // Keep account identifiers, mission URLs and document referrers out of the report.
    const fields = [
      ['Viewer', '5.6.0'], ['Status', title], ['Track ID', lastTaskId || 'Unavailable'],
      ['Studio', location.host], ['Time (UTC)', new Date().toISOString().slice(0, 19).replace('T', ' ')],
      ['Online', navigator.onLine ? 'Yes' : 'No'], ['Language', navigator.language],
      ['Viewport', innerWidth + ' × ' + innerHeight], ['Theme', isDark ? 'Dark' : 'Light']
    ];
    const report = fields.map(([key, value]) => key + ': ' + value).join('\n');
    const link = mxSafeUrl(button.dataset.lyricsUrl);
    panel.replaceChildren(resizeHandle);
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="mxm-panel-header"><h2 class="mxm-panel-title">Contributors</h2></div>
      <section class="mxm-state mxm-fade-in">
        ${mxIcon(empty ? 'users' : 'alert')}
        <h3 role="status">${title}</h3><p>${guidance}</p>
        <div class="mxm-links">
          <button type="button" class="mxm-link">${empty ? 'Check again' : 'Try again'}</button>
          ${link ? `<a class="mxm-link" href="${mxEscape(link)}" target="_blank" rel="noopener noreferrer">Song page ${mxIcon('arrow')}</a>` : ''}
        </div>
        <div class="mxm-tech">
          <button type="button" class="mxm-tech-toggle">Technical information ${mxIcon('down')}</button>
        </div>
      </section>`;
    const tech = body.querySelector('.mxm-tech');
    const content = document.createElement('div');
    content.className = 'mxm-tech-body';
    content.innerHTML = `
      <dl>${fields.map(([key, value]) => `<dt>${mxEscape(key)}</dt><dd>${mxEscape(value)}</dd>`).join('')}</dl>
      <button type="button" class="mxm-link" aria-live="polite">Copy details</button>`;
    attachDisclosure(tech, tech.querySelector('button'), content);
    content.querySelector('button').onclick = async e => {
      const copy = e.currentTarget;
      copy.textContent = await writeTextToClipboard(report) ? 'Copied!' : 'Select and copy the text above';
      setTimeout(() => { copy.textContent = 'Copy details'; }, 2200);
    };
    body.querySelector('.mxm-links button').onclick = refreshTrack;
    panel.appendChild(body);
    renderHeaderControls(panel);
    setupClickOutsideClose(panel, button, themeToggle);
  };

  // One history response can include several events for one short editing session.
  // "lyrics_missing" also occurs beside "lyrics_changed" and doesn't establish authorship.
  const activityLabels = new Map([
    ['lyrics_changed', 'Lyrics'], ['lyrics_added', 'Lyrics'], ['lyrics_edit', 'Lyrics'],
    ['lyrics_sent', 'Lyrics'], ['lyrics_subtitle_added', 'Timing'], ['lyrics_sync', 'Timing'],
    ['lyrics_subtitle_changed', 'Timing'], ['track_structure', 'Structure'],
    ['lyrics_richsync_added', 'Word timing'], ['lyrics_richsync_changed', 'Word timing']
  ]);

  function readHistory(html, trackId, languages = [], meta = null) {
    const script = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (script) {
      const data = JSON.parse(script[1]).props?.pageProps?.data;
      const responseId = data?.trackInfo?.data?.track?.commonTrackId;
      if (responseId != null && String(responseId) !== trackId) throw new Error('Track ID mismatch');
      const lyrics = data?.trackInfo?.data?.lyrics;
      const code = languageKey(lyrics?.language);
      if (code && code !== 'und') languages.push(code);
      if (lyrics?.languageDescription) languages.push(languageKey(lyrics.languageDescription));
      const rawLabel = cleanSheetText(lyrics?.languageDescription);
      if (meta && rawLabel && languageKey(rawLabel) !== 'und') meta.languageLabel = rawLabel;
      const history = data?.crowdTrackHistoryGet;
      if (Array.isArray(history?.data)) return history.data;
      if (data?.trackInfo?.error || history?.error) throw new Error('Track history unavailable');
    }
    // Older public pages embed the same four fields without the Next.js envelope.
    const records = [];
    const fields = /"name":("(?:[^"\\]|\\.)*"),"role":("[^"]+"),"contributionType":("[^"]+"),"date":("[^"]+")/g;
    for (const [, name, role, type, date] of html.matchAll(fields)) {
      records.push({ name: JSON.parse(name), role: JSON.parse(role), contributionType: JSON.parse(type), date: JSON.parse(date) });
    }
    if (!records.length && !script) throw new Error('Unrecognized track page');
    return records;
  }

  function groupActivity(records) {
    const events = [];
    for (const row of records) {
      if (!row || typeof row.name !== 'string' || typeof row.role !== 'string') continue;
      const name = row.name.trim();
      const role = row.role.trim();
      // Undated credits can't establish the latest contributor or a month.
      if (!name || !role || !row.date || /@|freelance/i.test(name) || role === 'mxm') continue;
      const date = new Date(row.date);
      if (!Number.isFinite(date.getTime())) continue;
      const avatar = mxSafeUrl(typeof row.avatar === 'string' ? row.avatar : row.avatar?.url);
      events.push({ name, role, date, action: row.contributionType, avatar });
    }
    events.sort((a, b) => b.date - a.date);
    const groups = [];
    for (const {name, role, date, action, avatar} of events) {
      let latest = groups[groups.length - 1];
      // Measure from the newest event, so repeated edits can't extend the window.
      if (!latest || latest.name !== name || latest.role !== role || latest.date - date > 30000) {
        latest = { name, role, date, labels: new Set() };
        groups.push(latest);
      }
      if (!latest.avatar && avatar.startsWith('https://')) latest.avatar = avatar;
      const label = activityLabels.get(action);
      if (label) latest.labels.add(label);
    }
    return groups.map(({name, role, date, labels, avatar}) => ({
      name, role, date, avatar, type: [...labels].join(' · ') || 'Contribution'
    }));
  }

  const activeTrack = () => location.pathname.startsWith('/tool')
    ? new URLSearchParams(location.search).get('commontrack_id') || '' : '';
  let generation = 0;
  let fetchTimer;
  let pendingRequest;
  let dismissWarning;

  function loadHistory(url, trackId) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 15000,
        onload(res) {
          try {
            if (res.status >= 400) throw new Error('Track page returned ' + res.status);
            const languages = [];
            const meta = { languageLabel: '' };
            const history = groupActivity(readHistory(res.responseText, trackId, languages, meta));
            resolve({ history, languages, languageLabel: meta.languageLabel });
          } catch (error) { reject(error); }
        },
        onerror: reject, ontimeout: () => reject(new Error('Track request timed out'))
      });
    });
  }

  function fetchContributorData(url, { forcePermissions = false } = {}) {
    if (pendingRequest) return pendingRequest;
    const trackId = lastTaskId;
    const requestGeneration = generation;
    const current = () => generation === requestGeneration && activeTrack() === trackId;
    const load = async () => {
      const permissions = fetchPermissionData({ force: forcePermissions });
      for (let attempt = 0; attempt < 4 && current(); attempt++) {
        try {
          const [{ history, languages, languageLabel }] = await Promise.all([loadHistory(url, trackId), permissions]);
          if (!current()) return null;
          trackLanguages = languages;
          trackLanguageLabel = languageLabel || '';
          currentPageContributors = history;
          lastLyricsUrl = url;
          debugLog('Grouped contributor activity', history);
          updateContributorDataCard();
          return history;
        } catch (error) {
          if (!current()) return null;
          debugError(error, { trackId, attempt });
          if (attempt === 3) {
            if (panel.style.display === 'block') showMessage('error');
            return null;
          }
          await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
        }
      }
      return null;
    };
    pendingRequest = load().finally(() => {
      if (requestGeneration === generation) pendingRequest = null;
    });
    return pendingRequest;
  }

  async function refreshTrack() {
    syncTrack();
    const url = button.dataset.lyricsUrl;
    if (!url || pendingRequest) return;
    const token = ++activePanelFetchToken;
    clearTimeout(fetchTimer);
    showLoading();
    const result = await fetchContributorData(url, { forcePermissions: true });
    if (result && token === activePanelFetchToken && panel.style.display === 'block') {
      renderContributors(result, true);
    }
  }

  function syncTrack() {
    const id = activeTrack();
    if (id === lastTaskId) return;
    activeControlsMenuCleanup?.();
    document.querySelector("dialog.mxm-name")?.close();
    generation++;
    clearTimeout(fetchTimer);
    pendingRequest = null;
    dismissWarning?.();
    trackLanguages = [];
    trackLanguageLabel = '';
    currentPageContributors = [];
    lastTaskId = id;
    lastLyricsUrl = '';
    confirmedSendButton = null;
    updateContributorDataCard();
    if (!id) {
      button.style.display = panel.style.display = 'none';
      delete button.dataset.lyricsUrl;
      return;
    }
    const artistId = document.querySelector('a[href*="/artist/"]')?.href.match(/\/artist\/(\d+)/)?.[1] || '54823687';
    const url = 'https://www.musixmatch.com/lyrics/' + artistId + '/' + encodeURIComponent(id);
    button.dataset.lyricsUrl = url;
    button.style.display = 'block';
    if (panel.style.display === 'block') showLoading();
    const token = generation;
    fetchTimer = setTimeout(async () => {
      if (token !== generation || id !== activeTrack() || pendingRequest || lastLyricsUrl === url) return;
      const result = await fetchContributorData(url);
      if (result && token === generation && panel.style.display === 'block') renderContributors(result, true);
    }, 350);
  }

  // --- Controls, Context Menu & Overwrite Warning ---
  const CONTROLS_STYLE_ID = 'mxm-controls-styles';
  const injectControlsStyles = () => {
    if (document.getElementById(CONTROLS_STYLE_ID)) return;
    const styleEl = document.createElement('style');
    styleEl.id = CONTROLS_STYLE_ID;
    styleEl.textContent = `
      @keyframes mxm-ctl-popup-in {
        from { opacity: 0; transform: translate(-50%, -48%) scale(0.97); }
        to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
      }
      @keyframes mxm-ctl-menu-in {
        from { opacity: 0; transform: translateY(4px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes mxm-ctl-toast-in {
        from { opacity: 0; transform: translateY(-4px) scale(0.96); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes mxm-ctl-pop {
        0% { transform: scale(0.78); }
        60% { transform: scale(1.08); }
        100% { transform: scale(1); }
      }
      @keyframes mxm-ctl-dot {
        0%, 80%, 100% { opacity: 0.35; transform: translateY(0); }
        40% { opacity: 1; transform: translateY(-3px); }
      }

      .mxm-header-controls .mxm-btn-icon {
        position: static;
        top: auto;
        right: auto;
        margin: 0;
        padding: 0;
        width: 29px;
        height: 29px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--mxm-cv-text-secondary);
        display: grid;
        place-items: center;
        cursor: pointer;
        flex: none;
        transition: background-color 140ms ease, color 140ms ease, transform 140ms ease;
      }
      .mxm-header-controls .mxm-btn-icon:hover {
        background: var(--mxm-cv-hover);
        color: var(--mxm-cv-text);
        transform: none;
      }
      .mxm-header-controls .mxm-btn-icon:active {
        transform: scale(0.92);
      }
      .mxm-header-controls .mxm-btn-icon:focus-visible {
        outline: 2px solid var(--mxm-cv-accent);
        outline-offset: 2px;
      }
      .mxm-header-controls .mxm-btn-icon svg,
      .mxm-popup svg,
      .mxm-menu svg {
        display: inline-block;
        vertical-align: middle;
        flex: none;
        stroke: currentColor;
        stroke-width: 1.8;
        stroke-linecap: round;
        stroke-linejoin: round;
        fill: none;
      }
      .mxm-header-controls .mxm-btn-icon svg {
        width: 17px;
        height: 17px;
      }
      .mxm-copy-btn[data-copied="true"] {
        color: #10724e;
      }
      [data-mxm-theme="dark"] .mxm-copy-btn[data-copied="true"] {
        color: #84e2bb;
      }
      .mxm-copy-check {
        display: grid;
        place-items: center;
        animation: mxm-ctl-pop 160ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .mxm-copy-toast {
        position: absolute;
        top: 50px;
        right: 16px;
        padding: 4px 8px;
        border-radius: 7px;
        border: 1px solid var(--mxm-cv-border);
        background: var(--mxm-cv-bg);
        color: var(--mxm-cv-text);
        font-family: -apple-system, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 11.5px;
        font-weight: 550;
        line-height: 1.3;
        white-space: nowrap;
        box-shadow: 0 6px 16px -6px rgba(0, 0, 0, 0.22);
        pointer-events: none;
        z-index: 100002;
        animation: mxm-ctl-toast-in 150ms cubic-bezier(0.22, 1, 0.36, 1);
        transition: opacity 150ms ease, transform 150ms ease;
      }
      .mxm-copy-toast[data-leaving="true"] {
        opacity: 0;
        transform: translateY(-3px);
      }

      @container (max-width: 286px) {
        .mxm-panel-header .mxm-header-controls .mxm-btn-icon { width: 25px; }
        .mxm-panel-header .mxm-panel-title { font-size: 15px; }
      }

      /* Panel loading state */
      .mxm-loading-state {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 13px;
        border-radius: 12px;
        border: 1px solid var(--mxm-cv-border);
        background: var(--mxm-cv-hover);
        font-size: 13px;
        color: var(--mxm-cv-text-secondary);
      }
      .mxm-loading-dots {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .mxm-loading-dots span {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--mxm-cv-accent);
        animation: mxm-ctl-dot 1s ease-in-out infinite;
      }
      .mxm-loading-dots span:nth-child(2) { animation-delay: 0.14s; }
      .mxm-loading-dots span:nth-child(3) { animation-delay: 0.28s; }

      /* Shared theme tokens for popup & menu roots */
      .mxm-popup,
      .mxm-menu,
      .mxm-popup[data-mxm-theme="light"],
      .mxm-menu[data-mxm-theme="light"] {
        --mxm-cv-bg: #ffffff;
        --mxm-cv-text: #222326;
        --mxm-cv-text-secondary: #66686f;
        --mxm-cv-border: #dedfe3;
        --mxm-cv-hover: #f1f1f4;
        --mxm-cv-accent: var(--mxm-paletteBrand100, #FC532E);
        --mxm-ctl-well: #f7f7f9;
        --mxm-ctl-divider: #eaeaed;
        --mxm-ctl-ask: #905400;
        --mxm-ctl-ask-bg: #fff0d5;
        --mxm-ctl-no: #ad3434;
        --mxm-ctl-no-bg: #ffebea;
        --mxm-ctl-ok: #10724e;
        --mxm-ctl-ok-bg: #e0f6ed;
        --mxm-ctl-popup-shadow: 0 18px 48px -12px rgba(23, 23, 27, 0.24), 0 4px 12px rgba(23, 23, 27, 0.08);
        --mxm-ctl-menu-shadow: 0 12px 32px -8px rgba(23, 23, 27, 0.2), 0 2px 6px rgba(23, 23, 27, 0.08);
        box-sizing: border-box;
        font-family: -apple-system, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 14px;
        line-height: 1.4;
        color: var(--mxm-cv-text);
        background: var(--mxm-cv-bg);
        border: 1px solid var(--mxm-cv-border);
        -webkit-font-smoothing: antialiased;
        text-align: left;
      }
      .mxm-popup[data-mxm-theme="dark"],
      .mxm-menu[data-mxm-theme="dark"] {
        --mxm-cv-bg: #1f1f1f;
        --mxm-cv-text: #ffffff;
        --mxm-cv-text-secondary: #bdbdbd;
        --mxm-cv-border: #343434;
        --mxm-cv-hover: #303030;
        --mxm-cv-accent: var(--mxm-paletteBrand100, #FC532E);
        --mxm-ctl-well: #292929;
        --mxm-ctl-divider: #333333;
        --mxm-ctl-ask: #ffcb72;
        --mxm-ctl-ask-bg: #46351e;
        --mxm-ctl-no: #ff9d9a;
        --mxm-ctl-no-bg: #482627;
        --mxm-ctl-ok: #84e2bb;
        --mxm-ctl-ok-bg: #163d31;
        --mxm-ctl-popup-shadow: 0 20px 56px -12px rgba(0, 0, 0, 0.65), 0 4px 14px rgba(0, 0, 0, 0.35);
        --mxm-ctl-menu-shadow: 0 14px 36px -8px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.3);
      }
      .mxm-popup *,
      .mxm-popup *::before,
      .mxm-popup *::after,
      .mxm-menu *,
      .mxm-menu *::before,
      .mxm-menu *::after {
        box-sizing: border-box;
      }

      /* Context menu */
      .mxm-menu {
        position: fixed;
        min-width: 212px;
        max-width: min(253px, calc(100vw - 16px));
        max-height: calc(100vh - 16px);
        max-height: calc(100dvh - 16px);
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 6px;
        border-radius: 13px;
        box-shadow: var(--mxm-ctl-menu-shadow);
        z-index: 10000002;
        animation: mxm-ctl-menu-in 160ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .mxm-menu-item {
        font: inherit;
        font-size: 13px;
        font-weight: 450;
        line-height: 1.35;
        letter-spacing: normal;
        margin: 0;
        padding: 10px;
        width: 100%;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--mxm-cv-text);
        display: flex;
        align-items: center;
        gap: 10px;
        text-align: left;
        cursor: pointer;
        appearance: none;
        transition: background-color 140ms ease, color 140ms ease, transform 140ms ease;
      }
      .mxm-menu-item svg {
        width: 16px;
        height: 16px;
        color: var(--mxm-cv-text-secondary);
        transition: color 140ms ease;
      }
      .mxm-menu-item:hover,
      .mxm-menu-item:focus-visible {
        background: var(--mxm-cv-hover);
        color: var(--mxm-cv-text);
      }
      .mxm-menu-item:hover svg,
      .mxm-menu-item:focus-visible svg {
        color: var(--mxm-cv-text);
      }
      .mxm-menu-item:active {
        transform: scale(0.985);
      }
      .mxm-menu-item:focus-visible {
        outline: 2px solid var(--mxm-cv-accent);
        outline-offset: -2px;
      }
      .mxm-menu-item.is-debug-on svg {
        color: var(--mxm-cv-accent);
      }
      .mxm-menu-dot {
        margin-left: auto;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--mxm-cv-accent);
        flex: none;
      }
      .mxm-menu-sep {
        border: 0;
        border-top: 1px solid var(--mxm-ctl-divider);
        margin: 4px;
      }

      /* Overwrite warning popup */
      .mxm-popup {
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: calc(100vw - 24px);
        max-width: 420px;
        max-height: calc(100vh - 24px);
        max-height: calc(100dvh - 24px);
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 20px;
        border-radius: 17px;
        box-shadow: var(--mxm-ctl-popup-shadow);
        z-index: 10000001;
        scrollbar-width: thin;
        scrollbar-color: var(--mxm-cv-border) transparent;
        animation: mxm-ctl-popup-in 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .mxm-popup::-webkit-scrollbar { width: 6px; }
      .mxm-popup::-webkit-scrollbar-thumb {
        background: var(--mxm-cv-border);
        border-radius: 8px;
      }
      .mxm-popup::-webkit-scrollbar-track { background: transparent; }
      .mxm-popup-sign {
        display: grid;
        place-items: center;
        width: 40px;
        height: 40px;
        border-radius: 12px;
        background: var(--mxm-ctl-ask-bg);
        color: var(--mxm-ctl-ask);
      }
      .mxm-popup-sign.is-no {
        background: var(--mxm-ctl-no-bg);
        color: var(--mxm-ctl-no);
      }
      .mxm-popup-sign.is-yes {
        background: var(--mxm-ctl-ok-bg);
        color: var(--mxm-ctl-ok);
      }
      .mxm-popup-sign.is-unknown {
        background: var(--mxm-cv-hover);
        color: var(--mxm-cv-text-secondary);
      }
      .mxm-popup-sign svg {
        width: 22px;
        height: 22px;
      }
      .mxm-popup-title {
        margin: 13px 0 6px;
        font-size: 20px;
        font-family: gordita-bold, -apple-system, system-ui, sans-serif;
        font-weight: 400;
        letter-spacing: normal;
        line-height: 1.3;
        color: var(--mxm-cv-text);
      }
      .mxm-popup-desc {
        margin: 0 0 16px;
        font-size: 14px;
        line-height: 1.5;
        color: var(--mxm-cv-text-secondary);
        overflow-wrap: anywhere;
      }
      .mxm-popup-desc b {
        color: var(--mxm-cv-text);
        font-weight: 600;
      }
      .mxm-popup-well {
        padding: 13px;
        border: 1px solid var(--mxm-ctl-divider);
        border-radius: 12px;
        background: var(--mxm-ctl-well);
        font-size: 13px;
        line-height: 1.5;
      }
      .mxm-popup-group + .mxm-popup-group {
        margin-top: 12px;
        padding-top: 12px;
        border-top: 1px solid var(--mxm-ctl-divider);
      }
      .mxm-popup-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 5px;
      }
      .mxm-popup-line:last-child {
        margin-bottom: 0;
      }
      .mxm-popup-label {
        color: var(--mxm-cv-text-secondary);
      }
      .mxm-popup-value {
        color: var(--mxm-cv-text);
        font-weight: 600;
        overflow-wrap: anywhere;
      }
      .mxm-popup-pills {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        justify-content: flex-end;
      }
      .mxm-popup-note {
        text-align: left;
        margin: 7px 0 0;
        color: var(--mxm-cv-text);
        font-size: 13px;
        line-height: 1.5;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }
      .mxm-popup-group .mxm-popup-note:first-child {
        margin-top: 0;
      }
      .mxm-popup-links {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-top: 12px;
      }
      .mxm-popup-links:first-child {
        margin-top: 0;
      }
      .mxm-popup-actions {
        display: flex;
        align-items: center;
        gap: 9px;
        margin-top: 18px;
      }
      .mxm-popup-btn {
        font: inherit;
        flex: 1;
        min-width: 0;
        margin: 0;
        padding: 10px 8px;
        border-radius: 9px;
        font-size: 13px;
        font-weight: 550;
        line-height: 1.35;
        cursor: pointer;
        appearance: none;
        border: 1px solid var(--mxm-cv-border);
        background: var(--mxm-cv-bg);
        color: var(--mxm-cv-text);
        transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, transform 140ms ease;
      }
      .mxm-popup-btn-secondary:hover {
        background: var(--mxm-cv-hover);
        box-shadow: none;
        transform: none;
      }
      .mxm-popup-btn-primary {
        border-color: transparent;
        background: var(--mxm-paletteBrand100, #FC532E);
        color: #ffffff;
        font-weight: 600;
      }
      .mxm-popup-btn-primary:hover {
        background: #DF4323;
        box-shadow: none;
        transform: none;
      }
      .mxm-popup-btn:active {
        transform: scale(0.98);
      }
      .mxm-popup-btn:focus-visible {
        outline: 2px solid var(--mxm-cv-accent);
        outline-offset: 2px;
      }
      .mxm-popup-legal {
        display: block;
        margin-top: 14px;
        font-size: 12px;
        line-height: 1.5;
        color: var(--mxm-cv-text-secondary);
      }

      @media (max-width: 360px) {
        .mxm-popup { padding: 16px; }
        .mxm-popup-well { padding: 11px; }
        .mxm-popup-btn { padding: 10px 6px; }
      }
      @media (max-height: 460px) {
        .mxm-popup { padding: 16px; }
        .mxm-popup-sign { width: 34px; height: 34px; border-radius: 10px; }
        .mxm-popup-sign svg { width: 19px; height: 19px; }
        .mxm-popup-title { margin: 10px 0 5px; }
        .mxm-popup-desc { margin-bottom: 12px; }
        .mxm-popup-actions { margin-top: 14px; }
        .mxm-popup-legal { margin-top: 10px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .mxm-popup,
        .mxm-menu,
        .mxm-copy-toast,
        .mxm-copy-check,
        .mxm-loading-dots span,
        .mxm-popup-btn,
        .mxm-menu-item,
        .mxm-header-controls .mxm-btn-icon,
        .mxm-fade-in {
          animation: none !important;
          transition: none !important;
        }
        .mxm-loading-dots span { opacity: 0.7; }
      }
    `;
    document.head.appendChild(styleEl);
  };
  injectControlsStyles();

  let activePanelFetchToken = 0;
  let activeControlsMenuCleanup = null;

  const syncControlsTheme = () => {
    const theme = isDark ? 'dark' : 'light';
    syncThemeToggle();
    document.querySelectorAll('.mxm-popup, .mxm-menu').forEach((el) => {
      el.setAttribute('data-mxm-theme', theme);
    });
  };

  const writeTextToClipboard = async (text) => {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
        debugError(err, { context: 'clipboard.writeText' });
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;top:0;left:0;';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (err) {
      debugError(err, { context: 'execCommand.copy' });
    } finally {
      ta.remove();
    }
    return ok;
  };

  const showCopyToast = (targetPanel, message) => {
    targetPanel.querySelector('.mxm-copy-toast')?.remove();
    const toast = document.createElement('div');
    toast.className = 'mxm-copy-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = message;
    targetPanel.querySelector('.mxm-panel-header').appendChild(toast);
    setTimeout(() => {
      if (!toast.isConnected) return;
      toast.setAttribute('data-leaving', 'true');
      setTimeout(() => toast.remove(), 160);
    }, 1340);
  };

  // Helper to handle click outside to close panel
  const setupClickOutsideClose = (panel, button, themeToggle) => {
    if (panel._clickOutsideHandler) {
      document.removeEventListener('click', panel._clickOutsideHandler);
    }
    if (panel._clickOutsideTimer) {
      clearTimeout(panel._clickOutsideTimer);
    }

    const clickOutsideHandler = (e) => {
      if (panel.style.display === 'none') return;
      if (e.target.closest?.('.mxm-menu, .mxm-popup')) return;
      if (!panel.contains(e.target) && !button.contains(e.target) && (!themeToggle || !themeToggle.contains(e.target))) {
        panel.style.display = 'none';
      }
    };

    panel._clickOutsideHandler = clickOutsideHandler;
    panel._clickOutsideTimer = setTimeout(() => {
      panel._clickOutsideTimer = null;
      document.addEventListener('click', clickOutsideHandler);
    }, 100);
  };

  // Helper for rendering header controls (Theme, Copy, Close)
  const renderHeaderControls = (panel) => {
    if (panel.querySelector('.mxm-header-controls')) return;

    const controls = document.createElement('div');
    controls.className = 'mxm-header-controls';

    // Reuse existing themeToggle inside header flex bar
    if (themeToggle.parentNode && themeToggle.parentNode !== controls) {
      themeToggle.parentNode.removeChild(themeToggle);
    }
    themeToggle.type = 'button';
    themeToggle.style.position = 'static';
    themeToggle.style.margin = '0';
    themeToggle.classList.add('mxm-btn-icon');
    syncControlsTheme();
    if (!themeToggle._mxmControlsBound) {
      themeToggle.addEventListener('click', () => queueMicrotask(syncControlsTheme));
      themeToggle._mxmControlsBound = true;
    }
    controls.appendChild(themeToggle);

    // Copy Track ID Button
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'mxm-btn-icon mxm-copy-btn';
    copyBtn.title = 'Copy track ID';
    copyBtn.setAttribute('aria-label', 'Copy track ID');
    copyBtn.innerHTML = mxIcon('clip');
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      const trackId = lastTaskId || new URLSearchParams(location.search).get('commontrack_id') || '';
      if (!trackId) {
        showCopyToast(panel, 'No track ID');
        return;
      }
      const ok = await writeTextToClipboard(trackId);
      if (!ok) {
        showCopyToast(panel, 'Copy failed');
        return;
      }
      if (copyBtn._resetTimer) clearTimeout(copyBtn._resetTimer);
      copyBtn.dataset.copied = 'true';
      copyBtn.title = 'Copied track ID';
      copyBtn.setAttribute('aria-label', 'Copied track ID');
      copyBtn.innerHTML = `<span class="mxm-copy-check">${mxIcon('check')}</span>`;
      showCopyToast(panel, 'Copied!');
      copyBtn._resetTimer = setTimeout(() => {
        copyBtn._resetTimer = null;
        if (!copyBtn.isConnected) return;
        delete copyBtn.dataset.copied;
        copyBtn.title = 'Copy track ID';
        copyBtn.setAttribute('aria-label', 'Copy track ID');
        copyBtn.innerHTML = mxIcon('clip');
      }, 1500);
    };
    controls.appendChild(copyBtn);

    // Close Button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mxm-btn-icon';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.innerHTML = mxIcon('x');
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      panel.style.display = 'none';
    };
    controls.appendChild(closeBtn);

    panel.querySelector('.mxm-panel-header').appendChild(controls);
  };

  button.onclick = async () => {
    syncTrack();
    const requestToken = ++activePanelFetchToken;
    const lyricsURL = button.dataset.lyricsUrl;
    const currentTaskId = new URLSearchParams(window.location.search).get('commontrack_id');
    if (!lyricsURL || !currentTaskId || currentTaskId !== lastTaskId || !activeTrack()) return;

    // Show panel with entrance animation
    panel.style.display = 'block';
    panel.classList.remove('mxm-fade-in');
    void panel.offsetWidth;
    panel.classList.add('mxm-fade-in');

    panel.innerHTML = '';

    // Show loading state and fetch when no data is cached for the current track
    if (currentPageContributors.length === 0) {
      showLoading();

      const fetchedContributors = await fetchContributorData(lyricsURL);
      const liveTaskId = new URLSearchParams(window.location.search).get('commontrack_id');
      if (
        requestToken !== activePanelFetchToken ||
        lyricsURL !== button.dataset.lyricsUrl ||
        currentTaskId !== lastTaskId ||
        liveTaskId !== currentTaskId ||
        !location.pathname.startsWith('/tool') ||
        panel.style.display === 'none'
      ) {
        debugLog('Ignoring stale contributor fetch result', { lyricsURL, currentTaskId, liveTaskId, lastTaskId });
        return;
      }
      if (fetchedContributors) {
        renderContributors(fetchedContributors, false);
      }
      return;
    }

    renderContributors(currentPageContributors, false);
    if (!isPermissionCacheFresh() && !permissionFetchPromise) {
      const expectedVersion = permissionVersion;
      fetchPermissionData().then(() => {
        if (permissionVersion === expectedVersion) return;
        updateContributorDataCard();
        if (
          requestToken !== activePanelFetchToken ||
          currentTaskId !== activeTrack() ||
          panel.style.display === 'none' ||
          currentPageContributors.length === 0
        ) return;
        const searchOpen = Boolean(panel.querySelector('#mxm-search-tools:not([hidden])'));
        const disclosureOpen = Boolean(panel.querySelector('.mxm-disclosure.is-open'));
        if (lastPermissionRowsChanged && !searchOpen && !disclosureOpen) {
          renderContributors(currentPageContributors, true);
        } else {
          syncPermissionBanner();
        }
      });
    }
  };

  // Studio only shows the signed-in name in the missions account menu.
  // Open that UI in a temporary same-origin frame only while Set My Name is open.
  async function detectStudioName(dialog) {
    const frame = document.createElement('iframe');
    frame.name = 'mxm-profile-preview';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;left:-1500px;top:0;width:1280px;height:720px;visibility:hidden;pointer-events:none';
    frame.src = '/missions';
    document.body.appendChild(frame);
    try {
      let opened = false;
      for (let i = 0; i < 40 && dialog.open; i++) {
        await new Promise(resolve => setTimeout(resolve, 200));
        const doc = frame.contentDocument;
        if (!dialog.open || !doc || doc.location.pathname !== '/missions') continue;
        const marker = [...doc.querySelectorAll('[dir="auto"]')].find(el => /^Logged in with\b/i.test(el.textContent.trim()));
        if (marker) return marker.previousElementSibling?.textContent.trim() || '';
        if (opened) continue;
        const avatar = [...doc.querySelectorAll('[style*="background-image"]')].find(el => {
          const r = el.getBoundingClientRect();
          return r.width === 36 && r.height === 36 && r.top >= 0 && r.top < 32 && r.left > 1180;
        });
        if (avatar) { opened = true; avatar.click(); }
      }
    } catch (error) { debugError(error, { context: 'Studio profile' }); }
    finally { frame.remove(); }
    return '';
  }

  function editDisplayName() {
    const saved = (localStorage.getItem('mxmMyName') || '').trim();
    const dialog = document.createElement('dialog');
    dialog.className = 'mxm-popup mxm-name';
    dialog.dataset.mxmTheme = isDark ? 'dark' : 'light';
    dialog.setAttribute('aria-labelledby', 'mxm-name-title');
    dialog.innerHTML = `
      <form method="dialog">
        <h2 id="mxm-name-title" class="mxm-popup-title">Set my name</h2>
        <p class="mxm-name-help">Use your exact name from the permission sheet. The viewer skips overwrite warnings on your own contributions in this browser.</p>
        <label for="mxm-name-input">Musixmatch name</label>
        <input class="mxm-field" id="mxm-name-input" autocomplete="off" autofocus>
        <div class="mxm-name-detected" hidden>
          <span class="mxm-name-detected-text"></span>
          <button type="button" class="mxm-name-use" data-use-detected>Use</button>
        </div>
        <p class="mxm-name-note" role="status" hidden></p>
        <div class="mxm-popup-actions">
          <button type="button" class="mxm-popup-btn mxm-popup-btn-secondary" data-clear>Clear</button>
          <button type="button" class="mxm-popup-btn mxm-popup-btn-secondary" data-cancel>Cancel</button>
          <button type="submit" class="mxm-popup-btn mxm-popup-btn-primary">Save</button>
        </div>
      </form>`;
    const input = dialog.querySelector('input');
    input.value = saved;
    const save = dialog.querySelector('[type="submit"]');
    const suggestion = dialog.querySelector('.mxm-name-detected');
    const note = dialog.querySelector('.mxm-name-note');
    let edited = false;
    let detected = '';
    const sync = () => {
      save.disabled = !input.value.trim();
      suggestion.hidden = !detected || input.value.trim() === detected;
    };
    input.oninput = () => { edited = true; sync(); };
    sync();
    const clear = dialog.querySelector('[data-clear]');
    clear.hidden = !saved;
    clear.onclick = () => { localStorage.removeItem('mxmMyName'); dialog.close(); };
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = () => {
      const value = input.value.trim();
      if (!value || value.toLowerCase() === 'remove') localStorage.removeItem('mxmMyName');
      else localStorage.setItem('mxmMyName', value);
    };
    dialog.onclose = () => { dialog.remove(); button.focus({preventScroll:true}); };
    dialog.onkeydown = e => e.stopPropagation();
    document.body.appendChild(dialog);
    dialog.showModal();
    input.select();
    note.hidden = false;
    note.textContent = 'Checking your Studio name…';
    detectStudioName(dialog).then(name => {
      if (!dialog.open) return;
      detected = name;
      if (!name) {
        note.textContent = 'Couldn’t detect your name. Enter it manually.';
        return;
      }
      const useName = () => {
        input.value = name;
        note.textContent = 'Confirm your Studio name with Save.';
        sync();
      };
      suggestion.querySelector('span').textContent = 'Studio name · ' + name;
      suggestion.querySelector('button').onclick = useName;
      note.textContent = '';
      if (!saved && !edited) useName();
      sync();
    });
  }

  const menuItems = (menu, event, button) => [
    { text: 'Visit Website', icon: 'site', url: 'https://bryyce19.github.io/mxm-contribs/' },
    { text: 'Documentation', icon: 'book', url: 'https://bryyce19.github.io/mxm-contribs/guide' },
    {
      text: debugMode ? 'Disable Debug Mode' : 'Enable Debug Mode',
      icon: 'bug',
      separatorBefore: true,
      isDebugActive: debugMode,
      action: () => {
        debugMode = !debugMode;
        debugLog('Debug mode', debugMode ? 'enabled' : 'disabled');
      }
    },
    {
      text: 'Set My Name',
      icon: 'profile',
      action: editDisplayName
    },
    {
      text: 'Reset Panel Size',
      icon: 'size',
      action: () => {
        panel.style.width = '360px';
        localStorage.removeItem('mxmPanelWidth');
      }
    }
  ];

  // Context menu on launcher button
  button.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (activeControlsMenuCleanup) activeControlsMenuCleanup();

    const menu = document.createElement('div');
    menu.className = 'mxm-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-mxm-theme', isDark ? 'dark' : 'light');

    const cleanupMenu = () => {
      if (menu.parentNode) menu.parentNode.removeChild(menu);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('contextmenu', onDocContextMenu);
      document.removeEventListener('keydown', onDocKeydown);
      window.removeEventListener('resize', cleanupMenu);
      if (activeControlsMenuCleanup === cleanupMenu) activeControlsMenuCleanup = null;
    };

    const items = menuItems(menu, e, button);
    const itemButtons = [];
    items.forEach((item) => {
      if (item.separatorBefore) {
        const sep = document.createElement('hr');
        sep.className = 'mxm-menu-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = item.isDebugActive ? 'mxm-menu-item is-debug-on' : 'mxm-menu-item';
      btn.setAttribute('role', 'menuitem');
      const label = document.createElement('span');
      label.textContent = item.text;
      if (item.icon) btn.innerHTML = mxIcon(item.icon);
      btn.appendChild(label);
      if (item.isDebugActive) {
        const dot = document.createElement('span');
        dot.className = 'mxm-menu-dot';
        dot.setAttribute('aria-hidden', 'true');
        btn.appendChild(dot);
      }
      btn.onclick = (ev) => {
        ev.stopPropagation();
        cleanupMenu();
        if (item.url) {
          window.open(item.url, '_blank', 'noopener,noreferrer');
        } else if (item.action) {
          item.action(ev);
        }
      };
      menu.appendChild(btn);
      itemButtons.push(btn);
    });

    // Append off-corner briefly in same turn to measure exact dimensions
    menu.style.left = '0px';
    menu.style.top = '0px';
    document.body.appendChild(menu);

    const margin = 8;
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;
    const isKeyboard = e.clientX === 0 && e.clientY === 0;
    const btnRect = button.getBoundingClientRect();
    const anchorX = isKeyboard ? btnRect.right : e.clientX;
    const anchorY = isKeyboard ? btnRect.top - 8 : e.clientY;

    let left = anchorX;
    let originX = 'left';
    if (isKeyboard || left + menuWidth > window.innerWidth - margin) {
      left = anchorX - menuWidth;
      originX = 'right';
    }
    left = Math.max(margin, Math.min(left, window.innerWidth - menuWidth - margin));

    let top = anchorY;
    let originY = 'top';
    if (isKeyboard || top + menuHeight > window.innerHeight - margin) {
      top = anchorY - menuHeight;
      originY = 'bottom';
    }
    top = Math.max(margin, Math.min(top, window.innerHeight - menuHeight - margin));

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.transformOrigin = `${originY} ${originX}`;

    const onDocClick = (ev) => {
      if (!menu.contains(ev.target)) cleanupMenu();
    };
    const onDocContextMenu = (ev) => {
      if (!menu.contains(ev.target) && !button.contains(ev.target)) cleanupMenu();
    };
    const onDocKeydown = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cleanupMenu();
        button.focus({ preventScroll: true });
        return;
      }
      if (!itemButtons.length) return;
      const idx = itemButtons.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        itemButtons[(idx + 1 + itemButtons.length) % itemButtons.length].focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        itemButtons[(idx - 1 + itemButtons.length) % itemButtons.length].focus();
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        itemButtons[0].focus();
      } else if (ev.key === 'End') {
        ev.preventDefault();
        itemButtons[itemButtons.length - 1].focus();
      }
    };

    if (isKeyboard && itemButtons.length) {
      itemButtons[0].focus({ preventScroll: true });
    }

    activeControlsMenuCleanup = cleanupMenu;
    setTimeout(() => {
      if (activeControlsMenuCleanup !== cleanupMenu) return;
      document.addEventListener('click', onDocClick);
      document.addEventListener('contextmenu', onDocContextMenu);
      document.addEventListener('keydown', onDocKeydown);
      window.addEventListener('resize', cleanupMenu);
    }, 0);
  });

  // Overwrite confirmation popup
  const createOverwritePopup = (contributorName, permission) => {
    const safeName = String(contributorName || '');
    const keyExact = normalizePermissionName(safeName);
    const keyInit = normalizeName(safeName);
    const rawPerm = normalizePermission(permission);
    const permVariant = ['ask', 'yes', 'no'].includes(rawPerm) ? rawPerm : 'unknown';
    const permIcon = permVariant === 'unknown' ? 'info' : permVariant;

    debugLog('Creating overwrite popup:', {
      contributorName: safeName,
      permission: rawPerm,
      keyExact,
      keyInit
    });

    const popup = document.createElement('div');
    popup.className = 'mxm-popup';
    popup.setAttribute('role', 'alertdialog');
    popup.setAttribute('aria-modal', 'true');
    popup.setAttribute('aria-labelledby', 'mxm-overwrite-title');
    popup.setAttribute('aria-describedby', 'mxm-overwrite-desc');
    popup.setAttribute('data-mxm-theme', isDark ? 'dark' : 'light');

    const matchRows = relevantRows(mxGetPermissionRows(contributorName));
    const groups = new Map();
    matchRows.forEach((row) => {
      const lang = String(row.language || '').trim();
      if (!groups.has(lang)) groups.set(lang, []);
      groups.get(lang).push(row);
    });

    const groupEntries = Array.from(groups.entries()).map(([language, rows]) => ({
      language,
      rows,
      perms: [...new Set(rows.map((r) => normalizePermission(r.permission)).filter(Boolean))],
      notes: [...new Set(rows.map((r) => String(r.note || '').trim()).filter(Boolean))],
      linkPairs: buildPopupLinkPairs(rows)
    }));

    const nonEmptyLinkSigs = new Set(
      groupEntries.filter((g) => g.linkPairs.length > 0).map((g) => JSON.stringify(g.linkPairs))
    );
    const showLinksPerGroup = nonEmptyLinkSigs.size > 1;
    const sharedLinkPairs = showLinksPerGroup ? [] : buildPopupLinkPairs(matchRows);

    const renderLinksBlock = (pairs) => {
      const html = pairs.map((entry) => mxContacts(entry)).filter(Boolean).join('');
      return html ? `<div class="mxm-popup-links">${html}</div>` : '';
    };

    const unknownLangAmbiguous = !getTrackLanguageProfile().size && matchRows.some(row => !generalRule(row));
    const regionAmbiguous = getTrackLanguageProfile().size > 0 && isRegionFallbackOnly(matchRows);
    const ambiguous = unknownLangAmbiguous || regionAmbiguous;
    const groupsHtml = groupEntries.map((group) => {
      const showPerms = ambiguous || groupEntries.length > 1 || group.perms.some((p) => p !== rawPerm);
      const langLine = group.language
        ? `<div class="mxm-popup-line"><span class="mxm-popup-label">Language</span><strong class="mxm-popup-value">${mxEscape(group.language)}</strong></div>`
        : '';
      const permLine = showPerms && group.perms.length > 0
        ? `<div class="mxm-popup-line"><span class="mxm-popup-label">Overwrite</span><div class="mxm-popup-pills">${group.perms.map((p) => mxStatus(p)).join('')}</div></div>`
        : '';
      const notesHtml = group.notes.map((note) => `<p class="mxm-popup-note"><span class="mxm-note-label">Note</span>${mxEscape(note)}</p>`).join('');
      const linksHtml = showLinksPerGroup ? renderLinksBlock(group.linkPairs) : '';
      const inner = `${langLine}${permLine}${notesHtml}${linksHtml}`;
      return inner ? `<div class="mxm-popup-group">${inner}</div>` : '';
    }).filter(Boolean).join('');

    const sharedLinksHtml = renderLinksBlock(sharedLinkPairs);
    const detailsHtml = (groupsHtml || sharedLinksHtml)
      ? `<div class="mxm-popup-well">${groupsHtml}${sharedLinksHtml}</div>`
      : '';

    const descAction = unknownLangAmbiguous
      ? 'has language-specific preferences. The track language is unknown. Check the notes below before continuing.'
      : regionAmbiguous
        ? 'has a preference for a related Portuguese variant, and this track\u2019s language tag doesn\u2019t confirm an exact regional match. Check the details below before continuing.'
        : permVariant === 'ask'
          ? 'asks to be contacted before you overwrite these lyrics.'
          : permVariant === 'yes'
            ? 'allows overwrites on these lyrics.'
            : permVariant === 'no'
              ? 'doesn\u2019t allow overwrites on these lyrics.'
              : 'has no confirmed overwrite permission on file. Check any notes below.';

    popup.innerHTML = `
      <div class="mxm-popup-sign is-${permVariant}" aria-hidden="true">${mxIcon(permIcon)}</div>
      <h2 id="mxm-overwrite-title" class="mxm-popup-title">Overwrite warning</h2>
      <p id="mxm-overwrite-desc" class="mxm-popup-desc"><b>${mxEscape(safeName)}</b> ${descAction}</p>
      ${detailsHtml}
      <div class="mxm-popup-actions">
        <button type="button" id="mxm-cancel-overwrite" class="mxm-popup-btn mxm-popup-btn-secondary">Go back</button>
        <button type="button" id="mxm-confirm-overwrite" class="mxm-popup-btn mxm-popup-btn-primary">Proceed Anyway</button>
      </div>
      <small class="mxm-popup-legal">Overwriting lyrics without permission is against Musixmatch guidelines and may result in demotion from your current rank.</small>
    `;

    const cancelBtn = popup.querySelector('#mxm-cancel-overwrite');
    const confirmBtn = popup.querySelector('#mxm-confirm-overwrite');

    const onKeydown = (e) => {
      if (!popup.isConnected) {
        document.removeEventListener('keydown', onKeydown);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        detachKeydown();
        cancelBtn?.click();
        return;
      }
      if (e.key === 'Tab') {
        const focusable = Array.from(
          popup.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')
        ).filter((el) => el.getClientRects().length > 0);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const detachKeydown = () => document.removeEventListener('keydown', onKeydown);
    popup.detachKeydown = detachKeydown;
    document.addEventListener('keydown', onKeydown);

    requestAnimationFrame(() => {
      if (popup.isConnected) cancelBtn?.focus({ preventScroll: true });
    });

    return popup;
  };

  // --- ASSISTANT CONTRIBUTOR DATA CARD ---
  const ASSISTANT_STYLE_ID = 'mxm-assistant-card-style';
  const ASSISTANT_WRAPPER_CLASS = 'mxm-contributor-data-wrapper';
  const ASSISTANT_CARD_CLASS = 'mxm-contributor-data-card';
  const ASSISTANT_DEV_NAME = 'Bryce M.';
  const ASSISTANT_DEV_WRENCH_SVG = '<svg class="mxm-asst-dev-icon" viewBox="2.3 2 19.39 20" role="img" aria-label="Developer"><title>Developer</title><path fill="currentColor" d="m16.06 13.09l5.63 5.59l-3.32 3.28l-5.59-5.59v-.92l2.36-2.36h.92m.91-2.53L16 9.6l-4.79 4.8v1.97L5.58 22L2.3 18.68l5.59-5.59h1.97l.78-.78L6.8 8.46H5.5L2.69 5.62L5.31 3l2.8 2.8v1.31L12 10.95l2.66-2.66l-.96-1.01L15 5.97h-2.66l-.65-.65L15 2l.66.66v2.66L16.97 4l3.28 3.28c1.09 1.1 1.09 2.89 0 3.98l-1.97-2.01l-1.31 1.31Z"></path></svg>';

  const ASSISTANT_CSS = `
    @keyframes mxm-asst-enter {
      from {
        opacity: 0;
        transform: translateY(4px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }
    @keyframes mxm-asst-ambient {
      0%, 100% {
        opacity: 0.6;
        transform: translate3d(-4%, 0, 0);
      }
      50% {
        opacity: 0.95;
        transform: translate3d(4%, 0, 0);
      }
    }

    .${ASSISTANT_WRAPPER_CLASS} {
      --mxm-asst-bg: var(--mxm-backgroundPrimaryElevated, var(--mxm-cv-bg));
      --mxm-asst-well: #f7f7f9;
      --mxm-asst-hover: #f1f1f4;
      --mxm-asst-edge: var(--mxm-backgroundSecondary, var(--mxm-cv-border));
      --mxm-asst-divider: #eaeaed;
      --mxm-asst-fg: var(--mxm-contentPrimary, var(--mxm-cv-text));
      --mxm-asst-dim: var(--mxm-contentSecondary, var(--mxm-cv-text-secondary));
      --mxm-asst-accent: var(--mxm-paletteBrand100, #FC532E);
      --mxm-asst-dev-edge: rgba(252, 83, 46, 0.34);
      --mxm-asst-dev-tint-top: rgba(252, 83, 46, 0.11);
      --mxm-asst-dev-tint-mid: rgba(252, 83, 46, 0.03);
      --mxm-asst-dev-sheen: rgba(252, 83, 46, 0.14);
      --mxm-asst-dev-hairline: rgba(252, 83, 46, 0.45);
      --mxm-asst-dev-divider: rgba(252, 83, 46, 0.18);
      --mxm-asst-dev-icon-bg: rgba(252, 83, 46, 0.11);
      --mxm-asst-dev-icon-ring: rgba(252, 83, 46, 0.24);
      --mxm-asst-dev-icon-fg: #c43719;
      --mxm-asst-dev-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.72), 0 0 0 1px rgba(252, 83, 46, 0.05);
      --mxm-asst-dev-shadow: 0 8px 20px -10px rgba(252, 83, 46, 0.22), 0 2px 5px rgba(23, 23, 27, 0.04);
      --mxm-asst-shadow: 0 6px 15px -8px rgba(23, 23, 27, 0.16), 0 2px 4px rgba(23, 23, 27, 0.03);
      --mxm-cv-bg: #ffffff;
      --mxm-cv-hover: #f1f1f4;
      --mxm-cv-text: #222326;
      --mxm-cv-text-secondary: #66686f;
      --mxm-cv-border: #dedfe3;
      --mxm-cv-accent: var(--mxm-paletteBrand100, #FC532E);
      position: relative;
      display: block;
      width: 100%;
      max-width: 100%;
      min-width: 0;
      align-self: center;
      flex: 0 0 auto;
      margin: 0 0 21px;
      padding: 0;
      color: var(--mxm-asst-fg);
      font-family: -apple-system, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 14px;
      line-height: 1.4;
      text-align: left;
      -webkit-font-smoothing: antialiased;
      user-select: text;
    }

    .${ASSISTANT_WRAPPER_CLASS}:last-child {
      margin-bottom: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS}[data-mxm-theme="dark"] {
      --mxm-asst-bg: var(--mxm-backgroundPrimaryElevated, var(--mxm-cv-bg));
      --mxm-asst-well: #292929;
      --mxm-asst-hover: #323232;
      --mxm-asst-edge: var(--mxm-backgroundSecondary, var(--mxm-cv-border));
      --mxm-asst-divider: #343434;
      --mxm-asst-fg: var(--mxm-contentPrimary, var(--mxm-cv-text));
      --mxm-asst-dim: var(--mxm-contentSecondary, var(--mxm-cv-text-secondary));
      --mxm-asst-accent: var(--mxm-paletteBrand100, #FC532E);
      --mxm-asst-dev-edge: rgba(252, 83, 46, 0.42);
      --mxm-asst-dev-tint-top: rgba(252, 83, 46, 0.16);
      --mxm-asst-dev-tint-mid: rgba(252, 83, 46, 0.045);
      --mxm-asst-dev-sheen: rgba(252, 83, 46, 0.20);
      --mxm-asst-dev-hairline: rgba(252, 83, 46, 0.56);
      --mxm-asst-dev-divider: rgba(252, 83, 46, 0.22);
      --mxm-asst-dev-icon-bg: rgba(252, 83, 46, 0.16);
      --mxm-asst-dev-icon-ring: rgba(252, 83, 46, 0.34);
      --mxm-asst-dev-icon-fg: #ff8e72;
      --mxm-asst-dev-highlight: inset 0 1px 0 rgba(255, 214, 202, 0.16), 0 0 0 1px rgba(252, 83, 46, 0.07);
      --mxm-asst-dev-shadow: 0 10px 24px -12px rgba(252, 83, 46, 0.28), 0 6px 15px -8px rgba(0, 0, 0, 0.45);
      --mxm-asst-shadow: 0 6px 15px -8px rgba(0, 0, 0, 0.35);
      --mxm-cv-bg: #1f1f1f;
      --mxm-cv-hover: #323232;
      --mxm-cv-text: #f6f6f8;
      --mxm-cv-text-secondary: #a8a8ad;
      --mxm-cv-border: #343434;
      --mxm-cv-accent: var(--mxm-paletteBrand100, #FC532E);
    }

    @supports (color: color-mix(in srgb, red 50%, blue)) {
      .${ASSISTANT_WRAPPER_CLASS} {
        --mxm-asst-dev-edge: color-mix(in srgb, var(--mxm-asst-accent) 34%, var(--mxm-asst-edge));
        --mxm-asst-dev-tint-top: color-mix(in srgb, var(--mxm-asst-accent) 11%, transparent);
        --mxm-asst-dev-tint-mid: color-mix(in srgb, var(--mxm-asst-accent) 3%, transparent);
        --mxm-asst-dev-sheen: color-mix(in srgb, var(--mxm-asst-accent) 14%, transparent);
        --mxm-asst-dev-hairline: color-mix(in srgb, var(--mxm-asst-accent) 45%, transparent);
        --mxm-asst-dev-divider: color-mix(in srgb, var(--mxm-asst-accent) 18%, var(--mxm-asst-divider));
        --mxm-asst-dev-icon-bg: color-mix(in srgb, var(--mxm-asst-accent) 11%, transparent);
        --mxm-asst-dev-icon-ring: color-mix(in srgb, var(--mxm-asst-accent) 24%, transparent);
        --mxm-asst-dev-icon-fg: color-mix(in srgb, var(--mxm-asst-accent) 76%, #17171b);
        --mxm-asst-dev-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.72), 0 0 0 1px color-mix(in srgb, var(--mxm-asst-accent) 5%, transparent);
        --mxm-asst-dev-shadow: 0 8px 20px -10px color-mix(in srgb, var(--mxm-asst-accent) 22%, transparent), 0 2px 5px rgba(23, 23, 27, 0.04);
      }

      .${ASSISTANT_WRAPPER_CLASS}[data-mxm-theme="dark"] {
        --mxm-asst-dev-edge: color-mix(in srgb, var(--mxm-asst-accent) 42%, var(--mxm-asst-edge));
        --mxm-asst-dev-tint-top: color-mix(in srgb, var(--mxm-asst-accent) 16%, transparent);
        --mxm-asst-dev-tint-mid: color-mix(in srgb, var(--mxm-asst-accent) 4.5%, transparent);
        --mxm-asst-dev-sheen: color-mix(in srgb, var(--mxm-asst-accent) 20%, transparent);
        --mxm-asst-dev-hairline: color-mix(in srgb, var(--mxm-asst-accent) 56%, transparent);
        --mxm-asst-dev-divider: color-mix(in srgb, var(--mxm-asst-accent) 22%, var(--mxm-asst-divider));
        --mxm-asst-dev-icon-bg: color-mix(in srgb, var(--mxm-asst-accent) 16%, transparent);
        --mxm-asst-dev-icon-ring: color-mix(in srgb, var(--mxm-asst-accent) 34%, transparent);
        --mxm-asst-dev-icon-fg: color-mix(in srgb, var(--mxm-asst-accent) 68%, #ffffff);
        --mxm-asst-dev-highlight: inset 0 1px 0 color-mix(in srgb, var(--mxm-asst-accent) 18%, rgba(255, 255, 255, 0.14)), 0 0 0 1px color-mix(in srgb, var(--mxm-asst-accent) 7%, transparent);
        --mxm-asst-dev-shadow: 0 10px 24px -12px color-mix(in srgb, var(--mxm-asst-accent) 28%, transparent), 0 6px 15px -8px rgba(0, 0, 0, 0.45);
      }
    }

    .${ASSISTANT_WRAPPER_CLASS},
    .${ASSISTANT_WRAPPER_CLASS} *,
    .${ASSISTANT_WRAPPER_CLASS} *::before,
    .${ASSISTANT_WRAPPER_CLASS} *::after {
      box-sizing: border-box;
    }

    :where(.${ASSISTANT_WRAPPER_CLASS} svg) {
      display: inline-block;
      width: 17px;
      height: 17px;
      flex: none;
      vertical-align: middle;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
      fill: none;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card {
      position: relative;
      overflow: hidden;
      padding: 12px;
      border: 1px solid var(--mxm-asst-edge);
      border-radius: 13px;
      background: var(--mxm-asst-bg);
      color: var(--mxm-asst-fg);
      box-shadow: var(--mxm-asst-shadow);
      transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease;
    }


    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-entering {
      animation: mxm-asst-enter 160ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev {
      border-color: var(--mxm-asst-dev-edge);
      background-color: var(--mxm-asst-bg);
      background-image:
        radial-gradient(115% 85% at 12% 0%, var(--mxm-asst-dev-tint-top), transparent 60%),
        radial-gradient(90% 70% at 100% 100%, var(--mxm-asst-dev-tint-mid), transparent 65%),
        linear-gradient(160deg, var(--mxm-asst-dev-tint-mid) 0%, transparent 48%, var(--mxm-asst-dev-tint-mid) 100%);
      box-shadow: var(--mxm-asst-dev-highlight), var(--mxm-asst-dev-shadow);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev::before {
      content: "";
      position: absolute;
      top: 0;
      left: 10%;
      right: 10%;
      height: 1px;
      pointer-events: none;
      z-index: 2;
      background: linear-gradient(90deg, transparent, var(--mxm-asst-dev-hairline) 35%, var(--mxm-asst-dev-hairline) 65%, transparent);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-snow {
      display: none;
      position: absolute;
      inset: -10% -8% auto;
      height: 110px;
      pointer-events: none;
      z-index: 0;
      opacity: 0.75;
      background: radial-gradient(62% 85% at 42% 0%, var(--mxm-asst-dev-sheen), transparent 72%);
      animation: mxm-asst-ambient 12s ease-in-out infinite;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-snow {
      display: block;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-well,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-group + .mxm-asst-group,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-contacts.has-divider {
      border-top-color: var(--mxm-asst-dev-divider);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-contacts a,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-contacts button {
      border-color: var(--mxm-asst-dev-divider);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-inner {
      position: relative;
      z-index: 1;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-heading {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 0 0 12px;
      padding: 0;
      color: var(--mxm-asst-fg);
      font: 400 20px/24px gordita-bold, -apple-system, system-ui, sans-serif;
      letter-spacing: normal;
    }
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-heading img {
      width: 22px;
      height: 22px;
      border-radius: 5px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-portrait { width: 32px; height: 32px; }
    .${ASSISTANT_WRAPPER_CLASS} .mxm-portrait > .mxm-role-icon { background: var(--mxm-asst-bg); }
    .${ASSISTANT_WRAPPER_CLASS} .mxm-portrait + .mxm-asst-identity .mxm-asst-meta { margin-left: 0; }
    .${ASSISTANT_WRAPPER_CLASS} .mxm-profile-wash {
      position: absolute;
      pointer-events: none;
      z-index: -1;
      inset: -26px auto auto -28px;
      width: calc(100% + 40px);
      height: calc(100% + 44px);
      object-fit: cover;
      opacity: .12;
      filter: blur(12px);
      mask-image: linear-gradient(90deg, black 43%, transparent 88%),
                  linear-gradient(black 48%, transparent 100%);
      mask-composite: intersect;
    }
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-recent {
      position: relative;
      isolation: isolate;
      padding: 0 0 10px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      min-width: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-identity {
      min-width: 0;
      flex: 1 1 auto;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-who {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      color: var(--mxm-asst-fg);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: normal;
      line-height: 1.35;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-role {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      min-width: 19px;
      font-size: 14px;
      line-height: 1;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-role img,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-role svg {
      display: block;
      width: 19px;
      height: 19px;
      object-fit: contain;
      flex: none;
      user-select: none;
      -webkit-user-drag: none;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-dev-icon {
      width: 14px;
      height: 14px;
      flex: none;
      stroke: none;
      fill: currentColor;
      color: inherit;
      transition: color 160ms ease;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-dev {
      display: inline-flex;
      align-items: center;
      flex: none;
      gap: 4px;
      font: 600 11px/20px system-ui, sans-serif;
      padding: 0 6px;
      border-radius: 6px;
      background: var(--mxm-asst-dev-icon-bg);
      box-shadow: inset 0 0 0 1px var(--mxm-asst-dev-icon-ring);
      color: var(--mxm-asst-dev-icon-fg);
    }


    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-meta {
      margin: 3px 0 0 26px;
      color: var(--mxm-asst-dim);
      font-size: 12px;
      font-weight: 400;
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-meta.no-badge {
      margin-left: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-date {
      flex: none;
      color: var(--mxm-asst-fg);
      font-size: 12px;
      font-weight: 510;
      font-variant-numeric: tabular-nums;
      line-height: 1.25;
      text-align: right;
      white-space: nowrap;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-date span {
      display: block;
      margin-top: 3px;
      color: var(--mxm-asst-dim);
      font-size: 11.5px;
      font-weight: 400;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-well {
      padding-top: 9px;
      border-top: 1px solid var(--mxm-asst-divider);
      font-size: 12px;
      line-height: 1.5;
      transition: border-color 160ms ease, background-color 160ms ease;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-group + .mxm-asst-group {
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--mxm-asst-divider);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 5px;
      min-width: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-line:last-child {
      margin-bottom: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-label {
      color: var(--mxm-asst-dim);
      flex: none;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-value {
      color: var(--mxm-asst-fg);
      font-weight: 600;
      text-align: right;
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-status-none {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 8px;
      border: 1px solid var(--mxm-asst-edge);
      border-radius: 7px;
      background: var(--mxm-asst-bg);
      color: var(--mxm-asst-dim);
      font-size: 11.5px;
      font-weight: 600;
      line-height: 15px;
      white-space: nowrap;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-status-none svg {
      width: 13px;
      height: 13px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-notes {
      margin: 7px 0 0;
      color: var(--mxm-asst-fg);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-note {
      margin: 0;
      font-size: 12px;
      line-height: 1.5;
      overflow-wrap: anywhere;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-note + .mxm-asst-note {
      margin-top: 6px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-empty-detail {
      margin: 0;
      color: var(--mxm-asst-dim);
      font-size: 12px;
      line-height: 1.5;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref {
      margin-top: 0;
      padding-top: 0;
      border-top: 0;
      font-size: 12px;
      line-height: 1.45;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-msg {
      margin: 0 0 7px;
      color: var(--mxm-asst-dim);
      font-size: 12px;
      line-height: 1.4;
      overflow-wrap: anywhere;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-card {
      padding: 8px 9px;
      border: 1px solid var(--mxm-asst-divider);
      border-radius: 8px;
      background: var(--mxm-asst-well);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-caption {
      margin: 0 0 5px;
      font-size: 11px;
      font-weight: 500;
      line-height: 1.3;
      color: var(--mxm-asst-dim);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      min-width: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-lang {
      font-size: 12.5px;
      font-weight: 600;
      line-height: 1.35;
      text-align: left;
      color: var(--mxm-asst-fg);
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-badges {
      display: inline-flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 4px;
      flex: 0 1 auto;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-notes {
      margin-top: 6px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-note {
      margin: 0;
      font-size: 12px;
      line-height: 1.45;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-note + .mxm-other-pref-note {
      margin-top: 5px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-more {
      margin-top: 7px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      padding: 6px 9px;
      border: 1px solid var(--mxm-asst-divider);
      border-radius: 8px;
      background: var(--mxm-asst-bg);
      color: var(--mxm-asst-dim);
      font: inherit;
      font-size: 11.5px;
      font-weight: 550;
      line-height: 1.3;
      text-align: left;
      cursor: pointer;
      transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle:hover {
      background: var(--mxm-asst-hover);
      color: var(--mxm-asst-fg);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle:focus-visible {
      outline: 2px solid var(--mxm-asst-accent);
      outline-offset: 2px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle .mxm-icon-down {
      width: 14px;
      height: 14px;
      flex: none;
      stroke-width: 2;
      transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle[aria-expanded="true"] .mxm-icon-down {
      transform: rotate(180deg);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-disclosure {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      visibility: hidden;
      transition: grid-template-rows 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, visibility 0s linear 180ms;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-disclosure.is-open {
      grid-template-rows: 1fr;
      opacity: 1;
      visibility: visible;
      transition: grid-template-rows 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, visibility 0s;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-disclosure > .mxm-disclosure-inner {
      overflow: hidden;
      min-height: 0;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-list {
      margin-top: 6px;
      padding: 8px 9px;
      border: 1px solid var(--mxm-asst-divider);
      border-radius: 8px;
      background: var(--mxm-asst-well);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-extra + .mxm-other-pref-extra {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--mxm-asst-divider);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-group-links {
      margin-top: 7px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-other-pref .mxm-other-pref-card,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-other-pref .mxm-other-pref-list,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-other-pref .mxm-other-pref-extra + .mxm-other-pref-extra,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-dev .mxm-asst-other-pref .mxm-other-pref-toggle {
      border-color: var(--mxm-asst-dev-divider);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-empty-state {
      margin: 0;
      color: var(--mxm-asst-dim);
      font-size: 12px;
      line-height: 1.5;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-empty-state strong {
      color: var(--mxm-asst-fg);
      font-weight: 600;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts {
      display: flex;
      align-items: stretch;
      flex-wrap: wrap;
      gap: 8px;
      width: 100%;
      margin-top: 12px;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts.has-divider {
      padding-top: 12px;
      border-top: 1px solid var(--mxm-asst-divider);
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts > div {
      display: flex;
      align-items: stretch;
      flex-wrap: wrap;
      gap: 8px;
      width: 100%;
    }

    :where(.${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts a, .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts button) {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      flex: 1 1 92px;
      min-width: 0;
      padding: 7px 10px;
      border: 1px solid var(--mxm-asst-edge);
      border-radius: 9px;
      background: var(--mxm-asst-bg);
      color: var(--mxm-asst-fg);
      font-size: 12px;
      font-weight: 550;
      line-height: 1.2;
      text-decoration: none;
      white-space: nowrap;
      cursor: pointer;
    }

    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts a,
    .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts button {
      transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease;
    }

    :where(.${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts a:hover, .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts button:hover) {
      background: var(--mxm-asst-hover);
      color: var(--mxm-asst-fg);
    }

    :where(.${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts a:focus-visible, .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts button:focus-visible) {
      outline: 2px solid var(--mxm-asst-accent);
      outline-offset: 2px;
    }

    @media (max-width: 345px) {
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card {
        padding: 12px;
      }
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-well {
        padding: 10px;
      }
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-meta {
        margin-left: 0;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-card.is-entering,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-well,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-dev-icon,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts a,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-contacts button,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-other-pref .mxm-other-pref-toggle .mxm-icon-down,
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-disclosure {
        animation: none !important;
        transition: none !important;
      }
      .${ASSISTANT_WRAPPER_CLASS} .mxm-asst-snow {
        animation: none !important;
        transform: none !important;
        opacity: 0.75;
      }
    }
  `;
  const ensureAssistantStyles = () => {
    const existing = document.getElementById(ASSISTANT_STYLE_ID);
    if (existing) return existing;
    if (!document.head) return null;
    const styleEl = document.createElement('style');
    styleEl.id = ASSISTANT_STYLE_ID;
    styleEl.textContent = ASSISTANT_CSS;
    document.head.appendChild(styleEl);
    return styleEl;
  };
  const buildContributorCardModel = () => {
    const contributor = currentPageContributors[0];
    const rawName = typeof contributor.name === 'string' ? contributor.name.trim() : String(contributor.name || '').trim();
    const displayType = typeof contributor.type === 'string' ? contributor.type.trim() : '';
    const isDev = rawName === ASSISTANT_DEV_NAME;
    const ts = mxFormatDateTime(contributor.date);
    const matchRows = mxGetPermissionRows(rawName);
    const languageGroups = groupLanguageRows(relevantRows(matchRows)).map(([language, entries]) => {
      const permission = permissionFor(entries);
      const notes = [...new Set(
        entries
          .map((e) => (e && typeof e.note === 'string' ? e.note.trim() : ''))
          .filter(Boolean)
      )];
      return { language, permission, notes };
    });
    const fallback = languageGroups.length === 0 ? buildOtherLanguageFallbackModel(matchRows) : null;

    const rawMxmLink = matchRows.find((r) => r && r.musixmatch_link)?.musixmatch_link || '';
    const rawSlackLink = matchRows.find((r) => r && r.slack_link)?.slack_link || '';
    const mxmLink = mxSafeUrl(rawMxmLink) ? rawMxmLink.trim() : '';
    const slackLink = mxSafeUrl(rawSlackLink) ? rawSlackLink.trim() : '';
    const contactEntry = !(fallback && fallback.showLinksPerGroup) && (mxmLink || slackLink)
      ? { ...(matchRows[0] || {}), musixmatch_link: mxmLink, slack_link: slackLink }
      : null;

    return {
      contributor,
      rawName,
      displayType,
      isDev,
      ts,
      languageGroups,
      fallback,
      contactEntry
    };
  };

  const renderPermissionPill = (permission) => {
    if (permission) {
      const helperHtml = String(mxStatus(permission) || '').trim();
      if (helperHtml) return helperHtml;
    }
    return `<span class="mxm-asst-status-none">${mxIcon('info')}No data</span>`;
  };

  const renderContributorCardHtml = (model, animateEntry) => {
    const enterClass = animateEntry ? ' is-entering' : '';
    const headingHtml = `
      <h2 class="mxm-asst-heading">
        <img alt="" src="https://raw.githubusercontent.com/bryyce19/mxm-contribs/refs/heads/main/img/finallogosquare.png">
        Latest Contributor
      </h2>`;

    const devClass = model.isDev ? ' is-dev' : '';
    const roleHtml = mxRole(model.contributor);
    const safeName = mxEscape(model.rawName || 'Unknown');
    const safeType = model.displayType ? mxEscape(model.displayType) : '';
    const contactsHtml = model.contactEntry
      ? String(mxContacts(model.contactEntry) || '').trim()
      : '';

    const detailGroupsHtml = model.languageGroups.length > 0
      ? model.languageGroups.map((group) => `
          <div class="mxm-asst-group">
            <div class="mxm-asst-line">
              <strong class="mxm-asst-value">${mxEscape(group.language || 'Overwrite')}</strong>
              ${renderPermissionPill(group.permission)}
            </div>
            ${group.notes.length > 0 ? `
              <div class="mxm-asst-notes">
                ${group.notes.map((note) => `<p class="mxm-asst-note"><span class="mxm-note-label">Note</span>${mxEscape(note)}</p>`).join('')}
              </div>
            ` : ''}
          </div>
        `).join('')
      : model.fallback
        ? renderOtherLanguageFallbackHtml(model.fallback, { asAssistant: true, includeSharedLinks: false })
        : '<p class="mxm-asst-empty-detail">No matching overwrite preference.</p>';

    const contactsDividerClass = model.languageGroups.length > 1 ? ' has-divider' : '';

    return `
      ${headingHtml}
      <section class="${ASSISTANT_CARD_CLASS} mxm-asst-card${devClass}${enterClass}" aria-label="Latest Contributor">
        ${model.isDev ? '<div class="mxm-asst-snow" aria-hidden="true"></div>' : ''}
        <div class="mxm-asst-inner">
          <div class="mxm-asst-recent">
            <div class="mxm-asst-item">
              <div class="mxm-asst-identity">
                <div class="mxm-asst-who">
                  ${roleHtml ? `<span class="mxm-asst-role">${roleHtml}</span>` : ''}
                  <span class="mxm-asst-name">${safeName}</span>
                  ${model.isDev ? `<span class="mxm-asst-dev">${ASSISTANT_DEV_WRENCH_SVG}Dev</span>` : ''}
                </div>
                ${safeType ? `<div class="mxm-asst-meta${roleHtml ? '' : ' no-badge'}">${safeType}</div>` : ''}
              </div>
              ${(model.ts.date || model.ts.time) ? `
                <div class="mxm-asst-date" title="${mxEscape(model.ts.full)}">
                  ${mxEscape(model.ts.date)}
                  ${model.ts.time ? `<span>${mxEscape(model.ts.time)}</span>` : ''}
                </div>
              ` : ''}
            </div>
          </div>
          <div class="mxm-asst-well">
            ${detailGroupsHtml}
            ${contactsHtml ? `<div class="mxm-asst-contacts${contactsDividerClass}">${contactsHtml}</div>` : ''}
          </div>
        </div>
      </section>
    `;
  };

  // The current Studio removes the scroll view on collapse. Its header remains
  // visible in the pill, so a matching header alone is never a valid mount.
  function findAssistantBody() {
    const menus = new Set(document.querySelectorAll(
      '[style*="--mxm-backgroundPrimaryElevated"][style*="box-shadow"], [class*="r-e6wx2c"][class*="r-24i33s"]'
    ));
    if (!menus.size) {
      for (const label of document.querySelectorAll('div[dir="auto"]')) {
        if (label.childElementCount || label.textContent.trim() !== 'Assistant') continue;
        let node = label.parentElement;
        for (let i = 0; node && i < 7; i++, node = node.parentElement) {
          if (node.clientWidth > 520) break;
          if (node.children.length > 1 && node.clientHeight > 100) menus.add(node);
        }
      }
    }
    for (const menu of menus) {
      const rect = menu.getBoundingClientRect();
      if (rect.height < 110 || rect.width < 170 || rect.width > 520 ||
          rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight ||
          menu.closest('[hidden],[aria-hidden="true"]') || getComputedStyle(menu).visibility === 'hidden') continue;
      const header = menu.firstElementChild;
      const hasLabel = [...(header?.querySelectorAll('[dir="auto"]') || [])].some(el => el.textContent.trim() === 'Assistant');
      const studioShell = menu.style.maxWidth === '360px' && menu.style.position === 'absolute' && header?.clientHeight === 60;
      if (!hasLabel && !studioShell && !menu.matches('[class*="r-e6wx2c"]')) continue;
      const body = [...menu.children].find(el => el !== header && /auto|scroll/.test(getComputedStyle(el).overflowY))
        || menu.querySelector('[class*="r-150rngu"][class*="r-eqz5dr"]');
      if (!body || body.clientHeight < 64 || body.matches('.r-pm9dpa,.r-18kxxzh') ||
          body.closest('[aria-hidden="true"]') || getComputedStyle(body).opacity === '0') continue;
      return { menu, body };
    }
    return null;
  }

  const assistantCard = document.createElement('div');
  assistantCard.className = ASSISTANT_WRAPPER_CLASS;
  enableClippedNameHint(assistantCard);
  assistantCard.addEventListener('click', (event) => {
    const toggleBtn = event.target.closest?.('.mxm-other-pref-toggle');
    if (!toggleBtn || !assistantCard.contains(toggleBtn)) return;
    const disclosure = toggleBtn.nextElementSibling;
    if (!disclosure || !disclosure.classList.contains('mxm-other-pref-disclosure')) return;
    event.stopPropagation();
    const open = !disclosure.classList.contains('is-open');
    disclosure.inert = !open;
    disclosure.classList.toggle('is-open', open);
    disclosure.setAttribute('aria-hidden', String(!open));
    toggleBtn.setAttribute('aria-expanded', String(open));
  });
  let renderedActivity;
  let renderedPermissionVersion = -1;
  function updateContributorDataCard(target = currentPageContributors.length && findAssistantBody()) {
    const latest = currentPageContributors[0];
    if (!target || !latest || lastTaskId !== activeTrack()) {
      assistantCard.remove();
      return;
    }
    const {menu, body} = target;
    const rgb = getComputedStyle(menu).backgroundColor.match(/\d+/g);
    const theme = rgb && rgb[3] !== '0' ? (Number(rgb[0]) < 128 ? 'dark' : 'light') : (isDark ? 'dark' : 'light');
    if (assistantCard.dataset.mxmTheme !== theme) assistantCard.dataset.mxmTheme = theme;
    if (renderedActivity !== latest || renderedPermissionVersion !== permissionVersion) {
      ensureAssistantStyles();
      assistantCard.innerHTML = renderContributorCardHtml(buildContributorCardModel(), renderedActivity !== latest);
      assistantCard.querySelector('.mxm-asst-heading img').onerror = e => e.target.remove();
      addAvatar(assistantCard.querySelector('.mxm-asst-item'), latest.avatar, true);
      const cacheState = getPermissionCacheBannerState();
      if (cacheState) {
        const well = assistantCard.querySelector('.mxm-asst-well');
        if (well) {
          const note = document.createElement('p');
          note.className = 'mxm-cache-note';
          note.textContent = cacheState.note;
          well.appendChild(note);
        }
      }
      renderedActivity = latest;
      renderedPermissionVersion = permissionVersion;
    }
    if (assistantCard.parentNode !== body) {
      // Only borrow space from Studio’s own top padding, never clip the border.
      const inset = parseFloat(getComputedStyle(body).paddingTop) || 0;
      assistantCard.style.marginTop = -Math.min(inset, 7) + 'px';
      body.prepend(assistantCard);
    }
  }

  // Only watch the mounted shell for re-created children. A slow fallback finds
  // replaced shells and mode switches without watching every editor keystroke.
  let observedMenu;
  let menuRefresh;
  const menuObserver = new MutationObserver(() => {
    if (menuRefresh) return;
    menuRefresh = setTimeout(() => {
      menuRefresh = null;
      updateContributorDataCard();
    }, 80);
  });
  function watchAssistant() {
    if (!currentPageContributors.length && !observedMenu && !assistantCard.isConnected) return;
    const target = currentPageContributors.length && activeTrack() && findAssistantBody();
    // Keep observing the collapsed header until Studio removes the entire shell.
    const menu = currentPageContributors.length && activeTrack()
      ? target?.menu || (observedMenu?.isConnected ? observedMenu : document.querySelector(
          '[style*="--mxm-backgroundPrimaryElevated"][style*="box-shadow"][style*="max-width: 360px"]'
        ))
      : null;
    if (menu !== observedMenu) {
      menuObserver.disconnect();
      observedMenu = menu;
      if (menu) menuObserver.observe(menu, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    }
    updateContributorDataCard(target);
  }
  document.addEventListener('visibilitychange', watchAssistant);
  setInterval(() => { if (!document.hidden) watchAssistant(); }, 750);

  // Localized labels used by Studio for the Send action.
  const sendButtonTexts = new Set([
    'إرسال',      // Arabic
    'পাঠাও',      // Assamese
    'পাঠান',      // Bengali
    'Ipadala',    // Bikol
    'Enviar',     // Brazilian Portuguese
    'Изпрати',    // Bulgarian
    'Ipadala',    // Cebuano
    '发送',       // Chinese
    'Pošalji',    // Croatian
    'Odeslat',    // Czech
    'Send',       // Danish/English
    'Versturen',  // Dutch
    'Lähetä',     // Finnish
    'Envoyer',    // French
    'Senden',     // German
    'Στείλε',     // Greek
    'Voye',       // Haitian Creole
    'भेजें',      // Haryanvi/Hindi
    'Aika',       // Hausa
    'שלח',        // Hebrew
    'Küldés',     // Hungarian
    'Ziga',       // Igbo
    'Kirim',      // Indonesian/Javanese/Sundanese
    'Invia',      // Italian
    '送信',       // Japanese
    '보내기',     // Korean
    'Tinda',      // Lingála
    'Hantar',     // Malay
    'അയയ്ക്കുക',  // Malayalam
    'पाठवा',      // Marathi
    'पठाउनुहोस्', // Nepali
    'Sende',      // Norwegian
    'ପଠାନ୍ତୁ',    // Odia
    'ارسال',      // Persian
    'ਭੇਜੋ',       // Punjabi
    'Wyślij',     // Polish
    'Enviar',     // Portuguese/Spanish
    'Trimite',    // Romanian
    'Отправить',  // Russian
    'प्रेषय',     // Sanskrit
    'Tumira',     // Shona
    'Odoslať',    // Slovak
    'Skicka',     // Swedish
    'Ipadala',    // Tagalog
    'அனுப்பு',    // Tamil
    'పంపండి',     // Telugu
    'ส่ง',        // Thai
    'Rhumela',    // Tsonga/Venda
    'Gönder',     // Turkish
    'Надіслати',  // Ukrainian
    'بھیجیں',     // Urdu
    'Gửi',        // Vietnamese
    'Ránṣẹ́',     // Yoruba
    'Thumela'     // Xhosa/Zulu
  ]);

  // Capture before Studio handles Send. Only the confirmed button gets a single replay.
  document.addEventListener('click', event => {
    const target = event.target.closest?.('div[role="button"], button, [tabindex="0"]');
    if (!target || !sendButtonTexts.has(target.textContent.trim())) return;
    if (!lastTaskId || activeTrack() !== lastTaskId || confirmedSendButton === target) return;
    const latest = currentPageContributors[0];
    if (!latest) return;
    const name = latest.name.toLowerCase();
    if (name === localStorage.getItem('mxmMyName')?.trim().toLowerCase()) return;
    const rows = mxGetPermissionRows(latest.name);
    const permission = permissionFor(relevantRows(rows));
    if (permission !== 'ask' && permission !== 'no') return;

    event.preventDefault();
    event.stopImmediatePropagation();
    if (dismissWarning) return;
    const popup = createOverwritePopup(latest.name, permission);
    const cacheState = getPermissionCacheBannerState();
    if (cacheState) {
      const actions = popup.querySelector('.mxm-popup-actions');
      if (actions) {
        const note = document.createElement('p');
        note.className = 'mxm-cache-note';
        note.textContent = cacheState.note;
        actions.before(note);
      }
    }
    if (latest.avatar) {
      const photo = new Image(18, 18);
      photo.alt = '';
      photo.referrerPolicy = 'no-referrer';
      photo.style.cssText = 'display:inline-block;vertical-align:middle;margin-right:5px;border-radius:50%;object-fit:cover';
      photo.onerror = () => photo.remove();
      photo.src = latest.avatar;
      popup.querySelector('.mxm-popup-desc b').prepend(photo);
    }
    popup.dataset.mxmTheme = isDark ? 'dark' : 'light';
    popup.style.zIndex = '10000002';
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:10000001';
    document.body.append(backdrop, popup);
    const token = generation;
    const cancel = popup.querySelector('#mxm-cancel-overwrite');
    const proceed = popup.querySelector('#mxm-confirm-overwrite');
    dismissWarning = () => {
      popup.remove();
      backdrop.remove();
      popup.detachKeydown();
      dismissWarning = null;
    };
    cancel.onclick = () => {
      dismissWarning();
      target.focus({ preventScroll: true });
    };
    proceed.onclick = () => {
      dismissWarning();
      if (!target.isConnected || generation !== token || activeTrack() !== lastTaskId) return;
      confirmedSendButton = target;
      try { target.click(); }
      finally { confirmedSendButton = null; }
    };
    cancel.focus({ preventScroll: true });
  }, true);

  // Studio changes routes without reloading. Older browsers lack the Navigation API.
  if (window.navigation) window.navigation.addEventListener('currententrychange', syncTrack);
  else setInterval(syncTrack, 500);
  window.addEventListener('pageshow', syncTrack);
  syncTrack();

  // --- Force scrollability even when page is locked by a modal ---
  // Mouse wheel support
  panel.addEventListener('wheel', function (e) {
    // Only scroll the panel, not the page
    if (panel.scrollHeight > panel.clientHeight) {
      e.stopPropagation();
      // Allow scrolling up/down
      const prevScroll = panel.scrollTop;
      panel.scrollTop += e.deltaY;
      // Prevent page scroll if panel can scroll further
      if ((e.deltaY < 0 && prevScroll > 0) || (e.deltaY > 0 && prevScroll + panel.clientHeight < panel.scrollHeight)) {
        e.preventDefault();
      }
    }
  }, { passive: false });

  // Touch support for mobile
  let lastY = null;
  panel.addEventListener('touchstart', function (e) {
    if (e.touches.length === 1) {
      lastY = e.touches[0].clientY;
    }
  });
  panel.addEventListener('touchmove', function (e) {
    if (e.touches.length === 1 && lastY !== null) {
      const newY = e.touches[0].clientY;
      const deltaY = lastY - newY;
      const prevScroll = panel.scrollTop;
      panel.scrollTop += deltaY;
      lastY = newY;
      // Prevent page scroll if panel can scroll further
      if ((deltaY < 0 && prevScroll > 0) || (deltaY > 0 && prevScroll + panel.clientHeight < panel.scrollHeight)) {
        e.preventDefault();
      }
    }
  }, { passive: false });
  panel.addEventListener('touchend', function () { lastY = null; });
})();
