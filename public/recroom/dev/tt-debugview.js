// A stand-in for Ping Pong's view (games/tabletennis/view.js) on a plain 2D canvas: the table's outline, the
// net, the ball and its shadow, the paddles and the score, with the same createView methods. For testing the
// runner without WebGL: dev/tabletennis.html?debugview=1. Cameras are its own, not the real view's.

import { COURT } from '../games/tabletennis/court.js';

const COL = { host: '#d83a2c', guest: '#2f6fe0' };
const BG = ['#1b2027', '#3a2516', '#120a26'];
const TABLE = ['#1f5fb8', '#1f6b43', '#2a1a55'];

export function createView(stage, o = {}) {
  const role = o.role || 'solo';
  const pov = role === 'solo' ? o.pov || 'host' : role;
  const sgn = pov === 'guest' ? 1 : -1; // world to the player's own right and forward
  let viewI = o.view ? 1 : 0;
  let look = o.look | 0;
  let gap = o.gapPx || 0;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;';
  stage.append(canvas);
  const c = canvas.getContext('2d');
  let W = 1;
  let H = 1;
  let s = 1; // Above: px per metre
  let netY = 0;
  const marks = [];
  let layout = null; // a new object whenever the maps change, as in the real view

  function resize() {
    W = stage.clientWidth || window.innerWidth;
    H = stage.clientHeight || window.innerHeight;
    const d = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * d);
    canvas.height = Math.round(H * d);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    c.setTransform(d, 0, 0, d, 0, 0);
    const duo = role !== 'solo';
    s = Math.min((W * 0.86) / COURT.W, duo ? (H + gap / 2) / (COURT.L / 2 + 0.62) : H / (COURT.L + 0.84));
    netY = duo ? -gap / 2 : H / 2;
    layout = { view: viewI };
  }
  resize();

  // Behind: an eye at (0, -E, Z) looking level; a point's depth is its distance along Y.
  const E = 3.7;
  const Z = 1.9;
  const focal = () => Math.min(W * 1.25, H * 1.1);
  const horizon = () => H * 0.1;
  const px = (X, Y, z) => {
    if (viewI === 0) return [W / 2 + X * s, netY - Y * s, s];
    const d = Math.max(0.3, Y + E);
    const f = focal() / d;
    return [W / 2 + X * f, horizon() + (Z - z) * f, f];
  };
  const at = (p) => px(p.x * sgn, p.y * sgn, p.z || 0);
  const line = (pts, stroke, w, fill) => {
    c.beginPath();
    pts.forEach(([X, Y, z], i) => {
      const [x, y] = px(X, Y, z);
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    });
    if (fill) {
      c.closePath();
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = w;
      c.stroke();
    }
  };
  const dot = (x, y, r, fill) => {
    c.beginPath();
    c.arc(x, y, Math.max(1, r), 0, 7);
    c.fillStyle = fill;
    c.fill();
  };

  return {
    canvas,
    ready: true,
    get layout() {
      return layout;
    },
    resize,
    setView(i) {
      viewI = i ? 1 : 0;
      layout = { view: viewI };
    },
    setLook(i) {
      look = i | 0;
    },
    setGap(g) {
      gap = g;
      resize();
    },
    event(ev) {
      if (ev.k === 'bounce') marks.push({ x: ev.x, y: ev.y, t: performance.now() });
      if (marks.length > 6) marks.shift();
    },
    toScreen(x, y, z = 0) {
      const p = px(x * sgn, y * sgn, z);
      return { x: p[0], y: p[1] };
    },
    toWorld(sx, sy) {
      if (viewI === 0) return { x: ((sx - W / 2) / s) * sgn, y: ((netY - sy) / s) * sgn };
      const f = (sy - horizon()) / (Z - 0.15);
      if (f <= focal() / 12) return null;
      return { x: ((sx - W / 2) / f) * sgn, y: (focal() / f - E) * sgn };
    },
    draw(st, now) {
      const hx = COURT.W / 2;
      const hy = COURT.L / 2;
      c.fillStyle = BG[look];
      c.fillRect(0, 0, W, H);
      line([[-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0]], '#fff', 3, TABLE[look]);
      line([[0, -hy, 0], [0, hy, 0]], 'rgba(255,255,255,0.5)', 1);
      for (const m of marks) {
        const k = 1 - (now - m.t) / 400;
        if (k > 0) dot(...at(m).slice(0, 2), 16 * (1.4 - k), `rgba(255,255,255,${0.4 * k})`);
      }
      const nx = hx + COURT.NET_OVER;
      const net = () => line([[-nx, 0, 0], [nx, 0, 0], [nx, 0, COURT.NET_H], [-nx, 0, COURT.NET_H]], '#fff', 2, 'rgba(255,255,255,0.18)');
      const b = st.ball;
      const far = b.y * sgn > 0;
      const ball = () => {
        const g = at({ x: b.x, y: b.y, z: Math.abs(b.x) < hx && Math.abs(b.y) < hy && b.z > 0 ? 0 : -COURT.H });
        dot(g[0] + (viewI ? 0 : b.z * 60), g[1] + (viewI ? 0 : b.z * 60), COURT.BALL_R * g[2], 'rgba(0,0,0,0.5)');
        const p = at(b);
        dot(p[0], p[1], COURT.BALL_R * p[2] * (viewI ? 1 : 1 + Math.max(0, b.z) * 0.6), '#fff8e0');
      };
      if (!far) net();
      else ball();
      for (const side of ['guest', 'host']) {
        const p = st.paddles[side];
        const q = at(p);
        dot(q[0], q[1], COURT.PADDLE_R * q[2], COL[side]);
      }
      if (far) net();
      else ball();
      const own = pov === 'host' ? 0 : 1;
      c.fillStyle = '#fff';
      c.font = '700 40px system-ui, sans-serif';
      c.textAlign = 'left';
      c.fillText(`${st.score[own]} : ${st.score[1 - own]}`, 24, H - 28);
      if (role === 'solo' && viewI === 0) {
        c.save();
        c.translate(W - 24, 28);
        c.rotate(Math.PI);
        c.fillText(`${st.score[1 - own]} : ${st.score[own]}`, 0, 0);
        c.restore();
      }
      return true;
    },
    destroy() {
      canvas.remove();
    },
  };
}
