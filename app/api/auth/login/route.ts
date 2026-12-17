import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import type { Profile, UserRole } from "@/types/database";

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { identifier, password } = loginSchema.parse(body);
    const trimmed = identifier.trim();

    const admin = createAdminClient();

    let authenticatedProfile: Profile | null = null;

    // 1. Primary bcrypt verification via SECURITY DEFINER verify_user_password RPC
    const { data: verifiedRows, error: rpcError } = await admin.rpc("verify_user_password", {
      p_identifier: trimmed,
      p_password: password,
    });

    if (rpcError) {
      console.error("[auth/login] verify_user_password RPC error:", rpcError.message);
    }

    const row = Array.isArray(verifiedRows) ? verifiedRows[0] : verifiedRows;
    if (row && row.id && row.is_active) {
      const { data: prof } = await admin
        .from("profiles")
        .select("*")
        .eq("id", row.id)
        .maybeSingle();

      authenticatedProfile = (prof as Profile | null) ?? {
        id: row.id,
        username: row.username ?? null,
        full_name: row.full_name ?? trimmed,
        email: row.email ?? "",
        phone: null,
        role: (row.role as UserRole) ?? "GUEST",
        is_active: Boolean(row.is_active),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    }

    // 2. Fallback: Supabase Auth password sign-in (works for standard Supabase Auth users too)
    if (!authenticatedProfile) {
      const { data: byUsername } = await admin
        .from("profiles")
        .select("email")
        .ilike("username", trimmed)
        .maybeSingle();

      const targetEmail =
        byUsername?.email ||
        (trimmed.includes("@") ? trimmed : `${trimmed.toLowerCase()}@microfinance.local`);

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
        // Ignore and return 401 below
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
