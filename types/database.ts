export type UserRole = "ADMIN" | "VIEWER" | "GUEST";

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

export type PaymentChannel =
  | "WEB"
  | "AUTO_DAILY"
  | "CLOSURE"
  | "HISTORICAL_OPENING"
  | "HISTORICAL_CORRECTION";

export type PaymentStatus = "COMMITTED" | "REVERSED";

export type ClosureType = "FULL_COMPLETION" | "PRECLOSURE" | "CANCELLED";

export type AdjustmentType =
  | "SETTLEMENT_DISCOUNT"
  | "PRECLOSURE_WAIVER"
  | "CORRECTION_CREDIT"
  | "CORRECTION_DEBIT";

export type FinancialErrorCode =
  | "CUSTOMER_NOT_FOUND"
  | "DUPLICATE_CUSTOMER_NAME"
  | "AMBIGUOUS_CUSTOMER"
  | "LOAN_NOT_FOUND"
  | "ACTIVE_LOAN_EXISTS"
  | "LOAN_ALREADY_CLOSED"
  | "DUPLICATE_PAYMENT"
  | "DUPLICATE_PLAN_NAME"
  | "DUPLICATE_PLAN_CODE"
  | "INVALID_DATE"
  | "INVALID_AMOUNT"
  | "PAYMENT_DATE_OUT_OF_RANGE"
  | "SCHEDULE_NOT_FOUND"
  | "OVERPAYMENT_WARNING"
  | "BALANCE_MISMATCH"
  | "DATABASE_ERROR";

export interface Profile {
  id: string;
  username: string | null;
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
  plan_uid: string;
  plan_code: string;
  name: string;
  name_mr: string;
  duration_days: number;
  principal_amount: number;
  daily_installment: number;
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
  plan_id: string | null;
  term_number: number;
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
  is_auto_filled: boolean;
  notes: string | null;
  marked_missed_by: string | null;
  marked_missed_at: string | null;
  created_at: string;
  updated_at: string;
  loans?: Loan;
  customers?: Customer;
}

export interface DailyCollectionApproval {
  id: string;
  collection_date: string;
  status: "PENDING" | "APPROVED";
  total_expected: number;
  total_collected: number;
  total_loans_count: number;
  received_count: number;
  not_received_count: number;
  approved_by: string | null;
  approved_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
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
  idempotency_key: string;
  status: PaymentStatus;
  entered_by: string | null;
  approved_by: string | null;
  notes: string | null;
  created_at: string;
}

export interface DashboardNotReceivedItem {
  schedule_id: string;
  loan_id: string;
  loan_code: string;
  customer_id: string;
  customer_name: string;
  customer_code: string;
  scheduled_date: string;
  expected_amount: number;
}

export interface DashboardUnapprovedDay {
  date: string;
  activeCount: number;
  expectedTotal: number;
  collectedTotal: number;
  status: "PENDING";
}

export interface DashboardCompletedLoanItem {
  loan_id: string;
  loan_code: string;
  customer_id: string;
  customer_name: string;
  customer_code: string;
  status: LoanStatus;
  closure_type: "FULL_RECOVERY" | "TENURE_COMPLETED" | "PRECLOSURE";
  closed_date: string;
  principal_amount: number;
  total_contractual_repayment: number;
  total_actual_received: number;
  remaining_contractual_repayment: number;
}

export interface DashboardMismatchItem {
  loan_id: string;
  loan_code: string;
  customer_id: string;
  customer_name: string;
  customer_code: string;
  start_date: string;
  daily_installment: number;
  days_completed: number;
  expected_by_days: number;
  total_actual_received: number;
  difference: number;
  severity: "SHORT" | "AHEAD";
}

export interface DashboardKPIs {
  totalCustomers: number;
  totalLoansCount: number;
  openLoansCount: number;
  completedLoans: number;
  preclosedLoans: number;
  principalDisbursed: number;
  dailyRecoveryTarget: number;
  contractualRepaymentAmount: number;
  actualCollectionReceived: number;
  remainingContractualRepayment: number;
  todayExpectedCollection: number;
  todayActualCollection: number;
  notReceivedTodayCount: number;
  notReceivedTotalCount: number;
  partialCount: number;
  mismatchCount: number;
  todayCompletedCount: number;
}

export interface TelegramNotificationLog {
  id: string;
  collection_date: string | null;
  notification_type: string;
  chat_id: string | null;
  file_name: string | null;
  delivery_status: string;
  telegram_message_id: number | null;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}
