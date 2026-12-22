import { z } from "zod";

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");

export const positiveAmountSchema = z
  .number()
  .finite()
  .positive("Amount must be greater than 0");

export const nonNegativeAmountSchema = z
  .number()
  .finite()
  .min(0, "Amount cannot be negative");

export const createCustomerSchema = z.object({
  full_name: z.string().trim().min(2).max(150),
  mobile_number: z.string().trim().max(20).optional().default(""),
  address: z.string().trim().max(300).optional().default(""),
  registration_date: isoDateSchema.optional(),
  reference_id: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  // Optional inline loan creation (including historical data onboarding)
  create_loan: z.boolean().optional().default(false),
  allow_existing_closed_customer: z.boolean().optional().default(false),
  plan_id: z.string().uuid().optional().nullable(),
  plan_name: z.string().trim().max(150).optional().nullable(),
  principal_amount: positiveAmountSchema.optional(),
  daily_installment: positiveAmountSchema.optional(),
  duration_days: z.number().int().positive().max(3650).optional(),
  total_repayment: positiveAmountSchema.optional(),
  start_date: isoDateSchema.optional(),
  historical_received: nonNegativeAmountSchema.optional().default(0),
  mark_paid_from_start: z.boolean().optional().default(true),
});

export const updateCustomerSchema = z.object({
  full_name: z.string().trim().min(2).max(150).optional(),
  mobile_number: z.string().trim().max(20).optional(),
  address: z.string().trim().max(300).optional(),
  registration_date: isoDateSchema.optional(),
  reference_id: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  reason: z.string().trim().max(500).optional(),
});

export const createLoanPlanSchema = z.object({
  plan_code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(150),
  name_mr: z.string().trim().max(150).optional(),
  duration_days: z.number().int().positive().max(3650),
  total_contractual_repayment: positiveAmountSchema,
  principal_amount: nonNegativeAmountSchema.optional(),
  daily_installment: positiveAmountSchema.optional(),
  is_active: z.boolean().optional(),
});

export const updateLoanPlanSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  name_mr: z.string().trim().max(150).optional(),
  principal_amount: nonNegativeAmountSchema.optional(),
  daily_installment: positiveAmountSchema.optional(),
  duration_days: z.number().int().positive().max(3650).optional(),
  total_contractual_repayment: positiveAmountSchema.optional(),
  is_active: z.boolean().optional(),
});

export const createLoanSchema = z.object({
  customer_id: z.string().uuid(),
  plan_id: z.string().uuid().optional().nullable(),
  plan_name: z.string().trim().max(150).optional().nullable(),
  principal_amount: positiveAmountSchema.optional(),
  daily_installment: positiveAmountSchema.optional(),
  duration_days: z.number().int().positive().max(3650).optional(),
  total_repayment: positiveAmountSchema.optional(),
  start_date: isoDateSchema,
  historical_received: nonNegativeAmountSchema.optional().default(0),
  mark_paid_from_start: z.boolean().optional().default(true),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const editLoanAndCustomerSchema = z.object({
  customer_name: z.string().trim().min(2).max(150).optional(),
  mobile_number: z.string().trim().max(20).optional(),
  address: z.string().trim().max(300).optional(),
  reference_id: z.string().trim().max(100).optional().nullable(),
  customer_notes: z.string().trim().max(1000).optional().nullable(),
  customer_status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  start_date: isoDateSchema.optional(),
  principal_amount: positiveAmountSchema.optional(),
  total_contractual_repayment: positiveAmountSchema.optional(),
  daily_installment: positiveAmountSchema.optional(),
  duration_days: z.number().int().positive().max(3650).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  mark_paid_from_start: z.boolean().optional(),
  sync_past_payments_to_new_daily: z.boolean().optional(),
  reason: z.string().trim().max(500).optional().default("Admin edited details"),
});

export const telegramSendSchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema.optional(),
  scope: z.enum(["all", "user"]).optional().default("all"),
  customer_id: z.string().uuid().optional().nullable(),
  loan_id: z.string().uuid().optional().nullable(),
  lang: z.enum(["mr", "en"]).optional().default("mr"),
});

export const telegramSettingsSchema = z.object({
  bot_token: z.string().trim().max(250).optional().nullable(),
  chat_id: z.string().trim().max(100).optional().nullable(),
  send_on_approval: z.boolean().optional().default(true),
  is_active: z.boolean().optional().default(true),
});

export const upsertDailyEntrySchema = z.object({
  loan_id: z.string().uuid(),
  collection_date: isoDateSchema,
  amount: nonNegativeAmountSchema,
  payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "OTHER"]).default("CASH"),
  is_auto: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const approveDailyCollectionSchema = z.object({
  collection_date: isoDateSchema,
  entries: z.array(
    z.object({
      loan_id: z.string().uuid(),
      amount: nonNegativeAmountSchema,
      payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "OTHER"]).optional().default("CASH"),
      is_auto: z.boolean().optional().default(false),
      notes: z.string().trim().max(500).optional().nullable(),
    })
  ),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const postPaymentSchema = z.object({
  loan_id: z.string().uuid(),
  payment_date: isoDateSchema,
  amount: positiveAmountSchema,
  payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "OTHER"]).default("CASH"),
  payment_channel: z
    .enum(["WEB", "AUTO_DAILY", "CLOSURE", "HISTORICAL_OPENING", "HISTORICAL_CORRECTION"])
    .default("WEB"),
  idempotency_key: z.string().trim().min(4).max(150).optional(),
  is_additional_payment: z.boolean().default(false),
  additional_payment_reason: z.string().trim().max(500).optional().nullable(),
  external_reference: z.string().trim().max(150).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const reversePaymentSchema = z.object({
  transaction_id: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export const markMissedSchema = z.object({
  schedule_id: z.string().uuid(),
  action: z.enum(["MARK_MISSED", "KEEP_PENDING"]),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const closeLoanSchema = z.object({
  loan_id: z.string().uuid(),
  closure_type: z.enum(["FULL_COMPLETION", "PRECLOSURE", "CANCELLED"]),
  closure_date: isoDateSchema,
  settlement_amount: nonNegativeAmountSchema,
  adjustment_amount: nonNegativeAmountSchema.default(0),
  adjustment_reason: z.string().trim().max(500).optional().nullable(),
  payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "OTHER"]).default("CASH"),
  payment_reference: z.string().trim().max(150).optional().nullable(),
  remarks: z.string().trim().max(500).optional().nullable(),
  idempotency_key: z.string().trim().max(150).optional(),
});

export const renewLoanSchema = z.object({
  old_loan_id: z.string().uuid(),
  new_plan_id: z.string().uuid(),
  renewal_date: isoDateSchema,
  settlement_amount: nonNegativeAmountSchema.default(0),
  adjustment_amount: nonNegativeAmountSchema.default(0),
  adjustment_reason: z.string().trim().max(500).optional().nullable(),
  payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "OTHER"]).default("CASH"),
  payment_reference: z.string().trim().max(150).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const adminOverrideSchema = z.object({
  entity_type: z.enum(["COLLECTION_SCHEDULE", "LOAN"]),
  entity_id: z.string().uuid(),
  field_name: z.enum(["scheduled_date", "expected_amount", "notes", "daily_installment"]),
  new_value: z.union([z.string(), z.number()]),
  reason: z.string().trim().min(3).max(500),
});
