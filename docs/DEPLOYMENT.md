# Vercel Deployment, Backups & Troubleshooting

## 1. Vercel Deployment Steps

1. Push this repository to GitHub/GitLab/Bitbucket (`.env.local` is excluded by `.gitignore`).
2. Import the repository into **Vercel**.
3. Configure all Environment Variables from `.env.example` in **Vercel Project Settings → Environment Variables**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (Server-only)
   - `TELEGRAM_BOT_TOKEN` (Server-only)
   - `TELEGRAM_WEBHOOK_SECRET` (Server-only)
   - `TELEGRAM_BOT_USERNAME`
   - `TELEGRAM_GROUP_ID`
   - `NEXT_PUBLIC_APP_URL` (your Vercel production URL)
   - `APP_NAME`, `APP_TIMEZONE=Asia/Kolkata`, `DEFAULT_CURRENCY=INR`
   - `ADMIN_BOOTSTRAP_EMAIL`
4. Deploy and verify `/api/health` returns `{"ok": true, "timezone": "Asia/Kolkata"}`.
5. Register the Telegram webhook pointing to `https://<your-vercel-domain>/api/telegram/webhook`.

## 2. Database Backups & Restoration

- Enable **Daily Automated Backups** (or Point-in-Time Recovery) in Supabase Project Settings.
- Manual backup via Supabase CLI:
  ```powershell
  npx supabase db dump --linked -f backups/schema.sql
  npx supabase db dump --linked --data-only -f backups/data.sql
  ```

## 3. Troubleshooting

- **Telegram messages not arriving at webhook**: Verify Privacy Mode is `Disable` in `@BotFather`, the bot is Group Admin, and `getWebhookInfo` shows zero `last_error_message`.
- **Unauthorized Sender in Telegram**: Confirm both `telegram_authorized_groups` and `telegram_authorized_users` contain active entries matching the exact negative Group ID and numeric User ID.
- **PDF Marathi text garbled**: Ensure `public/fonts/NotoSansDevanagari-Regular.ttf` and `NotoSansDevanagari-Bold.ttf` are committed to Git and `serverExternalPackages: ["pdfkit"]` is in `next.config.ts`.
