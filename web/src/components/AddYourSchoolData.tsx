import { Link } from "react-router";
import { Panel } from "./ui";
import { useAccount } from "../store/account";

// Make it obvious that people can add their own school's data (needs a free account).
export default function AddYourSchoolData({ schoolName }: { schoolName?: string }) {
  const account = useAccount((a) => a.account);
  return (
    <Panel className="flex flex-col gap-2 !border-accent">
      <h2 className="font-semibold">{schoolName ? "Go here? Go room by room" : "Go room by room in your school"}</h2>
      <p className="text-sm">Upload the evacuation map to get a score for every room and hallway, plus calm routes between classes. Free account.</p>
      <div className="flex flex-wrap gap-2">
        {account ? (
          <Link to="/twin" className="inline-flex items-center min-h-11 px-5 bg-accent text-on-accent font-semibold no-underline">Add your building</Link>
        ) : (
          <>
            <Link to="/signin?mode=signup&next=/twin" className="inline-flex items-center min-h-11 px-5 bg-accent text-on-accent font-semibold no-underline">Create a free account</Link>
            <Link to="/signin?next=/twin" className="inline-flex items-center min-h-11 px-4 border border-line font-semibold no-underline text-ink">Sign in</Link>
          </>
        )}
      </div>
    </Panel>
  );
}
