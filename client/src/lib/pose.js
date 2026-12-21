// --- MediaPipe Pose for swimming kinematics ----------------------------------
// @mediapipe/tasks-vision is declared external in vite.config.js
// and mapped to CDN via importmap in index.html
// This means the import below works at runtime but is not bundled by Rollup

import { PoseLandmarker, ObjectDetector, FilesetResolver } from "@mediapipe/tasks-vision";

const WASM_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
// Full (not lite) pose model: swimmers are small, flat and half under water,
// so the extra accuracy matters more than the extra few MB.
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
// General object detector, used to find people. MediaPipe Pose finds a person
// from their face and upper body first, which fails for a swimmer lying flat
// with their face in the water; a COCO "person" detector does not need a face.
const DETECTOR_URL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";

const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13,    R_ELBOW: 14,
  L_WRIST: 15,    R_WRIST: 16,
  L_HIP: 23,      R_HIP: 24,
  L_KNEE: 25,     R_KNEE: 26,
  L_ANKLE: 27,    R_ANKLE: 28,
};

const SKELETON = [
  [LM.L_SHOULDER, LM.R_SHOULDER],
  [LM.L_SHOULDER, LM.L_ELBOW], [LM.L_ELBOW, LM.L_WRIST],
  [LM.R_SHOULDER, LM.R_ELBOW], [LM.R_ELBOW, LM.R_WRIST],
  [LM.L_SHOULDER, LM.L_HIP],   [LM.R_SHOULDER, LM.R_HIP],
  [LM.L_HIP,      LM.R_HIP],
  [LM.L_HIP,      LM.L_KNEE],  [LM.L_KNEE, LM.L_ANKLE],
  [LM.R_HIP,      LM.R_KNEE],  [LM.R_KNEE, LM.R_ANKLE],
];

function angleBetween(a, b, c) {
  const ab = { x: a.x - b.x, y: a.y - b.y };
  const cb = { x: c.x - b.x, y: c.y - b.y };
  const dot = ab.x * cb.x + ab.y * cb.y;
  const mag = Math.sqrt(ab.x**2 + ab.y**2) * Math.sqrt(cb.x**2 + cb.y**2);
  if (mag < 0.0001) return null;
  return Math.round(Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180 / Math.PI);
}

export function getPoseBoundingBox(landmarks, padding = 0.15) {
  const vis = landmarks.filter(l => (l.visibility || 0) > 0.25);
  if (vis.length < 5) return null;
  const xs = vis.map(l => l.x), ys = vis.map(l => l.y);
  const minX = Math.max(0, Math.min(...xs) - padding);
  const maxX = Math.min(1, Math.max(...xs) + padding);
  const minY = Math.max(0, Math.min(...ys) - padding);
  const maxY = Math.min(1, Math.max(...ys) + padding);
  const core = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP];
  const conf = core.reduce((s, i) => s + (landmarks[i]?.visibility || 0), 0) / core.length;
  return {
    x: minX, y: minY, w: maxX - minX, h: maxY - minY,
    cx: (minX + maxX) / 2, cy: (minY + maxY) / 2,
    confidence: conf,
  };
}

