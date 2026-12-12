import { createBrowserRouter, RouterProvider } from "react-router";
import AppShell from "./components/AppShell";
import Home from "./pages/Home";
import Design from "./pages/Design";
import Admin from "./pages/Admin";
import School from "./pages/School";
import Twin from "./pages/Twin";
import MyDay from "./pages/MyDay";
import Privacy from "./pages/Privacy";
import Profile from "./pages/Profile";
import Optimizer from "./pages/Optimizer";
import Assistant from "./pages/Assistant";
import * as P from "./pages/Stubs";

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: "/", element: <Home /> },
      { path: "/school/:id", element: <School /> },
      { path: "/twin", element: <Twin /> },
      { path: "/my-day", element: <MyDay /> },
      { path: "/profile", element: <Profile /> },
      { path: "/assistant", element: <Assistant /> },
      { path: "/optimizer", element: <Optimizer /> },
      { path: "/about", element: <P.About /> },
      { path: "/privacy", element: <Privacy /> },
      { path: "/admin", element: <Admin /> },
      { path: "/more", element: <P.More /> },
      { path: "/design", element: <Design /> },
      { path: "*", element: <P.NotFound /> },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
