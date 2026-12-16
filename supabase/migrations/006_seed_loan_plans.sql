-- ============================================================================
-- 006_seed_loan_plans.sql
-- Initial Standard Loan Plans & Default Application Settings
-- Safe & Idempotent (ON CONFLICT DO NOTHING)
-- ============================================================================

INSERT INTO public.loan_plans (
  plan_code, name, name_mr, principal_amount, daily_installment, duration_days, is_active
)
VALUES
  ('PLAN-40K-60D', '₹40,000 Plan (₹1,000 × 60 days)', '₹४०,००० योजना (₹१,००० × ६० दिवस)', 40000.00, 1000.00, 60, true),
  ('PLAN-30K-50D', '₹30,000 Plan (₹900 × 50 days)', '₹३०,००० योजना (₹९०० × ५० दिवस)', 30000.00, 900.00, 50, true),
  ('PLAN-20K-60D', '₹20,000 Plan (₹500 × 60 days)', '₹२०,००० योजना (₹५०० × ६० दिवस)', 20000.00, 500.00, 60, true)
ON CONFLICT (plan_code) DO NOTHING;

INSERT INTO public.application_settings (setting_key, setting_value, description)
VALUES
  (
    'company_profile',
    '{"name_mr": "मायक्रोफायनान्स दैनिक वसुली नोंदवही", "name_en": "Microfinance Daily Collection Ledger", "tagline_mr": "विश्वासू आर्थिक नोंद व्यवस्थापन", "tagline_en": "Auditable Financial Record Management"}'::jsonb,
    'Organization branding for web header and A4 PDF reports'
  ),
  (
    'telegram_direct_single_pay',
    '{"enabled": false}'::jsonb,
    'When enabled by ADMIN, allows direct processing of a single unambiguous /pay command after all validations & idempotency checks'
  ),
  (
    'default_language',
    '{"lang": "mr"}'::jsonb,
    'Default UI language (mr = Marathi, en = English)'
  )
ON CONFLICT (setting_key) DO NOTHING;
