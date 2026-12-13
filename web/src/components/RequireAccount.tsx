import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import Page from "../pages/Page";
import { Panel } from "./ui";
import { useAccount } from "../store/account";

// Personalization features need a free account. Explains what you get, then links to sign up / sign in.
export default function RequireAccount({ title, children }: { title: string; children: ReactNode }) {
  const { account, loaded } = useAccount();
  const loc = useLocation();
  if (!loaded) return <Page title={title} lead="Checking your account…" />;
  if (account) return <>{children}</>;
  const next = encodeURIComponent(loc.pathname + loc.search);
  return (
    <Page title={title} lead="Create a free account to add data for your school and make SenseTwin yours.">
      <Panel className="flex flex-col gap-4 max-w-2xl">
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li><strong>Add your building</strong> from your school's evacuation map: rooms, hallways, calm routes.</li>
          <li><strong>Your bell schedule and classes</strong>: a calm route for every class change.</li>
          <li><strong>Sound readings</strong> from your phone, saved to each room and time of day.</li>
          <li><strong>Your sensory profile</strong>, so every score is weighted for you.</li>
        </ul>
        <p className="text-sm text-muted">Your profile, schedule, spots and readings are saved encrypted to your account so they follow you between devices. Floor plans stay on the device where you add them. No ads, no tracking.</p>
        <div className="flex flex-wrap gap-3">
          <Link to={`/signin?mode=signup&next=${next}`} className="inline-flex items-center min-h-11 px-5 rounded-[var(--radius)] bg-accent text-white font-semibold no-underline">Create a free account</Link>
          <Link to={`/signin?next=${next}`} className="inline-flex items-center min-h-11 px-5 rounded-[var(--radius)] border border-line font-semibold no-underline text-ink">Sign in</Link>
        </div>
      </Panel>
    </Page>
  );
}
