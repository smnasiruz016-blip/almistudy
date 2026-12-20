import { indexableVisibilitySlugs } from "@/lib/visibility-pages";
import { LASTMOD } from "@/app/sitemap";

// RR-493: the AlmiVisibility pages (visibility-pages/<slug>/index.html, served at /<slug> by app/(visibility)/[slug]) as their own child
// sitemap, listed in /sitemap-index.xml only when it has an address to give. A page marked noindex (it needs more answers) is left out
// until a later version of its file drops the mark. The date is the site's constant LASTMOD, never the clock (see app/sitemap-index.xml).
export const dynamic = "force-static";

const SITE = "https://almistudy.almiworld.com";

export function GET(): Response {
  const urls = indexableVisibilitySlugs().map((slug) => `  <url>\n    <loc>${SITE}/${slug}</loc>\n    <lastmod>${LASTMOD.toISOString()}</lastmod>\n  </url>`).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
