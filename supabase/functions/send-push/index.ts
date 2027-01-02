// Supabase Edge Function: send-push
//
// Sends Firebase Cloud Messaging (FCM) HTTP v1 notifications for ride events.
// Invoked by Supabase Database Webhooks on public.rides (INSERT and UPDATE).
//
// Required Supabase Edge Function secrets:
//   FIREBASE_SERVICE_ACCOUNT      = contents of the Firebase service-account JSON key
//                                  (legacy alias FIREBASE_SERVICE_ACCOUNT_JSON also works)
//   PUSH_WEBHOOK_SECRET           = shared secret also sent by the Database Webhook header
//   SUPABASE_URL                  = injected automatically by Supabase
//   SUPABASE_SERVICE_ROLE_KEY     = injected automatically by Supabase
//
// Deploy with:
//   supabase functions deploy send-push --no-verify-jwt

type RideRecord = {
  id: string;
  status: string;
  customer_id: string;
  driver_id: string | null;
  pickup_lat: number | null;
  pickup_lng: number | null;
  pickup_address: string | null;
  pickup_city: string | null;
  drop_address: string | null;
  drop_city: string | null;
  agreed_fare?: number | null;
};

type OfferRecord = {
  id: string;
  ride_id: string;
  customer_id: string;
  driver_id: string;
  status: string;
  proposed_by: string | null;
  current_rate: number | null;
  proposal_expires_at?: string | null;
};

type WebhookBody = {
  type?: string;
  table?: string;
  schema?: string;
  record?: RideRecord | OfferRecord;
  old_record?: RideRecord | OfferRecord;
};

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
};

type DeviceToken = {
  user_id: string;
  token: string;
  platform: string;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const FIREBASE_SERVICE_ACCOUNT_JSON =
  Deno.env.get('FIREBASE_SERVICE_ACCOUNT') ||
  Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') ||
  '';
const PUSH_WEBHOOK_SECRET = Deno.env.get('PUSH_WEBHOOK_SECRET') || '';

const NOTIFY_RADIUS_KM = 30;
const FCM_CHANNEL_ID = 'ride-updates';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

let cachedToken: { accessToken: string; expiresAt: number; email: string } | null = null;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function readServiceAccount(): ServiceAccount {
  if (!FIREBASE_SERVICE_ACCOUNT_JSON.trim()) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT secret is not configured.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch {
    // Allow base64-encoded JSON as well.
    const decoded = atob(FIREBASE_SERVICE_ACCOUNT_JSON.trim());
    parsed = JSON.parse(decoded);
  }
  const account = parsed as Partial<ServiceAccount>;
  if (!account.project_id || !account.client_email || !account.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email or private_key.');
  }
  return {
    project_id: account.project_id,
    client_email: account.client_email,
    private_key: account.private_key,
    token_uri: account.token_uri,
  };
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getFcmAccessToken(account: ServiceAccount): Promise<string> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (
    cachedToken &&
    cachedToken.email === account.client_email &&
    cachedToken.expiresAt > nowSeconds + 60
  ) {
    return cachedToken.accessToken;
  }

  const tokenUri = account.token_uri || 'https://oauth2.googleapis.com/token';
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: account.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: tokenUri,
        iat: nowSeconds,
        exp: nowSeconds + 3600,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(account.private_key.replace(/\\n/g, '\n')),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(unsigned),
  );
  const assertion = `${unsigned}.${base64Url(new Uint8Array(signature))}`;

  const response = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error(
      `FCM OAuth token request failed (${response.status}): ${payload.error_description || payload.error || 'unknown error'}`,
    );
  }
  cachedToken = {
    accessToken: payload.access_token,
    expiresAt: nowSeconds + Number(payload.expires_in || 3600),
    email: account.client_email,
  };
  return cachedToken.accessToken;
}

function restHeaders(): Record<string, string> {
  return {
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
  };
}

async function restGet<T>(pathAndQuery: string): Promise<T[]> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    headers: restHeaders(),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Supabase REST GET failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return (await response.json()) as T[];
}

async function restDelete(pathAndQuery: string): Promise<void> {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
      method: 'DELETE',
      headers: restHeaders(),
    });
  } catch {
    // Stale token cleanup is best-effort.
  }
}

