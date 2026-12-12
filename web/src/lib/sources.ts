// Where a number came from. Every number on screen must carry one of these (honesty rule).
export type SourceKind =
  | "public"
  | "simulated"
  | "literature"
  | "assumption"
  | "floorplan"
  | "guessed"
  | "reading";

// Each source has a short label, a plain-language explanation, and a small glyph so the tag
// is recognizable by shape, not only by color.
export const SOURCES: Record<SourceKind, { label: string; glyph: string; explain: string }> = {
  public: { label: "public data", glyph: "◆", explain: "From a free national dataset (for example NCES or the BTS noise map)." },
  simulated: { label: "simulated", glyph: "∿", explain: "Calculated by our physics model, not measured." },
  literature: { label: "literature", glyph: "¶", explain: "A typical value reported in published research or standards." },
  assumption: { label: "assumption", glyph: "?", explain: "Our best guess with a wide range, because no source could be verified." },
  floorplan: { label: "from floor plan", glyph: "▦", explain: "Read from the floor plan you uploaded (stays on your device)." },
  guessed: { label: "doorway guessed", glyph: "⋯", explain: "The map didn't show this door clearly, so the app inferred it." },
  reading: { label: "your reading (phone, uncalibrated)", glyph: "●", explain: "Measured with your phone's microphone. Phones aren't calibrated, so treat it as approximate." },
};
