/*
  The SenseTwin Score: 100 = calmest, 0 = the most sensory load. It's simply 100 minus the Sensory Load the
  models compute (noise, echo, crowding), so higher is better. Ranges flip too: a load of 30–40 is a score of 60–70.
*/
export const SCORE_NAME = "SenseTwin Score";
export const toScore = (load: number) => 100 - load;
export const scoreRange = (loadLow: number, loadHigh: number): [number, number] => [100 - loadHigh, 100 - loadLow];
