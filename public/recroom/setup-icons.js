// The Air Hockey mode icons for the set-up screen's mode tiles (CONTRACT.md section 47): inline SVG strings
// keyed by mode id. Each is a 48 box with a cream base and an ink ring, in the Rec Room palette, with no
// ids, so one icon can appear many times. Copied from the approved mock (dev/setup-mock/icons2.js).

var INK = '#0f3328', GRN = '#1f5543', CRM = '#f6ebd0', DIM = '#d3c6a6',
    GLD = '#ffb62e', ORG = '#f58a2a', RED = '#e0472d';

function svg(body) {
  return '<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" ' +
    'stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
}
var DISC = '<circle cx="24" cy="24" r="21.5" fill="' + CRM + '" stroke="' + INK + '" stroke-width="3"/>';
function disc(body) { return svg(DISC + body); }
function square(fill, body) {
  return svg('<rect x="2.5" y="2.5" width="43" height="43" rx="11" fill="' + fill + '" stroke="' + INK + '" stroke-width="3"/>' + body);
}
/* the "?" drawn as a path: ink outline under a cream stroke, so it is the same on every device */
var QP = 'M18.5 18.5a5.5 5.5 0 1 1 8.2 4.8c-1.8 1-2.7 2-2.7 4.2v.6';
var Q = '<path d="' + QP + '" fill="none" stroke="' + INK + '" stroke-width="9.5"/>' +
  '<circle cx="24" cy="34.5" r="4.6" fill="' + INK + '"/>' +
  '<path d="' + QP + '" fill="none" stroke="' + CRM + '" stroke-width="4.2"/>' +
  '<circle cx="24" cy="34.5" r="2.3" fill="' + CRM + '"/>';

