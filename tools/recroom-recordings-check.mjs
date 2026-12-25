// The recorded sounds (public/recroom/sounds/) and everything that has to agree about them: the files, their
// list for the offline copy (files.json), the list of sources (SOURCES.md), the credit in the menu, and the
// table each game keeps. Then six of the sound engines run on a pretend AudioContext with a pretend decoder,
// to see that each call the owner picked a recording for plays it, with nothing computed beside it; and once
// more with every file missing, to see that each of those calls is still heard, computed.
// Not covered: which call a game makes when (the games' own play.js), and Air Hockey's, which has no engine
// of its own (its events go through sound() in its play.js): only its table is checked.
//   node tools/recroom-recordings-check.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const RR = fileURLToPath(new URL('../public/recroom/', import.meta.url));
const MISSING = process.argv.includes('--missing'); // the second run, which this one starts itself
const read = (f) => readFileSync(path.join(RR, f), 'utf8');
let checks = 0;
let failed = 0;
function check(ok, what, detail = '') {
  checks++;
  if (ok) return;
  failed++;
  console.log(`FAIL  ${what}${detail ? `: ${detail}` : ''}`);
}

// ---- the files -------------------------------------------------------------------------------------------

/** Rate, channels, bits and length out of a FLAC file's first block. */
function flacInfo(b) {
  if (b.toString('latin1', 0, 4) !== 'fLaC') return null;
  const rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
  const samples = (b[21] & 15) * 2 ** 32 + b.readUInt32BE(22);
  return { rate, channels: ((b[20] >> 1) & 7) + 1, bits: (((b[20] & 1) << 4) | (b[21] >> 4)) + 1, secs: samples / rate };
}