async function tokensForUser(userId: string): Promise<DeviceToken[]> {
  if (!userId) return [];
  const query = `device_tokens?select=user_id,token,platform&user_id=eq.${encodeURIComponent(userId)}&platform=eq.android`;
  return await restGet<DeviceToken>(query);
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function onlineDriverTokensNear(ride: RideRecord): Promise<DeviceToken[]> {
  const pickupLat = Number(ride.pickup_lat);
  const pickupLng = Number(ride.pickup_lng);
  if (!Number.isFinite(pickupLat) || !Number.isFinite(pickupLng)) return [];

  const drivers = await restGet<{ user_id: string; is_online: boolean }>(
    'driver_profiles?select=user_id,is_online&is_online=eq.true&limit=500',
  );
  const onlineIds = drivers.map(driver => driver.user_id).filter(Boolean);
  if (!onlineIds.length) return [];

  const inFilter = onlineIds.map(id => encodeURIComponent(id)).join(',');
  const liveRows = await restGet<{ driver_id: string; lat: number; lng: number }>(
    `drivers_live?select=driver_id,lat,lng&driver_id=in.(${inFilter})&limit=500`,
  );
  const liveById = new Map(liveRows.map(row => [row.driver_id, row]));
  const nearbyIds = onlineIds.filter(id => {
    const live = liveById.get(id);
    if (!live) return false;
    const lat = Number(live.lat);
    const lng = Number(live.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (lat === 0 && lng === 0) return false;
    return haversineKm(pickupLat, pickupLng, lat, lng) <= NOTIFY_RADIUS_KM;
  });
  if (!nearbyIds.length) return [];

  const tokenFilter = nearbyIds.map(id => encodeURIComponent(id)).join(',');
  return await restGet<DeviceToken>(
    `device_tokens?select=user_id,token,platform&user_id=in.(${tokenFilter})&platform=eq.android&limit=1000`,
  );
}

type PushMessage = {
  title: string;
  body: string;
  rideId?: string;
  offerId?: string;
  role: 'customer' | 'driver';
  target: 'ride' | 'chat' | 'offer' | 'requests';
  kind: string;
};

function formatPkr(value: number | string | null | undefined): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '';
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(/\.?0+$/, '');
}

async function sendFcmToTokens(
  account: ServiceAccount,
  accessToken: string,
  tokens: DeviceToken[],
  message: PushMessage,
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  const uniqueTokens = Array.from(new Set(tokens.map(row => row.token).filter(Boolean)));
  const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;

  await Promise.all(
    uniqueTokens.map(async token => {
      const body = {
        message: {
          token,
          notification: { title: message.title, body: message.body },
          data: {
            ...(message.rideId ? { rideId: String(message.rideId) } : {}),
            ...(message.offerId ? { offerId: String(message.offerId) } : {}),
            role: message.role,
            target: message.target,
            kind: message.kind,
          },
          android: {
            priority: 'HIGH',
            notification: {
              channel_id: FCM_CHANNEL_ID,
              sound: 'default',
            },
          },
        },
      };
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        if (response.ok) {
          sent += 1;
          return;
        }
        failed += 1;
        const detail = await response.text().catch(() => '');
        if (
          response.status === 404 ||
          detail.includes('UNREGISTERED') ||
          detail.includes('NOT_FOUND')
        ) {
          await restDelete(`device_tokens?token=eq.${encodeURIComponent(token)}`);
        }
      } catch {
        failed += 1;
      }
    }),
  );

  return { sent, failed };
}

async function driverDisplayName(driverId: string | null): Promise<string> {
  if (!driverId) return 'Your driver';
  try {
    const rows = await restGet<{ full_name: string | null }>(
      `profiles?select=full_name&id=eq.${encodeURIComponent(driverId)}&limit=1`,
    );
    return rows[0]?.full_name?.trim() || 'Your driver';
  } catch {
    return 'Your driver';
  }
}

