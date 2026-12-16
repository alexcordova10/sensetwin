/*
  The SenseTwin Score: 0 = calmest, 100 = the most sensory load. It is the Sensory Load the models compute
  (noise, echo, crowding) as is, so LOWER is calmer. (Team decision 2026-12-16: show the raw load, no "100 −".)
  Every screen goes through toScore, so this is the one place the scale is defined.
*/
export const SCORE_NAME = "SenseTwin Score";
export const toScore = (load: number) => load;
export const scoreRange = (loadLow: number, loadHigh: number): [number, number] => [loadLow, loadHigh];

// Walking time for a route, e.g. 95 -> "1 min 35 s".
export const fmtWalk = (sec: number) => (sec < 60 ? `${Math.round(sec)} s` : `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`);
