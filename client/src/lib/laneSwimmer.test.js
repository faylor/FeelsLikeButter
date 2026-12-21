import { test } from "node:test";
import assert from "node:assert/strict";
import { swimmerWeight, findSwimmerInLane, laneSwimmerBox } from "./laneSwimmer.js";

const W = 320, H = 180;
const upper = { x1: 0, y1: 0.4, x2: 1, y2: 0.4 }, lower = { x1: 0, y1: 0.7, x2: 1, y2: 0.7 };

function pool({ skinFrom = 200, skinTo = 260 } = {}) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const skin = x >= skinFrom && x < skinTo && y > 80 && y < 112;
    const pillar = x >= 40 && x < 70;                       // beige pillar
    const [r, g, b] = skin ? [190, 130, 95] : pillar ? [170, 165, 140] : [70, 180, 190];
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  return d;
}

test("skin counts, water and a beige pillar don't", () => {
  assert.equal(swimmerWeight(190, 130, 95), 1);
  assert.equal(swimmerWeight(70, 180, 190), 0);
  assert.equal(swimmerWeight(170, 165, 140), 0);
  assert.ok(swimmerWeight(30, 30, 35) > 0);                // suit / hair
});

test("finds the swimmer in the lane, not the pillar", () => {
  const f = findSwimmerInLane(pool(), W, H, upper, lower);
  assert.ok(f);
  assert.ok(f.x * W > 180 && (f.x + f.w) * W < 280, `${f.x * W}..${(f.x + f.w) * W}`);
});

test("in-lane fragments merge into one rope-to-rope box", () => {
  const frag = (x, w, cy) => ({ bb: { x, y: cy - 0.03, w, h: 0.06, cx: x + w / 2, cy, confidence: 0.4 }, landmarks: null });
  const cands = [frag(0.5, 0.05, 0.5), frag(0.62, 0.08, 0.6), frag(0.1, 0.05, 0.2)]; // last is another lane
  const inLane = bb => bb.cy > 0.4 && bb.cy < 0.7;
  const r = laneSwimmerBox(cands, upper, lower, inLane, null, W, H);
  assert.equal(r.source, "detector");
  assert.ok(Math.abs(r.bb.y - 0.4) < 1e-9 && Math.abs(r.bb.y + r.bb.h - 0.7) < 1e-9);
  assert.ok(r.bb.x <= 0.5 && r.bb.x + r.bb.w >= 0.7);
});
