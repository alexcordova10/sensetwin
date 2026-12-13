import { Link } from "react-router";
import { Panel } from "./ui";
import { useAccount } from "../store/account";

// Make it obvious that people can add their own school's data (needs a free account).
export default function AddYourSchoolData({ schoolName }: { schoolName?: string }) {
  const account = useAccount((a) => a.account);
  return (
    <Panel className="flex flex-col gap-2 !border-accent">
      <h2 className="font-semibold">{schoolName ? `Go to ${schoolName}? Add your own data` : "Know a school from the inside? Add your own data"}</h2>
      <p className="text-sm">The map estimates every school from public data. With a free account you can go room by room: add your building's evacuation map, your bell schedule and classes, and sound readings from your phone. You get calm routes between classes and a SenseTwin Score for every room and hallway.</p>
      <div className="flex flex-wrap gap-2">
        {account ? (
          <Link to="/twin" className="inline-flex items-center min-h-11 px-5 rounded-[var(--radius)] bg-accent text-white font-semibold no-underline">Add your building</Link>
        ) : (
          <>
            <Link to="/signin?mode=signup&next=/twin" className="inline-flex items-center min-h-11 px-5 rounded-[var(--radius)] bg-accent text-white font-semibold no-underline">Create a free account</Link>
            <Link to="/signin?next=/twin" className="inline-flex items-center min-h-11 px-4 rounded-[var(--radius)] border border-line font-semibold no-underline text-ink">Sign in</Link>
          </>
        )}
      </div>
    </Panel>
  );
}
