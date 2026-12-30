import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

// A loaded runner answers findBy* in more than the default second (audit R36-S3): as the studio's suite does.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => { cleanup(); window.localStorage.clear(); });

// jsdom 31.1 ships `matchMedia`, answered for a 1024 px window, and a `setPointerCapture` that throws on the pointers of `fireEvent`:
// without them, as before, a test that needs a width or a capture stubs its own (same fix as client/src/setupTests.js).
delete window.matchMedia;
delete Element.prototype.setPointerCapture;
if (!window.matchMedia) {
  window.matchMedia = vi.fn((query) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
}
if (!window.CSS) window.CSS = {};
if (!window.CSS.escape) window.CSS.escape = (s) => String(s).replace(/"/g, '\\"');
