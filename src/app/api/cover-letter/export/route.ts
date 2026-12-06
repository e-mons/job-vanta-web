import { NextRequest, NextResponse } from "next/server";
import { renderToStream } from "@react-pdf/renderer";
import React from "react";
import { createClient } from "@/utils/supabase/server";
import { sanitizeExportFilename } from "@/utils/exportHelpers";
import { buildCoverLetterLetterhead } from "@/utils/coverLetterHelpers";
import { buildCoverLetterDocxBuffer } from "@/utils/coverLetterDocxExporter";
import { CoverLetterDocument } from "@/components/cover-letter/CoverLetterDocument";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const searchParams = req.nextUrl.searchParams;
    const coverLetterId = searchParams.get("id");
    const rawFormat = (searchParams.get("format") || "pdf").toLowerCase();
    const format: "pdf" | "docx" = rawFormat === "docx" ? "docx" : "pdf";

    if (!coverLetterId) {
      return NextResponse.json(
        { error: "No cover letter ID provided." },
        { status: 400 }
      );
    }

    // Authenticated client (supports Web cookies & Mobile Bearer JWT) with RLS enforcement
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in to export this cover letter." },
        { status: 401 }
      );
    }

    const { data: cl, error } = await supabase
      .from("cover_letters")
      .select("id, user_id, resume_id, title, target_job_title, company_name, recipient_name, content")
      .eq("id", coverLetterId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (error || !cl) {
      return NextResponse.json(
        { error: "Cover letter not found or access denied." },
        { status: 404 }
      );
    }

    const bodyText =
      typeof cl.content === "object" && cl.content
        ? String((cl.content as any).text || "").trim()
        : "";

    if (!bodyText) {
      return NextResponse.json(
        { error: "Cover letter is empty. Write or generate content before exporting." },
        { status: 400 }
      );
    }

    // Load linked resume (or primary resume) + profile for letterhead metadata
    const [{ data: profile }, { data: linkedResume }] = await Promise.all([
      supabase
        .from("profiles")
        .select("full_name, email, phone_number")
        .eq("id", user.id)
        .maybeSingle(),
      cl.resume_id
        ? supabase
            .from("resumes")
            .select("content")
            .eq("id", cl.resume_id)
            .eq("user_id", user.id)
            .maybeSingle()
        : supabase
            .from("resumes")
            .select("content")
            .eq("user_id", user.id)
            .order("is_primary", { ascending: false })
            .order("updated_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
    ]);

    const letterhead = buildCoverLetterLetterhead({
      resumeContent: (linkedResume?.content as any) || null,
      profile,
      companyName: cl.company_name,
      targetJobTitle: cl.target_job_title,
      recipientName: cl.recipient_name || (cl.content as any)?.recipientName,
    });

    const baseTitle =
      cl.title?.trim() ||
      `Cover Letter - ${cl.target_job_title || cl.company_name || "Application"}`;
    const safeFilename = sanitizeExportFilename(baseTitle, format);

    if (format === "docx") {
      const docxBuffer = await buildCoverLetterDocxBuffer(letterhead, bodyText);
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
      React.createElement(CoverLetterDocument, {
        letterhead,
        content: bodyText,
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
    console.error("Cover letter export error:", error);
    return NextResponse.json(
      { error: "Failed to export cover letter", details: error?.message },
      { status: 500 }
    );
  }
}
