import { devLog } from './logger';
import * as Notifications from 'expo-notifications';

let configured = false;

/** Install the foreground handler once, as early as the app root mounts. */
export function configureNotifications() {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Best-effort local notification. In-app modals are the primary channel; this
 * only runs when the OS has already granted notification permission.
 */
export async function notifyLocal(title: string, body: string) {
  try {
    configureNotifications();
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: false },
      trigger: null,
    });
  } catch (error) {
    devLog('[ride-alerts] local notification failed', error);
  }
}
