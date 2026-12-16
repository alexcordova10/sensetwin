import { useEffect, useState } from "react";
import Page from "./Page";
import { Button, Panel } from "../components/ui";
import { deleteAll, exportAll, storedSummary } from "../lib/userdata";
import { useProfile, DEFAULT_PROFILE } from "../store/profile";
import { deleteAccountTwin, useAccount } from "../store/account";
import { listTwins } from "../lib/twinstore";

/*
  Privacy: what stays on your device (almost everything), what leaves it (only the two opt-in AI features),
  and controls to export or delete everything this site stored in this browser.
*/
export default function Privacy() {
  const [sum, setSum] = useState<Awaited<ReturnType<typeof storedSummary>> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const setProfile = useProfile((s) => s.setProfile);
  const refresh = () => storedSummary().then(setSum).catch(() => setSum(null));
  useEffect(() => {
    refresh();
  }, []);

  async function doExport() {
    const blob = await exportAll();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `sensetwin-my-data-${new Date().toISOString().slice(0, 10)}.sensetwin.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg("Downloaded. It includes any floor plans you added: keep the file private.");
  }

  async function doDelete() {
    const signedIn = Boolean(useAccount.getState().account);
    if (!confirm(`Delete everything SenseTwin stored in this browser${signedIn ? " and the personal data saved to your account" : ""}? Buildings (floor plans), spots, readings, schedule and profile will be erased. This can't be undone.`)) return;
    const buildings = signedIn ? await listTwins().catch(() => []) : [];
    await deleteAll();
    setProfile(DEFAULT_PROFILE);
    if (signedIn) {
      await useAccount.getState().push(); // saves the now-empty data, so the account doesn't restore it
      for (const b of buildings) await deleteAccountTwin(b.id).catch(() => undefined);
    }
    await refresh();
    setMsg(signedIn ? "Deleted from this browser and from your account's saved data. Nothing from SenseTwin is left in this browser." : "Deleted. Nothing from SenseTwin is left in this browser.");
  }

  return (
    <Page title="Privacy" lead="No ads. No tracking. Your buildings and settings are saved encrypted to your account, and only you can see them.">
      <div className="flex flex-col gap-6">
        <Panel>
          <h2 className="font-display text-xl mb-3">Your data on this device</h2>
          {sum ? (
            <ul className="text-sm grid grid-cols-2 gap-1 mb-4">
              <li>Buildings (floor plans): <strong>{sum.buildings}</strong></li>
              <li>Spots: <strong>{sum.spots}</strong></li>
              <li>Sound readings (numbers only): <strong>{sum.readings}</strong></li>
              <li>Saved AI label answers: <strong>{sum.savedLabels}</strong></li>
              <li>Schedule: <strong>{sum.schedule ? "yes" : "no"}</strong></li>
              <li>Sensory profile: <strong>{sum.profile ? "yes" : "no"}</strong></li>
            </ul>
          ) : (
            <p className="text-sm text-muted mb-4">Storage isn't available in this browser (for example, a private window).</p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button variant="quiet" onClick={doExport}>Export my data</Button>
            <Button onClick={doDelete}>Delete all my data</Button>
          </div>
          {msg && <p role="status" className="mt-3 text-sm">{msg}</p>}
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-3">How your data is protected</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li><strong>Floor plans and building twins.</strong> Detailed school layouts could help someone plan harm, so they are encrypted before they're saved to your account, readable only when you're signed in, never shown to anyone else, and never put in our code.</li>
            <li><strong>Sound readings.</strong> Recordings are analyzed in your browser and thrown away immediately; only the numbers are kept. Please don't record conversations, and follow your school's rules.</li>
            <li><strong>Your location.</strong> “Use my location” asks your browser for your position only to center the map and list nearby schools. It never leaves your browser and isn’t saved.</li>
            <li><strong>Without an account</strong> nothing personal is saved: you can browse the school map and use the sound meter.</li>
          </ul>
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-3">Your account</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li><strong>What's saved to it:</strong> your sensory profile, bell schedule and classes, spots, sound readings (numbers only), phone calibration and your default school, so they follow you between devices. It's encrypted on our server with post-quantum encryption (ML-KEM-768, the U.S. NIST standard, with ChaCha20-Poly1305).</li>
            <li><strong>Your buildings:</strong> floor plans and twins, encrypted the same way, so they open on any device where you sign in. Each account can save up to 8 floors.</li>
            <li><strong>Sign-in:</strong> your password is stored only as a one-way hash and your email encrypted. With "Continue with Google", Google tells us only your email address (verified) and we keep nothing else from Google: no contacts, no files, no Google password. We never email you and never share or sell anything. You must be 13 or older.</li>
            <li><strong>Delete:</strong> “Delete my account” on the Account page erases the account and everything saved to it.</li>
          </ul>
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-3">What leaves your device (only if you use these AI features)</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li><strong>Floor Plan Reader:</strong> to read the room labels, the floor plan image goes once through our server to Claude (Anthropic). Our server passes it straight through and keeps nothing. You can skip it and label rooms yourself in the editor.</li>
            <li><strong>Personal profile helper:</strong> the words you type about what's hard for you go through our server to Claude the same way. The sliders work without it.</li>
            <li><strong>Planning assistant and “Explain this school”:</strong> your question and public school data go to Claude. Explanations of a school are cached on our server per school (they contain no personal data).</li>
          </ul>
          <p className="mt-3 text-sm text-muted">Our server counts how many AI requests each network makes per day (using a one-way scrambled code that changes every day, not your address), so one visitor can't use up the budget. It logs counts and token numbers only, never what you typed or uploaded.</p>
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-3">The national map</h2>
          <p>School estimates come from public data (federal school records, the national transportation noise map, open building footprints). Map tiles are loaded from OpenFreeMap. We use no analytics or tracking cookies.</p>
        </Panel>
      </div>
    </Page>
  );
}
