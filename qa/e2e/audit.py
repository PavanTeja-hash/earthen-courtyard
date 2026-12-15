"""Headless E2E audit for the static sites (Chromium only, nothing left running).

Usage: python audit.py <site_dir> <port> [device_filter|-] [tag]
Serves <site_dir>/public on 127.0.0.1:<port> for the duration of the run.
Writes JSON + screenshots to <site_dir>/qa/e2e/out/<tag>/.
Optional site module <site_dir>/qa/e2e/site_checks.py with run(page, cdp, dev, log) -> dict.
"""
import sys, os, json, time, socket, subprocess, pathlib, importlib.util, traceback
from playwright.sync_api import sync_playwright

SITE = pathlib.Path(sys.argv[1]).resolve()
PORT = int(sys.argv[2])
FILTER = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] != "-" else None
TAG = sys.argv[4] if len(sys.argv) > 4 else "baseline"
OUT = SITE / "qa" / "e2e" / "out" / TAG
OUT.mkdir(parents=True, exist_ok=True)
URL = f"http://127.0.0.1:{PORT}/"

# name, playwright device name, forced viewport (landscape swap), is_mobile
DEVICES = [
    ("iphone-se", "iPhone SE", None, True),
    ("iphone-14", "iPhone 14", None, True),
    ("pixel-7", "Pixel 7", None, True),
    ("ipad-mini-portrait", "iPad Mini", None, True),
    ("ipad-mini-landscape", "iPad Mini", "landscape", True),
    ("ipad-pro-11", "iPad Pro 11", None, True),
    ("laptop-1366", None, {"width": 1366, "height": 768}, False),
    ("desktop-1920", None, {"width": 1920, "height": 1080}, False),
]

INIT_JS = r"""
window.__lt = [];
try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); })
  .observe({ type: 'longtask', buffered: true }); } catch (e) {}
"""

STATIC_JS = r"""
() => {
  const isClip = (el) => {
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o === 'hidden' || o === 'clip' || o === 'auto' || o === 'scroll') return true;
    }
    return false;
  };
  const vis = (el) => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.01;
  };
  const desc = (el) => {
    const c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (c ? '.' + c : '');
  };
  const W = document.documentElement.clientWidth;
  const res = { scrollW: document.documentElement.scrollWidth, clientW: W, overflow: [], targets: [], broken: [], dashes: [], lock: {}, loaders: [] };
  for (const el of document.body.querySelectorAll('*')) {
    if (!vis(el) || isClip(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 || r.left < -1) res.overflow.push(`${desc(el)} L${Math.round(r.left)} R${Math.round(r.right)}`);
  }
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[onclick],summary';
  for (const el of document.querySelectorAll(sel)) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) res.targets.push(`${desc(el)} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.innerText || el.getAttribute('aria-label') || el.value || el.title || '').trim().slice(0, 30)}"`);
  }
  for (const im of document.images) if (im.getAttribute('src') && im.complete && im.naturalWidth === 0) res.broken.push(im.getAttribute('src'));
  const dash = /[–—]/;
  const attrs = [...document.querySelectorAll('[placeholder],[alt],[aria-label],[title]')].flatMap(e => ['placeholder', 'alt', 'aria-label', 'title'].map(a => e.getAttribute(a) || ''));
  const texts = [document.body.innerText, ...attrs];
  res.dashes = texts.filter(t => dash.test(t)).map(t => (t.match(/.{0,25}[–—].{0,25}/) || [''])[0]).slice(0, 10);
  const b = getComputedStyle(document.body), h = getComputedStyle(document.documentElement);
  res.lock = { bodyOverflow: b.overflow, htmlOverflow: h.overflow, bodyClass: document.body.className, htmlClass: document.documentElement.className, scrollY: Math.round(scrollY), maxScroll: Math.round(document.documentElement.scrollHeight - innerHeight) };
  const lt = window.__lt || [];
  res.longtasks = { count: lt.length, max: Math.max(0, ...lt) };
  return res;
}
"""

