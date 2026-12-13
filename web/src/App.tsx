import { createBrowserRouter, RouterProvider } from "react-router";
import AppShell from "./components/AppShell";
import Home from "./pages/Home";

// Only the map (home page) loads up front. Every other page is its own file, downloaded the first time you open it,
// so the first visit is faster (especially on phones).
const page = (load: () => Promise<{ default: React.ComponentType }>) => () => load().then((m) => ({ Component: m.default }));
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

export default function App() {
  return <RouterProvider router={router} />;
}
