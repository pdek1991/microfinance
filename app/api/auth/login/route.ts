import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import type { Profile } from "@/types/database";

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { identifier, password } = loginSchema.parse(body);

    const admin = createAdminClient();

    // 1. Resolve profile by username or email
    const { data: matchedProfile } = await admin
      .from("profiles")
      .select("*")
      .or(`username.ilike.${identifier},email.ilike.${identifier}`)
      .maybeSingle();

    const targetEmail =
      matchedProfile?.email ||
      (identifier.includes("@") ? identifier : `${identifier.toLowerCase()}@microfinance.local`);

    let authenticatedProfile: Profile | null = null;

    // 2. Try Supabase Auth password sign-in
    try {
      const supabase = await createClient();
      const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
        email: targetEmail,
        password,
      });
      if (!authErr && authData.user) {
        const { data: prof } = await admin
          .from("profiles")
          .select("*")
          .eq("id", authData.user.id)
          .maybeSingle();
        if (prof && prof.is_active) {
          authenticatedProfile = prof as Profile;
        }
      }
    } catch {
      // Fall back to pgcrypto RPC verification below
    }

    // 3. Fallback / primary bcrypt verification via verify_user_password RPC
    if (!authenticatedProfile) {
      const { data: verifiedRows } = await admin.rpc("verify_user_password", {
        p_identifier: identifier,
        p_password: password,
      });
      const row = Array.isArray(verifiedRows) ? verifiedRows[0] : verifiedRows;
      if (row && row.id) {
        const { data: prof } = await admin
          .from("profiles")
          .select("*")
          .eq("id", row.id)
          .maybeSingle();
        if (prof && prof.is_active) {
          authenticatedProfile = prof as Profile;
        }
      }
    }

    if (!authenticatedProfile) {
      return NextResponse.json(
        {
          error: "INVALID_CREDENTIALS",
          message: "Invalid username or password.",
          message_mr: "वापरकर्ता नाव किंवा पासवर्ड चुकीचा आहे.",
        },
        { status: 401 }
      );
    }

    const token = await createSessionToken({
      userId: authenticatedProfile.id,
      email: authenticatedProfile.email,
      username: authenticatedProfile.username,
      role: authenticatedProfile.role,
    });

    const response = NextResponse.json({
      profile: {
        id: authenticatedProfile.id,
        username: authenticatedProfile.username,
        full_name: authenticatedProfile.full_name,
        email: authenticatedProfile.email,
        role: authenticatedProfile.role,
        is_active: authenticatedProfile.is_active,
      },
    });

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
      secure: process.env.NODE_ENV === "production",
    });

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Login failed";
    return NextResponse.json(
      { error: "LOGIN_ERROR", message, message_mr: "लॉगिन करताना त्रुटी आली." },
      { status: 400 }
    );
  }
}
