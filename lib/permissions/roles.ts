import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";
import type { Profile, UserRole } from "@/types/database";
import { mr } from "@/lib/i18n/mr";
import { en } from "@/lib/i18n/en";

export interface AuthenticatedActor {
  userId: string;
  email: string;
  profile: Profile;
}

export class AuthorizationError extends Error {
  status: number;
  code: string;
  messageMr: string;

  constructor(code: string, message: string, messageMr: string, status = 403) {
    super(message);
    this.status = status;
    this.code = code;
    this.messageMr = messageMr;
  }
}

export function getBilingualError(code: string): { en: string; mr: string } {
  return {
    en: en.errors[code] ?? code,
    mr: mr.errors[code] ?? code,
  };
}

/**
 * Ensures current request has an authenticated active user profile.
 * Supports both Supabase Auth session and signed mf_session cookie.
 */
export async function requireAuthenticatedActor(): Promise<AuthenticatedActor> {
  let resolvedUserId: string | null = null;
  let resolvedEmail = "";
  let resolvedFullName: string | undefined;

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      resolvedUserId = user.id;
      resolvedEmail = user.email ?? "";
      resolvedFullName = user.user_metadata?.full_name as string | undefined;
    }
  } catch {
    // Fallback to signed session cookie below
  }

  if (!resolvedUserId) {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (session) {
      resolvedUserId = session.userId;
      resolvedEmail = session.email;
    }
  }

  if (!resolvedUserId) {
    throw new AuthorizationError(
      "UNAUTHENTICATED",
      "Authentication required.",
      "कृपया प्रथम लॉगिन करा.",
      401
    );
  }

  const admin = createAdminClient();
  const { data: existingProfile, error: profileFetchErr } = await admin
    .from("profiles")
    .select("*")
    .eq("id", resolvedUserId)
    .maybeSingle();

  if (profileFetchErr) {
    throw new AuthorizationError(
      "DATABASE_ERROR",
      `Database permission/query error on profiles: ${profileFetchErr.message}`,
      `डेटाबेस त्रुटी: ${profileFetchErr.message}`,
      500
    );
  }

  let profile = existingProfile;

  if (!profile) {
    const userEmail = resolvedEmail.toLowerCase();
    const { data: created, error: insertErr } = await admin
      .from("profiles")
      .insert({
        id: resolvedUserId,
        username: userEmail.split("@")[0] || "viewer",
        full_name: resolvedFullName || userEmail.split("@")[0] || "Viewer",
        email: resolvedEmail,
        role: "GUEST",
        is_active: true,
      })
      .select("*")
      .single();

    if (insertErr || !created) {
      throw new AuthorizationError(
        "PROFILE_ERROR",
        "Failed to initialize user profile.",
        "वापरकर्ता प्रोफाइल तयार करताना त्रुटी आली.",
        500
      );
    }
    profile = created;
  }

  if (!profile.is_active) {
    throw new AuthorizationError(
      "ACCOUNT_DISABLED",
      "Your user account is inactive.",
      "तुमचे वापरकर्ता खाते निष्क्रिय केले आहे.",
      403
    );
  }

  return {
    userId: resolvedUserId,
    email: resolvedEmail || profile.email,
    profile: profile as Profile,
  };
}

export async function requireRole(allowedRoles: UserRole[]): Promise<AuthenticatedActor> {
  const actor = await requireAuthenticatedActor();
  if (!allowedRoles.includes(actor.profile.role)) {
    throw new AuthorizationError(
      "FORBIDDEN",
      `Only Admin can add or edit records. Your account (${actor.profile.role}) is read-only.`,
      "केवळ प्रशासक (Admin) नोंदी जोडू किंवा बदलू शकतात. तुमचे खाते फक्त वाचनासाठी आहे.",
      403
    );
  }
  return actor;
}

/**
 * Only ADMIN can add, edit, or approve financial data. All other roles are read-only.
 */
export function canWriteFinancialData(role: UserRole): boolean {
  return role === "ADMIN";
}

export function isAdminRole(role: UserRole): boolean {
  return role === "ADMIN";
}