function getAngles(stroke, lm) {
  const angles = [];
  const add = (label, a, b, c) => {
    const pa = lm[a], pb = lm[b], pc = lm[c];
    if (!pa || !pb || !pc) return;
    if ((pa.visibility||0) < 0.5 || (pb.visibility||0) < 0.5 || (pc.visibility||0) < 0.5) return;
    const deg = angleBetween(pa, pb, pc);
    if (deg !== null) angles.push({ label, deg, x: pb.x, y: pb.y });
  };

  // Body line: hip-to-shoulder against the horizontal (hip drop). The old
  // "body" angle used the shoulder line, which from the side is meaningless.
  const ls = lm[LM.L_SHOULDER], rs = lm[LM.R_SHOULDER], lh0 = lm[LM.L_HIP], rh0 = lm[LM.R_HIP];
  if ([ls, rs, lh0, rh0].every(l => l && (l.visibility||0) > 0.5)) {
    const sx = (ls.x + rs.x) / 2, sy = (ls.y + rs.y) / 2, hx = (lh0.x + rh0.x) / 2, hy = (lh0.y + rh0.y) / 2;
    // aspect 16:9 so the angle matches what you see
    const deg = Math.round(Math.abs(Math.atan2(hy - sy, Math.abs(sx - hx) * 16 / 9)) * 180 / Math.PI);
    angles.push({ label: "body-line", deg, x: (sx + hx) / 2, y: (sy + hy) / 2 });
  }

  if (stroke === "Freestyle" || stroke === "Backstroke") {
    add("L-elbow",    LM.L_SHOULDER, LM.L_ELBOW,    LM.L_WRIST);
    add("R-elbow",    LM.R_SHOULDER, LM.R_ELBOW,    LM.R_WRIST);
    add("L-shoulder", LM.L_ELBOW,    LM.L_SHOULDER, LM.L_HIP);
    add("R-shoulder", LM.R_ELBOW,    LM.R_SHOULDER, LM.R_HIP);
    // (hip rotation can't be measured from a side view -- not shown)
  }
  if (stroke === "Breaststroke") {
    add("L-elbow", LM.L_SHOULDER, LM.L_ELBOW, LM.L_WRIST);
    add("R-elbow", LM.R_SHOULDER, LM.R_ELBOW, LM.R_WRIST);
    add("L-knee",  LM.L_HIP,      LM.L_KNEE,  LM.L_ANKLE);
    add("R-knee",  LM.R_HIP,      LM.R_KNEE,  LM.R_ANKLE);
  }
  if (stroke === "Butterfly") {
    add("L-elbow", LM.L_SHOULDER, LM.L_ELBOW, LM.L_WRIST);
    add("R-elbow", LM.R_SHOULDER, LM.R_ELBOW, LM.R_WRIST);
    add("L-hip",   LM.L_SHOULDER, LM.L_HIP,   LM.L_KNEE);
    add("R-hip",   LM.R_SHOULDER, LM.R_HIP,   LM.R_KNEE);
  }
  return angles;
}

export function drawPoseOverlay(ctx, landmarks, W, H, stroke) {
  if (!landmarks?.length) return [];

  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  SKELETON.forEach(([a, b]) => {
    const la = landmarks[a], lb = landmarks[b];
    if (!la || !lb || (la.visibility||0) < 0.25 || (lb.visibility||0) < 0.25) return;
    ctx.beginPath();
    ctx.moveTo(la.x * W, la.y * H);
    ctx.lineTo(lb.x * W, lb.y * H);
    ctx.stroke();
  });

  Object.values(LM).forEach(idx => {
    const l = landmarks[idx];
    if (!l || (l.visibility||0) < 0.25) return;
    ctx.fillStyle = (l.visibility||0) > 0.65 ? "#FFFFFF" : "rgba(255,255,255,0.4)";
    ctx.beginPath();
    ctx.arc(l.x * W, l.y * H, 4.5, 0, Math.PI * 2);
    ctx.fill();
  });

  const angles = getAngles(stroke, landmarks);

  // Mark each measured joint with a small ring, and list the angles in a
  // legend in the top-left corner -- labels at the joints overlapped.
  ctx.strokeStyle = "#E63946"; ctx.lineWidth = 2;
  angles.forEach(({ x, y }) => { ctx.beginPath(); ctx.arc(x * W, y * H, 8, 0, Math.PI * 2); ctx.stroke(); });
  if (angles.length) {
    ctx.font = "bold 12px sans-serif";
    const rows = angles.map(a => `${a.label}  ${a.deg}°`);
    const bw = Math.max(...rows.map(r => ctx.measureText(r).width)) + 16;
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(6, 6, bw, rows.length * 17 + 8);
    ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "left";
    rows.forEach((r, k) => ctx.fillText(r, 14, 22 + k * 17));
  }

  return angles;
}

// --- Singleton detectors -----------------------------------------------------
let detector    = null;
let initPromise = null;
let personDetector = null;

export async function initPoseDetector() {
  if (detector) return detector;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    console.log("[pose] creating PoseLandmarker...");
    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
    detector = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
      runningMode: "IMAGE",
      numPoses: 3,
      // Defaults are 0.5 -- too strict for swimmers in splash
      minPoseDetectionConfidence: 0.3,
      minPosePresenceConfidence: 0.3,
    });
    try {
      personDetector = await ObjectDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: DETECTOR_URL, delegate: "GPU" },
        runningMode: "IMAGE",
        scoreThreshold: 0.15,
        maxResults: 8,
        categoryAllowlist: ["person"],
      });
    } catch (e) {
      console.warn("[pose] person detector unavailable -- pose only:", e.message);
    }
    console.log("[pose] ready");
    return detector;
  })();

  return initPromise;
}

