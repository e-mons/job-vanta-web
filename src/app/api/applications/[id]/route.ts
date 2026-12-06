import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { UpdateApplicationCrmSchema } from "@/utils/applicationCrmHelpers";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const crmMutationLimiter = createUserRateLimiter(60, 15 * 60 * 1000);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "Invalid application ID." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = crmMutationLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many updates. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = UpdateApplicationCrmSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid CRM update payload." },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (payload.crm_stage !== undefined) updates.crm_stage = payload.crm_stage;
    if (payload.notes !== undefined) updates.notes = payload.notes || null;
    if (payload.next_interview_at !== undefined) {
      updates.next_interview_at = payload.next_interview_at
        ? new Date(payload.next_interview_at).toISOString()
        : null;
    }
    if (payload.follow_up_at !== undefined) {
      updates.follow_up_at = payload.follow_up_at
        ? new Date(payload.follow_up_at).toISOString()
        : null;
    }
    if (payload.recruiter_name !== undefined) {
      updates.recruiter_name = payload.recruiter_name || null;
    }
    if (payload.recruiter_email !== undefined) {
      updates.recruiter_email = payload.recruiter_email || null;
    }
    if (payload.salary_offered !== undefined) {
      updates.salary_offered = payload.salary_offered || null;
    }
    if (payload.archived_at !== undefined) {
      updates.archived_at = payload.archived_at
        ? new Date(payload.archived_at).toISOString()
        : null;
    }

    const { data: updated, error } = await supabase
      .from("job_applications")
      .update(updates)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*, resumes(id, title)")
      .maybeSingle();

    if (error) {
      console.error("[PATCH /api/applications/[id]] Error:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!updated) {
      return NextResponse.json({ error: "Application not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("[PATCH /api/applications/[id]] Unexpected error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to update application." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "Invalid application ID." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = crmMutationLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { data: deleted, error } = await supabase
      .from("job_applications")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("[DELETE /api/applications/[id]] Error:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!deleted) {
      return NextResponse.json({ error: "Application not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, deletedId: deleted.id });
  } catch (err: any) {
    console.error("[DELETE /api/applications/[id]] Unexpected error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to delete application." },
      { status: 500 }
    );
  }
}
