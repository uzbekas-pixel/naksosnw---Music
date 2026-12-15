# Developer Chat setup (two-way feedback)

The Settings → Feedback card is a two-way chat between the user and the developer. It uses the
existing server endpoints (`api/feedback.ts` + `server/feedbackApi.ts`) and the `SardorAssistant`
Telegram bot. **All secrets stay on the server. Never expose them with a `VITE_` prefix.**

## 1. Create the tables

Run `supabase/migrations/20261215000000_feedback_chat.sql` in the Supabase Dashboard → SQL Editor
(or `supabase db push`). It creates `feedback_threads` and `feedback_messages`, indexes, and owner
read policies.

Then run `supabase/migrations/20261216000000_feedback_message_actions.sql` (or run both with
`supabase db push`). It adds `edited_at`, `deleted_at`, and `reactions` to `feedback_messages` for
message edit, delete, and reaction support.

## 2. Set server environment variables

Set these in Vercel (Production / Preview) and in your local `.env` for `npm run dev`:

| Variable | Purpose |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key that lets the API read/write the feedback tables. |
| `SUPABASE_URL` (or existing `VITE_SUPABASE_URL`) | Supabase project URL. |
| `TELEGRAM_BOT_TOKEN` | Token of the `SardorAssistant` bot (from @BotFather). |
| `TELEGRAM_ADMIN_CHAT_ID` | The developer's Telegram chat id. Only replies from this chat are accepted. |
| `TELEGRAM_WEBHOOK_SECRET` | Optional but recommended. Telegram sends it in `X-Telegram-Bot-Api-Secret-Token`. |

Older names `FEEDBACK_TELEGRAM_BOT_TOKEN` / `FEEDBACK_TELEGRAM_CHAT_ID` still work as fallbacks.

## 3. Register the Telegram webhook

Replace `<TOKEN>`, `<YOUR_DOMAIN>` and `<SECRET>`:

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<YOUR_DOMAIN>/api/telegram-webhook&secret_token=<SECRET>&allowed_updates=%5B%22message%22%5D"
```

Check it:

```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

For local development, expose the dev server with a tunnel and use that HTTPS URL as the webhook.

## 4. How replies map to users

1. A user sends a message in Settings. The API saves it in `feedback_messages` and forwards it to
   Telegram, storing the returned `message_id` as `telegram_message_id`.
2. The developer uses Telegram **Reply** on that message. Telegram posts the update to
   `/api/telegram-webhook` with `reply_to_message.message_id`.
3. The webhook finds the user message by `telegram_message_id`, inserts a `developer` message
   (`read_by_user = false`) into the same thread, and the Settings chat shows it on the next poll.

A guest (not signed in) is linked to a random device id stored in `localStorage`; a signed-in user
is linked to their Supabase `auth.uid()`. Without Supabase secrets the chat still forwards to
Telegram but stores history locally on the device.
