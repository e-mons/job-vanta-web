import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { deleteCareerStory } from "@/services/qa/qaStoryBankService";
import { QAAuthorizationError, QANotFoundError } from "@/services/qa/qaContextBuilder";

const storyMutationLimiter = createUserRateLimiter(40, 60_000);

const UpdateStorySchema = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  situation: z.string().trim().min(3).max(4000).optional(),
  action: z.string().trim().min(3).max(4000).optional(),
  result: z.string().trim().min(3).max(4000).optional(),
  supportedCompetencies: z.array(z.string().max(60)).max(12).optional(),
  isFavorite: z.boolean().optional(),
});

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ storyId: string }> }
) {
  try {
    const { storyId } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = storyMutationLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many story updates. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = UpdateStorySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid story update payload." }, { status: 400 });
    }

    const { title, situation, action, result, supportedCompetencies, isFavorite } = parsed.data;
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (title !== undefined) updates.title = title;
    if (situation !== undefined) updates.situation = situation;
    if (action !== undefined) updates.action = action;
    if (result !== undefined) updates.result = result;
    if (supportedCompetencies !== undefined) updates.supported_competencies = supportedCompetencies;
    if (isFavorite !== undefined) updates.is_favorite = isFavorite;

    const { data: updated, error } = await supabase
      .from("user_career_stories")
      .update(updates)
      .eq("id", storyId)
      .eq("user_id", user.id)
      .select()
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to update story: ${error.message}`);
    }
    if (!updated) {
      return NextResponse.json({ error: "Career story not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      data: updated,
    });
  } catch (err: any) {
    console.error("[API /api/qa/stories/[storyId] PUT Error]:", err);
    return NextResponse.json({ error: "Failed to update story" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ storyId: string }> }
) {
  try {
    const { storyId } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateCheck = storyMutationLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many delete requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    await deleteCareerStory(storyId, user.id, supabase);

    return NextResponse.json({
      success: true,
      message: "Career story deleted successfully",
    });
  } catch (err: any) {
    console.error("[API /api/qa/stories/[storyId] DELETE Error]:", err);

    if (err instanceof QAAuthorizationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof QANotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }

    return NextResponse.json({ error: "Failed to delete story" }, { status: 500 });
  }
}
