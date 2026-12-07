import { NextRequest, NextResponse } from "next/server";
import { createClient as createServerSupabase } from "@/utils/supabase/server";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { recordInAppNotification, sendPushToUser } from "@/utils/expoPush";
import {
  isEmailDigestConfigured,
  sendApplicationStatusEmail,
} from "@/utils/emailDigest";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

// Strict limit to prevent Push/Email spam: max 5 test notifications per 5 minutes per user
const testPushLimiter = createUserRateLimiter(5, 5 * 60_000);

export async function POST(req: NextRequest) {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = testPushLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Please wait ${limit.retryAfterSec}s before sending another test notification.`,
        },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const channel =
      body?.channel === "email"
        ? "email"
        : body?.channel === "in_app"
          ? "in_app"
          : "push";

    if (channel === "email") {
      if (!isEmailDigestConfigured()) {
        return NextResponse.json(
          {
            success: false,
            reason: "resend_not_configured",
            error:
              "Email delivery is not configured yet. Add RESEND_API_KEY and EMAIL_FROM to your environment variables, restart the server, and try again.",
          },
          { status: 400 }
        );
      }

      if (!user.email) {
        return NextResponse.json(
          {
            success: false,
            error: "No email address is attached to your account.",
          },
          { status: 400 }
        );
      }

      const recipientName =
        (user.user_metadata as any)?.full_name ||
        (user.user_metadata as any)?.name ||
        null;

      const emailRes = await sendApplicationStatusEmail({
        to: user.email,
        recipientName,
        applicationId: "test-application",
        status: "submitted",
        roleTitle: "Sample Role (Test Email)",
        companyName: "JobVanta Verification",
        location: "Remote",
        applicationType: "automated",
        confirmationText:
          "Your Resend email setup is working! Whenever JobVanta starts, pauses for missing details, submits, or retries an application on your behalf, you'll receive an instant status email just like this one.",
      });

      if (!emailRes.sent) {
        return NextResponse.json(
          {
            success: false,
            error:
              emailRes.reason ||
              "Resend rejected the test email. Double-check your RESEND_API_KEY and verified EMAIL_FROM domain.",
            reason: emailRes.reason,
          },
          { status: 502 }
        );
      }

      return NextResponse.json({
        success: true,
        channel: "email",
        emailId: emailRes.emailId,
        sentTo: user.email,
        message: `Test application status email sent to ${user.email}! Check your inbox (and spam folder just in case).`,
      });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    const hasAdminClient = Boolean(supabaseUrl && serviceRoleKey);
    const adminClient = hasAdminClient
      ? createAdminSupabase(supabaseUrl, serviceRoleKey)
      : supabase;

    if (channel === "in_app") {
      if (!hasAdminClient) {
        return NextResponse.json(
          {
            success: false,
            reason: "service_role_not_configured",
            error:
              "Cloud in-app alert delivery is temporarily unavailable. Please try again shortly.",
          },
          { status: 503 }
        );
      }

      const inAppResult = await recordInAppNotification(adminClient, {
        userId: user.id,
        notificationType: "test",
        title: "JobVanta In-App Alerts Are Live",
        body: "Cloud-synced job matches, application updates, and interview reminders will appear right here in your Alerts Feed across Web and Mobile.",
        deepLink: "/dashboard/notifications",
        dedupeKey: null,
        data: {
          isTest: true,
        },
      });

      if (!inAppResult.recorded) {
        return NextResponse.json(
          {
            success: false,
            error: "Could not deliver test in-app alert right now. Please try again.",
          },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        channel: "in_app",
        notificationId: inAppResult.id ? `cloud_${inAppResult.id}` : undefined,
        message: "Test in-app alert delivered! Open the Alerts Feed tab to view it.",
      });
    }

    const result = await sendPushToUser(adminClient, {
      userId: user.id,
      notificationType: "test",
      title: "JobVanta Alerts Are Live",
      body: "You'll receive instant personalised job matches, application updates, and interview prep reminders right here.",
      deepLink: "/(tabs)/jobs",
      dedupeKey: null,
      bypassPreferences: true,
      recordInAppWhenNoDevice: false,
      data: {
        isTest: true,
      },
    });

    if (result.skipped && result.reason === "no_active_device_tokens") {
      return NextResponse.json(
        {
          success: false,
          error:
            "No mobile device is connected yet. Open JobVanta on a physical iPhone or Android device, go to Notifications → Alert Settings, and enable push notifications first.",
          reason: result.reason,
        },
        { status: 400 }
      );
    }

    if (result.sent === 0) {
      return NextResponse.json(
        {
          success: false,
          error: result.reason || "Push notification could not be delivered.",
          result,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      sentCount: result.sent,
      ticketIds: result.ticketIds,
      message: "Test notification sent! Check your device notification center.",
    });
  } catch (err: any) {
    console.error("[Notifications Test POST] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to send test notification" },
      { status: 500 }
    );
  }
}
