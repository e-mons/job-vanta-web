import { NextRequest, NextResponse } from "next/server";
import { renderToStream } from "@react-pdf/renderer";
import React from "react";
import { ResumeDocument } from "@/components/builder/Preview/ResumeDocument";
import { createClient } from "@/utils/supabase/server";
import { resolvePlanTier } from "@/config/planCatalog";
import {
  getTemplateName,
  isPremiumTemplate,
  isValidTemplateId,
  sanitizeExportFilename,
} from "@/utils/exportHelpers";
import { buildResumeDocxBuffer } from "@/utils/docxExporter";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const searchParams = req.nextUrl.searchParams;
    const resumeId = searchParams.get("id");
    const requestedTemplateId = searchParams.get("templateId");
    const rawFormat = (searchParams.get("format") || "pdf").toLowerCase();
    const format: "pdf" | "docx" = rawFormat === "docx" ? "docx" : "pdf";

    if (!resumeId) {
      return NextResponse.json(
        { error: "No resume ID provided" },
        { status: 400 }
      );
    }

    // Authenticated client (supports Web cookies & Mobile Authorization: Bearer JWT).
    // Enforces RLS on `public.resumes` so private resumes are NEVER leaked publicly.
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    const { data: resume, error } = await supabase
      .from("resumes")
      .select("id, user_id, title, content, template_id, is_public")
      .eq("id", resumeId)
      .maybeSingle();

    const isOwner = Boolean(user && resume && resume.user_id === user.id);
    const isPublic = Boolean(resume?.is_public === true);

    if (error || !resume || (!isOwner && !isPublic)) {
      if (!user) {
        return NextResponse.json(
          { error: "Unauthorized. Please sign in to export this resume." },
          { status: 401 }
        );
      }
      return NextResponse.json(
        { error: "Resume not found or access denied." },
        { status: 404 }
      );
    }

    const candidateTemplate =
      (requestedTemplateId && isValidTemplateId(requestedTemplateId)
        ? requestedTemplateId
        : resume.template_id) || "modern";
    const templateId = isValidTemplateId(candidateTemplate)
      ? candidateTemplate
      : "modern";

    // Server-side Pro template enforcement
    if (isPremiumTemplate(templateId)) {
      let hasPremiumAccess = false;
      if (user) {
        const { data: subData } = await supabase
          .from("subscriptions")
          .select("status, plan_id")
          .eq("user_id", user.id)
          .maybeSingle();
        const tier = resolvePlanTier(subData?.plan_id, subData?.status);
        hasPremiumAccess = tier === "pro" || tier === "unlimited";
      }

      if (!hasPremiumAccess) {
        return NextResponse.json(
          {
            error: `The "${getTemplateName(templateId)}" template requires Job Hunter Pro or Career Accelerator. Switch to a free template or upgrade to export.`,
            code: "PREMIUM_TEMPLATE_REQUIRED",
            templateId,
          },
          { status: 403 }
        );
      }
    }

    const safeFilename = sanitizeExportFilename(resume.title, format);

    if (format === "docx") {
      const docxBuffer = await buildResumeDocxBuffer(resume.content, templateId);
      return new NextResponse(new Uint8Array(docxBuffer), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${safeFilename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const stream = await renderToStream(
      React.createElement(ResumeDocument, {
        data: resume.content,
        templateId,
      }) as React.ReactElement<any>
    );

    const readable = new ReadableStream({
      start(controller) {
        stream.on("data", (chunk) => controller.enqueue(chunk));
        stream.on("end", () => controller.close());
        stream.on("error", (err) => controller.error(err));
      },
    });

    return new NextResponse(readable, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error: any) {
    console.error("[Resume Export] Error:", error?.message || error);
    return NextResponse.json(
      { error: "Failed to generate resume file. Please try again." },
      { status: 500 }
    );
  }
}
