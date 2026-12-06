import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { sanitizeNotificationDeepLink } from "@/utils/expoPush";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const historyLimiter = createUserRateLimiter(60, 60_000);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MutateHistorySchema = z.object({
  id: z.string().trim().max(80).optional(),
  all: z.boolean().optional(),
});

function extractRawUuid(id?: string): string | null {
  if (!id) return null;
  const cleaned = id.startsWith("cloud_") ? id.slice(6) : id;
  return UUID_REGEX.test(cleaned) ? cleaned : null;
}

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = historyLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many sync requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const { data, error } = await supabase
      .from("push_notification_logs")
      .select(
        "id, notification_type, title, body, deep_link, payload, status, read_at, sent_at, created_at"
      )
      .eq("user_id", user.id)
      .is("dismissed_at", null)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      console.error("[Notifications History GET] DB error:", error.message);
      return NextResponse.json(
        { success: false, error: "Failed to load notification history" },
        { status: 500 }
      );
    }

    const notifications = (data || []).map((row: any) => ({
      id: `cloud_${row.id}`,
      rawId: row.id,
      notificationType: row.notification_type,
      title: row.title,
      message: row.body,
      deepLink: sanitizeNotificationDeepLink(row.deep_link),
      payload: row.payload || {},
      status: row.status,
      read: Boolean(row.read_at),
      readAt: row.read_at || null,
      createdAt: row.sent_at || row.created_at,
      source: "cloud" as const,
    }));

    return NextResponse.json({
      success: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  } catch (err: any) {
    console.error("[Notifications History GET] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to load notification history" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = historyLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = MutateHistorySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Invalid request payload" }, { status: 400 });
    }

    const nowIso = new Date().toISOString();

    if (parsed.data.all) {
      const { error } = await supabase
        .from("push_notification_logs")
        .update({ read_at: nowIso, updated_at: nowIso })
        .eq("user_id", user.id)
        .is("read_at", null)
        .is("dismissed_at", null);

      if (error) {
        console.error("[Notifications History PATCH all] DB error:", error.message);
        return NextResponse.json(
          { success: false, error: "Failed to mark notifications as read" },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true });
    }

    const rawId = extractRawUuid(parsed.data.id);
    if (!rawId) {
      return NextResponse.json(
        { success: false, error: "Valid notification id or all=true is required" },
        { status: 400 }
      );
    }

    const { error } = await supabase
      .from("push_notification_logs")
      .update({ read_at: nowIso, updated_at: nowIso })
      .eq("user_id", user.id)
      .eq("id", rawId);

    if (error) {
      console.error("[Notifications History PATCH] DB error:", error.message);
      return NextResponse.json(
        { success: false, error: "Failed to mark notification as read" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[Notifications History PATCH] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to update notification state" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = historyLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const rawBody = await req.json().catch(() => ({}));
    const parsed = MutateHistorySchema.safeParse(rawBody);

    const dismissAll =
      searchParams.get("all") === "true" || (parsed.success && parsed.data.all === true);
    const candidateId =
      (parsed.success ? parsed.data.id : undefined) || searchParams.get("id") || undefined;

    const nowIso = new Date().toISOString();

    if (dismissAll) {
      const { error } = await supabase
        .from("push_notification_logs")
        .update({ dismissed_at: nowIso, read_at: nowIso, updated_at: nowIso })
        .eq("user_id", user.id)
        .is("dismissed_at", null);

      if (error) {
        console.error("[Notifications History DELETE all] DB error:", error.message);
        return NextResponse.json(
          { success: false, error: "Failed to clear notifications" },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true });
    }

    const rawId = extractRawUuid(candidateId);
    if (!rawId) {
      return NextResponse.json(
        { success: false, error: "Valid notification id or all=true is required" },
        { status: 400 }
      );
    }

    const { error } = await supabase
      .from("push_notification_logs")
      .update({ dismissed_at: nowIso, read_at: nowIso, updated_at: nowIso })
      .eq("user_id", user.id)
      .eq("id", rawId);

    if (error) {
      console.error("[Notifications History DELETE] DB error:", error.message);
      return NextResponse.json(
        { success: false, error: "Failed to dismiss notification" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[Notifications History DELETE] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to dismiss notification" },
      { status: 500 }
    );
  }
}