export async function detectPoses(canvas) {
  const det = await initPoseDetector();
  const result = det.detect(canvas);
  const poses  = result?.landmarks || [];
  console.log(`[pose] ${poses.length} pose(s) detected`);
  return poses;
}

export function closestPose(poses, targetCx, targetCy) {
  if (!poses?.length) return null;
  let best = null, bestDist = Infinity;
  poses.forEach(landmarks => {
    const bb = getPoseBoundingBox(landmarks);
    if (!bb || bb.confidence < 0.3) return;
    const dist = Math.hypot(bb.cx - targetCx, bb.cy - targetCy);
    if (dist < bestDist) { bestDist = dist; best = { landmarks, bb }; }
  });
  return best;
}

// --- Swimmer detection: person boxes first, then pose inside each box --------
// Returns [{ bb, landmarks }] where bb is { x, y, w, h, cx, cy, confidence }
// in normalised frame coordinates and landmarks may be null when the box was
// found but no pose could be fitted (the swimmer can still be tracked).
const CROP_SIZE = 384; // pose input: each person box is enlarged to this

function boxToBb(x, y, w, h, confidence) {
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, confidence };
}

function poseInBox(det, canvas, box) {
  const W = canvas.width, H = canvas.height;
  // Pad the box (arms reach outside it) and make it square-ish for the model
  const padX = box.w * 0.25 + 0.02, padY = box.h * 0.5 + 0.03;
  const x0 = Math.max(0, box.x - padX), y0 = Math.max(0, box.y - padY);
  const x1 = Math.min(1, box.x + box.w + padX), y1 = Math.min(1, box.y + box.h + padY);
  const sw = (x1 - x0) * W, sh = (y1 - y0) * H;
  if (sw < 8 || sh < 8) return null;
  const scale = CROP_SIZE / Math.max(sw, sh);
  const crop = document.createElement("canvas");
  crop.width = Math.round(sw * scale); crop.height = Math.round(sh * scale);
  crop.getContext("2d").drawImage(canvas, x0 * W, y0 * H, sw, sh, 0, 0, crop.width, crop.height);
  const res = det.detect(crop);
  const lms = res?.landmarks?.[0];
  if (!lms) return null;
  // Map back to full-frame normalised coordinates
  return lms.map(l => ({ ...l, x: x0 + l.x * (x1 - x0), y: y0 + l.y * (y1 - y0) }));
}

export async function detectSwimmers(canvas) {
  const det = await initPoseDetector();
  const out = [];
  if (personDetector) {
    const W = canvas.width, H = canvas.height;
    const dets = personDetector.detect(canvas)?.detections || [];
    for (const d of dets) {
      const b = d.boundingBox;
      const score = d.categories?.[0]?.score ?? 0;
      const box = boxToBb(b.originX / W, b.originY / H, b.width / W, b.height / H, score);
      let landmarks = null;
      try { landmarks = poseInBox(det, canvas, box); } catch (e) { console.warn("[pose] crop pose failed:", e.message); }
      const poseBb = landmarks ? getPoseBoundingBox(landmarks, 0.05) : null;
      // Keep the detector's box (reliable); confidence is the better of the two
      out.push({
        bb: { ...box, confidence: Math.max(score, poseBb?.confidence || 0) },
        landmarks: poseBb ? landmarks : null,
      });
    }
  }
  if (!out.length) {
    // Fall back to whole-frame pose (the old behaviour)
    (det.detect(canvas)?.landmarks || []).forEach(lms => {
      const bb = getPoseBoundingBox(lms);
      if (bb) out.push({ bb, landmarks: lms });
    });
  }
  console.log(`[pose] ${out.length} swimmer(s) detected`);
  return out;
}

// --- Video-mode pose for continuous frames -------------------------------------
// In VIDEO mode MediaPipe tracks the pose from one frame to the next, which
// is steadier than detecting it from scratch on every frame. A separate
// instance, because one landmarker can't switch modes.
let videoDetector = null;

export async function createVideoPoseDetector() {
  await initPoseDetector(); // loads the WASM
  if (videoDetector) { try { videoDetector.close(); } catch {} }
  const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
  videoDetector = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.3,
    minPosePresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
  });
  return videoDetector;
}

// image: canvas; timestampMs must increase from call to call
export function detectPoseVideo(image, timestampMs) {
  if (!videoDetector) return null;
  return videoDetector.detectForVideo(image, timestampMs)?.landmarks?.[0] || null;
}
