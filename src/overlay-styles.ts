// The overlay's stylesheet, in its shadow root (see overlay.ts). On its own, so that the
// CSS support tests can read it without the DOM code.

// Outline and label colours. Label text contrast is at least 4.5:1 on its own
// background; a white halo keeps the outline visible on dark images.
export const OVERLAY_STYLES = `
:host { all: initial; position: fixed !important; inset: 0 !important;
  pointer-events: none !important; z-index: 2147483647 !important; contain: strict; }
[data-box] { position: fixed; box-sizing: border-box; border: 4px solid var(--c);
  box-shadow: 0 0 0 1px rgb(255 255 255 / 0.8); }
[data-box][data-selected] { z-index: 1; outline: 3px solid #1d4ed8; outline-offset: 2px;
  box-shadow: 0 0 0 1px rgb(255 255 255 / 0.8), 0 0 0 7px rgb(255 255 255 / 0.8); }
[data-measure] { position: fixed; top: 0; left: 0; visibility: hidden; }
[data-label] { position: absolute; top: 0; left: 0; padding: 0 4px;
  font: 600 11px/16px system-ui, sans-serif; white-space: nowrap;
  background: var(--c); color: var(--t); }
[data-status="error"] { --c: #b91c1c; --t: #fff; }
[data-status="warning"] { --c: #f59e0b; --t: #1c1100; }
[data-status="pass"] { --c: #15803d; --t: #fff; }
[data-status="unassessed"], [data-status="not-applicable"],
  [data-status="not-rendered"] { --c: #4b5563; --t: #fff; }
`;