var modes = {
  /* the puck: two coloured halves round a cream centre */
  classic: disc(
    '<path d="M24 10a14 14 0 0 0 0 28z" fill="' + RED + '"/>' +
    '<path d="M24 10a14 14 0 0 1 0 28z" fill="' + GRN + '"/>' +
    '<circle cx="24" cy="24" r="14" fill="none" stroke="' + INK + '" stroke-width="3"/>' +
    '<circle cx="24" cy="24" r="5.5" fill="' + CRM + '" stroke="' + INK + '" stroke-width="3"/>'),
  /* three round bumpers */
  bumpers: disc(
    '<circle cx="16" cy="18" r="6.5" fill="' + GRN + '" stroke="' + INK + '" stroke-width="3"/>' +
    '<circle cx="32" cy="18" r="6.5" fill="' + RED + '" stroke="' + INK + '" stroke-width="3"/>' +
    '<circle cx="24" cy="32" r="6.5" fill="' + GLD + '" stroke="' + INK + '" stroke-width="3"/>'),
  /* a round bomb, its fuse lit */
  bombs: disc(
    '<path d="M29 18.5l3-3" stroke="' + INK + '" stroke-width="5"/>' +
    '<path d="M32 15.5c2-3 2-5 4.5-5.5" fill="none" stroke="' + INK + '" stroke-width="2.5"/>' +
    '<circle cx="22" cy="27" r="11" fill="' + INK + '"/>' +
    '<path d="M16.5 25a6 6 0 0 1 4.5-4.5" fill="none" stroke="' + DIM + '" stroke-width="3"/>' +
    '<path d="M37 5.8l1.4 3.1 3.3.6-2.4 2.3.5 3.3-2.8-1.6-3 1.5.6-3.3-2.4-2.4 3.4-.5z" fill="' + GLD + '" stroke="' + RED + '" stroke-width="1.8"/>'),
  /* the puck split in two, with scan-line cuts */
  glitch: disc(
    '<circle cx="19" cy="24" r="10" fill="' + GRN + '"/>' +
    '<circle cx="29" cy="24" r="10" fill="' + RED + '"/>' +
    '<path d="M6 18.5h36M6 29h36" stroke="' + CRM + '" stroke-width="3" stroke-linecap="butt"/>' +
    '<path d="M8 24h6M35 24h5" stroke="' + INK + '" stroke-width="2.5"/>'),
  /* an item box: gold, riveted, with a "?" */
  battle: square(GLD,
    '<circle cx="10.5" cy="10.5" r="2" fill="' + INK + '"/><circle cx="37.5" cy="10.5" r="2" fill="' + INK + '"/>' +
    '<circle cx="10.5" cy="37.5" r="2" fill="' + INK + '"/><circle cx="37.5" cy="37.5" r="2" fill="' + INK + '"/>' + Q),
  /* two pucks */
  twinpuck: disc(
    '<path d="M9.5 17h4M34 31h4" stroke="' + INK + '" stroke-width="3"/>' +
    '<circle cx="21.5" cy="17" r="6" fill="' + INK + '"/><path d="M18.5 15.8a3.2 3.2 0 0 1 2.2-2" fill="none" stroke="' + DIM + '" stroke-width="2.2"/>' +
    '<circle cx="26.5" cy="31" r="6" fill="' + INK + '"/><path d="M23.5 29.8a3.2 3.2 0 0 1 2.2-2" fill="none" stroke="' + DIM + '" stroke-width="2.2"/>'),
  /* two goal mouths, offset, with a side-to-side arrow */
  movinggoals: disc(
    '<path d="M13 14h12" stroke="' + GRN + '" stroke-width="5.5"/>' +
    '<path d="M23 34h12" stroke="' + RED + '" stroke-width="5.5"/>' +
    '<path d="M14 24h20M18 20l-4 4 4 4M30 20l4 4-4 4" fill="none" stroke="' + INK + '" stroke-width="3"/>'),
  /* lights out: a dark rink where only the two mallets glow */
  blackout: disc(
    '<circle cx="24" cy="24" r="17" fill="' + INK + '"/>' +
    '<circle cx="24" cy="14" r="4.6" fill="' + GLD + '" stroke="' + ORG + '" stroke-width="2.6"/>' +
    '<circle cx="24" cy="34" r="4.6" fill="' + GLD + '" stroke="' + ORG + '" stroke-width="2.6"/>'),
  /* rails closing in on the puck */
  shrinking: disc(
    '<path d="M11 13v22" stroke="' + GRN + '" stroke-width="5.5"/>' +
    '<path d="M37 13v22" stroke="' + RED + '" stroke-width="5.5"/>' +
    '<path d="M15 24h4.5M16 20l4 4-4 4M33 24h-4.5M32 20l-4 4 4 4" fill="none" stroke="' + INK + '" stroke-width="3.2"/>'),
  /* a hot puck with speed lines */
  turbo: disc(
    '<path d="M8.5 17h9M6.5 24h9M8.5 31h9" stroke="' + INK + '" stroke-width="3"/>' +
    '<circle cx="29" cy="24" r="10.5" fill="' + RED + '" stroke="' + INK + '" stroke-width="3"/>' +
    '<circle cx="30.5" cy="24" r="5" fill="' + GLD + '"/>'),
  /* four colours, a "?" */
  random: square(CRM,
    '<path d="M4 24V13.5A9.5 9.5 0 0 1 13.5 4H24v20z" fill="' + RED + '"/>' +
    '<path d="M24 4h10.5A9.5 9.5 0 0 1 44 13.5V24H24z" fill="' + ORG + '"/>' +
    '<path d="M44 24v10.5A9.5 9.5 0 0 1 34.5 44H24V24z" fill="' + GLD + '"/>' +
    '<path d="M24 44H13.5A9.5 9.5 0 0 1 4 34.5V24h20z" fill="' + GRN + '"/>' +
    '<rect x="2.5" y="2.5" width="43" height="43" rx="11" fill="none" stroke="' + INK + '" stroke-width="3"/>' + Q)
};

export const MODE_ICONS = modes;
