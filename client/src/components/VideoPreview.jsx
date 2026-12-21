import { useState, useEffect, useRef } from "react";
import { T } from "../tokens.js";
import { Rule, Label, Btn } from "./ui.jsx";
import { extractPreviewFrames, extractRopeKeyframes } from "../lib/video.js";
import { keyframeCalibration, interpolateCalibration, isInLane, DEFAULT_LANE_WIDTH } from "../lib/calibration.js";

const BOX_COLORS = ["#E63946", "#2196F3", "#FF9800", "#9C27B0"];

// --- Single rope drawing canvas ----------------------------------------------
function RopeCanvas({ frame, lines, onChange }) {
  const canvasRef = useRef();
  const [drawing, setDrawing] = useState(null);
  const [startPt, setStartPt] = useState(null);
  const [liveEnd, setLiveEnd] = useState(null);
  const CW = 640, CH = 360;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frame) return;
    const ctx = canvas.getContext("2d");
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, CW, CH);
      ctx.drawImage(img, 0, 0, CW, CH);
      const drawLine = (line, color, label) => {
        if (!line) return;
        ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(line.x1 * CW, line.y1 * CH);
        ctx.lineTo(line.x2 * CW, line.y2 * CH);
        ctx.stroke();
        ctx.fillStyle = color; ctx.font = "bold 11px sans-serif";
        const tw = ctx.measureText(label).width;
        ctx.fillRect(line.x1 * CW, line.y1 * CH - 18, tw + 8, 18);
        ctx.fillStyle = "#000"; ctx.fillText(label, line.x1 * CW + 4, line.y1 * CH - 4);
        // Calibration points: the ends of the drag
        [line.p1, line.p2].forEach(p => {
          if (!p) return;
          ctx.fillStyle = color; ctx.strokeStyle = "#000"; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(p.x * CW, p.y * CH, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        });
      };
      drawLine(lines.upper, "#FFD600", "Upper");
      drawLine(lines.lower, "#00E5FF", "Lower");
      if (drawing && startPt && liveEnd) {
        const col = drawing === "upper" ? "#FFD600" : "#00E5FF";
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(startPt.x, startPt.y); ctx.lineTo(liveEnd.x, liveEnd.y);
        ctx.stroke(); ctx.setLineDash([]);
      }
      if (!lines.upper && !lines.lower && !drawing) {
        ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillRect(0, CH/2 - 16, CW, 32);
        ctx.fillStyle = "#fff"; ctx.font = "12px sans-serif"; ctx.textAlign = "center";
        ctx.fillText("Draw upper + lower rope", CW/2, CH/2 + 4); ctx.textAlign = "left";
      }
    };
    img.src = `data:image/jpeg;base64,${frame.data}`;
  }, [frame, lines, drawing, startPt, liveEnd]);

  const getPos = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const sx = CW / r.width, sy = CH / r.height;
    const touch = e.touches?.[0] ?? e.changedTouches?.[0];
    return { x: ((touch ? touch.clientX : e.clientX) - r.left) * sx,
             y: ((touch ? touch.clientY : e.clientY) - r.top ) * sy };
  };
  const onDown = (e) => { if (!drawing) return; e.preventDefault(); setStartPt(getPos(e)); setLiveEnd(null); };
  const onMove = (e) => { if (!drawing || !startPt) return; e.preventDefault(); setLiveEnd(getPos(e)); };
  const onUp   = (e) => {
    if (!drawing || !startPt) return;
    const end = getPos(e);
    if (Math.hypot(end.x - startPt.x, end.y - startPt.y) > 10) {
      // Extrapolate the drawn line to full canvas width (x=0 to x=1)
      // so partial drags still produce a full-width rope line
      const dx = end.x - startPt.x;
      const dy = end.y - startPt.y;
      let x1n = 0, y1n, x2n = 1, y2n;
      if (Math.abs(dx) < 1) {
        // Near-vertical drag -- use horizontal line at midpoint Y
        const midY = (startPt.y + end.y) / 2;
        y1n = midY / CH; y2n = midY / CH;
      } else {
        const slope = dy / dx;
        // Y at x=0: startPt.y - slope * startPt.x
        y1n = (startPt.y - slope * startPt.x) / CH;
        // Y at x=CW: startPt.y + slope * (CW - startPt.x)
        y2n = (startPt.y + slope * (CW - startPt.x)) / CH;
      }
      // Clamp to canvas bounds
      y1n = Math.max(0.01, Math.min(0.99, y1n));
      y2n = Math.max(0.01, Math.min(0.99, y2n));
      // Keep the raw drag endpoints too: they are the calibration points
      // (the two marks the user dragged between on this rope)
      const p1 = { x: startPt.x / CW, y: startPt.y / CH };
      const p2 = { x: end.x / CW, y: end.y / CH };
      onChange({ ...lines, [drawing]: { x1: x1n, y1: y1n, x2: x2n, y2: y2n, p1, p2 } });
    }
    setDrawing(null); setStartPt(null); setLiveEnd(null);
  };

  const btn = (which, col) => ({
    flex: 1, padding: "9px 6px",
    border: `2px solid ${drawing === which ? col : lines[which] ? col+"99" : T.rule}`,
    background: drawing === which ? col : "none",
    color: drawing === which ? "#000" : lines[which] ? col : T.mid,
    cursor: "pointer", fontSize: 11, fontWeight: 500,
    fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif",
  });

  return (
    // overscroll-behavior prevents browser back-swipe from stealing the touch
    <div style={{ overscrollBehavior: "none", touchAction: "none" }}>
      <canvas ref={canvasRef} width={CW} height={CH}
        style={{ width: "100%", display: "block", cursor: drawing ? "crosshair" : "default",
          touchAction: "none", border: `2px solid ${drawing ? "#fff" : T.rule}`,
          overscrollBehavior: "none" }}
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp}
        onTouchStart={onDown} onTouchMove={onMove} onTouchEnd={onUp}
      />
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button onClick={() => setDrawing(d => d === "upper" ? null : "upper")} style={btn("upper", "#FFD600")}>
          {drawing === "upper" ? "Drawing..." : lines.upper ? "Redraw upper" : "Draw upper rope"}
        </button>
        <button onClick={() => setDrawing(d => d === "lower" ? null : "lower")} style={btn("lower", "#00E5FF")}>
          {drawing === "lower" ? "Drawing..." : lines.lower ? "Redraw lower" : "Draw lower rope"}
        </button>
      </div>
    </div>
  );
}

