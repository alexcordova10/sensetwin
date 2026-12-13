import { createBrowserRouter, RouterProvider } from "react-router";
import AppShell from "./components/AppShell";
import Home from "./pages/Home";

// Only the map (home page) loads up front. Every other page is its own file, downloaded the first time you open it,
// so the first visit is faster (especially on phones).
const page = (load: () => Promise<{ default: React.ComponentType }>) => {
  PAGES.push(load);
  return () => load().then((m) => ({ Component: m.default }));
};
const PAGES: (() => Promise<unknown>)[] = [];
const stub = (name: "More" | "NotFound") => () => import("./pages/Stubs").then((m) => ({ Component: m[name] }));

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: "/", element: <Home /> },
      { path: "/school/:id", lazy: page(() => import("./pages/School")) },
      { path: "/twin", lazy: page(() => import("./pages/Twin")) },
      { path: "/my-day", lazy: page(() => import("./pages/MyDay")) },
      { path: "/profile", lazy: page(() => import("./pages/Profile")) },
      { path: "/assistant", lazy: page(() => import("./pages/Assistant")) },
      { path: "/optimizer", lazy: page(() => import("./pages/Optimizer")) },
      { path: "/about", lazy: page(() => import("./pages/About")) },
      { path: "/privacy", lazy: page(() => import("./pages/Privacy")) },
      { path: "/meter", lazy: page(() => import("./pages/Meter")) },
      { path: "/signin", lazy: page(() => import("./pages/SignIn")) },
      { path: "/account", lazy: page(() => import("./pages/Account")) },
      { path: "/admin", lazy: page(() => import("./pages/Admin")) },
      { path: "/more", lazy: stub("More") },
      { path: "/design", lazy: page(() => import("./pages/Design")) },
      { path: "*", lazy: stub("NotFound") },
    ],
  },
]);

// After the first page is up, quietly download the other pages' code so the first click on any of them is instant.
const idle = (fn: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1500));
idle(() => PAGES.reduce((p, load) => p.then(() => load().catch(() => undefined)), Promise.resolve() as Promise<unknown>));

export default function App() {
  return <RouterProvider router={router} />;
}
