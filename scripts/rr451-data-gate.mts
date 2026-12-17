// RR-451 data gate (17 Dec 2026): the South Africa / Australia / UK / Germany / Italy registry batch, kept true.
//
//   D1 IDENTITY  no duplicate id or slug in the whole dataset; no duplicate name within one country and city among the
//                LISTED rows (publishable, not an RR-408 merged duplicate); no RR-451
//                row's name equal to another row's name in the same country
//   D2 FIELDS    every RR-451 row has country {iso2,name,slug}, the country's incumbent region, accreditationBody,
//                accreditationRegistryUrl, verificationStatus, publishable true, lastVerified 2026-12-17
//   D3 WORDS     no banned marketing word in any RR-451 row (discover, unlock, dream, transform, empower, journey, aspire,
//                world-class, limitless)
//   D4 RENAMES   lib/slug-redirects.json: every `from` is no longer a live slug and every `to` is one, and next.config.ts
//                serves them; the University of Adelaide's old URL leads to Adelaide University, whose row kept UNI_0213
//                (merged, not added twice)
//
//   npx tsx scripts/rr451-data-gate.mts            → GREEN or RED with the rule that failed
//   npx tsx scripts/rr451-data-gate.mts --red=all  → each injected fault must turn the gate RED by its own rule
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
type Row = {
  id: string; slug: string; name: string; city: string | null; region: string; publishable?: boolean; lastVerified?: string;
  country: { iso2: string; name: string; slug: string }; accreditationBody?: string | null; accreditationRegistryUrl?: string | null;
  verificationStatus?: string | null; studentNotes?: string | null; categoryTags?: string[]; subjects?: string[]; source?: { title?: string };
};
type World = { rows: Row[]; redirects: { from: string; to: string; id: string }[]; nextConfig: string; merged: Set<string> };
const load = (): World => ({
  rows: JSON.parse(readFileSync(join(ROOT, "lib", "universities-publishable.json"), "utf8")),
  redirects: existsSync(join(ROOT, "lib", "slug-redirects.json")) ? JSON.parse(readFileSync(join(ROOT, "lib", "slug-redirects.json"), "utf8")) : [],
  nextConfig: readFileSync(join(ROOT, "next.config.ts"), "utf8"),
  // RR-408 A5: a merged duplicate keeps its row (deactivate, never delete) but leaves the pages; it is not a live listing
  merged: new Set((JSON.parse(readFileSync(join(ROOT, "lib", "university-merges.json"), "utf8")).merges as { fromId: string }[]).map((m) => m.fromId)),
});
const isNew = (r: Row) => r.source?.title?.includes("official registry batch RR-451") === true;
const REGION: Record<string, string> = { "south-africa": "Africa", australia: "Oceania", "united-kingdom": "Europe", germany: "Europe", italy: "Europe" };
const BANNED = /\b(discover\w*|unlock\w*|dream\w*|transform\w*|empower\w*|journey\w*|aspir\w*|world-class|limitless)\b/i;

