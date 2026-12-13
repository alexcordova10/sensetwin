import { useState } from "react";
import { Link, useNavigate } from "react-router";
import Page from "./Page";
import { Button, Panel } from "../components/ui";
import RequireAccount from "../components/RequireAccount";
import { useAccount } from "../store/account";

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
