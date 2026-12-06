import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";

export const dynamic = "force-dynamic";

/**
 * GDPR Article 20 — 1-Click Candidate Data Portability Export.
 * Works for both Web (SSR cookie) and Mobile (Bearer JWT).
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [
      profileRes,
      appDetailsRes,
      resumesRes,
      coverLettersRes,
      savedJobsRes,
      applicationsRes,
      storiesRes,
      confirmationsRes,
      coachSessionsRes,
      coachActionsRes,
      alertPrefsRes,
      subRes,
    ] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      supabase.from("user_application_details").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("resumes").select("id, title, content, template_id, is_public, created_at, updated_at").eq("user_id", user.id),
      supabase.from("cover_letters").select("id, resume_id, title, target_job_title, company_name, content, created_at, updated_at").eq("user_id", user.id),
      supabase.from("saved_jobs").select("*").eq("user_id", user.id),
      supabase.from("job_applications").select("id, resume_id, status, application_type, metadata, filled_fields, created_at, updated_at").eq("user_id", user.id),
      supabase.from("user_career_stories").select("*").eq("user_id", user.id),
      supabase.from("user_career_confirmations").select("*").eq("user_id", user.id),
      supabase.from("career_coach_sessions").select("id, title, mode, is_archived, last_message_at, created_at").eq("user_id", user.id),
      supabase.from("career_coach_action_items").select("*").eq("user_id", user.id),
      supabase.from("job_alert_preferences").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("subscriptions").select("plan_id, status, current_period_end, created_at, updated_at").eq("user_id", user.id).maybeSingle(),
    ]);

    const exportPayload = {
      exportedAt: new Date().toISOString(),
      service: "JobVanta",
      account: {
        id: user.id,
        email: user.email,
        createdAt: user.created_at,
        providers: (user.identities || []).map((i) => i.provider),
      },
      profile: profileRes.data || null,
      applicationTruthLock: appDetailsRes.data || null,
      subscription: subRes.data || null,
      resumes: resumesRes.data || [],
      coverLetters: coverLettersRes.data || [],
      savedJobs: savedJobsRes.data || [],
      jobApplications: applicationsRes.data || [],
      careerStories: storiesRes.data || [],
      careerConfirmations: confirmationsRes.data || [],
      careerCoachSessions: coachSessionsRes.data || [],
      careerCoachActionItems: coachActionsRes.data || [],
      jobAlertPreferences: alertPrefsRes.data || null,
    };

    const dateStamp = new Date().toISOString().split("T")[0];
    return new NextResponse(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="jobvanta-data-export-${dateStamp}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    console.error("[GET /api/user/export-data] Error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to export account data." },
      { status: 500 }
    );
  }
}
