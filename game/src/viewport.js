// CSS pixels shared by the camera, city labels and gamepad cursor. Reading innerWidth after
// each label's style writes forces WebView 101 to recalculate styles even on a stationary map.
export const viewport = { width: globalThis.innerWidth, height: globalThis.innerHeight };
globalThis.addEventListener?.('resize', () => {
  viewport.width = globalThis.innerWidth;
  viewport.height = globalThis.innerHeight;
});
