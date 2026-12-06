/**
 * Cross-platform route translator between Mobile (Expo Router) canonical routes
 * stored in Supabase (`career_coach_messages`, `career_coach_action_items`, `push_notification_logs`)
 * and Web (Next.js App Router) routes.
 */

const EXACT_ROUTE_MAP: Record<string, string> = {
  "/(tabs)": "/dashboard",
  "/(tabs)/index": "/dashboard",
  "/(tabs)/builder": "/builder",
  "/(tabs)/jobs": "/jobs",
  "/(tabs)/applications": "/applications",
  "/(tabs)/saved": "/jobs/saved",
  "/(tabs)/profile": "/dashboard/settings",
  "/notifications": "/dashboard/notifications",
  "/notifications/settings": "/dashboard/notifications?tab=settings",
  "/coach": "/dashboard/coach",
  "/subscription": "/dashboard/billing",
  "/support": "/dashboard/support",
};

const SAFE_WEB_PREFIXES = [
  "/dashboard",
  "/builder",
  "/jobs",
  "/applications",
  "/cover-letter",
  "/resumes",
  "/billing",
  "/pricing",
];

/**
 * Translates any Mobile/canonical internal route into a safe Next.js Web route.
 * Returns `null` if the input is empty or not a recognized safe internal path.
 */
export function resolveWebRoute(route?: string | null): string | null {
  if (!route || typeof route !== "string") return null;
  const trimmed = route.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;

  const qIdx = trimmed.indexOf("?");
  const rawPath = (qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed).replace(/\/+$/, "") || "/";
  const query = qIdx >= 0 ? trimmed.slice(qIdx) : "";

  if (EXACT_ROUTE_MAP[rawPath]) {
    const mapped = EXACT_ROUTE_MAP[rawPath];
    if (!query) return mapped;
    return mapped.includes("?") ? `${mapped}&${query.slice(1)}` : `${mapped}${query}`;
  }

  // Handle dynamic Expo routes or direct Web routes
  if (rawPath.startsWith("/(tabs)/")) {
    const stripped = rawPath.replace(/^\/\(tabs\)/, "");
    return resolveWebRoute(`${stripped}${query}`);
  }

  if (rawPath.startsWith("/coach/")) {
    return `/dashboard/coach${query}`;
  }

  if (rawPath.startsWith("/support/")) {
    return `/dashboard/support${query}`;
  }

  if (SAFE_WEB_PREFIXES.some((prefix) => rawPath === prefix || rawPath.startsWith(`${prefix}/`))) {
    return `${rawPath}${query}`;
  }

  return null;
}

/**
 * Translates a Web route back to a Mobile Expo Router route if ever needed.
 */
export function resolveMobileRoute(route?: string | null): string | null {
  if (!route || typeof route !== "string") return null;
  const trimmed = route.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;

  const qIdx = trimmed.indexOf("?");
  const rawPath = (qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed).replace(/\/+$/, "") || "/";
  const query = qIdx >= 0 ? trimmed.slice(qIdx) : "";

  switch (rawPath) {
    case "/dashboard":
      return `/(tabs)${query}`;
    case "/builder":
      return `/(tabs)/builder${query}`;
    case "/jobs":
      return `/(tabs)/jobs${query}`;
    case "/jobs/saved":
      return `/(tabs)/saved${query}`;
    case "/applications":
      return `/(tabs)/applications${query}`;
    case "/dashboard/coach":
      return `/coach${query}`;
    case "/dashboard/settings":
      return `/(tabs)/profile${query}`;
    case "/dashboard/notifications":
      return query.includes("tab=settings") ? "/notifications/settings" : `/notifications${query}`;
    case "/dashboard/billing":
      return `/subscription${query}`;
    case "/dashboard/support":
      return `/support${query}`;
    default:
      return `${rawPath}${query}`;
  }
}
