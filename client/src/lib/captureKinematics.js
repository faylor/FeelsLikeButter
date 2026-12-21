// --- Capture continuous, full-resolution pose for stroke kinematics ----------
// The per-frame pass works on a 640x360 copy of the video every 0.25 s, so a
// swimmer is ~100 px long and each stroke gets 4-6 unrelated snapshots. Here
// we take every frame (15 fps) over the best-tracked stretch of a few
// seconds, cut the swimmer's box out of the ORIGINAL video resolution, run
// pose in tracking (VIDEO) mode, and hand the run to analyseStroke(), which
// pieces the cycles together.

import { analyseStroke, kinematicsSummary } from "./kinematics.js";
import { poseCheck } from "./poseCheck.js";

const FPS = 15;
const MAX_WINDOW = 6.0;   // seconds of continuous frames
const MIN_WINDOW = 2.5;
const CROP_LONG = 768;    // crop is scaled so its long side is this many px

function seekTo(video, t) {
  return new Promise(res => {
    let done = false;
    const finish = () => { if (!done) { done = true; res(); } };
    video.onseeked = finish;
    video.currentTime = t;
    setTimeout(finish, 2500);
  });
}

// Longest stretch of tracked frames (gaps up to 0.6 s), as [t0, t1]
function bestWindow(frames) {
  const tr = frames.filter(f => f.tracked && f.box).sort((a, b) => a.timestamp - b.timestamp);
  let best = null, start = 0;
  for (let i = 1; i <= tr.length; i++) {
    if (i === tr.length || tr[i].timestamp - tr[i - 1].timestamp > 0.6) {
      const t0 = tr[start]?.timestamp, t1 = tr[i - 1]?.timestamp;
      if (t0 !== undefined && (!best || t1 - t0 > best[1] - best[0])) best = [t0, t1];
      start = i;
    }
  }
  if (!best || best[1] - best[0] < MIN_WINDOW) return null;
  if (best[1] - best[0] > MAX_WINDOW) {
    const mid = (best[0] + best[1]) / 2;
    best = [mid - MAX_WINDOW / 2, mid + MAX_WINDOW / 2];
  }
  return { range: best, tracked: tr };
}

// Swimmer box at time t, interpolated between tracked frames, then padded
// (more above: the recovering arm comes up out of the lane band)
function boxAt(tracked, t) {
  let a = tracked[0], b = tracked[tracked.length - 1];
  for (let i = 0; i + 1 < tracked.length; i++) {
    if (tracked[i].timestamp <= t && tracked[i + 1].timestamp >= t) { a = tracked[i]; b = tracked[i + 1]; break; }
  }
  const f = b.timestamp > a.timestamp ? (t - a.timestamp) / (b.timestamp - a.timestamp) : 0;
  const lerp = k => a.box[k] + f * (b.box[k] - a.box[k]);
  const x = lerp("x"), y = lerp("y"), w = lerp("w"), h = lerp("h");
  const x0 = Math.max(0, x - w * 0.15), x1 = Math.min(1, x + w * 1.15);
  const y0 = Math.max(0, y - h * 1.0), y1 = Math.min(1, y + h * 1.3);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [0, 11]];

