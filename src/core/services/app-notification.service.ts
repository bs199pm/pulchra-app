import {Injectable, type Type} from '@angular/core';
import {toast} from '@spartan-ng/brain/sonner';

export type AppNotificationId = string | number;
export type AppNotificationLevel = 'success' | 'error' | 'info' | 'warning';

/** Notification content, with optional presentation details for the in-app channel. */
export interface AppNotification {
  message: string;
  level?: AppNotificationLevel;
  description?: string;
  important?: boolean;
  inApp?: {
    duration?: number;
    action?: {label: string; onClick: () => void};
    position?: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
    custom?: {
      component: Type<unknown>;
      inputs?: Record<string, unknown>;
    };
  };
}

/** The application entry point for notification delivery. Currently delivers in-app only. */
@Injectable({providedIn: 'root'})
export class AppNotificationService {
  sendAppNotification(notification: AppNotification): AppNotificationId {
    const {message, level = 'info', inApp, ...contentOptions} = notification;
    const {custom, ...presentationOptions} = inApp ?? {};
    const options = {...contentOptions, ...presentationOptions};
    if (custom) {
      return toast.custom(custom.component, {...options, componentProps: custom.inputs});
    }
    return toast[level](message, options);
  }

  /** Dismiss one in-app notification, or all in-app notifications when no ID is supplied. */
  dismissAppNotification(id?: AppNotificationId): void {
    toast.dismiss(id);
  }
}
