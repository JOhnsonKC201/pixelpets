// A pounce must always come to an end.
//
// `pouncing` is cleared in one place: the landing, inside the hunt branch of draw().
// That branch only runs while `hunting`, and `hunting` ran on the 1.4s hunt window, so a
// leap that launched in the last POUNCE_MS of the window never landed. The flag then
// stayed on for good, and everything that waits for a settled pet waited forever:
//   - floorIdle() stayed false, so repinFloor() ignored every resize and display change
//   - a cursor lunge at the cat no longer startled it
//   - the next hunt resolved the stale leap on its first frame, so the cat jumped
//     straight back to the old pounce spot from wherever it had walked since (574px in
//     one frame after "Go home", measured)
// A fast flick that stops about 520-610px from the cat is enough to get there with
// hunting on, which is the default.
//
// These drive the real renderer through scripts/overlay-vm.js in 16ms frames with the
// idle roll held off. performance.now() is pinned in the vm; clock() moves it where a
// test needs the settings actions or floorIdle() to see the frame time.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { loadOverlay } = require('../scripts/overlay-vm.js');

const STEP = 16;
const CFG = { species: 'cat', soundOn: false, butterflyOn: false, followCursor: true, floorLock: true, roamOn: false, moodOn: true, huntOn: true };

// The harness stubs addEventListener, which leaves the mousedown that grabs the pet out
// of reach. Catch the window listeners on their way in instead: overlay-vm.js builds its
// sandbox with vm.createContext, so wrap that for this one load and put it back after.
function loadHunter(cfg = CFG) {
  const listeners = {};
  const createContext = vm.createContext;
  vm.createContext = (sandbox, ...rest) => {
    sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
    return createContext.call(vm, sandbox, ...rest);
  };
  let h;
  try { h = loadOverlay(); } finally { vm.createContext = createContext; }
  h.ipc('onConfig', cfg);
  h.fire = (type, e) => { for (const fn of listeners[type] || []) fn(e); };
  return h;
}

const frame = (h, t) => h.run(`nextIdleAt = 1e12; draw(${t})`);
// Move the pointer without the pet seeing it move. A bare assignment reads as a jump of
// hundreds of px in one frame, which is a startle or a fresh hunt.
const place = (h, x, y) => h.run(`cursor.x = prevCursor.x = ${x}; cursor.y = prevCursor.y = ${y}; velEMA = 0`);
const clock = (h, t) => h.run(`performance.now = () => ${t}`);
const at = (h) => h.run('({ x: pos.x, y: pos.y })');
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Play `ms` of frames after t, calling each(i) before frame i. Returns the new time and
// the furthest the pet moved in any single frame.
function run(h, t, ms, each) {
  let biggest = 0;
  for (let i = 0; i < Math.round(ms / STEP); i++) {
    t += STEP;
    if (each) each(i);
    const a = at(h);
    frame(h, t);
    biggest = Math.max(biggest, gap(a, at(h)));
  }
  return { t, biggest };
}

// A real cursor hunt whose leap launches with at most `left` ms of the window to go.
// A fast flick that stops 900px to the cat's left starts the hunt and the cat stalks
// after it. Once the window is down to `left`, the pointer drifts in to just inside
// pouncing range (slowly, so it is not a new flick) and the next frame launches the
// leap through the hunt branch itself.
function leap(h, left) {
  let t = 1000;
  const p = at(h);
  let cx = p.x - 1200;
  place(h, cx, p.y);
  for (let i = 0; i < 10; i++) { t += STEP; cx += 30; h.run(`cursor.x = ${cx}`); frame(h, t); }
  const until = h.run('huntUntil');
  assert.ok(until > t, 'precondition: the flick should start a hunt');
  while (until - (t + STEP) > left) { t += STEP; frame(h, t); }
  assert.strictEqual(h.run('pouncing'), false, 'precondition: the stalk should still be out of pouncing range');
  const c = at(h);
  place(h, c.x - 30, c.y);
  t += STEP; frame(h, t);
  assert.strictEqual(h.run('pouncing'), true, 'precondition: a pointer in range should launch the leap');
  assert.ok(until - t > 0 && until - t <= left, `precondition: the leap should launch with ${left}ms or less of the window left, had ${until - t}ms`);
  return { t, until, target: h.run('({ x: pounceTarget.x, y: pounceTarget.y })') };
}

