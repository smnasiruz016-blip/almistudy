/** Finds our university for a name in a research file. Two exact ways, never a guess: the same name (or one of the names
 *  written in brackets), or the same official website when only one university of that country uses it. */
import { site } from "./core";

export type Uni = { id: string; name: string; officialWebsite: string | null; country: { iso2: string; name: string } };
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/^the /, "").trim();

/** "University of Basel (Universität Basel / UNIBAS)" → each of the three names */
export function names(full: string): Set<string> {
  const inside = [...full.matchAll(/\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)].flatMap((m) => m[1].split(/\s*\/\s*|\s*[;,]\s+|\s+[–—-]\s+/));
  const outside = full.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, " ");
  return new Set([full, outside, ...inside].map(plain).filter((s) => s.length > 2));
}

/** the research files write these names shorter than our list does; a person compared each pair (25 Dec 2026) */
const ALSO: Record<string, string> = {
  "germany|rwth aachen": "UNI_0030", "germany|tu berlin": "UNI_0190", "germany|leuphana university luneburg": "UNI_9176", "germany|helmut schmidt university": "UNI_9159",
  "germany|medical university lausitz": "UNI_9154", "germany|rptu kaiserslautern landau": "UNI_9189", "germany|tu braunschweig": "UNI_9169", "germany|tu ilmenau": "UNI_9204",
  "georgia|vano sarajishvili tbilisi state conservatoire": "UNI_7779", "germany|tu dortmund": "UNI_9180", "germany|university of veterinary medicine hannover": "UNI_9173",
};

export function matcher(unis: Uni[]) {
  const byName = new Map<string, Set<Uni>>(), bySite = new Map<string, Set<Uni>>();
  const add = (m: Map<string, Set<Uni>>, k: string, u: Uni) => m.set(k, (m.get(k) ?? new Set()).add(u));
  for (const u of unis) {
    for (const n of names(u.name)) add(byName, `${plain(u.country.name)}|${n}`, u);
    const s = site(u.officialWebsite);
    if (s) add(bySite, `${plain(u.country.name)}|${s}`, u);
  }
  return (country: string, name: string, websites: (string | null)[]): { uni?: Uni; how: string } => {
    const c = plain(country).replace(/^czechia$/, "czech republic");
    const also = unis.find((u) => u.id === ALSO[`${c}|${plain(name)}`]);
    if (also) return { uni: also, how: "name compared by hand" };
    const full = byName.get(`${c}|${plain(name)}`);
    if (full?.size === 1) return { uni: [...full][0], how: "name" };
    const hits = new Set([...names(name)].flatMap((n) => [...(byName.get(`${c}|${n}`) ?? [])]));
    if (hits.size === 1) return { uni: [...hits][0], how: "name in brackets" };
    if (hits.size > 1) return { how: `${hits.size} universities carry this name: ${[...hits].map((u) => u.id).join(", ")}` };
    const w = new Set(websites.map(site).filter(Boolean).flatMap((s) => [...(bySite.get(`${c}|${s}`) ?? [])]));
    if (w.size === 1) return { uni: [...w][0], how: "official website" };
    return { how: w.size ? `${w.size} universities share its website` : "no university with this name or website" };
  };
}
