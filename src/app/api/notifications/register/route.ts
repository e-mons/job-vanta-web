import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";
import { isValidExpoPushToken } from "@/utils/expoPush";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const registerLimiter = createUserRateLimiter(20, 60_000);

const RegisterTokenSchema = z.object({
  token: z.string().trim().min(10).max(256),
  platform: z.enum(["ios", "android"]),
  deviceName: z.string().trim().max(120).optional().nullable(),
  appVersion: z.string().trim().max(40).optional().nullable(),
});

const DeleteTokenSchema = z.object({
  token: z.string().trim().max(256).optional(),
  all: z.boolean().optional(),
});

function getAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceRoleKey) return null;
  return createAdminSupabase(supabaseUrl, serviceRoleKey);
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = registerLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many device registration requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = RegisterTokenSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Valid Expo push token and platform ('ios' or 'android') are required" },
        { status: 400 }
      );
    }

    const { token, platform, deviceName, appVersion } = parsed.data;
    if (!isValidExpoPushToken(token)) {
      return NextResponse.json(
        { success: false, error: "Valid Expo push token is required" },
        { status: 400 }
      );
    }

    // Prevent shared-device cross-account leak: deactivate this exact token on any other user account
    const admin = getAdminClient();
    if (admin) {
      await admin
        .from("user_push_tokens")
        .update({ is_active: false })
        .eq("expo_push_token", token)
        .neq("user_id", user.id);
    }

    const { data, error } = await supabase
      .from("user_push_tokens")
      .upsert(
        {
          user_id: user.id,
          expo_push_token: token,
          platform,
          device_name: deviceName || null,
          app_version: appVersion || null,
          is_active: true,
          last_used_at: new Date().toISOString(),
        },
        { onConflict: "user_id,expo_push_token" }
      )
      .select("id, platform, device_name, is_active, last_used_at")
      .single();

    if (error) {
      console.error("[Notifications Register POST] DB error:", error.message);
      return NextResponse.json({ success: false, error: "Failed to register push token" }, { status: 500 });
    }

    return NextResponse.json({ success: true, tokenRecord: data });
  } catch (err: any) {
    console.error("[Notifications Register POST] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to register push token" },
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

    const limit = registerLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many device requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const rawBody = await req.json().catch(() => ({}));
    const parsed = DeleteTokenSchema.safeParse(rawBody);

    const token =
      (parsed.success && parsed.data.token ? parsed.data.token : "") ||
      searchParams.get("token")?.trim() ||
      "";
    const deactivateAll =
      searchParams.get("all") === "true" || (parsed.success && parsed.data.all === true);

    // Safety guard: never wipe all of a user's other active devices if neither a token nor all=true was provided
    if (!token && !deactivateAll) {
      return NextResponse.json({ success: true, deactivated: 0 });
    }

    let query = supabase
      .from("user_push_tokens")
      .update({ is_active: false })
      .eq("user_id", user.id);

    if (token && !deactivateAll) {
      query = query.eq("expo_push_token", token);
    }

    const { error } = await query;
    if (error) {
      console.error("[Notifications Register DELETE] DB error:", error.message);
      return NextResponse.json({ success: false, error: "Failed to deactivate push token" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[Notifications Register DELETE] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to deactivate push token" },
      { status: 500 }
    );
  }
}
