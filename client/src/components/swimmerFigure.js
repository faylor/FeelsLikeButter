// --- Side-view swimmer figure geometry ------------------------------------------
// The technique reference used to be an SVG written by the model, which came
// out as the same arrow for "correct" and "incorrect". Now the model returns a
// few segment directions (a pose), and this file turns them into joint
// positions that SwimmerFigure.jsx draws -- same body every time, only the
// pose changes, so the difference is easy to see.
//
// Directions are in degrees, in the swimmer's frame, side view, head to the
// right:   0 = forward (towards the head)   90 = straight down (deeper)
//        -90 = straight up (out of the water)   180 = backward (towards feet)

export const VIEW = { w: 240, h: 140, surfaceY: 56 };

const SEG = { torso: 62, neck: 14, upperArm: 27, forearm: 25, thigh: 32, shin: 30 };

// Defaults: a neutral freestyle position
export const NEUTRAL_POSE = {
  bodyDeg: 4,       // hip drop: + means hips sit lower than shoulders
  headDeg: 5,       // neck: 0 in line with the body, negative = head lifted
  leadUpperDeg: 30, // underwater (pulling) arm
  leadForeDeg: 95,
  recUpperDeg: -120, // recovering arm, out of the water
  recForeDeg: 70,
  thighDeg: 176,
  shinDeg: 182,
  supine: false,    // true for backstroke (face up)
  focus: "lead-elbow",
};

const FOCI = ["lead-elbow", "lead-shoulder", "recovery-elbow", "head", "body", "knee", "none"];

const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : d);

// Make a model-supplied pose safe to draw
export function sanitizePose(p = {}) {
  const n = NEUTRAL_POSE;
  return {
    bodyDeg:      clamp(p.bodyDeg, -30, 45, n.bodyDeg),
    headDeg:      clamp(p.headDeg, -70, 60, n.headDeg),
    leadUpperDeg: clamp(p.leadUpperDeg, -180, 180, n.leadUpperDeg),
    leadForeDeg:  clamp(p.leadForeDeg, -180, 180, n.leadForeDeg),
    recUpperDeg:  clamp(p.recUpperDeg, -180, 180, n.recUpperDeg),
    recForeDeg:   clamp(p.recForeDeg, -180, 180, n.recForeDeg),
    thighDeg:     clamp(p.thighDeg, 90, 270, n.thighDeg),
    shinDeg:      clamp(p.shinDeg, 90, 270, n.shinDeg),
    supine:       !!p.supine,
    focus:        FOCI.includes(p.focus) ? p.focus : n.focus,
  };
}

const rad = d => d * Math.PI / 180;
const step = (p, deg, len) => ({ x: p.x + Math.cos(rad(deg)) * len, y: p.y + Math.sin(rad(deg)) * len });

// Inside angle at joint b of a-b-c, in whole degrees
export function jointAngle(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
  return Math.round(Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI);
}

// Joint positions in VIEW coordinates (y down) plus the focus angle.
export function figureGeometry(pose) {
  const p = sanitizePose(pose);
  const shoulder = { x: 158, y: VIEW.surfaceY + 3 };
  const hip = step(shoulder, 180 - p.bodyDeg, SEG.torso);
  const bodyDir = Math.atan2(shoulder.y - hip.y, shoulder.x - hip.x) * 180 / Math.PI; // hip -> shoulder
  const head = step(shoulder, bodyDir + p.headDeg, SEG.neck + 13);
  const leadElbow = step(shoulder, p.leadUpperDeg, SEG.upperArm);
  const leadHand = step(leadElbow, p.leadForeDeg, SEG.forearm);
  const recElbow = step(shoulder, p.recUpperDeg, SEG.upperArm);
  const recHand = step(recElbow, p.recForeDeg, SEG.forearm);
  const knee = step(hip, p.thighDeg, SEG.thigh);
  const ankle = step(knee, p.shinDeg, SEG.shin);
  const g = { shoulder, hip, head, leadElbow, leadHand, recElbow, recHand, knee, ankle, supine: p.supine };

  const ahead = step(shoulder, bodyDir, 30); // a point along the body line, forward
  const focus = {
    "lead-elbow":     () => ({ at: leadElbow, a: shoulder, c: leadHand, label: "elbow" }),
    "recovery-elbow": () => ({ at: recElbow, a: shoulder, c: recHand, label: "elbow" }),
    "lead-shoulder":  () => ({ at: shoulder, a: hip, c: leadElbow, label: "shoulder" }),
    "head":           () => ({ at: shoulder, a: ahead, c: head, label: "head" }),
    "body":           () => ({ at: hip, a: { x: hip.x + 40, y: hip.y }, c: shoulder, label: "hips" }),
    "knee":           () => ({ at: knee, a: hip, c: ankle, label: "knee" }),
    "none":           () => null,
  }[p.focus]();
  if (focus) {
    focus.deg = jointAngle(focus.a, focus.at, focus.c);
    if (p.focus === "head" || p.focus === "body") focus.deg = Math.abs(focus.deg);
  }
  return { ...g, focus };
}
