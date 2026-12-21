import { useState, useEffect } from "react";
import { T } from "../tokens.js";
import { Label, Rule } from "./ui.jsx";
import { SwimmerFigure } from "./SwimmerFigure.jsx";

// --- Claude call -- returns structured comparison JSON -------------------------
async function fetchExample(stroke, itemName, feedback) {
  const prompt = `You are an expert swimming coach. A club swimmer has been flagged for this technique issue:

Stroke: ${stroke}
Item: ${itemName}
Observed problem: ${feedback}

Return ONLY valid JSON in this exact structure -- no markdown, no preamble:
{
  "incorrectTitle": "<short label for the bad position, e.g. 'Head too high'>",
  "incorrectDesc": "<1 sentence describing the exact mistake and its effect>",
  "correctTitle": "<short label for the correct position, e.g. 'Head neutral'>",
  "correctDesc": "<1 sentence describing what correct looks like and why it helps>",
  "coachingCue": "<memorable 1-phrase cue a coach would say poolside, e.g. 'One goggle in the water'>",
  "incorrectPose": <pose object showing the WRONG position>,
  "correctPose": <pose object showing the CORRECT position>
}

A pose object describes a side view of the swimmer, head to the right, lying at the water surface.
Directions are degrees in that picture: 0 = forward (towards the head), 90 = straight down (deeper),
-90 = straight up (out of the water), 180 = backward (towards the feet).
{
  "bodyDeg": <hip drop: 0 = flat, positive = hips lower than shoulders, e.g. 3 good, 15 sinking hips>,
  "headDeg": <neck relative to the body line: 0 = in line, negative = head lifted, e.g. -35 lifted to look forward>,
  "leadUpperDeg": <direction of the underwater (pulling) upper arm, shoulder to elbow>,
  "leadForeDeg": <direction of that forearm, elbow to hand>,
  "recUpperDeg": <direction of the recovering upper arm (out of the water, usually -90 to -130)>,
  "recForeDeg": <direction of that forearm>,
  "thighDeg": <direction hip to knee, usually 170-185>,
  "shinDeg": <direction knee to ankle, usually 175-190; larger = knee bent with the foot lower>,
  "supine": <true only for backstroke>,
  "focus": <the joint whose angle is marked: "lead-elbow" | "lead-shoulder" | "recovery-elbow" | "head" | "body" | "knee" | "none">
}

Reference values (adapt them; change only what the item is about, so the difference is obvious):
- Neutral freestyle: bodyDeg 3, headDeg 5, leadUpperDeg 30, leadForeDeg 95, recUpperDeg -110, recForeDeg 60, thighDeg 176, shinDeg 182
- Early vertical forearm / high elbow catch: leadUpperDeg 30, leadForeDeg 95 (elbow high, forearm vertical)
- Dropped elbow: leadUpperDeg 55, leadForeDeg -10 (elbow lowest, hand near the surface)
- Straight arm pushing down: leadUpperDeg 75, leadForeDeg 75
- Head lifted: headDeg -35 with bodyDeg 14 (hips sink)
- Straight-arm recovery: recUpperDeg -90, recForeDeg -90
- Over-bent knee kick: thighDeg 150, shinDeg 235`;

  const res = await fetch("/api/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 900,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const data = await res.json();
  const text = data.content?.map((b) => b.text || "").join("") || "";
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}

// --- Modal overlay ------------------------------------------------------------
// --- One of the swimmer's own frames, with the skeleton and angles drawn -----
const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";

function SwimmerFrame({ frame, number, kind }) {
  const good = kind === "good";
  const col = good ? "#007A5E" : T.red;
  return (
    <div style={{ border: `1px solid ${T.rule}`, borderTop: `3px solid ${col}`, marginBottom: 12 }}>
      <div style={{ padding: "8px 12px", background: good ? "#EBF7F4" : "#FFF0F0", display: "flex", justifyContent: "space-between" }}>
        <Label style={{ color: col, marginBottom: 0 }}>{good ? "Your best frame" : "Your frame -- the issue"}</Label>
        <span style={{ fontFamily: FONT, fontSize: 11, color: T.mid }}>
          Frame {number}{Number.isFinite(frame.timestamp) ? ` . ${frame.timestamp.toFixed(1)}s` : ""}
        </span>
      </div>
      <img src={`data:image/jpeg;base64,${frame.data}`} alt=""
        style={{ width: "100%", display: "block", background: "#111" }} />
      {frame.angles?.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "8px 12px" }}>
          {frame.angles.map((a, i) => (
            <span key={i} style={{ fontFamily: FONT, fontSize: 11, padding: "2px 8px", background: T.offWhite, border: `1px solid ${T.rule}`, color: T.dark }}>
              {a.label} {a.deg}deg
            </span>
          ))}
        </div>
      ) : (
        <div style={{ padding: "8px 12px", fontFamily: FONT, fontSize: 11, color: T.muted }}>
          No skeleton measured on this frame.
        </div>
      )}
    </div>
  );
}

