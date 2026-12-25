// Foosball: every number a designer may want to turn, in one place. Metres, seconds, radians.
// The table's own measurements are in table.js. The computer's four levels are at the bottom (TUNING.bot).

export const TUNING = {
  // ---- the hands on the rods ----
  maxSlide: 4.5, // m/s: the fastest a hand can push a rod across
  slideAccel: 150, // m/s^2: how hard it can push
  maxTurn: 78, // rad/s: the fastest a wrist can turn a rod (the foot then moves at about 5 m/s)
  turnAccel: 4600, // rad/s^2: about 0.6 rad of wind-up reaches full speed
  follow: 110, // 1/s: how tightly a rod follows its hand (it trails by 2 / follow, about 18 ms); a tighter one feels each input as a jerk
  stopLoud: 0.25, // m/s: a rod meeting its stop slower than this is not reported

  // ---- the ball on the playfield ----
  roll: 0.06, // m/s^2: lost to rolling, at any speed
  drag: 0.24, // 1/s: and this share of its speed each second (bearings, dust, air)
  maxBall: 12, // m/s: nothing makes the ball faster than this

  // ---- walls ----
  wall: 0.74, // speed kept straight off a side wall
  endWall: 0.68, // off an end wall
  post: 0.62, // off a goal post
  wallRub: 0.03, // share of the speed along a wall lost at each knock
  wallCalm: 0.08, // m/s: a softer knock than this does not bounce

  // ---- a man and the ball ----
  block: 0.2, // speed a still man gives back (a loosely held rod soaks up the rest)
  kick: 0.66, // a moving foot sends the ball off at (1 + kick) times its own speed
  sideKick: 0.2, // the same for the side of a man, when the rod slides into the ball
  kickSoft: 0.5, // m/s: below this closing speed the spring fades out, so a slow push keeps the ball on the foot
  grip: 0.5, // share of the sideways difference between foot and ball that the foot takes up: a sliding rod angles the shot
  rub: 0.8, // ... but never more than this share of the push itself
  face: 0.24, // rad: the foot is a little round: a ball met at its edge goes off this much to that side
  kickFrom: 0.35, // m/s: from this foot speed a touch counts as a kick
  steep: 0.4, // a foot coming down on top of the ball pushes it sideways no harder than one leaning this much
  press: 5, // m/s^2: a pinned ball slips out from under a foot, or along a wall, this quickly
  pinned: 0.4, // m/s: a ball held fast between men and walls keeps no more speed than this

  // ---- the shape of the table ----
  ramp: 0.9, // m/s^2: how a corner's ramp rolls the ball back
  wing: 0.2, // m/s^2: how gently the bed beside the goalie rolls a ball back to the defenders
  crown: 0.55, // m/s^2: how the low crown under the seam rolls the ball out to one side

  // ---- the serve, the dead ball, the goal ----
  servePause: 1.1, // s before the ball rolls in
  serveOut: 0.01, // m from the halfway strip, on the server's side, where it comes in
  serveAcross: 0.55, // m/s across the table
  serveAlong: 0.16, // m/s towards the server
  serveVary: 0.12, // share by which both differ from serve to serve
  deadSpeed: 0.045, // m/s: slower than this is lying still
  deadTime: 2, // s of it, where nobody can reach, before the ball is served again
  stallTime: 8, // s of lying still anywhere, in a man's reach too, before it is served again
  deadEdge: 0.005, // m: a ball a foot can touch by less than this counts as out of reach
  goalPause: 2.2, // s between a goal and the next serve
  sent: 0.25, // m/s forward: a man off whom the ball leaves this fast has sent it on, kick or not
  shot: 0.8, // m/s towards a goal: a ball this fast was a shot already, whoever touches it next
  assist: 2, // s: a shot the defender only brushed within this long is still the shooter's goal

  // ---- what is worth a sound ----
  loud: 0.15, // m/s: a softer touch than this is not an event
  again: 0.05, // s: nor is a second one this soon, unless it is as hard as ...
  againLoud: 0.8, // m/s (for a wall: this much harder than the last)

  // ---- the computer ----
  // react: s it sees the ball late; look: s between looks; see: m its read of the ball is off;
  // slide: m/s its hands move a rod; turn: rad/s they turn one in a kick; think: s it holds a ball
  // before shooting; aim: rad its shots are off; miss: how often it swings at the wrong moment;
  // plan: how many shots it weighs up; lead: how much of the ball's path it reads (0 to 1); snap: how
  // often it kicks a rolling ball first time; cover: how well its goalie and defenders share the goal.
  //
  // THE LADDER: retune the levels here and nowhere else, then run tools/recroom-foosball-bot-test.mjs,
  // which prints how often each beats the next. react decides most between two computers (0.02 s, about
  // a frame, moves a level from winning 78% to 88%); how soon hard loses its hold on a simple player is
  // about 0.12. think, slide, miss, snap and plan make a level look slow and clumsy and hold its score
  // down. see above 0.01 brings the own goals back.
  // open: how often it remembers to lift its front men for a ball that is behind them.
  bot: {
    easy: { react: 0.16, look: 0.09, see: 0.0072, slide: 0.85, turn: 43, think: 0.7, aim: 0.14, miss: 0.32, plan: 5, lead: 0.72, snap: 0.55, cover: 0.76, open: 0.65 },
    medium: { react: 0.15, look: 0.05, see: 0.0052, slide: 1.8, turn: 58, think: 0.3, aim: 0.052, miss: 0.15, plan: 11, lead: 0.99, snap: 0.8, cover: 0.95, open: 1 },
    hard: { react: 0.11, look: 0.035, see: 0.0039, slide: 2.2, turn: 76, think: 0.4, aim: 0.08, miss: 0.15, plan: 14, lead: 1, snap: 0.7, cover: 1, open: 1 },
    impossible: { react: 0.09, look: 0.016, see: 0.001, slide: 4.5, turn: 110, think: 0.03, aim: 0.01, miss: 0, plan: 21, lead: 1, snap: 1, cover: 1, open: 1 },
  },
};