function check(w: World): [string, string][] {
  const bad: [string, string][] = [];
  const count = (k: (r: Row) => string) => { const m = new Map<string, number>(); for (const r of w.rows) m.set(k(r), (m.get(k(r)) ?? 0) + 1); return [...m].filter(([, n]) => n > 1).map(([x]) => x); };
  for (const x of count((r) => r.id)) bad.push(["D1", `duplicate id ${x}`]);
  for (const x of count((r) => r.slug)) bad.push(["D1", `duplicate slug ${x} (${w.rows.filter((r) => r.slug === x).map((r) => r.id).join(",")})`]);
  // Owner, 17 Dec: the clash is fixed, not exempted. Jordan UNI_0618 and Lebanon UNI_1229 each have their own slug, and
  // the old shared URL leads to the Jordan row.
  const jo = w.rows.find((r) => r.id === "UNI_0618"), lb = w.rows.find((r) => r.id === "UNI_1229");
  const meu = w.redirects.find((r) => r.from === "middle-east-university");
  if (!jo || !lb || jo.slug === lb.slug || meu?.to !== jo.slug || meu?.id !== "UNI_0618") bad.push(["D1", "Middle East University: Jordan and Lebanon must have distinct slugs, and the old URL must lead to the Jordan row"]);
  const listed = w.rows.filter((r) => r.publishable !== false && !w.merged.has(r.id));
  const countL = (k: (r: Row) => string) => { const m = new Map<string, number>(); for (const r of listed) m.set(k(r), (m.get(k(r)) ?? 0) + 1); return [...m].filter(([, n]) => n > 1).map(([x]) => x); };
  for (const x of countL((r) => `${r.country.slug}|${r.city ?? ""}|${r.name}`)) bad.push(["D1", `duplicate name in one country and city: ${x}`]);
  const nu = w.rows.filter(isNew);
  if (nu.length !== 255) bad.push(["D2", `${nu.length} RR-451 rows, expected 255 (256 offered, Adelaide merged into UNI_0213)`]);
  for (const r of nu) {
    if (w.rows.some((o) => o !== r && o.country.slug === r.country.slug && o.name === r.name)) bad.push(["D1", `"${r.name}" already listed in ${r.country.slug}`]);
    const c = r.country;
    if (!c?.iso2 || !c.name || !REGION[c.slug]) bad.push(["D2", `${r.id}: country object incomplete or not one of the five`]);
    else if (r.region !== REGION[c.slug]) bad.push(["D2", `${r.id}: region ${r.region}, the ${c.slug} incumbents are ${REGION[c.slug]}`]);
    for (const f of ["accreditationBody", "accreditationRegistryUrl", "verificationStatus"] as const) if (!r[f]) bad.push(["D2", `${r.id} "${r.name}": no ${f}`]);
    if (r.publishable !== true || r.lastVerified !== "2026-12-17") bad.push(["D2", `${r.id}: publishable/lastVerified not set`]);
    const text = [r.name, r.studentNotes ?? "", ...(r.categoryTags ?? []), ...(r.subjects ?? [])].join(" · ");
    const m = text.match(BANNED);
    if (m) bad.push(["D3", `${r.id} "${r.name}": banned word "${m[0]}"`]);
  }
  const slugs = new Set(w.rows.map((r) => r.slug));
  for (const rd of w.redirects) {
    if (slugs.has(rd.from)) bad.push(["D4", `redirect source ${rd.from} is still a live slug (the old page would shadow the redirect)`]);
    const t = w.rows.find((r) => r.slug === rd.to);
    if (!t) bad.push(["D4", `redirect target ${rd.to} is not a live slug (the old URL would land on a 404)`]);
    else if (t.id !== rd.id) bad.push(["D4", `redirect ${rd.from} → ${rd.to} names ${rd.id}, the target row is ${t.id}`]);
  }
  const adl = w.redirects.find((r) => r.from === "university-of-adelaide");
  const row = w.rows.find((r) => r.id === "UNI_0213");
  if (!adl || adl.to !== "adelaide-university" || row?.slug !== "adelaide-university" || row?.name !== "Adelaide University") bad.push(["D4", "the University of Adelaide's old URL does not lead to Adelaide University on UNI_0213"]);
  if (w.rows.filter((r) => /^Adelaide University$|^University of Adelaide$/.test(r.name)).length !== 1) bad.push(["D4", "Adelaide is listed more than once (merge, never add twice)"]);
  if (!/import slugRedirects from "\.\/lib\/slug-redirects\.json"/.test(w.nextConfig) || !/\.\.\.slugRedirects\.map\(/.test(w.nextConfig)) bad.push(["D4", "next.config.ts does not serve lib/slug-redirects.json"]);
  return bad;
}

const FAULTS: Record<string, [string, (w: World) => void]> = {
  "dup-slug": ["D1", (w) => { const n = w.rows.find(isNew)!; w.rows.push({ ...n, id: "UNI_9999" }); }],
  "dup-name": ["D1", (w) => { const n = w.rows.filter(isNew)[3]; const o = w.rows.find((r) => !isNew(r) && r.country.slug === n.country.slug)!; n.name = o.name; }],
  "no-registry": ["D2", (w) => { w.rows.filter(isNew)[10].accreditationRegistryUrl = null; }],
  "wrong-region": ["D2", (w) => { w.rows.filter(isNew).find((r) => r.country.slug === "australia")!.region = "Asia"; }],
  "banned-word": ["D3", (w) => { const r = w.rows.filter(isNew)[20]; r.studentNotes = `${r.studentNotes} Discover your dream campus.`; }],
  "adelaide-404": ["D4", (w) => { w.rows.find((r) => r.id === "UNI_0213")!.slug = "the-university-of-adelaide-new"; }],
  "adelaide-twice": ["D4", (w) => { const r = w.rows.find((x) => x.id === "UNI_0213")!; w.rows.push({ ...r, id: "UNI_9998", slug: "adelaide-university-2" }); }],
  "meu-clash": ["D1", (w) => { w.rows.find((r) => r.id === "UNI_1229")!.slug = w.rows.find((r) => r.id === "UNI_0618")!.slug; }],
  "meu-to-lebanon": ["D1", (w) => { const m = w.redirects.find((r) => r.from === "middle-east-university")!; m.to = "middle-east-university-lebanon"; m.id = "UNI_1229"; }],
  "redirect-unserved":["D4", (w) => { w.nextConfig = w.nextConfig.replace("...slugRedirects.map(", "...[].map("); }],
};

const red = process.argv.find((a) => a.startsWith("--red="))?.slice(6);
if (red) {
  const names = red === "all" ? Object.keys(FAULTS) : red.split(",");
  let ok = 0;
  for (const n of names) {
    const [rule, inject] = FAULTS[n];
    const w = load();
    inject(w);
    const hit = check(w).filter(([r]) => r === rule);
    if (hit.length) { ok++; console.log(`RED   --red=${n.padEnd(18)} → ${rule}  ${hit[0][1].slice(0, 110)}`); } else console.log(`✗ --red=${n} did NOT turn ${rule} red`);
  }
  if (ok !== names.length) process.exit(1);
  console.log(`✓ all ${ok} injected fault(s) turned the gate RED by their own rule`);
} else {
  const w = load();
  const bad = check(w);
  console.log(`=== RR-451 data gate — ${w.rows.length} rows · ${w.rows.filter(isNew).length} from RR-451 · ${w.redirects.length} slug redirect(s) ===`);
  if (bad.length) { for (const [r, m] of bad.slice(0, 30)) console.error(`✗ ${r}  ${m}`); console.error(`RED — ${bad.length} problem(s)`); process.exit(1); }
  console.log("✓ D1 no duplicate id / slug / name · D2 every new row complete · D3 no banned word · D4 renamed URLs redirect, Adelaide merged once");
}
