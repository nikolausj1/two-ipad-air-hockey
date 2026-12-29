// The unlock sheet, for the in-app purchase's review screenshot. A browser has no store, so a stand-in
// answers as the app's store does: not owned, $4.99. The sheet itself is the game's own (unlock.js).
// Kept out of the main set: run it by name with shots=tools/store-shots/unlock-sheet.mjs
const STORE = `
  window.RecRoomNative = Object.assign(window.RecRoomNative || {}, { store: true });
  window.webkit = window.webkit || {}; window.webkit.messageHandlers = window.webkit.messageHandlers || {};
  window.webkit.messageHandlers.recroomStore = { postMessage: () => setTimeout(() => window.__recroomStore && window.__recroomStore({ type: 'state', owned: false, price: '$4.99' }), 30) };
`;
export default ({ click, wait }) => [
  { name: 'unlock-sheet', before: STORE, steps: [click('#way-single'), wait(700), click('#way-one'), wait(900), click('#game-picker .game-card[data-game="bowling"]'), wait(1200), click('#btn-start'), wait(1200)], at: [0] },
];
