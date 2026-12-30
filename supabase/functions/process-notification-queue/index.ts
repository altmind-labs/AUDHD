import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const pushProviderUrl = Deno.env.get("PUSH_PROVIDER_URL") ?? "";
const pushProviderApiKey = Deno.env.get("PUSH_PROVIDER_API_KEY") ?? "";
const providerName = Deno.env.get("PUSH_PROVIDER_NAME") ?? "custom";
const batchSize = Number(Deno.env.get("NOTIFICATION_BATCH_SIZE") ?? "50");

const supabase = createClient(supabaseUrl, serviceRoleKey);

type NotificationJob = {
  id: string;
  user_id: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  max_attempts: number;
};

const parseResponse = async (response: Response) => {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    return await response.json();
  }

  return { text: await response.text() };
};

const sendPush = async (
  token: string,
  title: string,
  body: string,
  payload: Record<string, unknown>,
) => {
  if (!pushProviderUrl) {
    throw new Error("PUSH_PROVIDER_URL is not configured");
  }

  const response = await fetch(pushProviderUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(pushProviderApiKey ? { "X-Api-Key": pushProviderApiKey } : {}),
    },
    body: JSON.stringify({
      token,
      title,
      body,
      data: payload,
    }),
  });

  const parsed = await parseResponse(response);

  if (!response.ok) {
    throw new Error(`Push provider error (${response.status}): ${JSON.stringify(parsed)}`);
  }

  return parsed;
};

const updateJobStatus = async (jobId: string, values: Record<string, unknown>) => {
  const { error } = await supabase
    .from("notification_jobs")
    .update(values)
    .eq("id", jobId);

  if (error) {
    throw new Error(`Failed to update notification job ${jobId}: ${error.message}`);
  }
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (!["POST", "GET"].includes(req.method)) {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  try {
    const { data: jobs, error: jobsError } = await supabase
      .from("notification_jobs")
      .select("id, user_id, title, body, payload, attempt_count, max_attempts")
      .eq("status", "pending")
      .lte("scheduled_for", new Date().toISOString())
      .order("scheduled_for", { ascending: true })
      .limit(batchSize);

    if (jobsError) {
      throw new Error(`Failed to load queued jobs: ${jobsError.message}`);
    }

    const summary = {
      queued: jobs?.length ?? 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    };

    for (const job of (jobs ?? []) as NotificationJob[]) {
      const { data: lockResult, error: lockError } = await supabase
        .from("notification_jobs")
        .update({ status: "processing", last_attempt_at: new Date().toISOString() })
        .eq("id", job.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();

      if (lockError) {
        throw new Error(`Failed to lock job ${job.id}: ${lockError.message}`);
      }

      if (!lockResult) {
        summary.skipped += 1;
        continue;
      }

      const { data: tokens, error: tokenError } = await supabase
        .from("user_push_tokens")
        .select("device_token")
        .eq("user_id", job.user_id)
        .eq("is_active", true);

      if (tokenError) {
        throw new Error(`Failed to load push tokens for user ${job.user_id}: ${tokenError.message}`);
      }

      if (!tokens || tokens.length === 0) {
        await updateJobStatus(job.id, {
          status: "cancelled",
          failure_reason: "No active device tokens",
        });
        summary.skipped += 1;
        continue;
      }

      const attemptCount = job.attempt_count + 1;

      try {
        const responses = [];

        for (const token of tokens) {
          const providerResponse = await sendPush(token.device_token, job.title, job.body, job.payload || {});
          responses.push(providerResponse);
        }

        await supabase
          .from("notification_delivery_attempts")
          .insert({
            notification_job_id: job.id,
            provider: providerName,
            provider_response: responses,
            success: true,
          });

        await updateJobStatus(job.id, {
          status: "sent",
          attempt_count: attemptCount,
          sent_at: new Date().toISOString(),
          failure_reason: null,
        });

        summary.sent += 1;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown push delivery error";

        await supabase
          .from("notification_delivery_attempts")
          .insert({
            notification_job_id: job.id,
            provider: providerName,
            provider_response: null,
            success: false,
            error_message: errorMessage,
          });

        const terminal = attemptCount >= job.max_attempts;

        await updateJobStatus(job.id, {
          status: terminal ? "failed" : "pending",
          attempt_count: attemptCount,
          failure_reason: errorMessage,
        });

        summary.failed += 1;
      }
    }

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (error) {
    console.error("Error in process-notification-queue:", error);

    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Unexpected error",
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      },
    );
  }
});
