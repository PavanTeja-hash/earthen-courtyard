// Generic headless QA audit for a static site in ../public (no visible browser windows).
// Usage: PORT=8820 node audit.mjs            (all profiles)
//        PROFILES=iphone-se,pixel-7 node audit.mjs
// Starts its own static server and stops it (and the browser) at the end.
import { chromium, devices } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const outDir = path.join(here, 'artifacts');
const port = Number(process.env.PORT || 8820);
const base = `http://localhost:${port}/`;
const wantShots = process.env.SHOTS !== '0';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const landscape = (d) => ({ ...d, viewport: { width: d.viewport.height, height: d.viewport.width } });
const PROFILES = {
  'iphone-se': devices['iPhone SE'],
  'iphone-14': devices['iPhone 14'],
  'pixel-7': devices['Pixel 7'],
  'ipad-mini-p': devices['iPad Mini'],
  'ipad-mini-l': landscape(devices['iPad Mini']),
  'ipad-pro-11': devices['iPad Pro 11'],
  'laptop-1366': { viewport: { width: 1366, height: 768 }, userAgent: DESKTOP_UA },
  'desktop-1920': { viewport: { width: 1920, height: 1080 }, userAgent: DESKTOP_UA },
};
const only = process.env.PROFILES ? process.env.PROFILES.split(',') : Object.keys(PROFILES);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  return spawn('python', ['-m', 'http.server', String(port), '--directory', publicDir], { stdio: 'ignore', windowsHide: true });
}

// Cheap per-step check: document-level horizontal overflow only.
const DOC_OVERFLOW = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;

// Heavier check, run every few steps and at the end: visible elements that stick out of the viewport
// and are not inside a scrollable container (a carousel or reel is allowed to overflow its own box).
const ELEMENT_OVERFLOW = () => {
  const W = document.documentElement.clientWidth;
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= W + 2 && r.left >= -2) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    let p = el.parentElement, clipped = false;
    while (p && p !== document.body) {
      if (getComputedStyle(p).overflowX !== 'visible') { clipped = true; break; }
      p = p.parentElement;
    }
    if (!clipped) bad.push(`${el.tagName.toLowerCase()}.${String(el.className && el.className.baseVal === undefined ? el.className : '').split(' ')[0]} r=${Math.round(r.right)} l=${Math.round(r.left)}`);
  }
  return { count: bad.length, elements: bad.slice(0, 8) };
};

const BROKEN_IMG = () => [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src'))
  .map((i) => i.getAttribute('src').slice(0, 120)).slice(0, 12);

// Standalone controls under 40px (inline links inside running text are excluded).
const TAP_TARGETS = () => {
  const sel = 'a[href],button,[role=button],input:not([type=hidden]),select,textarea,summary';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (el.tagName === 'A' && el.closest('p,li,td,figcaption,h1,h2,h3,h4') && cs.display === 'inline') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.width < 40 || r.height < 40) {
      const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('href') || el.id || el.className || '').toString().trim().slice(0, 40);
      out.push(`${el.tagName.toLowerCase()}[${Math.round(r.width)}x${Math.round(r.height)}] ${label}`);
    }
  }
  return { count: out.length, sample: out.slice(0, 12) };
};

