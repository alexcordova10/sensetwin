/// <reference types="vite/client" />
import { useEffect, useRef, useState } from "react";

const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
type GoogleId = {
  initialize(options: { client_id: string; callback: (response: { credential: string }) => void }): void;
  renderButton(element: HTMLElement, options: { theme: string; size: string; text: string }): void;
};

let loading: Promise<GoogleId> | undefined;
function loadGoogle() {
  return loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      const id = (window as Window & { google?: { accounts: { id: GoogleId } } }).google?.accounts.id;
      if (id) resolve(id);
      else reject();
    };
    script.onerror = reject;
    document.head.append(script);
  });
}

export default function GoogleButton({ enabled, onCredential }: {
  enabled: boolean;
  onCredential: (credential: string) => Promise<void>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [failed, setFailed] = useState(false);
  useEffect(() => { callback.current = onCredential; }, [onCredential]);
  useEffect(() => {
    if (!clientId || !enabled || !container.current) return;
    const node = container.current;
    let active = true;
    loadGoogle().then(id => {
      if (!active) return;
      id.initialize({ client_id: clientId, callback: ({ credential }) => {
        if (active) void callback.current(credential);
      } });
      id.renderButton(node, { theme: "outline", size: "large", text: "continue_with" });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; node.replaceChildren(); };
  }, [enabled]);
  if (!clientId) return null;
  return (
    <div className="flex flex-col gap-2 text-sm text-muted">
      <div ref={container} />
      {failed ? <p role="status">Google sign-in is unavailable. Try reloading the page.</p> :
        <p>Google and password accounts are separate, even with the same email. Use your original sign-in method to access saved data.</p>}
    </div>
  );
}
