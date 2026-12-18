// RR-457 data gate (18 Dec 2026): AlmiStudy batch 3, United States, kept true.
//
//   U1 IDENTITY  no RR-457 row repeats a listed US name, slug, IPEDS unit or the website domain of another listed row; the
//                two Lincoln Universities (Pennsylvania, Missouri) have distinct slugs
//   U2 FIELDS    every RR-457 row: United States first, region North America, a city, an official website, one of the six
//                US institutional accreditors, a registry link on the accreditor's own site, the institution's own site or
//                the federal College Scorecard record, subjects only from the canonical labels, publishable, lastVerified
//   U3 WORDS     no banned marketing word in any RR-457 row
//   U4 HELD      no held-back or dropped record is listed (for-profit, not four-year, private under about 3,000, no
//                confirmed accreditor, website that did not open, not found in the federal data)
//   U5 TAGS      "HBCU" only with the federal HBCU sentence; never a CHEA page as the accreditation source
//
//   npx tsx scripts/rr457-data-gate.mts            → GREEN or RED with the rule that failed
//   npx tsx scripts/rr457-data-gate.mts --red=all  → each injected fault must turn the gate RED by its own rule
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
type Row = {
  id: string; slug: string; name: string; city: string | null; region: string; publishable?: boolean; lastVerified?: string;
  country: { iso2: string; name: string; slug: string }; accreditationBody?: string | null; accreditationRegistryUrl?: string | null;
  verificationStatus?: string | null; studentNotes?: string | null; categoryTags?: string[]; subjects?: string[];
  officialWebsite?: string | null; source?: { id?: string; title?: string; url?: string };
};
type World = { rows: Row[] };
const load = (): World => ({ rows: JSON.parse(readFileSync(join(ROOT, "lib", "universities-publishable.json"), "utf8")) });
const isNew = (r: Row) => r.source?.title?.includes("official registry batch RR-457") === true;
const EXPECTED = 289; // 289 listed: 53 held back, 0 dropped, 7 already listed
const ACCREDITORS = [
  "Middle States Commission on Higher Education (MSCHE)", "New England Commission of Higher Education (NECHE)", "Higher Learning Commission (HLC)",
  "The Commission on Colleges and Universities (formerly Southern Association of Colleges and Schools Commission on Colleges, SACSCOC)",
  "Northwest Commission on Colleges and Universities (NWCCU)", "WASC Senior College and University Commission (WSCUC)",
];
const ACC_HOST = /(^|\.)(msche\.org|neche\.org|hlcommission\.org|wscuc\.org|nwccu\.org|commissioncu\.org|sacscoc\.org|collegescorecard\.ed\.gov)$/;
const LABELS = new Set(["Arts & Humanities", "Social Sciences", "Business & Management", "Law", "Natural Sciences", "Engineering & Technology", "Computer Science & IT", "Medicine & Health Sciences", "Education", "Agriculture & Environment", "Architecture & Design", "Mathematics & Statistics"]);
const BANNED = /\b(discover\w*|unlock\w*|dream\w*|transform\w*|empower\w*|journey\w*|aspir\w*|world-class|limitless)\b/i;
// held back or dropped in RR-457 (C:\Projects\_handoffs\RR-457_report.md): never listed until a later batch confirms them
const NOT_LISTED: string[] = [
  "Azusa Pacific University",
  "Bentley University",
  "Biola University",
  "Boston College",
  "Brigham Young University",
  "Brigham Young University-Idaho",
  "Butler University",
  "California Baptist University",
  "California Lutheran University",
  "Chapman University",
  "Colorado Christian University",
  "Commonwealth University of Pennsylvania",
  "Fairfield University",
  "Florida Institute of Technology",
  "Florida Polytechnic University",
  "Florida Southern College",
  "Furman University",
  "Gardner-Webb University",
  "George Fox University",
  "Gonzaga University",
  "Indiana Wesleyan University",
  "Kennesaw State University",
  "Lewis & Clark College",
  "Loyola Marymount University",
  "Mercy University",
  "Middle Georgia State University",
  "Montana State University Billings",
  "Northeastern University",
  "Pacific University",
  "Pennsylvania Western University (PennWest)",
  "Pepperdine University",
  "Point Loma Nazarene University",
  "Purdue University Northwest",
  "Rochester Institute of Technology",
  "SUNY Cobleskill",
  "SUNY Polytechnic Institute",
  "Santa Clara University",
  "Seattle Pacific University",
  "Seattle University",
  "Southern New Hampshire University",
  "Suffolk University",
  "University at Albany",
  "University of Indianapolis",
  "University of La Verne",
  "University of Nebraska Medical Center",
  "University of North Georgia",
  "University of Portland",
  "University of Redlands",
  "University of San Diego",
  "University of San Francisco",
  "University of the Pacific",
  "Western Governors University",
  "Worcester Polytechnic Institute"
];
const host = (u?: string | null) => { try { return new URL(u ?? "").hostname.toLowerCase().replace(/^www\d?\./, ""); } catch { return null; } };
const root = (h: string | null) => (h ?? "").split(".").slice(-2).join(".");

