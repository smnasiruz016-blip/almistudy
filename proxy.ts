import { NextResponse, type NextRequest } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { REGION_PAGE_SLUGS } from "./lib/region-slugs";

// COST FIX (Oct 2026): the old programmatic pages are removed (owner ruling,
// 17 Oct: deleted, no redirects). Their URL families answer 410 Gone here,
// before any render, ISR write or build-time page:
//   /study/...              (country x subject, from-{origin} guides, old uni triples)
//   /subjects/{subject}
//   /regions/{region}
// NOT matched: /university/{slug} (kept), /universities, /universities/{country},
// /university/{slug}/{subject}(/{origin}) (RR-451: retired for good, now a 308 to the university page, next.config.ts),
// the home page, sitemaps, robots and assets.
//
// RR-408 A3/A8: the region pages of the home page's "Browse by region" (lib/region-slugs.ts, ten at most, prebuilt
// and static) pass through. Every other /regions/... (the old continents asia, south-america, anything else) stays
// 410 Gone, as the 17 Oct ruling set.
const LIVE_REGIONS = new Set<string>(REGION_PAGE_SLUGS.map((s) => `/regions/${s}`));

// RR-STUDY-FEES: /admin/... is for the owner. The browser asks for a password (any user name); it must equal
// STUDY_ADMIN_PASSWORD. Not set → closed, never open.
const digest = (s: string) => createHash("sha256").update(s).digest();
function ownerOnly(request: NextRequest) {
  const password = process.env.STUDY_ADMIN_PASSWORD;
  const headers = { "cache-control": "no-store", "x-robots-tag": "noindex" };
  if (!password) return new NextResponse("This page is not set up yet.", { status: 503, headers });
  const [scheme, value] = (request.headers.get("authorization") ?? "").split(" ");
  const given = scheme === "Basic" && value ? Buffer.from(value, "base64").toString("utf8") : "";
  const colon = given.indexOf(":");
  if (colon >= 0 && timingSafeEqual(digest(given.slice(colon + 1)), digest(password))) return NextResponse.next();
  return new NextResponse("Password needed.", { status: 401, headers: { ...headers, "www-authenticate": 'Basic realm="AlmiStudy admin", charset="UTF-8"' } });
}

export function proxy(request: NextRequest) {
  if (/^\/admin(\/|$)/.test(request.nextUrl.pathname)) return ownerOnly(request);
  if (LIVE_REGIONS.has(request.nextUrl.pathname.replace(/\/+$/, ""))) return NextResponse.next();
  return new NextResponse("410 Gone — this page has been removed.", {
    status: 410,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=86400",
      "x-robots-tag": "noindex",
    },
  });
}

export const config = {
  matcher: [
    "/study/:path+",
    "/subjects/:path+",
    "/regions/:path+",
    "/admin/:path*",
  ],
};
