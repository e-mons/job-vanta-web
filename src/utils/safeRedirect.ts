/**
 * Strict Open-Redirect & OAuth Deep-Link Sanitization Utilities.
 *
 * Prevents phishing redirects (`next=https://evil.com`, `next=//evil.com`)
 * and OAuth authorization code theft (`redirect_to_mobile=https://evil.com`).
 */

const ALLOWED_MOBILE_SCHEMES = ["jobvanta://", "exp://"] as const;

/**
 * Sanitizes a web redirect path so it can ONLY target a same-origin relative route.
 * Rejects absolute URLs (`http://`, `https://`), protocol-relative URLs (`//`),
 * backslashes (`/\evil.com`), `javascript:` URIs, and control characters.
 */
export function sanitizeRelativeRedirect(
  rawNext?: string | null,
  fallback: string = "/dashboard"
): string {
  if (!rawNext || typeof rawNext !== "string") return fallback;

  const trimmed = rawNext.trim();
  if (!trimmed) return fallback;

  // Reject control characters / CR / LF / null bytes
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return fallback;

  // Must start with single forward slash and NOT `//` or `/\`
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }

  // Verify URL parsing against a dummy origin stays strictly on that origin
  try {
    const dummyOrigin = "https://jobvanta.internal";
    const parsed = new URL(trimmed, dummyOrigin);
    if (parsed.origin !== dummyOrigin) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Sanitizes a mobile OAuth relay target so OAuth codes can ONLY be forwarded
 * to JobVanta's native custom scheme (`jobvanta://`) or Expo Go (`exp://`).
 */
export function sanitizeMobileRedirect(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;

  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return null;

  const lower = trimmed.toLowerCase();
  const hasAllowedScheme = ALLOWED_MOBILE_SCHEMES.some((scheme) =>
    lower.startsWith(scheme)
  );
  if (!hasAllowedScheme) {
    return null;
  }

  try {
    // Validate syntactically well-formed URI
    new URL(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}
