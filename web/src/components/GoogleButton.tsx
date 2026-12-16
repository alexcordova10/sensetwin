import { useEffect, useRef, useState } from "react";

/*
  Google's own "Continue with Google" button (Google Identity Services). Google checks the person and hands us a
  signed ID token; our server verifies it. Shows nothing if the site has no Google client ID configured.
*/

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
type Gsi = {
  accounts: { id: { initialize: (o: Record<string, unknown>) => void; renderButton: (el: HTMLElement, o: Record<string, unknown>) => void } };
};
let loading: Promise<Gsi> | null = null;
function loadGsi(): Promise<Gsi> {
  return (loading ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => ok((window as unknown as { google: Gsi }).google);
    s.onerror = () => {
      loading = null;
      fail(new Error("Couldn't reach Google. Check your connection, or use email and password."));
    };
    document.head.appendChild(s);
  }));
}

export const googleEnabled = Boolean(CLIENT_ID);

export default function GoogleButton({ onCredential, text = "continue_with" }: { onCredential: (credential: string) => void; text?: "continue_with" | "signup_with" | "signin_with" }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!CLIENT_ID) return;
    let alive = true;
    loadGsi()
      .then((g) => {
        if (!alive || !box.current) return;
        g.accounts.id.initialize({ client_id: CLIENT_ID, callback: (r: { credential: string }) => cb.current(r.credential), ux_mode: "popup" });
        g.accounts.id.renderButton(box.current, { type: "standard", theme: "outline", size: "large", shape: "rectangular", text, width: Math.min(400, box.current.clientWidth || 320) });
      })
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [text]);
  if (!CLIENT_ID) return null;
  return (
    <div className="flex flex-col gap-1">
      <div ref={box} className="min-h-11 w-full" data-testid="google-button" />
      {err && <p className="text-sm text-muted">{err}</p>}
    </div>
  );
}