const onDisk = readdirSync(path.join(RR, 'sounds'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(path.join(RR, 'sounds', d.name)).map((f) => `${d.name}/${f}`))
  .filter((f) => !f.endsWith('.DS_Store'))
  .sort();
let bytes = 0;
for (const f of onDisk) {
  const b = readFileSync(path.join(RR, 'sounds', f));
  bytes += b.length;
  const i = flacInfo(b);
  check(!!i, `${f} is a FLAC file`);
  if (i) check(i.rate === 48000 && i.bits === 16 && i.channels <= 2 && i.secs > 0.08 && i.secs < 6, `${f} is 48 kHz, 16 bit, a short sound`, JSON.stringify(i));
}
check(bytes < 6e6, 'the sounds stay under 6 MB', `${(bytes / 1e6).toFixed(1)} MB`);

const listed = JSON.parse(read('sounds/files.json'));
check(JSON.stringify([...listed].sort()) === JSON.stringify(onDisk), 'sounds/files.json lists every file, once', [...onDisk.filter((f) => !listed.includes(f)), ...listed.filter((f) => !onDisk.includes(f))].join(', '));
check(/sounds\/files\.json/.test(read('sw.js')) && /'recordings\.js'/.test(read('sw.js')), 'sw.js keeps the sounds and their player for offline play');

// ---- where they come from ----------------------------------------------------------------------------------

const sources = read('sounds/SOURCES.md');
const rows = sources.split('\n').filter((l) => /^\| [a-z]+\//.test(l));
const sourced = new Map(); // file -> its row
for (const row of rows) {
  const [, first] = row.split('|');
  for (const m of first.matchAll(/([a-z]+\/[a-z0-9-]+?)(?:-(\d) to (\d))?(?=[,\s(]|$)/g)) {
    const names = m[2] ? Array.from({ length: m[3] - m[2] + 1 }, (_, i) => `${m[1]}-${+m[2] + i}`) : [m[1]];
    for (const n of names) sourced.set(`${n}.flac`, row);
  }
}
for (const f of onDisk) check(sourced.has(f), `SOURCES.md says where ${f} comes from`);
for (const f of sourced.keys()) check(onDisk.includes(f), `SOURCES.md names only files there are`, f);
for (const row of rows) check(/freesound\.org\/s\/\d+/.test(row) && /CC0|CC BY 4\.0/.test(row), 'each row has its link and licence', row);
const credits = [...read('index.html').matchAll(/<p class="mn-credit">(.*?)<\/p>/g)].map((m) => m[1]);
for (const c of credits) check(/CC BY 4\.0/.test(c) && /creativecommons\.org\/licenses\/by\/4\.0/.test(c), 'the menu names the licence', c);
check(/body:not\(\.rr-tt\) #menu \.mn-extra:not/.test(read('menu.css')), 'Ping Pong’s menu keeps More, where its credit is, with no key in it');
const credited = rows.filter((row) => /CC BY/.test(row)).map((row) => /\[([^\]]+)\]\(https:\/\/(freesound\.org\/s\/\d+)\/\) \| (\S+) \|/.exec(row)?.slice(1));
check(credited.length === 2 && credited.every(Boolean), 'two makers must be named', JSON.stringify(credited));
for (const parts of credited.filter(Boolean)) check(credits.some((c) => parts.every((part) => c.includes(part))), 'the menu names the recording, its maker and its address', parts.join(', '));

// ---- the tables in the games ---------------------------------------------------------------------------------

const TABLES = ['games/alley/sounds.js', 'games/bowling/sounds.js', 'games/darts/sounds.js', 'games/cornhole/sounds.js', 'games/hoops/sounds.js', 'games/airhockey/play.js', 'games/tabletennis/sounds.js'];
const used = new Set();
for (const t of TABLES) {
  const entries = [...read(t).matchAll(/\{ src: '([^']+)'(?:, takes: (\d+))?, gain: ([\d.]+)/g)];
  check(entries.length > 0, `${t} has a table of recordings`);
  for (const [, src, takes, gain] of entries) {
    const files = takes ? Array.from({ length: +takes }, (_, i) => `${src}-${i + 1}.flac`) : [`${src}.flac`];
    for (const f of files) {
      used.add(f);
      check(onDisk.includes(f), `${t} asks for files there are`, f);
    }
    if (takes) check(!onDisk.includes(`${src}-${+takes + 1}.flac`), `${t} uses every take of ${src}`);
    check(+gain > 0 && +gain <= 1.1, `${t}: the loudness of ${src} is between 0 and 1.1`, gain);
  }
}
for (const f of onDisk) check(used.has(f), 'every file is played by some game', f);

// ---- the engines, on a pretend context --------------------------------------------------------------------------

const fileOf = new WeakMap(); // bytes, then the pretend AudioBuffer -> file name
globalThis.fetch = async (url) => {
  if (MISSING) return { ok: false, status: 404 };
  const file = fileURLToPath(url);
  const b = readFileSync(file);
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  fileOf.set(ab, path.relative(path.join(RR, 'sounds'), file).replace(/\.flac$/, ''));
  return { ok: true, status: 200, arrayBuffer: async () => ab };
};
globalThis.OfflineAudioContext = class {
  decodeAudioData(ab, ok) {
    const i = flacInfo(Buffer.from(ab));
    const buffer = { duration: i.secs, length: Math.round(i.secs * i.rate), sampleRate: i.rate, numberOfChannels: i.channels };
    fileOf.set(buffer, fileOf.get(ab));
    setTimeout(() => ok(buffer), 0);
  }
};

function pretend() {
  const started = [];
  const param = (value = 0) => {
    const p = { value, peak: value };
    const to = (v) => ((p.value = v), (p.peak = Math.max(p.peak, v)), p);
    for (const k of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) p[k] = to;
    for (const k of ['cancelScheduledValues', 'cancelAndHoldAtTime']) p[k] = () => p;
    p.setValueCurveAtTime = (c) => to(Math.max(...c));
    return p;
  };
  const node = (extra) => ({ to: null, connect(x) { this.to ??= x; return x; }, disconnect() {}, ...extra });
  const source = (extra) => node({ onended: null, start(at = 0, from = 0) { started.push({ file: fileOf.get(this.buffer) || null, at, from, loop: !!this.loop, node: this }); }, stop() {}, ...extra });
  const ctx = {
    currentTime: 1, sampleRate: 48000, state: 'running',
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ frequency: param(350), Q: param(1), gain: param(0), detune: param(0), type: 'lowpass' }),
    createStereoPanner: () => node({ pan: param(0) }),
    createConvolver: () => node({ buffer: null }),
    createWaveShaper: () => node({ curve: null }),
    createDelay: () => node({ delayTime: param(0) }),
    createDynamicsCompressor: () => node({ threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }),
    createBufferSource: () => source({ buffer: null, playbackRate: param(1), detune: param(0), loop: false }),
    createOscillator: () => source({ frequency: param(440), detune: param(0), type: 'sine', setPeriodicWave() {} }),
    createPeriodicWave: () => ({}),
    createBuffer(ch, length, rate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, sampleRate: rate, duration: length / rate, getChannelData: (c) => data[c], copyToChannel() {} };
    },
  };
  return { ctx, started };
}

const { cyclePlan, returnPlan } = await import(new URL('../public/recroom/games/bowling/cycle.js', import.meta.url));
// Each: the call, the recordings it starts in order (a take's number left out), and `with`: computed parts are meant.
const ENGINES = {
  'games/alley/sounds.js': ['createAlleySounds', {
    thump: [(s) => s.thump(0.6), ['skee/thump']],
    clack: [(s) => s.clack(0.6, 0.5), ['skee/ring']],
    drop: [(s) => s.drop(40), ['skee/drop']],
    knock: [(s) => s.knock(0.6), ['skee/knock']],
    rolling: [(s) => s.rolling(0.6, 0.2), ['skee/roll']],
    'nine balls': [(s) => s.ballsLoad(9), ['skee/load', ...Array(9).fill('skee/knock')]],
    coin: [(s) => s.coin(), ['skee/coin']],
    'coin picked up': [(s) => s.coinPick(), ['skee/coin']],
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((k) => [`lever, notch ${k}`, [(s) => s.ratchet(k), ['skee/ratchet']]])),
    'lever back': [(s) => s.leverBack(), ['skee/lever']],
    'bell for 100': [(s) => s.bell('hundred'), ['skee/bell']],
    'bell for 50': [(s) => s.bell('fifty'), ['skee/bell']],
    'bell, won': [(s) => s.bell('winner'), ['skee/bell', 'skee/bell']],
    'bell, best': [(s) => s.bell('best'), ['skee/bell', 'skee/bell', 'skee/bell']],
    set: [(s) => s.set(0.6), ['skee/thump']],
    land: [(s) => s.land(0.6), ['skee/ring']],
    rail: [(s) => s.rail(0.6), ['skee/ring']],
    net: [(s) => s.net(0.6), ['hoops/net']],
    gutter: [(s) => s.gutter(), ['skee/drop']],
    back: [(s) => s.back(), ['skee/load', 'skee/knock']],
    'ball down': [(s) => s.ballDown(), ['skee/load', 'skee/knock', 'skee/knock']],
    button: [(s) => s.button(), [], 'computed'],
    ticket: [(s) => s.ticket(), [], 'computed'],
    tear: [(s) => s.tear(), [], 'computed'],
  }],
  'games/bowling/sounds.js': ['createBowlingSounds', {
    strike: [(s) => s.hit(0.85, { full: true }), ['bowling/strike']],
    'a few pins': [(s) => s.hit(0.6, { full: false }), ['bowling/few']],
    'the crash holds the small sounds back': [(s) => { s.hit(0.85, { full: true }); s.clack(0.8); s.fall(); s.wall(0.5); s.pit(0.7); }, ['bowling/strike']],
    clack: [(s) => s.clack(0.8), ['bowling/clack']],
    fall: [(s) => s.fall(), ['bowling/fall']],
    release: [(s) => s.release(0.7), ['bowling/land']],
    pit: [(s) => s.pit(0.7), ['bowling/pit']],
    'balls touch': [(s) => s.rackKnock(0.8), ['bowling/knock']],
    rolling: [(s) => s.rolling(0.75, { far: 0.3, lb: 12 }), ['bowling/roll']],
    'a new rack': [(s) => s.cycle(cyclePlan('rack')), ['bowling/rack']],
    'a spare’s pins': [(s) => s.cycle(cyclePlan('spare')), ['bowling/rack', 'bowling/rack', 'bowling/rack']],
    'the ball comes back': [(s) => s.returnBall(returnPlan()), ['bowling/return']],
    wall: [(s) => s.wall(0.5), ['bowling/knock']],
    gutter: [(s) => s.gutter(), ['bowling/land', 'bowling/roll']],
    take: [(s) => s.take(14), ['bowling/knock', 'bowling/knock']],
    put: [(s) => s.put(), ['bowling/land']],
    buzzer: [(s) => s.buzzer(), [], 'computed'],
  }],
  'games/darts/sounds.js': ['createDartsSounds', {
    'thud, pub': [(s) => s.thud(0.85, 0), ['darts/thud']],
    'thud, arcade': [(s) => s.thud(0.85, 1), ['darts/thud']],
    'thud, cosmic': [(s) => s.thud(0.85, 2), ['darts/thud']],
    'bounces out': [(s) => { s.wire(); s.floor(); }, ['darts/thud', 'darts/floor']],
    miss: [(s) => s.wall(0.5), ['darts/thud']],
    whoosh: [(s) => s.whoosh(0.7), ['darts/whoosh']],
    chalk: [(s) => s.chalk(650), ['darts/chalk']],
    doors: [(s) => s.doors(), ['darts/doors']],
    'coin, and its jingle': [(s) => s.coin(), ['skee/coin'], 'computed'],
    take: [(s) => s.take(), [], 'computed'],
  }],
  'games/cornhole/sounds.js': ['createCornholeSounds', {
    thud: [(s) => s.thud(0.65), ['cornhole/thud']],
    slide: [(s) => s.slide(0.7), ['cornhole/slide']],
    hole: [(s) => s.hole(false), ['cornhole/hole']],
    airmail: [(s) => s.hole(true), ['cornhole/hole']],
    scuff: [(s) => s.scuff(0.6), ['cornhole/scuff']],
    grass: [(s) => s.grass(0.6), ['cornhole/grass']],
    carpet: [(s) => { s.setPlace('arcade'); s.grass(0.6); }, ['cornhole/hole']],
    sand: [(s) => { s.setPlace('beach'); s.grass(0.6); }, ['cornhole/grass']],
    whoosh: [(s) => s.whoosh(0.7), ['cornhole/whoosh']],
    pickup: [(s) => s.pickup(), [], 'computed'],
    foul: [(s) => s.foul(), [], 'computed'],
  }],
  'games/hoops/sounds.js': ['createHoopsSounds', {
    swish: [(s) => s.swish(), ['hoops/swish']],
    rim: [(s) => s.rim(0.6), ['hoops/rim']],
    board: [(s) => s.board(0.6), ['hoops/board']],
    net: [(s) => s.net(0.6), ['hoops/net']],
    ramp: [(s) => s.bounce(0.8, 'ramp'), ['hoops/ramp']],
    wall: [(s) => s.bounce(0.6, 'wall'), ['hoops/wall']],
    'ball on ball': [(s) => s.bounce(0.5, 'ball'), ['hoops/ball']],
    rail: [(s) => s.bounce(0.6, 'rail'), ['hoops/rim']],
    roof: [(s) => s.bounce(0.6, 'roof'), ['hoops/board']],
    roll: [(s) => s.roll(0.6, 0.6), ['hoops/roll']],
    grab: [(s) => s.grab(), ['hoops/grab']],
    shot: [(s) => s.shot(0.6), ['cornhole/whoosh']],
    coin: [(s) => s.coin(), ['hoops/coin']],
    gate: [(s) => s.gate(), ['hoops/gate']],
    score: [(s) => s.score(2, false), [], 'computed'],
  }],
  'games/tabletennis/sounds.js': ['createSounds', {
    paddle: [(s) => s.paddle(6.5), ['pingpong/paddle']],
    'paddle, the far end': [(s) => s.paddle(6.5, 0.5), ['pingpong/paddle']],
    table: [(s) => s.table(3.2), ['pingpong/table']],
    net: [(s) => s.net(5.3), ['pingpong/net']],
    floor: [(s) => s.floor(5.2, 0.8), ['pingpong/floor']],
    'a point': [(s) => s.point('won'), [], 'computed'],
    'the match': [(s) => s.match('lost'), [], 'computed'],
  }],
};
if (MISSING) {
  // Nothing loads: each call that has a recording must be heard all the same (a call may wait for its file a little).
  checks = 0; // the first run has counted all of the above
  failed = 0;
  console.warn = () => {};
  const runs = [];
  for (const [file, [create, calls]] of Object.entries(ENGINES)) {
    const m = await import(new URL(`../public/recroom/${file}`, import.meta.url));
    m[create]({ output: null });
    await new Promise((r) => setTimeout(r, 60));
    for (const [name, [call, want]] of Object.entries(calls)) {
      if (!want.length) continue;
      const { ctx, started } = pretend();
      const engine = m[create]({ output: { ctx, out: ctx.createGain() }, enabled: true });
      let threw = '';
      try {
        call(engine);
      } catch (e) {
        threw = String(e);
      }
      runs.push(() => check(!threw && started.length > 0 && !started.some((x) => x.file), `${file}, ${name}: heard without its file`, threw || `${started.length} started`));
    }
  }
  await new Promise((r) => setTimeout(r, 900));
  for (const look of runs) look();
  console.log(`${checks} ${failed}`);
  process.exit(failed ? 1 : 0);
}

