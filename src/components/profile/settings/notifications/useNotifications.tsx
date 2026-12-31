import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import {
  defaultSettings,
  mapClientPreferencesToServer,
  mapServerPreferencesToClient,
  type NotificationSettings,
} from './notificationPreferenceMapper';

export const useNotifications = () => {
  const { user } = useAuth();
  const { toast } = useToast();

  const [notifications, setNotifications] = useState<NotificationSettings>(defaultSettings);
  const [emailFrequency, setEmailFrequency] = useState('realtime');
  const [missedCheckInInactivityHours, setMissedCheckInInactivityHours] = useState(24);

  const preferencesQuery = useQuery({
    queryKey: ['notificationPreferences', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('notification-preferences', {
        method: 'GET',
      });

      if (error) {
        throw new Error(error.message);
      }

      return data;
    },
  });

  useEffect(() => {
    if (!preferencesQuery.data) {
      return;
    }

    const mapped = mapServerPreferencesToClient(preferencesQuery.data);
    setNotifications(mapped.notifications);
    setEmailFrequency(mapped.emailFrequency);
    setMissedCheckInInactivityHours(mapped.missedCheckInInactivityHours);
  }, [preferencesQuery.data]);

  const updateNotificationsMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('notification-preferences', {
        body: mapClientPreferencesToServer(
          notifications,
          emailFrequency,
          missedCheckInInactivityHours,
        ),
      });

      if (error) {
        throw new Error(error.message);
      }

      return data;
    },
    onSuccess: (data) => {
      const mapped = mapServerPreferencesToClient(data);
      setNotifications(mapped.notifications);
      setEmailFrequency(mapped.emailFrequency);
      setMissedCheckInInactivityHours(mapped.missedCheckInInactivityHours);

      toast({
        title: 'Notification Preferences Updated',
        description: 'Your notification settings have been saved successfully.',
      });
    },
    onError: (error) => {
      console.error('Error updating notification settings:', error);
      toast({
        title: 'Update Failed',
        description: 'There was an error saving your notification preferences. Please try again.',
        variant: 'destructive',
      });
    },
  });

  const handleToggle = (setting: keyof NotificationSettings) => {
    setNotifications((prev) => ({
      ...prev,
      [setting]: !prev[setting],
    }));
  };

  const handleSaveSettings = () => {
    if (!user) {
      toast({
        title: 'Sign in required',
        description: 'Please sign in to save notification preferences.',
        variant: 'destructive',
      });
      return;
    }

    updateNotificationsMutation.mutate();
  };

  return {
    notifications,
    emailFrequency,
    setEmailFrequency,
    missedCheckInInactivityHours,
    setMissedCheckInInactivityHours,
    handleToggle,
    handleSaveSettings,
    isPending: updateNotificationsMutation.isPending || preferencesQuery.isLoading,
  };
};
