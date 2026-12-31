/*
  # Missed check-in push notification pipeline

  1. New tables
    - user_notification_preferences: per-user reminder controls
    - user_push_tokens: secure storage for device push tokens
    - notification_jobs: reusable notification dispatch queue
    - notification_delivery_attempts: delivery audit trail

  2. Scheduling
    - enqueue_missed_checkin_reminders(): queues missed-check-in reminders based on inactivity threshold
    - pg_cron job to run enqueue check every hour

  3. Security
    - RLS on user-owned preference/token tables
    - queue/audit tables RLS enabled without user policies (service-role only)
*/

-- Keep updated_at timestamps consistent
CREATE OR REPLACE FUNCTION public.set_updated_at_timestamp()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.user_notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  push_enabled boolean NOT NULL DEFAULT true,
  missed_checkin_enabled boolean NOT NULL DEFAULT true,
  new_techniques_enabled boolean NOT NULL DEFAULT true,
  chat_responses_enabled boolean NOT NULL DEFAULT false,
  newsletter_updates_enabled boolean NOT NULL DEFAULT true,
  system_announcements_enabled boolean NOT NULL DEFAULT true,
  email_frequency text NOT NULL DEFAULT 'realtime' CHECK (email_frequency IN ('realtime', 'daily', 'weekly', 'none')),
  missed_checkin_inactivity_hours integer NOT NULL DEFAULT 24 CHECK (missed_checkin_inactivity_hours BETWEEN 6 AND 168),
  reminder_cooldown_hours integer NOT NULL DEFAULT 24 CHECK (reminder_cooldown_hours BETWEEN 6 AND 168),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_notification_preferences ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_notification_preferences'
      AND policyname = 'Users can view own notification preferences'
  ) THEN
    CREATE POLICY "Users can view own notification preferences"
    ON public.user_notification_preferences
    FOR SELECT
    USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_notification_preferences'
      AND policyname = 'Users can insert own notification preferences'
  ) THEN
    CREATE POLICY "Users can insert own notification preferences"
    ON public.user_notification_preferences
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_notification_preferences'
      AND policyname = 'Users can update own notification preferences'
  ) THEN
    CREATE POLICY "Users can update own notification preferences"
    ON public.user_notification_preferences
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
  END IF;
END
$$;

DROP TRIGGER IF EXISTS user_notification_preferences_set_updated_at ON public.user_notification_preferences;
CREATE TRIGGER user_notification_preferences_set_updated_at
BEFORE UPDATE ON public.user_notification_preferences
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at_timestamp();

CREATE TABLE IF NOT EXISTS public.user_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_token text NOT NULL,
  platform text NOT NULL DEFAULT 'unknown' CHECK (platform IN ('ios', 'android', 'web', 'unknown')),
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_token)
);

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_active
ON public.user_push_tokens (user_id, is_active);

ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_push_tokens'
      AND policyname = 'Users can view own push tokens'
  ) THEN
    CREATE POLICY "Users can view own push tokens"
    ON public.user_push_tokens
    FOR SELECT
    USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_push_tokens'
      AND policyname = 'Users can insert own push tokens'
  ) THEN
    CREATE POLICY "Users can insert own push tokens"
    ON public.user_push_tokens
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_push_tokens'
      AND policyname = 'Users can update own push tokens'
  ) THEN
    CREATE POLICY "Users can update own push tokens"
    ON public.user_push_tokens
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
  END IF;
END
$$;

DROP TRIGGER IF EXISTS user_push_tokens_set_updated_at ON public.user_push_tokens;
CREATE TRIGGER user_push_tokens_set_updated_at
BEFORE UPDATE ON public.user_push_tokens
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at_timestamp();

CREATE TABLE IF NOT EXISTS public.notification_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  notification_type text NOT NULL,
  channel text NOT NULL DEFAULT 'push',
  title text NOT NULL,
  body text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  last_attempt_at timestamptz,
  sent_at timestamptz,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_jobs_status_schedule
