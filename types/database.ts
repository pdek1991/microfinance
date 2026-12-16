export type UserRole = "ADMIN" | "STAFF" | "GUEST";

export type CustomerStatus = "ACTIVE" | "ARCHIVED";

export type LoanStatus = "ACTIVE" | "COMPLETED" | "PRECLOSED" | "CANCELLED";

export type ScheduleStatus =
  | "PENDING"
  | "PAID"
  | "PARTIALLY_PAID"
  | "MISSED"
  | "CANCELLED"
  | "REVERSED";

export type PaymentMode = "CASH" | "UPI" | "BANK_TRANSFER" | "OTHER";

export type PaymentChannel = "WEB" | "TELEGRAM" | "CLOSURE" | "HISTORICAL_CORRECTION";

export type PaymentStatus = "COMMITTED" | "REVERSED";

export type ClosureType = "FULL_COMPLETION" | "PRECLOSURE" | "CANCELLED";

export type AdjustmentType =
  | "SETTLEMENT_DISCOUNT"
  | "PRECLOSURE_WAIVER"
  | "CORRECTION_CREDIT"
  | "CORRECTION_DEBIT";

export type BatchStatus =
  | "RECEIVED"
  | "PARSING"
  | "VALIDATING"
  | "PREVIEW_READY"
  | "AWAITING_CONFIRMATION"
  | "PROCESSING"
  | "PARTIALLY_PROCESSED"
  | "COMPLETED"
  | "REJECTED"
  | "CANCELLED";

export type BatchEntryStatus =
  | "VALID"
  | "NEEDS_REVIEW"
  | "DUPLICATE"
  | "INVALID"
  | "PROCESSED"
  | "FAILED"
  | "CANCELLED";

export type TelegramRole = "TELEGRAM_ADMIN" | "TELEGRAM_COLLECTOR" | "TELEGRAM_VIEWER";

export type FinancialErrorCode =
  | "CUSTOMER_NOT_FOUND"
  | "AMBIGUOUS_CUSTOMER"
  | "LOAN_NOT_FOUND"
  | "MULTIPLE_ACTIVE_LOANS"
  | "LOAN_ALREADY_CLOSED"
  | "DUPLICATE_PAYMENT"
  | "INVALID_DATE"
  | "INVALID_AMOUNT"
  | "PAYMENT_DATE_OUT_OF_RANGE"
  | "SCHEDULE_NOT_FOUND"
  | "OVERPAYMENT_WARNING"
  | "BALANCE_MISMATCH"
  | "DATABASE_ERROR"
  | "UNAUTHORIZED_SENDER"
  | "INVALID_BATCH"
  | "INCOMPLETE_BATCH";

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  customer_code: string;
  full_name: string;
  mobile_number: string;
  address: string;
  registration_date: string;
  reference_id: string | null;
  notes: string | null;
  status: CustomerStatus;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoanPlan {
  id: string;
  plan_code: string;
  name: string;
  name_mr: string;
  principal_amount: number;
  daily_installment: number;
  duration_days: number;
  total_contractual_repayment: number;
  is_active: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Loan {
  id: string;
  loan_code: string;
  customer_id: string;
  plan_id: string;
  plan_name_snapshot: string;
  principal_amount: number;
  daily_installment: number;
  duration_days: number;
  total_contractual_repayment: number;
  total_actual_received: number;
  total_approved_adjustments: number;
  remaining_contractual_repayment: number;
  start_date: string;
  expected_end_date: string;
  closed_date: string | null;
  status: LoanStatus;
  notes: string | null;
  is_overridden: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  customers?: Customer;
}

export interface CollectionSchedule {
  id: string;
  loan_id: string;
  customer_id: string;
  day_number: number;
  scheduled_date: string;
  expected_amount: number;
  actual_received_amount: number;
  running_contractual_balance: number;
  status: ScheduleStatus;
  is_overridden: boolean;
  notes: string | null;
  marked_missed_by: string | null;
  marked_missed_at: string | null;
  created_at: string;
  updated_at: string;
  loans?: Loan;
  customers?: Customer;
}

export interface PaymentTransaction {
  id: string;
  txn_code: string;
  customer_id: string;
  loan_id: string;
  schedule_id: string | null;
  payment_date: string;
  amount: number;
  payment_mode: PaymentMode;
  payment_channel: PaymentChannel;
  is_additional_payment: boolean;
  additional_payment_reason: string | null;
  external_reference: string | null;
  telegram_group_id: number | null;
  telegram_user_id: number | null;
  telegram_message_id: number | null;
  telegram_update_id: number | null;
  batch_id: string | null;
  idempotency_key: string;
  status: PaymentStatus;
  entered_by: string | null;
  approved_by: string | null;
  notes: string | null;
  created_at: string;
}

export interface CollectionBatch {
  id: string;
  batch_code: string;
  source: "TELEGRAM" | "WEB";
  telegram_group_id: number | null;
  submitted_by_telegram_user_id: number | null;
  submitted_by_profile_id: string | null;
  confirmed_by_profile_id: string | null;
  batch_business_date: string | null;
  raw_message_text: string | null;
  status: BatchStatus;
  total_lines: number;
  valid_lines: number;
  needs_review_lines: number;
  processed_lines: number;
  failed_lines: number;
  reconciliation_summary: Record<string, unknown> | null;
  finished_at: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CollectionBatchEntry {
  id: string;
  batch_id: string;
  line_number: number;
  raw_line: string;
  parsed_customer_query: string | null;
  parsed_customer_code: string | null;
  parsed_loan_code: string | null;
  parsed_amount: number | null;
  parsed_date: string | null;
  resolved_customer_id: string | null;
  resolved_loan_id: string | null;
  entry_status: BatchEntryStatus;
  error_code: FinancialErrorCode | null;
  error_message_mr: string | null;
  error_message_en: string | null;
  corrective_action_mr: string | null;
  is_additional_approved: boolean;
  additional_reason: string | null;
  payment_transaction_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DashboardKPIs {
  totalCustomers: number;
  activeLoans: number;
  principalDisbursed: number;
  contractualRepaymentAmount: number;
  actualCollectionReceived: number;
  remainingContractualRepayment: number;
  todayExpectedCollection: number;
  todayActualCollection: number;
  missedCount: number;
  partialCount: number;
  pendingTelegramEntries: number;
  duplicateAlerts: number;
  processingErrors: number;
  completedLoans: number;
  preclosedLoans: number;
}