export function TechniqueExample({ item, stroke, accent, onClose, frames = [] }) {
  // Frames Claude picked for this item (1-based numbers of the analysed frames)
  // Only frames with a measured skeleton are shown; if Claude picked one
  // without, use the nearest frame (within 2) that has one.
  const hasPose = f => f?.data && f.angles?.length > 0;
  const pickFrame = n => {
    if (!Number.isInteger(n)) return null;
    for (const d of [0, -1, 1, -2, 2]) {
      const k = n + d;
      if (hasPose(frames[k - 1])) return { frame: frames[k - 1], number: k };
    }
    return null;
  };
  const issueFrame = pickFrame(item.exampleFrames?.issue);
  const goodFrame  = pickFrame(item.exampleFrames?.good);
  const [example, setExample] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchExample(stroke, item.name, item.feedback);
      setExample(data);
    } catch {
      setError("Could not load example -- please try again.");
    }
    setLoading(false);
  };

  // Load the reference diagrams once on open
  useEffect(() => { load(); }, []);

  return (
    // -- Overlay --------------------------------------------------------------
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)",
        zIndex: 200, display: "flex", alignItems: "flex-end",
        justifyContent: "center",
      }}>

      {/* Sheet -- stops click propagation so tapping inside doesn't close */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: T.white, width: "100%", maxWidth: 480,
          borderRadius: "16px 16px 0 0", padding: "0 0 40px",
          maxHeight: "88vh", overflowY: "auto",
        }}>

        {/* Handle + header */}
        <div style={{ padding: "16px 24px 0", textAlign: "center" }}>
          <div style={{ width: 36, height: 3, background: T.rule, borderRadius: 2, margin: "0 auto 20px" }} />
        </div>

        <div style={{ padding: "0 24px 20px" }}>
          <Label style={{ color: accent, marginBottom: 4 }}>{stroke} . Technique Example</Label>
          <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 18, fontWeight: 300, letterSpacing: "-0.02em", color: T.black, lineHeight: 1.3 }}>
            {item.name}
          </div>
        </div>

        <Rule />

        {/* The swimmer's own frames, skeleton and angles drawn on */}
        {(issueFrame || goodFrame) && (
          <div style={{ padding: "20px 24px 0" }}>
            <Label style={{ marginBottom: 10 }}>From your swim</Label>
            {issueFrame && <SwimmerFrame {...issueFrame} kind="issue" />}
            {goodFrame && goodFrame.number !== issueFrame?.number && <SwimmerFrame {...goodFrame} kind="good" />}
            {!goodFrame && (
              <div style={{ fontFamily: FONT, fontSize: 11, color: T.muted, marginBottom: 12 }}>
                No frame in this swim shows this done well yet -- see the reference below.
              </div>
            )}
          </div>
        )}

        {/* States */}
        {loading && (
          <div style={{ padding: "48px 24px", textAlign: "center" }}>
            <Label style={{ display: "block", marginBottom: 8 }}>Generating example</Label>
            <div style={{ width: 32, height: 1, background: T.rule, margin: "0 auto" }} />
          </div>
        )}

        {error && (
          <div style={{ margin: "20px 24px", padding: "12px 16px", background: "#FFF0F0", borderLeft: `3px solid ${T.red}` }}>
            <span style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 12, color: T.red }}>{error}</span>
            <button onClick={load} style={{ display: "block", marginTop: 8, background: "none", border: "none", color: accent, fontSize: 12, cursor: "pointer", padding: 0 }}>
              Try again 
            </button>
          </div>
        )}

        {example && (
          <div style={{ padding: "24px 24px 0" }}>
            {(issueFrame || goodFrame) && <Label style={{ marginBottom: 10 }}>Reference</Label>}

            {/* Side-by-side diagrams */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12, marginBottom: 24 }}>
              {/* Incorrect */}
              <div style={{ border: `1px solid ${T.rule}`, borderTop: `3px solid ${T.red}` }}>
                <div style={{ padding: "10px 12px 6px", background: "#FFF0F0" }}>
                  <Label style={{ color: T.red, marginBottom: 2 }}> Incorrect</Label>
                  <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 11, fontWeight: 600, color: T.dark }}>
                    {example.incorrectTitle}
                  </div>
                </div>
                <SwimmerFigure pose={example.incorrectPose} color={T.red} />
                <div style={{ padding: "10px 12px" }}>
                  <p style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 11, color: T.mid, lineHeight: 1.5, margin: 0 }}>
                    {example.incorrectDesc}
                  </p>
                </div>
              </div>

              {/* Correct */}
              <div style={{ border: `1px solid ${T.rule}`, borderTop: `3px solid #007A5E` }}>
                <div style={{ padding: "10px 12px 6px", background: "#EBF7F4" }}>
                  <Label style={{ color: "#007A5E", marginBottom: 2 }}> Correct</Label>
                  <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 11, fontWeight: 600, color: T.dark }}>
                    {example.correctTitle}
                  </div>
                </div>
                <SwimmerFigure pose={example.correctPose} color="#007A5E" />
                <div style={{ padding: "10px 12px" }}>
                  <p style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 11, color: T.mid, lineHeight: 1.5, margin: 0 }}>
                    {example.correctDesc}
                  </p>
                </div>
              </div>
            </div>

            {/* Coaching cue */}
            <div style={{ padding: "14px 16px", background: T.offWhite, borderLeft: `3px solid ${accent}`, marginBottom: 24 }}>
              <Label style={{ marginBottom: 6, color: accent }}>Poolside coaching cue</Label>
              <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 16, fontWeight: 300, color: T.black, letterSpacing: "-0.01em", fontStyle: "italic" }}>
                "{example.coachingCue}"
              </div>
            </div>

            {/* Drill reminder */}
            {item.drill && (
              <div style={{ marginBottom: 24 }}>
                <Label style={{ marginBottom: 6 }}>Recommended drill</Label>
                <div style={{ fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif", fontSize: 13, color: T.dark, lineHeight: 1.5 }}>
                  {item.drill}
                </div>
              </div>
            )}

          </div>
        )}

        {/* Close button */}
        <div style={{ padding: "0 24px" }}>
          <Rule style={{ marginBottom: 16 }} />
          <button
            onClick={onClose}
            style={{
              width: "100%", padding: "13px", background: "none",
              border: `1px solid ${T.rule}`, cursor: "pointer",
              fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif",
              fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", color: T.mid,
            }}>
            Close
          </button>
        </div>

      </div>
    </div>
  );
}
