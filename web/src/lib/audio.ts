/*
  Sound readings, analyzed ON THIS DEVICE. The recording is turned into a few numbers and then thrown away;
  audio is never stored or uploaded.

  - Level: A-weighted equivalent level in dBFS (decibels relative to the microphone's maximum), computed with an
    FFT per frame and the standard A-weighting curve, plus a per-phone calibration offset (default 100 dB) to give
    an approximate dBA. Phones aren't calibrated, so it's labeled "your reading (phone, uncalibrated)".
  - L10: the level exceeded 10% of the time (the loud moments).
  - Clap test (echo time): Schroeder backward integration of the decay after the clap; fit the -5 to -25 dB part
    (T20) and multiply by 3 to estimate RT60. Sanity checks reject recordings without a clean, deep decay.
*/
import FFT from "fft.js";

export type Analysis = {
  dbfs: number; // unweighted equivalent level (dBFS)
  dbfsA: number; // A-weighted equivalent level (dBFS)
  dbA: number; // dbfsA + calibration offset (approximate dBA, uncalibrated)
  l10: number; // A-weighted level exceeded 10% of the time (+ calibration)
  rt60: number | null; // clap test only
  rtNote: string | null; // why the echo time was rejected, if it was
  seconds: number;
};

const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-20));

// Standard A-weighting (IEC 61672) gain in dB at frequency f.
export function aWeightDb(f: number): number {
  const f2 = f * f;
  const ra = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return 20 * Math.log10(Math.max(ra, 1e-20)) + 2.0;
}

// Unweighted mean-square power of the whole signal, in dBFS (a full-scale sine reads -3 dBFS).
export function levelDbfs(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return db(s / Math.max(x.length, 1));
}

// A-weighted mean-square power per frame (FFT with a Hann window), in linear units.
export function aWeightedFrames(x: Float32Array, sr: number, frame = 4096): number[] {
  const fft = new FFT(frame);
  const win = new Float32Array(frame);
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1));
  let wPow = 0;
  for (let i = 0; i < frame; i++) wPow += win[i] * win[i];
  const gains = new Float32Array(frame / 2 + 1);
  for (let k = 0; k <= frame / 2; k++) gains[k] = k === 0 ? 0 : Math.pow(10, aWeightDb((k * sr) / frame) / 10);
  const input = new Array(frame).fill(0);
  const out = fft.createComplexArray();
  const powers: number[] = [];
  for (let start = 0; start + frame <= x.length; start += frame) {
    for (let i = 0; i < frame; i++) input[i] = x[start + i] * win[i];
    fft.realTransform(out, input);
    let p = 0;
    for (let k = 0; k <= frame / 2; k++) {
      const re = out[2 * k], im = out[2 * k + 1];
      const mag2 = re * re + im * im;
      p += (k === 0 || k === frame / 2 ? 1 : 2) * mag2 * gains[k];
    }
    powers.push(p / (frame * wPow)); // Parseval: mean-square of the windowed frame, A-weighted
  }
  return powers;
}

/*
  Clap test: find the loudest moment (the clap), compute the Schroeder backward-integrated energy decay from there,
  and fit a straight line (in dB vs time) between -5 and -25 dB. RT60 = 3 x T20.
  Sanity checks: the decay must drop at least 35 dB above the background, and the fit must be straight (r^2 >= 0.95).
*/
export function clapRT60(x: Float32Array, sr: number): { rt60: number | null; note: string | null } {
  // energy envelope in 5 ms blocks
  const blk = Math.max(1, Math.round(sr * 0.005));
  const env: number[] = [];
  for (let i = 0; i + blk <= x.length; i += blk) {
    let s = 0;
    for (let j = i; j < i + blk; j++) s += x[j] * x[j];
    env.push(s / blk);
  }
  if (env.length < 20) return { rt60: null, note: "Recording too short." };
  let peak = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[peak]) peak = i;
  // background level = the 10th-percentile block (the quiet moments)
  const sorted = [...env].sort((a, b) => a - b);
  const bg = sorted[Math.floor(sorted.length * 0.1)];
  if (db(env[peak]) - db(bg) < 35) return { rt60: null, note: "The clap wasn't loud enough above the background (need about 35 dB). Try a sharper clap in a quieter moment." };
  // Schroeder integration from the peak to where the decay meets the background
  let endI = env.length;
  for (let i = peak; i < env.length; i++) if (env[i] <= bg * 2) {
    endI = i;
    break;
  }
  const tail = env.slice(peak, endI).map((e) => Math.max(e - bg, 0));
  const sch: number[] = new Array(tail.length);
  let acc = 0;
  for (let i = tail.length - 1; i >= 0; i--) sch[i] = acc += tail[i];
  const sdb = sch.map((v) => db(v / sch[0]));
  const pts: [number, number][] = [];
  for (let i = 0; i < sdb.length; i++) if (sdb[i] <= -5 && sdb[i] >= -25) pts.push([(i * blk) / sr, sdb[i]]);
  if (pts.length < 5) return { rt60: null, note: "The sound didn't fade cleanly over 20 dB. Try again with a single sharp clap." };
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [t, v] of pts) {
    sxy += (t - mx) * (v - my);
    sxx += (t - mx) ** 2;
    syy += (v - my) ** 2;
  }
  const slope = sxy / sxx; // dB per second (negative)
  const r2 = (sxy * sxy) / (sxx * syy);
  if (!(slope < 0) || r2 < 0.95) return { rt60: null, note: "The decay was too irregular to measure (other noises?). Try again when it's quiet." };
  const t20 = -20 / slope; // seconds for the sound to fade 20 dB
  const rt60 = 3 * t20; // RT60 = 3 x T20
  if (rt60 < 0.1 || rt60 > 8) return { rt60: null, note: "That echo time is outside the range rooms really have. Try again." };
  return { rt60, note: null };
}

