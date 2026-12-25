// RR-453 data gate (18 Dec 2026): batch 2 (Canada, Japan, South Korea, Poland, Netherlands, Belgium, Ireland, France,
// Russia, Austria, Switzerland, Portugal) and the corrections to rows already listed, kept true.
//
//   E1 IDENTITY  no RR-453 row repeats a listed name in its country, or the official website domain of another listed row
//   E2 FIELDS    every RR-453 row: country = its first categoryTag, the country's incumbent region, a city, an official
//                website, accreditation fields, subjects only from the canonical labels, publishable, lastVerified
//   E3 WORDS     no banned marketing word in any RR-453 row (the official name "Interdisciplinary Transformation University
//                Austria" is allowed; its notes are not)
//   E4 HELD      no held-back or dropped record is listed: Portuguese institutions with no current A3ES decision on a3es.pt,
//                records without a confirmed city or website, INSA Rennes (a component of the Université de Rennes) and
//                Gangneung-Wonju (merged into Kangwon)
//   E5 FIXES     The University of Osaka; TMU/OMU/AIU never "national university corporation"; K-ARTS under the Ministry of
//                Culture, Sports and Tourism; Sungkyunkwan on skku.edu; AMS and Vlerick never "Research university";
//                Toulouse a university, not a federation; Franche-Comté → Université Marie et Louis Pasteur with a 308;
//                the Université de Lyon ComUE unlisted and its URL sent to the France page (served by next.config.ts)
//   E6 HIDDEN    (25 Dec 2026, owner) a duplicate card is merged into the kept one, a closed or non-university card is unlisted:
//                the row stays in the data, the kept card is listed in the same country, no chain of redirects, and none
//                of the cards hidden that day comes back
//
//   npx tsx scripts/rr453-data-gate.mts            → GREEN or RED with the rule that failed
//   npx tsx scripts/rr453-data-gate.mts --red=all  → each injected fault must turn the gate RED by its own rule
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
type Row = {
  id: string; slug: string; name: string; city: string | null; region: string; publishable?: boolean; lastVerified?: string;
  country: { iso2: string; name: string; slug: string }; accreditationBody?: string | null; accreditationRegistryUrl?: string | null;
  verificationStatus?: string | null; studentNotes?: string | null; categoryTags?: string[]; subjects?: string[];
  officialWebsite?: string | null; source?: { title?: string };
};
type Redirect = { from: string; to: string; id: string };
type Merge = { from: string; to: string; fromId: string; toId: string };
type World = { rows: Row[]; redirects: Redirect[]; unlisted: Redirect[]; merges: Merge[]; nextConfig: string };
const load = (): World => ({
  rows: JSON.parse(readFileSync(join(ROOT, "lib", "universities-publishable.json"), "utf8")),
  redirects: JSON.parse(readFileSync(join(ROOT, "lib", "slug-redirects.json"), "utf8")),
  unlisted: JSON.parse(readFileSync(join(ROOT, "lib", "unlisted-redirects.json"), "utf8")),
  merges: JSON.parse(readFileSync(join(ROOT, "lib", "university-merges.json"), "utf8")).merges,
  nextConfig: readFileSync(join(ROOT, "next.config.ts"), "utf8"),
});
// hidden on 25 Dec 2026 (owner): the duplicate → the card that stays; and the cards that are closed or not a university
const MERGED_25DEC: Record<string, string> = {
  UNI_1132: "UNI_6694", UNI_1134: "UNI_6671", UNI_1127: "UNI_6677", UNI_1155: "UNI_6695", UNI_1142: "UNI_6683",
  UNI_1174: "UNI_7232", UNI_1371: "UNI_5491", UNI_5518: "UNI_1648", UNI_5512: "UNI_1635", UNI_6479: "UNI_1348",
};
const UNLISTED_25DEC = ["UNI_1649", "UNI_1359", "UNI_1355", "UNI_1354", "UNI_1357", "UNI_1360"];
const isNew = (r: Row) => r.source?.title?.includes("official registry batch RR-453") === true;
const EXPECTED = 721; // 737 offered: 14 held back, 2 dropped
const COUNTRY: Record<string, [string, string]> = {
  Canada: ["canada", "North America"], Japan: ["japan", "Asia"], "South Korea": ["south-korea", "Asia"], Poland: ["poland", "Europe"],
  Netherlands: ["netherlands", "Europe"], Belgium: ["belgium", "Europe"], Ireland: ["ireland", "Europe"], France: ["france", "Europe"],
  Russia: ["russia", "Europe"], Austria: ["austria", "Europe"], Switzerland: ["switzerland", "Europe"], Portugal: ["portugal", "Europe"],
};
const LABELS = new Set(["Arts & Humanities", "Social Sciences", "Business & Management", "Law", "Natural Sciences", "Engineering & Technology", "Computer Science & IT", "Medicine & Health Sciences", "Education", "Agriculture & Environment", "Architecture & Design", "Mathematics & Statistics"]);
const BANNED = /\b(discover\w*|unlock\w*|dream\w*|transform\w*|empower\w*|journey\w*|aspir\w*|world-class|limitless)\b/i;
const OFFICIAL_NAME_EXEMPT = /Interdisciplinary Transformation University Austria/;
// held back or dropped in RR-453 (C:\Projects\_handoffs\RR-453_report.md): never listed until a later batch confirms them
const NOT_LISTED = [
  /Universidade dos Açores/, /Escola Superior Náutica Infante D\. Henrique/, /Universidade Fernando Pessoa/, /Universidade Portucalense/,
  /Universidade Autónoma de Lisboa/, /Universidade da Maia/, /^Atlântica – Instituto Universitário/, /福岡女子大学/,
  /Faculteit voor Protestantse Godgeleerdheid|Faculty for Protestant Theology and Religious Studies/, /Ивановский государственный медицинский/,
  /^Pädagogische Hochschule Vorarlberg/, /^OST – Ostschweizer Fachhochschule/, /^Kalaidos Fachhochschule/, /^HEP-BEJUNE/,
  /^INSA Rennes/, /국립강릉원주대학교/,
];
const host = (u?: string | null) => { try { return new URL(u ?? "").hostname.toLowerCase().replace(/^www\d?\./, "").replace(/^(en|eng|english|global|international)\./, ""); } catch { return null; } };

