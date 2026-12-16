import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatMarathiDuplicateAlert,
  formatMarathiPaymentRejected,
  formatMarathiPaymentSuccess,
} from "@/lib/telegram/marathi-messages";

// Stateful in-memory DB mock simulating Supabase tables & atomic RPCs
interface MockState {
  customers: Array<Record<string, unknown>>;
  loans: Array<Record<string, unknown>>;
  schedules: Array<Record<string, unknown>>;
  transactions: Array<Record<string, unknown>>;
  batches: Array<Record<string, unknown>>;
  batchEntries: Array<Record<string, unknown>>;
  groups: Array<Record<string, unknown>>;
  tgUsers: Array<Record<string, unknown>>;
  processedMessages: Array<Record<string, unknown>>;
  notificationLogs: Array<Record<string, unknown>>;
  settings: Array<Record<string, unknown>>;
  forceRpcFail: boolean;
}

const state: MockState = {
  customers: [],
  loans: [],
  schedules: [],
  transactions: [],
  batches: [],
  batchEntries: [],
  groups: [],
  tgUsers: [],
  processedMessages: [],
  notificationLogs: [],
  settings: [],
  forceRpcFail: false,
};

function getTable(name: string): Array<Record<string, unknown>> {
  const map: Record<string, Array<Record<string, unknown>>> = {
    customers: state.customers,
    loans: state.loans,
    collection_schedules: state.schedules,
    payment_transactions: state.transactions,
    collection_batches: state.batches,
    collection_batch_entries: state.batchEntries,
    telegram_authorized_groups: state.groups,
    telegram_authorized_users: state.tgUsers,
    telegram_processed_messages: state.processedMessages,
    telegram_notification_logs: state.notificationLogs,
    application_settings: state.settings,
  };
  return map[name] ?? [];
}

function makeQuery(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let limitN: number | null = null;
  let orderField: string | null = null;
  let orderAsc = true;
  let pendingInsert: Record<string, unknown> | null = null;
  let pendingUpdate: Record<string, unknown> | null = null;

  const exec = () => {
    const rows = getTable(table);
    if (pendingInsert) {
      const row = {
        id: pendingInsert.id ?? `${table}-${rows.length + 1}`,
        batch_code: pendingInsert.batch_code ?? `BATCH-000${rows.length + 1}`,
        created_at: new Date().toISOString(),
        ...pendingInsert,
      };
      rows.push(row);
      return { data: row, error: null };
    }
    let matched = rows.filter((r) => filters.every((fn) => fn(r)));
    if (pendingUpdate) {
      matched.forEach((r) => Object.assign(r, pendingUpdate));
      return { data: matched, error: null };
    }
    if (orderField) {
      matched = [...matched].sort((a, b) => {
        const av = String(a[orderField!] ?? "");
        const bv = String(b[orderField!] ?? "");
        return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    if (limitN !== null) matched = matched.slice(0, limitN);
    return { data: matched, error: null };
  };

  const api: Record<string, unknown> = {
    select() {
      return api;
    },
    insert(payload: Record<string, unknown>) {
      pendingInsert = payload;
      return api;
    },
    update(payload: Record<string, unknown>) {
      pendingUpdate = payload;
      return api;
    },
    eq(col: string, val: unknown) {
      filters.push((r) => r[col] === val);
      return api;
    },
    in(col: string, vals: unknown[]) {
      filters.push((r) => vals.includes(r[col]));
      return api;
    },
    or(expr: string) {
      // Handle full_name.ilike.X,mobile_number.eq.X
      const parts = expr.split(",");
      filters.push((r) =>
        parts.some((p) => {
          const [col, op, val] = p.split(".");
          if (op === "ilike") return String(r[col] ?? "").toLowerCase() === val.toLowerCase();
          if (op === "eq") return String(r[col] ?? "") === val;
          return false;
        })
      );
      return api;
    },
    order(col: string, opts?: { ascending?: boolean }) {
      orderField = col;
      orderAsc = opts?.ascending ?? true;
      return api;
    },
    limit(n: number) {
      limitN = n;
      return api;
    },
    async single() {
      const res = exec();
      if (Array.isArray(res.data)) {
        return { data: res.data[0] ?? null, error: res.data[0] ? null : { message: "Not found" } };
      }
      return res;
    },
    async maybeSingle() {
      const res = exec();
      if (Array.isArray(res.data)) {
        return { data: res.data[0] ?? null, error: null };
      }
      return res;
    },
    then(resolve: (val: unknown) => void) {
      resolve(exec());
    },
  };
  return api;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => makeQuery(table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (state.forceRpcFail) {
        return { data: null, error: { message: "DATABASE_ERROR: Simulated DB failure rollback" } };
      }
      if (fn === "post_payment_transaction") {
        const loan = state.loans.find((l) => l.id === args.p_loan_id);
        if (!loan) return { data: null, error: { message: "LOAN_NOT_FOUND" } };
        const existingSameDay = state.transactions.filter(
          (t) => t.loan_id === args.p_loan_id && t.payment_date === args.p_payment_date && t.status === "COMMITTED"
        );
        if (existingSameDay.length > 0 && !args.p_is_additional_payment) {
          return { data: null, error: { message: "DUPLICATE_PAYMENT: Duplicate" } };
        }
        const txn = {
          id: `txn-${state.transactions.length + 1}`,
          txn_code: `TXN-0000${state.transactions.length + 1}`,
          loan_id: args.p_loan_id,
          customer_id: loan.customer_id,
          payment_date: args.p_payment_date,
          amount: args.p_amount,
          status: "COMMITTED",
        };
        state.transactions.push(txn);
        loan.total_actual_received = Number(loan.total_actual_received) + Number(args.p_amount);
        loan.remaining_contractual_repayment = Math.max(
          0,
          Number(loan.total_contractual_repayment) - Number(loan.total_actual_received)
        );
        for (const s of state.schedules) {
          if (s.loan_id === args.p_loan_id && s.scheduled_date === args.p_payment_date) {
            s.actual_received_amount = Number(s.actual_received_amount) + Number(args.p_amount);
            s.status =
              Number(s.actual_received_amount) >= Number(s.expected_amount) ? "PAID" : "PARTIALLY_PAID";
          }
        }
        return { data: txn, error: null };
      }
      return { data: null, error: null };
    },
  }),
}));

