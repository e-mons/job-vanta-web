import { Resend } from "resend";

export interface DigestJobMatch {
  id: string;
  title: string;
  company: string;
  location?: string | null;
  score: number;
  salary?: string | null;
}

export interface EmailSendResult {
  sent: boolean;
  skipped: boolean;
  reason?: string;
  emailId?: string;
}

const DEFAULT_FROM = "JobVanta <no-reply@jobvanta.ai>";

export type ApplicationEmailStatus =
  | "checking"
  | "submitted"
  | "needs_info"
  | "action_required"
  | "failed";

export interface ApplicationStatusEmailParams {
  recipientName?: string | null;
  applicationId: string;
  status: ApplicationEmailStatus;
  roleTitle: string;
  companyName: string;
  location?: string | null;
  applicationType?: "automated" | "manual";
  confirmationText?: string | null;
  errorMessage?: string | null;
  missingFields?: Array<{ label?: string; field?: string; question?: string } | string>;
  applyUrl?: string | null;
  siteUrl?: string;
}

export function getConfiguredFromEmail(): string {
  return (
    process.env.EMAIL_FROM?.trim() ||
    process.env.RESEND_FROM_EMAIL?.trim() ||
    DEFAULT_FROM
  );
}

function getSafeExternalHttpUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.jobvanta.ai";
  return raw.replace(/\/+$/, "");
}

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isEmailDigestConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function buildJobMatchDigestEmail(params: {
  recipientName?: string | null;
  matches: DigestJobMatch[];
  frequency: string;
  siteUrl?: string;
}): { subject: string; html: string; text: string } {
  const siteUrl = (params.siteUrl || getSiteUrl()).replace(/\/+$/, "");
  const topMatches = params.matches.slice(0, 5);
  const first = topMatches[0];
  const greetingName = params.recipientName?.trim() || "there";
  const manageUrl = `${siteUrl}/dashboard/notifications?tab=settings`;
  const inboxUrl = `${siteUrl}/dashboard/notifications`;

  const subject = first
    ? `${first.score}% Match: ${first.title} at ${first.company}${
        topMatches.length > 1 ? ` + ${topMatches.length - 1} more` : ""
      }`
    : "Your JobVanta Job Match Digest";

  const cardsHtml = topMatches
    .map((m) => {
      const jobUrl = `${siteUrl}/jobs/${encodeURIComponent(m.id)}`;
      const loc = escapeHtml(m.location || "Remote / Flexible");
      const sal = m.salary ? ` &bull; ${escapeHtml(m.salary)}` : "";
      return `
        <tr>
          <td style="padding:16px 20px;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td>
                  <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#eef2ff;color:#4338ca;font-size:12px;font-weight:800;">
                    ${Math.round(m.score)}% AI Match
                  </span>
                </td>
              </tr>
              <tr>
                <td style="padding-top:10px;font-size:16px;font-weight:800;color:#0f172a;">
                  ${escapeHtml(m.title)}
                </td>
              </tr>
              <tr>
                <td style="padding-top:4px;font-size:13px;color:#475569;">
                  ${escapeHtml(m.company)} &bull; ${loc}${sal}
                </td>
              </tr>
              <tr>
                <td style="padding-top:12px;">
                  <a href="${jobUrl}" style="display:inline-block;padding:9px 16px;border-radius:10px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;">
                    View Match &amp; Apply &rarr;
                  </a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr><td style="height:12px;"></td></tr>`;
    })
    .join("");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:28px 16px;">
      <tr>
        <td align="center">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;background:linear-gradient(135deg,#1d4ed8,#4f46e5);color:#ffffff;">
                <div style="font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">
                  JobVanta ${escapeHtml(params.frequency)} Job Match Digest
                </div>
                <h1 style="margin:8px 0 0;font-size:22px;line-height:1.3;font-weight:900;">
                  Hi ${escapeHtml(greetingName)}, ${topMatches.length} high-fit role${topMatches.length === 1 ? "" : "s"} matched your resume
                </h1>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 28px;">
                <table width="100%" cellpadding="0" cellspacing="0" border="0">
                  ${cardsHtml}
                </table>
                <div style="padding-top:12px;text-align:center;">
                  <a href="${inboxUrl}" style="display:inline-block;padding:11px 20px;border-radius:12px;background:#0f172a;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;">
                    Open JobVanta Notification Inbox
                  </a>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
                You are receiving this digest because Email Job Match Digests are enabled in your JobVanta settings.
                <br />
                <a href="${manageUrl}" style="color:#2563eb;font-weight:700;text-decoration:underline;">
                  Manage alert frequency or unsubscribe
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textLines = [
    `Hi ${greetingName},`,
    "",
    `JobVanta found ${topMatches.length} high-fit role${topMatches.length === 1 ? "" : "s"} matching your resume:`,
    "",
    ...topMatches.map(
      (m, i) =>
        `${i + 1}. ${m.title} at ${m.company} (${Math.round(m.score)}% Match, ${m.location || "Remote"}) -> ${siteUrl}/jobs/${encodeURIComponent(m.id)}`
    ),
    "",
    `Manage alerts or unsubscribe: ${manageUrl}`,
  ];

  return { subject, html, text: textLines.join("\n") };
}

export function buildInterviewReminderEmail(params: {
  recipientName?: string | null;
  applicationId: string;
  roleTitle: string;
  companyName: string;
  interviewAtIso: string;
  windowLabel: "24h" | "2h";
  siteUrl?: string;
}): { subject: string; html: string; text: string } {
  const siteUrl = (params.siteUrl || getSiteUrl()).replace(/\/+$/, "");
  const greetingName = params.recipientName?.trim() || "there";
  const isUrgent = params.windowLabel === "2h";
  const prepPath = isUrgent
    ? `/applications/${encodeURIComponent(params.applicationId)}/prepare?tab=refresh`
    : `/applications/${encodeURIComponent(params.applicationId)}/prepare`;
  const prepUrl = `${siteUrl}${prepPath}`;
  const manageUrl = `${siteUrl}/dashboard/notifications?tab=settings`;

  const formattedDate = (() => {
    try {
      return new Date(params.interviewAtIso).toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      });
    } catch {
      return params.interviewAtIso;
    }
  })();

  const subject = isUrgent
    ? `Interview in ~2h: ${params.roleTitle} at ${params.companyName} — 5-Min Refresh Ready`
    : `Interview Tomorrow: ${params.roleTitle} at ${params.companyName}`;

  const ctaLabel = isUrgent ? "Open 5-Minute Refresh Mode" : "Open Prepare Me Workspace";

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:28px 16px;">
      <tr>
        <td align="center">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;background:linear-gradient(135deg,#4f46e5,#7c3aed);color:#ffffff;">
                <div style="font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">
                  JobVanta Interview Reminder
                </div>
                <h1 style="margin:8px 0 0;font-size:21px;line-height:1.3;font-weight:900;">
                  ${isUrgent ? "You've got this — interview coming up soon!" : "Your upcoming interview is right around the corner"}
                </h1>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 28px;font-size:14px;line-height:1.6;color:#334155;">
                <p style="margin:0 0 12px;">Hi ${escapeHtml(greetingName)},</p>
                <p style="margin:0 0 16px;">
                  Reminder for your <strong>${escapeHtml(params.roleTitle)}</strong> interview at
                  <strong>${escapeHtml(params.companyName)}</strong> (${escapeHtml(formattedDate)}).
                </p>
                <p style="margin:0 0 20px;">
                  ${
                    isUrgent
                      ? "Take 5 minutes to review your top STAR stories, calm your pace with Nervous Mode, and lock in your key talking points."
                      : "Review your Question Risk Radar, run a quick Voice Mock Interview, and double-check your Truth Lock claims."
                  }
                </p>
                <a href="${prepUrl}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:800;">
                  ${ctaLabel} &rarr;
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
                <a href="${manageUrl}" style="color:#2563eb;font-weight:700;text-decoration:underline;">
                  Manage Interview Prep Reminders
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `Hi ${greetingName},`,
    "",
    `Reminder: ${params.roleTitle} at ${params.companyName} (${formattedDate}).`,
    `${ctaLabel}: ${prepUrl}`,
    "",
    `Manage reminders: ${manageUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildApplicationStatusEmail(
  params: ApplicationStatusEmailParams
): { subject: string; html: string; text: string } {
  const siteUrl = (params.siteUrl || getSiteUrl()).replace(/\/+$/, "");
  const greetingName = params.recipientName?.trim() || "there";
  const roleTitle = params.roleTitle?.trim() || "your target role";
  const companyName = params.companyName?.trim() || "the employer";
  const locationText = params.location?.trim() || "";
  const isManual = params.applicationType === "manual";
  const appIdEncoded = encodeURIComponent(params.applicationId);

  const applicationsUrl = `${siteUrl}/applications?highlight=${appIdEncoded}`;
  const prepareUrl = `${siteUrl}/applications/${appIdEncoded}/prepare`;
  const manageUrl = `${siteUrl}/dashboard/notifications?tab=settings`;
  const safeExternalUrl = getSafeExternalHttpUrl(params.applyUrl);

  const missingLabels = (params.missingFields || [])
    .map((item) => {
      if (typeof item === "string") return item.trim();
      return String(item?.label || item?.question || item?.field || "").trim();
    })
    .filter(Boolean)
    .slice(0, 6);

  type StatusVisualConfig = {
    badge: string;
    gradient: string;
    pillBg: string;
    pillColor: string;
    subject: string;
    headline: string;
    summary: string;
    ctaLabel: string;
    ctaUrl: string;
    ctaBg: string;
    secondaryCtaLabel?: string;
    secondaryCtaUrl?: string;
    quotaNote?: string;
    calloutTitle?: string;
    calloutBody?: string;
    calloutBg?: string;
    calloutBorder?: string;
    calloutTextColor?: string;
  };

  let config: StatusVisualConfig;

  switch (params.status) {
    case "submitted": {
      const confirmationSnippet = params.confirmationText?.trim();
      config = {
        badge: isManual ? "Manual Application Tracked" : "Verified & Submitted",
        gradient: "linear-gradient(135deg,#059669,#10b981)",
        pillBg: "#ecfdf5",
        pillColor: "#047857",
        subject: isManual
          ? `Application Tracked: ${roleTitle} at ${companyName}`
          : `Application Submitted: ${roleTitle} at ${companyName}`,
        headline: isManual
          ? "Your application is tracked in JobVanta"
          : "Your application was verified & submitted!",
        summary: isManual
          ? `We've logged your manual application for ${roleTitle} at ${companyName} in your JobVanta CRM so you can track interviews and prep in one place.`
          : `JobVanta's AI agent completed and confirmed your application for ${roleTitle} at ${companyName} on the employer's portal.`,
        ctaLabel: "Open Prepare Me (Interview Prep)",
        ctaUrl: prepareUrl,
        ctaBg: "#059669",
        secondaryCtaLabel: "View Applications Tracker",
        secondaryCtaUrl: applicationsUrl,
        calloutTitle: confirmationSnippet ? "Employer Confirmation" : undefined,
        calloutBody: confirmationSnippet || undefined,
        calloutBg: "#ecfdf5",
        calloutBorder: "#a7f3d0",
        calloutTextColor: "#065f46",
      };
      break;
    }

    case "needs_info": {
      const countText =
        missingLabels.length > 0
          ? `${missingLabels.length} quick question${missingLabels.length === 1 ? "" : "s"}`
          : "a few quick details";
      config = {
        badge: "Quick Details Needed",
        gradient: "linear-gradient(135deg,#d97706,#f59e0b)",
        pillBg: "#fffbeb",
        pillColor: "#b45309",
        subject: `Quick Input Needed: ${roleTitle} at ${companyName}`,
        headline: `${companyName} asked ${countText} to finish your application`,
        summary: `JobVanta inspected the application form for ${roleTitle} at ${companyName}, but the employer requires a few extra answers that aren't on your resume yet. Once you answer them, JobVanta will automatically resume and submit for you.`,
        ctaLabel: "Answer Questions & Finish Applying",
        ctaUrl: applicationsUrl,
        ctaBg: "#d97706",
        quotaNote: "No AI Auto-Apply quota has been deducted yet.",
      };
      break;
    }

    case "action_required": {
      const reason =
        params.errorMessage?.trim() ||
        "The employer portal requires a manual verification step (such as a CAPTCHA or account sign-in).";
      config = {
        badge: "Action Required",
        gradient: "linear-gradient(135deg,#ea580c,#f97316)",
        pillBg: "#fff7ed",
        pillColor: "#c2410c",
        subject: `Action Needed: Complete Your Application for ${roleTitle} at ${companyName}`,
        headline: "A quick manual step is needed on the employer site",
        summary: `JobVanta paused your automated application for ${roleTitle} at ${companyName} because the employer's website requested a manual step that automated browsers cannot bypass.`,
        ctaLabel: "View Status in JobVanta",
        ctaUrl: applicationsUrl,
        ctaBg: "#ea580c",
        secondaryCtaLabel: safeExternalUrl ? "Complete on Employer Site" : undefined,
        secondaryCtaUrl: safeExternalUrl || undefined,
        quotaNote: "Good news: no AI Auto-Apply quota was deducted for this attempt.",
        calloutTitle: "Why action is needed",
        calloutBody: reason,
        calloutBg: "#fff7ed",
        calloutBorder: "#fed7aa",
        calloutTextColor: "#9a3412",
      };
      break;
    }

    case "failed": {
      const reason =
        params.errorMessage?.trim() ||
        "The employer portal timed out or rejected the automated submission.";
      config = {
        badge: "Application Not Completed",
        gradient: "linear-gradient(135deg,#dc2626,#e11d48)",
        pillBg: "#fef2f2",
        pillColor: "#b91c1c",
        subject: `Application Could Not Be Completed: ${roleTitle} at ${companyName}`,
        headline: "We couldn't finish submitting this application",
        summary: `JobVanta ran into an issue while submitting your application for ${roleTitle} at ${companyName}. You can retry with 1 tap or apply directly on the employer's website.`,
        ctaLabel: "Retry in JobVanta",
        ctaUrl: applicationsUrl,
        ctaBg: "#dc2626",
        secondaryCtaLabel: safeExternalUrl ? "Apply Manually on Employer Site" : undefined,
        secondaryCtaUrl: safeExternalUrl || undefined,
        quotaNote: "Good news: no AI Auto-Apply quota was deducted for this failed attempt.",
        calloutTitle: "What happened",
        calloutBody: reason,
        calloutBg: "#fef2f2",
        calloutBorder: "#fecaca",
        calloutTextColor: "#991b1b",
      };
      break;
    }

    case "checking":
    default: {
      config = {
        badge: "AI Auto-Apply Started",
        gradient: "linear-gradient(135deg,#1d4ed8,#4f46e5)",
        pillBg: "#eef2ff",
        pillColor: "#3730a3",
        subject: `Application Started: ${roleTitle} at ${companyName}`,
        headline: "JobVanta is applying for you right now",
        summary: `Our AI application agent has started inspecting the form and filling out your details for ${roleTitle} at ${companyName}. We'll send you another email the moment it's confirmed—or if the employer asks any extra questions.`,
        ctaLabel: "Track Live Progress",
        ctaUrl: applicationsUrl,
        ctaBg: "#2563eb",
      };
      break;
    }
  }

  const missingFieldsHtml =
    params.status === "needs_info" && missingLabels.length > 0
      ? `
        <div style="margin:0 0 20px;padding:16px 18px;border-radius:14px;background:#fffbeb;border:1px solid #fde68a;">
          <div style="font-size:12px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#b45309;margin-bottom:8px;">
            Questions Requested by ${escapeHtml(companyName)}
          </div>
          <ul style="margin:0;padding-left:18px;color:#78350f;font-size:13px;line-height:1.6;">
            ${missingLabels.map((lbl) => `<li style="margin-bottom:4px;">${escapeHtml(lbl)}</li>`).join("")}
          </ul>
        </div>`
      : "";

  const calloutHtml =
    config.calloutTitle && config.calloutBody
      ? `
        <div style="margin:0 0 20px;padding:14px 18px;border-radius:14px;background:${config.calloutBg};border:1px solid ${config.calloutBorder};">
          <div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:${config.calloutTextColor};margin-bottom:4px;">
            ${escapeHtml(config.calloutTitle)}
          </div>
          <div style="font-size:13px;line-height:1.55;color:${config.calloutTextColor};">
            ${escapeHtml(config.calloutBody)}
          </div>
        </div>`
      : "";

  const quotaHtml = config.quotaNote
    ? `<p style="margin:0 0 20px;font-size:13px;font-weight:700;color:#475569;">${escapeHtml(config.quotaNote)}</p>`
    : "";

  const secondaryCtaHtml =
    config.secondaryCtaLabel && config.secondaryCtaUrl
      ? `&nbsp;&nbsp;<a href="${escapeHtml(config.secondaryCtaUrl)}" style="display:inline-block;margin-top:8px;padding:11px 18px;border-radius:12px;background:#f1f5f9;color:#0f172a;text-decoration:none;font-size:13px;font-weight:700;border:1px solid #cbd5e1;">${escapeHtml(config.secondaryCtaLabel)}</a>`
      : "";

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:28px 16px;">
      <tr>
        <td align="center">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;background:${config.gradient};color:#ffffff;">
                <div style="font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;opacity:0.9;">
                  JobVanta Application Status &bull; ${escapeHtml(config.badge)}
                </div>
                <h1 style="margin:8px 0 0;font-size:21px;line-height:1.3;font-weight:900;">
                  ${escapeHtml(config.headline)}
                </h1>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 28px;font-size:14px;line-height:1.6;color:#334155;">
                <p style="margin:0 0 14px;">Hi ${escapeHtml(greetingName)},</p>
                <div style="margin:0 0 18px;padding:16px 18px;border-radius:14px;background:#f8fafc;border:1px solid #e2e8f0;">
                  <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${config.pillBg};color:${config.pillColor};font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;">
                    ${escapeHtml(config.badge)}
                  </span>
                  <div style="margin-top:8px;font-size:16px;font-weight:800;color:#0f172a;">
                    ${escapeHtml(roleTitle)}
                  </div>
                  <div style="margin-top:3px;font-size:13px;color:#475569;">
                    ${escapeHtml(companyName)}${locationText ? ` &bull; ${escapeHtml(locationText)}` : ""}
                  </div>
                </div>
                <p style="margin:0 0 18px;">
                  ${escapeHtml(config.summary)}
                </p>
                ${missingFieldsHtml}
                ${calloutHtml}
                ${quotaHtml}
                <div style="padding-top:4px;">
                  <a href="${escapeHtml(config.ctaUrl)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:${config.ctaBg};color:#ffffff;text-decoration:none;font-size:14px;font-weight:800;">
                    ${escapeHtml(config.ctaLabel)} &rarr;
                  </a>
                  ${secondaryCtaHtml}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
                You received this transactional update because JobVanta is tracking or submitting this application on your behalf.
                <br />
                <a href="${manageUrl}" style="color:#2563eb;font-weight:700;text-decoration:underline;">
                  Manage Application Notification Settings
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textLines: string[] = [
    `Hi ${greetingName},`,
    "",
    `[${config.badge}] ${roleTitle} at ${companyName}${locationText ? ` (${locationText})` : ""}`,
    "",
    config.summary,
  ];

  if (params.status === "needs_info" && missingLabels.length > 0) {
    textLines.push("", "Questions requested:");
    missingLabels.forEach((lbl, idx) => textLines.push(`${idx + 1}. ${lbl}`));
  }
  if (config.calloutTitle && config.calloutBody) {
    textLines.push("", `${config.calloutTitle}: ${config.calloutBody}`);
  }
  if (config.quotaNote) {
    textLines.push("", config.quotaNote);
  }
  textLines.push("", `${config.ctaLabel}: ${config.ctaUrl}`);
  if (config.secondaryCtaLabel && config.secondaryCtaUrl) {
    textLines.push(`${config.secondaryCtaLabel}: ${config.secondaryCtaUrl}`);
  }
  textLines.push("", `Manage notification settings: ${manageUrl}`);

  return { subject: config.subject, html, text: textLines.join("\n") };
}

