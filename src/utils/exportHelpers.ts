import { TEMPLATES } from "@/constants/templates";

const PREMIUM_TEMPLATE_IDS = new Set(
  TEMPLATES.filter((t) => t.premium).map((t) => t.id)
);

const VALID_TEMPLATE_IDS = new Set(TEMPLATES.map((t) => t.id));

export function isValidTemplateId(templateId: string | null | undefined): boolean {
  if (!templateId) return false;
  return VALID_TEMPLATE_IDS.has(templateId.trim());
}

export function isPremiumTemplate(templateId: string | null | undefined): boolean {
  if (!templateId) return false;
  return PREMIUM_TEMPLATE_IDS.has(templateId.trim());
}

export function getTemplateName(templateId: string | null | undefined): string {
  const match = TEMPLATES.find((t) => t.id === templateId);
  return match?.name || "Modern Professional";
}

/**
 * Sanitizes a resume title into a safe HTTP Content-Disposition filename
 * preventing header injection, path traversal, and invalid OS characters.
 */
export function sanitizeExportFilename(
  rawTitle: string | null | undefined,
  ext: "pdf" | "docx"
): string {
  const cleaned = String(rawTitle || "Resume")
    .replace(/[\r\n"\\/:*?<>|]+/g, " ")
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 80);

  const base = cleaned || "Resume";
  return `${base}.${ext}`;
}

/**
 * Validates that a photo source is safe for `@react-pdf/renderer` `<Image>`.
 * `@react-pdf/renderer` supports JPEG/PNG data URLs and HTTP(S) image URLs,
 * but crashes on WebP data URLs or malformed strings.
 */
export function isSafePdfPhotoSrc(src: string | null | undefined): boolean {
  if (!src || typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed) return false;

  if (
    trimmed.startsWith("data:image/jpeg;base64,") ||
    trimmed.startsWith("data:image/jpg;base64,") ||
    trimmed.startsWith("data:image/png;base64,")
  ) {
    return trimmed.length > 40;
  }

  // Explicitly reject data:image/webp, svg, javascript:, etc.
  if (trimmed.startsWith("data:") || trimmed.toLowerCase().startsWith("javascript:")) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.pathname.toLowerCase().endsWith(".webp") || parsed.pathname.toLowerCase().endsWith(".svg")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
