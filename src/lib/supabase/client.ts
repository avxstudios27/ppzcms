import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let instance: SupabaseClient | undefined;

function connect(owner = false) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  // Only the browser publishable key is accepted by this static build.
  if (!url || !key?.startsWith("sb_publishable_")) return null;

  try {
    return owner ? createClient(url, key, { auth: { persistSession: false, detectSessionInUrl: false,
      storageKey: "ppz-owner-in-memory" } }) : instance ??= createClient(url, key);
  } catch {
    return null;
  }
}

export const getSupabase = () => connect();
export const createOwnerClient = () => connect(true);

export function isLocalDemo() {
  return process.env.NEXT_PUBLIC_PPZ_LOCAL_DEMO === "1"
    && typeof window !== "undefined"
    && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}
