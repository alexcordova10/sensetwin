import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Panel } from "./ui";
import { useAccount } from "../store/account";
import { listTwins, twinsForSchool, type Entry } from "../lib/twinstore";
import { loadHomeSchool, saveHomeSchool, type HomeSchool } from "../lib/userdata";

// Make it obvious that people can add their own school's data (needs a free account).
// With a school: "Make this my school", and new uploads come pre-linked. If you already have this school's floor
// plans (linked to it, or, for your own school, plans not linked to any school yet), the main button opens them
// directly instead of asking for an upload again.
export default function AddYourSchoolData({ schoolName, school }: { schoolName?: string; school?: HomeSchool }) {
  const account = useAccount((a) => a.account);
  const [mine, setMine] = useState<Entry[]>([]);
  const [home, setHome] = useState<HomeSchool | null>(null);
  useEffect(() => {
    if (!school) return;
    (async () => {
      const [linked, h] = await Promise.all([twinsForSchool(school.id), loadHomeSchool()]);
      setHome(h);
      // your own school: plans saved before linking existed belong to it too
      const unlinked = h?.id === school.id && !linked.length ? (await listTwins()).filter((t) => !t.school) : [];
      setMine([...linked, ...unlinked].sort((a, b) => parseFloat(a.floor) - parseFloat(b.floor)));
    })().catch(() => undefined);
  }, [school]);
  const isHome = Boolean(school && home?.id === school.id);
  const toggleHome = () => {
    if (!school) return;
    const next = isHome ? null : school;
    setHome(next);
    saveHomeSchool(next).catch(() => undefined);
  };
  const twinLink = school ? `/twin?school=${encodeURIComponent(school.id)}&schoolName=${encodeURIComponent(school.name)}` : "/twin";
  if (account && mine.length > 0) {
    return (
      <Panel className="flex flex-col gap-2 !border-accent" data-testid="my-buildings-for-school">
        <h2 className="font-semibold">Your building</h2>
        <p className="text-sm">Your floor plan{mine.length > 1 ? "s" : ""}: a score for every room and hallway, calm routes, and the 3D sound flow.</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link to="/twin" state={{ open: mine[0].id }} className="inline-flex items-center min-h-11 px-5 bg-accent text-on-accent font-semibold no-underline">Open your building</Link>
          <span className="text-sm">
            {mine.map((b, i) => <span key={b.id}>{i > 0 && " · "}<Link to="/twin" state={{ open: b.id }}>floor {b.floor}</Link></span>)}
            {" · "}<Link to={twinLink}>add a floor</Link>
          </span>
        </div>
        {school && (
          <button type="button" onClick={toggleHome} aria-pressed={isHome} className="self-start text-sm font-semibold underline">
            {isHome ? "★ My school (the map opens here)" : "☆ Make this my school"}
          </button>
        )}
      </Panel>
    );
  }
  return (
    <Panel className="flex flex-col gap-2 !border-accent">
      <h2 className="font-semibold">{schoolName ? "Go here? Go room by room" : "Go room by room in your school"}</h2>
      <p className="text-sm">Upload the evacuation map to get a score for every room and hallway, plus calm routes between classes. Free account.</p>
      <div className="flex flex-wrap gap-2">
        {account ? (
          <Link to={twinLink} className="inline-flex items-center min-h-11 px-5 bg-accent text-on-accent font-semibold no-underline">Add your building</Link>
        ) : (
          <>
            <Link to={`/signin?mode=signup&next=${encodeURIComponent(twinLink)}`} className="inline-flex items-center min-h-11 px-5 bg-accent text-on-accent font-semibold no-underline">Create a free account</Link>
            <Link to={`/signin?next=${encodeURIComponent(twinLink)}`} className="inline-flex items-center min-h-11 px-4 border border-line font-semibold no-underline text-ink">Sign in</Link>
          </>
        )}
      </div>
      {school && (
        <button type="button" onClick={toggleHome} aria-pressed={isHome} className="self-start text-sm font-semibold underline">
          {isHome ? "★ My school (the map opens here)" : "☆ Make this my school"}
        </button>
      )}
    </Panel>
  );
}
