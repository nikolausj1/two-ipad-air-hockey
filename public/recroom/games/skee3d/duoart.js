// Skee Ball in 3D on two iPads: the classic machine's art on the 3D machine (CONTRACT-skee3d.md section 11).
// The classic machine (games/alley/) is painted by its own code, once, at the reference size, and its
// pictures become the 3D machine's textures: the cork lane, the ramp's chevrons, the foul line, the
// yellow rails with their chips and rivets, the coin plate, the lever plate, the NINE BALLS plate, the
// ball return's chute, the board's painted cloth and the score glass with its logo. The 3D machine adds
// what the painting cannot: real light, shadows, the rings' depth, the balls.
//
// The two machines share one map: the duo machine (tuning.js DUO_SHAPE) has the classic's proportions,
// so a classic px is `1 / k` m across (k = classic ball radius / 3D ball radius), and along the lane the
// classic's rows are matched piece by piece: the flat lane to the classic's flat cork, the hop to its
// ramp. The same map puts the coin slot, the dime, the lever and the chute where the classic paints them.
//
// Pure apart from `paintDuoArt` (it makes canvases): the maps import under node.

import { alleyGeometry, TUNING as ALLEY_TUNING } from '../alley/tuning.js';
import { layoutOf, paintMachine, paintBoard, paintNumeral, makeRng } from '../alley/view.js';

/** The classic's board foreshortening (games/alley/view.js TILT): undone to paint the cloth flat. */
const CLASSIC_TILT = 0.62;

/** The classic machine the art is painted from: the reference iPad, the dev gap. */
export const CLASSIC_CFG = Object.freeze({ W: 820, H: 1180, G: 83 });

let classicGeo = null;
/** The classic machine's geometry (games/alley/tuning.js alleyGeometry) at the reference size. */
export function classicGeometry() {
  if (!classicGeo) classicGeo = alleyGeometry(CLASSIC_CFG, ALLEY_TUNING);
  return classicGeo;
}

/**
 * The classic's glass and the back panel under it, down to where its board starts on the glass: the 3D
 * machine's glass face shows these rows (its glass box covers the first `glassFrac` of them).
 */
export function classicPanel() {
  const g = classicGeometry();
  const Lo = layoutOf(g);
  const rows = g.troughY - CLASSIC_TILT * (g.troughY - g.boardY0);
  // the 3D glass has less room above the board than the classic's: the glass keeps its own shape (about
  // half the face, from the duo camera at 820 x 1180) and the panel under it is squeezed
  return { rows, glassRows: Lo.glassH, glassFrac: GLASS_FRAC, panelRows: rows - Lo.glassH };
}

/** The share of the 3D face (glass and back panel) the glass takes, from the top. */
const GLASS_FRAC = 0.47;

/**
 * The map between the 3D machine (metres) and the classic picture (classic px) for `geo`.
 * `x(xm)` and `row(ym)` go to the classic; `xm(px)` and `ym(row)` come back.
 */
export function classicMap(geo) {
  const g = classicGeometry();
  const k = g.r / geo.ballR; // classic px per metre across
  const Y0 = geo.hop.y0;
  const Y1 = geo.hop.y1;
  const rowA = g.L; // the rails' near end (the classic's lane stops a little short of it, at y1)
  const rowB = g.rampBaseY; // where the hop starts
  const rowC = g.lipY; // the lip
  const flat = (rowB - rowA) / Y0; // classic rows per metre on the flat lane (negative: up the picture)
  const ramp = (rowC - rowB) / (Y1 - Y0);
  return {
    g,
    k,
    rowA,
    rowB,
    rowC,
    Y0,
    Y1,
    flat,
    ramp,
    x: (xm) => g.W / 2 + xm * k,
    xm: (px) => (px - g.W / 2) / k,
    row: (ym) => (ym <= Y0 ? rowA + flat * ym : rowB + ramp * (ym - Y0)),
    ym: (row) => (row >= rowB ? (row - rowA) / flat : Y0 + (row - rowB) / ramp),
  };
}

