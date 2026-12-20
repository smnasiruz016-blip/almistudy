// VISIBILITY PAGES GATE (RR-493).
//
//   npx tsx scripts/rr493-visibility-gate.mts
//
// AlmiVisibility published four pages into visibility-pages/ and counted them live, while this site had no route for that folder: all four
// answered 404. The route is app/(visibility)/[slug]/page.tsx. This gate refuses the build when a published page could not be shown:
//   1. every folder in visibility-pages/ has a file the route can read (a title and a <main>);
//   2. no such page takes an address the site already uses (the site's own page would win and the published one would never be seen);
//   3. the route exists, builds only those pages (dynamicParams = false) and runs none of the file's code;
//   4. the sitemap index names the pages' sitemap exactly when it has an address to give.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { indexableVisibilitySlugs, readVisibilityPage, visibilityPage, visibilitySlugs } from "../lib/visibility-pages";
import * as StaticIndex from "../lib/static-index";

const bad: string[] = [], dir = "visibility-pages", route = "app/(visibility)/[slug]/page.tsx";
const folders = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
const slugs = visibilitySlugs();
for (const f of folders) {
  const p = slugs.includes(f) ? visibilityPage(f) : null;
  if (!p) { bad.push(`${dir}/${f}: the route cannot show it (its name, its title or its <main> is missing)`); continue; }
  if (/<script|\son[a-z]+\s*=|javascript:/i.test(p.main)) bad.push(`${dir}/${f}: code of the page's own would run`);
}
const taken = new Set(StaticIndex.sitemapPaths().map((p) => p.split("/")[1]).filter(Boolean));
for (const n of readdirSync("app")) taken.add(n.replace(/\.[a-z]+$/, ""));
for (const s of slugs) if (taken.has(s)) bad.push(`/${s} is an address the site already uses`);
if (!existsSync(join(...route.split("/")))) bad.push(`${route} is missing: every page in ${dir}/ would answer 404`);
else { const t = readFileSync(route, "utf8"); if (!/export const dynamicParams = false/.test(t)) bad.push(`${route}: dynamicParams must be false`); if (!/generateStaticParams/.test(t)) bad.push(`${route}: no generateStaticParams`); }
const index = readFileSync("app/sitemap-index.xml/route.ts", "utf8");
if (!/indexableVisibilitySlugs\(\)\.length/.test(index) || !/sitemap-pages\.xml/.test(index)) bad.push("app/sitemap-index.xml does not name the pages' own sitemap");
// the reader itself: a page without a <main> is refused, and code is taken out (so check 1 can fail)
if (readVisibilityPage("a-page", "<head><title>T</title></head><body>x</body>") !== null) bad.push("the reader accepts a page with no <main>");
if (/script|onclick/.test(readVisibilityPage("a-page", '<head><title>T</title></head><main><p onclick="x()">a</p><script>b()</script></main>')?.main ?? "script")) bad.push("the reader keeps a page's code");

if (bad.length) { console.error("\n✗ VISIBILITY PAGES GATE FAILED\n"); for (const b of bad) console.error(`  ${b}`); console.error(""); process.exit(1); }
console.log(`✓ VISIBILITY PAGES GATE: ${slugs.length} published page(s) are served at their address; ${indexableVisibilitySlugs().length} of them in the sitemap (the others are marked noindex).`);
