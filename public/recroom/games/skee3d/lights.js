// Skee Ball in 3D: the lamps. Pure state that view.draw reads: no DOM, no clock, no randomness, so
// the same calls and the same dt give the same lights every time (runs under plain node).
// See docs/rec-room/CONTRACT-skee3d.md sections 0 and 6.
//
//   const lights = createLights({ geo });
//   lights.ring('c40');          a ring's trim flashes (and fades) when a ball drops in it
//   lights.marquee('fast');      the bulbs chase: 'idle' (slow), 'fast' (a hit; goes back to idle
//                                after `hold` seconds, default 1.6), 'race' (a 100), 'off'
//   lights.dimRoom(true);        the room dims for the last ball (eases over 0.7 s)
//   lights.show100();            two seconds: both 100 pockets strobe, the marquee races, the rings cascade
//   lights.step(dt);             advance, every frame
//   lights.state                 what the view reads (see below)
//   lights.reset();
//
// state: { t, glow: Float32Array(nRings)  (0 dark .. ~1.4 blazing: trim and throat light, per
//          geo.rings order), marquee: { mode, phase (bulbs travelled, 1 = one bulb pitch of the
//          chase), speed, level (0..1.4) }, dim 0..1, hood 0..1 (a flash of the whole hood),
//          show 0..1 (progress of the 100's show, 0 when not running), showing }

const SHOW_LEN = 2.0;
const IDLE_GLOW = 0.1; // a ring's trim at rest: a faint warm filament
const MODES = { idle: { speed: 2.0, level: 0.55 }, fast: { speed: 11, level: 1.0 }, race: { speed: 26, level: 1.3 }, off: { speed: 0, level: 0 } };

export function createLights({ geo }) {
  const n = geo.rings.length;
  const ids = geo.rings.map((r) => r.id);
  const flash = new Float32Array(n); // age since a hit, seconds (large: none)
  const power = new Float32Array(n); // how hard it was hit
  for (let i = 0; i < n; i++) flash[i] = 99;
  const state = {
    t: 0,
    glow: new Float32Array(n),
    marquee: { mode: 'idle', phase: 0, speed: MODES.idle.speed, level: MODES.idle.level },
    dim: 0,
    hood: 0,
    show: 0,
    showing: false,
  };
  let dimTarget = 0;
  let mode = 'idle';
  let modeLeft = 0; // seconds until a 'fast' hold goes back to idle (0: none)
  let showT = -1;
  let hood = 0;

  function index(id) {
    if (typeof id === 'number') return id >= 0 && id < n ? id : -1;
    if (id && typeof id === 'object') return index(id.id != null ? id.id : id.ring);
    return ids.indexOf(id);
  }

  function ring(id, strength = 1) {
    // 'c100' or the value 100 light both hundred pockets
    if (id === 100 || id === 'c100') {
      ring('c100l', strength);
      ring('c100r', strength);
      return;
    }
    const i = index(id);
    if (i < 0) return;
    flash[i] = 0;
    power[i] = strength;
    hood = Math.max(hood, 0.5 * strength);
    if (showT < 0 && strength > 0.9 && geo.rings[i].value >= 30) marquee('fast', 1.4);
  }

  function marquee(m, hold) {
    if (!MODES[m]) m = 'idle';
    mode = m;
    modeLeft = m === 'idle' || m === 'off' ? 0 : hold == null ? (m === 'fast' ? 1.6 : 0) : hold;
  }

  function dimRoom(on) {
    dimTarget = on ? 1 : 0;
  }

  function show100() {
    showT = 0;
    ring('c100l', 1);
    ring('c100r', 1);
    marquee('race', 0);
    hood = 1;
  }

  /** One ring's blaze at `age` seconds after its hit: a quick flicker that settles into a slow fade. */
  function blaze(age) {
    if (age > 2.6) return 0;
    const flick = age < 0.55 ? 0.8 + 0.2 * Math.cos(age * 38) : 1;
    return Math.exp(-age * 1.9) * flick;
  }

  function step(dt) {
    if (!(dt > 0)) dt = 0;
    state.t += dt;
    // the marquee
    if (modeLeft > 0) {
      modeLeft -= dt;
      if (modeLeft <= 0) {
        modeLeft = 0;
        if (showT < 0) mode = 'idle';
      }
    }
    const m = MODES[mode];
    const mq = state.marquee;
    mq.mode = mode;
    // speed and level ease towards the mode's, so a chase speeds up and slows down, not snaps
    const k = 1 - Math.exp(-dt * 6);
    mq.speed += (m.speed - mq.speed) * k;
    mq.level += (m.level - mq.level) * k;
    mq.phase += mq.speed * dt;
    // the room's dimming
    state.dim += (dimTarget - state.dim) * (1 - Math.exp(-dt * 4.2));
    if (Math.abs(dimTarget - state.dim) < 1e-4) state.dim = dimTarget;
    // the hood's flash
    hood = Math.max(0, hood - dt * 2.4);
    // the 100's show
    let show = 0;
    if (showT >= 0) {
      showT += dt;
      show = Math.min(1, showT / SHOW_LEN);
      if (showT >= SHOW_LEN) {
        showT = -1;
        show = 0;
        if (mode === 'race') marquee('idle');
      }
    }
    state.show = show;
    state.showing = showT >= 0;
    state.hood = showT >= 0 ? Math.max(hood, 0.5 + 0.5 * Math.sin(showT * 40)) : hood;
    // each ring
    for (let i = 0; i < n; i++) {
      flash[i] += dt;
      let g = IDLE_GLOW + power[i] * blaze(flash[i]);
      if (showT >= 0) {
        const t = showT;
        const r = geo.rings[i];
        if (r.value === 100) {
          // the two pockets strobe against each other, ten times a second
          const phase = Math.floor(t * 10 + (r.c[0] > 0 ? 1 : 0)) % 2;
          g = Math.max(g, phase === 0 ? 1.4 : 0.25);
        } else {
          // the rings cascade up the board, one after another, twice
          const at = (i / n) * 0.9;
          const a = (t * 1.6 - at) % 1;
          if (a >= 0) g = Math.max(g, 1.1 * Math.exp(-a * 6));
        }
      }
      state.glow[i] = g;
    }
    return state;
  }

  function reset() {
    for (let i = 0; i < n; i++) { flash[i] = 99; power[i] = 0; state.glow[i] = IDLE_GLOW; }
    mode = 'idle';
    modeLeft = 0;
    showT = -1;
    hood = 0;
    dimTarget = 0;
    state.dim = 0;
    state.show = 0;
    state.showing = false;
    state.hood = 0;
    state.marquee.mode = 'idle';
    state.marquee.speed = MODES.idle.speed;
    state.marquee.level = MODES.idle.level;
    state.marquee.phase = 0;
    state.t = 0;
  }
  reset();

  return { ring, marquee, dimRoom, show100, step, reset, state, ids };
}