export function analyzeSamples(x: Float32Array, sr: number, opts: { clap?: boolean; calOffset?: number } = {}): Analysis {
  const cal = opts.calOffset ?? 100;
  const frames = aWeightedFrames(x, sr);
  const mean = frames.length ? frames.reduce((a, b) => a + b, 0) / frames.length : 0;
  const levels = frames.map(db).sort((a, b) => a - b);
  const l10 = levels.length ? levels[Math.floor(levels.length * 0.9)] : db(mean);
  const clap = opts.clap ? clapRT60(x, sr) : { rt60: null, note: null };
  return { dbfs: levelDbfs(x), dbfsA: db(mean), dbA: db(mean) + cal, l10: l10 + cal, rt60: clap.rt60, rtNote: clap.note, seconds: x.length / sr };
}

// Decode an uploaded/recorded file to mono samples in the browser (the file itself is then discarded).
export async function decodeAudio(blob: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
    }
    return { samples: mono, sampleRate: buf.sampleRate };
  } finally {
    ctx.close();
  }
}

// Record from the microphone with all phone "enhancements" OFF (they would change the level and the echo).
export async function record(seconds: number, onTick?: (s: number) => void): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const done = new Promise<Blob>((res) => (rec.onstop = () => res(new Blob(chunks, { type: rec.mimeType }))));
  rec.start();
  for (let s = 0; s < seconds; s++) {
    onTick?.(s);
    await new Promise((r) => setTimeout(r, 1000));
  }
  rec.stop();
  stream.getTracks().forEach((t) => t.stop());
  return done;
}

/*
  Live sound meter. Every ~1/8 s it takes the newest 4096 microphone samples and runs the SAME A-weighting as the
  saved analysis above, so the live number and the saved reading match. Nothing is recorded or kept: each block of
  samples is turned into one number and overwritten. Results: equivalent level (Leq: the energy average), L10, max, min.
*/
export type LiveStats = { now: number; leq: number; l10: number; max: number; min: number; seconds: number; frames: number };

export function summarize(framePowers: number[], cal: number, seconds: number): LiveStats {
  const lv = framePowers.map(db);
  const sorted = [...lv].sort((a, b) => a - b);
  const mean = framePowers.reduce((a, b) => a + b, 0) / Math.max(framePowers.length, 1);
  // "now" = energy average of the last ~1 s (8 blocks), like the "slow" setting on a real sound level meter
  const last = framePowers.slice(-8);
  const recent = last.reduce((a, b) => a + b, 0) / Math.max(last.length, 1);
  return {
    now: db(recent) + cal,
    leq: db(mean) + cal,
    l10: (sorted[Math.floor(sorted.length * 0.9)] ?? -120) + cal,
    max: (sorted.at(-1) ?? -120) + cal,
    min: (sorted[0] ?? -120) + cal,
    seconds,
    frames: framePowers.length,
  };
}

export type LiveMeter = { stop: () => void };

export async function startLiveMeter(cal: number, onUpdate: (s: LiveStats) => void): Promise<LiveMeter> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const ctx = new AudioContext();
  await ctx.resume(); // iPhones start audio paused until a tap; this runs inside the tap on "Start"
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 4096;
  an.smoothingTimeConstant = 0;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const powers: number[] = [];
  const t0 = performance.now();
  const timer = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    powers.push(aWeightedFrames(buf, ctx.sampleRate, 4096)[0]);
    onUpdate(summarize(powers, cal, (performance.now() - t0) / 1000));
  }, 125);
  return {
    stop: () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
    },
  };
}
