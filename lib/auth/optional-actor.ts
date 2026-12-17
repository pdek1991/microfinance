import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";
import type { Profile } from "@/types/database";

/**
 * Safely resolves the current user's Profile on the server (for SSR Layout)
 * without throwing if unauthenticated.
 */
export async function getOptionalProfile(): Promise<Profile | null> {
  try {
    let userId: string | null = null;

    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (session?.userId) {
      userId = session.userId;
    }

    if (!userId) {
      try {
        const supabase = await createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user?.id) userId = user.id;
      } catch {
        // ignore
      }
    }

    if (!userId) return null;

    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("id, username, full_name, email, phone, role, is_active, created_at, updated_at")
      .eq("id", userId)
      .maybeSingle();

    if (!profile || !profile.is_active) return null;
    return profile as Profile;
  } catch {
    return null;
  }
}
