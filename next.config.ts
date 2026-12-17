import type { NextConfig } from "next";
import merges from "./lib/university-merges.json";
import slugRedirects from "./lib/slug-redirects.json";
import unlistedRedirects from "./lib/unlisted-redirects.json";

// COST FIX (Oct 2026): the 301 /study/:country/:subject/:uni →
// /university/:uni/:subject was removed. Both ends are now gone pages (owner
// ruling 17 Oct: deleted, no redirects), so /study/... answers 410 Gone
// directly from proxy.ts instead of redirecting into another 410.
const nextConfig: NextConfig = {
  // RR-408 A5: the same university listed twice. Each merged slug goes, permanently (Next's permanent = 308), to the
  // page that was kept (lib/university-merges.json); the merged slug left the pages and the sitemap (lib/page-relations.ts).
  async redirects() {
    return [
      ...merges.merges.map((m) => ({
        source: `/university/${m.from}`,
        destination: `/university/${m.to}`,
        permanent: true,
      })),
      // RR-451 (owner, 17 Dec): the per-university subject pages are retired for good (dark since August, 410 since
      // October). Their subjects are a section of the university page, so an old subject URL leads there. One rule,
      // no pages: the site grows by one page per university, not ~4.4.
      { source: "/university/:slug/:subject/:origin", destination: "/university/:slug", permanent: true },
      { source: "/university/:slug/:subject", destination: "/university/:slug", permanent: true },
      // RR-451: a university whose slug changed with its name (a rename, e.g. University of Adelaide → Adelaide
      // University after its merger with UniSA) keeps its old URL: lib/slug-redirects.json, the same row under a new slug.
      ...slugRedirects.map((r) => ({
        source: `/university/${r.from}`,
        destination: `/university/${r.to}`,
        permanent: true,
      })),
      // RR-453: a row taken off the site because it is not a degree-awarding university (e.g. the Université de Lyon
      // ComUE) keeps its old URL alive: lib/unlisted-redirects.json sends it to its country page. The row stays in the
      // data with publishable:false (deactivate, never delete).
      ...unlistedRedirects.map((r) => ({
        source: `/university/${r.from}`,
        destination: r.to,
        permanent: true,
      })),
    ];
  },
  // RR-408 A8: the WebSite SearchAction lands on "/?q=…" (the home-page search runs it in the browser). That address
  // is a search view, not a page: never indexed. The home page itself stays indexable, with its canonical.
  async headers() {
    return [
      {
        source: "/",
        has: [{ type: "query", key: "q" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, follow" }],
      },
    ];
  },
};

export default nextConfig;