ON public.notification_jobs (status, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_notification_jobs_user_created
ON public.notification_jobs (user_id, created_at DESC);

ALTER TABLE public.notification_jobs ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS notification_jobs_set_updated_at ON public.notification_jobs;
CREATE TRIGGER notification_jobs_set_updated_at
BEFORE UPDATE ON public.notification_jobs
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at_timestamp();

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_job_id uuid NOT NULL REFERENCES public.notification_jobs(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_response jsonb,
  success boolean NOT NULL,
  error_message text,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_delivery_attempts_job
ON public.notification_delivery_attempts (notification_job_id, attempted_at DESC);

ALTER TABLE public.notification_delivery_attempts ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.queue_notification(
  p_user_id uuid,
  p_notification_type text,
  p_title text,
  p_body text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_scheduled_for timestamptz DEFAULT now(),
  p_channel text DEFAULT 'push'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job_id uuid;
BEGIN
  INSERT INTO public.notification_jobs (
    user_id,
    notification_type,
    channel,
    title,
    body,
    payload,
    scheduled_for
  ) VALUES (
    p_user_id,
    p_notification_type,
    p_channel,
    p_title,
    p_body,
    COALESCE(p_payload, '{}'::jsonb),
    COALESCE(p_scheduled_for, now())
  )
  RETURNING id INTO v_job_id;

  RETURN v_job_id;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_notification(uuid, text, text, text, jsonb, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_notification(uuid, text, text, text, jsonb, timestamptz, text) TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_missed_checkin_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_created_count integer := 0;
BEGIN
  WITH latest_assessment AS (
    SELECT
      ar.user_id,
      max(ar.completed_at) AS last_completed_at
    FROM public.assessment_results ar
    GROUP BY ar.user_id
  ),
  candidates AS (
    SELECT
      p.id AS user_id,
      p.created_at AS user_created_at,
      COALESCE(pref.push_enabled, true) AS push_enabled,
      COALESCE(pref.missed_checkin_enabled, true) AS missed_checkin_enabled,
      COALESCE(pref.missed_checkin_inactivity_hours, 24) AS inactivity_hours,
      COALESCE(pref.reminder_cooldown_hours, 24) AS cooldown_hours,
      la.last_completed_at
    FROM public.profiles p
    LEFT JOIN public.user_notification_preferences pref
      ON pref.user_id = p.id
    LEFT JOIN latest_assessment la
      ON la.user_id = p.id
  ),
  eligible AS (
    SELECT c.*
    FROM candidates c
    WHERE c.push_enabled
      AND c.missed_checkin_enabled
      AND EXISTS (
        SELECT 1
        FROM public.user_push_tokens t
        WHERE t.user_id = c.user_id
          AND t.is_active = true
      )
      AND COALESCE(c.last_completed_at, c.user_created_at) <= now() - make_interval(hours => c.inactivity_hours)
      AND NOT EXISTS (
        SELECT 1
        FROM public.notification_jobs nj
        WHERE nj.user_id = c.user_id
          AND nj.notification_type = 'missed_checkin'
          AND nj.status IN ('pending', 'processing', 'sent', 'failed')
          AND COALESCE(nj.last_attempt_at, nj.created_at) >= now() - make_interval(hours => c.cooldown_hours)
      )
  ),
  inserted AS (
    INSERT INTO public.notification_jobs (
      user_id,
      notification_type,
      channel,
      title,
      body,
      payload,
      scheduled_for
    )
    SELECT
      e.user_id,
      'missed_checkin',
      'push',
      'Time for your check-in',
      'You have missed your check-in. Open AUDHD to log how you are doing today.',
      jsonb_build_object(
        'kind', 'missed_checkin',
        'inactivity_hours', e.inactivity_hours,
        'last_check_in_at', e.last_completed_at
      ),
      now()
    FROM eligible e
    RETURNING id
  )
  SELECT count(*) INTO v_created_count FROM inserted;

  RETURN v_created_count;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_missed_checkin_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_missed_checkin_reminders() TO service_role;

CREATE OR REPLACE FUNCTION public.invoke_notification_queue_processor()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_functions_url text := current_setting('app.settings.supabase_functions_url', true);
  v_scheduler_secret text := current_setting('app.settings.notification_queue_scheduler_secret', true);
  v_request_id bigint;
BEGIN
  IF v_functions_url IS NULL OR btrim(v_functions_url) = '' THEN
    RAISE EXCEPTION 'Missing app.settings.supabase_functions_url setting';
  END IF;

  IF v_scheduler_secret IS NULL OR btrim(v_scheduler_secret) = '' THEN
    RAISE EXCEPTION 'Missing app.settings.notification_queue_scheduler_secret setting';
  END IF;

  EXECUTE
    'SELECT net.http_post(url := $1, headers := $2, body := $3)'
  INTO v_request_id
  USING
    format('%s/process-notification-queue', rtrim(v_functions_url, '/')),
    jsonb_build_object(
      'Content-Type', 'application/json',
      'x-scheduler-secret', v_scheduler_secret
    ),
    '{}'::jsonb;

  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_notification_queue_processor() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoke_notification_queue_processor() TO service_role;

-- Ensure users have a preferences row shortly after profile creation
CREATE OR REPLACE FUNCTION public.ensure_user_notification_preferences()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_notification_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_create_notification_preferences ON public.profiles;
CREATE TRIGGER profiles_create_notification_preferences
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.ensure_user_notification_preferences();

INSERT INTO public.user_notification_preferences (user_id)
SELECT p.id
FROM public.profiles p
LEFT JOIN public.user_notification_preferences pref ON pref.user_id = p.id
WHERE pref.user_id IS NULL;

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE 'pg_cron extension unavailable: %', SQLERRM;
  END;

  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_net;
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE 'pg_net extension unavailable: %', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'enqueue-missed-checkin-reminders-hourly') THEN
      PERFORM cron.unschedule((SELECT jobid FROM cron.job WHERE jobname = 'enqueue-missed-checkin-reminders-hourly' LIMIT 1));
    END IF;

    PERFORM cron.schedule(
      'enqueue-missed-checkin-reminders-hourly',
      '10 * * * *',
      $$SELECT public.enqueue_missed_checkin_reminders();$$
    );

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
      IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-notification-queue-every-5-minutes') THEN
        PERFORM cron.unschedule((SELECT jobid FROM cron.job WHERE jobname = 'process-notification-queue-every-5-minutes' LIMIT 1));
      END IF;

      PERFORM cron.schedule(
        'process-notification-queue-every-5-minutes',
        '*/5 * * * *',
        $$SELECT public.invoke_notification_queue_processor();$$
      );
    END IF;
  END IF;
END;
$$;