// Draw a phase frame: the crop with the smoothed skeleton and phase angles
async function phaseImage(sample, smoothedLm, aspect, legend, title) {
  const img = new Image();
  await new Promise(res => { img.onload = res; img.onerror = res; img.src = `data:image/jpeg;base64,${sample.jpg}`; });
  const c = document.createElement("canvas");
  c.width = sample.cw; c.height = sample.ch;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { crop } = sample;
  // smoothed landmarks are in frame-height units: x / aspect -> normalised
  const P = l => l && { x: ((l.x / aspect - crop.x) / crop.w) * c.width, y: ((l.y - crop.y) / crop.h) * c.height };
  ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineCap = "round";
  BONES.forEach(([i, j]) => {
    const a = P(smoothedLm[i]), b = P(smoothedLm[j]);
    if (!a || !b) return;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  });
  ctx.fillStyle = "#FFFFFF";
  [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach(i => {
    const p = P(smoothedLm[i]); if (!p) return;
    ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
  });
  // Legend, top-left
  const rows = [title, ...legend.map(a => `${a.label}  ${a.deg}°`)];
  ctx.font = "bold 14px sans-serif";
  const bw = Math.max(...rows.map(r => ctx.measureText(r).width)) + 18;
  ctx.fillStyle = "rgba(0,0,0,0.62)"; ctx.fillRect(8, 8, bw, rows.length * 19 + 10);
  ctx.fillStyle = "#FFFFFF";
  rows.forEach((r, k) => ctx.fillText(r, 17, 27 + k * 19));
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

// trackedFrames: output of extractTrackedFrames (needs .tracked, .box, .timestamp)
// Returns { summary, kinematics, phaseFrames } or { reason } when not possible.
export async function extractKinematics(videoFile, trackedFrames, stroke, onProgress) {
  const win = bestWindow(trackedFrames || []);
  if (!win) return { reason: "Not enough continuous tracking (needs 2.5 s) to measure stroke cycles." };

  let poseModule;
  try {
    poseModule = await import("./pose.js");
    await poseModule.createVideoPoseDetector();
  } catch (e) {
    return { reason: `Pose detector unavailable: ${e.message}` };
  }

  const objUrl = URL.createObjectURL(videoFile);
  const video = document.createElement("video");
  video.src = objUrl; video.muted = true; video.playsInline = true; video.preload = "auto";
  await new Promise((res, rej) => {
    video.onloadedmetadata = res;
    video.onerror = () => rej(new Error("Video failed to load"));
    video.load();
    setTimeout(res, 10000);
  });
  const VW = video.videoWidth || 1280, VH = video.videoHeight || 720, aspect = VW / VH;

  const [t0, t1] = win.range;
  const times = [];
  for (let t = t0; t <= t1 + 1e-6; t += 1 / FPS) times.push(+t.toFixed(3));

  const samples = [];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  let lastTs = -1;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (onProgress) onProgress(i, times.length, `Measuring stroke: frame ${i + 1} / ${times.length}`);
    await seekTo(video, t);
    const crop = boxAt(win.tracked, t);
    const sw = crop.w * VW, sh = crop.h * VH;
    const scale = CROP_LONG / Math.max(sw, sh);
    canvas.width = Math.max(16, Math.round(sw * scale));
    canvas.height = Math.max(16, Math.round(sh * scale));
    ctx.drawImage(video, crop.x * VW, crop.y * VH, sw, sh, 0, 0, canvas.width, canvas.height);

    const ts = Math.max(lastTs + 1, Math.round(t * 1000)); lastTs = ts;
    let lm = null;
    try { lm = poseModule.detectPoseVideo(canvas, ts); } catch (e) { console.warn("[kin] pose error:", e.message); }
    // crop -> full-frame normalised
    const full = lm ? lm.map(l => ({ ...l, x: crop.x + l.x * crop.w, y: crop.y + l.y * crop.h })) : null;
    const ok = full && poseCheck(full, aspect).ok;
    samples.push({
      t, lm: ok ? full : null, crop,
      jpg: canvas.toDataURL("image/jpeg", 0.75).split(",")[1], cw: canvas.width, ch: canvas.height,
    });
  }
  URL.revokeObjectURL(objUrl);

  const k = analyseStroke(samples, { aspect });
  if (!k || !k.cycles) {
    return { reason: k?.reason || "Could not find stroke cycles", quality: k?.quality ?? 0 };
  }

  // One example frame per key phase, skeleton from the smoothed composite run
  const a = k.arm;
  const label = { entry: "Entry", catch: "Catch", finish: "Finish", recovery: "Recovery" };
  const phaseFrames = [];
  for (const [name, ph] of Object.entries(k.phases)) {
    if (!ph || ph.sample === null) continue;
    const s = samples[ph.sample], sm = k.smoothed[ph.sample];
    if (!s || !sm) continue;
    const legend = [
      [`elbow`, ph.angles[`elbow${a}`]],
      [`forearm from vertical`, ph.angles[`forearm${a}`]],
      [`body line`, ph.angles.bodyLine],
      [`head`, ph.angles.head],
    ].filter(([, d]) => d !== null && d !== undefined).map(([l, d]) => ({ label: l, deg: d }));
    phaseFrames.push({
      phase: name, timestamp: s.t, angles: legend, hasPose: true, tracked: true,
      data: await phaseImage(s, sm.lm, aspect, legend, `${label[name]} (${ph.pct}% of cycle)`),
      label: `${label[name]} -- from ${k.cycles} stroke cycles`,
    });
  }

  const { smoothed, ...kinematics } = k;
  return { kinematics, phaseFrames, summary: kinematicsSummary(k, stroke) };
}
