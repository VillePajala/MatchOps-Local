#!/usr/bin/env python3
"""
MatchOps in the iPhone Simulator with real Mobile Safari (manual CI check).

Drives Safari through Appium's XCUITest driver: the page is read with
JavaScript (web context) to find where things are, and every tap and every
keystroke is a REAL touch / keyboard event sent through XCUITest (the native
side), so the app sees what it sees on a phone (touchstart/touchend, focus,
the on-screen keyboard). Screenshots come from `xcrun simctl io screenshot`,
so the real status bar, Dynamic Island and home indicator are in every image.

CSS point -> screen point: before each tap a one-off listener (capture phase,
swallows the event) is armed in the page, a native tap is sent at the best
estimate, and the touch's clientX/Y gives the exact offset of the web view
(it moves when Safari's toolbars collapse). The real tap follows.

Route (each step is independent: a failure is recorded with a screenshot and
the route goes on where it can):
  Safari:      start screen, sign-in, setup wizard, Home, Treenit (if the
               account has the flag), new game (full-screen modal top and
               bottom), select-and-place (tap player, tap field - never drag),
               clock start/stop, a goal, finish -> Pöytäkirja, back-swipe,
               Settings top/bottom, backup download, rules PDF viewer.
  Home screen: Share -> Add to Home Screen -> Add, launch from SpringBoard,
               sign in, start screen, full-screen modal, timer overlay.

Env: UDID, OUT, BASE_URL, EMAIL, PASSWORD, DEVICE_NAME
"""
import json
import os
import subprocess
import sys
import time
import traceback

from appium import webdriver
from appium.options.ios import XCUITestOptions
from appium.webdriver.common.appiumby import AppiumBy

UDID = os.environ["UDID"]
OUT = os.environ.get("OUT", "ios-sim-out")
BASE = os.environ.get("BASE_URL", "https://localhost:3000")
EMAIL = os.environ["EMAIL"]
PASSWORD = os.environ["PASSWORD"]
DEVICE = os.environ.get("DEVICE_NAME", "iPhone")
SHOTS = os.path.join(OUT, "shots")
os.makedirs(SHOTS, exist_ok=True)

RESULTS = []  # {"step", "status", "note", "shots"}
_counter = [0]
_current = {"shots": []}

# Fictional squad (no real people's names).
PLAYERS = ["Alfa Testi", "Beta Testi", "Gamma Testi", "Delta Testi", "Eeta Testi", "Kappa Testi", "Sigma Testi"]


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def shot(name):
    _counter[0] += 1
    path = os.path.join(SHOTS, f"{_counter[0]:02d}-{name}.png")
    subprocess.run(["xcrun", "simctl", "io", UDID, "screenshot", path], capture_output=True)
    _current["shots"].append(os.path.basename(path))
    log("shot", os.path.basename(path))
    return path


def step(name, fn, *args):
    """Run one route step; record ok/fail/skip with a note."""
    _current["shots"] = []
    log(f"=== {name}")
    note = ""
    try:
        r = fn(*args)
        status = "ok"
        if isinstance(r, tuple):
            status, note = r
        elif isinstance(r, str):
            note = r
    except Exception as e:  # noqa: BLE001 - one step's failure must not end the route
        status, note = "fail", f"{type(e).__name__}: {str(e).splitlines()[0][:300] if str(e) else ''}"
        log("FAIL", name, note)
        traceback.print_exc()
        try:
            shot(f"FAIL-{name}")
        except Exception:  # noqa: BLE001
            pass
        dump_sources(name)
    RESULTS.append({"step": name, "status": status, "note": note, "shots": list(_current["shots"])})
    log(f"--- {name}: {status} {note}")
    return status == "ok"


# --------------------------------------------------------------------------
# Driver helpers
# --------------------------------------------------------------------------

D = None  # the Appium driver
OFF = [None]  # [dx, dy] css -> screen offset (points)

FIND_JS = r"""
const spec = arguments[0];
const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
  return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.pointerEvents !== 'none'
    && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
const sized = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth; };
let els;
if (spec.tid) els = [...document.querySelectorAll('[data-testid="' + spec.tid + '"]')];
else if (spec.css) els = [...document.querySelectorAll(spec.css)];
else els = [...document.querySelectorAll('button,a,[role=button],[role=tab],input,textarea,select,label')];
if (spec.text) { const re = new RegExp(spec.text, 'i');
  els = els.filter((e) => re.test((e.innerText || '').trim()) || re.test(e.getAttribute('aria-label') || '') || re.test(e.getAttribute('placeholder') || '')); }
if (spec.placeholder) { const re = new RegExp(spec.placeholder, 'i'); els = els.filter((e) => re.test(e.getAttribute('placeholder') || '')); }
const pool = els.filter(sized);
const e = spec.nth != null ? pool[spec.nth] : (pool.find(vis) || pool[0]);
if (!e) return null;
if (!vis(e) && spec.scroll !== false) e.scrollIntoView({ block: 'center', inline: 'center' });
const r = e.getBoundingClientRect();
return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top,
  label: ((e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || '') + '').trim().slice(0, 50) };
"""

