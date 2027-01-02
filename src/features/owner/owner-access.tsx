"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Artwork } from "@/components/portal/artwork";
import { createOwnerClient, getSupabase } from "@/lib/supabase/client";
import type { OwnerRead, OwnerWrite } from "@/lib/owner/report";

interface OwnerStatus { owner: boolean; configured: boolean; passwordVerified: boolean }
interface Unlock { token: string; idleSeconds: number; lifetimeSeconds: number }
interface ActiveUnlock extends Unlock { client: SupabaseClient }
const inactive: OwnerStatus = { owner: false, configured: false, passwordVerified: false };

export function OwnerHeader({ lock }: { lock?: () => void }) {
  return <header className="owner-mobile-header">
    <Link href="/live-floor/"><Image src="/assets/ppz-mark.jpg" alt="" width={38} height={38} /> POWERPLAY ZONE</Link>
    {lock ? <button type="button" onClick={lock}><Artwork name="lock" size={16} /> Lock</button> : <Artwork name="lock" size={17} />}
  </header>;
}

export function useOwnerAccess() {
  const [status, setStatus] = useState<OwnerStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const counter = useRef<SupabaseClient | null>(null);
  const temporary = useRef<SupabaseClient | null>(null);
  const active = useRef<ActiveUnlock | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const lastTouch = useRef(0);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lifetime = useRef<ReturnType<typeof setTimeout> | null>(null);

  const end = useCallback((notify = false) => {
    generation.current++;
    const grant = active.current;
    const isolated = temporary.current;
    if (idle.current) clearTimeout(idle.current);
    if (lifetime.current) clearTimeout(lifetime.current);
    active.current = null;
    temporary.current = null;
    if (notify) channel.current?.postMessage("lock");
    if (grant || isolated) void (async () => {
      try {
        if (grant) await grant.client.rpc("ppz_owner_lock", { p_token: grant.token }).abortSignal(AbortSignal.timeout(3000));
      } finally {
        if (isolated) {
          await isolated.auth.stopAutoRefresh();
          await isolated.auth.signOut({ scope: "local" });
        }
      }
    })();
  }, []);

  const check = useCallback(async () => {
    const request = generation.current;
    const client = temporary.current ?? counter.current;
    if (!client) { setStatus(inactive); return; }
    const { data: { session } } = await client.auth.getSession();
    const result = session ? await client.rpc("ppz_owner_status").abortSignal(AbortSignal.timeout(7000)) : null;
    if (generation.current !== request) return;
    setStatus(result?.data as OwnerStatus | null ?? inactive);
    if (result?.error) setMessage("Owner access could not be verified. Try signing in again.");
  }, []);

  const lock = useCallback((reason = "", notify = true) => {
    if (active.current) document.documentElement.dataset.ownerObscured = "";
    end(notify);
    setOpen(false);
    setMessage(reason);
    setStatus(null);
    void check();
  }, [end, check]);

  useEffect(() => {
    counter.current = getSupabase();
    channel.current = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("ppz-owner-lock");
    if (channel.current) channel.current.onmessage = () => { if (active.current) lock("The panel was locked in another tab.", false); };
    const subscription = counter.current?.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "USER_UPDATED") queueMicrotask(() => lock("", false));
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") setTimeout(() => { if (!active.current) void check(); }, 0);
    }).data.subscription;
    if (!subscription) queueMicrotask(() => void check());

    const hide = () => {
      if (document.hidden && (active.current || temporary.current)) lock("", false);
    };
    const pageHide = () => { if (active.current || temporary.current) lock("", false); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", pageHide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", pageHide);
      subscription?.unsubscribe();
      channel.current?.close();
      end();
    };
  }, [check, end, lock]);

  const restartIdle = useCallback((seconds: number) => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => lock("The panel locked after inactivity."), seconds * 1000);
  }, [lock]);

  useEffect(() => {
    if (!open) return;
    const touch = () => {
      const grant = active.current;
      if (!grant || document.hidden) return;
      restartIdle(grant.idleSeconds);
      if (Date.now() - lastTouch.current < 1000) return;
      lastTouch.current = Date.now();
      void grant.client.rpc("ppz_owner_touch", { p_token: grant.token }).abortSignal(AbortSignal.timeout(7000)).then(({ error }) => {
        if (error?.code === "42501" && active.current === grant) lock("Unlock again to continue.");
      });
    };
    document.addEventListener("pointerdown", touch);
    document.addEventListener("keydown", touch);
    return () => {
      document.removeEventListener("pointerdown", touch);
      document.removeEventListener("keydown", touch);
    };
  }, [open, lock, restartIdle]);

  async function identify(email: string, password: string) {
    const client = createOwnerClient();
    if (!client) throw new Error("Supabase is required to verify owner access.");
    end();
    const attempt = generation.current;
    temporary.current = client;
    const { error } = await client.auth.signInWithPassword({ email, password });
    const { data } = error ? { data: null } : await client.rpc("ppz_owner_status").abortSignal(AbortSignal.timeout(7000));
    if (generation.current !== attempt || !(data as OwnerStatus | null)?.owner) {
      await client.auth.stopAutoRefresh();
      await client.auth.signOut({ scope: "local" });
      if (temporary.current === client) temporary.current = null;
      throw new Error("Owner sign-in could not be verified. Check your account and password.");
    }
    setStatus(data as OwnerStatus);
    setMessage("");
  }

  async function unlock(pin: string, configure: boolean) {
    const client = temporary.current ?? counter.current;
    if (!client) throw new Error("Supabase is required to unlock this panel.");
    const attempt = generation.current;
    if (configure) {
      const { error } = await client.rpc("ppz_owner_set_pin", { p_pin: pin });
      if (error) throw new Error(error.code === "42501" ? "Sign in again with the owner password." : "The PIN could not be saved.");
      if (generation.current !== attempt) return;
      setStatus({ owner: true, configured: true, passwordVerified: true });
    }
    const { data, error } = await client.rpc("ppz_owner_unlock", { p_pin: pin }).abortSignal(AbortSignal.timeout(10_000));
    if (error || !data || data.error) throw new Error(data?.error ?? "Owner access could not be verified. Sign in again or retry.");
    if (attempt !== generation.current || document.hidden) {
      await client.rpc("ppz_owner_lock", { p_token: data.token });
      return;
    }
    delete document.documentElement.dataset.ownerObscured;
    active.current = { ...data as Unlock, client };
    channel.current?.postMessage("lock");
    restartIdle(data.idleSeconds);
    lastTouch.current = Date.now();
    lifetime.current = setTimeout(() => lock("The unlock expired. Enter your PIN to continue."), data.lifetimeSeconds * 1000);
    setMessage("");
    setOpen(true);
  }

  const call = useCallback(async <T,>(name: string, args: Record<string, unknown>, signal?: AbortSignal) => {
    const grant = active.current;
    if (!grant || document.hidden) throw new Error("Unlock the Owner panel.");
    const timeout = AbortSignal.timeout(15_000);
    const request = grant.client.rpc(name, { p_token: grant.token, ...args })
      .abortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout);
    const { data, error } = await request;
    if (active.current !== grant || document.hidden) throw new Error("The panel is locked.");
    if (error?.code === "42501") lock("Unlock again to continue.", false);
    if (error) throw new Error(["42501", "40001", "P0001", "23505", "23514"].includes(error.code)
      ? error.code === "23505" ? "This record already exists." : error.code === "23514" ? "Review the values in this form." : error.message
      : "The request could not be confirmed. Check your connection and retry.");
    return data as T;
  }, [lock]);

  const read = useCallback<OwnerRead>((view, options = {}, signal) => call("ppz_owner_read", { p_view: view, p_options: options }, signal), [call]);
  const write = useCallback<OwnerWrite>((id, action, options) => call("ppz_owner_write", { p_id: id, p_action: action, p_options: options }), [call]);
  return { status, open, message, identify, unlock, lock, read, write };
}

