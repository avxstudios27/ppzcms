import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let instance: SupabaseClient | undefined;

export function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  // Only the browser publishable key is accepted by this static build.
  if (!url || !key?.startsWith("sb_publishable_")) return null;

  try {
    return instance ??= createClient(url, key);
  } catch {
    return null;
  }
}

export function isLocalDemo() {
  return process.env.NEXT_PUBLIC_PPZ_LOCAL_DEMO === "1"
    && typeof window !== "undefined"
    && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}