LOADER_JS = r"""
() => {
  const out = [];
  const els = document.querySelectorAll('[class*=load i],[id*=load i],[class*=intro i],[id*=intro i],[class*=preload i],[id*=preload i]');
  for (const el of els) {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    if (cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05 && r.width > innerWidth * 0.5 && r.height > innerHeight * 0.5)
      out.push(`${el.tagName.toLowerCase()}#${el.id}.${String(el.className).slice(0, 40)}`);
  }
  return out.slice(0, 5);
}
"""

SECTIONS_JS = r"""
() => [...document.querySelectorAll('header, section, footer, main > div, [id]')]
  .filter(s => s.offsetHeight > 120 && s.id && !s.closest('svg'))
  .slice(0, 30)
  .map((s, i) => ({ i, id: s.id, top: Math.round(s.getBoundingClientRect().top + scrollY) }))
"""


def free_port_ok(port):
    try:
        socket.create_connection(("127.0.0.1", port), 0.5).close()
        return True
    except OSError:
        return False


def touch_sweep(page, cdp, W, H, log):
    """Real touch swipes (CDP touch events, finger-up drags) from top to bottom. Records jumps and stalls."""
    steps, jumps, stalls, back = [], [], 0, 0
    x = W // 2
    page.evaluate("window.scrollTo(0,0)")
    time.sleep(0.6)
    y0, y1 = int(H * 0.78), int(H * 0.30)

    def swipe():
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y0}]})
        for k in range(1, 13):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": int(y0 + (y1 - y0) * k / 12)}]})
            time.sleep(0.016)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    for i in range(200):
        before = page.evaluate("scrollY")
        max_y = page.evaluate("document.documentElement.scrollHeight - innerHeight")
        if before >= max_y - 2 and i > 0:
            break
        swipe()
        time.sleep(0.7)
        after = page.evaluate("scrollY")
        steps.append([round(before), round(after)])
        if after - before > H * 1.5:
            jumps.append([round(before), round(after)])
        if after < before - 4:
            back += 1
        if after <= before + 1 and before < max_y - 4:
            stalls += 1
    final = page.evaluate("scrollY")
    maxy = page.evaluate("document.documentElement.scrollHeight - innerHeight")
    return {"steps": len(steps), "finalY": round(final), "maxY": round(maxy), "reachedBottom": final >= maxy - 4,
            "jumps": jumps[:8], "stalls": stalls, "reverseMoves": back}


def addr_bar(page, W, H):
    """Simulate mobile address-bar show/hide: viewport height shrinks then restores mid-scroll."""
    page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight * 0.35)")
    time.sleep(0.9)
    y0 = page.evaluate("scrollY")
    page.set_viewport_size({"width": W, "height": H - 90})
    time.sleep(0.9)
    y1 = page.evaluate("scrollY")
    page.set_viewport_size({"width": W, "height": H})
    time.sleep(0.9)
    y2 = page.evaluate("scrollY")
    return {"before": round(y0), "shrunk": round(y1), "restored": round(y2),
            "drift": max(abs(y1 - y0), abs(y2 - y0))}