/**
 * Where the classic's coin slot, dime, lever and chute are on the 3D machine, in metres (on the rails'
 * top, `z`), and a geometry in the shape games/alley/arcade.js wants (its own frame: x from the left
 * rail's outer edge, y growing toward the roller, the rail is 0 .. x0), with the map between the two.
 */
export function duoControls(geo) {
  const m = classicMap(geo);
  const g = m.g;
  const z = geo.rails.top;
  const slot = { x: m.xm(g.slot.x), y: m.ym(g.slot.y), w: g.slot.w / m.k, h: g.slot.h / m.k, z };
  const coin = { x: m.xm(g.coin.x), y: m.ym(g.coin.y), r: g.coin.r / m.k, z };
  const lever = { x: m.xm(g.lever.x), y0: m.ym(g.lever.y0), y1: m.ym(g.lever.y1), r: g.lever.r / m.k, z };
  // the arcade's frame: classic px, so its hit sizes are the classic's own
  const ax = (xm) => m.x(xm);
  const ay = (ym) => m.row(ym);
  const arcadeGeo = { x0: g.x0, r: g.r, slot: g.slot, coin: g.coin, lever: g.lever };
  return { slot, coin, lever, arcadeGeo, ax, ay, xm: m.xm, ym: m.ym, map: m };
}

/**
 * The classic's chute, as 3D places: where each waiting ball sits (nearest the roller first) and where a
 * ball let down by the lever starts (the chute's far end).
 */
export function duoRack(geo) {
  const m = classicMap(geo);
  const g = m.g;
  const c = g.chute;
  const x = m.xm(c.x);
  const z = geo.rack[0][2];
  const out = [];
  // nearest the roller first, as far apart on the glass as the classic's (so a little apart on the rail)
  for (let i = 0; i < 9; i++) out.push([x, m.ym(c.y1 - g.r - i * c.step), z]);
  // the trough the balls lie in, and the far end a ball let down by the lever comes from
  return { x, slots: out, top: [x, m.ym(c.y0 + g.r), z], y0: m.ym(c.y1), y1: m.ym(c.y0), halfW: c.w / 2 / m.k };
}

/**
 * Paint the classic's pictures for the 3D machine. `sc` classic px per texture px (2 on an iPad).
 * Returns `{ near, glass, board, glow, layout, maps }`: canvases and where they sit in the classic picture.
 */
export function paintDuoArt(geo, sc = 2) {
  const g = classicGeometry();
  const Lo = layoutOf(g);
  const mk = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  };
  // the near half: the classic's own painting of the whole machine, the rows from the seam to the near end
  const nearRow0 = g.H + g.G;
  const nearRows = g.L - nearRow0;
  const near = mk(g.W * sc, nearRows * sc);
  {
    const c = near.getContext('2d');
    c.scale(sc, sc);
    c.translate(0, -nearRow0);
    paintMachine(c, g, Lo, sc);
  }
  // the score glass and the back panel: the top rows of the same painting, the panel squeezed under the glass
  const P = classicPanel();
  const glassRows = P.glassRows / P.glassFrac;
  const glass = mk(g.W * sc, glassRows * sc);
  {
    const full = mk(g.W * sc, P.rows * sc);
    const c0 = full.getContext('2d');
    c0.scale(sc, sc);
    paintMachine(c0, g, Lo, sc);
    const c = glass.getContext('2d');
    const gh = Math.round(P.glassRows * sc);
    c.drawImage(full, 0, 0, full.width, gh, 0, 0, glass.width, gh);
    c.drawImage(full, 0, gh, full.width, full.height - gh, 0, gh, glass.width, glass.height - gh);
  }
  // what of the glass shines: its bright paint (the lettering, the bezel's highlights) glows a little
  const glow = mk(glass.width / 4, glass.height / 4);
  {
    const c = glow.getContext('2d');
    c.drawImage(glass, 0, 0, glow.width, glow.height);
    const im = c.getImageData(0, 0, glow.width, glow.height);
    const d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255;
      const v = Math.max(0, Math.min(1, (l - 0.45) / 0.4));
      d[i] = d[i + 1] = d[i + 2] = Math.round(255 * v * v * 0.7);
      d[i + 3] = 255;
    }
    c.putImageData(im, 0, 0);
  }
  // the board's cloth, drawn flat (the classic draws it foreshortened by TILT: that is undone here), no rings
  const TILT = CLASSIC_TILT;
  const bw = g.bx1 - g.bx0;
  const bh = g.boardY1 - g.boardY0;
  const board = mk(bw * sc, bh * sc);
  {
    const c = board.getContext('2d');
    c.scale(sc, sc);
    c.translate(-g.bx0, -g.boardY0);
    c.save();
    c.scale(1, 1 / TILT);
    c.translate(0, -g.troughY * (1 - TILT));
    paintBoard(c, g, Lo, makeRng(2468), sc);
    c.restore();
    // the classic's open trough along the near edge is the 3D board's own near strip: carry the cloth on
    const strip = 0.6 * g.r;
    c.drawImage(board, 0, (g.troughY - strip - g.boardY0) * sc, bw * sc, strip * sc, g.bx0, g.troughY, bw, g.boardY1 - g.troughY);
    // the lamp under the glass lights the 3D board warm and bright: the paint is taken a little down and
    // cooler, so the board on the glass is the classic's grey green (measured side by side, SK)
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = 'rgb(200,220,236)';
    c.fillRect(0, 0, board.width, board.height);
    c.globalCompositeOperation = 'source-over';
  }
  return {
    near,
    glass,
    glow,
    board,
    layout: Lo,
    nearRow0,
    nearRows,
    glassRows,
  };
}

