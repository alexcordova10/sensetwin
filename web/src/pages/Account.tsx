import { useState } from "react";
import { Link, useNavigate } from "react-router";
import Page from "./Page";
import { Button, Panel } from "../components/ui";
import RequireAccount from "../components/RequireAccount";
import { useAccount } from "../store/account";
import { saveSchedule } from "../lib/userdata";

// The team's demo: TJHSST's Blue/Red/Anchor day schedule filled with real TJ rooms (floor 1 twin), so My day works
// right away. Room names match the TJ twin's labels exactly.
const TJ_DEMO_SCHEDULE = {
  preset: "tjhsst",
  twinId: "tjhsst-floor-1",
  // classes on both floors, so My day shows routes up and down the stairs
  rooms: {
    anchor: { Advisory: "Room 111", "Period 1": "7 Optics", "Period 2": "207 Robot", "Period 3": "15 CS Lab", "Lunch/JLC": "Cafeteria", "Period 4": "Room 211", "Period 5": "Room 135", "Period 6": "203 DNA", "Period 7": "Room 87" },
    blue: { "Period 1": "7 Optics", "Period 2": "207 Robot", Lunch: "Cafeteria", "Period 3": "Room 211", "Period 4": "22 BIO" },
    red: { "Period 5": "Room 135", "Period 6": "203 DNA", Lunch: "Cafeteria", "Period 7": "241 Lecture Hall", "8A": "Library", "8B": "Room 58" },
  },
};

export default function Account() {
  return (
    <RequireAccount title="Your account">
      <AccountInner />
    </RequireAccount>
  );
}

function AccountInner() {
  const { account, lastSync, syncing, error, push, signOut, deleteAccount } = useAccount();
  const [alsoBuildings, setAlsoBuildings] = useState(false);
  const navigate = useNavigate();
  if (!account) return null;
  return (
    <Page title="Your account" lead={account.role === "admin" ? "Team admin account: TJHSST demo buildings are saved to this account." : `Signed in as ${account.email}`}>
      <div className="flex flex-col gap-6 max-w-2xl">
        <Panel className="flex flex-col gap-2">
          <h2 className="font-semibold">Sync</h2>
          <p className="text-sm">Your profile, bell schedule, spots, sound readings and phone calibration are saved encrypted to your account. {syncing ? "Saving…" : lastSync ? `Last saved ${new Date(lastSync).toLocaleTimeString()}.` : ""}</p>
          {error && <p role="alert" className="text-sm text-accent">{error}</p>}
          <div><Button variant="quiet" onClick={push}>Save now</Button></div>
          <p className="text-xs text-muted">Floor plans aren't synced: they stay on the device where you added them{account.role === "admin" ? ", except this team account's demo buildings" : ""}. <Link to="/privacy">Export or delete data on this device</Link>.</p>
        </Panel>
        <Panel className="flex flex-col gap-2">
          <h2 className="font-semibold">Sign out</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={alsoBuildings} onChange={(e) => setAlsoBuildings(e.target.checked)} />Also remove my buildings (floor plans) from this device (for shared computers)</label>
          <div><Button onClick={async () => { await signOut(alsoBuildings); navigate("/"); }}>Sign out</Button></div>
        </Panel>
        {account.role === "admin" && <DemoSetup />}
        {account.role !== "admin" && (
          <Panel className="flex flex-col gap-2">
            <h2 className="font-semibold">Delete account</h2>
            <p className="text-sm">Permanently deletes your account and everything saved to it. This can't be undone.</p>
            <div><Button variant="quiet" onClick={async () => { if (confirm("Delete your account and all data saved to it?")) { await deleteAccount(); navigate("/"); } }}>Delete my account</Button></div>
          </Panel>
        )}
      </div>
    </Page>
  );
}

function DemoSetup() {
  const [done, setDone] = useState(false);
  return (
    <Panel className="flex flex-col gap-2">
      <h2 className="font-semibold">TJHSST demo</h2>
      <ol className="list-decimal pl-5 text-sm flex flex-col gap-1">
        <li>One time only: in <Link to="/twin">My building</Link>, open the files <code>tjhsst-floor-1.sensetwin.json</code> and <code>tjhsst-floor-2.sensetwin.json</code>. They're saved encrypted to this admin account and load automatically on any device where you sign in as admin.</li>
        <li>Load the demo bell schedule: Blue, Red and Anchor days with real TJ rooms, so My day has calm routes right away.</li>
      </ol>
      <div><Button onClick={async () => { await saveSchedule(TJ_DEMO_SCHEDULE); setDone(true); }}>Load TJ demo schedule</Button></div>
      {done && <p role="status" className="text-sm">Loaded. Open <Link to="/my-day">My day</Link> and press “Plan my day”.</p>}
    </Panel>
  );
}
