# Judge Q&A (prep)

Short, honest answers. If a judge asks something not here, "we don't know yet, and here's how we'd find out" is a good answer.

**Is this measured?**
No. Everything is an estimate from public data, published research and room acoustics, and the site says so on every page. Each number has a source label and a range from 500 Monte Carlo draws. Students can add their own phone readings, which are labeled "your reading (phone, uncalibrated)".

**How do you know the estimates are any good?** (How it works → What we checked)
- Our echo formulas match the pyroomacoustics library to within 0.07%.
- Simulated classroom echo times fall inside the range measured in 216 real U.S. classrooms in 100% of draws (published 0.29–0.84 s).
- Two ways of reading the national noise map agree on the noise band for 89.4% of Virginia schools.
- Phone measurements (NoiseCapture) only loosely agree with the noise map (rank correlation 0.11). We say that openly: phones record all sound for a few minutes, while the map models 24-hour transportation noise.
- We have not yet validated room-by-room estimates against measurements in a real school. That's the next step.

**What's the biggest uncertainty?**
For a typical school it's the number of floors (many buildings don't list it), which can swing the score by about 17 points for the example school in our sensitivity chart. That's why ranges are wide where data is missing.

**Isn't publishing school floor plans a security risk?**
Yes, so we don't. Floor plans and twins are stored only in the uploader's browser, never on our server, never in our code, and never shown to anyone else. Our git hooks block floor plan images and twin files from ever being committed. If a student uses the AI label reader, the image passes once through our server to Claude and isn't kept; they can skip that step and label rooms by hand.

**How is AI used?**
Claude does four things: reads room labels on a floor plan, turns a student's own words into profile settings they confirm, explains a school's numbers in plain language, and plans with tool calls in the Planning assistant. The numbers never come from Claude's memory. They come from our tools, which run in the user's browser on our data, and the assistant has to cite them. AI text is marked "AI-generated". Each feature has a no-AI fallback.

**How do you control cost and abuse?**
The API key stays on the server, encrypted, never sent to the browser. There's a monthly budget, per-feature daily caps per visitor (a one-way daily code, not their IP address), at most 10 tool calls per question, and cached explanations. The admin page shows usage and can turn features off.

**Why "where fixes could help most" instead of rankings?**
A ranking would invite "worst school" headlines from uncertain estimates. We only mark a school when it's in its state's top fifth in at least 80% of random draws. In Virginia, 397 of 1,850 schools are too uncertain to call, and we say that too.

**How is a route scored?**
By adding up the walk over time, like a noise "dose": each part of the route counts for the seconds you'd spend there, and crowded halls are slower (a published walking-speed vs crowd-density relation, Weidmann 1993). The route score is that time-weighted average SenseTwin Score. On TJ it changed scores by under half a point typically and up to ~3 points in packed passing periods, so it refines the numbers rather than replacing them. We haven't yet checked it against how students rate their walks; that's planned with our TJ data.

**Do the routes really avoid classrooms?**
Yes, that's a hard rule. Routes use only hallways, lobbies and doorways. In our audit on the TJ twin, 1,200 of 1,200 trips stayed in hallways, with 0 cut-throughs and 0 calm routes over the length cap (+35% or +15 m). The only exception is a staff room whose only door opens into a library or office, and the app shows a note when that happens.

**Who is this for?**
Students with sound sensitivity (autistic students and others) and their families, to plan the day and ask for accommodations. Also teachers and principals, to decide what to fix first. Free fixes like staggered passing periods come first.

**What would you do next?**
Measure real rooms at our school (with permission) to validate the room model; get a facilities person to check our fix costs (all marked "ESTIMATE – verify"); have a human verify every row of the evidence table (all 198 are marked "needs human check"); and test it with students who'd use it.

**What can't it do?**
It can't measure your school, see playgrounds or HVAC noise, or know how a particular person will feel. It's a planning aid, never a diagnosis.
