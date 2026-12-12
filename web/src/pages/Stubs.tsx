import { Link } from "react-router";
import Page from "./Page";
import { EmptyState } from "../components/ui";
import { SECONDARY } from "../components/AppShell";

// Pages whose features arrive in later build steps. Each says what it will do and what to do now.
export function Twin() {
  return (
    <Page title="My building" lead="Turn a photo of your school's evacuation map into a private digital twin: room-by-room noise, echo and crowding, and calm routes between classes.">
      <EmptyState title="No building yet">
        Upload a photo of an evacuation map to start. It stays on this device. Only the room labels are read by AI, and only if you choose.
      </EmptyState>
    </Page>
  );
}
export function MyDay() {
  return (
    <Page title="My day" lead="Your classes in order, with a calm route for every passing period and a quiet spot near each class.">
      <EmptyState title="Add your building and schedule">
        My day needs a building twin and your bell schedule. Both are saved only in this browser.
      </EmptyState>
    </Page>
  );
}
export function Profile() {
  return (
    <Page title="Your sensory profile" lead="Tell us what's hard for you, in your own words or with sliders. The whole site re-ranks for you.">
      <EmptyState title="No profile yet">
        Until you set one, noise, echo and crowding count equally. Your profile stays on this device.
      </EmptyState>
    </Page>
  );
}
export function Assistant() {
  return (
    <Page title="Planning assistant" lead="Ask how to spend a budget on a school. Every number in the answer comes from SenseTwin's own models, with its source.">
      <EmptyState title="Coming soon">Open a school first, then ask something like "We have $15,000: what should we fix first?"</EmptyState>
    </Page>
  );
}
export function Optimizer() {
  return (
    <Page title="Fix planner" lead="Pick fixes by how much they help per dollar. Free fixes, like staggered passing periods, come first.">
      <EmptyState title="Coming soon">Open a school or your building to compare fixes.</EmptyState>
    </Page>
  );
}
export function About() {
  return (
    <Page title="How it works" lead="What SenseTwin measures, what it estimates, and what it can't know.">
      <EmptyState title="Method notes are being written">The evidence table, validation report and limitations will live here.</EmptyState>
    </Page>
  );
}
export function Privacy() {
  return (
    <Page title="Privacy" lead="Floor plans, schedules, profiles and sound readings stay in your browser. No accounts. No tracking.">
      <EmptyState title="Full privacy notes coming">Each feature will explain exactly what leaves your device, which is almost nothing.</EmptyState>
    </Page>
  );
}
export function School() {
  return (
    <Page title="School">
      <EmptyState title="School profiles arrive with the map" action={<Link to="/">Back to the map</Link>}>
        Each school will show its Sensory Index, what drives it, and suggested fixes.
      </EmptyState>
    </Page>
  );
}
export function Admin() {
  return (
    <Page title="Admin">
      <EmptyState title="Admin sign-in is being built">This page will be password-protected.</EmptyState>
    </Page>
  );
}
export function More() {
  return (
    <Page title="More">
      <ul className="flex flex-col divide-y divide-line border-y border-line">
        {SECONDARY.map((s) => (
          <li key={s.to}>
            <Link to={s.to} className="flex min-h-14 items-center text-lg text-ink no-underline">{s.label}</Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
export function NotFound() {
  return (
    <Page title="Page not found">
      <Link to="/">Go to the school map</Link>
    </Page>
  );
}
