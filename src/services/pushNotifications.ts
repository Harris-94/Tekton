import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from '../../lib/supabase'; // update if your supabase client lives elsewhere

let handlerConfigured = false;

function ensureNotificationHandler(): void {
  if (handlerConfigured || Platform.OS === 'web') {
    return;
  }

  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
    handlerConfigured = true;
  } catch (err) {
    console.warn('[push-debug] Failed to configure notification handler:', err);
  }
}

function getEasProjectId(): string | null {
  return (
    Constants?.expoConfig?.extra?.eas?.projectId ??
    Constants?.easConfig?.projectId ??
    null
  );
}

export async function registerPushTokenForUser(userId: string): Promise<string | null> {
  if (!userId || Platform.OS === 'web') {
    console.warn('[push-debug] skipped: missing userId or web platform', {
      hasUserId: Boolean(userId),
      platform: Platform.OS,
    });
    return null;
  }

  ensureNotificationHandler();

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('work-orders', {
        name: 'Work Order Assignments',
        importance: Notifications.AndroidImportance.MAX,
      });
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.warn('[push-debug] no-permission:', { existingStatus, finalStatus });
      return null;
    }

    const projectId = getEasProjectId();
    if (!projectId) {
      console.warn('[push-debug] no-projectId:', {
        expoConfigProjectId: Constants?.expoConfig?.extra?.eas?.projectId ?? null,
        easConfigProjectId: Constants?.easConfig?.projectId ?? null,
      });
      return null;
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!token) {
      console.warn('[push-debug] no-token: getExpoPushTokenAsync returned empty', { projectId });
      return null;
    }

    const { error } = await supabase.from('push_tokens').upsert(
      {
        token,
        user_id: userId,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'token' }
    );

    if (error) {
      console.warn('[push-debug] upsert-error:', {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
      });
      return null;
    }

    console.warn('[push-debug] registered ok:', { userId, platform: Platform.OS });
    return token;
  } catch (err) {
    console.warn('[push-debug] catch-error:', err);
    return null;
  }
}