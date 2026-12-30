export type NotificationSettings = {
  pushNotifications: boolean;
  newTechniques: boolean;
  assessmentReminders: boolean;
  chatResponses: boolean;
  newsletterUpdates: boolean;
  systemAnnouncements: boolean;
};

type ServerNotificationPreferences = Partial<{
  push_enabled: boolean;
  new_techniques_enabled: boolean;
  missed_checkin_enabled: boolean;
  chat_responses_enabled: boolean;
  newsletter_updates_enabled: boolean;
  system_announcements_enabled: boolean;
  email_frequency: string;
  missed_checkin_inactivity_hours: number;
}>;

export const defaultSettings: NotificationSettings = {
  pushNotifications: true,
  newTechniques: true,
  assessmentReminders: true,
  chatResponses: false,
  newsletterUpdates: true,
  systemAnnouncements: true,
};

export const mapServerPreferencesToClient = (preferences: ServerNotificationPreferences | null | undefined) => ({
  notifications: {
    pushNotifications: preferences?.push_enabled ?? defaultSettings.pushNotifications,
    newTechniques: preferences?.new_techniques_enabled ?? defaultSettings.newTechniques,
    assessmentReminders: preferences?.missed_checkin_enabled ?? defaultSettings.assessmentReminders,
    chatResponses: preferences?.chat_responses_enabled ?? defaultSettings.chatResponses,
    newsletterUpdates: preferences?.newsletter_updates_enabled ?? defaultSettings.newsletterUpdates,
    systemAnnouncements: preferences?.system_announcements_enabled ?? defaultSettings.systemAnnouncements,
  },
  emailFrequency: preferences?.email_frequency ?? 'realtime',
  missedCheckInInactivityHours: preferences?.missed_checkin_inactivity_hours ?? 24,
});

export const mapClientPreferencesToServer = (
  notifications: NotificationSettings,
  emailFrequency: string,
  missedCheckInInactivityHours: number,
) => ({
  push_enabled: notifications.pushNotifications,
  new_techniques_enabled: notifications.newTechniques,
  missed_checkin_enabled: notifications.assessmentReminders,
  chat_responses_enabled: notifications.chatResponses,
  newsletter_updates_enabled: notifications.newsletterUpdates,
  system_announcements_enabled: notifications.systemAnnouncements,
  email_frequency: emailFrequency,
  missed_checkin_inactivity_hours: missedCheckInInactivityHours,
  reminder_cooldown_hours: missedCheckInInactivityHours,
});
