import { NavLink, Outlet, Link } from "react-router";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useConfig } from "../store/config";
import { useAccount } from "../store/account";

// Header button: "Sign in" when signed out, the account (with a dot when syncing) when signed in.
function AccountButton() {
  const { account, loaded } = useAccount();
  if (!loaded) return null;
  return account ? (
    <Link to="/account" className="ml-2 inline-flex items-center min-h-10 px-3 rounded-full border border-line no-underline text-ink text-sm" title={account.email}>
      {account.role === "admin" ? "Team admin" : "Account"}
    </Link>
  ) : (
    <Link to="/signin" className="ml-2 inline-flex items-center min-h-10 px-4 rounded-full bg-accent text-white no-underline text-sm font-semibold">Sign in</Link>
  );
}

// Main sections. "More" on phones holds the rest so the bottom bar stays thumb-sized.
const PRIMARY = [
  { to: "/", label: "Schools", icon: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z M9 3v15 M15 6v15" },
  { to: "/twin", label: "My building", icon: "M4 20V9l8-5 8 5v11 M4 20h16 M9 20v-6h6v6" },
  { to: "/my-day", label: "My day", icon: "M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5" },
  { to: "/profile", label: "Profile", icon: "M12 12a4 4 0 100-8 4 4 0 000 8z M4 21a8 8 0 0116 0" },
];
const SECONDARY = [
  { to: "/assistant", label: "Planning assistant" },
  { to: "/optimizer", label: "Fix planner" },
  { to: "/meter", label: "Sound meter" },
  { to: "/about", label: "How it works" },
  { to: "/privacy", label: "Privacy" },
  { to: "/account", label: "Account" },
];

function Icon({ d }: { d: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default function AppShell() {
  const config = useConfig((c) => c.config);
  return (
    <Tooltip.Provider>
      <a href="#main" className="skip-link">Skip to content</a>
      <div className="min-h-dvh flex flex-col">
        {/* Honesty banner: always visible, never dismissable. */}
        <div className="bg-ink text-surface text-sm text-center px-4 py-1.5">
          <strong className="font-semibold">Estimates, not measurements.</strong>{" "}
          <span className="opacity-85 hidden sm:inline">Every number shows its source and a likely range.</span>
          {config?.bannerText && <span className="block opacity-85">{config.bannerText}</span>}
        </div>

        <header className="border-b border-line bg-fog/95 backdrop-blur sticky top-0 z-30">
          <div className="mx-auto max-w-7xl flex items-center gap-6 px-4 md:px-6 h-16">
            <Link to="/" className="flex items-baseline gap-2 no-underline text-ink" aria-label="SenseTwin home">
              <Wordmark />
            </Link>
            {config?.demo && (
              <span className="font-mono text-[0.75rem] px-2 py-1 rounded-[var(--radius-sm)] bg-accent-soft text-accent" title="AI features show saved example answers right now.">
                demo mode
              </span>
            )}
            <nav aria-label="Main" className="hidden md:flex items-center gap-1 ml-auto">
              {[...PRIMARY, ...SECONDARY.slice(0, 3)].map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.to === "/"}
                  className={({ isActive }) =>
                    `px-3 py-2 rounded-[var(--radius-sm)] no-underline ${isActive ? "text-accent bg-accent-soft font-semibold" : "text-ink hover:bg-sunk"}`
                  }
                >
                  {n.label}
                </NavLink>
              ))}
            </nav>
            <div className="ml-auto md:ml-0"><AccountButton /></div>
          </div>
        </header>

        <main id="main" className="flex-1 pb-24 md:pb-0">
          <Outlet />
        </main>

        <footer className="border-t border-line text-sm text-muted mb-20 md:mb-0">
          <div className="mx-auto max-w-7xl px-4 md:px-6 py-6 flex flex-wrap gap-x-6 gap-y-2">
            <span>SenseTwin · a Presidential AI Challenge project</span>
            <Link className="text-muted" to="/about">How it works</Link>
            <Link className="text-muted" to="/privacy">Privacy</Link>
            <Link className="text-muted" to="/admin">Admin</Link>
          </div>
        </footer>

        {/* Phone navigation: bottom bar, reachable with one thumb. */}
        <nav aria-label="Main" className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-line pb-[env(safe-area-inset-bottom)]">
          <ul className="grid grid-cols-5">
            {PRIMARY.map((n) => (
              <li key={n.to}>
                <NavLink
                  to={n.to}
                  end={n.to === "/"}
                  className={({ isActive }) =>
                    `flex flex-col items-center gap-0.5 py-2 text-[0.75rem] no-underline min-h-14 ${isActive ? "text-accent font-semibold" : "text-muted"}`
                  }
                >
                  <Icon d={n.icon} />
                  {n.label}
                </NavLink>
              </li>
            ))}
            <li>
              <NavLink
                to="/more"
                className={({ isActive }) =>
                  `flex flex-col items-center gap-0.5 py-2 text-[0.75rem] no-underline min-h-14 ${isActive ? "text-accent font-semibold" : "text-muted"}`
                }
              >
                <Icon d="M5 12h.01 M12 12h.01 M19 12h.01" />
                More
              </NavLink>
            </li>
          </ul>
        </nav>
      </div>
    </Tooltip.Provider>
  );
}

// Wordmark: "Sense" in the display serif, "Twin" set in the mono face, which stands for the
// measured/estimated twin. A small load-scale bar under it echoes the app's color scale.
function Wordmark() {
  return (
    <span className="flex flex-col leading-none">
      <span className="text-[1.375rem]">
        <span className="font-display">Sense</span>
        <span className="font-mono font-bold tracking-tight">Twin</span>
      </span>
      <span className="mt-1 flex h-1 w-full rounded-full overflow-hidden" aria-hidden="true">
        {[1, 3, 5, 7].map((i) => (
          <span key={i} className="flex-1" style={{ background: `var(--load-${i})` }} />
        ))}
      </span>
    </span>
  );
}

export { SECONDARY };
