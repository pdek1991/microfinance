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
  mobile_number: z.string().trim().min(10).max(20),
  address: z.string().trim().min(2).max(300),
  registration_date: isoDateSchema.optional(),
  reference_id: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const updateCustomerSchema = z.object({
  full_name: z.string().trim().min(2).max(150).optional(),
  mobile_number: z.string().trim().min(10).max(20).optional(),
  address: z.string().trim().min(2).max(300).optional(),
  reference_id: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
});

export const createLoanPlanSchema = z.object({
  plan_code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(150),
  name_mr: z.string().trim().min(2).max(150),
  principal_amount: positiveAmountSchema,
  daily_installment: positiveAmountSchema,
  duration_days: z.number().int().positive().max(3650),
  is_active: z.boolean().optional(),
});

export const updateLoanPlanSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  name_mr: z.string().trim().min(2).max(150).optional(),
  principal_amount: positiveAmountSchema.optional(),
  daily_installment: positiveAmountSchema.optional(),
  duration_days: z.number().int().positive().max(3650).optional(),
  is_active: z.boolean().optional(),
});

export const createLoanSchema = z.object({
  customer_id: z.string().uuid(),
  plan_id: z.string().uuid(),
  start_date: isoDateSchema,
  notes: z.string().trim().max(500).optional().nullable(),
});

export const postPaymentSchema = z.object({
  loan_id: z.string().uuid(),
  payment_date: isoDateSchema,
  amount: positiveAmountSchema,
  payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "OTHER"]).default("CASH"),
  payment_channel: z
    .enum(["WEB", "TELEGRAM", "CLOSURE", "HISTORICAL_CORRECTION"])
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

export const updateUserRoleSchema = z.object({
  profile_id: z.string().uuid(),
  role: z.enum(["ADMIN", "STAFF", "GUEST"]),
  is_active: z.boolean(),
});

export const telegramActionSchema = z.object({
  action: z.enum([
    "CONFIRM_BATCH",
    "CANCEL_BATCH",
    "APPROVE_ENTRY",
    "REJECT_ENTRY",
    "ADD_GROUP",
    "ADD_USER",
    "UPDATE_USER",
  ]),
  batch_id: z.string().uuid().optional(),
  entry_id: z.string().uuid().optional(),
  reason: z.string().trim().max(500).optional(),
  telegram_group_id: z.number().int().optional(),
  group_title: z.string().trim().max(200).optional(),
  telegram_user_id: z.number().int().optional(),
  telegram_username: z.string().trim().max(100).optional().nullable(),
  full_name: z.string().trim().max(150).optional(),
  telegram_role: z.enum(["TELEGRAM_ADMIN", "TELEGRAM_COLLECTOR", "TELEGRAM_VIEWER"]).optional(),
  is_active: z.boolean().optional(),
});
