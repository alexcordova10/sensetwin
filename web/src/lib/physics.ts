/*
  Room acoustics. Same math as pipeline/physics.py (tests check they agree within 1%).

  - Echo (reverberation time, RT60): how long a sound takes to fade by 60 dB.
  - Sabine: RT60 = 0.161 · V / A. V = room volume (m³); A = total absorption (m² sabins) = each surface's
    area × its absorption coefficient (0 reflects everything, 1 absorbs everything) + people.
  - Eyring (for absorptive rooms, average absorption > 0.2): RT60 = 0.161 · V / (−S · ln(1 − ā)).
  - Occupied noise: published typical level for the room type and period + 10·log10(RT/RTref), limited to ±6 dB.
*/

export const SABINE = 0.161;
export const EYRING_THRESHOLD = 0.2;

export type Surfaces = { floor: number; ceiling: number; walls: number };
export const totalArea = (s: Surfaces) => s.floor + s.ceiling + s.walls;

// Surface areas; uses the real perimeter from the floor plan when known, else a 1.3:1 rectangle.
export function shoeboxSurfaces(floorM2: number, heightM: number, perimeterM?: number, aspect = 1.3): Surfaces {
  let p = perimeterM;
  if (p === undefined) {
    const width = Math.sqrt(floorM2 / aspect);
    p = 2 * (width + aspect * width);
  }
  return { floor: floorM2, ceiling: floorM2, walls: p * heightM };
}

export function absorption(s: Surfaces, aFloor: number, aCeiling: number, aWalls: number, people = 0, aPerson = 0, extraM2Sabins = 0) {
  return s.floor * aFloor + s.ceiling * aCeiling + s.walls * aWalls + people * aPerson + extraM2Sabins;
}

// Reverberation time (s): Sabine, or Eyring when the room absorbs a lot.
export function rt60(volumeM3: number, s: Surfaces, A: number) {
  const S = totalArea(s);
  const aAvg = Math.min(A / S, 0.99);
  return aAvg > EYRING_THRESHOLD ? (SABINE * volumeM3) / (-S * Math.log(1 - aAvg)) : (SABINE * volumeM3) / A;
}

export const rt60Sabine = (volumeM3: number, A: number) => (SABINE * volumeM3) / A;
export const rt60Eyring = (volumeM3: number, S: number, A: number) => (SABINE * volumeM3) / (-S * Math.log(1 - Math.min(A / S, 0.99)));

export function occupiedLevel(baseDb: number, rt: number, rtRef: number, clampDb = 6) {
  const adj = 10 * Math.log10(Math.max(rt, 1e-3) / Math.max(rtRef, 1e-3));
  return baseDb + Math.max(-clampDb, Math.min(clampDb, adj));
}

// Sound leaking out of a loud room's door into the hallway, d metres away along the hallway.
export const doorLeak = (levelRoomDb: number, distanceM: number) => levelRoomDb - 6 - 20 * Math.log10(1 + distanceM / 6);

// Wide commons echo more than narrow halls.
export const widthEchoFactor = (widthM: number, medianWidthM: number) => Math.max(0.6, Math.min(2.4, (widthM / medianWidthM) ** 0.9));
