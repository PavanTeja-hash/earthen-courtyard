// Headless end-to-end QA for Earthen Courtyard. No visible windows; closes everything on exit.
// 1) serve:  python -m http.server 8830 --directory public
// 2) run:    cd qa && npm i && node run.mjs            (BASE, ONLY, CHROME env vars optional)
import { chromium, devices } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://localhost:8830";
const OUT = path.resolve("artifacts"); fs.mkdirSync(OUT, { recursive: true });
const DEVICES = [
  ["iphone-se", devices["iPhone SE"]],
  ["iphone-13", devices["iPhone 13"]],
  ["pixel-7", devices["Pixel 7"]],
  ["ipad-portrait", devices["iPad (gen 7)"]],
  ["ipad-landscape", devices["iPad (gen 7) landscape"]],
  ["laptop-1366", { viewport: { width: 1366, height: 768 } }],
  ["desktop-1920", { viewport: { width: 1920, height: 1080 } }],
].filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY));
const SECTIONS = ["arrival", "spaces", "plan", "walk", "film", "teams", "gallery", "faq", "rsvp"];
const opts = { headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] };
if (process.env.CHROME) opts.executablePath = process.env.CHROME; else if (fs.existsSync("/usr/bin/google-chrome")) opts.executablePath = "/usr/bin/google-chrome";

const browser = await chromium.launch(opts);
const report = {}; let total = 0;
async function jump(page, id) {
  await page.evaluate((id) => window.ecJumpTo(document.getElementById(id)), id);
  await page.waitForTimeout(250);
  await page.waitForFunction(() => !window.ecIsJumping(), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(450);
}
async function fps(page, ms = 2000) {
  return page.evaluate((ms) => new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else r(Math.round((n * 1000) / (performance.now() - t0))); }; requestAnimationFrame(f); }), ms);
}

