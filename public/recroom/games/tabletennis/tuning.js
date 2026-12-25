// Ping Pong: every number a designer may want to turn, in one place. Metres, seconds, radians.
// "Pace" is the forward speed of the stroke (towards the net) in m/s, as the runner measures it.
// The computer player's four levels are at the bottom (TUNING.bot).

export const TUNING = {
  // ---- the ball in the air ----
  gravity: 9.81, // m/s^2
  drag: 0.125, // 1/m: slowing = drag * speed^2 (a 2.7 g, 40 mm ball, drag coefficient about 0.45)
  magnus: 0.0045, // curve = magnus * (spin x velocity); about a third over a real ball, so spin shows
  spinKeep: 0.12, // 1/s: share of its spin a ball loses each second in the air

  // ---- the bounce ----
  bounce: 0.9, // speed kept straight up (a 30 cm drop comes back to about 24 cm)
  grip: 0.22, // the table's friction: how much spin turns into pace and kick
  floorBounce: 0.72, // speed kept off the floor
  restV: 0.12, // m/s: a slower landing than this no longer bounces

  // ---- the net ----
  netTape: 0.012, // m: a ball whose centre is no lower than this under the tape still rolls over
  netOverKeep: 0.45, // forward speed kept by a ball that rolls over the tape
  netOverUp: 0.55, // m/s: the hop it gets from the tape
  netStop: 0.1, // speed it comes back with when the net stops it (share of its pace)

  // ---- meeting the ball ----
  assist: 0.07, // m: help added to the blade's reach (reach = PADDLE_R + BALL_R + assist)
  meet: 0.05, // m: the ball is struck once this near the blade's middle, or at its nearest point if that is farther out
  lowest: -0.45, // m: a ball that has fallen below this cannot be reached
  strokeMax: 9, // m/s: a faster stroke counts as this
  jumpV: 12, // m/s: a paddle that moved faster than this was a new touch, and jumps instead of sweeping the table

  // ---- pace ----
  flatBlock: 4.2, // m/s: the ball's forward speed off a still paddle
  flatGain: 1.25, // more of it for each m/s of pace
  flatSide: 0.3, // share of a sideways stroke that counts as pace
  flatIn: 0.12, // share of the incoming ball's speed above 4 m/s that comes back
  flatMin: 1.0, // m/s: the slowest the solver may go to get over the net
  retreat: 0.5, // m/s of pace taken off at most when the paddle gives way (a soft drop)
  safeNet: 0.06, // m: least gap over the net for a soft stroke
  safeNetHard: 0.025, // m: the same for a stroke at the limit

  // ---- depth ----
  depthBlock: 0.72, // m past the net: where a still paddle's ball lands (the end line is at 1.37)
  depthLimit: 1.2, // m past the net: where a stroke right at the limit lands
  paceLimit: 4.0, // m/s: past this pace the ball starts to land deeper than depthLimit
  paceLimitHigh: 1.1, // m/s added to the limit for a ball met high (0.35 m over the table)
  paceLimitLow: 0.5, // m/s taken off it for a ball met at table height or lower
  overshoot: 0.42, // m deeper for every m/s past the limit

  // ---- aim ----
  aimCalm: 0.45, // m/s: strokes slower than about this hardly aim (a resting finger's noise)
  aimGain: 0.62, // how strongly the stroke's direction aims (1 = the ball goes exactly along it)
  aimSoft: 0.5, // m/s added to the pace when reading the direction, so slow strokes are calmer
  aimSlope: 0.9, // the steepest direction that counts (across over forward)
  aimStraight: 0.8, // a straight stroke from x lands near aimStraight * x ...
  aimStraightMax: 0.55, // ... and never farther out than this, m
  aimMax: 0.68, // m: a calm stroke never aims farther out than this (the side line is at 0.76)
  wideFrom: 1.05, // m: a direction asking for more than this ...
  wideGain: 0.5, // ... goes this share of the excess past aimMax, when struck fast:
  widePace: [1.8, 3], // m/s of forward pace: none of it below the first, all of it above the second

  // ---- spin off the stroke ----
  topBlock: 15, // rad/s: topspin off a still paddle
  topGain: 48, // rad/s more for each m/s of pace
  topMax: 240, // rad/s
  sideFree: 0.35, // m/s: sideways speed that adds no side spin
  sideGain: 62, // rad/s of side spin for each m/s across
  sideMax: 220, // rad/s
  sideKick: 0.7, // share of the side spin that also rolls sideways, which is what kicks off the table

  // ---- poor contact ----
  edgeFrom: 0.55, // share of the reach, sideways, where the edge begins to cost
  edgePush: 0.2, // m: how far a ball off the very edge is pushed out
  edgePace: 0.25, // share of the pace lost there
  edgeLimit: 0.7, // m/s taken off the pace limit there
  latePush: 2.2, // m/s of lift lost by a hard stroke at a ball already behind the blade (it finds the net)

  // ---- the serve ----
  serveMin: 0.6, // m/s: a forward stroke this fast serves
  serveStraight: 0.5, // ... if it is also at least this share of the sideways speed (a finger drifting across does not serve)
  serveHold: 0.03, // s: a push that dies sooner than this, and was never twice serveMin, was only a twitch
  serveReady: 0.3, // s after the serve phase begins before a stroke counts
  serveSwing: 0.09, // s: the stroke is read at its fastest within this long
  serveLine: 1.3, // m from the net: the server's paddle comes no nearer than this while it holds the ball
  serveX: 0.55, // m: nor farther from the middle than this
  handX: 0.14, // m: the ball beside the paddle (to the player's left) ...
  handY: 0.1, // ... and in front of it
  handZ: 0.31, // m over the table at serveLine ...
  handUp: 0.2, // ... and this much more for every metre behind it (a higher toss, so it still clears the net)
  handDrop: 0.07, // m: the hand brings the ball this much lower into a hard stroke, so it can be served flat ...
  handDropPace: [1.5, 3.2], // ... none of it below the first pace, all of it above the second (m/s)
  serveSlow: 4.15, // m/s: the ball's speed off a serve at no pace at all
  serveGain: 1.0, // more of it for each m/s of pace
  serveSpinSoft: 0.4, // topspin of the gentlest serve, as a share of a return's ...
  serveSpin: 1.1, // ... and of a hard one (topspin lets a fast serve dip onto the table)
  serveNetSoft: 0.045, // m: least gap over the net for a gentle serve ...
  serveHigh: 0.12, // ... which looks for this much
  serveNet: 0.02, // m: least gap for a hard one, which looks for the lowest that lands
  serveDepth: 0.65, // m: a gentle serve lands this much past the net (hard ones reach depthLimit)

  // ---- the match ----
  pointPause: 1.4, // s between a point and the next serve
  flightMax: 6, // s: a flight longer than this is called (never seen: safety)

  // ---- the paddle's height (for drawing only) ----
  restZ: 0.12, // m: carried height
  zEase: 12, // 1/s: how fast it follows the ball's height

  // ---- the computer ----
  botFlick: 2.5, // how much harder than its feet its wrist can push, during a stroke
  // The levels. react: s before it reads a new stroke; look: s between looks; misread: m its read is
  // off for a ball 0.6 s away; mistime: s off likewise; settle: share of both that is left at the
  // end; speed (m/s), accel (m/s^2): its hand's limits; plane: where it likes to meet the ball (m
  // from the net); pace, paceVar: its stroke, m/s; reachX: how far out it aims, m; away: how often it
  // aims away from the other paddle; aimVar: m of scatter in its aim; swing: s its stroke takes;
  // rash: how often it goes for too much and may hit long.
  bot: {
    easy: { react: 0.36, look: 0.16, misread: 0.66, mistime: 0.07, settle: 0.55, speed: 1, accel: 8, plane: 1.6, pace: 1.0, paceVar: 0.6, reachX: 0.25, away: 0.2, aimVar: 0.3, swing: 0.2, rash: 0.05 },
    medium: { react: 0.27, look: 0.11, misread: 0.46, mistime: 0.045, settle: 0.45, speed: 2, accel: 18, plane: 1.55, pace: 1.7, paceVar: 0.7, reachX: 0.4, away: 0.45, aimVar: 0.27, swing: 0.17, rash: 0.05 },
    hard: { react: 0.2, look: 0.07, misread: 0.38, mistime: 0.02, settle: 0.42, speed: 3.3, accel: 38, plane: 1.55, pace: 2.9, paceVar: 0.9, reachX: 0.56, away: 0.7, aimVar: 0.2, swing: 0.14, rash: 0.04 },
    impossible: { react: 0.08, look: 0.03, misread: 0.05, mistime: 0.006, settle: 0.2, speed: 6, accel: 90, plane: 1.5, pace: 3.7, paceVar: 0.3, reachX: 0.62, away: 0.9, aimVar: 0.06, swing: 0.11, rash: 0 },
  },
};
