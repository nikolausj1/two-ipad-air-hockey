# Rec Room: the miniatures kit (CONTRACT-minis)

Six small real-time 3D models, one per game, for the "choose a game" page: a miniature of each
game that can turn slowly, float, or play a few seconds of its game on a loop with no room around
it. Written 2026-12-16 for round two of the games-page concepts (`public/recroom/dev/concepts-2/`).
It is review material: nothing in the game uses it yet. If a concept is chosen, this kit moves
into the real page.

Hand-written WebGL2, no libraries, no build step, plain ES modules. Use `public/recroom/gl/kit.js`
for the context, programs, meshes, textures, the shadow target, mat4 and the geometry builders.

## 1. Files and owners

Everything lives in `public/recroom/dev/concepts-2/minis/`.

| File | Owner | What |
| --- | --- | --- |
| `core.js` | worker CORE | the renderer and the page-facing API (section 3, 4) |
| `test.html`, `test.js` | worker CORE | a viewer for every model, light and mode (section 6) |
| `models/alley.js` | worker ARCADE | Skee Ball machine |
| `models/hoops.js` | worker ARCADE | Pop-A-Shot cabinet |
| `models/cornhole.js` | worker YARD | cornhole board and bags |
| `models/shuffleboard.js` | worker YARD | bar shuffleboard table and pucks |
| `models/bowling.js` | worker PUB | pin deck, ten pins, ball |
| `models/darts.js` | worker PUB | dartboard in its cabinet, darts |

Nobody edits a file they do not own, and nobody edits anything outside this folder (the games'
own files are read-only: import from them, never change them). A model that needs something from
core that this contract does not give asks the lead; it does not patch `core.js`.

The game ids are, in page order: `shuffleboard`, `darts`, `bowling`, `cornhole`, `alley`, `hoops`.
The names "Skee Ball" and "Pop-A-Shot" stay in `games/alley/name.js` and `games/hoops/name.js`;
the kit never writes them. No real company's logo, on any model.

## 2. A model (what `models/<id>.js` exports)

```js
export function build() { return model; }   // synchronous, pure data, no WebGL calls
```

A model file may import the games' own builders and palettes (`../../../../games/...`) and
`../../../../gl/kit.js` (geometry builders, `canvas2d`, noise, `mat4`). It paints its textures on
2D canvases. It never touches a WebGL context: core does all drawing. This keeps a model testable
in Node except for its canvases (guard `document` so `build({ noTextures: true })` works in Node
and returns the same geometry with `map: null`).

**Model space.** Right-handed, **Y up**, metres. The model stands on the floor `y = 0`, centred on
`x = 0, z = 0`. The end a player stands at faces **+Z**; the far end (the target, the pins, the
board) is toward **−Z**. (The games use z up and y forward: convert when you import their meshes,
and keep triangle winding counter-clockwise seen from outside.)

```js
model = {
  id: 'alley',
  bounds: { min: [x, y, z], max: [x, y, z] },   // of everything, at any time in the loop
  frames: {
    // where a camera should look. yaw is measured around Y from +Z toward +X; pitch is the
    // camera's height angle above the horizon. radius is the sphere the camera must keep in view.
    whole: { target: [x, y, z], radius, yaw, pitch },   // the whole object, its best three-quarter angle
    play:  { target: [x, y, z], radius, yaw, pitch },   // closer: where the loop of play happens
  },
  materials: { name: material, ... },
  parts: [ part, ... ],
  loop: 4.0,            // seconds: pose() repeats with this period
  rest: 1.6,            // the loop time that makes the best still picture
  pose(t, out) {},      // place the moving parts for loop time t in [0, loop)
};
```

**material**

