import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import GoogleButton from "../components/GoogleButton";
import Page from "./Page";
import { Button, Panel } from "../components/ui";
import { useAccount } from "../store/account";

// Create an account or sign in. Email + password; no emails are ever sent.
export default function SignIn() {
  const [params] = useSearchParams();
  const [mode, setMode] = useState<"signin" | "signup">(params.get("mode") === "signup" ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [age13, setAge13] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { signIn, signUp, googleSignIn, account } = useAccount();
  const navigate = useNavigate();
  const target = params.get("next") || "";
  const next = /^\/(?![\/\\])/.test(target) ? target : "/twin";

  async function submit(credential?: string) {
    setErr(null);
    setBusy(true);
    try {
      if (credential) await googleSignIn(credential, mode === "signup" && age13);
      else if (mode === "signup") await signUp(email, password, age13);
      else await signIn(email, password);
      navigate(next);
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
        {mode === "signup" && (
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={age13} onChange={(e) => setAge13(e.target.checked)} className="mt-1" />I'm 13 or older.</label>
        )}
        {err && <p role="alert" className="text-sm text-accent">{err}</p>}
        <GoogleButton enabled={!busy && (mode === "signin" || age13)} onCredential={submit} />
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void submit(); }} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 px-3 border border-line bg-surface" /></label>
          <label className="flex flex-col gap-1">Password
            <input type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} className="min-h-11 px-3 border border-line bg-surface" />
            {mode === "signup" && <span className="text-xs text-muted">At least 10 characters. A short sentence works well.</span>}
          </label>
          <Button type="submit" disabled={busy || (mode === "signup" && !age13)}>{busy ? "One moment…" : mode === "signup" ? "Create account" : "Sign in"}</Button>
        </form>
        <p className="text-xs text-muted">We store your password only in scrambled (hashed) form and your email encrypted. Your profile, schedule, spots and readings are saved encrypted to your account. Floor plans stay on your device. <Link to="/privacy">Privacy</Link></p>
        <p className="text-xs text-muted">Team member? <Link to="/admin">Admin sign-in</Link></p>
      </Panel>
    </Page>
  );
}
