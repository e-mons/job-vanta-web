import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { createAdminClient } from "@/utils/supabase/admin";
import { createUserRateLimiter } from "@/utils/resumeEditorAi";
import { escapeHtml } from "@/utils/emailDigest";
import {
  contactSubmissionSchema,
  isHoneypotTriggered,
} from "@/utils/marketingHelpers";

// 5 contact submissions per 10 minutes per client IP
const contactRateLimiter = createUserRateLimiter(5, 10 * 60_000);

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown-ip";
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateCheck = contactRateLimiter.check(`contact:${ip}`);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many messages sent recently. Please try again in ${Math.max(
            1,
            Math.ceil(rateCheck.retryAfterSec / 60)
          )} minute(s).`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      );
    }

    const parsed = contactSubmissionSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || "Please check your form details.";
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const { name, email, subject, message, website } = parsed.data;

    // Silent honeypot drop for bots
    if (isHoneypotTriggered(website)) {
      return NextResponse.json({ success: true });
    }

    const adminClient = createAdminClient();
    const { data: inserted, error: insertError } = await adminClient
      .from("contact_submissions")
      .insert({
        name,
        email: email.toLowerCase(),
        subject,
        message,
        status: "new",
      })
      .select("id")
      .single();

    if (insertError) {
      console.error("[API /contact] Insert failed:", insertError);
      return NextResponse.json(
        { error: "Unable to send your message right now. Please email support@jobvanta.ai." },
        { status: 500 }
      );
    }

    // Best-effort notification to the JobVanta support inbox when Resend is configured
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey) {
      const inboxEmail = process.env.SUPPORT_INBOX_EMAIL?.trim() || "support@jobvanta.ai";
      const fromEmail =
        process.env.EMAIL_FROM?.trim() ||
        process.env.RESEND_FROM_EMAIL?.trim() ||
        "JobVanta Contact <no-reply@jobvanta.ai>";

      const resend = new Resend(resendKey);
      void resend.emails
        .send({
          from: fromEmail,
          to: inboxEmail,
          replyTo: email.toLowerCase(),
          subject: `[JobVanta Contact] ${subject} — ${name}`,
          html: `
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;">
              <h2 style="margin:0 0 12px;font-size:20px;">New Contact Inquiry</h2>
              <p style="margin:0 0 6px;font-size:14px;"><strong>From:</strong> ${escapeHtml(name)} (${escapeHtml(email.toLowerCase())})</p>
              <p style="margin:0 0 16px;font-size:14px;"><strong>Subject:</strong> ${escapeHtml(subject)}</p>
              <div style="padding:16px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;white-space:pre-wrap;font-size:14px;line-height:1.6;">
                ${escapeHtml(message)}
              </div>
              <p style="margin:16px 0 0;font-size:12px;color:#64748b;">Submission ID: ${escapeHtml(inserted?.id || "n/a")}</p>
            </div>
          `,
          text: `New Contact Inquiry\nFrom: ${name} (${email.toLowerCase()})\nSubject: ${subject}\n\n${message}`,
        })
        .catch((emailErr) => {
          console.warn("[API /contact] Resend notification failed:", emailErr);
        });
    }

    return NextResponse.json({ success: true, id: inserted?.id });
  } catch (err) {
    console.error("[API /contact] Unexpected error:", err);
    return NextResponse.json(
      { error: "Unable to send your message right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