| Field | Default | Meaning |
| --- | --- | --- |
| `color` | `[1, 1, 1]` | sRGB 0..1, multiplied with `map` |
| `map` | `null` | a 2D canvas, sRGB, at most 1024 px on a side; its alpha is used when `cutout` or `blend` |
| `repeat` | `false` | texture wraps |
| `rough` | `0.6` | 0.04 (mirror) to 1 (chalk) |
| `metal` | `0` | 0 or 1 (chrome, brass, steel) |
| `coat` | `0` | 0..1 clear lacquer over the base (lane finish, enamel, a bowling ball) |
| `emissive` | `null` | `[r, g, b]` linear light the surface gives off (LED digits, bulbs, a lamp shade) |
| `emissiveMap` | `null` | a canvas that masks `emissive` |
| `cutout` | `false` | alpha test at 0.5 (netting, a flight's edge) |
| `blend` | `false` | drawn after the solids with alpha, no depth write (glass, a net); `opacity` 0..1 scales it |
| `twoSided` | `false` | no back-face culling, normal flipped on back faces |
| `shadow` | `true` | casts a shadow |

**part**

```js
{ geometry: { position, normal, uv, index }, material: 'name', node: 'name' | undefined, dynamic: false }
```

`geometry` is what `gl/kit.js` builders return (Float32Array position/normal/uv, Uint16Array or
Uint32Array index). Two parts that share the same geometry object share one GL mesh (ten pins: one
geometry, ten parts, ten nodes). A part with no `node` never moves; merge all static geometry of
one material into one part. A `dynamic` part's `geometry.position` / `normal` may be rewritten in
`pose` (then call `out.touch(part)`); use it sparingly (a net, a sagging bag).

**pose(t, out)** is called before every frame the loop runs, and once with `t = rest` for a still.

- `out.node(name)` returns that node's `Float32Array(16)` (column-major, model space, identity at
  first). Write the transform in place. A node hidden this frame: scale it to 0.
- `out.glow(materialName, k)` multiplies that material's `emissive` this frame (a ring light
  flashing, a score digit lit). Default 1.
- `out.touch(part)` marks a dynamic part's buffers as changed.

`pose` must not allocate per call (reuse scratch arrays), must be a pure function of `t`, and
must **wrap without a visible jump**: where a piece has to return to its start (a thrown ball, a
fallen pin), bring it back with a quick shrink to nothing and a pop back at the start (about
0.25 s each), or roll it out of sight; never teleport a visible piece.

**Budgets, per model:** at most 60 000 triangles, 40 parts' worth of draw calls, 3 textures of
1024 px (more if smaller), `build()` under 300 ms on a laptop. No allocations in `pose`.

**What each model shows** (true to the game's default look; read the game's own art first):

| id | The object | The loop of play (`frames.play`) |
| --- | --- | --- |
| `shuffleboard` | A bar shuffleboard table, shortened so it reads as an icon (about 2.7 m long, 0.55 m wide, 0.8 m high): lacquered honey maple playfield, dark walnut cradle and legs, brass trim, green felt gutter, lines 1 / 2 / 3 at the far end, chrome pucks with ivory and obsidian caps (`games/shuffleboard/theme.js`). | An ivory puck glides down from the near end, slows, clicks an obsidian puck sitting near the 3 line, and both settle. |
| `darts` | The Pub look (`games/darts/theme.js` look 0): bristle board, nickel wire spider, wire numerals, in a worn oak cabinet with the doors folded back and a small brass lamp over it (emissive shade). | Three steel-tip darts fly in one after another and stick near the treble 20 with a shudder; then they are pulled. |
| `bowling` | The Fifties look (`games/bowling/theme.js` look 0): the last 3 m or so of a maple lane with its gutters and kickbacks, the pin deck, ten white pins with two red neck stripes (lathe them from `games/bowling/pin3d.js` `PIN_PROFILE`), a glossy ball with three holes. | The ball rolls in on a hook, hits the pocket, the pins fly and tumble (canned, believable), then stand again. |
| `cornhole` | One real board (`games/cornhole/board.js` `boardGeometry`, `paintDeck`, look 0) on the ground with red and blue bags (`games/cornhole/bagmesh.js`), two or three resting on and beside it. | A bag arcs in, lands flat on the deck, slides up and drops through the hole. |
| `alley` | The Skee Ball machine of the 3D game (`games/skee3d/machine.js` `buildMachine` and its paint functions, `games/skee3d/tuning.js` geometry, `theme.js`): yellow rails, red cork runway and hop, cream rings on the sage board, the marquee glass with pink digits, wooden balls in the return. | A ball rolls up the runway, hops, lands in the 40 or 50 ring and drops; that ring's light flashes. |
| `hoops` | The red Pop-A-Shot cabinet (`games/hoops/machine.js` `buildMachine`, `paintBoard`, `paintSign`, `sphere`, `ballart.js`, `theme.js` TEAMS[0]): ramp, backboard, orange rim, white net, red LED digits, the padded rail, a few balls in the tray. | A ball arcs from the rail, drops through the rim, the net kicks, the ball rolls back down the ramp; the score digits blink. |