CAL_INSTALL_JS = r"""
if (!window.__iosCalInstalled) {
  window.__iosCalInstalled = true;
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const first = (e) => {
    if (window.__iosArm) {
      const p = e.touches ? e.touches[0] : e;
      window.__iosCal = [p.clientX, p.clientY];
      window.__iosArm = false;
      window.__iosBlockUntil = Date.now() + 900;
      swallow(e); return;
    }
    if (Date.now() < (window.__iosBlockUntil || 0)) swallow(e);
  };
  const rest = (e) => { if (Date.now() < (window.__iosBlockUntil || 0)) swallow(e); };
  for (const t of ['pointerdown', 'touchstart', 'mousedown']) window.addEventListener(t, first, { capture: true, passive: false });
  for (const t of ['pointerup', 'touchend', 'touchmove', 'mouseup', 'click', 'pointercancel', 'touchcancel']) window.addEventListener(t, rest, { capture: true, passive: false });
}
window.__iosCal = null; window.__iosArm = true; window.__iosBlockUntil = 0;
"""


def web():
    """Switch to Safari's web view context (the newest one)."""
    for _ in range(20):
        ctx = [c for c in D.contexts if c != "NATIVE_APP"]
        if ctx:
            if D.current_context != ctx[-1]:
                D.switch_to.context(ctx[-1])
            return
        time.sleep(1)
    raise RuntimeError("no web view context")


def native():
    if D.current_context != "NATIVE_APP":
        D.switch_to.context("NATIVE_APP")


def js(script, *args):
    web()
    return D.execute_script(script, *args)


def find(spec, timeout=20):
    end = time.time() + timeout
    while True:
        try:
            r = js(FIND_JS, spec)
        except Exception as e:  # noqa: BLE001 - page navigating
            r = None
            log("find error", str(e)[:120])
        if r:
            return r
        if time.time() > end:
            raise RuntimeError(f"not found: {json.dumps(spec, ensure_ascii=False)}")
        time.sleep(0.7)


def exists(spec, timeout=0):
    try:
        find(spec, timeout)
        return True
    except RuntimeError:
        return False


def native_tap(x, y):
    D.execute_script("mobile: tap", {"x": float(x), "y": float(y)})


def tap_css(cx, cy):
    """A real touch at CSS point (cx, cy), calibrated against the page."""
    guesses = ([OFF[0]] if OFF[0] else []) + [[0, 0], [0, 60], [0, 100], [0, -40]]
    cal = None
    for g in guesses:
        js(CAL_INSTALL_JS)
        ex, ey = cx + g[0], cy + g[1]
        native_tap(ex, ey)
        time.sleep(0.4)
        cal = js("return window.__iosCal")
        if cal is not None:
            OFF[0] = [ex - cal[0], ey - cal[1]]
            break
        js("window.__iosArm = false")
        time.sleep(0.8)
    if cal is None:
        raise RuntimeError(f"calibration taps around css ({cx:.0f},{cy:.0f}) did not reach the page")
    time.sleep(0.6)  # let the swallow window pass (and avoid a double-tap)
    js("window.__iosBlockUntil = 0")
    native_tap(cx + OFF[0][0], cy + OFF[0][1])


def tap(spec, timeout=20, settle=0.8):
    r = find(spec, timeout)
    time.sleep(0.3)  # a scrollIntoView may still be settling
    r = find(dict(spec, scroll=False), 3) if spec.get("nth") is None else r
    tap_css(r["x"], r["y"])
    time.sleep(settle)
    return r


def type_text(text):
    """Type with the on-screen keyboard into the focused field."""
    time.sleep(0.6)
    # mobile: keys takes one character per entry (a longer entry is rejected).
    D.execute_script("mobile: keys", {"keys": list(text)})
    time.sleep(0.3)


SET_VALUE_JS = r"""
const el = document.activeElement, v = arguments[0];
const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
el.dispatchEvent(new Event('input', { bubbles: true }));
return el.value;
"""