async function sendResendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, skipped: true, reason: "resend_not_configured" };
  }

  const toEmail = params.to.trim();
  if (!toEmail || !toEmail.includes("@")) {
    return { sent: false, skipped: true, reason: "invalid_recipient_email" };
  }

  try {
    const resend = new Resend(apiKey);
    const from = getConfiguredFromEmail();
    const { data, error } = await resend.emails.send({
      from,
      to: [toEmail],
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    if (error) {
      console.warn("[EmailDigest] Resend delivery warning:", error.message);
      return { sent: false, skipped: false, reason: error.message };
    }

    return { sent: true, skipped: false, emailId: data?.id };
  } catch (err: any) {
    console.warn("[EmailDigest] Resend exception:", err?.message || err);
    return { sent: false, skipped: false, reason: err?.message || "email_send_failed" };
  }
}

export async function sendApplicationStatusEmail(
  params: ApplicationStatusEmailParams & { to: string }
): Promise<EmailSendResult> {
  const built = buildApplicationStatusEmail(params);
  return sendResendEmail({
    to: params.to,
    subject: built.subject,
    html: built.html,
    text: built.text,
  });
}

export async function sendJobMatchDigestEmail(params: {
  to: string;
  recipientName?: string | null;
  matches: DigestJobMatch[];
  frequency: string;
}): Promise<EmailSendResult> {
  if (!params.matches.length) {
    return { sent: false, skipped: true, reason: "no_matches" };
  }
  const built = buildJobMatchDigestEmail(params);
  return sendResendEmail({
    to: params.to,
    subject: built.subject,
    html: built.html,
    text: built.text,
  });
}

export async function sendInterviewReminderEmail(params: {
  to: string;
  recipientName?: string | null;
  applicationId: string;
  roleTitle: string;
  companyName: string;
  interviewAtIso: string;
  windowLabel: "24h" | "2h";
}): Promise<EmailSendResult> {
  const built = buildInterviewReminderEmail(params);
  return sendResendEmail({
    to: params.to,
    subject: built.subject,
    html: built.html,
    text: built.text,
  });
}
