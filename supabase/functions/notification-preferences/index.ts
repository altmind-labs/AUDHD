import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(supabaseUrl, serviceRoleKey);

const defaultPreferences = {
  push_enabled: true,
  missed_checkin_enabled: true,
  new_techniques_enabled: true,
  chat_responses_enabled: false,
  newsletter_updates_enabled: true,
  system_announcements_enabled: true,
  email_frequency: "realtime",
  missed_checkin_inactivity_hours: 24,
  reminder_cooldown_hours: 24,
};

const getUserId = async (req: Request) => {
  const authHeader = req.headers.get("Authorization");
  const accessToken = authHeader?.replace("Bearer ", "");

  if (!accessToken) {
    throw new Error("Missing authorization header");
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);

  if (error || !user) {
    throw new Error("Invalid user session");
  }

  return user.id;
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    if (!["GET", "POST"].includes(req.method)) {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const userId = await getUserId(req);

    if (req.method === "GET") {
      const { data, error } = await supabase
        .from("user_notification_preferences")
        .upsert({ user_id: userId }, { onConflict: "user_id" })
        .select("*")
        .single();

      if (error) {
        throw new Error(`Failed to load preferences: ${error.message}`);
      }

      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const body = await req.json();
    const updates = {
      user_id: userId,
      push_enabled: body.push_enabled ?? defaultPreferences.push_enabled,
      missed_checkin_enabled: body.missed_checkin_enabled ?? defaultPreferences.missed_checkin_enabled,
      new_techniques_enabled: body.new_techniques_enabled ?? defaultPreferences.new_techniques_enabled,
      chat_responses_enabled: body.chat_responses_enabled ?? defaultPreferences.chat_responses_enabled,
      newsletter_updates_enabled: body.newsletter_updates_enabled ?? defaultPreferences.newsletter_updates_enabled,
      system_announcements_enabled: body.system_announcements_enabled ?? defaultPreferences.system_announcements_enabled,
      email_frequency: body.email_frequency ?? defaultPreferences.email_frequency,
      missed_checkin_inactivity_hours:
        body.missed_checkin_inactivity_hours ?? defaultPreferences.missed_checkin_inactivity_hours,
      reminder_cooldown_hours: body.reminder_cooldown_hours ?? defaultPreferences.reminder_cooldown_hours,
    };

    const { data, error } = await supabase
      .from("user_notification_preferences")
      .upsert(updates, { onConflict: "user_id" })
      .select("*")
      .single();

    if (error) {
      throw new Error(`Failed to save preferences: ${error.message}`);
    }

    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unexpected error" }),
      {
        status: 401,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      },
    );
  }
});
