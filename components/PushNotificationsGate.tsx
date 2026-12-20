import { useEffect, useRef, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { configureNotifications } from '@/lib/notify';
import {
  pushRouteHref,
  routeFromPushData,
  syncPushRegistration,
} from '@/lib/push';
import { useAuthStore } from '@/store/authStore';

/**
 * Root gate: configures the foreground notification handler, registers the
 * device FCM token for the signed-in user, and deep-links tapped pushes into
 * the relevant ride screen.
 */
export function PushNotificationsGate() {
  const userId = useAuthStore(s => s.session?.user?.id ?? null);
  const [pendingRoute, setPendingRoute] = useState<string | null>(null);
  const handledResponses = useRef(new Set<string>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    configureNotifications();

    function consumeResponse(response: Notifications.NotificationResponse | null) {
      if (!response) return;
      const identifier = response.notification.request.identifier;
      if (identifier && handledResponses.current.has(identifier)) return;
      if (identifier) handledResponses.current.add(identifier);
      const data = response.notification.request.content.data;
      const route = routeFromPushData(data);
      if (route && mounted.current) setPendingRoute(route);
    }

    const subscription = Notifications.addNotificationResponseReceivedListener(consumeResponse);
    void Notifications.getLastNotificationResponseAsync()
      .then(response => {
        consumeResponse(response);
        if (response) void Notifications.clearLastNotificationResponseAsync().catch(() => {});
      })
      .catch(() => {});

    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void syncPushRegistration(userId)
      .then(result => {
        if (!active) return;
        if (!result.ok && result.status !== 'disabled') {
          // Silent on login: the Profile toggle shows setup/permission details
          // on demand and in-app alerts keep working regardless.
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!pendingRoute || !userId) return;
    const timer = setTimeout(() => {
      const route = pendingRoute;
      setPendingRoute(null);
      try {
        router.push(pushRouteHref(route));
      } catch {
        // Router not ready yet; the user can open the ride from the app.
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [pendingRoute, userId]);

  return null;
}
