/*
  The SenseTwin Score: 100 = calmest, 0 = the most sensory load. It's simply 100 minus the Sensory Load the
  models compute (noise, echo, crowding), so higher is better. Ranges flip too: a load of 30–40 is a score of 60–70.
  Every screen goes through toScore, so this is the one place the scale is defined.
*/
export const SCORE_NAME = "SenseTwin Score";
export const toScore = (load: number) => 100 - load;
export const scoreRange = (loadLow: number, loadHigh: number): [number, number] => [100 - loadHigh, 100 - loadLow];

// Walking time for a route, e.g. 95 -> "1 min 35 s".
export const fmtWalk = (sec: number) => (sec < 60 ? `${Math.round(sec)} s` : `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`);
