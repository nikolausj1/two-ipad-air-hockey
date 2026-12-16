// The ticket strip moved to ../../tickets/strip.js (every game prints tickets now). This file
// keeps the old import path: it re-exports everything and makes the house title of the alley game's
// tickets (name.js) the default, so the alley's own pages and checks need no change.

import { createTicketStrip as createStrip, ticketText as stripText } from '../../tickets/strip.js';
import { TICKET_TITLE } from './name.js';

export * from '../../tickets/strip.js';

export function createTicketStrip(opts) {
  return createStrip({ title: TICKET_TITLE, ...(opts || {}) });
}

export function ticketText(n, title = TICKET_TITLE) {
  return stripText(n, title);
}