test('a leap that launches as the hunt window runs out still lands', () => {
  const h = loadHunter();
  const leapMs = h.run('POUNCE_MS');
  const { t: t0, until, target } = leap(h, 120);
  assert.ok(t0 + leapMs > until, 'precondition: the window should close mid-leap');
  const { t } = run(h, t0, leapMs + 400);
  assert.strictEqual(h.run('pouncing'), false, 'the leap never landed: `pouncing` is stuck on');
  assert.ok(gap(at(h), target) < 0.5, `the cat should land where it aimed, it is ${gap(at(h), target).toFixed(1)}px short`);
  clock(h, t);
  assert.strictEqual(h.run('floorIdle()'), true, 'a landed cat is settled, so a resize or display change can re-pin it to the floor');
});

test('a cursor lunge still startles the cat after a leap the window cut short', () => {
  const h = loadHunter();
  let { t } = leap(h, 120);
  ({ t } = run(h, t, 1000));                     // the leap and the startle cooldown are long over
  const p = at(h);
  place(h, p.x - 360, p.y - 40);
  ({ t } = run(h, t, 3 * STEP));
  h.run(`cursor.x = ${p.x + 10}; cursor.y = ${p.y - 30}`);   // a jump onto the cat, far past STARTLE_JUMP
  ({ t } = run(h, t, 4 * STEP));                 // a calm cat draws at ~20fps, so give it a drawn frame
  assert.ok(h.run(`startleT0 >= 0 && ${t} < startleUntil`), 'the lunge should make the cat flinch');
});

test('the next hunt stalks; it never jumps back to where the cut-short leap was aimed', () => {
  const h = loadHunter();
  const reach = h.run('POUNCE_RANGE');
  let { t, target } = leap(h, 120);
  ({ t } = run(h, t, 600));
  place(h, 100, 100);                            // the pointer goes off to Settings
  ({ t } = run(h, t, 40 * STEP));
  clock(h, t);
  h.ipc('onAction', 'home');
  ({ t } = run(h, t, 2000));
  const home = at(h);
  assert.ok(gap(home, target) > 300, `precondition: Go home should walk the cat away from the pounce spot, it is ${gap(home, target).toFixed(0)}px off`);
  let cx = home.x - 900, hunted = 0;
  place(h, cx, home.y);
  const { biggest } = run(h, t, 1000, (i) => {
    hunted = Math.max(hunted, h.run('huntUntil'));
    if (i < 6) { cx += 30; h.run(`cursor.x = ${cx}`); }
  });
  assert.ok(hunted > t, 'precondition: the second flick should start a hunt');
  assert.ok(biggest <= reach, `the cat moved ${biggest.toFixed(0)}px in one frame; a hunt stalks a few px a frame and leaps at most POUNCE_RANGE (${reach})`);
});

test('grabbing the cat mid-leap still calls the pounce off', () => {
  const h = loadHunter();
  let { t } = leap(h, 800);
  t += STEP; frame(h, t);                        // in the air
  const p = at(h);
  h.fire('mousedown', { button: 0, clientX: p.x, clientY: p.y - 40 });
  assert.strictEqual(h.run('pouncing'), false, 'mousedown should call the leap off');
  let cx = p.x;
  ({ t } = run(h, t, 10 * STEP, () => { cx -= 25; h.run(`cursor.x = ${cx}`); }));   // drag it left
  h.fire('mouseup', { clientX: cx, clientY: p.y - 40 });
  const dropped = at(h);
  run(h, t, 1000);
  assert.strictEqual(h.run('pouncing'), false, 'the pounce came back after the drop');
  assert.ok(Math.abs(h.run('pos.x') - dropped.x) < 1, `the cat should stay where it was put down (${dropped.x}), it is at ${h.run('pos.x')}`);
});

