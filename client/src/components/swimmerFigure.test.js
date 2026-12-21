import { test } from "node:test";
import assert from "node:assert/strict";
import { figureGeometry, sanitizePose } from "./swimmerFigure.js";

test("early vertical forearm vs dropped elbow differ at the elbow", () => {
  const evf = figureGeometry({ leadUpperDeg: 30, leadForeDeg: 95, focus: "lead-elbow" });
  const dropped = figureGeometry({ leadUpperDeg: 55, leadForeDeg: -10, focus: "lead-elbow" });
  assert.equal(evf.focus.deg, 115);
  assert.ok(evf.leadHand.y > evf.leadElbow.y, "EVF: hand below elbow");
  assert.ok(dropped.leadHand.y < dropped.leadElbow.y, "dropped: elbow below hand");
});

test("head lift is the marked head angle", () => {
  assert.equal(figureGeometry({ headDeg: -35, focus: "head" }).focus.deg, 35);
});

test("bad input is clamped to a drawable pose", () => {
  const p = sanitizePose({ bodyDeg: "x", thighDeg: 999, focus: "nose" });
  assert.equal(p.bodyDeg, 4); assert.equal(p.thighDeg, 270); assert.equal(p.focus, "lead-elbow");
});