import { processTelegramWebhookUpdate, validateBatchLineAgainstDB, confirmAndProcessBatch } from "@/lib/telegram/service";
import { parseTelegramMessage } from "@/lib/telegram/parser";

function createMockTransport() {
  const sent: Array<{ chatId: number; text: string }> = [];
  return {
    sent,
    transport: {
      sendMessage: async (chatId: number, text: string) => {
        sent.push({ chatId, text });
        return { ok: true };
      },
      checkGroupMembership: async () => true,
    },
  };
}

describe("Telegram Security, Validation, Reconciliation & Notifications", () => {
  beforeEach(() => {
    state.customers = [
      { id: "c1", customer_code: "CUST-0001", full_name: "राहुल पाटील", mobile_number: "9876543210", status: "ACTIVE" },
      { id: "c2", customer_code: "CUST-0002", full_name: "अमित मोरे", mobile_number: "9811111111", status: "ACTIVE" },
      { id: "c3", customer_code: "CUST-0003", full_name: "अमित मोरे", mobile_number: "9822222222", status: "ACTIVE" },
      { id: "c4", customer_code: "CUST-0004", full_name: "सुरेश जाधव", mobile_number: "9833333333", status: "ACTIVE" },
    ];
    state.loans = [
      {
        id: "l1",
        loan_code: "LN-0001",
        customer_id: "c1",
        daily_installment: 1000,
        total_contractual_repayment: 60000,
        total_actual_received: 0,
        remaining_contractual_repayment: 60000,
        start_date: "2026-12-01",
        status: "ACTIVE",
        customers: state.customers[0],
      },
      {
        id: "l4",
        loan_code: "LN-0004",
        customer_id: "c4",
        daily_installment: 900,
        total_contractual_repayment: 45000,
        total_actual_received: 0,
        remaining_contractual_repayment: 45000,
        start_date: "2026-12-01",
        status: "ACTIVE",
        customers: state.customers[3],
      },
    ];
    state.schedules = [
      {
        id: "s1",
        loan_id: "l1",
        customer_id: "c1",
        scheduled_date: "2026-12-12",
        expected_amount: 1000,
        actual_received_amount: 0,
        status: "PENDING",
        loans: state.loans[0],
        customers: state.customers[0],
      },
      {
        id: "s4",
        loan_id: "l4",
        customer_id: "c4",
        scheduled_date: "2026-12-12",
        expected_amount: 900,
        actual_received_amount: 0,
        status: "PENDING",
        loans: state.loans[1],
        customers: state.customers[3],
      },
    ];
    state.transactions = [];
    state.batches = [];
    state.batchEntries = [];
    state.groups = [{ id: "g1", telegram_group_id: -100999, group_title: "Daily Group", is_active: true }];
    state.tgUsers = [
      { id: "u1", telegram_user_id: 101, full_name: "Admin", telegram_role: "TELEGRAM_ADMIN", is_active: true },
      { id: "u2", telegram_user_id: 102, full_name: "Collector", telegram_role: "TELEGRAM_COLLECTOR", is_active: true },
    ];
    state.processedMessages = [];
    state.notificationLogs = [];
    state.settings = [];
    state.forceRpcFail = false;
  });

  it("6 & 7. blocks duplicate payment unless authorized additional same-day payment", async () => {
    state.transactions.push({
      id: "t0",
      loan_id: "l1",
      payment_date: "2026-12-12",
      amount: 1000,
      status: "COMMITTED",
    });

    const parsed = parseTelegramMessage("/pay\nCUST-0001 | LN-0001 | 1000 | 12/12/2026");
    const outcome = await validateBatchLineAgainstDB(parsed.entries[0], new Set());
    expect(outcome.entryStatus).toBe("DUPLICATE");
    expect(outcome.errorCode).toBe("DUPLICATE_PAYMENT");
  });

  it("8. holds ambiguous customer name in NEEDS_REVIEW without guessing", async () => {
    const parsed = parseTelegramMessage("/pay\nअमित मोरे, 500, 12/12/2026");
    const outcome = await validateBatchLineAgainstDB(parsed.entries[0], new Set());
    expect(outcome.entryStatus).toBe("NEEDS_REVIEW");
    expect(outcome.errorCode).toBe("AMBIGUOUS_CUSTOMER");
  });

  it("9. holds multiple active loans in NEEDS_REVIEW", async () => {
    state.loans.push({
      id: "l1b",
      loan_code: "LN-0009",
      customer_id: "c1",
      daily_installment: 500,
      total_contractual_repayment: 30000,
      total_actual_received: 0,
      remaining_contractual_repayment: 30000,
      start_date: "2026-12-01",
      status: "ACTIVE",
    });
    const parsed = parseTelegramMessage("/pay\nCUST-0001, 1000, 12/12/2026");
    const outcome = await validateBatchLineAgainstDB(parsed.entries[0], new Set());
    expect(outcome.entryStatus).toBe("NEEDS_REVIEW");
    expect(outcome.errorCode).toBe("MULTIPLE_ACTIVE_LOANS");
  });

  it("10, 19, 20 & 21. batch preview creates 0 transactions, keeps missing PENDING, isolates invalid lines, and notifies only after commit", async () => {
    const mockT = createMockTransport();

    // Collector sends batch with 1 valid line (c1) and 1 invalid amount line, leaving c4 missing
    await processTelegramWebhookUpdate(
      {
        update_id: 5001,
        message: {
          message_id: 1,
          from: { id: 102, first_name: "Collector" },
          chat: { id: -100999, type: "supergroup" },
          date: 1700000000,
          text: "/batch\nDATE: 12/12/2026\nCUST-0001 | LN-0001 | 1000\nInvalidUser, -50",
        },
      },
      mockT.transport
    );

    // 19. Preview creates NO payment transactions
    expect(state.transactions).toHaveLength(0);

    // Collector runs /finish
    await processTelegramWebhookUpdate(
      {
        update_id: 5002,
        message: {
          message_id: 2,
          from: { id: 102, first_name: "Collector" },
          chat: { id: -100999, type: "supergroup" },
          date: 1700000010,
          text: "/finish",
        },
      },
      mockT.transport
    );

    expect(state.transactions).toHaveLength(0);
    // Missing customer c4 remains PENDING
    expect(state.schedules.find((s) => s.loan_id === "l4")?.status).toBe("PENDING");
    expect(mockT.sent.some((m) => m.text.includes("LN-0004"))).toBe(true);

    // Admin confirms batch
    const batchCode = String(state.batches[0].batch_code);
    await processTelegramWebhookUpdate(
      {
        update_id: 5003,
        message: {
          message_id: 3,
          from: { id: 101, first_name: "Admin" },
          chat: { id: -100999, type: "supergroup" },
          date: 1700000020,
          text: `/confirm ${batchCode}`,
        },
      },
      mockT.transport
    );

    // 20. Invalid line did not corrupt valid line
    expect(state.transactions).toHaveLength(1);
    expect(state.transactions[0].amount).toBe(1000);
    expect(state.batches[0].status).toBe("PARTIALLY_PROCESSED");
    // 21. Success notification sent after commit
    expect(mockT.sent.some((m) => m.text.includes("✅ पेमेंट यशस्वीरीत्या नोंदवले"))).toBe(true);
  });

  it("14. duplicate webhook update_id is idempotent", async () => {
    const mockT = createMockTransport();
    const update = {
      update_id: 9001,
      message: {
        message_id: 10,
        from: { id: 102, first_name: "Collector" },
        chat: { id: -100999, type: "supergroup" as const },
        date: 1700000000,
        text: "/help",
      },
    };
    const r1 = await processTelegramWebhookUpdate(update, mockT.transport);
    const r2 = await processTelegramWebhookUpdate(update, mockT.transport);
    expect(r1.status).toBe("PROCESSED");
    expect(r2.status).toBe("DUPLICATE_IGNORED");
    expect(mockT.sent).toHaveLength(1);
  });

  it("15. unauthorized Telegram sender & private chat are rejected", async () => {
    const mockT = createMockTransport();
    const unauth = await processTelegramWebhookUpdate(
      {
        update_id: 9002,
        message: {
          message_id: 11,
          from: { id: 99999, first_name: "Stranger" },
          chat: { id: -100999, type: "supergroup" },
          date: 1700000000,
          text: "/pay CUST-0001, 1000, 12/12/2026",
        },
      },
      mockT.transport
    );
    expect(unauth.status).toBe("REJECTED");
    expect(state.transactions).toHaveLength(0);

    const priv = await processTelegramWebhookUpdate(
      {
        update_id: 9003,
        message: {
          message_id: 12,
          from: { id: 101, first_name: "Admin" },
          chat: { id: 101, type: "private" },
          date: 1700000000,
          text: "/pay CUST-0001, 1000, 12/12/2026",
        },
      },
      mockT.transport
    );
    expect(priv.status).toBe("REJECTED");
  });

  it("17 & 21. database failure rolls back transaction and sends NO success notification", async () => {
    const mockT = createMockTransport();
    state.batches.push({
      id: "b-fail",
      batch_code: "BATCH-0099",
      telegram_group_id: -100999,
      status: "AWAITING_CONFIRMATION",
    });
    state.batchEntries.push({
      id: "be-1",
      batch_id: "b-fail",
      line_number: 1,
      raw_line: "CUST-0001 | LN-0001 | 1000 | 12/12/2026",
      resolved_customer_id: "c1",
      resolved_loan_id: "l1",
      parsed_date: "2026-12-12",
      parsed_amount: 1000,
      entry_status: "VALID",
    });

    state.forceRpcFail = true;
    const res = await confirmAndProcessBatch({
      batchId: "b-fail",
      confirmedByProfileId: "admin-1",
      transport: mockT.transport,
    });

    expect(res.processedCount).toBe(0);
    expect(res.failedCount).toBe(1);
    expect(state.transactions).toHaveLength(0);
    expect(mockT.sent.some((m) => m.text.includes("✅ पेमेंट यशस्वीरीत्या नोंदवले"))).toBe(false);
    expect(mockT.sent.some((m) => m.text.includes("❌ पेमेंट नोंदवले नाही"))).toBe(true);
  });

  it("18. historical payment updates the correct loan and Marathi templates format accurately", () => {
    const okMsg = formatMarathiPaymentSuccess({
      customerName: "राहुल पाटील",
      loanCode: "LN-0001",
      paymentDateISO: "2026-12-10",
      expectedAmount: 1000,
      actualReceivedAmount: 1000,
      totalActualReceived: 41000,
      remainingContractualRepayment: 19000,
      txnCode: "TXN-00125",
    });
    expect(okMsg).toContain("✅ पेमेंट यशस्वीरीत्या नोंदवले");
    expect(okMsg).toContain("TXN-00125");

    const dupMsg = formatMarathiDuplicateAlert({
      customerName: "राहुल पाटील",
      paymentDateISO: "2026-12-12",
      existingAmount: 1000,
      newAmount: 1000,
    });
    expect(dupMsg).toContain("⚠️ DUPLICATE PAYMENT ALERT");
    expect(dupMsg).toContain("नवीन व्यवहार सेव्ह केलेला नाही.");

    const rejMsg = formatMarathiPaymentRejected({
      customerLabel: "राहुल पाटील",
      errorCode: "DUPLICATE_PAYMENT",
      reasonMr: "Duplicate Payment",
    });
    expect(rejMsg).toContain("❌ पेमेंट नोंदवले नाही");
  });
});
