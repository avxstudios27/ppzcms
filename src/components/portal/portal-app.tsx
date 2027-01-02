"use client";

import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { browserCounter } from "@/lib/browser-counter";
import { getSupabase, isLocalDemo } from "@/lib/supabase/client";
import { supabaseCounter } from "@/lib/supabase/counter";
import { useCounter } from "@/features/new-entry/use-counter";
import { NotificationProvider } from "@/features/notifications/provider";
import type { CollectionAttempt } from "@/lib/register";
import type { CounterRepository, PaymentDraft } from "@/lib/counter-types";
import { ArtworkProvider, type ArtworkMap } from "./artwork";
import { CounterProvider, type PortalChildren } from "./portal-context";
import { PortalShell } from "./portal-shell";
import { Sidebar } from "./sidebar";
import { PortalClock } from "./top-bar";

export function PortalApp({ artwork, children }: PortalChildren & { artwork: ArtworkMap }) {
  const [demo, setDemo] = useState(false);
  const [ready, setReady] = useState(false);
  const [staff, setStaff] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const client = useMemo(() => typeof window === "undefined" || isLocalDemo() ? null : getSupabase(), []);
  const path = usePathname();
  const router = useRouter();

  useEffect(() => {
    let active = true;
    let generation = 0;
    if (isLocalDemo()) {
      queueMicrotask(() => {
        if (active) { setDemo(true); setReady(true); }
      });
      return () => { active = false; };
    }
    if (!client) {
      queueMicrotask(() => {
        if (active) {
          setMessage("The counter connection is not configured. Contact your administrator.");
          setReady(true);
        }
      });
      return () => { active = false; };
    }

    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      // Defer the request until the SDK releases its auth lock.
      if (event === "TOKEN_REFRESHED") return;
      const version = ++generation;
      if (!session) {
        setStaff(null);
        setReady(true);
        return;
      }
      void Promise.resolve().then(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        if (!active || version !== generation) return;
        const { data, error } = await client.rpc("ppz_is_staff");
        if (!active || version !== generation) return;
        setStaff(data === true ? session.user.id : null);
        setMessage(data === true ? "" : error
          ? "Staff access could not be verified. Contact your administrator or try again."
          : "This account is not authorized for the counter.");
        setReady(true);
        if (data !== true && !error) await client.auth.signOut({ scope: "local" });
      });
    });
    return () => { active = false; generation++; subscription.unsubscribe(); };
  }, [client]);

  const repository = useMemo(() => demo ? browserCounter : client && staff ? supabaseCounter(client, staff) : null, [client, demo, staff]);
  useEffect(() => {
    if (repository && path.startsWith("/login")) router.replace("/");
  }, [repository, path, router]);

  async function signIn(email: string, password: string) {
    if (!client) return;
    setMessage("");
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) setMessage("Sign-in failed. Check your email, password, and connection.");
  }

  async function signOut() {
    if (!client) return;
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) setMessage("Sign-out could not be confirmed. Try again.");
    else router.replace("/login/");
  }

  return (
    <ArtworkProvider artwork={artwork}>
      {!ready ? <div className="auth-screen"><p role="status">Opening counter…</p></div> : repository ? (
        <CounterApp key={demo ? "demo" : staff} repository={repository} demo={demo} onSignOut={demo ? undefined : signOut} message={message}>
          {children}
        </CounterApp>
      ) : path.startsWith("/owner") ? <div className="portal">
        <Sidebar saveState="saved" showCounter={false} />
        <div className="portal-content">
          <header className="top-bar owner-guest-bar"><div /><div className="top-tools"><PortalClock /></div></header>
          <main className="portal-main">{children}</main>
        </div>
      </div> : <LoginForm enabled={Boolean(client)} message={message} signIn={signIn} />}
    </ArtworkProvider>
  );
}

function CounterApp({ repository, demo, children, onSignOut, message }: PortalChildren & {
  repository: CounterRepository;
  demo: boolean;
  onSignOut?: () => Promise<void>;
  message: string;
}) {
  const counter = useCounter(repository, demo);
  const [openFood, setOpenFood] = useState(false);
  const [quickSale, setQuickSale] = useState(false);
  const registerAttempts = useRef(new Map<string, CollectionAttempt>());
  const [registerPaymentDrafts, setRegisterPaymentDrafts] = useState<Record<string, PaymentDraft>>({});
  const saveRegisterPaymentDraft = useCallback((id: string, draft?: PaymentDraft) => {
    setRegisterPaymentDrafts((prior) => {
      const next = { ...prior };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }, []);
  const [customerSearch, setCustomerSearch] = useState("");
  const [registerSearch, updateRegisterSearch] = useState({ text: "", revision: 0 });
  const setRegisterSearch = (text: string) => updateRegisterSearch((previous) => ({ text, revision: previous.revision + 1 }));
  return (
    <CounterProvider value={{ ...counter, openFood, setOpenFood, quickSale, setQuickSale, registerSearch, setRegisterSearch, customerSearch, setCustomerSearch, registerAttempts, registerPaymentDrafts, saveRegisterPaymentDraft }}>
      <NotificationProvider orders={counter.orders} demo={demo} ready={Boolean(counter.draft)}>
        <PortalShell saveState={counter.saveState} orders={counter.orders} onSignOut={onSignOut} demo={demo}>
          {message && <p className="error-banner" role="alert">{message}</p>}
          {children}
        </PortalShell>
      </NotificationProvider>
    </CounterProvider>
  );
}

function LoginForm({ enabled, message, signIn }: {
  enabled: boolean;
  message: string;
  signIn: (email: string, password: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !enabled) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await signIn(String(data.get("email")).trim(), String(data.get("password")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <form className="panel auth-form" onSubmit={submit}>
        <div className="logo-tile"><Image alt="" src="/assets/ppz-mark.jpg" width={44} height={44} /></div>
        <h1>PowerPlay Zone</h1>
        <p className="muted">Sign in to the staff counter</p>
        <label className="field"><span className="field-label">Email</span><input className="control" name="email" type="email" autoComplete="username" required disabled={!enabled || busy} /></label>
        <label className="field"><span className="field-label">Password</span><input className="control" name="password" type="password" autoComplete="current-password" required disabled={!enabled || busy} /></label>
        {message && <p className="field-error" role="alert">{message}</p>}
        <button type="submit" className="primary-button" disabled={!enabled || busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}
