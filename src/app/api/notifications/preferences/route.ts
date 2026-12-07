import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { extractResumeProfile, sanitizeStringArray } from "@/utils/jobCompatibility";
import { isValidIanaTimezone } from "@/utils/expoPush";
import { isEmailDigestConfigured } from "@/utils/emailDigest";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const prefsLimiter = createUserRateLimiter(30, 60_000);

const VALID_FREQUENCIES = new Set(["instant", "daily", "weekly"]);
const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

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

    const limit = prefsLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many preference requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const [{ data: prefs }, { data: activeDeviceRows }, { data: latestResume }] = await Promise.all([
      supabase
        .from("job_alert_preferences")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("user_push_tokens")
        .select("id, platform, device_name, last_used_at")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("last_used_at", { ascending: false }),
      supabase
        .from("resumes")
        .select("id, title, content")
        .eq("user_id", user.id)
        .order("is_primary", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const connectedDevices = (activeDeviceRows || []).map((row: any) => ({
      id: row.id,
      platform: row.platform === "ios" ? "ios" : "android",
      deviceName: row.device_name || (row.platform === "ios" ? "iOS Device" : "Android Device"),
      lastUsedAt: row.last_used_at || null,
    }));
    const activeDevicesCount = connectedDevices.length;

    const resumeProfile = latestResume ? extractResumeProfile(latestResume) : null;
    const legacyMetaNotifs = (user.user_metadata as any)?.notifications || {};

    if (prefs) {
      return NextResponse.json({
        success: true,
        isDefault: false,
        activeDevicesCount,
        connectedDevices,
        emailDigestConfigured: isEmailDigestConfigured(),
        preferences: {
          ...prefs,
          email_digest_enabled:
            typeof prefs.email_digest_enabled === "boolean"
              ? prefs.email_digest_enabled
              : Boolean(legacyMetaNotifs.email_notifications ?? true),
          marketing_emails_enabled:
            typeof prefs.marketing_emails_enabled === "boolean"
              ? prefs.marketing_emails_enabled
              : Boolean(legacyMetaNotifs.marketing_emails ?? false),
        },
        resumeSuggestions: {
          roles: resumeProfile?.roles.slice(0, 4) || [],
          keywords: resumeProfile?.skills.slice(0, 8) || [],
          location: resumeProfile?.location || "",
        },
      });
    }

    // Return smart defaults seeded from the user's primary resume
    const defaultPreferences = {
      user_id: user.id,
      push_enabled: true,
      job_matches_enabled: true,
      application_updates_enabled: true,
      interview_reminders_enabled: true,
      email_digest_enabled: Boolean(legacyMetaNotifs.email_notifications ?? true),
      marketing_emails_enabled: Boolean(legacyMetaNotifs.marketing_emails ?? false),
      min_match_score: 75,
      target_roles: resumeProfile?.roles.slice(0, 3) || [],
      target_keywords: resumeProfile?.skills.slice(0, 6) || [],
      preferred_locations: resumeProfile?.location ? [resumeProfile.location] : [],
      remote_only: false,
      frequency: "daily",
      quiet_hours_start: "22:00",
      quiet_hours_end: "08:00",
      timezone: "UTC",
      last_notified_at: null,
      last_email_digest_at: null,
    };

    return NextResponse.json({
      success: true,
      isDefault: true,
      activeDevicesCount,
      connectedDevices,
      emailDigestConfigured: isEmailDigestConfigured(),
      preferences: defaultPreferences,
      resumeSuggestions: {
        roles: resumeProfile?.roles.slice(0, 4) || [],
        keywords: resumeProfile?.skills.slice(0, 8) || [],
        location: resumeProfile?.location || "",
      },
    });
  } catch (err: any) {
    console.error("[Notifications Preferences GET] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to load alert preferences" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const limit = prefsLimiter.check(user.id);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many preference updates. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: "Invalid preferences payload" }, { status: 400 });
    }

    const minMatchRaw = Number(body?.min_match_score ?? body?.minMatchScore ?? 75);
    const minMatchScore = Number.isFinite(minMatchRaw)
      ? Math.max(50, Math.min(100, Math.round(minMatchRaw)))
      : 75;

    const rawFreq = body?.frequency;
    const frequency = VALID_FREQUENCIES.has(rawFreq) ? rawFreq : "daily";

    const rawStart = body?.quiet_hours_start ?? body?.quietHoursStart;
    const rawEnd = body?.quiet_hours_end ?? body?.quietHoursEnd;
    const validStart =
      typeof rawStart === "string" && HHMM_REGEX.test(rawStart.trim()) ? rawStart.trim() : null;
    const validEnd =
      typeof rawEnd === "string" && HHMM_REGEX.test(rawEnd.trim()) ? rawEnd.trim() : null;

    // Quiet hours must be a valid non-identical pair, or both null
    const quietHoursStart = validStart && validEnd && validStart !== validEnd ? validStart : null;
    const quietHoursEnd = validStart && validEnd && validStart !== validEnd ? validEnd : null;

    const rawTz = typeof body?.timezone === "string" ? body.timezone.trim() : "";
    const timezone = isValidIanaTimezone(rawTz) ? rawTz : "UTC";

    const payload = {
      user_id: user.id,
      push_enabled: Boolean(body?.push_enabled ?? body?.pushEnabled ?? true),
      job_matches_enabled: Boolean(body?.job_matches_enabled ?? body?.jobMatchesEnabled ?? true),
      application_updates_enabled: Boolean(
        body?.application_updates_enabled ?? body?.applicationUpdatesEnabled ?? true
      ),
      interview_reminders_enabled: Boolean(
        body?.interview_reminders_enabled ?? body?.interviewRemindersEnabled ?? true
      ),
      email_digest_enabled: Boolean(
        body?.email_digest_enabled ?? body?.emailDigestEnabled ?? true
      ),
      marketing_emails_enabled: Boolean(
        body?.marketing_emails_enabled ?? body?.marketingEmailsEnabled ?? false
      ),
      min_match_score: minMatchScore,
      target_roles: sanitizeStringArray(body?.target_roles ?? body?.targetRoles, 10),
      target_keywords: sanitizeStringArray(body?.target_keywords ?? body?.targetKeywords, 15),
      preferred_locations: sanitizeStringArray(
        body?.preferred_locations ?? body?.preferredLocations,
        8
      ),
      remote_only: Boolean(body?.remote_only ?? body?.remoteOnly ?? false),
      frequency,
      quiet_hours_start: quietHoursStart,
      quiet_hours_end: quietHoursEnd,
      timezone,
    };

    const { data: saved, error } = await supabase
      .from("job_alert_preferences")
      .upsert(payload, { onConflict: "user_id" })
      .select("*")
      .single();

    if (error) {
      console.error("[Notifications Preferences PUT] DB error:", error.message);
      return NextResponse.json(
        { success: false, error: "Failed to save alert preferences" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, preferences: saved });
  } catch (err: any) {
    console.error("[Notifications Preferences PUT] Exception:", err?.message || err);
    return NextResponse.json(
      { success: false, error: "Failed to save alert preferences" },
      { status: 500 }
    );
  }
}