function check(w: World): [string, string][] {
  const bad: [string, string][] = [];
  const listed = w.rows.filter((r) => r.publishable !== false);
  const nu = w.rows.filter(isNew);
  // one pass over the listed rows: website domain → rows, and country|name → rows (the per-row scan was 7M URL parses)
  const byHost = new Map<string, Row[]>();
  const byName = new Map<string, number>();
  for (const o of listed) {
    const h = host(o.officialWebsite);
    if (h) byHost.set(h, [...(byHost.get(h) ?? []), o]);
    byName.set(`${o.country.slug}|${o.name}`, (byName.get(`${o.country.slug}|${o.name}`) ?? 0) + 1);
  }
  if (nu.length !== EXPECTED) bad.push(["E2", `${nu.length} RR-453 rows, expected ${EXPECTED} (737 offered, 14 held back, 2 dropped)`]);
  for (const r of nu) {
    if ((byName.get(`${r.country.slug}|${r.name}`) ?? 0) > (r.publishable !== false ? 1 : 0)) bad.push(["E1", `"${r.name}" already listed in ${r.country.slug}`]);
    const h = host(r.officialWebsite);
    const same = h && (byHost.get(h) ?? []).find((o) => o !== r);
    if (same) bad.push(["E1", `${r.id} "${r.name}" shares its website ${h} with ${same.id} "${same.name}"`]);
    const c = COUNTRY[r.categoryTags?.[0] ?? ""];
    if (!c || r.country?.slug !== c[0] || r.country?.name !== r.categoryTags?.[0]) bad.push(["E2", `${r.id} "${r.name}": country ${r.country?.slug} is not its first categoryTag "${r.categoryTags?.[0]}"`]);
    else if (r.region !== c[1]) bad.push(["E2", `${r.id}: region ${r.region}, the ${c[0]} incumbents are ${c[1]}`]);
    if (!r.city) bad.push(["E2", `${r.id} "${r.name}": no city (a record without a confirmed city is held back)`]);
    if (!r.officialWebsite || !/^https?:\/\//.test(r.officialWebsite)) bad.push(["E2", `${r.id} "${r.name}": no official website (held back, never guessed)`]);
    for (const f of ["accreditationBody", "accreditationRegistryUrl", "verificationStatus"] as const) if (!r[f]) bad.push(["E2", `${r.id} "${r.name}": no ${f}`]);
    const off = (r.subjects ?? []).filter((s) => !LABELS.has(s));
    if (off.length) bad.push(["E2", `${r.id} "${r.name}": subject label(s) outside the canonical list: ${off.join(", ")}`]);
    if (r.publishable !== true || r.lastVerified !== "2026-12-18") bad.push(["E2", `${r.id}: publishable/lastVerified not set`]);
    const text = [r.name.replace(OFFICIAL_NAME_EXEMPT, ""), r.studentNotes ?? "", ...(r.categoryTags ?? []), ...(r.subjects ?? [])].join(" · ");
    const m = text.match(BANNED);
    if (m) bad.push(["E3", `${r.id} "${r.name}": banned word "${m[0]}"`]);
  }
  for (const re of NOT_LISTED) for (const r of listed.filter((x) => re.test(x.name))) bad.push(["E4", `${r.id} "${r.name}" is listed, but RR-453 held it back or dropped it`]);
  const byId = (id: string) => w.rows.find((r) => r.id === id);
  const osaka = byId("UNI_0068");
  if (!osaka?.name.startsWith("The University of Osaka")) bad.push(["E5", `UNI_0068 is "${osaka?.name}", not The University of Osaka`]);
  for (const id of ["UNI_1112", "UNI_1113", "UNI_1120"]) {
    const r = byId(id);
    if (!r || /national university corporation|国立大学法人/i.test(JSON.stringify(r)) || !/公立大学法人|東京都公立大学法人/.test(r.accreditationBody ?? "")) bad.push(["E5", `${id} ${r?.name}: must name its local-government corporation and never "national university corporation"`]);
  }
  const karts = byId("UNI_1437");
  if (!karts || !/^Ministry of Culture, Sports and Tourism/.test(karts.accreditationBody ?? "") || (karts.categoryTags ?? []).some((t) => /^Ministry of Education\b/.test(t))) bad.push(["E5", "K-ARTS must be under the Ministry of Culture, Sports and Tourism (text and tags)"]);
  if (host(byId("UNI_1415")?.officialWebsite) !== "skku.edu") bad.push(["E5", "Sungkyunkwan's website must be its own domain, skku.edu"]);
  for (const id of ["UNI_1847", "UNI_1848"]) if ((byId(id)?.categoryTags ?? []).some((t) => /research university/i.test(t))) bad.push(["E5", `${id} is a business school, never "Research university"`]);
  const tls = byId("UNI_2017");
  if (!tls || /federation/i.test(tls.name) || (tls.categoryTags ?? []).some((t) => /federation/i.test(t)) || host(tls.officialWebsite) !== "utoulouse.fr") bad.push(["E5", "the Université de Toulouse must be the university (EPE) on utoulouse.fr, not a federation"]);
  // the renamed rows keep no trace of the old identity: not in subjects, not in the source the page cites
  if (tls && /federation/i.test(JSON.stringify([tls.subjects, tls.source]))) bad.push(["E5", "the Université de Toulouse page still says Federation (subjects or cited source)"]);
  const umlp = byId("UNI_2026");
  const umlpR = w.redirects.find((r) => r.from === "university-of-franche-comte");
  if (!umlp?.name.startsWith("Université Marie et Louis Pasteur") || umlpR?.to !== umlp.slug || umlpR?.id !== "UNI_2026" || /Franche-Comt/.test(umlp.source?.title ?? "")) bad.push(["E5", "Franche-Comté must be the Université Marie et Louis Pasteur, and its old URL must lead there"]);
  const lyon = byId("UNI_2011");
  const lyonR = w.unlisted.find((r) => r.id === "UNI_2011");
  if (!lyon || lyon.publishable !== false || lyonR?.from !== lyon.slug || lyonR?.to !== "/universities/france") bad.push(["E5", "the Université de Lyon ComUE must be unlisted and its URL sent to /universities/france"]);
  for (const u of w.unlisted) {
    const r = byId(u.id);
    if (!r || r.publishable !== false || r.slug !== u.from) bad.push(["E5", `unlisted redirect ${u.from}: its row ${u.id} must exist, be unlisted and keep that slug`]);
    if (!/^\/universities\/[a-z-]+$/.test(u.to)) bad.push(["E5", `unlisted redirect ${u.from} → ${u.to} is not a country page`]);
  }
  if (!/import unlistedRedirects from "\.\/lib\/unlisted-redirects\.json"/.test(w.nextConfig) || !/\.\.\.unlistedRedirects\.map\(/.test(w.nextConfig)) bad.push(["E5", "next.config.ts does not serve lib/unlisted-redirects.json"]);
  const rowOf = new Map(w.rows.map((r) => [r.id, r]));
  const gone = new Set([...w.merges.map((m) => m.from), ...w.unlisted.map((u) => u.from), ...w.redirects.map((r) => r.from)]);
  for (const m of w.merges) {
    const f = rowOf.get(m.fromId), t = rowOf.get(m.toId);
    if (!f || f.slug !== m.from) bad.push(["E6", `merged ${m.from}: its row ${m.fromId} must stay in the data with that slug`]);
    if (!t || t.slug !== m.to || t.publishable === false) bad.push(["E6", `merged ${m.from} → ${m.to}: the kept card ${m.toId} is not listed`]);
    if (f && t && f.country.slug !== t.country.slug) bad.push(["E6", `merged ${m.from} → ${m.to}: two different countries`]);
    if (gone.has(m.to)) bad.push(["E6", `merged ${m.from} → ${m.to}: the kept card is itself sent on (a chain)`]);
  }
  for (const [f, t] of Object.entries(MERGED_25DEC)) if (!w.merges.some((m) => m.fromId === f && m.toId === t)) bad.push(["E6", `${f} is a duplicate of ${t} and must stay merged into it`]);
  for (const id of UNLISTED_25DEC) {
    const r = rowOf.get(id), u = w.unlisted.find((x) => x.id === id);
    if (!r || r.publishable !== false || u?.to !== `/universities/${r.country.slug}`) bad.push(["E6", `${id} is closed or not a university: unlisted, its URL sent to its country page`]);
  }
  return bad;
}

const nth = (w: World, k: number) => w.rows.filter(isNew)[k];
const FAULTS: Record<string, [string, (w: World) => void]> = {
  "same-website": ["E1", (w) => { nth(w, 5).officialWebsite = w.rows.find((r) => r.id === "UNI_0068")!.officialWebsite; }],
  "dup-name": ["E1", (w) => { const n = nth(w, 40); n.name = w.rows.find((r) => !isNew(r) && r.country.slug === n.country.slug && r.publishable !== false)!.name; }],
  "no-city": ["E2", (w) => { nth(w, 100).city = null; }],
  "wrong-country": ["E2", (w) => { const r = w.rows.filter(isNew).find((x) => x.country.slug === "ireland")!; r.country = { iso2: "NL", name: "Netherlands", slug: "netherlands" }; }],
  "bad-label": ["E2", (w) => { nth(w, 200).subjects = ["Pharmacy"]; }],
  "banned-word": ["E3", (w) => { const r = nth(w, 300); r.studentNotes = `${r.studentNotes} Unlock your future here.`; }],
  "held-listed": ["E4", (w) => { const r = nth(w, 700); r.name = "Universidade da Maia"; }],
  "insa-rennes": ["E4", (w) => { const r = nth(w, 650); r.name = "INSA Rennes (Institut national des sciences appliquées de Rennes)"; }],
  "osaka-old-name": ["E5", (w) => { w.rows.find((r) => r.id === "UNI_0068")!.name = "Osaka University (Handai / 大阪大学)"; }],
  "karts-moe": ["E5", (w) => { w.rows.find((r) => r.id === "UNI_1437")!.categoryTags!.push("Ministry of Education + KCUE accredited"); }],
  "tmu-national": ["E5", (w) => { const r = w.rows.find((x) => x.id === "UNI_1112")!; r.accreditationBody = `${r.accreditationBody} Run by a national university corporation.`; }],
  "lyon-listed": ["E5", (w) => { w.rows.find((r) => r.id === "UNI_2011")!.publishable = true; }],
  "alhosn-listed": ["E6", (w) => { w.rows.find((r) => r.id === "UNI_1649")!.publishable = true; }],
  "merge-undone": ["E6", (w) => { w.merges = w.merges.filter((m) => m.fromId !== "UNI_1132"); }],
  "merged-row-deleted": ["E6", (w) => { w.rows = w.rows.filter((r) => r.id !== "UNI_1174"); }],
  "kept-card-hidden": ["E6", (w) => { w.rows.find((r) => r.id === "UNI_6671")!.publishable = false; }],
  "merge-chain": ["E6", (w) => { w.merges.push({ from: "university-of-hail", to: "king-saud-university", fromId: "UNI_5491", toId: "UNI_0096" }); }],
  "unlisted-unserved": ["E5", (w) => { w.nextConfig = w.nextConfig.replace("...unlistedRedirects.map(", "...[].map("); }],
  "toulouse-subject": ["E5", (w) => { w.rows.find((r) => r.id === "UNI_2017")!.subjects = ["Federation - all subjects via constituent institutions"]; }],
  "toulouse-federation": ["E5", (w) => { w.rows.find((r) => r.id === "UNI_2017")!.name = "Université de Toulouse (Federation)"; }],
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
    if (hit.length) { ok++; console.log(`RED   --red=${n.padEnd(20)} → ${rule}  ${hit[0][1].slice(0, 110)}`); } else console.log(`✗ --red=${n} did NOT turn ${rule} red`);
  }
  if (ok !== names.length) process.exit(1);
  console.log(`✓ all ${ok} injected fault(s) turned the gate RED by their own rule`);
} else {
  const w = load();
  const bad = check(w);
  console.log(`=== RR-453 data gate — ${w.rows.length} rows · ${w.rows.filter(isNew).length} from RR-453 · ${w.unlisted.length} unlisted redirect(s) ===`);
  if (bad.length) { for (const [r, m] of bad.slice(0, 30)) console.error(`✗ ${r}  ${m}`); console.error(`RED — ${bad.length} problem(s)`); process.exit(1); }
  console.log("✓ E1 no repeated name or website · E2 every new row complete · E3 no banned word · E4 held-back rows unlisted · E5 corrections hold · E6 hidden cards stay hidden, kept cards listed");
}
