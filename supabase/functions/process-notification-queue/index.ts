import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-scheduler-secret",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const pushProviderUrl = Deno.env.get("PUSH_PROVIDER_URL") ?? "";
const pushProviderApiKey = Deno.env.get("PUSH_PROVIDER_API_KEY") ?? "";
const providerName = Deno.env.get("PUSH_PROVIDER_NAME") ?? "custom";
const schedulerSecret = Deno.env.get("NOTIFICATION_QUEUE_SCHEDULER_SECRET") ?? "";
const batchSize = Number(Deno.env.get("NOTIFICATION_BATCH_SIZE") ?? "50");
const processingLeaseMinutes = Number(Deno.env.get("NOTIFICATION_PROCESSING_LEASE_MINUTES") ?? "15");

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

type PushToken = {
  device_token: string;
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

const unauthorizedResponse = () =>
  new Response(JSON.stringify({ error: "Unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const getSchedulerSecret = (req: Request) => {
  const secretHeader = req.headers.get("x-scheduler-secret");

  if (secretHeader && secretHeader.trim().length > 0) {
    return secretHeader;
  }

  const authHeader = req.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length);
  }

  return "";
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  if (!schedulerSecret) {
    return new Response(JSON.stringify({ error: "Scheduler secret is not configured" }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  if (getSchedulerSecret(req) !== schedulerSecret) {
    return unauthorizedResponse();
  }

  try {
    const leaseCutoff = new Date(Date.now() - processingLeaseMinutes * 60 * 1000).toISOString();

    const { data: reclaimedJobs, error: reclaimError } = await supabase
      .from("notification_jobs")
      .update({
        status: "pending",
        failure_reason: "Processing lease expired before completion",
      })
      .eq("status", "processing")
      .or(`last_attempt_at.lt.${leaseCutoff},last_attempt_at.is.null`)
      .select("id");

    if (reclaimError) {
      throw new Error(`Failed to reclaim stale processing jobs: ${reclaimError.message}`);
    }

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
      reclaimed: reclaimedJobs?.length ?? 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    };

    for (const job of (jobs ?? []) as NotificationJob[]) {
      const lockTimestamp = new Date().toISOString();
      const { data: lockResult, error: lockError } = await supabase
        .from("notification_jobs")
        .update({
          status: "processing",
          last_attempt_at: lockTimestamp,
          failure_reason: null,
        })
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

      const attemptCount = job.attempt_count + 1;

      try {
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

        const responses = [];

        for (const token of tokens as PushToken[]) {
          const providerResponse = await sendPush(token.device_token, job.title, job.body, job.payload || {});
          responses.push(providerResponse);
        }

        const { error: logSuccessError } = await supabase
          .from("notification_delivery_attempts")
          .insert({
            notification_job_id: job.id,
            provider: providerName,
            provider_response: responses,
            success: true,
          });

        if (logSuccessError) {
          throw new Error(`Failed to log successful delivery for job ${job.id}: ${logSuccessError.message}`);
        }

        await updateJobStatus(job.id, {
          status: "sent",
          attempt_count: attemptCount,
          sent_at: new Date().toISOString(),
          failure_reason: null,
        });

        summary.sent += 1;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown push delivery error";

        const { error: logError } = await supabase
          .from("notification_delivery_attempts")
          .insert({
            notification_job_id: job.id,
            provider: providerName,
            provider_response: null,
            success: false,
            error_message: errorMessage,
          });

        if (logError) {
          console.error(`Failed to log delivery attempt for job ${job.id}:`, logError);
        }

        const terminal = attemptCount >= job.max_attempts;

        await updateJobStatus(job.id, {
          status: terminal ? "failed" : "pending",
          attempt_count: attemptCount,
          failure_reason: errorMessage,
          last_attempt_at: new Date().toISOString(),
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