function shortArea(city: string | null, address: string | null): string {
  const cleanCity = (city || '').trim();
  const first = (address || '').split(',')[0]?.trim() || '';
  if (cleanCity && first && cleanCity.toLowerCase() !== first.toLowerCase()) {
    return `${cleanCity}, ${first}`;
  }
  return cleanCity || first || 'nearby pickup';
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  if (!PUSH_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'PUSH_WEBHOOK_SECRET is not configured.' }, 500);
  }
  let providedSecret = request.headers.get('x-webhook-secret') || '';
  if (!providedSecret) {
    try {
      providedSecret = new URL(request.url).searchParams.get('secret') || '';
    } catch {
      providedSecret = '';
    }
  }
  if (providedSecret !== PUSH_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'Unauthorized webhook request.' }, 401);
  }
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Missing Supabase service-role environment.' }, 500);
  }

  let body: WebhookBody;
  try {
    body = (await request.json()) as WebhookBody;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
  }
  const table = body.table;
  if ((table !== 'rides' && table !== 'ride_offers') || !body.record?.id) {
    return jsonResponse({ skipped: true, reason: 'Not a rides/ride_offers webhook payload.' });
  }

  let account: ServiceAccount;
  try {
    account = readServiceAccount();
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Firebase config error' }, 500);
  }

  const messages: Array<{ tokens: DeviceToken[]; message: PushMessage }> = [];

  if (table === 'ride_offers') {
    const offer = body.record as OfferRecord;
    const oldOffer = body.old_record as OfferRecord | undefined;
    const rate = Number(offer.current_rate);
    const unchangedProposal =
      body.type === 'UPDATE' &&
      oldOffer?.status === 'proposed' &&
      oldOffer?.proposed_by === offer.proposed_by &&
      Number(oldOffer?.current_rate) === rate;
    if (
      (body.type === 'INSERT' || body.type === 'UPDATE') &&
      offer.status === 'proposed' &&
      offer.proposed_by &&
      Number.isFinite(rate) &&
      rate > 0 &&
      !unchangedProposal
    ) {
      const recipientId =
        offer.proposed_by === offer.customer_id ? offer.driver_id : offer.customer_id;
      const role: 'customer' | 'driver' =
        recipientId === offer.customer_id ? 'customer' : 'driver';
      if (recipientId) {
        const tokens = await tokensForUser(recipientId);
        if (tokens.length) {
          messages.push({
            tokens,
            message: {
              title: `New fare offer: PKR ${formatPkr(rate)}`,
              body: 'Tap to accept, reject or counter within 60 seconds.',
              rideId: offer.ride_id,
              offerId: offer.id,
              role,
              target: 'offer',
              kind: 'deal_offer',
            },
          });
        }
      }
    }
  } else {
    const ride = body.record as RideRecord;
    const oldRide = body.old_record as RideRecord | undefined;

    if (body.type === 'INSERT' && ride.status === 'pending') {
      const tokens = await onlineDriverTokensNear(ride);
      if (tokens.length) {
        const area = shortArea(ride.pickup_city, ride.pickup_address);
        messages.push({
          tokens,
          message: {
            title: 'New ride request nearby',
            body: `Pickup: ${area}. Open Dera Ride to chat and agree a fare.`,
            rideId: ride.id,
            role: 'driver',
            target: 'requests',
            kind: 'new_ride',
          },
        });
      }
    } else if (body.type === 'UPDATE' && oldRide && oldRide.status !== ride.status) {
      let customerMessage: Omit<PushMessage, 'rideId' | 'role' | 'target'> | null = null;
      const fareNumber = Number(ride.agreed_fare);
      const hasFare = ride.agreed_fare !== null && ride.agreed_fare !== undefined && Number.isFinite(fareNumber) && fareNumber > 0;
      const fareText = hasFare ? formatPkr(fareNumber) : '';
      if (ride.status === 'accepted') {
        const name = await driverDisplayName(ride.driver_id);
        customerMessage = hasFare
          ? {
              title: `Driver accepted PKR ${fareText}`,
              body: 'Agreed fare locked. Contact and live location are unlocked in Dera Ride.',
              kind: 'accepted',
            }
          : {
              title: 'Driver accepted your ride',
              body: `${name} is heading to your pickup point. Track the ride in Dera Ride.`,
              kind: 'accepted',
            };
      } else if (ride.status === 'arrived') {
        customerMessage = {
          title: 'Driver has arrived',
          body: 'Your driver is at pickup. Share your 4-digit start OTP before starting the ride.',
          kind: 'arrived',
        };
      } else if (ride.status === 'in_progress') {
        customerMessage = {
          title: 'Ride started',
          body: 'Your ride has started. Track your trip in Dera Ride.',
          kind: 'in_progress',
        };
      } else if (ride.status === 'completed') {
        customerMessage = {
          title: 'Ride completed',
          body: 'Thanks for riding with Dera Ride. Please rate your driver.',
          kind: 'completed',
        };
      }
      if (customerMessage && ride.customer_id) {
        const tokens = await tokensForUser(ride.customer_id);
        if (tokens.length) {
          messages.push({
            tokens,
            message: {
              ...customerMessage,
              rideId: ride.id,
              role: 'customer',
              target: 'ride',
            },
          });
        }
      }
      if (ride.status === 'accepted' && hasFare && ride.driver_id) {
        const tokens = await tokensForUser(ride.driver_id);
        if (tokens.length) {
          messages.push({
            tokens,
            message: {
              title: 'Booked! / Ride Confirmed',
              body: `Agreed Fare: PKR ${fareText}`,
              rideId: ride.id,
              role: 'driver',
              target: 'ride',
              kind: 'accepted',
            },
          });
        }
      }
    }
  }

  if (!messages.length) {
    return jsonResponse({ ok: true, sent: 0, failed: 0, messages: 0 });
  }

  let accessToken: string;
  try {
    accessToken = await getFcmAccessToken(account);
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'FCM auth error' }, 502);
  }

  let sent = 0;
  let failed = 0;
  for (const item of messages) {
    const result = await sendFcmToTokens(account, accessToken, item.tokens, item.message);
    sent += result.sent;
    failed += result.failed;
  }
  return jsonResponse({ ok: true, sent, failed, messages: messages.length });
});
