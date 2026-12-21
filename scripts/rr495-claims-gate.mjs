// RR-495 · AlmiStudy never promises every university. The directory lists ~10k of the world's universities, so
// "Your university is in here" / "we're showing you all of them" were untrue for many students.
// node scripts/rr495-claims-gate.mjs [--red]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BANNED = [
  /your university is in here/i,
  /showing you all of them/i,
  /every university (in the world|worldwide|abroad)/i,
  /all (the )?universities (in the world|worldwide|abroad)/i,
];
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|mdx?)$/.test(f) ? [p] : []; });
const files = ["app", "components", "lib"].flatMap(walk);

function hits(read) {
  const out = [];
  for (const f of files) {
    const s = read(f);
    s.split(/\r?\n/).forEach((l, i) => {
      if (/^\s*(\/\/|\*)/.test(l) || /\/\/ RR-495: said/.test(l)) return;
      if (BANNED.some((b) => b.test(l.replace(/\/\/ RR-495.*$/, "")))) out.push(`${f}:${i + 1}`);
    });
  }
  return out;
}

const real = (f) => readFileSync(f, "utf8");
const found = hits(real);
if (process.argv.includes("--red")) {
  if (found.length) { console.log("the clean tree is RED, so a planted fault proves nothing"); process.exit(1); }
  const plants = ["Your university is in here. Stop guessing.", "we're showing you all of them.", "Every university worldwide, one search."];
  let blind = 0;
  for (const p of plants) {
    const n = hits((f) => (f.endsWith(join("app", "page.tsx")) && !f.includes("[") ? real(f) + `\nconst x = "${p}";` : real(f))).length;
    console.log(`  [${n ? "RED" : "BLIND"}] planted: ${p}`);
    if (!n) blind++;
  }
  console.log(blind ? `RR-495 STUDY CLAIMS --red: ${blind} not caught` : `RR-495 STUDY CLAIMS --red: all ${plants.length} planted claims caught`);
  process.exit(blind ? 1 : 0);
}
for (const h of found) console.log("  [FAIL] promises every university: " + h);
// A link field without http(s):// renders as a relative link and opens a 404 on AlmiStudy (UNI_8090 "daiict.ac.in").
const rows = JSON.parse(real("lib/universities-publishable.json"));
const schemeless = rows.flatMap((u) => Object.entries(u).filter(([k, v]) => typeof v === "string" && /(Url|Website)$/.test(k) && !/^https?:\/\//.test(v)).map(([k, v]) => `${u.id} ${k} ${v}`));
for (const s of schemeless) console.log("  [FAIL] link without http(s)://: " + s);
const failed = found.length + schemeless.length;
console.log(failed ? "RR-495 STUDY CLAIMS GATE FAIL" : `RR-495 STUDY CLAIMS GATE PASS (${files.length} files, ${rows.length} rows' links have a scheme)`);
process.exit(failed ? 1 : 0);
