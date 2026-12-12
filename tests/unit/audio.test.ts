import { describe, expect, it } from "vitest";
import { aWeightDb, analyzeSamples, clapRT60, levelDbfs } from "../../web/src/lib/audio";

// Acceptance (spec 14): a synthetic clap with a known 1.2 s decay measures 1.2 +/- 0.1 s; a -26 dBFS noise reads -26 +/- 1 dBFS.
const SR = 48000;
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}

function syntheticClap(rt60: number, seconds = 4, bgDbfs = -70): Float32Array {
  const r = rng(7);
  const x = new Float32Array(SR * seconds);
  const onset = Math.round(SR * 0.5);
  const bg = Math.pow(10, bgDbfs / 20) * Math.sqrt(3);
  for (let i = 0; i < x.length; i++) {
    let v = r() * bg;
    if (i >= onset) {
      const t = (i - onset) / SR;
      v += r() * Math.pow(10, (-60 * t) / rt60 / 20) * 0.8; // energy falls 60 dB in rt60 seconds
    }
    x[i] = v;
  }
  return x;
}

describe("sound readings (analyzed on the device)", () => {
  it("clap with a known 1.2 s decay measures 1.2 +/- 0.1 s", () => {
    const { rt60 } = clapRT60(syntheticClap(1.2), SR);
    expect(rt60).not.toBeNull();
    expect(Math.abs(rt60! - 1.2)).toBeLessThanOrEqual(0.1);
  });
  it.each([0.4, 0.8, 2.0])("also measures a %s s decay within 10%", (rt) => {
    const { rt60 } = clapRT60(syntheticClap(rt), SR);
    expect(Math.abs(rt60! - rt) / rt).toBeLessThan(0.1);
  });
  it("-26 dBFS noise reads -26 +/- 1 dBFS", () => {
    const r = rng(3);
    const amp = Math.pow(10, -26 / 20) * Math.sqrt(3); // uniform noise: RMS = amp / sqrt(3)
    const x = new Float32Array(SR * 10).map(() => r() * amp);
    expect(Math.abs(levelDbfs(x) + 26)).toBeLessThanOrEqual(1);
    expect(Math.abs(analyzeSamples(x, SR).dbfs + 26)).toBeLessThanOrEqual(1);
  });
  it("rejects a 'clap' that isn't loud enough above the background", () => {
    const { rt60, note } = clapRT60(syntheticClap(1.2, 4, -12), SR);
    expect(rt60).toBeNull();
    expect(note).toMatch(/loud enough/);
  });
  it("A-weighting: 0 dB at 1 kHz, about -19 dB at 100 Hz", () => {
    expect(Math.abs(aWeightDb(1000))).toBeLessThan(0.2);
    expect(aWeightDb(100)).toBeCloseTo(-19.1, 0);
  });
  it("a 1 kHz sine at -20 dBFS peak reads about -23 dBFS (RMS) unweighted and A-weighted", () => {
    const x = new Float32Array(SR * 2).map((_, i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / SR));
    const a = analyzeSamples(x, SR, { calOffset: 100 });
    expect(a.dbfs).toBeCloseTo(-23, 0);
    expect(Math.abs(a.dbfsA - -23)).toBeLessThan(0.5);
    expect(Math.abs(a.dbA - 77)).toBeLessThan(0.5); // + calibration offset 100
  });
});

describe("live meter math", () => {
  it("a full-scale 1 kHz tone reads about -3 dBFS A-weighted (A-weighting is ~0 dB at 1 kHz)", async () => {
    const { aWeightedFrames, summarize } = await import("../../web/src/lib/audio");
    const sr = 48000, x = new Float32Array(4096);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * 1000 * i) / sr);
    const s = summarize(aWeightedFrames(x, sr, 4096), 0, 0.1);
    expect(s.leq).toBeGreaterThan(-3.5);
    expect(s.leq).toBeLessThan(-2.5);
  });
  it("Leq is an energy average (loud moments count more than the plain average of dB values)", async () => {
    const { summarize } = await import("../../web/src/lib/audio");
    const s = summarize([1e-6, 1e-6, 1e-6, 1e-2], 100, 1); // three quiet frames (40 dBA) + one loud frame (80 dBA)
    expect(s.leq).toBeCloseTo(100 + 10 * Math.log10((3e-6 + 1e-2) / 4), 5);
    expect(s.leq).toBeGreaterThan(73);
    expect(s.max).toBeCloseTo(80, 5);
    expect(s.min).toBeCloseTo(40, 5);
  });
});
