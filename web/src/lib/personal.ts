/*
  Your profile re-weights every score on the site.
  - Building twin: the noise / echo / crowding weights are used directly.
  - National map (building level): there is no echo data per school, so your NOISE weight scales the outside-noise
    part and your CROWDING weight scales the crowding and school-size parts (the default profile gives the published
    default weights 0.35 / 0.45 / 0.20 from config/national.yaml).
*/
import type { Weights } from "./twin/model";

export const NATIONAL_DEFAULT = { outside_noise: 0.35, crowding: 0.45, school_size: 0.2 };

export function nationalWeights(w: Weights) {
  return { outside_noise: NATIONAL_DEFAULT.outside_noise * w.noise, crowding: NATIONAL_DEFAULT.crowding * w.crowding, school_size: NATIONAL_DEFAULT.school_size * w.crowding };
}

export const isDefault = (w: Weights) => w.noise === 1 && w.echo === 1 && w.crowding === 1;

// Score 0-100 from the three 0-1 parts. With all weights zero, fall back to the default mix.
export function personalScore(c: { outside_noise: number; crowding: number; school_size: number }, w: Weights) {
  let nw = nationalWeights(w);
  let s = nw.outside_noise + nw.crowding + nw.school_size;
  if (s <= 0) (nw = { ...NATIONAL_DEFAULT }), (s = 1);
  return (100 * (nw.outside_noise * c.outside_noise + nw.crowding * c.crowding + nw.school_size * c.school_size)) / s;
}