/** Uniforms for the shaders: where the near texture, the board texture and the glass's windows sit. */
export function duoArtMaps(geo) {
  const m = classicMap(geo);
  const g = m.g;
  const Lo = layoutOf(g);
  const nearRow0 = g.H + g.G;
  const nearRows = g.L - nearRow0;
  const bw = g.bx1 - g.bx0;
  const bh = g.boardY1 - g.boardY0;
  const P = classicPanel();
  const gh = P.glassRows / P.glassFrac; // the face's rows, in the glass's own px
  const win = (b) => [(b.cx - b.w / 2) / g.W, (b.cy - b.h / 2) / gh, (b.cx + b.w / 2) / g.W, (b.cy + b.h / 2) / gh];
  return {
    // near: uv.x = x * nearX[0] + nearX[1]; row by the piecewise map; uv.y = (row - row0) / rows
    nearX: [m.k / g.W, 0.5],
    nearA: [m.rowA, m.rowB, m.rowC, m.Y0],
    nearB: [m.Y1, nearRow0, nearRows, 0],
    // board: uv.x = u * a + b, uv.y = v * c + d
    board: [1 / geo.board.width, 0.5, -1 / geo.board.length, 1], // the classic's cloth, stretched to the board
    score: win(Lo.score),
    played: win(Lo.played),
  };
}

/** The rows of the number texture, as machine.js NUM_ROWS: 10 20 30 40 50 100. */
const NUM_ROWS = [10, 20, 30, 40, 50, 100];

/**
 * The ring numbers in the classic's own lettering (alley/view.js paintNumeral: its bold numeral face and its ink),
 * as the 3D machine's number texture: six rows of 512 x 296, white on black as a mask (R). The classic letters
 * dark ink on its cream; it is painted here on white and turned over.
 */
export function paintDuoNumbers() {
  const w = 512;
  const rh = 296;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = rh * NUM_ROWS.length;
  const c = cv.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, cv.width, cv.height);
  NUM_ROWS.forEach((n, i) => {
    const s = String(n);
    paintNumeral(c, null, s, w / 2, i * rh + rh * 0.52, s.length === 3 ? 196 : 218, w * 0.86);
  });
  const im = c.getImageData(0, 0, cv.width, cv.height);
  const d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] + d[i + 1] + d[i + 2]) / 765;
    const v = Math.round(255 * Math.max(0, Math.min(1, (1 - l) * 1.25)));
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  c.putImageData(im, 0, 0);
  return cv;
}