async function run() {
  mkdirSync(outDir, { recursive: true });
  const server = startServer();
  await wait(900);
  const browser = await chromium.launch({ headless: true, args: ['--ignore-gpu-blocklist'] });
  const summary = [];
  try {
    for (const name of only) {
      const dev = PROFILES[name];
      const mobile = !!dev.isMobile || !!dev.hasTouch;
      const context = await browser.newContext({ ...dev, isMobile: !!dev.isMobile, hasTouch: !!dev.hasTouch });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      if (mobile) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const errors = [];
      const failedReq = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 160)}`); });
      page.on('requestfailed', (r) => failedReq.push(`${r.url().split('/').slice(-1)[0].slice(0, 60)} ${r.failure()?.errorText}`));
      page.on('response', (r) => { if (r.status() >= 400) failedReq.push(`${r.status()} ${r.url().split('/').slice(-1)[0].slice(0, 60)}`); });

      const h = dev.viewport.height;
      const w = dev.viewport.width;
      const rec = { profile: name, width: w, height: h, mobile, checks: {} };
      await page.goto(base, { waitUntil: 'load', timeout: 60000 });
      await wait(8500); // loader / intro window (the site releases its scroll gate at about 7s)
      if (wantShots) mkdirSync(path.join(outDir, 'shots', name), { recursive: true });
      if (wantShots) await page.screenshot({ path: path.join(outDir, 'shots', name, '00-load.png') });

      const sections = await page.evaluate(() => [...document.querySelectorAll('section[id], footer[id]')].map((s) => s.id));
      const seen = {};
      let steps = 0, jumps = 0, lastY = -1, maxOverflow = 0, firstOverflowAt = null;
      const gesture = async (dy) => {
        if (mobile) {
          // real touch: finger down, moved up in 12 frames, lifted (synthesizeScrollGesture does not scroll in headless Chromium)
          const x = w / 2, y0 = h * 0.75, y1 = y0 - dy;
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
          for (let i = 1; i <= 12; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(y0 + ((y1 - y0) * i) / 12) }] });
            await wait(16);
          }
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await page.mouse.move(w / 2, h / 2);
          await page.mouse.wheel(0, dy);
        }
      };
      while (steps < 420) {
        const { y, max, ids, ov } = await page.evaluate((fn) => ({
          y: scrollY,
          max: document.documentElement.scrollHeight - innerHeight,
          ids: [...document.querySelectorAll('section[id], footer[id]')].filter((s) => { const r = s.getBoundingClientRect(); return r.top <= innerHeight * 0.5 && r.bottom >= innerHeight * 0.5; }).map((s) => s.id),
          ov: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }), null).catch(() => ({ y: 0, max: 0, ids: [], ov: 0 }));
        if (lastY >= 0 && Math.abs(y - lastY) > h * 1.2) jumps++;
        lastY = y;
        for (const id of ids) seen[id] = (seen[id] || 0) + 1;
        maxOverflow = Math.max(maxOverflow, ov);
        if (ov > 1 && !firstOverflowAt) firstOverflowAt = { y: Math.round(y) };
        if (steps % 4 === 0) {
          const el = await page.evaluate(ELEMENT_OVERFLOW);
          if (el.count && !rec.checks.elementOverflow) rec.checks.elementOverflow = { atY: Math.round(y), ...el };
        }
        if (wantShots && steps % 8 === 0) await page.screenshot({ path: path.join(outDir, 'shots', name, `s${String(steps).padStart(3, '0')}.png`) });
        if (y >= max - 4) break;
        await gesture(Math.round(h * 0.7));
        await wait(160);
        steps++;
      }
      rec.steps = steps;
      rec.sectionsNotSeen = sections.filter((s) => !seen[s]);
      rec.scrollJumps = jumps;
      rec.docOverflowMax = maxOverflow;
      rec.docOverflowFirstAt = firstOverflowAt;
      rec.bottomReached = (await page.evaluate(() => scrollY)) >= (await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)) - 6;
      rec.checks.brokenImages = await page.evaluate(BROKEN_IMG);
      rec.checks.tapTargets = await page.evaluate(TAP_TARGETS);

      // Nav links: each header anchor must land under the fixed nav (full-screen or pinned sections may sit at 0).
      const navIssues = [];
      const hrefs = await page.evaluate(() => [...new Set([...document.querySelectorAll('header a[href^="#"], nav a[href^="#"], #drawer a[href^="#"]')].map((a) => a.getAttribute('href')))].filter((x) => x.length > 1));
      for (const href of hrefs) {
        await page.evaluate(() => scrollTo(0, 0));
        await wait(300);
        let clicked = false;
        if (mobile) {
          const burger = page.locator('#burger, .burger, .nav__toggle, [aria-controls="drawer"]').filter({ visible: true }).first();
          if (await burger.count()) {
            await burger.click({ timeout: 5000 }).catch(() => {});
            await wait(500);
            const l = page.locator(`#drawer a[href="${href}"], a[href="${href}"]`).filter({ visible: true }).first();
            if (await l.count()) { await l.click({ timeout: 5000 }).catch(() => {}); clicked = true; }
          } else {
            const l = page.locator(`header a[href="${href}"], nav a[href="${href}"]`).filter({ visible: true }).first();
            if (await l.count()) { await l.click({ timeout: 5000 }).catch(() => {}); clicked = true; }
          }
        } else {
          const l = page.locator(`header a[href="${href}"], nav a[href="${href}"]`).filter({ visible: true }).first();
          if (await l.count()) { await l.click({ timeout: 5000 }).catch(() => {}); clicked = true; }
        }
        if (!clicked) { navIssues.push(`${href} not clickable/visible`); continue; }
        await wait(3500); // travel animation (veil + glide) takes about 2s; under 4x throttle it takes longer
        const r = await page.evaluate((hh) => {
          const t = document.querySelector(hh);
          const nav = document.querySelector('header, #nav, .nav');
          if (!t || !nav) return null;
          const tr = t.getBoundingClientRect(), nb = nav.getBoundingClientRect().bottom;
          const full = tr.height >= innerHeight * 0.85;
          return { top: tr.top, navBottom: nb, full, bottom: tr.bottom, y: scrollY };
        }, href);
        if (!r) continue;
        const ok = (r.top >= r.navBottom - 40 && r.top <= r.navBottom + 160) || (r.full && r.top <= r.navBottom + 4 && r.bottom > r.navBottom) || (href === '#top' && r.y < 4);
        if (!ok) navIssues.push(`${href} lands at ${Math.round(r.top)} (nav bottom ${Math.round(r.navBottom)})`);
      }
      rec.checks.navLanding = navIssues.length ? navIssues : 'ok';

      // Back to top, if present.
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await wait(800);
      const btt = page.locator('[href="#top"], #backToTop, .back-to-top, .to-top, [data-back-top]').filter({ visible: true }).first();
      if (await btt.count()) {
        await btt.click({ timeout: 5000 }).catch(() => {});
        await wait(1800);
        const y = await page.evaluate(() => scrollY);
        rec.checks.backToTop = y < 60 ? 'ok' : `stuck at ${y}`;
      } else rec.checks.backToTop = 'none';

      // Theme toggle, if present.
      const theme = page.locator('[data-theme-toggle], #themeToggle, .theme-toggle, [aria-label*="theme" i]').filter({ visible: true }).first();
      if (await theme.count()) {
        const sig = () => page.evaluate(() => document.documentElement.className + '|' + document.body.className + '|' + document.documentElement.getAttribute('data-theme'));
        const before = await sig();
        await theme.click({ timeout: 5000 }).catch(() => {});
        await wait(500);
        rec.checks.themeToggle = before !== (await sig()) ? 'changes theme' : 'no visible change';
      }

      rec.checks.consoleErrors = errors;
      rec.checks.failedRequests = failedReq;
      summary.push(rec);
      writeFileSync(path.join(outDir, `audit-${name}.json`), JSON.stringify(rec, null, 2));
      console.log(`[${name}] steps=${steps} overflow=${maxOverflow} brokenImg=${rec.checks.brokenImages.length} tapSmall=${rec.checks.tapTargets.count} errors=${errors.length} failedReq=${failedReq.length} jumps=${jumps} unseen=[${rec.sectionsNotSeen}] nav=${rec.checks.navLanding === 'ok' ? 'ok' : rec.checks.navLanding.join('; ')} btt=${rec.checks.backToTop} elOv=${rec.checks.elementOverflow ? rec.checks.elementOverflow.count : 0}`);
      await context.close();
    }
  } finally {
    await browser.close();
    server.kill();
  }
  writeFileSync(path.join(outDir, 'audit-summary.json'), JSON.stringify(summary, null, 2));
}

run().catch((e) => { console.error(e); process.exit(1); });
