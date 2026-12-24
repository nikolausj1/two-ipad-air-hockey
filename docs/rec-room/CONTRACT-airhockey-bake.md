# Air Hockey's lighting bake: contract (as built, 2026-12-23)

The Arcade and Retro tables are painted as flat maps with 2D canvas code. One GPU pass lights those
maps like a real object under real lamps and returns a plain 2D canvas, once, at match start or on
resize. The game blits that canvas every frame. Sprites (puck, mallets) go through the same call.

| File | What it is |
| --- | --- |
| `public/recroom/games/airhockey/scenes/bake.js` | The bake. Standalone, WebGL2, no imports. |
| `public/recroom/games/airhockey/scenes/paint.js` | 2D-canvas helpers for painting maps. |
| `public/recroom/dev/ah-bake.html`, `ah-bake.js` | Test page, and a worked example of every map. |

Test page options: `?view=lit` (the result alone), `?glow=1` (with the lights overlay on), `?bench=1`,
`?part=wood`, `?part=dome` (8-bit heights raw, filtered, 16-bit), `?w= ?h= ?dpr= ?tone=`.

## 1. Exports

```js
bakeLit(opts)     // HTMLCanvasElement (2D), or null on any failure. Never throws.
bakeSupported()   // true when a WebGL2 context can be made
bakeWarm()        // compile early, in the background. Call it when Air Hockey's setup screen opens
bakeRelease()     // give the GPU memory back now (happens by itself 4 s after the last bake)
```

**The `height` name clash.** The brief used `height` both for the output size and for the height map,
and one object cannot hold both. So: `height` is the output height when it is a number and the map
when it is a canvas; `heightMap` is always the map. A size left out is the albedo's. Use one of:

```js
bakeLit({ albedo, height: heightCanvas, ... })                     // size = the albedo's size
bakeLit({ width, height, albedo, heightMap: heightCanvas, ... })   // sizes given
```

## 2. Units and frame

- Lengths are **device pixels of the output**, x right, y down, z up from the table plane (0).
- `origin` puts a map somewhere in that frame. A sprite can then use the table's own lamps, eye and
  env unchanged: `origin: [x of its left edge, y of its top edge, z of its floor]`.
- Colours in lamps and `ambient` are linear, not sRGB. Maps and `env` are ordinary sRGB canvases.
- **Lamp intensity:** 1 lights a white matte patch directly facing the middle of the lamp, `refDist`
  away, to full white (before exposure and tone mapping). `refDist` defaults to the lamp's own z, so
  "intensity 0.5" means the same at any size or devicePixelRatio. Light falls off truthfully from
  there. For a lamp just above the table (an LED strip at z = 20) set `refDist` yourself, for example
  to 60 css px, or it will light only its own foot.

## 3. Options

| Option | Default | What it does |
| --- | --- | --- |
| `width`, `height` (number) | albedo's size | Output size. Maps of another size are stretched. |
| `albedo` | required | Base colour. No light, shadow or highlight painted in. |
| `height` (canvas) / `heightMap` | flat | Red 0..1 = 0..`heightPx`. |
| `height16` | false | Red = high byte, green = low byte. Write it with putImageData, opaque. |
| `heightPx` | 40 | Height of 1.0, px. |
| `smooth` | 1 (0 with `height16`) | Terrace filter for 8-bit heights, in 8-bit levels. 0 = off. |
| `material` | rough 0.5 | R roughness, G metalness, B emissive amount. |
| `emissiveGain` | 1 | Albedo × B × this is added as light. It glows but does not light its surroundings: add a tube for that. |
| `bump`, `bumpPx` | none, 1 | Added. Fine relief on top of the height map: grey (red channel), 0..1 = 0..`bumpPx`. For brushing, pores, orange peel. Affects shading only, no shadows. |
| `aniso` | none | Added. Brushed metal: R = strength, G = brushing direction (0 = along x, 0.5 = along y, 1 = back to x). |
| `lights` | [] | Up to 8 (more are ignored), see below. |
| `ambient` | white, 0.25 | `{ color, intensity }`; intensity defaults to 1 when the object is given without one. |
| `ao` | | `{ radius: 1.5 × heightPx, strength: 1, bounce: 0.6 }`. `bounce` = light a wall throws back in its own colour. |
| `shadow` | | `{ steps: 24 (max 64), softness: 1, strength: 1, bias: 0.35 }`. Softness multiplies the lamp's size for the penumbra only. |
| `eye` | above the middle, 2.5 × the long side | Viewer position. |
| `env` | a plain gradient of `ambient` | `{ canvas, rect: [x0, y0, x1, y1], z: 1000, gain: 1 }`: the ceiling, mirrored, blurred by roughness. Leave out lamps that are in `lights`: those are already mirrored. |
| `exposure` | 1 | |
| `tonemap` | `'filmic'` | `'filmic'` keeps printed colours true and only rolls off the brights; `'aces'` has more contrast and shifts colours; `'none'` clips. |
| `saturation` | 1 | |
| `dither` | true | |
| `normalStrength` | 1 | Exaggerates slopes in shading (not in shadows). |
| `f0` | 0.04 | Mirror strength of non-metals. 0.04 is plastic, varnish, glass. |
| `reflect` | 1 | The table mirrored in itself (rails in the playfield). |
| `alpha` | false | Keep the albedo's alpha (sprites). |
| `origin` | [0, 0, 0] | See section 2. |
| `supersample` | 1 | 2 for sprites: work at 2× and shrink, for clean silhouettes. Maps may be painted at 2× (best) or 1×; **every length in the options stays in output px**. Not for whole tables on iPad (four times the memory). |
| `mode` | `'full'` | `'lights'`: only the lamps, on black. |
| `over` | none | With `mode: 'lights'`: the baked picture underneath. See section 4. |

