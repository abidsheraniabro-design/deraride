# Firebase Cloud Messaging (FCM) push setup — v1.0.23

Dera Ride uses the free Firebase Cloud Messaging tier and a Supabase Edge Function
(`supabase/functions/send-push/index.ts`) to send background/closed-app ride alerts.
No paid Firebase plan, Blaze billing or other paid service is needed.

The in-app foreground sounds, vibration and alerts (`lib/notify.ts`) keep working
even when FCM is not configured. The customer/driver Profile **Push notifications**
toggle stays available on every build; on a build without Firebase it turns off with
a clear message instead of crashing.

## What gets pushed

| Ride event | Recipient | Deep link |
| --- | --- | --- |
| New `pending` ride inserted | Online drivers with a fresh `drivers_live` position within 75 km of pickup | `/(driver)/ride/<ride_id>` |
| `pending -> accepted` | Ride customer | `/(customer)/ride/<ride_id>` |
| `accepted -> arrived` | Ride customer | `/(customer)/ride/<ride_id>` |
| `arrived -> in_progress` | Ride customer | `/(customer)/ride/<ride_id>` |
| `in_progress -> completed` | Ride customer | `/(customer)/ride/<ride_id>` |

Push payloads carry only ride id, role, target and event kind. They never contain the
ride-start OTP or phone numbers. Tapping a notification deep-links to the matching
ride screen (the client also understands `target: "chat"` for a ride chat route).
Invalid/unregistered FCM tokens are deleted from `device_tokens` automatically when
FCM reports them as stale.

## 1. Run the migrations

Run these in the Supabase SQL editor (or `supabase db push`) before enabling push:

- `supabase/migrations/0013_device_tokens.sql` — `device_tokens` table, own-row RLS, grants.
- `supabase/migrations/0014_ride_start_otp.sql` — ride-start OTP column, trigger, RPCs and transition gate.

Verify `0013` with:

```sql
select count(*) from public.device_tokens;
```

## 2. Create the free Firebase project and Android app