## 3. The page-facing API (`core.js`)

```js
import { createMinis, GAMES } from './minis/core.js';

const minis = createMinis({ maxDpr: 2, motion: 'auto' });   // null when there is no WebGL2
await minis.load();                    // or load(['alley', 'hoops']): builds and uploads, one model per frame
const v = minis.view(canvas, { game: 'alley', mode: 'float' });
```

- `GAMES`: the six ids in page order.
- `createMinis(opts)`: one hidden WebGL2 context for the whole page. `maxDpr` caps the pixel ratio
  (default 2). `motion`: `'auto'` (default) shows stills when the system asks for reduced motion;
  `'always'` animates regardless; `'never'` always stills. Returns `null` if WebGL2 cannot be made;
  the page then shows its own fallback.
- `minis.load(ids?)` → Promise. `minis.ready(id)` → boolean. `minis.model(id)` → the model (after load).
- `minis.view(canvas, opts)` → view. `canvas` is the page's own `<canvas>`, sized by CSS; core sets
  its backing size (CSS box × pixel ratio, kept in step with a ResizeObserver), draws with a
  transparent background, and only draws while the canvas is on screen and the page is visible.
- `minis.stage(canvas, opts)` → stage (several models in one picture, section 3.2).
- `minis.pause()`, `minis.resume()`, `minis.dispose()`.
- `minis.stats` → `{ fps, ms, views, calls, tris }` for the last second.
- A lost context is restored quietly (rebuild and carry on).

### 3.1 A view (one model)

Options (all may be changed later with `v.set({...})`):

| Option | Default | Meaning |
| --- | --- | --- |
| `game` | required | a game id |
| `mode` | `'float'` | a preset for the fields below: `'float'` = whole frame, rocking about its best angle, bobbing, loop stopped at `rest`; `'play'` = play frame, loop running, a slow sway instead of a turn; `'still'` = whole frame, nothing moves |
| `frame` | by mode | `'whole'` or `'play'` |
| `playing` | by mode | run the loop of play |
| `at` | `model.rest` | loop time shown when not playing |
| `spin` | by mode (0.45) | radians per second around Y; 0 for none. With `sway` set it is the swing's angular rate instead |
| `sway` | by mode | swing ± this many radians about the frame's angle instead of a full turn (float: 0.55, play: 0.22). `sway: 0` with a `spin` gives a full turn, which shows the models' plain backs |
| `bob` | by mode | float up and down by this fraction of the radius (float: 0.03) |
| `yaw`, `pitch` | 0 | added to the frame's angles |
| `zoom` | 1 | 1 fits the frame's sphere in the canvas with a small margin |
| `fov` | 26 | vertical field of view, degrees (small: a product-shot lens) |
| `light` | `'studio'` | `'studio'` (neutral softboxes), `'warm'` (tungsten bar), `'arcade'` (dark, magenta and cyan rims), `'dusk'` (low orange sun, blue sky), or a custom light object (section 4) |
| `floor` | `'shadow'` | `'shadow'`: a soft shadow on an invisible floor; `'none'` |
| `exposure` | 1 | |
| `phase` | 0 | seconds added to this view's clock, so six views do not move in step |
| `speed` | 1 | a multiplier on this view's loop-of-play clock (0.35 = slow motion); changing it never makes the loop jump |
| `drag` | `false` | a finger on the canvas turns the model (horizontal) and tilts it a little (vertical); it eases back to its own motion when let go |

`v.set(opts)`, `v.pause()`, `v.resume()`, `v.redraw()`, `v.dispose()`. `v.canvas`.
Changing `mode`, `frame`, `yaw`, `pitch` or `zoom` with `v.set` eases over about 0.5 s (pass
`{ snap: true }` to cut).

