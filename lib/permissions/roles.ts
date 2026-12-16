import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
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
 * Also handles secure first-admin bootstrap if ADMIN_BOOTSTRAP_EMAIL matches
 * and no ADMIN exists yet.
 */
export async function requireAuthenticatedActor(): Promise<AuthenticatedActor> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new AuthorizationError(
      "UNAUTHENTICATED",
      "Authentication required.",
      "कृपया प्रथम लॉगिन करा.",
      401
    );
  }

  const admin = createAdminClient();
  let { data: profile } = await admin
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile) {
    // Check if zero active admins exist for first-admin bootstrap
    const { count: adminCount } = await admin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "ADMIN")
      .eq("is_active", true);

    const bootstrapEmail = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
    const userEmail = (user.email ?? "").toLowerCase();
    const assignedRole: UserRole =
      (adminCount ?? 0) === 0 && (!bootstrapEmail || bootstrapEmail === userEmail)
        ? "ADMIN"
        : "GUEST";

    const { data: created, error: insertErr } = await admin
      .from("profiles")
      .insert({
        id: user.id,
        full_name:
          (user.user_metadata?.full_name as string | undefined) ||
          userEmail.split("@")[0] ||
          "Operator",
        email: user.email ?? "",
        role: assignedRole,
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
    userId: user.id,
    email: user.email ?? profile.email,
    profile: profile as Profile,
  };
}

export async function requireRole(allowedRoles: UserRole[]): Promise<AuthenticatedActor> {
  const actor = await requireAuthenticatedActor();
  if (!allowedRoles.includes(actor.profile.role)) {
    throw new AuthorizationError(
      "FORBIDDEN",
      `Role ${actor.profile.role} is not permitted to perform this action.`,
      "या कृतीसाठी तुमच्या खात्याला आवश्यक अधिकार नाहीत.",
      403
    );
  }
  return actor;
}

export function canWriteFinancialData(role: UserRole): boolean {
  return role === "ADMIN" || role === "STAFF";
}

export function isAdminRole(role: UserRole): boolean {
  return role === "ADMIN";
}
