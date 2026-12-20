// The start screen's first paint. This small module is its own script in index.html, ahead of
// main.js, so the tile drawings and the device's words are on the page as soon as it is parsed and
// do not wait for the games' code to load. The lobby calls initStart again; it is safe to run twice.
import { initStart } from './start.js';

initStart();