1. In the [Firebase console](https://console.firebase.google.com/) create a project
   (Google Analytics is optional). The free Spark plan is enough for FCM.
2. Add an **Android** app with package name `com.deraride.app` (must match
   `expo.android.package` in `app.json`).
3. Download `google-services.json` from Firebase project settings.

### Local builds

The repository already contains the `google-services.json` for the
`dera-ride-19b8d` Firebase project at the repo root, and `app.json` points at it:

```json
"android": {
  "package": "com.deraride.app",
  "googleServicesFile": "./google-services.json"
}
```

Replace that file if you use a different Firebase project, then run the normal
prebuild/build. `google-services.json` contains only public Android client config
(the server service-account JSON is the real secret and is never committed).

### GitHub Actions builds

Add the repository secret `GOOGLE_SERVICES_JSON_BASE64` containing the base64 of the
file:

```bash
base64 -w0 google-services.json
```

`build-apk.yml` decodes it over the committed `google-services.json` and patches
`app.json` before Expo prebuild. If the secret is absent the workflow uses the
committed Firebase config, so FCM works out of the box for this project.

## 3. Create the Firebase service account key

In Firebase project settings → **Service accounts** → **Generate new private key**.
Save the downloaded JSON securely; it is only needed as a Supabase secret. Never
commit it, paste it into `.env`, or put it in `EXPO_PUBLIC_*` variables.

## 4. Configure Supabase Edge Function secrets

In Supabase Dashboard → **Edge Functions** → **Secrets** (or with the Supabase CLI),
add:

- `FIREBASE_SERVICE_ACCOUNT` — contents of the Firebase service-account JSON
  (raw JSON or base64-encoded JSON are both accepted; the legacy name
  `FIREBASE_SERVICE_ACCOUNT_JSON` is also read as a fallback).
- `PUSH_WEBHOOK_SECRET` — a long random string shared with the Database Webhook.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by the
Supabase Edge Runtime. The function uses the service-role key only server-side to
read `device_tokens` / `drivers_live` / `driver_profiles` and to delete stale tokens.

CLI example:

```bash
supabase link --project-ref <PROJECT_REF>
supabase secrets set \
  FIREBASE_SERVICE_ACCOUNT="$(base64 -w0 firebase-service-account.json)" \
  PUSH_WEBHOOK_SECRET="<long-random-secret>"
supabase functions deploy send-push --no-verify-jwt
```

The function verifies `x-webhook-secret` or `?secret=` against `PUSH_WEBHOOK_SECRET`
before doing anything, so it is safe to deploy with `--no-verify-jwt`.

## 5. Create the Database Webhooks on `public.rides` and `public.ride_offers`

Trigger the function on `INSERT` and `UPDATE` of `public.rides` (new pending
requests, accept/arrive/start/complete events) and on `INSERT` and `UPDATE` of
`public.ride_offers` (fare proposals for the 60-second accept/reject/counter
flow). Both webhooks can point at the same `send-push` URL and secret; the
function routes payloads by `table`.

### Option A — Supabase Dashboard

Database → Webhooks → **Create a new hook**:

- Table: `public.rides` (repeat for `public.ride_offers`)
- Events: `Insert` and `Update`
- Type: `HTTP Request`
- Method: `POST`
- URL: `https://<PROJECT_REF>.supabase.co/functions/v1/send-push?secret=<PUSH_WEBHOOK_SECRET>`
- Add header `x-webhook-secret: <PUSH_WEBHOOK_SECRET>` if your dashboard version supports headers.

### Option B — SQL trigger using `pg_net`

```sql
create or replace function public.rides_push_webhook()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Live-location mirror updates keep the same status; skip them.
  if tg_op = 'UPDATE' and old.status is not distinct from new.status then
    return new;
  end if;

  perform net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', '<PUSH_WEBHOOK_SECRET>'
    ),
    body := jsonb_build_object(
      'type', tg_op,
      'table', tg_table_name,
      'schema', tg_table_schema,
      'record', to_jsonb(new),
      'old_record', case when tg_op = 'UPDATE' then to_jsonb(old) else null end
    )
  );
  return new;
end;
$$;

drop trigger if exists rides_push_webhook on public.rides;
create trigger rides_push_webhook
after insert or update on public.rides
for each row execute function public.rides_push_webhook();

-- Same function on ride_offers so fare proposals notify the other side.
drop trigger if exists ride_offers_push_webhook on public.ride_offers;
create trigger ride_offers_push_webhook
after insert or update on public.ride_offers
for each row execute function public.rides_push_webhook();
```

## 6. Verify end to end

1. Sign in as a customer and a driver on two Android devices built with
   `google-services.json`; keep the Profile → **Push notifications** switch on for both.
2. Confirm rows exist in Supabase `device_tokens` (`select user_id, platform, updated_at from public.device_tokens;`).
3. Go online as the driver (so `drivers_live` has a recent position within range), book a ride
   from the customer, then background or close both apps.
4. The driver should receive "New ride request nearby" from an online position within 30 km; accepting, arriving, starting and
   completing should each push to the customer. Tapping a notification opens the dashboard or ride screen. A fare deal proposal pushes "New fare offer: PKR …" to the other side and **Accepted** / **Rejected** / **Counter** actions expire in 60 seconds.
5. Turning **Push notifications** off (or signing out) deletes that device's token from
   `device_tokens`; turning it back on re-registers and requests Android notification permission.

### Troubleshooting

- **Switch turns off with "google-services.json missing"**: the APK was built without
  the Firebase config. Add the file locally or the `GOOGLE_SERVICES_JSON_BASE64` secret in CI.
- **Edge Function returns 500 "FIREBASE_SERVICE_ACCOUNT secret is not configured"**:
  add the secret and redeploy the function.
- **Edge Function returns 401 "Unauthorized webhook request"**: the webhook secret header/query
  does not match `PUSH_WEBHOOK_SECRET`.
- **Edge Function logs show `device_tokens` does not exist**: run `0013_device_tokens.sql`.
- **Ride start says to run `0014`**: run `0014_ride_start_otp.sql` to create the OTP RPCs.
