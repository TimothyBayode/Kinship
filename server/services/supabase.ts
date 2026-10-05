import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AppConfig } from "../config.js";

export type SupabaseIdentity = { id: string; email: string };

function bearer(authorization: string | undefined) {
  return authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
}

export class SupabaseAuthService {
  private readonly base: SupabaseClient;

  constructor(private readonly config: AppConfig) {
    this.base = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
    });
  }

  /** Validate the user's Supabase JWT and return their identity. */
  async getIdentity(authorization: string | undefined): Promise<SupabaseIdentity | null> {
    const token = bearer(authorization);
    if (!token) return null;
    const { data, error } = await this.base.auth.getUser(token);
    if (error || !data.user?.email) return null;
    return { id: data.user.id, email: data.user.email };
  }

  /** RLS-aware client that queries Postgres as the calling user. */
  userClient(authorization: string | undefined): SupabaseClient | null {
    const token = bearer(authorization);
    if (!token) return null;
    return createClient(this.config.SUPABASE_URL, this.config.SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
  }
}
