import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import Page from "./Page";
import { Button, Panel } from "../components/ui";
import { useAccount } from "../store/account";
import GoogleButton, { googleEnabled } from "../components/GoogleButton";

// Create an account or sign in: Continue with Google, or email + password. No emails are ever sent.
export default function SignIn() {
  const [params] = useSearchParams();
  const [mode, setMode] = useState<"signin" | "signup">(params.get("mode") === "signup" ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [age13, setAge13] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { signIn, signUp, signInGoogle, account } = useAccount();
  const [pendingGoogle, setPendingGoogle] = useState<string | null>(null); // a new Google user, before the 13+ check
  const [gAge13, setGAge13] = useState(false);
  const navigate = useNavigate();
  const next = params.get("next") || "/twin";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (mode === "signup") await signUp(email, password, age13);
      else await signIn(email, password);
      navigate(next.startsWith("/") ? next : "/twin");
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function google(credential: string, age = false) {
    setErr(null);
    setBusy(true);
    try {
      if ((await signInGoogle(credential, age)) === "needAge") setPendingGoogle(credential);
      else navigate(next.startsWith("/") ? next : "/twin");
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (account) {
    return (
      <Page title="You're signed in">
        <p>Signed in as {account.email}. <Link to="/account">Your account</Link> · <Link to={next}>Continue</Link></p>
      </Page>
    );
  }

  return (
    <Page title={mode === "signup" ? "Create your account" : "Sign in"} lead="An account lets you add data for your school: your building, bell schedule, sound readings and sensory profile.">
      <Panel className="max-w-md flex flex-col gap-4">
        <div role="tablist" aria-label="Sign in or create account" className="flex gap-2">
          <button role="tab" aria-selected={mode === "signin"} onClick={() => setMode("signin")} className={`px-4 min-h-10 border ${mode === "signin" ? "bg-accent text-on-accent border-accent" : "border-line"}`}>Sign in</button>
          <button role="tab" aria-selected={mode === "signup"} onClick={() => setMode("signup")} className={`px-4 min-h-10 border ${mode === "signup" ? "bg-accent text-on-accent border-accent" : "border-line"}`}>Create account</button>
        </div>
        {googleEnabled && (
          pendingGoogle ? (
            <form onSubmit={(e) => { e.preventDefault(); google(pendingGoogle, true); }} className="flex flex-col gap-3 border border-line p-3" data-testid="google-age">
              <p className="text-sm">One more step to create your account with Google:</p>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={gAge13} onChange={(e) => setGAge13(e.target.checked)} className="mt-1" required />I'm 13 or older.</label>
              <div className="flex gap-2">
                <Button type="submit" disabled={busy || !gAge13}>{busy ? "One moment…" : "Create account"}</Button>
                <Button type="button" variant="quiet" onClick={() => setPendingGoogle(null)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <>
              <GoogleButton onCredential={(c) => google(c)} text={mode === "signup" ? "signup_with" : "continue_with"} />
              <div className="flex items-center gap-3 text-sm text-muted" aria-hidden><span className="flex-1 border-t border-line" />or with email<span className="flex-1 border-t border-line" /></div>
            </>
          )
        )}
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 px-3 border border-line bg-surface" /></label>
          <label className="flex flex-col gap-1">Password
            <input type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} className="min-h-11 px-3 border border-line bg-surface" />
            {mode === "signup" && <span className="text-xs text-muted">At least 10 characters. A short sentence works well.</span>}
          </label>
          {mode === "signup" && (
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={age13} onChange={(e) => setAge13(e.target.checked)} className="mt-1" required />I'm 13 or older.</label>
          )}
          {err && <p role="alert" className="text-sm text-accent">{err}</p>}
          <Button type="submit" disabled={busy}>{busy ? "One moment…" : mode === "signup" ? "Create account" : "Sign in"}</Button>
        </form>
        <p className="text-xs text-muted">We store your password only in scrambled (hashed) form and your email encrypted. With Google, we get only your email address. Your profile, schedule, spots and readings are saved encrypted to your account. Your buildings (floor plans) are saved encrypted to your account too, visible only to you. <Link to="/privacy">Privacy</Link></p>
        <p className="text-xs text-muted">Team member? <Link to="/admin">Admin sign-in</Link></p>
      </Panel>
    </Page>
  );
}