for (const [file, [create, calls]] of Object.entries(ENGINES)) {
  const m = await import(new URL(`../public/recroom/${file}`, import.meta.url));
  const { ctx: first } = pretend();
  m[create]({ output: { ctx: first, out: first.createGain() }, enabled: true });
  await new Promise((r) => setTimeout(r, 60)); // the files come in
  for (const [name, [call, want, mixed]] of Object.entries(calls)) {
    const { ctx, started } = pretend();
    const out = ctx.createGain();
    const engine = m[create]({ output: { ctx, out }, enabled: true });
    await new Promise((r) => setTimeout(r, 0));
    call(engine);
    const files = started.filter((x) => x.file).map((x) => x.file.replace(/-\d$/, ''));
    const computed = started.filter((x) => !x.file).length;
    check(JSON.stringify(files) === JSON.stringify(want), `${file}, ${name}`, `played ${files.join(', ') || 'no recording'}, meant ${want.join(', ') || 'none'}`);
    check(mixed ? computed > 0 : computed === 0, `${file}, ${name}: ${mixed ? 'its computed part is there' : 'nothing computed beside it'}`, `${computed} computed`);
    if (engine.quiet) engine.quiet();
    if (engine.dispose) engine.dispose();
  }
}

const again = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--missing'], { encoding: 'utf8', timeout: 60000 });
const [, n, bad] = /(\d+) (\d+)\s*$/.exec(again.stdout || '') || [];
check(n > 0, 'the run without the files finished', again.stderr);
checks += +n || 0;
failed += +bad || 0;
if (+bad) console.log(again.stdout.trim().split('\n').slice(0, -1).join('\n'));

console.log(`${onDisk.length} files, ${(bytes / 1e6).toFixed(1)} MB. ${checks - failed} of ${checks} checks passed.`);
process.exit(failed ? 1 : 0);
