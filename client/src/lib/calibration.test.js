import { test } from "node:test";
import assert from "node:assert/strict";
import {
  homographyFromPoints, applyH, invertH, keyframeCalibration,
  interpolateCalibration, imageToPool, laneLineInImage, isInLane,
} from "./calibration.js";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// A synthetic camera: a known perspective mapping from pool metres to image.
const CAMERA = [0.03, 0.004, 0.1, -0.002, 0.08, 0.3, 0.001, 0.02, 1];
const project = (H, x, y) => applyH(H, { x, y });

test("homography maps the four source points onto the destinations", () => {
  const src = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }];
  const dst = [{ x: 0.1, y: 0.2 }, { x: 0.9, y: 0.25 }, { x: 0.05, y: 0.7 }, { x: 0.95, y: 0.8 }];
  const H = homographyFromPoints(src, dst);
  src.forEach((p, i) => { const q = applyH(H, p); close(q.x, dst[i].x); close(q.y, dst[i].y); });
  const Hi = invertH(H);
  dst.forEach((p, i) => { const q = applyH(Hi, p); close(q.x, src[i].x); close(q.y, src[i].y); });
});

test("degenerate points give null", () => {
  const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }];
  assert.equal(homographyFromPoints(pts, pts), null);
});

function keyframe(H, left, right, laneWidth, time = 0, marks = { left, right }) {
  return {
    time,
    marks,
    upper: { p1: project(H, right, 0), p2: project(H, left, 0) }, // drag direction shouldn't matter
    lower: { p1: project(H, left, laneWidth), p2: project(H, right, laneWidth) },
  };
}

test("keyframe calibration recovers pool metres from the image", () => {
  const kf = keyframe(CAMERA, 5, 15, 2.5);
  const cal = keyframeCalibration(kf, 2.5);
  assert.ok(cal.metric);
  const img = project(CAMERA, 11.2, 1.3);
  const w = imageToPool(cal, img);
  close(w.x, 11.2, 1e-6); close(w.y, 1.3, 1e-6);
});

test("without marks the lane is still exact but not metric", () => {
  const kf = keyframe(CAMERA, 5, 15, 2.5, 0, {});
  const cal = keyframeCalibration(kf, 2.5);
  assert.equal(cal.metric, false);
  assert.ok(isInLane(cal, project(CAMERA, 8, 1.2), 0));
  assert.ok(!isInLane(cal, project(CAMERA, 8, 3.4), 0.5));   // next lane down
  assert.ok(!isInLane(cal, project(CAMERA, 8, -1.0), 0.5));  // next lane up
});

test("lane lines pass through the drawn rope endpoints", () => {
  const cal = keyframeCalibration(keyframe(CAMERA, 5, 15, 2.5), 2.5);
  const line = laneLineInImage(cal, 0);
  const p = project(CAMERA, 5, 0), q = project(CAMERA, 15, 0);
  const yAt = x => line.y1 + (line.y2 - line.y1) * x;
  close(yAt(p.x), p.y, 1e-9); close(yAt(q.x), q.y, 1e-9);
});

test("interpolation between keyframes of a panning camera", () => {
  // Camera B = camera A panned: compose with an image-space shift.
  const shift = dx => [1, 0, dx, 0, 1, 0, 0, 0, 1];
  const mul = (A, B) => {
    const C = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
      C.push(A[r*3]*B[c] + A[r*3+1]*B[3+c] + A[r*3+2]*B[6+c]);
    return C.map(v => v / C[8]);
  };
  const camA = CAMERA, camB = mul(shift(-0.2), CAMERA), camMid = mul(shift(-0.1), CAMERA);
  const kfs = [keyframe(camA, 5, 15, 2.5, 0), keyframe(camB, 10, 20, 2.5, 4)];
  const cal = interpolateCalibration(kfs, 2, 2.5);
  assert.ok(cal.metric);
  const w = imageToPool(cal, project(camMid, 12, 1.0));
  close(w.x, 12, 1e-6); close(w.y, 1.0, 1e-6);
});

test("frames before race start use the race-start keyframe", () => {
  const kfs = [keyframe(CAMERA, 0, 5, 2.5, 0.5), keyframe(CAMERA, 5, 15, 2.5, 5.5)];
  const cal = interpolateCalibration(kfs, 1, 2.5, 5.5);
  close(cal.worldPts[0].x, 5);
});

test("keyframes with only one rope are ignored", () => {
  assert.equal(interpolateCalibration([{ time: 0, upper: { p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } } }], 0), null);
});

test("refit moves the lane onto snapped rope lines", async () => {
  const { refitCalibration } = await import("./calibration.js");
  const cal = keyframeCalibration(keyframe(CAMERA, 5, 15, 2.5), 2.5);
  const up = laneLineInImage(cal, 0), lo = laneLineInImage(cal, 2.5);
  const shift = L => ({ ...L, y1: L.y1 + 0.05, y2: L.y2 + 0.05 });
  const re = refitCalibration(cal, shift(up), shift(lo));
  const nu = laneLineInImage(re, 0);
  close(nu.y1, up.y1 + 0.05, 1e-6); close(nu.y2, up.y2 + 0.05, 1e-6);
});
