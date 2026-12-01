import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/server/briefs/siteUrl";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/briefs/studio", "/briefs/studio/", "/api/", "/admin"],
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
