import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { BellRing, Megaphone, Clock, MessageSquare, Smartphone } from 'lucide-react';
import NotificationToggleItem from './notifications/NotificationToggleItem';
import EmailFrequencySelector from './notifications/EmailFrequencySelector';
import NotificationsSaveButton from './notifications/NotificationsSaveButton';
import { useNotifications } from './notifications/useNotifications';
import { Label } from '@/components/ui/label';

const reminderTimingOptions = [
  { hours: 24, label: 'After 24 hours of inactivity' },
  { hours: 48, label: 'After 48 hours of inactivity' },
  { hours: 72, label: 'After 72 hours of inactivity' },
  { hours: 96, label: 'After 4 days of inactivity' },
];

const NotificationsSection = () => {
  const {
    notifications,
    emailFrequency,
    setEmailFrequency,
    missedCheckInInactivityHours,
    setMissedCheckInInactivityHours,
    handleToggle,
    handleSaveSettings,
    isPending,
  } = useNotifications();

  const notificationSettings = [
    {
      id: 'pushNotifications',
      title: 'Push Notifications',
      description: 'Allow reminders and updates on devices registered through the mobile app or another push-capable client',
      icon: <Smartphone className="h-5 w-5 text-muted-foreground" />,
    },
    {
      id: 'newTechniques',
      title: 'New Techniques',
      description: 'Get notified when new neurodivergent techniques are available',
      icon: <Megaphone className="h-5 w-5 text-muted-foreground" />,
    },
    {
      id: 'assessmentReminders',
      title: 'Missed Check-in Reminders',
      description: 'Receive a reminder if you miss your check-in based on your chosen timing',
      icon: <Clock className="h-5 w-5 text-muted-foreground" />,
    },
    {
      id: 'chatResponses',
      title: 'Chat Responses',
      description: 'Be notified when you receive responses in your chat conversations',
      icon: <MessageSquare className="h-5 w-5 text-muted-foreground" />,
    },
    {
      id: 'newsletterUpdates',
      title: 'Newsletter Updates',
      description: 'Receive our newsletter with the latest neurodiversity research',
      icon: <BellRing className="h-5 w-5 text-muted-foreground" />,
    },
    {
      id: 'systemAnnouncements',
      title: 'System Announcements',
      description: 'Important system updates and new features',
      icon: <Megaphone className="h-5 w-5 text-muted-foreground" />,
    },
  ];

  return (
    <div className="space-y-8">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Notification Preferences</CardTitle>
          <CardDescription>
            Manage how and when you receive notifications about your neurodivergent journey.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-6">
            {notificationSettings.map((setting) => (
              <NotificationToggleItem
                key={setting.id}
                id={setting.id}
                title={setting.title}
                description={setting.description}
                icon={setting.icon}
                checked={notifications[setting.id as keyof typeof notifications]}
                onCheckedChange={() => handleToggle(setting.id as keyof typeof notifications)}
              />
            ))}
          </div>
        </CardContent>
        <CardFooter className="flex justify-end border-t p-6">
          <NotificationsSaveButton onClick={handleSaveSettings} isPending={isPending} />
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Missed Check-in Reminder Timing</CardTitle>
          <CardDescription>
            Choose how long to wait before sending a reminder, so you can avoid notification fatigue.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <Label htmlFor="missed-checkin-timing">Reminder delay</Label>
            <select
              id="missed-checkin-timing"
              value={missedCheckInInactivityHours}
              onChange={(event) => setMissedCheckInInactivityHours(Number(event.target.value))}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {reminderTimingOptions.map((option) => (
                <option key={option.hours} value={option.hours}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </CardContent>
        <CardFooter className="flex justify-end border-t p-6">
          <NotificationsSaveButton onClick={handleSaveSettings} isPending={isPending} />
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Email Frequency</CardTitle>
          <CardDescription>Control how often you receive email notifications.</CardDescription>
        </CardHeader>
        <CardContent>
          <EmailFrequencySelector selectedFrequency={emailFrequency} onChange={setEmailFrequency} />
        </CardContent>
        <CardFooter className="flex justify-end border-t p-6">
          <NotificationsSaveButton onClick={handleSaveSettings} isPending={isPending} />
        </CardFooter>
      </Card>
    </div>
  );
};

export default NotificationsSection;