export function OwnerLock({ access }: { access: ReturnType<typeof useOwnerAccess> }) {
  const { status, message } = access;
  const [pin, setPin] = useState("");
  const [firstPin, setFirstPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [resetVerified, setResetVerified] = useState(false);
  const configure = status?.owner && (!status.configured || resetVerified);
  const identify = Boolean(status && (!status.owner || (configure && !status.passwordVerified) || recovery));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!identify && pin.length !== 6) { setError("Enter all six digits."); return; }
    if (!identify && configure && !firstPin) { setFirstPin(pin); setPin(""); return; }
    if (!identify && configure && pin !== firstPin) { setError("The PINs differ. Enter your new PIN again."); setPin(""); setFirstPin(""); return; }
    const form = event.currentTarget;
    setBusy(true);
    try {
      if (identify) {
        const data = new FormData(form);
        await access.identify(String(data.get("email")).trim(), String(data.get("password")));
        form.reset();
        if (recovery) setResetVerified(true);
        setRecovery(false);
      } else {
        await access.unlock(pin, Boolean(configure));
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Please try again.");
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  return <div className="owner-locked">
    <section className="owner-lock-card panel">
      <div className="owner-lock-icon"><Artwork name="lock" size={23} /></div>
      <h1>Owner panel</h1>
      {!status ? <p role="status" className="muted">Checking owner access…</p> : <form onSubmit={submit}>
        <p className="muted">{identify ? "Verify your owner account" : configure ? firstPin ? "Confirm your new six-digit PIN" : "Create your six-digit PIN" : "Enter your six-digit PIN"}</p>
        {identify ? <div className="owner-form-fields">
          <label className="field"><span className="field-label">Email</span><input className="control" name="email" type="email" autoComplete="username" required /></label>
          <label className="field"><span className="field-label">Password</span><input className="control" name="password" type="password" autoComplete="current-password" required /></label>
        </div> : <>
          <label className="owner-pin-field">
            <input type="password" inputMode="numeric" autoComplete="off" value={pin} aria-label="Six-digit PIN"
              onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
              onPaste={(event) => { event.preventDefault(); setPin(event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6)); }} />
            <span className="owner-pin-dots" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <i key={index} data-filled={index < pin.length} />)}</span>
          </label>
          <div className="owner-keypad"><>{[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => <button key={digit} className="outline-button" disabled={busy} type="button" onClick={() => setPin((old) => (old + digit).slice(0, 6))}>{digit}</button>)}</>
            <Link href="/live-floor/">Cancel</Link>
            <button className="outline-button" disabled={busy} type="button" onClick={() => setPin((old) => (old + "0").slice(0, 6))}>0</button>
            <button className="outline-button" disabled={busy} type="button" aria-label="Delete last digit" onClick={() => setPin((old) => old.slice(0, -1))}>DEL</button>
          </div>
        </>}
        {(error || message) && <p className="field-error" role="alert">{error || message}</p>}
        <button className="primary-button owner-full" disabled={busy} type="submit"><Artwork name="lock" size={16} />
          {busy ? "Verifying…" : identify ? "Sign in as owner" : configure && !firstPin ? "Continue" : "Unlock panel"}
        </button>
        {!identify && !configure && <button type="button" className="owner-link owner-reset" onClick={() => { setRecovery(true); setPin(""); setError(""); }}>Change or recover PIN</button>}
        {identify && <Link className="owner-link owner-reset" href="/live-floor/">Back to Live floor</Link>}
      </form>}
    </section>
  </div>;
}