for (const [name, desc] of DEVICES) {
  const issues = [], notes = [];
  const ctx = await browser.newContext({ ...desc });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errs.push("console: " + m.text()); });
  // external photos/maps are unreachable from this sandbox: abort so local fallbacks are exercised
  await page.route(/googleusercontent|google\.com\/maps/, (r) => r.abort());
  await page.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
  // the live 3D walk is exercised on desktop sizes; phones/tablets use their detected tier in real life,
  // here we force the photo walk so software-GL slowness does not distort the layout checks
  const gpu = desc.isMobile ? "photo" : "low";
  const t0 = Date.now();
  await page.goto(`${BASE}/?gpu=${gpu}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/${name}-00-intro.jpg`, type: "jpeg", quality: 70 });
  await page.waitForFunction(() => document.getElementById("door").classList.contains("is-done"), null, { timeout: 9000 }).catch(() => issues.push("intro never finished"));
  const introMs = Date.now() - t0;
  if (introMs > 4200) issues.push(`intro took ${introMs}ms`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/${name}-01-hero.jpg`, type: "jpeg", quality: 70 });
  notes.push(`fps hero ${await fps(page)}`);
  const vw = await page.evaluate(() => document.documentElement.clientWidth);

  for (const [i, id] of SECTIONS.entries()) {
    await jump(page, id);
    if (id === "walk") await page.waitForTimeout(gpu === "photo" ? 1200 : 6000);
    const r = await page.evaluate((id) => {
      const el = document.getElementById(id), navH = document.getElementById("nav").offsetHeight;
      const pin = window.ScrollTrigger.getAll().find((s) => s.pin && s.trigger === el);
      const full = el.hasAttribute("data-full");
      return { top: el.getBoundingClientRect().top, want: pin || full ? 0 : navH, veil: document.querySelector(".veil").classList.contains("on") };
    }, id);
    if (Math.abs(r.top - r.want) > 3) issues.push(`jump #${id}: top ${r.top.toFixed(1)} want ${r.want}`);
    if (r.veil) issues.push(`veil stuck at #${id}`);
    await page.screenshot({ path: `${OUT}/${name}-${String(i + 2).padStart(2, "0")}-${id}.jpg`, type: "jpeg", quality: 68 });
    const off = await page.evaluate((vw) => {
      const bad = [], skip = ".ticker, .menu, .lightbox, .door, .walk__hotspots, .space:not(.is-on), .foot-end__word, .film__frame";
      document.querySelectorAll("h1,h2,h3,h4,p,a.btn,button,li,dd,dt,label,summary").forEach((el) => {
        if (el.closest(skip)) return; const rc = el.getBoundingClientRect(); if (!rc.width || rc.bottom < 0 || rc.top > innerHeight) return;
        const cs = getComputedStyle(el); if (cs.visibility === "hidden" || +cs.opacity === 0) return;
        if (rc.right > vw + 1.5 || rc.left < -1.5) bad.push(`${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 26)}" ${rc.left.toFixed(0)}..${rc.right.toFixed(0)}`);
      });
      return bad;
    }, vw);
    off.forEach((o) => issues.push(`offscreen @${id}: ${o}`));
    if (id === "arrival" || id === "gallery") notes.push(`fps ${id} ${await fps(page, 1500)}`);
  }
  const hov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (hov > 0) issues.push(`horizontal overflow ${hov}px`);
  const theme = await page.evaluate(() => document.body.dataset.theme);
  if (theme !== "night") issues.push("theme not night after the walk");

  try {
    // pill vs back-to-top
    await jump(page, "teams");
    const ov = await page.evaluate(() => { const a = document.querySelector(".pill"), b = document.querySelector(".totop"); const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return { pill: getComputedStyle(a).display !== "none" && a.classList.contains("on"), top: b.classList.contains("on"), hit: !(ra.right <= rb.left || rb.right <= ra.left || ra.bottom <= rb.top || rb.bottom <= ra.top) }; });
    if (!ov.top) issues.push("back-to-top hidden mid-page");
    if (ov.pill && ov.hit) issues.push("pill overlaps back-to-top");
    if (desc.isMobile && desc.viewport.width <= 760 && !ov.pill) issues.push("mobile pill not shown");

    // spaces: next arrow walks through the doorway, exactly one space visible
    await jump(page, "spaces");
    await page.click(".spaces__ui .next", { timeout: 5000 }); await page.waitForTimeout(1900);
    await page.click(".spaces__ui .next", { timeout: 5000 }); await page.waitForTimeout(1900);
    const sp = await page.evaluate(() => { const on = [...document.querySelectorAll(".space")].filter((s) => getComputedStyle(s).visibility === "visible"); return { n: on.length, i: [...document.querySelectorAll(".space")].indexOf(on[0]) }; });
    if (sp.n !== 1 || sp.i !== 2) issues.push(`spaces: visible ${sp.n}, index ${sp.i}`);
    await page.screenshot({ path: `${OUT}/${name}-spaces-3.jpg`, type: "jpeg", quality: 68 });

    // planner: evening + 180 guests + 1 extra hour => 59,000 + 2,000
    await jump(page, "plan");
    await page.click('[data-name="slot"] button[data-v="evening"]');
    await page.$eval("[data-guests]", (el) => { el.value = 180; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await page.click('[data-step="1"]'); await page.waitForTimeout(900);
    const price = await page.$eval("[data-sum-price]", (e) => e.textContent);
    if (!/61,000/.test(price)) issues.push("planner price wrong: " + price);
    await page.screenshot({ path: `${OUT}/${name}-plan.jpg`, type: "jpeg", quality: 68 });
    await page.click("[data-plan-send]");
    const wa = await page.evaluate(() => decodeURIComponent(window.__opened.pop() || ""));
    if (!wa.startsWith("https://wa.me/919000000000?text=") || !/180 guests/.test(wa)) issues.push("planner WhatsApp link wrong");

    // walk: hotspot/card
    await jump(page, "walk");
    await page.waitForTimeout(gpu === "photo" ? 1500 : 9000);
    if (gpu === "photo") {
      const open = await page.evaluate(() => document.querySelector(".walk__card").classList.contains("is-open"));
      if (!open) issues.push("photo walk card not shown");
    } else {
      const mode = await page.evaluate(() => window.__walkMode);
      const cl = await page.evaluate(() => window.__walk && window.__walk.clearance);
      notes.push(`walk mode ${mode}, rail clearance ${cl ? cl.min : "n/a"} m`);
      if (cl && cl.min <= 0) issues.push("camera rail intersects geometry");
      const hs = await page.$(".hs:not(.off)");
      if (!hs) issues.push("no visible 3D hotspot");
      else { await hs.click({ force: true }); await page.waitForTimeout(600); if (!(await page.evaluate(() => document.querySelector(".walk__card").classList.contains("is-open")))) issues.push("hotspot card did not open"); }
    }
    await page.screenshot({ path: `${OUT}/${name}-walk.jpg`, type: "jpeg", quality: 68 });

    // gallery lightbox
    await jump(page, "gallery");
    await page.evaluate(() => document.querySelector(".g").click()); await page.waitForTimeout(500);
    if (!(await page.evaluate(() => document.querySelector(".lightbox").classList.contains("is-open")))) issues.push("lightbox did not open");
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("Escape");

    // FAQ opens
    await jump(page, "faq");
    await page.click(".faq__list summary"); await page.waitForTimeout(700);
    if (!(await page.evaluate(() => document.querySelector(".faq__list details").open))) issues.push("faq did not open");

    // RSVP -> WhatsApp
    await jump(page, "rsvp");
    await page.fill('#invite [name="name"]', "Asha Rao");
    await page.selectOption('#invite [name="occasion"]', { label: "an engagement" });
    await page.fill('#invite [name="date"]', "2027-02-14");
    await page.fill('#invite [name="guests"]', "120");
    await page.fill('#invite [name="phone"]', "98765 43210");
    await page.screenshot({ path: `${OUT}/${name}-rsvp.jpg`, type: "jpeg", quality: 68 });
    await page.click('#invite button[type="submit"]'); await page.waitForTimeout(300);
    const wa2 = await page.evaluate(() => decodeURIComponent(window.__opened.pop() || ""));
    if (!wa2.includes("Asha Rao") || !wa2.startsWith("https://wa.me/919000000000")) issues.push("RSVP WhatsApp link wrong");

    // back to top
    await page.click(".totop"); await page.waitForTimeout(300);
    await page.waitForFunction(() => !window.ecIsJumping(), null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(300);
    const y = await page.evaluate(() => scrollY); if (y > 4) issues.push(`back-to-top landed at ${y}`);

    // mobile menu
    if (vw <= 1120) {
      await page.click(".nav__burger"); await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/${name}-menu.jpg`, type: "jpeg", quality: 68 });
      await page.click('#menu a[href="#faq"]'); await page.waitForTimeout(300);
      await page.waitForFunction(() => !window.ecIsJumping(), null, { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(300);
      const t = await page.evaluate(() => document.getElementById("faq").getBoundingClientRect().top - document.getElementById("nav").offsetHeight);
      if (Math.abs(t) > 3) issues.push(`menu jump to FAQ off by ${t.toFixed(1)}`);
    }
  } catch (e) { issues.push("check crashed: " + e.message.split("\n").slice(0,3).join(" | ")); }

  const dashes = await page.evaluate(() => (document.body.innerText.match(/[–—]/g) || []).length);
  if (dashes) issues.push(`${dashes} en/em dashes in visible text`);
  errs.forEach((e) => issues.push(e));
  report[name] = { introMs, issues, notes }; total += issues.length;
  console.log(`\n[${name}] intro ${introMs}ms | ${notes.join(" | ")} | ${issues.length} issue(s)`);
  issues.forEach((i) => console.log("  - " + i));
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(`\nDone: ${total} issue(s). Screenshots in qa/artifacts/`);
process.exit(total ? 1 : 0);