// --- Keyframe editor modal ---------------------------------------------------
const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";

function KeyframeEditor({ kf, onSave, onClose, lastMarks }) {
  const [lines, setLines] = useState({ upper: kf.upper, lower: kf.lower });
  const [marks, setMarks] = useState(kf.marks || lastMarks || { left: "", right: "" });
  const markInput = (key, label) => (
    <label style={{ flex: 1, fontFamily: FONT, fontSize: 11, color: "rgba(255,255,255,0.75)" }}>
      {label}
      <input type="number" inputMode="decimal" step="0.5" value={marks[key] ?? ""}
        onChange={e => setMarks(m => ({ ...m, [key]: e.target.value }))}
        placeholder="m"
        style={{ display: "block", width: "100%", marginTop: 4, padding: "6px 8px", fontSize: 13, boxSizing: "border-box" }} />
    </label>
  );
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.92)", zIndex: 300, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: "rgba(255,255,255,0.7)", marginBottom: 10 }}>
        Ropes at {kf.time.toFixed(1)}s -- drag along each rope between the same two marks
      </div>
      <div style={{ width: "100%", maxWidth: 520 }}>
        <RopeCanvas frame={kf} lines={lines} onChange={setLines} />
        <div style={{ fontFamily: FONT, fontSize: 11, color: "rgba(255,255,255,0.6)", margin: "10px 0 6px", lineHeight: 1.5 }}>
          Optional: distance from the start wall of the marks at the left and right ends of your drags
          (walls, 5 m float colour changes, 15 m marks). With these, speed and position are in metres.
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {markInput("left", "Left end (m)")}
          {markInput("right", "Right end (m)")}
        </div>
      </div>
      <div style={{ display: "flex", gap: 12, marginTop: 14 }}>
        <button onClick={() => {
          console.log(`[KeyframeEditor] saving at ${kf.time.toFixed(1)}s:`, lines);
          onSave({ ...lines, marks }); onClose();
        }}
          style={{ background: T.dark, border: "none", color: "#fff", padding: "10px 24px", fontSize: 12, cursor: "pointer", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>
          Save
        </button>
        <button onClick={onClose}
          style={{ background: "none", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", padding: "10px 24px", fontSize: 12, cursor: "pointer", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// --- Step 2: Rope keyframes --------------------------------------------------
function RopeKeyframesStep({ videoFile, initialSeed, onConfirm, onBack }) {
  const [keyframes, setKeyframes]   = useState([]);
  const [loading, setLoading]       = useState(true);
  const [loadMsg, setLoadMsg]       = useState("Extracting keyframes...");
  const [editing, setEditing]       = useState(null);
  const [error, setError]           = useState(null);
  const [raceStartIdx, setRaceStartIdx] = useState(null); // index of race-start keyframe
  const [laneWidth, setLaneWidth]   = useState(DEFAULT_LANE_WIDTH);

  useEffect(() => {
    if (!videoFile) return;
    setLoading(true);
    extractRopeKeyframes(
      videoFile, 5.0, initialSeed,
      (msg) => setLoadMsg(msg)
    )
      .then(kfs => { setKeyframes(kfs); setLoading(false); })
      .catch(e  => { setError(e.message); setLoading(false); });
  }, [videoFile]);

  const saveKf = (idx, lines) =>
    setKeyframes(prev => prev.map((kf, i) => i === idx ? { ...kf, ...lines } : kf));

  const bothDrawn = kf => kf.upper && kf.lower;
  const lw = parseFloat(laneWidth) > 0.5 ? parseFloat(laneWidth) : DEFAULT_LANE_WIDTH;
  const calOf = kf => keyframeCalibration(kf, lw);
  const lastMarks = [...keyframes].reverse().find(k => k.marks?.left !== undefined && k.marks?.left !== "")?.marks;
  const readyCount = keyframes.filter(bothDrawn).length;

  if (loading) return (
    <div style={{ padding: "80px 24px", textAlign: "center" }}>
      <div style={{ width: 32, height: 1, background: T.dark, margin: "0 auto 32px" }} />
      <Label style={{ display: "block", color: T.black, marginBottom: 12 }}>Detecting Lane Ropes</Label>
      <p style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.muted }}>{loadMsg}</p>
    </div>
  );

  return (
    <div style={{ background: T.white, minHeight: "100vh", paddingBottom: 160, overscrollBehavior: "none" }}>
      <div style={{ padding: "24px 24px 16px" }}>
        <button onClick={onBack} style={{ background: "none", border: "none", cursor: "pointer", padding: "0 0 12px", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.mid, letterSpacing: "0.06em", textTransform: "uppercase" }}>
          &larr; Back
        </button>
        <Label style={{ color: T.red, marginBottom: 4 }}>Step 1 of 2 -- Lane Ropes</Label>
        <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 20, fontWeight: 300, color: T.black, marginBottom: 8 }}>
          Mark Lane Boundaries
        </div>
        <Rule />
        <p style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.muted, lineHeight: 1.6, margin: "12px 0 0" }}>
          Tap <strong>Adjust</strong> on each frame. Drag along the upper rope and then the lower rope of your
          swimmer's lane, starting and ending at the same two marks on both ropes. This calibrates the pool view,
          so the lane follows the camera's perspective. More keyframes means better tracking when the camera pans.
        </p>
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontFamily: FONT, fontSize: 12, color: T.mid }}>
          Lane width (m)
          <input type="number" inputMode="decimal" step="0.1" min="1" value={laneWidth}
            onChange={e => setLaneWidth(e.target.value)}
            style={{ width: 70, padding: "4px 6px", fontSize: 12 }} />
        </label>
        {readyCount === 0 && (
          <div style={{ marginTop: 10, padding: "8px 12px", background: "#FFF0F0", borderLeft: `3px solid ${T.red}`, fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.red }}>
            Draw ropes on at least one keyframe to continue
          </div>
        )}
      </div>

      {error && (
        <div style={{ margin: "0 16px 12px", padding: "10px 14px", background: "#FFF0F0", borderLeft: `3px solid ${T.red}`, fontSize: 12, color: T.red, fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>{error}</div>
      )}

      {/* Keyframe grid */}
      <div style={{ padding: "0 12px", display: "flex", flexDirection: "column", gap: 12 }}>
        {keyframes.map((kf, i) => {
          const ok = bothDrawn(kf);
          const isRaceStart = raceStartIdx === i;
          return (
            <div key={i} style={{ border: `2px solid ${isRaceStart ? "#E63946" : ok ? "#007A5E" : T.rule}`, position: "relative" }}>
              <KeyframeThumbnail kf={kf} />
              {/* Header bar */}
              <div style={{ position: "absolute", top: 0, left: 0, right: 0, display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 8px", background: "rgba(0,0,0,0.55)" }}>
                <span style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 10, color: "#fff" }}>
                  {kf.time.toFixed(1)}s
                </span>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {/* Race start toggle */}
                  <button onClick={() => setRaceStartIdx(i === raceStartIdx ? null : i)}
                    style={{ background: isRaceStart ? "#E63946" : "rgba(255,255,255,0.15)", border: "none", color: "#fff", padding: "2px 8px", fontSize: 10, cursor: "pointer", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", borderRadius: 2 }}>
                    {isRaceStart ? "Race start" : "Mark start"}
                  </button>
                  <span style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 10, color: ok ? "#00E676" : "#FFD600" }}>
                    {ok ? (calOf(kf)?.metric ? "Calibrated (m)" : calOf(kf) ? "Ropes set" : "Redraw ropes") : kf.upper || kf.lower ? "Partial" : "Not drawn"}
                  </span>
                </div>
              </div>
              <button onClick={() => setEditing(i)}
                style={{ position: "absolute", bottom: 6, right: 6, background: T.dark, border: "none", color: "#fff", padding: "5px 12px", fontSize: 11, cursor: "pointer", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>
                Adjust
              </button>
            </div>
          );
        })}
      </div>

      {/* Editor modal */}
      {editing !== null && keyframes[editing] && (
        <KeyframeEditor
          kf={keyframes[editing]}
          lastMarks={lastMarks}
          onSave={(lines) => saveKf(editing, lines)}
          onClose={() => setEditing(null)}
        />
      )}

      {/* Action bar */}
      <div style={{ position: "fixed", bottom: 72, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 480, background: T.white, borderTop: `1px solid ${T.rule}`, padding: "14px 16px" }}>
        <Btn onClick={() => onConfirm(keyframes, raceStartIdx !== null ? keyframes[raceStartIdx].time : null, lw)}
          style={{ opacity: readyCount > 0 ? 1 : 0.4, pointerEvents: readyCount > 0 ? "auto" : "none" }}>
          {readyCount > 0 ? `Confirm ${keyframes.length} keyframes -- Next` : "Draw ropes on at least one frame first"}
        </Btn>
        <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 11, color: T.muted, textAlign: "center", marginTop: 6 }}>
          {raceStartIdx !== null
            ? `Tweening from ${keyframes[raceStartIdx].time.toFixed(1)}s (race start). Frames before this use fixed ropes.`
            : "Tap \"Mark start\" on the frame where the race begins for accurate early-race ropes."}
        </div>
      </div>
    </div>
  );
}