def fill(spec, text):
    """Type into a field with the real keyboard; the simulator keyboard can drop a key
    now and then, so check the value, retype once, then set it by script (logged)."""
    tap(spec)
    for attempt in (1, 2):
        type_text(text)
        val = js("return document.activeElement && document.activeElement.value")
        if val == text:
            return val
        log(f"typed value mismatch on attempt {attempt} ({len(val or '')} chars typed, {len(text)} expected)")
        js(SET_VALUE_JS, "")
    log("value set by script after two keyboard attempts")
    return js(SET_VALUE_JS, text)


def hide_keyboard():
    try:
        D.execute_script("mobile: hideKeyboard", {})
    except Exception:  # noqa: BLE001
        pass


def wait_for(spec, timeout=60):
    return find(spec, timeout)


def scroll_modal_to_bottom():
    """Scroll the open full-screen modal's scrolling area to its end."""
    return js(r"""
      const dlg = [...document.querySelectorAll('[role=dialog],[aria-modal=true]')].filter(d => d.getBoundingClientRect().height > 0).pop() || document.body;
      const sc = [...dlg.querySelectorAll('*')].filter(e => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4; });
      sc.forEach(e => e.scrollTop = e.scrollHeight);
      return sc.length;
    """)


def page_state():
    return js(r"""
      const nav = navigator;
      return { url: location.href, standalone: nav.standalone === true,
        displayModeStandalone: matchMedia('(display-mode: standalone)').matches,
        inner: [innerWidth, innerHeight], dpr: devicePixelRatio, lang: nav.language,
        safeTop: getComputedStyle(document.documentElement).getPropertyValue('--sat') || null,
        ua: nav.userAgent };
    """)


DIAG_JS = r"""
const done = arguments[arguments.length - 1];
const out = { url: location.href, ready: document.readyState, title: document.title,
  text: (document.body && document.body.innerText || '').slice(0, 300),
  sw: !!navigator.serviceWorker && !!navigator.serviceWorker.controller,
  errors: window.__iosErrors || [],
  resources: performance.getEntriesByType('resource').map(r => [r.name.replace(location.origin, ''), r.responseStatus || 0, Math.round(r.duration)]).slice(-60) };
const t = setTimeout(() => { out.supabase = 'timeout'; done(out); }, 8000);
try { out.ls = Object.keys(localStorage); } catch (e) { out.ls = 'error ' + e; }
if (navigator.serviceWorker) navigator.serviceWorker.getRegistrations().then(rs => { out.swRegs = rs.map(r => [r.scope, !!r.active, !!r.waiting, !!r.installing]); });
fetch(arguments[0] + '/auth/v1/health', { headers: { apikey: arguments[1] } })
  .then(r => { out.supabase = r.status; }).catch(e => { out.supabase = 'error ' + e; })
  .finally(() => { clearTimeout(t); done(out); });
"""