### 3.2 A stage (several models, one camera)

```js
const s = minis.stage(canvas, {
  items: [{ id: 'a', game: 'alley', pos: [x, 0, z], yaw: 0, scale: 1, playing: false, at: undefined }],
  extras: [model],                 // the page's own model descriptions (a floor, walls, a rug): same format as section 2, no pose needed; `live: true` on one runs its pose on every draw
  camera: { eye: [x, y, z], target: [x, y, z], fov: 35 },
  light: 'warm', exposure: 1, background: null,   // null = transparent, or [r, g, b] sRGB
});
s.camera({ eye, target, fov }, { glide: 0.9 });  // ease to a new camera (seconds); 0 cuts
s.item('a', { playing: true });                  // change an item
s.pick(clientX, clientY) → item id | null        // the front-most item's bounds under that point
s.project([x, y, z]) → { x, y, visible }         // CSS px inside the canvas, for HTML labels
s.onFrame(fn)                                    // fn(s) after every draw (to move labels)
s.set({ light, exposure }), s.redraw(), s.dispose()
```

An item's `pos` may have any height (a cabinet hung on a wall), an item takes `speed` like a view, and
`s.item(id, {...})` may change `pos`, `yaw`, `scale`, `playing`, `at` and `speed`. A view may combine
`mode: 'float'` with `playing: true` (the whole object turning while its loop runs).

World space of a stage is the same convention as model space (Y up, metres). The shadow map covers
every item and extra.

## 4. Rendering (what core does)

- One hidden canvas and context: `createKit(canvas, { alpha: true, antialias: true })`, premultiplied
  alpha. For each view or stage on screen, in one `requestAnimationFrame`: size the viewport, draw,
  then `drawImage` the result into the page's canvas (a 2D context). The hidden canvas grows to the
  largest view and never shrinks during a page.
- Linear lighting, ACES-like tone map, sRGB out, a little dither against banding.
- One key directional light with a soft (PCF) shadow map fitted to the model's bounds each frame
  it moves; a hemisphere ambient; a rim light; image-based reflections from a procedural studio
  environment painted once on a canvas (softboxes and a horizon; no image files), blurred by
  roughness through its mip chain; GGX-like specular, Fresnel, the `coat` layer, `metal`.
- `floor: 'shadow'`: a shadow-catcher plane under the model at `y = 0` (alpha = shadow darkness,
  fading out with distance), plus a soft contact darkening, so a floating model still sits in space.
- Emissive surfaces are bright enough to bloom a little under the tone map; no post-processing pass
  is required.
- Blended and cutout materials as section 2. Solids first, then cutouts, then blended back to front
  by part centre.
- Light presets are objects of this shape (a page may pass its own):
  `{ key: { dir: [x, y, z], color: [r, g, b] }, rim: { dir, color }, sky: [r, g, b], ground: [r, g, b], env: 'studio' | 'warm' | 'arcade' | 'dusk', envGain: 1 }`
  (directions point toward the light, in camera-relative space for views so a turning model is lit
  from a fixed side; colours linear).
- Cost target: six `float` views of about 180 × 180 CSS px at pixel ratio 2 plus nothing else, under
  6 ms of script and GL per frame on this Mac; one full-screen stage of six models at 390 × 844,
  pixel ratio 2, under 8 ms. Views off screen cost nothing. Stills cost nothing after their draw.

## 5. Checking a model without a browser

`node tools/recroom-minis-test.mjs` (worker CORE writes it; model workers run it but do not edit
it; it skips a model whose file does not exist yet) checks, for every model built with
`{ noTextures: true }`: bounds contain every vertex at 20 loop times; no NaN;
indices in range; triangle and part budgets; `pose(0)` equals `pose(loop)` within 1 mm for every
node; every part's material exists; `frames` are inside the bounds.

## 6. The viewer

`dev/concepts-2/minis/test.html`: every model as `float` and `play` side by side at tile size;
`?game=alley&mode=play&light=arcade&size=600` shows one large; buttons for the light presets; a
readout of `minis.stats`; `window.__minis` for checks. It must run with no console errors while
some models are still missing (show "not built yet" for a model whose file fails to import).
