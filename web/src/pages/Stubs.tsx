import { Link } from "react-router";
import Page from "./Page";
import { EmptyState } from "../components/ui";
import { SECONDARY } from "../components/AppShell";

// Pages whose features arrive in later build steps. Each says what it will do and what to do now.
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
