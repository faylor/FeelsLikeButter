import { test } from "node:test";
import assert from "node:assert/strict";
import { isFloatPixel, floatMask, snapRope } from "./ropeDetect.js";

test("float colours vs water, splash and skin", () => {
  assert.ok(isFloatPixel(240, 150, 30));    // orange float
  assert.ok(isFloatPixel(30, 60, 200));     // blue float
  assert.ok(isFloatPixel(200, 30, 60));     // red marker float
  assert.ok(!isFloatPixel(60, 190, 200));   // pool water
  assert.ok(!isFloatPixel(230, 235, 235));  // splash
  assert.ok(!isFloatPixel(210, 160, 130));  // skin
});

// Synthetic 320x180 frame: water with two sloping orange ropes 50 px apart.
function frame() {
  const W = 320, H = 180, d = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) { d[p*4] = 60; d[p*4+1] = 190; d[p*4+2] = 200; d[p*4+3] = 255; }
  const rope = (y0, slope) => {
    for (let x = 0; x < W; x++) for (let t = -3; t <= 3; t++) {
      const y = Math.round(y0 + slope * x) + t;
      if (y >= 0 && y < H && x % 12 !== 0) { const i = (y*W + x)*4; d[i] = 240; d[i+1] = 150; d[i+2] = 30; }
    }
  };
  rope(60, 0.05); rope(110, 0.05);
  return { d, W, H };
}

test("snaps to the nearby rope, not the stronger neighbour", () => {
  const { d, W, H } = frame();
  const m = floatMask(d, W, H);
  // prediction 15 px above the lower rope, with no slope
  const pred = { x1: 0, y1: 105 / H, x2: 1, y2: 105 / H };
  const s = snapRope(m, W, H, pred, { window: 0.2 });
  assert.ok(s);
  assert.ok(Math.abs(s.rope.y1 * H - 110) < 3, `y1 ${s.rope.y1 * H}`);
  assert.ok(Math.abs(s.rope.y2 * H - (110 + 0.05 * W)) < 3, `y2 ${s.rope.y2 * H}`);
});

test("returns null when no rope is near the prediction", () => {
  const { d, W, H } = frame();
  const m = floatMask(d, W, H);
  assert.equal(snapRope(m, W, H, { x1: 0, y1: 0.95, x2: 1, y2: 0.95 }, { window: 0.05 }), null);
});
