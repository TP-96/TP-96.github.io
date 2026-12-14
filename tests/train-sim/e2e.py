"""End-to-end checks of train-sim.html in the real game loop: menus, controls, HUD, overlays, persistence, mobile."""
import sys, time, os, io
from PIL import Image
from harness import *
res = []
def check(name, cond, detail=''):
    res.append((bool(cond), name, str(detail)))
os.makedirs('shots', exist_ok=True)
def wait(pg, js, timeout=20):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if pg.evaluate(js): return True
        time.sleep(0.1)
    return False

with sync_playwright() as pw:
    b, pg, errs = open_page(pw, 1300, 820)
    ev = pg.evaluate
    st = lambda f: ev(f"window.__ts.sim.st.{f}")

    # ── menu & persistence ──
    check('start button is ready and the numbers panel shows the EMU', ev("document.getElementById('btn-start').textContent").startswith('Depart') and '216 t' in ev("document.getElementById('train-numbers').textContent"))
    pg.click('[data-train=freight]'); pg.click('[data-rail=wet]'); time.sleep(0.4)
    check('choosing the freight updates the numbers panel', '2964 t' in ev("document.getElementById('train-numbers').textContent") and '494 m' in ev("document.getElementById('train-numbers').textContent"))
    pg.reload(); pg.wait_for_function('window.__ts', timeout=60000); time.sleep(0.5)
    check('train and rail choice persist across reloads', ev("window.__ts.settings.train") == 'freight' and 'active' in ev("document.querySelector('[data-train=freight]').className") and 'active' in ev("document.querySelector('[data-rail=wet]').className"))
    pg.click('[data-train=emu]'); pg.click('[data-rail=dry]'); pg.click('[data-mode=timetable]'); time.sleep(0.3)

    # ── departure ──
    pg.click('#btn-start'); time.sleep(1)
    check('Depart starts the run with the HUD up', ev("window.__ts.phase") == 'run' and 'hidden' not in ev("document.getElementById('hud').className"))
    check('EMU waits at Harbour Street with B3 applied', abs(st('s') - 300) < 1e-9 and st('handle') == -3 and ev("document.getElementById('h-handle').textContent").startswith('B3'))
    time.sleep(1.5)
    check('it stays put on the brake', abs(st('s') - 300) < 1e-9 and st('v') == 0)
    # both rails render in the cab view: along a row near the bottom, count bright (steel) runs between the dark sleepers
    ev("(() => { const s = window.__ts.sim.st; s.s = 1600; })()"); time.sleep(0.6)
    im = Image.open(io.BytesIO(pg.locator('#stage').screenshot())).convert('L'); W, H = im.size
    rails = []
    for y in (int(H * 0.68), int(H * 0.72)):
        br = [im.getpixel((x, y)) > 115 for x in range(int(W * 0.35), int(W * 0.65))]
        rails.append(sum(1 for i in range(1, len(br)) if br[i] and not br[i - 1]))
    check('cab view shows both rails', rails == [2, 2], rails)
    ev("(() => { const s = window.__ts.sim.st; s.s = 300; })()"); time.sleep(0.3)
    check('hint tells a new driver how to start', 'release the brakes' in ev("document.getElementById('hint').textContent"))
    t0 = st('t'); w0 = time.time(); time.sleep(3); rate = (st('t') - t0) / (time.time() - w0)
    check('the simulation clock runs in real time', 0.6 < rate < 1.1, f'{rate:.2f} s of sim per second')
    for _ in range(4): pg.keyboard.press('w'); time.sleep(0.05)
    check('W ×4 notches B3 → B2 → B1 → N → P1', st('handle') == 1, st('handle'))
    pg.click('#lever .notch[data-h="5"]'); time.sleep(0.2)
    check('clicking P5 on the on-screen controller selects full power', st('handle') == 5 and 'on' in ev("document.querySelector('#lever .notch[data-h=\"5\"]').className"))
    wait(pg, "window.__ts.sim.st.v > 3", 30)
    check('the train pulls away and the speedometer follows', st('v') > 3 and abs(int(ev("document.getElementById('h-spd').textContent")) - st('v') * 3.6) < 3, f"{st('v') * 3.6:.1f} km/h")
    check('tractive effort and power are shown', 'kN' in ev("document.getElementById('h-te').textContent") and int(ev("document.getElementById('h-pow').textContent").split()[0].replace('−', '-')) > 100)
    pg.keyboard.press('x'); time.sleep(0.2)
    check('X returns the controller to neutral', st('handle') == 0)
    pg.keyboard.press('s'); time.sleep(0.2)
    check('S takes one brake step', st('handle') == -1)
    pg.keyboard.down('z'); time.sleep(0.3); sand = st('sand'); flag = 'on' in ev("document.getElementById('f-sand').className"); pg.keyboard.up('z'); time.sleep(0.2)
    check('holding Z sands (flag lit), releasing stops', sand and flag and not st('sand'))
    cams = []
    for _ in range(3): pg.keyboard.press('c'); time.sleep(0.4); cams.append(ev("window.__ts.camMode"))
    check('C cycles cab → chase → lineside → cab', cams == ['chase', 'side', 'cab'], cams)
    ts = []
    for _ in range(3): pg.keyboard.press('t'); time.sleep(0.1); ts.append(ev("window.__ts.timeScale"))
    check('T cycles time ×2 → ×4 → ×1', ts == [2, 4, 1], ts)
    pg.keyboard.press('t'); pg.keyboard.press('t'); time.sleep(0.2)
    t0 = st('t'); w0 = time.time(); time.sleep(2); rate4 = (st('t') - t0) / (time.time() - w0)
    check('time ×4 runs the physics four times as fast', rate4 > 2.4, f'{rate4:.2f}×')
    pg.keyboard.press('t'); time.sleep(0.1)
    # planning strip has been drawn
    drawn = ev("(() => { const c = document.getElementById('plan'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })()")
    check('the 4 km planning strip is drawn', drawn > 2000, f'{drawn} px')
    pg.keyboard.press('p'); time.sleep(0.4); p1 = st('s'); time.sleep(1)
    check('P pauses and freezes the train', ev("window.__ts.phase") == 'paused' and st('s') == p1 and 'show' in ev("document.getElementById('ov-pause').className"))
    pg.click('#btn-resume'); time.sleep(0.3)
    check('Resume continues', ev("window.__ts.phase") == 'run')
    pg.keyboard.press('e'); time.sleep(0.2)
    check('E is the emergency brake (counted)', st('handle') == -8 and st('ebUses') == 1)
    pg.locator('#stage').screenshot(path='shots/e2e_emu_departure.png')

    # ── overspeed → protection ──
    ev("(() => { const s = window.__ts.sim.st; s.s = 7450; s.v = 115 / 3.6; s.handle = 0; })()"); time.sleep(0.6)
    check('overspeed in the 95 km/h curve trips the protection brake and the warning', st('tpEB') and ev("document.getElementById('warn').textContent") == 'PROTECTION BRAKE' and 'show' in ev("document.getElementById('warn').className"))
    pg.keyboard.press('w'); time.sleep(0.1)
    check('the driver cannot release a protection brake until stopped', st('handle') == -8)
    wait(pg, "window.__ts.sim.st.v === 0 && !window.__ts.sim.st.tpEB", 40)
    check('protection brake releases after the train stands', not st('tpEB') and st('v') == 0)

    # ── station stop and finish ──
    ev("(() => { const F = window.__ts, s = F.sim.st; s.nextStation = 4; s.s = 12800; s.v = 40 / 3.6; s.handle = 0; s.tpEB = false; })()")
    pg.keyboard.press('o'); time.sleep(0.2)
    check('O engages the autopilot', ev("window.__ts.autoOn") and 'on' in ev("document.getElementById('f-auto').className"))
    pg.keyboard.press('t'); pg.keyboard.press('t')
    wait(pg, "window.__ts.phase === 'finished'", 90)
    check('arriving at Summit Park shows the finish screen with the stop table', ev("window.__ts.phase") == 'finished' and 'Summit Park' in ev("document.getElementById('finish-table').textContent"))
    check('an autopilot run is not scored', ev("document.getElementById('finish-score').textContent") == 'Autopilot' and ev("document.getElementById('log-last').textContent") == 'Unscored')
    pg.locator('#stage').screenshot(path='shots/e2e_finish_auto.png')
    pg.click('#btn-again'); time.sleep(0.8)
    check('Drive Again restarts at Harbour Street', ev("window.__ts.phase") == 'run' and abs(st('s') - 300) < 1e-9 and not ev("window.__ts.autoOn"))
    # a scored arrival: put the train on the mark, stopped, brake applied
    ev("(() => { const s = window.__ts.sim.st; s.nextStation = 4; s.s = 13030.6; s.v = 0; s.handle = -3; })()")
    wait(pg, "window.__ts.phase === 'finished'", 20)
    sc = ev("document.getElementById('finish-score').textContent")
    check('a driven run is scored and logged as a best', sc.endswith('%') and 'show' in ev("document.getElementById('finish-badge').className") and ev("document.getElementById('log-best-emu').textContent") == sc, sc)
    check('stop accuracy appears in the table', '0.6 m' in ev("document.getElementById('finish-table').textContent"))
    pg.locator('#stage').screenshot(path='shots/e2e_finish.png')
    pg.reload(); pg.wait_for_function('window.__ts', timeout=60000); time.sleep(0.5)
    check('best score and run count persist', ev("document.getElementById('log-best-emu').textContent") == sc and int(ev("document.getElementById('log-runs').textContent")) == 2)

    # ── crash flow ──
    pg.click('#btn-start'); time.sleep(0.5)
    ev("(() => { const s = window.__ts.sim.st; s.s = 13000; s.v = 40 / 3.6; s.handle = 0; s.nextStation = 99; })()")
    wait(pg, "window.__ts.phase === 'crashed'", 20)
    check('running into the buffers ends the run with a reason', ev("window.__ts.phase") == 'crashed' and 'buffer stops' in ev("document.getElementById('crash-reason').textContent"), ev("document.getElementById('crash-reason').textContent"))
    pg.locator('#stage').screenshot(path='shots/e2e_crash.png')
    pg.click('#btn-retry'); time.sleep(0.6)
    check('Try Again restarts cleanly', ev("window.__ts.phase") == 'run' and abs(st('s') - 300) < 1e-9 and st('crashed') is None)

    # ── freight ──
    pg.keyboard.press('Escape'); time.sleep(0.3); pg.click('#btn-menu-p'); time.sleep(0.3)
    pg.click('[data-train=freight]'); pg.click('[data-mode=free]'); time.sleep(0.3)
    pg.click('#btn-start'); time.sleep(0.8)
    check('freight starts at the harbour yard with drawbar and brake cylinder gauges', abs(st('s') - 520) < 1e-9 and ev("getComputedStyle(document.getElementById('r-db')).display") != 'none' and ev("document.querySelectorAll('#lever .notch').length") == 17)
    check('free run shows no timetable', ev("document.getElementById('h-sched').textContent") == 'free run')
    ev("(() => { const s = window.__ts.sim.st; s.handle = 8; })()"); time.sleep(4)
    check('diesel power builds up gradually', 0.4 < st('trac') < 0.98 and st('v') > 0, f"{st('trac'):.2f}")
    pg.click('#lever .notch[data-h="-7"]'); time.sleep(1)
    cf, cr = st('cyl[0]'), st('cyl[31]')
    check('head-end brake cylinder fills before the tail', cf > cr, f'head {cf:.2f}, tail {cr:.2f}')
    pg.locator('#stage').screenshot(path='shots/e2e_freight.png')
    ev("(() => { const s = window.__ts.sim.st; s.s = 12235; s.v = 25 / 3.6; s.handle = 0; s.cyl.fill(0); s.hist = [[-1e9, 0]]; })()")
    wait(pg, "window.__ts.phase === 'crashed'", 20)
    check('freight past the yard signal is a SPAD', 'Signal' in ev("document.getElementById('crash-title').textContent"), ev("document.getElementById('crash-reason').textContent"))
    errors = [e for e in errs if '404' not in e]
    check('no JavaScript errors in the whole session', not errors, errors[:3])
    b.close()

    # ── phone ──
    b, pg, errs = open_page(pw, 390, 844, touch=True)
    pg.click('[data-train=emu]'); pg.click('#btn-start'); time.sleep(1)
    vis = pg.evaluate("[getComputedStyle(document.querySelector('.tbtns')).display, getComputedStyle(document.querySelector('.eng')).display]")
    check('phone: touch buttons shown, engineering panel hidden', vis[0] == 'flex' and vis[1] == 'none', vis)
    box = pg.locator('#lever .notch[data-h="3"]').bounding_box()
    pg.touchscreen.tap(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2); time.sleep(0.3)
    check('phone: tapping the controller selects a notch', pg.evaluate("window.__ts.sim.st.handle") == 3)
    box = pg.locator('#t-cam').bounding_box(); pg.touchscreen.tap(box['x'] + 5, box['y'] + 5); time.sleep(0.3)
    check('phone: CAM button switches camera', pg.evaluate("window.__ts.camMode") == 'chase')
    over = pg.evaluate("(() => { const r = ['.spd', '.stopbox', '.ctl', '#plan'].map(q => document.querySelector(q).getBoundingClientRect()); const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; let n = 0; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (hit(r[i], r[j])) n++; return n; })()")
    check('phone: HUD panels do not overlap', over == 0, over)
    pg.locator('#stage').screenshot(path='shots/e2e_mobile.png')
    errors = [e for e in errs if '404' not in e]
    check('phone: no JavaScript errors', not errors, errors[:3])
    b.close()

for ok_, n, d in res: print(('PASS ' if ok_ else 'FAIL ') + n + (('  —  ' + d) if d else ''))
print(f"\n{sum(r[0] for r in res)}/{len(res)} passed")
sys.exit(0 if all(r[0] for r in res) else 1)
