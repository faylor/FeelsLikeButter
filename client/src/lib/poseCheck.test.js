import { test } from "node:test";
import assert from "node:assert/strict";
import { poseCheck } from "./poseCheck.js";

// Build a 33-landmark array from a few named points (normalised coords)
function pose(points) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  for (const [i, x, y] of points) lm[i] = { x, y, visibility: 0.9 };
  return lm;
}
// Horizontal swimmer, torso ~0.2 frame widths, arm forward and down
const good = pose([[11, 0.60, 0.50], [12, 0.61, 0.51], [23, 0.40, 0.52], [24, 0.41, 0.53],
  [13, 0.66, 0.58], [15, 0.67, 0.68]]);

test("a flat, full-size swimmer passes", () => {
  assert.equal(poseCheck(good).ok, true);
});

test("a tiny tangle on splash fails", () => {
  const tiny = good.map(l => ({ ...l, x: 0.5 + (l.x - 0.5) * 0.15, y: 0.5 + (l.y - 0.5) * 0.15 }));
  assert.equal(poseCheck(tiny).ok, false);
});

test("an upright torso fails", () => {
  const upright = pose([[11, 0.5, 0.3], [12, 0.52, 0.3], [23, 0.5, 0.6], [24, 0.52, 0.6]]);
  assert.equal(poseCheck(upright).reason, "body not horizontal");
});

test("missing hips fail", () => {
  const noHips = good.map((l, i) => i === 23 ? { ...l, visibility: 0.1 } : l);
  assert.equal(poseCheck(noHips).ok, false);
});