test('Go home mid-leap stands the pounce down and the cat walks home', () => {
  const h = loadHunter();
  let { t } = leap(h, 800);
  t += STEP; frame(h, t);                        // in the air
  place(h, 100, 100);                            // the pointer is over in Settings
  clock(h, t);
  h.ipc('onAction', 'home');
  run(h, t, 2400);
  assert.strictEqual(h.run('pouncing'), false, 'the pounce outlived the hunt that Go home stood down');
  const x = h.run('pos.x'), home = h.run('homeX()');
  assert.ok(Math.abs(x - home) < 2, `the cat should be home at ${home}, it is at ${x.toFixed(0)}`);
});

test('an agent error mid-leap calls the pounce off, the way a cursor startle does', () => {
  const h = loadHunter();
  let { t } = leap(h, 800);
  t += STEP; frame(h, t);                        // in the air
  h.ipc('onAgent', 'error');
  t += STEP; frame(h, t);
  assert.ok(h.run(`startleT0 >= 0 && ${t} < startleUntil`), 'precondition: the error should make the cat flinch');
  assert.strictEqual(h.run('pouncing'), false, 'the flinch should call the leap off');
  const p = at(h);
  const { biggest } = run(h, t, 1500);           // the flinch plays out and ends
  assert.ok(biggest < 1 && gap(p, at(h)) < 1, `the cat moved ${biggest.toFixed(0)}px in one frame after the flinch, finishing a leap it had abandoned`);
});

// The butterfly hunt runs on the same window, with a wind-up coil before the leap.
// Arm it the way tests/butterfly-play.test.js does: the bug overhead, the hunt aimed at
// it, the coil started by hand.
function bugHunter() {
  const h = loadHunter({ species: 'cat', soundOn: false, butterflyOn: true, followCursor: true, floorLock: true, roamOn: false, moodOn: false });
  h.run('startBflyVisit(1000); lastCursorMove = -99999;');
  assert.ok(h.run('bfOn'), 'precondition: the visit should have started');
  return h;
}
function armCoil(h, t, windowMs) {
  h.run(`bfMode = 'dive'; bfX = pos.x + 40; bfY = pos.y - POUNCE_REACH;
    huntUntil = ${t} + ${windowMs}; huntTarget = { x: bfX, y: bfY }; windingUp = true; windupT0 = ${t}; pounceFrom = { x: pos.x, y: pos.y };`);
}

test('a butterfly leap the window cuts short lands too', () => {
  const h = bugHunter();
  const coilMs = h.run('POUNCE_WINDUP_MS'), leapMs = h.run('POUNCE_MS');
  const t0 = 1060;
  armCoil(h, t0, coilMs + 100);                  // the window closes 100ms into the leap
  let sprang = false;
  run(h, t0, coilMs + leapMs + 600, () => { if (h.run('pouncing')) sprang = true; });
  assert.ok(sprang, 'precondition: the coil should spring into a leap');
  assert.strictEqual(h.run('pouncing'), false, 'the butterfly leap never landed');
  assert.strictEqual(h.run('huntTarget'), null, 'the landing should let go of the bug as a target');
});

test('a wind-up the window cuts short is still dropped without a leap', () => {
  const h = bugHunter();
  const coilMs = h.run('POUNCE_WINDUP_MS');
  const t0 = 1060;
  armCoil(h, t0, coilMs - 100);                  // the window closes before the coil springs
  let sprang = false;
  run(h, t0, coilMs + 200, () => { if (h.run('pouncing')) sprang = true; });
  assert.strictEqual(sprang, false, 'a coil the window ran out on should not spring');
  assert.strictEqual(h.run('windingUp'), false, 'the stale coil should be dropped');
});
