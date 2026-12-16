# Demo script (about 4 minutes)

Before you start:
- Open https://sensetwin.vercel.app in a fresh browser profile (so no old buildings or profiles show).
- Check `/admin` → Usage: AI is on and today's caps aren't used up. If AI is off, every AI step below shows a labeled demo answer instead, so the demo still works.
- **For anything recorded or shown publicly, use the synthetic sample plan** (`tests/fixtures/floorplan/test_plan_used.png`), not TJ's real evacuation map. Real school floor plans are a safety risk if they spread; that's the whole reason twins stay on the device. Use TJ's real map only live, on your own laptop, and only if your school is okay with it.

## 1. The problem (30 s)

"For many autistic students and others with sound sensitivity, the hardest part of school isn't class. It's the bell, the packed hallway and the echoing cafeteria. Families and schools have no easy way to see where those loads are or what would help. SenseTwin estimates it honestly, from public data and physics."

Point at the banner: **"Estimates, not measurements."**

## 2. Every school (60 s)

- Home map → type "Thomas Jefferson Science" → pick TJHSST.
- "Sensory Load 40 out of 100, likely 39–41. Every number has a source tag: *public data*, *simulated*, *assumption*."
- Open the profile → **What drives it**: crowding and school size, not outside noise (the BTS map puts TJ's area at about 36–44 dB).
- Say: "We never call schools 'worst'. We show where fixes could help most, and only when the result is stable across 500 random draws."

## 3. Make it personal (30 s)

- Profile → type "Packed hallways overwhelm me, noise is fine with headphones" → **Suggest my settings** → Claude replies with one sentence to confirm → **Yes, use this**.
- Back on the map, the colors change: "Every score now re-weights for this student."

## 4. Your own building (60 s)

- My building → upload the sample plan → **Read my floor plan**. It finds rooms, hallways and doors in about 3 seconds, all in the browser.
- Plan a route: a classroom on one side → a classroom on the far side, passing period. "Calm route: hallways only, never through a classroom, at most 35% longer than the shortest."
- My spots → mark a **loud spot** on the route → if another hallway can get you there within the length cap, the route moves to it (try a spot in the middle of a hallway that has a parallel option).
- Click a classroom → **Sound reading** → upload a clap recording → "Echo 1.2 s, measured on this phone. The recording is analyzed here and thrown away."

## 5. Plan the day and the fixes (45 s)

- My day → TJ Blue Day preset → fill 3 rooms → **Plan my day**: route score (averaged over walking time, so packed halls count for longer), metres, walking time, % of walking time in high-load spots, and how much "leaving 2–3 minutes early" would cut that: an accommodation you can ask for.
- Planning assistant → click "We have $15,000 for Thomas Jefferson…". Claude searches, looks up the school and runs the fix planner (you see each tool call). Answer: free staggered passing periods first, with the source of each number.

## 6. Close (15 s)

"Public data for every school, physics for every room, honest ranges, and nothing about the student or their building ever leaves their device."

## If something goes wrong

- AI says "unavailable (budget reached / no key)": that's the demo fallback working. Keep going.
- Map blank: refresh once. The map tiles come from OpenFreeMap.
- Floor plan reader slow: the provisional twin appears first. AI labels are optional.