Lamps, each `{ type, color: [r, g, b], intensity: 1, shadow: true, specular: 1, range, refDist }`:

| type | Own fields |
| --- | --- |
| `'point'` | `pos`, `radius` (40) |
| `'tube'` | `a`, `b`, `radius` (6): neon, LED strips, fluorescent tubes |
| `'rect'` | `pos`, `halfW`, `halfH`, `rot` (radians): faces straight down |

`specular` scales a lamp's mirror image and highlight only. `range` fades the lamp to nothing at that
distance (px); without it the light just falls off naturally.

## 4. Animated lights

```js
const base = bakeLit({ ...table });
const glow = bakeLit({ ...table, lights: [goalLamp], mode: 'lights', over: base });
// each frame: draw base, then
ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = level; ctx.drawImage(glow, 0, 0);
```

With `over` the overlay is the exact difference: base + overlay equals a bake with that lamp switched
on (measured: within 1 level of 255 for all three tone maps). Without it, the overlay is tone mapped
on its own and comes out too bright over light surfaces. In between, `globalAlpha` is a fair dimmer.

## 5. Failure

`null` comes back when there is no WebGL2, a map or the output is over MAX_TEXTURE_SIZE, an argument
is malformed, a shader fails or the context is lost; the first failure is logged once as `[bake]`.
Draw the albedo instead. After a lost context the next call makes a new one. There is one context for
the module, and all textures and framebuffers are freed after every bake.

## 6. Timings

1640 × 2360, 4 shadow-casting lamps, on an M1 Pro, waiting for the pixels:

| | Chrome | WebKit (macOS web view) |
| --- | --- | --- |
| Table | about 100 ms | 140 ms at best, 350 ms typical, over 1 s in some runs |
| Sprite about 200 px, 2× supersampled | 5 to 10 ms | 10 to 50 ms |
| Lights overlay, 1 lamp | 40 ms | about 120 ms at best |
| First call, shaders not compiled | up to 0.4 s | 0.6 to 1.2 s; 7.4 s once, on the very first run |

The WebKit figures come from an off-screen web view, and they jump between runs; macOS probably slows
its GPU work there, but that was not proven. **Not measured on an iPad.** Hence `bakeWarm()`: in WebKit
it returned in 3 ms, compiled in the background, and the first small bake after it took 30 to 55 ms.

Painting the maps usually costs more than lighting them: the demo's take 350 to 440 ms in Chrome and
about 1.1 s in WebKit. `woodGrainMaps`, `brushedMetal` and `fbmCanvas` work pixel by pixel in JS, so
make strips the size of a rail, not of the table, and paint noise at a quarter size and stretch it.

## 7. Painting maps that look real

**What makes it real**
1. **A key lamp outside the table.** Lamps above the middle throw the rails' shadows outwards, off the
   playfield, and the table goes flat. Put one shadow-casting lamp beyond a corner, about 0.8 table
   widths up. A second overhead lamp gives the reflection. Keep `ambient` at 0.2 to 0.35.
2. **Pale is not white.** Playfield about `#d3d6d6`, black plastic about `#1a1a1c`. At `#fff` there is
   no room left for the lamp's reflection.
3. **Roughness does the work.** Vary it everywhere a little: wipe marks (low-frequency noise, about
   ±0.05) and scratches (+0.1). They show only inside the highlights, as in life. Starting points:
   laminate 0.13, varnish 0.25 to 0.35, moulded plastic 0.25 to 0.4, brushed aluminium 0.4, chrome
   0.08, rubber 0.8.
