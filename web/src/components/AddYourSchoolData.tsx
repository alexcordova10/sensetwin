import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Panel } from "./ui";
import { useAccount } from "../store/account";
import { twinsForSchool, type Entry } from "../lib/twinstore";
import { loadHomeSchool, saveHomeSchool, type HomeSchool } from "../lib/userdata";

// Make it obvious that people can add their own school's data (needs a free account).
// With a school: links to your saved buildings for it, "Make this my school", and new uploads come pre-linked.
export default function AddYourSchoolData({ schoolName, school }: { schoolName?: string; school?: HomeSchool }) {
  const account = useAccount((a) => a.account);
  const [mine, setMine] = useState<Entry[]>([]);
  const [home, setHome] = useState<HomeSchool | null>(null);
  useEffect(() => {
    if (!school) return;
    twinsForSchool(school.id).then(setMine).catch(() => undefined);
    loadHomeSchool().then(setHome).catch(() => undefined);
  }, [school]);
  const isHome = Boolean(school && home?.id === school.id);
  const toggleHome = () => {
    if (!school) return;
    const next = isHome ? null : school;
    setHome(next);
    saveHomeSchool(next).catch(() => undefined);
  };
  const twinLink = school ? `/twin?school=${encodeURIComponent(school.id)}&schoolName=${encodeURIComponent(school.name)}` : "/twin";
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
      {mine.length > 0 && (
        <p className="text-sm" data-testid="my-buildings-for-school">
          <span className="font-semibold">Your building:</span>{" "}
          {mine.map((b, i) => (
            <span key={b.id}>{i > 0 && ", "}<Link to="/twin" state={{ open: b.id }}>floor {b.floor}</Link></span>
          ))}
        </p>
      )}
      {school && (
        <button type="button" onClick={toggleHome} aria-pressed={isHome} className="self-start text-sm font-semibold underline">
          {isHome ? "★ My school (the map opens here)" : "☆ Make this my school"}
        </button>
      )}
    </Panel>
  );
}