// Thumbnail with rope lines drawn on it
function KeyframeThumbnail({ kf }) {
  const canvasRef = useRef();
  const CW = 320, CH = 180;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !kf?.data) return;
    const ctx = canvas.getContext("2d");
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, CW, CH);
      const drawL = (line, col) => {
        if (!line) return;
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(line.x1*CW, line.y1*CH); ctx.lineTo(line.x2*CW, line.y2*CH); ctx.stroke();
      };
      drawL(kf.upper, "#FFD600");
      drawL(kf.lower, "#00E5FF");
    };
    img.src = `data:image/jpeg;base64,${kf.data}`;
  }, [kf]);
  return <canvas ref={canvasRef} width={CW} height={CH} style={{ width: "100%", display: "block" }} />;
}

// --- Step 2: Confirm swimmer (after ropes) -------------------------------------------------
export function VideoPreview({ videoFile, crop, onConfirm, onBack }) {
  const [frames, setFrames]     = useState([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState(null);
  const [selected, setSelected] = useState(null);
  const [enlarged, setEnlarged] = useState(null);
  const [ropeKeyframes, setRopeKeyframes] = useState([]);
  const [raceStartTime, setRaceStartTime] = useState(null);
  const [laneWidth, setLaneWidth] = useState(DEFAULT_LANE_WIDTH);
  const [page, setPage]         = useState("ropes");

  useEffect(() => {
    if (!videoFile) return;
    setLoading(true); setError(null); setSelected(null); setPage("ropes");
    extractPreviewFrames(videoFile)
      .then(f => {
        setFrames(f); setLoading(false);
        const all = f.flatMap((fr, fi) => fr.poses.map(p => ({ fi, pi: p.idx })));
        if (all.length === 1) setSelected({ frameIdx: all[0].fi, poseIdx: all[0].pi });
      })
      .catch(e => { setError(e.message); setLoading(false); });
  }, [videoFile]);

  // Once the lane is drawn, pick the swimmer automatically: the most
  // confident person whose box centre is inside the lane.
  useEffect(() => {
    if (page !== "swimmer" || selected || !frames.length || !ropeKeyframes.length) return;
    let best = null;
    frames.forEach((fr, fi) => {
      const cal = interpolateCalibration(ropeKeyframes, fr.time, laneWidth, raceStartTime);
      if (!cal) return;
      fr.poses.forEach(p => {
        if (!isInLane(cal, { x: p.bb.cx, y: p.bb.cy }, 0.3)) return;
        const score = p.bb.confidence + (p.landmarks ? 0.2 : 0);
        if (!best || score > best.score) best = { score, frameIdx: fi, poseIdx: p.idx };
      });
    });
    if (best) setSelected({ frameIdx: best.frameIdx, poseIdx: best.poseIdx });
  }, [page, frames, ropeKeyframes, laneWidth, raceStartTime]);

  const handleSelect    = (fi, pi) =>
    setSelected(prev => prev?.frameIdx === fi && prev?.poseIdx === pi ? null : { frameIdx: fi, poseIdx: pi });

  // Step 1: rope keyframes (first)
  if (page === "ropes") {
    // Seed position from selected swimmer or initial crop
    const frame = selected ? frames[selected.frameIdx] : null;
    const pose  = frame?.poses.find(p => p.idx === selected?.poseIdx);
    const initialSeed = pose?.bb
      ? { cx: pose.bb.cx, cy: pose.bb.cy }
      : crop ? { cx: crop.x + crop.w/2, cy: crop.y + crop.h/2 } : { cx: 0.5, cy: 0.5 };

    return (
      <RopeKeyframesStep
        videoFile={videoFile}
        initialSeed={initialSeed}
        onConfirm={(ropeKeyframes, raceStartTime, laneWidth) => {
          setRopeKeyframes(ropeKeyframes);
          setRaceStartTime(raceStartTime);
          setLaneWidth(laneWidth);
          setPage("swimmer");
        }}
        onBack={onBack}
      />
    );
  }

  // Loading
  if (loading) return (
    <div style={{ padding: "80px 24px", textAlign: "center" }}>
      <div style={{ width: 32, height: 1, background: T.dark, margin: "0 auto 32px" }} />
      <Label style={{ display: "block", color: T.black, marginBottom: 16 }}>Detecting Swimmers</Label>
      <p style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.muted, lineHeight: 1.8 }}>
        Running pose detection from 10 seconds in...
      </p>
    </div>
  );

  const totalPoses = frames.reduce((s, f) => s + f.poses.length, 0);

  return (
    <div style={{ background: T.white, minHeight: "100vh", paddingBottom: 160 }}>
      <div style={{ padding: "32px 24px 20px" }}>
        <button onClick={() => setPage("ropes")} style={{ background: "none", border: "none", cursor: "pointer", padding: "0 0 14px", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.mid, letterSpacing: "0.06em", textTransform: "uppercase" }}>
          &larr; Back to Lane Ropes
        </button>
        <Label style={{ color: T.red, marginBottom: 6 }}>Step 2 of 2 -- Swimmer</Label>
        <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 22, fontWeight: 300, letterSpacing: "-0.02em", color: T.black, marginBottom: 8 }}>
          Confirm Swimmer
        </div>
        <Rule />
        <p style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.muted, lineHeight: 1.6, margin: "14px 0 0" }}>
          {totalPoses === 0
            ? "No people detected. Swimmer may be underwater. Tap Retry or proceed."
            : selected ? "Your swimmer was picked from the lane you drew. Tap another box to change." : "Tap the box around your swimmer."}
        </p>
      </div>

      {error && <div style={{ margin: "0 24px 16px", padding: "10px 14px", background: "#FFF0F0", borderLeft: `3px solid ${T.red}`, fontSize: 12, color: T.red, fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>{error}</div>}

      {!error && frames.length > 0 && totalPoses === 0 && (
        <div style={{ margin: "0 24px 16px", padding: "12px 14px", background: "#FFF5EB", borderLeft: `3px solid #C4610A` }}>
          <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: "#C4610A", marginBottom: 8 }}>
            No people detected. The pose detector may still be loading.
          </div>
          <button onClick={() => {
            setLoading(true); setFrames([]);
            extractPreviewFrames(videoFile)
              .then(f => { setFrames(f); setLoading(false); })
              .catch(e => { setError(e.message); setLoading(false); });
          }} style={{ background: "#C4610A", border: "none", color: "#fff", padding: "7px 16px", fontSize: 11, cursor: "pointer", fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>
            Retry Detection
          </button>
        </div>
      )}

      {selected && (
        <div style={{ margin: "0 24px 16px", padding: "10px 14px", background: "#EBF7F4", borderLeft: "3px solid #007A5E", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: "#007A5E", fontWeight: 500 }}>
            Person {selected.poseIdx + 1} selected at {frames[selected.frameIdx]?.time.toFixed(1)}s
          </span>
          <button onClick={() => setSelected(null)} style={{ background: "none", border: "none", fontSize: 11, color: "#007A5E", cursor: "pointer" }}>Change</button>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "0 16px" }}>
        {frames.map((frame, fi) => (
          <div key={fi}>
            <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 10, color: T.muted, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 6 }}>
              {frame.time.toFixed(1)}s -- {frame.poses.length} person{frame.poses.length !== 1 ? "s" : ""} detected
            </div>
            <div style={{ position: "relative" }}>
              <img src={`data:image/jpeg;base64,${frame.data}`} onClick={() => setEnlarged(fi)}
                style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", display: "block", cursor: "pointer", border: `1px solid ${T.rule}` }} />
              {frame.poses.map(pose => {
                const isSel = selected?.frameIdx === fi && selected?.poseIdx === pose.idx;
                const bb = pose.bb;
                return (
                  <div key={pose.idx} onClick={() => handleSelect(fi, pose.idx)} style={{
                    position: "absolute", left: `${bb.x*100}%`, top: `${bb.y*100}%`,
                    width: `${bb.w*100}%`, height: `${bb.h*100}%`,
                    border: `3px solid ${isSel ? "#007A5E" : pose.color}`,
                    background: isSel ? "rgba(0,122,94,0.15)" : "transparent",
                    cursor: "pointer", boxSizing: "border-box",
                  }}>
                    <div style={{ position: "absolute", top: 0, left: 0, background: isSel ? "#007A5E" : pose.color, color: "#fff", padding: "2px 6px", fontSize: 10, fontWeight: 700 }}>
                      {isSel ? "Your swimmer" : `Person ${pose.idx + 1}`}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {enlarged !== null && frames[enlarged] && (
        <div onClick={() => setEnlarged(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.95)", zIndex: 200, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 12 }}>
          <div style={{ position: "relative", maxWidth: "100%", maxHeight: "70vh" }}>
            <img src={`data:image/jpeg;base64,${frames[enlarged].data}`} style={{ maxWidth: "100%", maxHeight: "70vh", objectFit: "contain", display: "block" }} />
            {frames[enlarged].poses.map(pose => {
              const isSel = selected?.frameIdx === enlarged && selected?.poseIdx === pose.idx;
              const bb = pose.bb;
              return (
                <div key={pose.idx} onClick={e => { e.stopPropagation(); handleSelect(enlarged, pose.idx); }} style={{
                  position: "absolute", left: `${bb.x*100}%`, top: `${bb.y*100}%`,
                  width: `${bb.w*100}%`, height: `${bb.h*100}%`,
                  border: `3px solid ${isSel ? "#007A5E" : pose.color}`,
                  background: isSel ? "rgba(0,122,94,0.15)" : "transparent",
                  cursor: "pointer", boxSizing: "border-box",
                }}>
                  <div style={{ position: "absolute", top: 0, left: 0, background: isSel ? "#007A5E" : pose.color, color: "#fff", padding: "2px 6px", fontSize: 11, fontWeight: 700 }}>
                    {isSel ? "Your swimmer" : `Person ${pose.idx + 1}`}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 14 }}>
            <button onClick={e => { e.stopPropagation(); setEnlarged(i => Math.max(0, i-1)); }} style={{ background: "none", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", padding: "8px 18px", fontSize: 13, cursor: "pointer" }}>&larr;</button>
            <button onClick={() => setEnlarged(null)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.5)", fontSize: 11, cursor: "pointer" }}>CLOSE</button>
            <button onClick={e => { e.stopPropagation(); setEnlarged(i => Math.min(frames.length-1, i+1)); }} style={{ background: "none", border: "1px solid rgba(255,255,255,0.3)", color: "#fff", padding: "8px 18px", fontSize: 13, cursor: "pointer" }}>&rarr;</button>
          </div>
        </div>
      )}

      <div style={{ position: "fixed", bottom: 72, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 480, background: T.white, borderTop: `1px solid ${T.rule}`, padding: "14px 24px" }}>
        {!selected && totalPoses > 0 && (
          <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: "#C4610A", marginBottom: 8, textAlign: "center" }}>
            Tap a box to confirm your swimmer
          </div>
        )}
        <Btn onClick={() => {
          const frame = selected ? frames[selected.frameIdx] : null;
          const pose  = frame?.poses.find(p => p.idx === selected?.poseIdx);
          const drawn = ropeKeyframes.filter(k => k.upper || k.lower);
          console.log(`[VideoPreview] confirming: ropeKeyframes=${ropeKeyframes.length} drawn=${drawn.length}`, drawn);
          onConfirm({
            landmarks:     pose?.landmarks || null,
            bb:            pose?.bb || null,
            time:          frame?.time,
            ropeKeyframes,
            raceStartTime,
            laneWidth,
          });
        }}>
          {selected ? "Confirmed -- Start Processing" : "Skip -- Start Processing"}
        </Btn>
      </div>
    </div>
  );
}
