import {
  defaultSettings,
  mapClientPreferencesToServer,
  mapServerPreferencesToClient,
} from './notificationPreferenceMapper';

describe('notificationPreferenceMapper', () => {
  it('maps server preferences to client state with defaults', () => {
    const mapped = mapServerPreferencesToClient({
      push_enabled: false,
      email_frequency: 'weekly',
      missed_checkin_inactivity_hours: 72,
    });

    expect(mapped.notifications.pushNotifications).toBe(false);
    expect(mapped.notifications.newTechniques).toBe(defaultSettings.newTechniques);
    expect(mapped.emailFrequency).toBe('weekly');
    expect(mapped.missedCheckInInactivityHours).toBe(72);
  });

  it('maps client preferences to server payload', () => {
    const payload = mapClientPreferencesToServer(
      {
        pushNotifications: true,
        newTechniques: false,
        assessmentReminders: true,
        chatResponses: false,
        newsletterUpdates: true,
        systemAnnouncements: false,
      },
      'daily',
      48,
    );

    expect(payload).toEqual({
      push_enabled: true,
      new_techniques_enabled: false,
      missed_checkin_enabled: true,
      chat_responses_enabled: false,
      newsletter_updates_enabled: true,
      system_announcements_enabled: false,
      email_frequency: 'daily',
      missed_checkin_inactivity_hours: 48,
      reminder_cooldown_hours: 48,
    });
  });
});