function check(w: World): [string, string][] {
  const bad: [string, string][] = [];
  const listed = w.rows.filter((r) => r.publishable !== false);
  const us = listed.filter((r) => r.country?.iso2 === "US");
  const nu = w.rows.filter(isNew);
  if (nu.length !== EXPECTED) bad.push(["U2", `${nu.length} RR-457 rows, expected ${EXPECTED}`]);
  const byRoot = new Map<string, Row[]>();
  for (const o of listed) { const h = host(o.officialWebsite); if (h) byRoot.set(h, [...(byRoot.get(h) ?? []), o]); }
  const names = new Map<string, number>(), slugs = new Map<string, number>(), units = new Map<string, number>();
  const nk = (o: Row) => `${o.name.toLowerCase()}|${(o.city ?? "").toLowerCase()}`; // two institutions may share a name (Lincoln University, PA and MO), never a name and a city
  for (const o of us) names.set(nk(o), (names.get(nk(o)) ?? 0) + 1);
  for (const o of w.rows) slugs.set(o.slug, (slugs.get(o.slug) ?? 0) + 1);
  for (const r of nu) { const u = r.source?.url?.match(/collegescorecard\.ed\.gov\/school\/\?(\d+)$/)?.[1] ?? ""; units.set(u, (units.get(u) ?? 0) + 1); }
  for (const r of nu) {
    if ((names.get(nk(r)) ?? 0) > 1) bad.push(["U1", `"${r.name}" (${r.city}) is listed twice in the United States`]);
    if ((slugs.get(r.slug) ?? 0) > 1) bad.push(["U1", `slug ${r.slug} is used twice`]);
    const u = r.source?.url?.match(/collegescorecard\.ed\.gov\/school\/\?(\d+)$/)?.[1];
    if (!u) bad.push(["U2", `${r.id} "${r.name}": its source is not a College Scorecard record`]);
    else if ((units.get(u) ?? 0) > 1) bad.push(["U1", `${r.id} "${r.name}": IPEDS unit ${u} is listed twice`]);
    const same = (byRoot.get(host(r.officialWebsite) ?? "") ?? []).find((o) => o !== r);
    if (same) bad.push(["U1", `${r.id} "${r.name}" shares its website ${host(r.officialWebsite)} with ${same.id} "${same.name}"`]);
    if (r.categoryTags?.[0] !== "United States" || r.country?.iso2 !== "US" || r.country?.slug !== "united-states" || r.region !== "North America") bad.push(["U2", `${r.id} "${r.name}": not a United States / North America row`]);
    if (!r.city) bad.push(["U2", `${r.id} "${r.name}": no city (held back)`]);
    if (!r.officialWebsite || !/^https:\/\//.test(r.officialWebsite)) bad.push(["U2", `${r.id} "${r.name}": no official website (held back, never guessed)`]);
    if (!ACCREDITORS.includes(r.accreditationBody ?? "")) bad.push(["U2", `${r.id} "${r.name}": accreditor "${r.accreditationBody}" is not one of the six US institutional accreditors`]);
    const rh = host(r.accreditationRegistryUrl);
    if (!rh || !(ACC_HOST.test(rh) || root(rh) === root(host(r.officialWebsite)))) bad.push(["U2", `${r.id} "${r.name}": registry link ${r.accreditationRegistryUrl} is not the accreditor, the institution or College Scorecard`]);
    if (!r.verificationStatus) bad.push(["U2", `${r.id}: no verificationStatus`]);
    const off = (r.subjects ?? []).filter((s) => !LABELS.has(s));
    if (off.length) bad.push(["U2", `${r.id} "${r.name}": subject label(s) outside the canonical list: ${off.join(", ")}`]);
    if (r.publishable !== true || r.lastVerified !== "2026-12-18") bad.push(["U2", `${r.id}: publishable/lastVerified not set`]);
    const m = [r.name, r.studentNotes ?? "", ...(r.categoryTags ?? []), ...(r.subjects ?? [])].join(" · ").match(BANNED);
    if (m) bad.push(["U3", `${r.id} "${r.name}": banned word "${m[0]}"`]);
    const hbcuTag = (r.categoryTags ?? []).includes("HBCU"), hbcuNote = /historically Black college or university/.test(r.studentNotes ?? "");
    if (hbcuTag !== hbcuNote) bad.push(["U5", `${r.id} "${r.name}": HBCU tag without the federal HBCU listing (or the reverse)`]);
    if (/chea\.org/i.test(JSON.stringify([r.accreditationRegistryUrl, r.source]))) bad.push(["U5", `${r.id} "${r.name}": CHEA is not an accepted accreditation source`]);
  }
  const lincoln = nu.filter((r) => /^Lincoln University\b/.test(r.name));
  if (new Set(lincoln.map((r) => r.slug)).size !== lincoln.length || lincoln.some((r) => r.slug === "lincoln-university")) bad.push(["U1", "the two Lincoln Universities must have distinct, state-named slugs"]);
  for (const n of NOT_LISTED) for (const r of us.filter((x) => x.name === n)) bad.push(["U4", `${r.id} "${r.name}" is listed, but RR-457 held it back or dropped it`]);
  return bad;
}

const nth = (w: World, k: number) => w.rows.filter(isNew)[k];
const FAULTS: Record<string, [string, (w: World) => void]> = {
  "same-website": ["U1", (w) => { nth(w, 5).officialWebsite = w.rows.find((r) => r.id === "UNI_0001")!.officialWebsite; }],
  "dup-name": ["U1", (w) => { const r = nth(w, 7); r.name = "Harvard University"; r.city = "Cambridge"; }],
  "lincoln-same-slug": ["U1", (w) => { for (const r of w.rows.filter((x) => isNew(x) && /^Lincoln University\b/.test(x.name))) r.slug = "lincoln-university"; }],
  "no-city": ["U2", (w) => { nth(w, 20).city = null; }],
  "no-website": ["U2", (w) => { nth(w, 30).officialWebsite = null; }],
  "chea-accreditor": ["U2", (w) => { nth(w, 40).accreditationBody = "Council for Higher Education Accreditation (CHEA)"; }],
  "bad-label": ["U2", (w) => { nth(w, 50).subjects = ["Pharmacy"]; }],
  "wrong-region": ["U2", (w) => { nth(w, 60).region = "Europe"; }],
  "banned-word": ["U3", (w) => { const r = nth(w, 70); r.studentNotes = `${r.studentNotes} Discover your future here.`; }],
  "held-listed": ["U4", (w) => { nth(w, 80).name = NOT_LISTED[0]; }],
  "hbcu-unsourced": ["U5", (w) => { nth(w, 90).categoryTags!.push("HBCU"); }],
  "chea-source": ["U5", (w) => { nth(w, 100).accreditationRegistryUrl = "https://www.chea.org/higher-learning-commission"; }],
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
  console.log(`=== RR-457 data gate — ${w.rows.length} rows · ${w.rows.filter(isNew).length} from RR-457 · ${NOT_LISTED.length} held back or dropped ===`);
  if (bad.length) { for (const [r, m] of bad.slice(0, 30)) console.error(`✗ ${r}  ${m}`); console.error(`RED — ${bad.length} problem(s)`); process.exit(1); }
  console.log("✓ U1 no repeated name, slug, unit or website · U2 every new row complete · U3 no banned word · U4 held-back rows unlisted · U5 HBCU and sources hold");
}
