import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST } from "@/lib/calculations/date";
import { parseTelegramMessage, type ParsedLineEntry } from "./parser";
import {
  formatMarathiBatchPreview,
  formatMarathiBatchSummary,
  formatMarathiDuplicateAlert,
  formatMarathiHelpMessage,
  formatMarathiPaymentRejected,
  formatMarathiPaymentSuccess,
} from "./marathi-messages";
import type { FinancialErrorCode, TelegramRole } from "@/types/database";

export interface TelegramUpdatePayload {
  update_id: number;
  message?: {
    message_id: number;
    from?: {
      id: number;
      is_bot?: boolean;
      first_name?: string;
      username?: string;
    };
    chat: {
      id: number;
      type: "private" | "group" | "supergroup" | "channel";
      title?: string;
    };
    date: number;
    text?: string;
  };
}

export interface TelegramTransport {
  sendMessage: (chatId: number, text: string) => Promise<{ ok: boolean; result?: unknown; description?: string }>;
  checkGroupMembership: (chatId: number, userId: number) => Promise<boolean>;
}

export function createLiveTelegramTransport(): TelegramTransport {
  const token = process.env.TELEGRAM_BOT_TOKEN;

  return {
    async sendMessage(chatId: number, text: string) {
      if (!token) {
        return { ok: false, description: "TELEGRAM_BOT_TOKEN is not configured" };
      }
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      return (await res.json()) as { ok: boolean; result?: unknown; description?: string };
    },
    async checkGroupMembership(chatId: number, userId: number) {
      if (!token) return false;
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${token}/getChatMember?chat_id=${chatId}&user_id=${userId}`
        );
        const json = (await res.json()) as { ok: boolean; result?: { status?: string } };
        if (!json.ok || !json.result?.status) return false;
        return ["creator", "administrator", "member"].includes(json.result.status);
      } catch {
        return false;
      }
    },
  };
}

export interface ValidatedEntryOutcome {
  entryStatus: "VALID" | "NEEDS_REVIEW" | "DUPLICATE" | "INVALID";
  resolvedCustomerId: string | null;
  resolvedCustomerName: string | null;
  resolvedLoanId: string | null;
  resolvedLoanCode: string | null;
  errorCode: FinancialErrorCode | null;
  errorMessageMr: string | null;
  errorMessageEn: string | null;
  correctiveActionMr: string | null;
  existingSameDayAmount?: number;
}

export async function sendAndLogNotification(params: {
  transport: TelegramTransport;
  groupId: number;
  messageText: string;
  notificationType:
    | "PAYMENT_SUCCESS"
    | "PAYMENT_PARTIAL"
    | "PAYMENT_REJECTED"
    | "DUPLICATE_ALERT"
    | "BATCH_PREVIEW"
    | "BATCH_SUMMARY"
    | "CLOSURE_NOTICE"
    | "SYSTEM_ALERT";
  batchId?: string | null;
  paymentTransactionId?: string | null;
}) {
  const admin = createAdminClient();
  const res = await params.transport.sendMessage(params.groupId, params.messageText);

  await admin.from("telegram_notification_logs").insert({
    batch_id: params.batchId ?? null,
    payment_transaction_id: params.paymentTransactionId ?? null,
    telegram_group_id: params.groupId,
    notification_type: params.notificationType,
    message_text: params.messageText,
    delivery_status: res.ok ? "SENT" : "FAILED",
    telegram_response: (res as Record<string, unknown>) ?? null,
    error_message: res.ok ? null : (res.description ?? "Failed to deliver Telegram message"),
    sent_at: res.ok ? new Date().toISOString() : null,
  });

  return res;
}

export async function validateBatchLineAgainstDB(
  parsed: ParsedLineEntry,
  seenLoanDateKeysInBatch: Set<string>
): Promise<ValidatedEntryOutcome> {
  if (parsed.parseErrorCode) {
    return {
      entryStatus: "INVALID",
      resolvedCustomerId: null,
      resolvedCustomerName: parsed.customerQuery,
      resolvedLoanId: null,
      resolvedLoanCode: parsed.loanCode,
      errorCode: parsed.parseErrorCode,
      errorMessageMr: parsed.parseErrorMessageMr ?? "अवैध ओळ",
      errorMessageEn: parsed.parseErrorMessageEn ?? "Invalid line",
      correctiveActionMr: "कृपया योग्य स्वरूप (CUST-0001 | LN-0001 | रक्कम | DD/MM/YYYY) वापरा.",
    };
  }

  const admin = createAdminClient();

  // 1. Resolve Customer
  let customer: { id: string; customer_code: string; full_name: string; status: string } | null = null;
  if (parsed.customerCode) {
    const { data } = await admin
      .from("customers")
      .select("id, customer_code, full_name, status")
      .eq("customer_code", parsed.customerCode)
      .maybeSingle();
    customer = data;
  } else if (parsed.loanCode) {
    const { data: loanByCode } = await admin
      .from("loans")
      .select("customer_id, customers(id, customer_code, full_name, status)")
      .eq("loan_code", parsed.loanCode)
      .maybeSingle();
    if (loanByCode?.customers) {
      const c = Array.isArray(loanByCode.customers) ? loanByCode.customers[0] : loanByCode.customers;
      customer = c ?? null;
    }
  } else if (parsed.customerQuery) {
    const query = parsed.customerQuery.trim();
    const { data: matches } = await admin
      .from("customers")
      .select("id, customer_code, full_name, status")
      .eq("status", "ACTIVE")
      .or(`full_name.ilike.${query},mobile_number.eq.${query}`);

    if (!matches || matches.length === 0) {
      return {
        entryStatus: "INVALID",
        resolvedCustomerId: null,
        resolvedCustomerName: query,
        resolvedLoanId: null,
        resolvedLoanCode: parsed.loanCode,
        errorCode: "CUSTOMER_NOT_FOUND",
        errorMessageMr: `"${query}" नावाचा ग्राहक सापडला नाही.`,
        errorMessageEn: `Customer "${query}" not found.`,
        correctiveActionMr: "कृपया Customer ID (उदा. CUST-0001) वापरून पुन्हा पाठवा.",
      };
    }

    if (matches.length > 1) {
      return {
        entryStatus: "NEEDS_REVIEW",
        resolvedCustomerId: null,
        resolvedCustomerName: query,
        resolvedLoanId: null,
        resolvedLoanCode: parsed.loanCode,
        errorCode: "AMBIGUOUS_CUSTOMER",
        errorMessageMr: `"${query}" नावाचे ${matches.length} ग्राहक आहेत (${matches.map((m) => m.customer_code).join(", ")}).`,
        errorMessageEn: `Multiple customers matched "${query}".`,
        correctiveActionMr: "कृपया अचूक Customer ID (उदा. CUST-0001) देऊन वेगळी नोंद करा.",
      };
    }

    customer = matches[0];
  }

  if (!customer) {
    return {
      entryStatus: "INVALID",
      resolvedCustomerId: null,
      resolvedCustomerName: parsed.customerQuery ?? parsed.customerCode,
      resolvedLoanId: null,
      resolvedLoanCode: parsed.loanCode,
      errorCode: "CUSTOMER_NOT_FOUND",
      errorMessageMr: "ग्राहक सापडला नाही.",
      errorMessageEn: "Customer not found.",
      correctiveActionMr: "ग्राहक क्रमांक तपासा.",
    };
  }

  // 2. Resolve Loan
  let loan: {
    id: string;
    loan_code: string;
    customer_id: string;
    start_date: string;
    status: string;
    remaining_contractual_repayment: number;
  } | null = null;

  if (parsed.loanCode) {
    const { data } = await admin
      .from("loans")
      .select("id, loan_code, customer_id, start_date, status, remaining_contractual_repayment")
      .eq("loan_code", parsed.loanCode)
      .maybeSingle();

    if (!data || data.customer_id !== customer.id) {
      return {
        entryStatus: "INVALID",
        resolvedCustomerId: customer.id,
        resolvedCustomerName: customer.full_name,
        resolvedLoanId: null,
        resolvedLoanCode: parsed.loanCode,
        errorCode: "LOAN_NOT_FOUND",
        errorMessageMr: `ग्राहक ${customer.customer_code} साठी कर्ज ${parsed.loanCode} सापडले नाही.`,
        errorMessageEn: `Loan ${parsed.loanCode} not found for customer ${customer.customer_code}.`,
        correctiveActionMr: "योग्य Loan ID तपासा.",
      };
    }
    loan = data;
  } else {
    const { data: activeLoans } = await admin
      .from("loans")
      .select("id, loan_code, customer_id, start_date, status, remaining_contractual_repayment")
      .eq("customer_id", customer.id)
      .eq("status", "ACTIVE");

    if (!activeLoans || activeLoans.length === 0) {
      return {
        entryStatus: "INVALID",
        resolvedCustomerId: customer.id,
        resolvedCustomerName: customer.full_name,
        resolvedLoanId: null,
        resolvedLoanCode: null,
        errorCode: "LOAN_ALREADY_CLOSED",
        errorMessageMr: `${customer.full_name} (${customer.customer_code}) यांचे कोणतेही सक्रिय कर्ज नाही.`,
        errorMessageEn: `No active loan found for ${customer.customer_code}.`,
        correctiveActionMr: "कर्ज स्थिती तपासा; बंद कर्जावर हप्ता जमा होत नाही.",
      };
    }

    if (activeLoans.length > 1) {
      return {
        entryStatus: "NEEDS_REVIEW",
        resolvedCustomerId: customer.id,
        resolvedCustomerName: customer.full_name,
        resolvedLoanId: null,
        resolvedLoanCode: null,
        errorCode: "MULTIPLE_ACTIVE_LOANS",
        errorMessageMr: `${customer.full_name} कडे एकापेक्षा जास्त सक्रिय कर्जे आढळली.`,
        errorMessageEn: `Multiple active loans found for ${customer.customer_code}.`,
        correctiveActionMr: "कृपया अचूक Loan ID नमूद करा किंवा प्रशासकाकडे पाठवा.",
      };
    }

    loan = activeLoans[0];
  }

  if (loan.status !== "ACTIVE") {
    return {
      entryStatus: "INVALID",
      resolvedCustomerId: customer.id,
      resolvedCustomerName: customer.full_name,
      resolvedLoanId: loan.id,
      resolvedLoanCode: loan.loan_code,
      errorCode: "LOAN_ALREADY_CLOSED",
      errorMessageMr: `कर्ज ${loan.loan_code} आधीच बंद (${loan.status}) आहे.`,
      errorMessageEn: `Loan ${loan.loan_code} is ${loan.status}.`,
      correctiveActionMr: "बंद कर्जावर पेमेंट स्वीकारले जात नाही.",
    };
  }

  if (parsed.dateISO && parsed.dateISO < loan.start_date) {
    return {
      entryStatus: "INVALID",
      resolvedCustomerId: customer.id,
      resolvedCustomerName: customer.full_name,
      resolvedLoanId: loan.id,
      resolvedLoanCode: loan.loan_code,
      errorCode: "PAYMENT_DATE_OUT_OF_RANGE",
      errorMessageMr: `पेमेंट दिनांक कर्ज सुरू होण्याच्या दिनांकापूर्वीचा (${loan.start_date}) आहे.`,
      errorMessageEn: `Payment date ${parsed.dateISO} is before loan start date ${loan.start_date}.`,
      correctiveActionMr: "योग्य व्यवहार दिनांक तपासा.",
    };
  }

  // 3. Same-day cross-channel duplicate check
  const batchKey = `${loan.id}:${parsed.dateISO}`;
  const { data: existingTxns } = await admin
    .from("payment_transactions")
    .select("amount")
    .eq("loan_id", loan.id)
    .eq("payment_date", parsed.dateISO!)
    .eq("status", "COMMITTED");

  const existingSum = (existingTxns ?? []).reduce((acc, t) => acc + Number(t.amount), 0);
  if ((existingTxns && existingTxns.length > 0) || seenLoanDateKeysInBatch.has(batchKey)) {
    return {
      entryStatus: "DUPLICATE",
      resolvedCustomerId: customer.id,
      resolvedCustomerName: customer.full_name,
      resolvedLoanId: loan.id,
      resolvedLoanCode: loan.loan_code,
      errorCode: "DUPLICATE_PAYMENT",
      errorMessageMr: `दिनांक ${parsed.dateISO} साठी आधीच ₹${existingSum || parsed.amount} जमा आहे.`,
      errorMessageEn: `Duplicate payment detected for ${loan.loan_code} on ${parsed.dateISO}.`,
      correctiveActionMr: "अतिरिक्त पेमेंट असल्यास वेब पोर्टलवरून Admin मंजुरी व कारणासह नोंदवा.",
      existingSameDayAmount: existingSum || (parsed.amount ?? 0),
    };
  }

  seenLoanDateKeysInBatch.add(batchKey);

  // 4. Overpayment warning check
  if (parsed.amount !== null && parsed.amount > Number(loan.remaining_contractual_repayment)) {
    return {
      entryStatus: "NEEDS_REVIEW",
      resolvedCustomerId: customer.id,
      resolvedCustomerName: customer.full_name,
      resolvedLoanId: loan.id,
      resolvedLoanCode: loan.loan_code,
      errorCode: "OVERPAYMENT_WARNING",
      errorMessageMr: `रक्कम ₹${parsed.amount} ही उर्वरित परतफेडीपेक्षा (₹${loan.remaining_contractual_repayment}) जास्त आहे.`,
      errorMessageEn: `Submitted amount exceeds remaining contractual repayment.`,
      correctiveActionMr: "प्रशासकाने तपासून रक्कम दुरुस्त करावी किंवा कर्ज बंद करावे.",
    };
  }

  return {
    entryStatus: "VALID",
    resolvedCustomerId: customer.id,
    resolvedCustomerName: customer.full_name,
    resolvedLoanId: loan.id,
    resolvedLoanCode: loan.loan_code,
    errorCode: null,
    errorMessageMr: null,
    errorMessageEn: null,
    correctiveActionMr: null,
  };
}

export async function confirmAndProcessBatch(params: {
  batchId: string;
  confirmedByProfileId?: string | null;
  transport: TelegramTransport;
}): Promise<{
  status: "COMPLETED" | "PARTIALLY_PROCESSED" | "REJECTED";
  processedCount: number;
  failedCount: number;
  skippedReviewCount: number;
  totalAmountPosted: number;
}> {
  const admin = createAdminClient();

  const { data: batch } = await admin
    .from("collection_batches")
    .select("*")
    .eq("id", params.batchId)
    .single();

  if (!batch) {
    throw new Error("INVALID_BATCH: Batch not found");
  }

  if (!["AWAITING_CONFIRMATION", "PREVIEW_READY"].includes(batch.status)) {
    throw new Error(`INCOMPLETE_BATCH: Batch ${batch.batch_code} is in status ${batch.status}`);
  }

  await admin
    .from("collection_batches")
    .update({ status: "PROCESSING", confirmed_by_profile_id: params.confirmedByProfileId ?? null })
    .eq("id", batch.id);

  const { data: entries } = await admin
    .from("collection_batch_entries")
    .select("*")
    .eq("batch_id", batch.id)
    .order("line_number", { ascending: true });

  let processedCount = 0;
  let failedCount = 0;
  let skippedReviewCount = 0;
  let totalAmountPosted = 0;

  for (const entry of entries ?? []) {
    if (entry.entry_status !== "VALID") {
      if (["NEEDS_REVIEW", "DUPLICATE"].includes(entry.entry_status)) {
        skippedReviewCount += 1;
      } else if (entry.entry_status === "INVALID") {
        failedCount += 1;
      }
      continue;
    }

    const idempotencyKey = `TG-BATCH-${batch.id}-ENTRY-${entry.id}`;
    const { data: txn, error: rpcError } = await admin.rpc("post_payment_transaction", {
      p_loan_id: entry.resolved_loan_id,
      p_payment_date: entry.parsed_date,
      p_amount: entry.parsed_amount,
      p_payment_mode: "CASH",
      p_payment_channel: "TELEGRAM",
      p_idempotency_key: idempotencyKey,
      p_is_additional_payment: Boolean(entry.is_additional_approved),
      p_additional_reason: entry.additional_reason ?? null,
      p_telegram_group_id: batch.telegram_group_id,
      p_telegram_user_id: batch.submitted_by_telegram_user_id,
      p_telegram_message_id: entry.telegram_message_id,
      p_telegram_update_id: entry.telegram_update_id,
      p_batch_id: batch.id,
      p_entered_by: batch.submitted_by_profile_id,
      p_approved_by: params.confirmedByProfileId ?? null,
      p_notes: `Telegram Batch ${batch.batch_code}`,
    });

    if (rpcError || !txn) {
      failedCount += 1;
      const errMsg = rpcError?.message ?? "DATABASE_ERROR";
      const isDuplicate = errMsg.includes("DUPLICATE_PAYMENT");
      await admin
        .from("collection_batch_entries")
        .update({
          entry_status: isDuplicate ? "DUPLICATE" : "FAILED",
          error_code: isDuplicate ? "DUPLICATE_PAYMENT" : "DATABASE_ERROR",
          error_message_en: errMsg,
          error_message_mr: isDuplicate
            ? "त्याच दिनांकाचे पेमेंट आधीच जमा आहे."
            : "डेटाबेस व्यवहारात त्रुटी आली; नोंद रद्द केली.",
        })
        .eq("id", entry.id);

      if (batch.telegram_group_id) {
        const rejectText = isDuplicate
          ? formatMarathiDuplicateAlert({
              customerName: entry.parsed_customer_query ?? entry.parsed_customer_code ?? "ग्राहक",
              loanCode: entry.parsed_loan_code,
              paymentDateISO: entry.parsed_date,
              existingAmount: entry.parsed_amount,
              newAmount: entry.parsed_amount,
            })
          : formatMarathiPaymentRejected({
              customerLabel: entry.parsed_customer_query ?? entry.parsed_customer_code ?? "ग्राहक",
              loanCode: entry.parsed_loan_code,
              paymentDateISO: entry.parsed_date,
              amount: entry.parsed_amount,
              errorCode: "DATABASE_ERROR",
              reasonMr: errMsg,
            });
        await sendAndLogNotification({
          transport: params.transport,
          groupId: batch.telegram_group_id,
          messageText: rejectText,
          notificationType: isDuplicate ? "DUPLICATE_ALERT" : "PAYMENT_REJECTED",
          batchId: batch.id,
        });
      }
      continue;
    }

    // DB Commit Confirmed! Fetch committed loan & customer figures for accurate notification
    processedCount += 1;
    totalAmountPosted += Number(txn.amount);

    await admin
      .from("collection_batch_entries")
      .update({
        entry_status: "PROCESSED",
        payment_transaction_id: txn.id,
      })
      .eq("id", entry.id);

    const { data: updatedLoan } = await admin
      .from("loans")
      .select("loan_code, daily_installment, total_actual_received, remaining_contractual_repayment, customers(full_name)")
      .eq("id", txn.loan_id)
      .single();

    if (batch.telegram_group_id && updatedLoan) {
      const custObj = Array.isArray(updatedLoan.customers)
        ? updatedLoan.customers[0]
        : updatedLoan.customers;
      const msg = formatMarathiPaymentSuccess({
        customerName: custObj?.full_name ?? "ग्राहक",
        loanCode: updatedLoan.loan_code,
        paymentDateISO: txn.payment_date,
        expectedAmount: Number(updatedLoan.daily_installment),
        actualReceivedAmount: Number(txn.amount),
        totalActualReceived: Number(updatedLoan.total_actual_received),
        remainingContractualRepayment: Number(updatedLoan.remaining_contractual_repayment),
        txnCode: txn.txn_code,
      });

      await sendAndLogNotification({
        transport: params.transport,
        groupId: batch.telegram_group_id,
        messageText: msg,
        notificationType:
          Number(txn.amount) < Number(updatedLoan.daily_installment)
            ? "PAYMENT_PARTIAL"
            : "PAYMENT_SUCCESS",
        batchId: batch.id,
        paymentTransactionId: txn.id,
      });
    }
  }

  const finalStatus: "COMPLETED" | "PARTIALLY_PROCESSED" | "REJECTED" =
    processedCount === 0 && (failedCount > 0 || skippedReviewCount > 0)
      ? "REJECTED"
      : failedCount > 0 || skippedReviewCount > 0
      ? "PARTIALLY_PROCESSED"
      : "COMPLETED";

  await admin
    .from("collection_batches")
    .update({
      status: finalStatus,
      processed_lines: processedCount,
      failed_lines: failedCount,
      confirmed_at: new Date().toISOString(),
    })
    .eq("id", batch.id);

  if (batch.telegram_group_id) {
    const summaryText = formatMarathiBatchSummary({
      batchCode: batch.batch_code,
      status: finalStatus,
      processedCount,
      failedCount,
      skippedReviewCount,
      totalAmountPosted,
    });
    await sendAndLogNotification({
      transport: params.transport,
      groupId: batch.telegram_group_id,
      messageText: summaryText,
      notificationType: "BATCH_SUMMARY",
      batchId: batch.id,
    });
  }

  return {
    status: finalStatus,
    processedCount,
    failedCount,
    skippedReviewCount,
    totalAmountPosted,
  };
}

export async function processTelegramWebhookUpdate(
  update: TelegramUpdatePayload,
  transport: TelegramTransport = createLiveTelegramTransport()
): Promise<{ status: string; detail: string }> {
  const admin = createAdminClient();

  // 1. Replay / Idempotency check on telegram_update_id
  const { data: existingUpdate } = await admin
    .from("telegram_processed_messages")
    .select("id")
    .eq("telegram_update_id", update.update_id)
    .maybeSingle();

  if (existingUpdate) {
    return { status: "DUPLICATE_IGNORED", detail: "Update ID already processed" };
  }

  const msg = update.message;
  if (!msg || !msg.text || msg.from?.is_bot) {
    await admin.from("telegram_processed_messages").insert({
      telegram_update_id: update.update_id,
      telegram_group_id: msg?.chat.id ?? null,
      telegram_user_id: msg?.from?.id ?? null,
      telegram_message_id: msg?.message_id ?? null,
      processing_status: "DUPLICATE_IGNORED",
      rejection_reason: "Non-text or bot message ignored",
      raw_payload: update as unknown as Record<string, unknown>,
    });
    return { status: "IGNORED", detail: "No text message" };
  }

  const chatId = msg.chat.id;
  const userId = msg.from?.id;

  // 2. Reject private chats and unauthorized groups
  if (msg.chat.type === "private" || chatId > 0) {
    await admin.from("telegram_processed_messages").insert({
      telegram_update_id: update.update_id,
      telegram_group_id: chatId,
      telegram_user_id: userId ?? null,
      telegram_message_id: msg.message_id,
      processing_status: "REJECTED",
      rejection_reason: "PRIVATE_CHAT_REJECTED",
      raw_payload: update as unknown as Record<string, unknown>,
    });
    await transport.sendMessage(
      chatId,
      "❌ सुरक्षा नियम: खाजगी चॅटमधून आर्थिक नोंदी स्वीकारल्या जात नाहीत. कृपया केवळ अधिकृत गटातच संदेश पाठवा."
    );
    return { status: "REJECTED", detail: "Private chat rejected" };
  }

  const { data: authGroup } = await admin
    .from("telegram_authorized_groups")
    .select("*")
    .eq("telegram_group_id", chatId)
    .eq("is_active", true)
    .maybeSingle();

  const envGroupId = process.env.TELEGRAM_GROUP_ID
    ? Number.parseInt(process.env.TELEGRAM_GROUP_ID, 10)
    : null;

  if (!authGroup && envGroupId !== chatId) {
    await admin.from("telegram_processed_messages").insert({
      telegram_update_id: update.update_id,
      telegram_group_id: chatId,
      telegram_user_id: userId ?? null,
      telegram_message_id: msg.message_id,
      processing_status: "REJECTED",
      rejection_reason: "UNAUTHORIZED_GROUP",
      raw_payload: update as unknown as Record<string, unknown>,
    });
    return { status: "REJECTED", detail: "Unauthorized group" };
  }

  // 3. Validate sender authorization & current group membership
  if (!userId) {
    return { status: "REJECTED", detail: "Missing sender ID" };
  }

  const { data: authUser } = await admin
    .from("telegram_authorized_users")
    .select("*")
    .eq("telegram_user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  const isMember = await transport.checkGroupMembership(chatId, userId);

  if (!authUser || !isMember) {
    await admin.from("telegram_processed_messages").insert({
      telegram_update_id: update.update_id,
      telegram_group_id: chatId,
      telegram_user_id: userId,
      telegram_message_id: msg.message_id,
      processing_status: "REJECTED",
      rejection_reason: !authUser ? "UNAUTHORIZED_SENDER" : "NOT_GROUP_MEMBER",
      raw_payload: update as unknown as Record<string, unknown>,
    });
    await sendAndLogNotification({
      transport,
      groupId: chatId,
      notificationType: "SYSTEM_ALERT",
      messageText: formatMarathiPaymentRejected({
        customerLabel: msg.from?.first_name ?? String(userId),
        errorCode: "UNAUTHORIZED_SENDER",
        reasonMr: "तुम्ही आर्थिक नोंदींसाठी अधिकृत सदस्य नाही किंवा गटाचे सक्रिय सदस्य नाही.",
        correctiveActionMr: "प्रशासकाकडून टेलिग्राम वापरकर्ता अधिकृतता तपासा.",
      }),
    });
    return { status: "REJECTED", detail: "Unauthorized sender" };
  }

  const role = authUser.telegram_role as TelegramRole;
  const parsed = parseTelegramMessage(msg.text);

  await admin.from("telegram_processed_messages").insert({
    telegram_update_id: update.update_id,
    telegram_group_id: chatId,
    telegram_user_id: userId,
    telegram_message_id: msg.message_id,
    command_name: parsed.command,
    processing_status: "PROCESSED",
    raw_payload: update as unknown as Record<string, unknown>,
  });

  if (parsed.command === "HELP") {
    await sendAndLogNotification({
      transport,
      groupId: chatId,
      notificationType: "SYSTEM_ALERT",
      messageText: formatMarathiHelpMessage(),
    });
    return { status: "PROCESSED", detail: "Help sent" };
  }

  if (parsed.command === "STATUS") {
    const { data: latest } = await admin
      .from("collection_batches")
      .select("batch_code, status, total_lines, valid_lines, needs_review_lines, processed_lines, failed_lines")
      .eq("telegram_group_id", chatId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const statusText = latest
      ? `📌 शेवटचा बॅच: ${latest.batch_code}\nस्थिती: ${latest.status}\nएकूण: ${latest.total_lines} | वैध: ${latest.valid_lines} | तपासणी: ${latest.needs_review_lines} | जमा: ${latest.processed_lines}`
      : "अद्याप कोणताही बॅच नोंदवलेला नाही.";

    await sendAndLogNotification({
      transport,
      groupId: chatId,
      notificationType: "SYSTEM_ALERT",
      messageText: statusText,
    });
    return { status: "PROCESSED", detail: "Status sent" };
  }

  // Write commands require COLLECTOR or ADMIN
  if (role === "TELEGRAM_VIEWER") {
    await sendAndLogNotification({
      transport,
      groupId: chatId,
      notificationType: "SYSTEM_ALERT",
      messageText: "❌ Viewer भूमिकेला पेमेंट किंवा बॅच सबमिट करण्याचा अधिकार नाही.",
    });
    return { status: "REJECTED", detail: "Viewer cannot submit financial commands" };
  }

  // /batch or /pay
  if (parsed.command === "BATCH" || parsed.command === "PAY") {
    if (parsed.commonDateInvalid) {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        notificationType: "PAYMENT_REJECTED",
        messageText: "❌ DATE: ओळीतील दिनांक अवैध आहे. कृपया DD/MM/YYYY स्वरूप वापरा.",
      });
      return { status: "REJECTED", detail: "Invalid DATE header" };
    }

    const { data: newBatch } = await admin
      .from("collection_batches")
      .insert({
        source: "TELEGRAM",
        telegram_group_id: chatId,
        submitted_by_telegram_user_id: userId,
        submitted_by_profile_id: authUser.profile_id,
        batch_business_date: parsed.commonDateISO ?? parsed.entries[0]?.dateISO ?? getTodayIST(),
        raw_message_text: msg.text,
        status: "VALIDATING",
      })
      .select("*")
      .single();

    if (!newBatch) {
      return { status: "ERROR", detail: "Failed to create batch" };
    }

    const seenKeys = new Set<string>();
    let validCount = 0;
    let reviewCount = 0;
    let dupCount = 0;
    let invalidCount = 0;
    const reviewLines: Array<{ lineNumber: number; rawLine: string; reasonMr: string }> = [];

    for (const entry of parsed.entries) {
      const outcome = await validateBatchLineAgainstDB(entry, seenKeys);
      if (outcome.entryStatus === "VALID") validCount += 1;
      else if (outcome.entryStatus === "NEEDS_REVIEW") reviewCount += 1;
      else if (outcome.entryStatus === "DUPLICATE") dupCount += 1;
      else invalidCount += 1;

      if (outcome.entryStatus !== "VALID") {
        reviewLines.push({
          lineNumber: entry.lineNumber,
          rawLine: entry.rawLine,
          reasonMr: outcome.errorMessageMr ?? "तपासणी आवश्यक",
        });
      }

      await admin.from("collection_batch_entries").insert({
        batch_id: newBatch.id,
        line_number: entry.lineNumber,
        raw_line: entry.rawLine,
        parsed_customer_query: entry.customerQuery,
        parsed_customer_code: entry.customerCode,
        parsed_loan_code: entry.loanCode,
        parsed_amount: entry.amount,
        parsed_date: entry.dateISO,
        resolved_customer_id: outcome.resolvedCustomerId,
        resolved_loan_id: outcome.resolvedLoanId,
        entry_status: outcome.entryStatus,
        error_code: outcome.errorCode,
        error_message_mr: outcome.errorMessageMr,
        error_message_en: outcome.errorMessageEn,
        corrective_action_mr: outcome.correctiveActionMr,
        telegram_message_id: msg.message_id,
        telegram_update_id: update.update_id,
      });

      if (outcome.entryStatus === "DUPLICATE") {
        await sendAndLogNotification({
          transport,
          groupId: chatId,
          batchId: newBatch.id,
          notificationType: "DUPLICATE_ALERT",
          messageText: formatMarathiDuplicateAlert({
            customerName: outcome.resolvedCustomerName ?? entry.customerQuery ?? "ग्राहक",
            loanCode: outcome.resolvedLoanCode,
            paymentDateISO: entry.dateISO ?? getTodayIST(),
            existingAmount: outcome.existingSameDayAmount ?? entry.amount ?? 0,
            newAmount: entry.amount ?? 0,
          }),
        });
      }
    }

    // Check optional admin setting for direct single unambiguous /pay
    const { data: directSetting } = await admin
      .from("application_settings")
      .select("setting_value")
      .eq("setting_key", "telegram_direct_single_pay")
      .maybeSingle();
    const directPayEnabled = Boolean((directSetting?.setting_value as { enabled?: boolean } | null)?.enabled);

    if (
      parsed.command === "PAY" &&
      directPayEnabled &&
      parsed.entries.length === 1 &&
      !parsed.entries[0].requiresPreviewConfirmation &&
      validCount === 1 &&
      reviewCount === 0 &&
      dupCount === 0 &&
      invalidCount === 0
    ) {
      await admin
        .from("collection_batches")
        .update({
          status: "AWAITING_CONFIRMATION",
          total_lines: 1,
          valid_lines: 1,
          needs_review_lines: 0,
          finished_at: new Date().toISOString(),
        })
        .eq("id", newBatch.id);

      await confirmAndProcessBatch({
        batchId: newBatch.id,
        confirmedByProfileId: authUser.profile_id,
        transport,
      });
      return { status: "PROCESSED", detail: `Direct single /pay processed (${newBatch.batch_code})` };
    }

    await admin
      .from("collection_batches")
      .update({
        status: "PREVIEW_READY",
        total_lines: parsed.entries.length,
        valid_lines: validCount,
        needs_review_lines: reviewCount + dupCount,
      })
      .eq("id", newBatch.id);

    await sendAndLogNotification({
      transport,
      groupId: chatId,
      batchId: newBatch.id,
      notificationType: "BATCH_PREVIEW",
      messageText: `📥 बॅच तयार झाला: ${newBatch.batch_code}\nनोंदी: ${parsed.entries.length} (वैध: ${validCount}, तपासणी/दुबार: ${reviewCount + dupCount}, अवैध: ${invalidCount})\n\nपडताळणी व पूर्ण करण्यासाठी /finish पाठवा.`,
    });

    return { status: "PREVIEW_READY", detail: newBatch.batch_code };
  }

  if (parsed.command === "FINISH" || parsed.command === "PREVIEW") {
    const { data: openBatch } = await admin
      .from("collection_batches")
      .select("*")
      .eq("telegram_group_id", chatId)
      .in("status", ["RECEIVED", "PARSING", "VALIDATING", "PREVIEW_READY", "AWAITING_CONFIRMATION"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!openBatch) {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        notificationType: "SYSTEM_ALERT",
        messageText: "❌ कोणताही प्रलंबित बॅच आढळला नाही.",
      });
      return { status: "NOT_FOUND", detail: "No open batch" };
    }

    const { data: entries } = await admin
      .from("collection_batch_entries")
      .select("*")
      .eq("batch_id", openBatch.id)
      .order("line_number", { ascending: true });

    const targetDate = openBatch.batch_business_date ?? getTodayIST();
    const { data: activeSchedules } = await admin
      .from("collection_schedules")
      .select("loan_id, expected_amount, loans(loan_code, status), customers(customer_code, full_name)")
      .eq("scheduled_date", targetDate)
      .eq("status", "PENDING");

    const submittedLoanIds = new Set(
      (entries ?? []).map((e) => e.resolved_loan_id).filter(Boolean)
    );

    const missingCustomers: Array<{
      customerCode: string;
      customerName: string;
      loanCode: string;
      expectedAmount: number;
    }> = [];

    for (const s of activeSchedules ?? []) {
      const loanObj = Array.isArray(s.loans) ? s.loans[0] : s.loans;
      const custObj = Array.isArray(s.customers) ? s.customers[0] : s.customers;
      if (loanObj?.status === "ACTIVE" && !submittedLoanIds.has(s.loan_id)) {
        missingCustomers.push({
          customerCode: custObj?.customer_code ?? "-",
          customerName: custObj?.full_name ?? "-",
          loanCode: loanObj.loan_code,
          expectedAmount: Number(s.expected_amount),
        });
      }
    }

    const validCount = (entries ?? []).filter((e) => e.entry_status === "VALID").length;
    const needsReviewCount = (entries ?? []).filter((e) => e.entry_status === "NEEDS_REVIEW").length;
    const duplicateCount = (entries ?? []).filter((e) => e.entry_status === "DUPLICATE").length;
    const invalidCount = (entries ?? []).filter((e) => e.entry_status === "INVALID").length;
    const reviewLines = (entries ?? [])
      .filter((e) => e.entry_status !== "VALID")
      .map((e) => ({
        lineNumber: e.line_number,
        rawLine: e.raw_line,
        reasonMr: e.error_message_mr ?? e.error_code ?? "तपासणी आवश्यक",
      }));

    if (parsed.command === "FINISH") {
      await admin
        .from("collection_batches")
        .update({
          status: "AWAITING_CONFIRMATION",
          finished_at: new Date().toISOString(),
          reconciliation_summary: {
            businessDate: targetDate,
            missingCustomers,
          },
        })
        .eq("id", openBatch.id);
    }

    const previewMsg = formatMarathiBatchPreview({
      batchCode: openBatch.batch_code,
      businessDateISO: targetDate,
      validCount,
      needsReviewCount,
      duplicateCount,
      invalidCount,
      missingCustomers,
      reviewLines,
    });

    await sendAndLogNotification({
      transport,
      groupId: chatId,
      batchId: openBatch.id,
      notificationType: "BATCH_PREVIEW",
      messageText: previewMsg,
    });

    return { status: "AWAITING_CONFIRMATION", detail: openBatch.batch_code };
  }

  if (parsed.command === "CONFIRM") {
    if (role !== "TELEGRAM_ADMIN") {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        notificationType: "SYSTEM_ALERT",
        messageText: "❌ केवळ Telegram Admin च /confirm करू शकतात.",
      });
      return { status: "REJECTED", detail: "Admin required for /confirm" };
    }

    const batchCode = parsed.batchCodeArg;
    if (!batchCode) {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        notificationType: "SYSTEM_ALERT",
        messageText: "❌ कृपया बॅच क्रमांक द्या. उदाहरण: /confirm BATCH-0001",
      });
      return { status: "REJECTED", detail: "Missing batch code" };
    }

    const { data: batch } = await admin
      .from("collection_batches")
      .select("*")
      .eq("batch_code", batchCode)
      .eq("telegram_group_id", chatId)
      .maybeSingle();

    if (!batch) {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        notificationType: "SYSTEM_ALERT",
        messageText: `❌ बॅच ${batchCode} सापडला नाही.`,
      });
      return { status: "REJECTED", detail: "Batch not found" };
    }

    if (batch.status !== "AWAITING_CONFIRMATION") {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        batchId: batch.id,
        notificationType: "SYSTEM_ALERT",
        messageText: `❌ बॅच ${batchCode} ची स्थिती "${batch.status}" आहे. प्रथम /finish करा.`,
      });
      return { status: "REJECTED", detail: "Incomplete batch" };
    }

    const result = await confirmAndProcessBatch({
      batchId: batch.id,
      confirmedByProfileId: authUser.profile_id,
      transport,
    });
    return { status: result.status, detail: `Processed ${result.processedCount}` };
  }

  if (parsed.command === "CANCEL") {
    if (role !== "TELEGRAM_ADMIN") {
      await sendAndLogNotification({
        transport,
        groupId: chatId,
        notificationType: "SYSTEM_ALERT",
        messageText: "❌ केवळ Telegram Admin च /cancel करू शकतात.",
      });
      return { status: "REJECTED", detail: "Admin required for /cancel" };
    }

    const batchCode = parsed.batchCodeArg;
    if (!batchCode) return { status: "REJECTED", detail: "Missing batch code" };

    const { data: batch } = await admin
      .from("collection_batches")
      .select("*")
      .eq("batch_code", batchCode)
      .eq("telegram_group_id", chatId)
      .maybeSingle();

    if (!batch || ["COMPLETED", "CANCELLED"].includes(batch.status)) {
      return { status: "REJECTED", detail: "Cannot cancel batch" };
    }

    await admin.from("collection_batches").update({ status: "CANCELLED" }).eq("id", batch.id);
    await admin
      .from("collection_batch_entries")
      .update({ entry_status: "CANCELLED" })
      .eq("batch_id", batch.id)
      .in("entry_status", ["VALID", "NEEDS_REVIEW", "DUPLICATE", "INVALID"]);

    await sendAndLogNotification({
      transport,
      groupId: chatId,
      batchId: batch.id,
      notificationType: "SYSTEM_ALERT",
      messageText: `🛑 बॅच ${batchCode} यशस्वीरीत्या रद्द केला आहे.`,
    });
    return { status: "CANCELLED", detail: batchCode };
  }

  return { status: "IGNORED", detail: "Unknown command" };
}
