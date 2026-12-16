# Telegram Bot Setup Guide

## 1. Create the Bot via BotFather

1. Open Telegram and message `@BotFather`.
2. Send `/newbot`, choose a display name (e.g. `Microfinance Collection Bot`) and username (e.g. `mf_collection_bot`).
3. Copy the **Bot Token** (`TELEGRAM_BOT_TOKEN`).
4. **Important — Disable Group Privacy Mode**:
   - Send `/setprivacy` to `@BotFather`
   - Select your bot
   - Choose **`Disable`** (required so the bot can read `/batch`, `/pay`, and multi-line messages inside the collection group).

## 2. Configure the Authorized Group

1. Create a private Telegram group (or supergroup) for daily collections.
2. Add your bot to the group and promote it to **Administrator** (with permission to read & send messages).
3. Obtain the negative Group ID (e.g. `-1001234567890`).
4. Add the Group ID and authorized Telegram User IDs (`TELEGRAM_ADMIN`, `TELEGRAM_COLLECTOR`, `TELEGRAM_VIEWER`) in the web app at `/telegram` or via `supabase/sql_commands.sql`.

## 3. Register the Webhook (PowerShell)

After deploying to Vercel (with `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_GROUP_ID` set):

```powershell
$token = "YOUR_TELEGRAM_BOT_TOKEN"
$secret = "YOUR_TELEGRAM_WEBHOOK_SECRET"
$webhookUrl = "https://your-app.vercel.app/api/telegram/webhook"

Invoke-RestMethod `
  -Uri "https://api.telegram.org/bot$token/setWebhook" `
  -Method Post `
  -ContentType "application/json" `
  -Body (@{ url = $webhookUrl; secret_token = $secret } | ConvertTo-Json)
```

Verify webhook status:
```powershell
Invoke-RestMethod -Uri "https://api.telegram.org/bot$token/getWebhookInfo"
```

## 4. Supported Message Formats

- **Pipe-separated (recommended)**:
  ```text
  /pay
  CUST-0001 | LN-0001 | 1000 | 12/12/2026
  ```
- **Comma-separated batch with common date**:
  ```text
  /batch
  DATE: 12/12/2026
  Rahul Patil, 1000
  Suresh More, 900
  ```
- **Multiple dates**:
  ```text
  /batch
  Rahul Patil, 1000, 10/12/2026
  Rahul Patil, 1000, 11/12/2026
  ```
- **Commands**: `/batch`, `/finish`, `/preview`, `/confirm BATCH-ID`, `/cancel BATCH-ID`, `/status`, `/help`.
