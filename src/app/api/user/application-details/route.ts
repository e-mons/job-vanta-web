import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";

const optionalBoundedText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen, `Must be ${maxLen} characters or fewer.`)
    .optional()
    .nullable();

export const applicationDetailsSchema = z.object({
  work_authorization: optionalBoundedText(200),
  requires_sponsorship: optionalBoundedText(100),
  notice_period: optionalBoundedText(120),
  salary_expectation: optionalBoundedText(120),
  willing_to_relocate: optionalBoundedText(120),
  phone_number: optionalBoundedText(40),
  custom_answers: z
    .record(z.string().max(120), z.union([z.string().max(1000), z.boolean(), z.number()]))
    .refine((obj) => Object.keys(obj).length <= 30, {
      message: "Maximum 30 custom answers allowed.",
    })
    .optional()
    .nullable(),
});

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data, error } = await supabase
      .from("user_application_details")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) throw error;

    return NextResponse.json({
      success: true,
      data: data || null,
    });
  } catch (err: any) {
    console.error("[GET /api/user/application-details Error]:", err);
    return NextResponse.json(
      { error: err.message || "Failed to load application details" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    const parsed = applicationDetailsSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid application details.",
          issues: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const {
      work_authorization,
      requires_sponsorship,
      notice_period,
      salary_expectation,
      willing_to_relocate,
      phone_number,
      custom_answers,
    } = parsed.data;

    const updates: Record<string, any> = {
      user_id: user.id,
      updated_at: new Date().toISOString(),
    };

    if (work_authorization !== undefined) updates.work_authorization = work_authorization;
    if (requires_sponsorship !== undefined) updates.requires_sponsorship = requires_sponsorship;
    if (notice_period !== undefined) updates.notice_period = notice_period;
    if (salary_expectation !== undefined) updates.salary_expectation = salary_expectation;
    if (willing_to_relocate !== undefined) updates.willing_to_relocate = willing_to_relocate;
    if (phone_number !== undefined) updates.phone_number = phone_number;
    if (custom_answers !== undefined) updates.custom_answers = custom_answers;

    const { data, error } = await supabase
      .from("user_application_details")
      .upsert(updates, { onConflict: "user_id" })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({
      success: true,
      data,
    });
  } catch (err: any) {
    console.error("[POST /api/user/application-details Error]:", err);
    return NextResponse.json(
      { error: err.message || "Failed to save application details" },
      { status: 500 }
    );
  }
}