4. **Metal** is G = 1 with a pale albedo (aluminium `#d6d7d9`, brass `#d8b56a`). Metal has no colour of
   its own except its reflection, so give it an `env` with some contrast. Brushed: `brushedMetal` in the
   albedo at contrast 0.1, the same seed in grey as `bump`, and `aniso`. Metalness is 0 or 1, not between.
5. **No knife edges.** Every real edge has a radius that catches a line of light: 1 to 2 css px on a
   small part, 10 or more on a rail.
6. **Raise the bed.** Put the playfield at height 0.15 or so, so that holes and slots go down to 0.

**What causes artifacts**
- *8-bit slopes.* The terrace filter handles even slopes, bevels and domes of any steepness, also very
  shallow ones. It treats a step of 1 level (heightPx / 255) as a terrace and removes it, so give a real
  detail at least 3 levels, or put it in `bump`. Under a mirror finish (below 0.15) large shallow
  domes are a little cleaner with `height16`.
- *Relief left under a cut-out.* When you cut a slot or add a screw, reset `bump`, `aniso` and
  `material` there as well as height and albedo, or the wood grain runs across the hole.
- *Shadows drawn into the albedo* double up with the real ones.
- *Holes.* Bore radius at least 1 css px: height 0, near-black albedo, and a slightly wider, slightly
  lower ring under it for the lit lip. Leave the material alone.
- *A sprite's shadow on the table* is not in the bake, since sprites move. Draw `softDisc` twice: a
  wide faint one pushed away from the key lamp and a tight dark one at the foot.
- *Sprites are lit for one spot.* The lamp's mirror image on a mallet stays put as it moves. Bake for
  the middle of its half, or bake a few spots and swap.
- *Reflections of the table in itself* use base colour with a rough estimate of the light on it.

## 8. paint.js

All in device px, seeded, no `ctx.filter`. Rects are `{x, y, w, h}` or `[x, y, w, h]`.

| Helper | |
| --- | --- |
| `rng(seed)` | A function giving 0..1. |
| `noiseCanvas(w, h, { seed, scale: 64, scaleX, scaleY, tile, lo: 0, hi: 1 })` | Grey value noise. `scale` = blob size in px. |
| `fbmCanvas(w, h, { ...same, octaves: 5, gain: 0.5, contrast: 1.6 })` | Fractal noise. |
| `blurCanvas(canvas, radiusPx)` | Blurred copy, sigma about half the radius, edges extended. |
| `softDisc(r, blur, color)` | Drop-shadow sprite: solid to r − blur, gone at r + blur. |
| `perforation(c, rect, pitch, holeR, colour, { stagger: true, soft: 0 })` | Air holes. Whole-pixel pitch and identical holes, so no moiré; never cuts a hole at the edge. Staggered: two holes per pitch × pitch. The same rect and pitch line up on every map. Ignores the transform. Colours `#hex` or `[r, g, b]`. Returns `{ pitch, x0, y0, stagger }`. |
| `profileStroke(c, pathFn, width, profileFn, { step: 0.5, join, cap })` | Height profile across a line. `profileFn(t)`: 0 on the line, 1 at the band's edge; returns 0..1 or a CSS colour. |
| `profileRect(c, rect, r, width, profileFn, { step: 0.5 })` | One-sided bevel inside a rounded rect; the rest is filled with the last value. t = 0 on the outline. For rails around a bed, or a raised block. |
| `roundRect(c, x, y, w, h, r)` | Traces a rounded rect (older Safari has none). |
| `woodGrain(w, h, opts)` | The colour of a board. |
| `woodGrainMaps(w, h, opts)` | `{ color, bump, rough }` of the same board. Options: `species` (`walnut`, `oak`, `maple`, `mahogany`, `teak`, or your own colours), `seed`, `dir` (`'x'`/`'y'`, default the long side), `scale` (default 2: pass the devicePixelRatio), `cut` (0 straight grain .. 1 arches, 0.6), `contrast` 1, `gloss` 0.5, `pores`. |
| `brushedMetal(w, h, { seed, dir, color, contrast: 0.16, length: 240, scale: 1 })` | Streaks. |
| `scratches(c, rect, { seed, count: 200, length: 160, width: 1, color, alpha: 0.35, arcs: 0.5, angle: null, spread: 0.4 })` | Many faint, few strong. |

`rough` is grey; to use it as a material, multiply by red and add the metalness in green (`roughTo` in
`ah-bake.js`). A `bumpPx` of about 0.5 × devicePixelRatio suits wood and brushing.
