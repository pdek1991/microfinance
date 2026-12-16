import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { telegramActionSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import {
  confirmAndProcessBatch,
  createLiveTelegramTransport,
} from "@/lib/telegram/service";

export async function GET() {
  try {
    await requireRole(["ADMIN", "STAFF"]);
    const admin = createAdminClient();

    const [groupsRes, usersRes, batchesRes, logsRes] = await Promise.all([
      admin.from("telegram_authorized_groups").select("*").order("created_at", { ascending: false }),
      admin.from("telegram_authorized_users").select("*").order("created_at", { ascending: false }),
      admin
        .from("collection_batches")
        .select("*, collection_batch_entries(*)")
        .order("created_at", { ascending: false })
        .limit(30),
      admin
        .from("telegram_notification_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

    return NextResponse.json({
      groups: groupsRes.data ?? [],
      users: usersRes.data ?? [],
      batches: batchesRes.data ?? [],
      logs: logsRes.data ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = telegramActionSchema.parse(body);
    const admin = createAdminClient();

    switch (parsed.action) {
      case "ADD_GROUP": {
        if (!parsed.telegram_group_id || !parsed.group_title) {
          throw new Error("VALIDATION_ERROR: telegram_group_id and group_title are required");
        }
        const { data, error } = await admin
          .from("telegram_authorized_groups")
          .upsert(
            {
              telegram_group_id: parsed.telegram_group_id,
              group_title: parsed.group_title,
              is_active: true,
              created_by: actor.userId,
            },
            { onConflict: "telegram_group_id" }
          )
          .select("*")
          .single();
        if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
        return NextResponse.json({ group: data });
      }

      case "ADD_USER":
      case "UPDATE_USER": {
        if (!parsed.telegram_user_id || !parsed.full_name || !parsed.telegram_role) {
          throw new Error("VALIDATION_ERROR: telegram_user_id, full_name, telegram_role required");
        }
        const { data, error } = await admin
          .from("telegram_authorized_users")
          .upsert(
            {
              telegram_user_id: parsed.telegram_user_id,
              telegram_username: parsed.telegram_username ?? null,
              full_name: parsed.full_name,
              telegram_role: parsed.telegram_role,
              is_active: parsed.is_active ?? true,
              created_by: actor.userId,
            },
            { onConflict: "telegram_user_id" }
          )
          .select("*")
          .single();
        if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
        return NextResponse.json({ user: data });
      }

      case "APPROVE_ENTRY": {
        if (!parsed.entry_id) throw new Error("VALIDATION_ERROR: entry_id required");
        const { data: entry } = await admin
          .from("collection_batch_entries")
          .select("*")
          .eq("id", parsed.entry_id)
          .single();
        if (!entry) throw new Error("INVALID_BATCH: Entry not found");

        const { data: updated, error } = await admin
          .from("collection_batch_entries")
          .update({
            entry_status: "VALID",
            is_additional_approved: entry.error_code === "DUPLICATE_PAYMENT",
            additional_reason:
              entry.error_code === "DUPLICATE_PAYMENT"
                ? parsed.reason || "Admin approved additional same-day payment"
                : null,
          })
          .eq("id", entry.id)
          .select("*")
          .single();

        if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
        return NextResponse.json({ entry: updated });
      }

      case "REJECT_ENTRY": {
        if (!parsed.entry_id) throw new Error("VALIDATION_ERROR: entry_id required");
        const { data: updated, error } = await admin
          .from("collection_batch_entries")
          .update({
            entry_status: "CANCELLED",
            error_message_mr: parsed.reason || "प्रशासकाने नाकारले",
          })
          .eq("id", parsed.entry_id)
          .select("*")
          .single();
        if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
        return NextResponse.json({ entry: updated });
      }

      case "CONFIRM_BATCH": {
        if (!parsed.batch_id) throw new Error("VALIDATION_ERROR: batch_id required");
        const result = await confirmAndProcessBatch({
          batchId: parsed.batch_id,
          confirmedByProfileId: actor.userId,
          transport: createLiveTelegramTransport(),
        });
        return NextResponse.json({ result });
      }

      case "CANCEL_BATCH": {
        if (!parsed.batch_id) throw new Error("VALIDATION_ERROR: batch_id required");
        await admin
          .from("collection_batches")
          .update({ status: "CANCELLED" })
          .eq("id", parsed.batch_id);
        await admin
          .from("collection_batch_entries")
          .update({ entry_status: "CANCELLED" })
          .eq("batch_id", parsed.batch_id)
          .in("entry_status", ["VALID", "NEEDS_REVIEW", "DUPLICATE", "INVALID"]);
        return NextResponse.json({ cancelled: true });
      }
    }
  } catch (err) {
    return apiErrorResponse(err);
  }
}