def run_device(p, name, dev_name, vp_override, is_mobile, site_mod):
    result = {"device": name, "errors": {}}
    opts = {}
    if dev_name:
        opts = dict(p.devices[dev_name])
        opts.pop("default_browser_type", None)
    if vp_override == "landscape":
        vp = opts["viewport"]
        opts["viewport"] = {"width": vp["height"], "height": vp["width"]}
    elif isinstance(vp_override, dict):
        opts["viewport"] = vp_override
    W, H = opts["viewport"]["width"], opts["viewport"]["height"]
    result["viewport"] = [W, H]
    log = {"console": [], "pageerror": [], "failed": [], "http": []}
    browser = p.chromium.launch(headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    try:
        ctx = browser.new_context(**opts)
        ctx.add_init_script(INIT_JS)
        page = ctx.new_page()
        page.on("console", lambda m: log["console"].append(f"{m.type}: {m.text[:300]}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: log["pageerror"].append(str(e)[:300]))
        page.on("requestfailed", lambda r: log["failed"].append(f"{r.url[:120]} {r.failure}"))
        page.on("response", lambda r: log["http"].append(f"{r.status} {r.url[:120]}") if r.status >= 400 else None)
        cdp = ctx.new_cdp_session(page)
        if is_mobile:
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        shots = OUT / name
        shots.mkdir(exist_ok=True)
        t0 = time.time()
        page.goto(URL, wait_until="domcontentloaded", timeout=90000)
        # loader / intro frames
        loaders = {}
        for label, t in (("0.3s", 0.3), ("3s", 3.0), ("9s", 9.0)):
            time.sleep(max(0, t - (time.time() - t0)))
            loaders[label] = page.evaluate(LOADER_JS)
            page.screenshot(path=str(shots / f"intro-{label}.png"), timeout=120000)
        try:
            page.wait_for_load_state("load", timeout=60000)
        except Exception:
            pass
        time.sleep(1.5)
        result["loaders"] = loaders
        result["static_top"] = page.evaluate(STATIC_JS)
        result["load_ms"] = round((time.time() - t0) * 1000)
        if is_mobile:
            result["touch_sweep"] = touch_sweep(page, cdp, W, H, log)
            time.sleep(1.5)
            result["addr_bar"] = addr_bar(page, W, H)
        # full static pass after lazy content has loaded
        result["static_after"] = page.evaluate(STATIC_JS)
        secs = page.evaluate(SECTIONS_JS)
        result["sections"] = []
        for s in secs:
            page.evaluate(f"window.scrollTo(0,{s['top']})")
            time.sleep(0.7)
            page.screenshot(path=str(shots / f"s{s['i']:02d}-{s['id']}.png"), timeout=120000)
            result["sections"].append(s["id"])
        if site_mod is not None:
            result["site"] = site_mod.run(page, cdp, {"name": name, "w": W, "h": H, "mobile": is_mobile}, log, shots)
        page.evaluate("window.scrollTo(0,0)")
        ctx.close()
    except Exception as e:
        result["exception"] = "".join(traceback.format_exception_only(type(e), e))[-800:]
    finally:
        browser.close()
    result["log"] = log
    (OUT / f"{name}.json").write_text(json.dumps(result, indent=1, ensure_ascii=True), encoding="utf-8")
    return result


def load_site_module():
    path = SITE / "qa" / "e2e" / "site_checks.py"
    if not path.exists():
        return None
    spec = importlib.util.spec_from_file_location("site_checks", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    site_mod = load_site_module()
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1",
                            "--directory", str(SITE / "public")],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            if free_port_ok(PORT):
                break
            time.sleep(0.2)
        with sync_playwright() as p:
            for name, dev_name, vp, mobile in DEVICES:
                if FILTER and FILTER not in name:
                    continue
                r = run_device(p, name, dev_name, vp, mobile, site_mod)
                st = r.get("static_after") or r.get("static_top") or {}
                print(f"[{name}] viewport={r['viewport']} scrollW={st.get('scrollW')} overflow={len(st.get('overflow', []))} "
                      f"smallTargets={len(st.get('targets', []))} broken={len(st.get('broken', []))} dashes={len(st.get('dashes', []))} "
                      f"console_err={len([c for c in r['log']['console'] if c.startswith('error')])} pageerr={len(r['log']['pageerror'])} "
                      f"failedReq={len(r['log']['failed'])} http4xx={len(r['log']['http'])} "
                      f"sweep={r.get('touch_sweep', {}).get('reachedBottom', '-')} jumps={len(r.get('touch_sweep', {}).get('jumps', []))} "
                      f"drift={r.get('addr_bar', {}).get('drift', '-')} exc={'yes' if 'exception' in r else 'no'}", flush=True)
    finally:
        srv.terminate()
        try:
            srv.wait(5)
        except subprocess.TimeoutExpired:
            srv.kill()


if __name__ == "__main__":
    main()
