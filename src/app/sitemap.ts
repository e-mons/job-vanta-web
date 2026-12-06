import type { MetadataRoute } from "next";
import {
  PUBLIC_SITE_ORIGIN,
  PUBLIC_SITEMAP_ROUTES,
} from "@/utils/marketingHelpers";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return PUBLIC_SITEMAP_ROUTES.map((route) => ({
    url: `${PUBLIC_SITE_ORIGIN}${route.path === "/" ? "" : route.path}`,
    lastModified: now,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