def diagnostics(name):
    """Page state, failed loads, JS errors and whether Supabase is reachable from the page."""
    try:
        web()
        d = D.execute_async_script(DIAG_JS, os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_ANON_KEY", ""))
    except Exception as e:  # noqa: BLE001
        d = {"error": str(e)[:300]}
    try:
        d["console"] = [str(x)[:300] for x in (D.get_log("safariConsole") or [])][-80:]
    except Exception as e:  # noqa: BLE001
        d["console"] = f"unavailable: {str(e)[:120]}"
    with open(os.path.join(OUT, f"diag-{name}.json"), "w") as f:
        json.dump(d, f, indent=1, ensure_ascii=False, default=str)
    return d


def dump_sources(name):
    try:
        native()
        with open(os.path.join(OUT, f"source-{name}.xml"), "w") as f:
            f.write(D.page_source)
    except Exception:  # noqa: BLE001
        pass
    try:
        web()
        html = D.execute_script("return document.body ? document.body.innerText.slice(0, 4000) : ''")
        with open(os.path.join(OUT, f"text-{name}.txt"), "w") as f:
            f.write(html or "")
    except Exception:  # noqa: BLE001
        pass


def edge_swipe_back():
    size = D.get_window_size()
    D.execute_script("mobile: dragFromToForDuration", {
        "duration": 0.3, "fromX": 1, "fromY": size["height"] * 0.5, "toX": size["width"] * 0.75, "toY": size["height"] * 0.5})


def native_find(labels, types=("XCUIElementTypeButton", "XCUIElementTypeCell", "XCUIElementTypeStaticText", "XCUIElementTypeOther", "XCUIElementTypeIcon", "XCUIElementTypeLink"), timeout=10):
    native()
    end = time.time() + timeout
    preds = " OR ".join([f"label ==[c] '{l}' OR name ==[c] '{l}'" for l in labels])
    tq = " OR ".join([f"type == '{t}'" for t in types])
    q = f"({preds}) AND ({tq})"
    while True:
        found = D.find_elements(AppiumBy.IOS_PREDICATE, q)
        els = [e for e in found if e.is_displayed()]
        if els:
            return els[0]
        # Safari's toolbar buttons can report not-visible while on screen.
        if found and time.time() > end - timeout / 2:
            r = found[0].rect
            if r["width"] > 0 and r["y"] >= 0:
                return found[0]
        if time.time() > end:
            raise RuntimeError(f"native element not found: {labels}")
        time.sleep(0.7)


def native_tap_el(el):
    r = el.rect
    native_tap(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)


# --------------------------------------------------------------------------
# Safari route
# --------------------------------------------------------------------------

CERT_NOTE = []


def pass_cert_warning():
    """Fallback if the test CA is not trusted: click through Safari's warning."""
    try:
        txt = js("return document.body ? document.body.innerText : ''") or ""
    except Exception:  # noqa: BLE001
        return
    if "ei ole yksityinen" not in txt and "not private" not in txt.lower():
        return
    CERT_NOTE.append("Safari did not trust the test certificate; clicked through the warning")
    shot("cert-warning")
    tap({"text": "Näytä lisätiedot|Show Details"})
    tap({"text": "vieraile|visit this website"})
    native()
    try:
        native_tap_el(native_find(["Vieraile sivustolla", "Visit Website"], types=("XCUIElementTypeButton",), timeout=6))
    except RuntimeError:
        pass
    time.sleep(3)


def dismiss_safari_tip():
    """iOS 26 Safari shows a one-time tip bubble over the toolbar on first launch."""
    native()
    for e in D.find_elements(AppiumBy.IOS_PREDICATE, "type == 'XCUIElementTypeButton' AND name == 'xmark.circle.fill'"):
        try:
            native_tap_el(e)
            time.sleep(1)
            log("closed a Safari tip bubble")
        except Exception:  # noqa: BLE001
            pass


def dismiss_save_password():
    """iOS offers to save the password after a sign-in; that alert blocks the page and
    the share sheet. Answer "Not now"."""
    native()
    for label in ("Ei nyt", "Not Now"):
        for e in D.find_elements(AppiumBy.IOS_PREDICATE, f"type == 'XCUIElementTypeButton' AND label == '{label}'"):
            try:
                e.click()
                time.sleep(1)
                log("dismissed the save-password alert")
                return True
            except Exception:  # noqa: BLE001
                pass
    return False


def s_start():
    D.get(BASE + "/")
    time.sleep(3)
    dismiss_safari_tip()
    pass_cert_warning()
    try:
        wait_for({"tid": "login-intro-signin"}, 120)
    except RuntimeError:
        d = diagnostics("start")
        raise RuntimeError(f"start screen did not appear; page text {d.get('text','')[:80]!r}, supabase from page: {d.get('supabase')}")
    time.sleep(1.5)
    st = page_state()
    with open(os.path.join(OUT, "page-state-safari.json"), "w") as f:
        json.dump(st, f, indent=1)
    shot("safari-start-signed-out")
    return f"viewport {st['inner']} dpr {st['dpr']} lang {st['lang']} {' '.join(CERT_NOTE)}"


def s_sign_in():
    tap({"tid": "login-intro-signin"})
    fill({"placeholder": "Sähköposti|Email"}, EMAIL)
    fill({"placeholder": "Salasana|Password"}, PASSWORD)
    hide_keyboard()
    shot("safari-sign-in-form")
    tap({"css": 'form button[type="submit"]'})
    time.sleep(3)
    dismiss_save_password()
    end = time.time() + 90
    while time.time() < end:
        if exists({"tid": "setup-wizard"}) or exists({"tid": "home-tab-content"}):
            break
        time.sleep(1)
    else:
        raise RuntimeError("no wizard or Home after sign-in")
    time.sleep(1)
    shot("safari-after-sign-in")


def s_wizard():
    if not exists({"tid": "wizard-team-name"}, 10):
        return ("skip", "no setup wizard")
    fill({"tid": "wizard-team-name"}, "Testi FC P10")
    hide_keyboard()
    tap({"tid": "wizard-format-5v5"})
    shot("safari-wizard-team")
    tap({"tid": "wizard-continue"})
    for name in PLAYERS:
        fill({"tid": "wizard-player-input"}, name)
        tap({"tid": "wizard-add-player"}, settle=0.4)
    hide_keyboard()
    shot("safari-wizard-players")
    tap({"tid": "wizard-finish"})
    time.sleep(2)


def dismiss_interruptions():
    """Close the one-time prompts that sit over Home (not under test)."""
    for spec in ({"tid": "next-game-skip"}, {"tid": "layout-notice-ok"}, {"text": "^Ei kiitos$|^No thanks$"}):
        if exists(spec, 2):
            tap(spec)


def s_home():
    time.sleep(2)
    shot("safari-first-home-prompts")
    dismiss_interruptions()
    dismiss_interruptions()
    if exists({"tid": "full-app-line"}, 3):
        tap({"tid": "full-app-line"})
        tap({"tid": "switch-to-full"})
        time.sleep(1.5)
    dismiss_interruptions()
    wait_for({"tid": "tour-new-game"}, 30)
    shot("safari-home")


def s_treenit():
    if not exists({"text": "^Treenit$"}, 3):
        return ("skip", "Treenit tab not visible (training is feature-flagged; the throwaway account has no flag)")
    tap({"text": "^Treenit$"})
    time.sleep(2)
    shot("safari-treenit")
    tap({"tid": "tour-tab-games"})


def s_new_game():
    tap({"tid": "tour-new-game"})
    wait_for({"placeholder": "vastustajan|opponent"}, 20)
    time.sleep(1)
    shot("safari-new-game-modal-top")
    scroll_modal_to_bottom()
    time.sleep(1)
    shot("safari-new-game-modal-bottom")
    fill({"placeholder": "vastustajan|opponent"}, "Vastus FC")
    hide_keyboard()
    tap({"text": "^Luo ottelu$|^Create game$"})
    wait_for({"tid": "player-bar"}, 40)
    time.sleep(2)
    dismiss_interruptions()
    shot("safari-match-view")


def s_place_players():
    f = find({"css": "[data-testid=soccer-field] canvas"})
    pts = [(0.5, 0.85), (0.25, 0.62), (0.75, 0.62), (0.35, 0.35), (0.65, 0.35)]
    for i, (px, py) in enumerate(pts):
        tap({"css": "[data-testid=player-bar] div[draggable=true]", "nth": i}, settle=0.4)
        if i == 0:
            shot("safari-player-selected")
        tap_css(f["left"] + f["w"] * px, f["top"] + f["h"] * py)
        time.sleep(0.6)
    shot("safari-players-placed")
    n = js("return document.querySelectorAll('[data-testid=player-bar] [data-bench=true]').length")
    return f"bench discs after placing: {n}"


def s_clock_and_goal():
    tap({"css": "[data-testid=control-capsule] button", "nth": 2})
    wait_for({"tid": "tour-timer-startpause"})
    shot("safari-timer-overlay")
    tap({"tid": "tour-timer-startpause"})
    time.sleep(5)
    shot("safari-timer-running")
    tap({"tid": "tour-timer-startpause"})
    clock = js("const e=document.querySelector('[data-testid=timer-clock]'); return e && e.innerText")
    tap({"tid": "tour-log-goal"})
    wait_for({"tid": "quick-goal-sheet"})
    shot("safari-goal-sheet")
    tap({"css": "[data-testid=quick-goal-names] button", "nth": 0})
    if exists({"tid": "quick-goal-skip"}, 3):
        tap({"tid": "quick-goal-skip"})
    time.sleep(1)
    shot("safari-after-goal")
    # Close the overlay: the timer button toggles it.
    tap({"css": "[data-testid=control-capsule] button", "nth": 2})
    return f"clock after ~5 s run: {clock!r}"


def s_finish_and_poytakirja():
    tap({"text": "^Valikko$|^Menu$"})
    tap({"text": "^Viimeistele ottelu$|^Finish game$"})
    wait_for({"tid": "finish-game-spine"}, 20)
    time.sleep(1)
    shot("safari-finish-top")
    tap({"tid": "spine-taso-helper"})
    time.sleep(2)
    shot("safari-poytakirja")
    # Back-swipe from the left edge (Safari's own back gesture).
    native()
    edge_swipe_back()
    time.sleep(2)
    shot("safari-after-back-swipe-from-poytakirja")
    still = exists({"tid": "finish-game-spine"}, 2)
    return "after back-swipe the finish view is " + ("still open" if still else "closed")


def close_modals_with_back(max_steps=4):
    for _ in range(max_steps):
        if exists({"tid": "player-bar"}, 1) and not exists({"css": "[role=dialog][aria-modal=true]"}, 1):
            return
        js("history.back()")
        time.sleep(1.5)


def s_settings():
    close_modals_with_back()
    tap({"text": "^Valikko$|^Menu$"})
    tap({"tid": "menu-app-settings"})
    wait_for({"text": "^Tiedot$|^Data$"}, 20)
    time.sleep(1)
    shot("safari-settings-top")
    scroll_modal_to_bottom()
    time.sleep(1)
    shot("safari-settings-bottom")


def s_backup_download():
    tap({"text": "^Tiedot$|^Data$"})
    time.sleep(1)
    r = tap({"text": "Lataa varmuuskopio laitteelle|Download backup to device"}, settle=2.5)
    shot("safari-backup-tapped")
    native()
    try:
        el = native_find(["Lataa", "Download"], timeout=8)
        native_tap_el(el)
        time.sleep(2.5)
        shot("safari-backup-downloaded")
        note = "Safari asked to download; tapped Download"
    except RuntimeError:
        note = "no Safari download prompt found (see screenshot)"
    dump_sources("backup")
    return note


def s_rules_pdf():
    close_modals_with_back()
    tap({"text": "^Näytä säännöt$|^Show rules$"})
    wait_for({"tid": "rules-search"}, 20)
    shot("safari-rules-directory")
    tap({"text": "Sääntö 11|Law 11"})
    t0 = time.time()
    state = "unknown"
    while time.time() - t0 < 25:
        state = js(r"""
          if (document.querySelector('[data-testid=rule-viewer-canvas]') && !document.querySelector('[data-testid=rule-viewer-loading]')) return 'rendered';
          if (document.querySelector('[data-testid=rule-viewer-loading]')) return 'loading';
          return 'other';
        """)
        if state == "rendered":
            break
        time.sleep(1)
    time.sleep(1.5)
    shot("safari-rules-pdf")
    return f"PDF viewer state after {time.time() - t0:.0f}s: {state}"


# --------------------------------------------------------------------------
# Home-screen (standalone) route
# --------------------------------------------------------------------------

def h_add_to_home_screen():
    close_modals_with_back()
    D.get(BASE + "/")
    time.sleep(4)
    dismiss_save_password()
    native()
    # iOS 26: the share sheet is behind the "..." (More) button; iOS 18: a Share button in the toolbar.
    try:
        el = native_find(["Share", "Jaa"], types=("XCUIElementTypeButton",), timeout=4)
    except RuntimeError:
        native_tap_el(native_find(["Enemmän", "More", "Sivuvalikko", "Page Menu"], types=("XCUIElementTypeButton",), timeout=6))
        time.sleep(1.5)
        shot("home-more-menu")
        el = native_find(["Share", "Jaa"], types=("XCUIElementTypeButton", "XCUIElementTypeCell", "XCUIElementTypeOther"), timeout=6)
    native_tap_el(el)
    time.sleep(2)
    shot("home-share-sheet")
    q = ("(label CONTAINS[c] 'Koti-valikkoon' OR label CONTAINS[c] 'kotivalikkoon' OR label CONTAINS[c] 'Home Screen')"
         " AND type IN {'XCUIElementTypeButton','XCUIElementTypeCell','XCUIElementTypeStaticText'}")
    el = None
    for i in range(4):
        found = [e for e in D.find_elements(AppiumBy.IOS_PREDICATE, q) if e.is_displayed()]
        if found:
            el = found[0]
            break
        # iOS 26: the action list is below the fold of the share sheet; iOS 18: a long list.
        if dismiss_save_password():
            raise RuntimeError("the save-password alert closed the share sheet")
        size = D.get_window_size()
        D.execute_script("mobile: dragFromToForDuration", {"duration": 0.2, "fromX": size["width"] / 2, "fromY": size["height"] * 0.85,
                                                          "toX": size["width"] / 2, "toY": size["height"] * 0.35})
        time.sleep(1.2)
        shot(f"home-share-sheet-scrolled-{i + 1}")
    if el is None:
        dump_sources("share-sheet")
        raise RuntimeError("no 'Add to Home Screen' action in the share sheet")
    log("add-to-home action:", el.get_attribute("label"))
    # The sheet keeps settling after the drag: wait, look the row up again and click
    # the element itself (a coordinate tap from a stale rect hit "Etsi sivulta").
    time.sleep(1.5)
    found = [e for e in D.find_elements(AppiumBy.IOS_PREDICATE, q) if e.is_displayed()]
    (found[0] if found else el).click()
    time.sleep(2.5)
    shot("home-add-dialog")
    dump_sources("add-dialog")
    native_tap_el(native_find(["Add", "Lisää"], types=("XCUIElementTypeButton",), timeout=8))
    time.sleep(3)
    shot("home-after-add")


def h_launch_from_springboard():
    D.execute_script("mobile: pressButton", {"name": "home"})
    time.sleep(2)
    shot("home-springboard")
    D.execute_script("mobile: activateApp", {"bundleId": "com.apple.springboard"})
    icon = None
    for attempt in range(4):
        native()
        els = [e for e in D.find_elements(AppiumBy.IOS_PREDICATE, "type == 'XCUIElementTypeIcon' AND (label CONTAINS[c] 'MatchOps' OR name CONTAINS[c] 'MatchOps')") if e.is_displayed()]
        if els:
            icon = els[0]
            break
        # A new icon goes to the first free spot, often the next page.
        D.execute_script("mobile: swipe", {"direction": "left"})
        time.sleep(1.5)
    if icon is None:
        raise RuntimeError("MatchOps icon not found on the home screen pages")
    shot("home-springboard-icon")
    native_tap_el(icon)
    time.sleep(8)
    shot("home-app-launched")
    dump_sources("webapp-launched")
    try:
        ctx = D.execute_script("mobile: getContexts", {})
    except Exception as e:  # noqa: BLE001
        ctx = f"error {e}"
    with open(os.path.join(OUT, "webapp-contexts.json"), "w") as f:
        json.dump(ctx, f, indent=1, default=str)
    return f"contexts: {str(ctx)[:300]}"


def wa_tap(labels, timeout=20, types=("XCUIElementTypeButton", "XCUIElementTypeLink", "XCUIElementTypeOther", "XCUIElementTypeStaticText")):
    el = native_find(labels, types=types, timeout=timeout)
    native_tap_el(el)
    time.sleep(1)


def h_webapp_sign_in():
    native()
    wa_tap(["Kirjaudu", "Sign in"], timeout=60)
    time.sleep(1)
    fields = [e for e in D.find_elements(AppiumBy.CLASS_NAME, "XCUIElementTypeTextField") if e.is_displayed()]
    secure = [e for e in D.find_elements(AppiumBy.CLASS_NAME, "XCUIElementTypeSecureTextField") if e.is_displayed()]
    if not fields or not secure:
        raise RuntimeError(f"sign-in fields not found (text {len(fields)}, secure {len(secure)})")
    # XCUIElement.typeText (send_keys) through the real keyboard; check the e-mail value.
    for attempt in (1, 2):
        native_tap_el(fields[0]); fields[0].clear(); fields[0].send_keys(EMAIL)
        if (fields[0].get_attribute("value") or "") == EMAIL:
            break
        log(f"home-screen app: e-mail field mismatch on attempt {attempt}")
    native_tap_el(secure[0]); secure[0].clear(); secure[0].send_keys(PASSWORD)
    hide_keyboard()
    shot("home-webapp-sign-in-form")
    buttons = [e for e in D.find_elements(AppiumBy.IOS_PREDICATE, "type == 'XCUIElementTypeButton' AND (label ==[c] 'Kirjaudu' OR label ==[c] 'Sign in')") if e.is_displayed()]
    native_tap_el(buttons[-1])
    time.sleep(4)
    dismiss_save_password()
    time.sleep(6)
    for labels in (["Ei nyt – siirry kotinäkymään"], ["Selvä"], ["Ei kiitos"]):
        try:
            wa_tap(labels, timeout=3)
        except RuntimeError:
            pass
    shot("home-webapp-start-screen")


def h_webapp_modal():
    native()
    wa_tap(["Asetukset", "Settings"], timeout=15)
    time.sleep(2)
    shot("home-webapp-settings-top")
    D.execute_script("mobile: swipe", {"direction": "up"})
    D.execute_script("mobile: swipe", {"direction": "up"})
    D.execute_script("mobile: swipe", {"direction": "up"})
    time.sleep(1)
    shot("home-webapp-settings-bottom")
    dump_sources("webapp-settings")
    # The X shows only in the home-screen app (no back gesture there).
    try:
        wa_tap(["Valmis", "Done", "Sulje", "Close"], timeout=5, types=("XCUIElementTypeButton",))
        return "closed with the header X"
    except RuntimeError:
        return ("fail", "no close (X) button found in the home-screen app's Settings modal")


def h_webapp_timer_overlay():
    native()
    opened = False
    for labels in (["Avaa ottelu", "Open game"], ["Jatka ottelua", "Resume game"]):
        try:
            wa_tap(labels, timeout=4)
            opened = True
            break
        except RuntimeError:
            pass
    if not opened:
        wa_tap(["Pelit", "Games"], timeout=5)
        wa_tap(["Tallennetut pelit", "Saved games"], timeout=5)
        time.sleep(1)
        shot("home-webapp-saved-games")
        wa_tap(["Vastus FC"], timeout=5)
    time.sleep(3)
    shot("home-webapp-match-view")
    # Timer button in the control capsule: its label is the clock text.
    els = [e for e in D.find_elements(AppiumBy.IOS_PREDICATE, "type == 'XCUIElementTypeButton' AND label CONTAINS ':'") if e.is_displayed()]
    if not els:
        raise RuntimeError("timer button not found")
    native_tap_el(els[-1])
    time.sleep(2)
    shot("home-webapp-timer-overlay")


def h_fallback_standalone():
    """Fallback only: force navigator.standalone in a Safari tab (labelled FALLBACK)."""
    D.execute_script("mobile: activateApp", {"bundleId": "com.apple.mobilesafari"})
    time.sleep(2)
    D.get(BASE + "/")
    time.sleep(5)
    js("Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true }); window.dispatchEvent(new Event('resize'));")
    shot("FALLBACK-standalone-forced-start")


# --------------------------------------------------------------------------

def main():
    global D
    o = XCUITestOptions()
    o.udid = UDID
    o.set_capability("browserName", "Safari")
    o.set_capability("appium:wdaLaunchTimeout", 300000)
    o.set_capability("appium:wdaConnectionTimeout", 600000)
    o.set_capability("appium:newCommandTimeout", 900)
    o.set_capability("appium:safariInitialUrl", BASE + "/")
    o.set_capability("appium:safariIgnoreFraudWarning", True)
    o.set_capability("appium:webviewConnectTimeout", 30000)
    o.set_capability("appium:includeSafariInWebviews", True)
    o.set_capability("appium:showXcodeLog", True)
    # The simulator is already booted by run.sh; no Simulator.app window needed
    # (screenshots and video come from simctl), and boots get more time.
    o.set_capability("appium:isHeadless", True)
    o.set_capability("appium:showSafariConsoleLog", True)
    o.set_capability("appium:simulatorStartupTimeout", 300000)
    if os.environ.get("WDA_DD"):
        o.set_capability("appium:usePrebuiltWDA", True)
        o.set_capability("appium:derivedDataPath", os.environ["WDA_DD"])
    o.set_capability("appium:additionalWebviewBundleIds", ["*"])
    t = time.time()
    D = webdriver.Remote("http://127.0.0.1:4723", options=o)
    log(f"Appium session in {time.time() - t:.0f}s on {DEVICE}")
    try:
        safari = [
            ("start", s_start), ("sign_in", s_sign_in), ("wizard", s_wizard), ("home", s_home),
            ("treenit", s_treenit), ("new_game", s_new_game), ("place_players", s_place_players),
            ("clock_and_goal", s_clock_and_goal), ("finish_poytakirja", s_finish_and_poytakirja),
            ("settings_modal", s_settings), ("backup_download", s_backup_download), ("rules_pdf", s_rules_pdf),
        ]
        for name, fn in safari:
            step(name, fn)
        if step("add_to_home_screen", h_add_to_home_screen):
            if step("launch_from_springboard", h_launch_from_springboard):
                step("webapp_sign_in", h_webapp_sign_in)
                step("webapp_modal", h_webapp_modal)
                step("webapp_timer_overlay", h_webapp_timer_overlay)
        else:
            step("FALLBACK_standalone", h_fallback_standalone)
    finally:
        with open(os.path.join(OUT, "results.json"), "w") as f:
            json.dump({"device": DEVICE, "results": RESULTS}, f, indent=1, ensure_ascii=False)
        try:
            D.quit()
        except Exception:  # noqa: BLE001
            pass
    lines = [f"## {DEVICE}", "", "| Step | Result | Note |", "|---|---|---|"]
    lines += [f"| {r['step']} | {r['status']} | {r['note'].replace('|', '/')} |" for r in RESULTS]
    summary = "\n".join(lines) + "\n"
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
