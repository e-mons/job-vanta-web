import type { MetadataRoute } from "next";
import { PUBLIC_SITE_ORIGIN } from "@/utils/marketingHelpers";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin",
          "/admin/",
          "/api/",
          "/dashboard",
          "/dashboard/",
          "/auth/",
          "/payment-callback",
          "/billing",
          "/builder",
          "/preview/",
          "/resumes/",
        ],
      },
    ],
    sitemap: `${PUBLIC_SITE_ORIGIN}/sitemap.xml`,
    host: PUBLIC_SITE_ORIGIN,
  };
}
