import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { sanitizeCoachActionRoute } from "@/utils/careerCoach";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actionItemsLimiter = createUserRateLimiter(45, 60_000);

const PriorityEnum = z.enum(["low", "medium", "high"]);
const CategoryEnum = z.enum([
  "general",
  "resume",
  "interview",
  "skills",
  "networking",
  "application",
  "salary",
]);

function parseOptionalDueDate(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") return undefined;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return undefined;
  return new Date(ts).toISOString();
}

const CreateActionItemSchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(400).nullable().optional(),
  priority: PriorityEnum.optional().default("medium"),
  category: CategoryEnum.optional().default("general"),
  actionRoute: z.string().max(120).nullable().optional(),
  sessionId: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
});

const PatchActionItemSchema = z.object({
  id: z.string().regex(UUID_REGEX, "Valid action item id is required"),
  is_completed: z.boolean().optional(),
  isCompleted: z.boolean().optional(),
  title: z.string().trim().min(1).max(140).optional(),
  description: z.string().trim().max(400).nullable().optional(),
  priority: PriorityEnum.optional(),
  category: CategoryEnum.optional(),
  dueDate: z.string().nullable().optional(),
});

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

    const rateCheck = actionItemsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { data: items, error } = await supabase
      .from("career_coach_action_items")
      .select("*")
      .eq("user_id", user.id)
      .order("is_completed", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      console.error("[Coach Action Items GET] Error:", error.message);
      return NextResponse.json({ success: false, error: "Failed to load action plan" }, { status: 500 });
    }

    return NextResponse.json({ success: true, items: items || [] });
  } catch (err: any) {
    console.error("[Coach Action Items GET] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to load action plan" },
      { status: 500 }
    );
  }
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

    const rateCheck = actionItemsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = CreateActionItemSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Action item title is required" }, { status: 400 });
    }

    const { title, description, priority, category, actionRoute, sessionId, dueDate } = parsed.data;
    const safeActionRoute = sanitizeCoachActionRoute(actionRoute);
    const validSessionId =
      typeof sessionId === "string" && UUID_REGEX.test(sessionId) ? sessionId : null;
    const parsedDueDate = parseOptionalDueDate(dueDate) ?? null;

    const { data: item, error } = await supabase
      .from("career_coach_action_items")
      .insert({
        user_id: user.id,
        session_id: validSessionId,
        title,
        description: description || null,
        priority,
        category,
        action_route: safeActionRoute,
        due_date: parsedDueDate,
      })
      .select("*")
      .single();

    if (error || !item) {
      console.error("[Coach Action Items POST] Error:", error?.message);
      return NextResponse.json({ success: false, error: "Failed to save action item" }, { status: 500 });
    }

    return NextResponse.json({ success: true, item }, { status: 201 });
  } catch (err: any) {
    console.error("[Coach Action Items POST] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to save action item" },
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

    const rateCheck = actionItemsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = PatchActionItemSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Valid action item update payload is required" }, { status: 400 });
    }

    const { id, is_completed, isCompleted, title, description, priority, category, dueDate } = parsed.data;
    const updates: Record<string, any> = {};
    if (typeof is_completed === "boolean" || typeof isCompleted === "boolean") {
      const done = typeof is_completed === "boolean" ? is_completed : Boolean(isCompleted);
      updates.is_completed = done;
      updates.completed_at = done ? new Date().toISOString() : null;
    }
    if (title !== undefined) updates.title = title;
    if (description !== undefined) updates.description = description || null;
    if (priority !== undefined) updates.priority = priority;
    if (category !== undefined) updates.category = category;
    const parsedDue = parseOptionalDueDate(dueDate);
    if (parsedDue !== undefined) updates.due_date = parsedDue;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ success: false, error: "No valid update fields" }, { status: 400 });
    }

    const { data: item, error } = await supabase
      .from("career_coach_action_items")
      .update(updates)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) {
      console.error("[Coach Action Items PATCH] Error:", error.message);
      return NextResponse.json({ success: false, error: "Failed to update action item" }, { status: 500 });
    }
    if (!item) {
      return NextResponse.json({ success: false, error: "Action item not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, item });
  } catch (err: any) {
    console.error("[Coach Action Items PATCH] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to update action item" },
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

    const rateCheck = actionItemsLimiter.check(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please pause briefly." },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id")?.trim();
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: "Valid action item id is required" }, { status: 400 });
    }

    const { error } = await supabase
      .from("career_coach_action_items")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (error) {
      console.error("[Coach Action Items DELETE] Error:", error.message);
      return NextResponse.json({ success: false, error: "Failed to delete action item" }, { status: 500 });
    }

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    console.error("[Coach Action Items DELETE] Exception:", err);
    return NextResponse.json(
      { success: false, error: "Failed to delete action item" },
      { status: 500 }
    );
  }
}
