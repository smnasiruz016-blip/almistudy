// Reads the research files (_handoffs/factory/AlmiStudy/fees/*.json, several shapes) into one plain list of fee rows.
// Only what the page said is taken over. Our own sums (annual_equiv_for_comparison, comparison_*, suggested_card_text,
// notes) are never read here.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Row = {
  file: string; country: string; university: string; website: string | null;
  scope: "university" | "national" | "regional";
  level: string; studentType: string; min: number | null; max: number | null; currency: string | null; unit: string; year: string;
  text: string; url: string | null; readDate: string;
  /** the research marked this amount as an example of one course */
  oneCourse: boolean;
};
export type Entry = { file: string; country: string; university: string; website: string | null; verified: boolean; rows: Row[] };

export const FILES = ["wave2_sweden_finland", "wave2_canada", "wave2_uk", "wave2_ie_fr_de", "wave3_us", "wave3_mx_bg_v2", "wave3_au_nz", "wave3_nl_be", "wave4_at_ch", "wave4_it_es", "wave5_by_pl", "wave5_my_tr_cn", "wave6_jp_kr", "wave7_cn", "wave8_hu_cz_ro_ge_cy", "wave9_ru_kz_kg_uz", "wave10_ae_sa_qa_mt"];

/* eslint-disable @typescript-eslint/no-explicit-any -- ten research files, no common shape */
const str = (...v: any[]) => String(v.find((x) => x !== null && x !== undefined && x !== "") ?? "").trim();

/** "TRY (TL)", "USD ($), VAT incl." name one currency; "TRY (not printed on page)" and "USD (equivalent)" do not */
const currencyOf = (c: any): string | null => str(c).match(/^([A-Z]{3})(?: \((?:TL|₺|RM|\$|incl\. VAT)\))?(?:, VAT incl\.)?$/)?.[1] ?? null;

/** a rule of the state or the region, as the research marked it: never the university's own price */
function scopeOf(e: any, f: any): Row["scope"] {
  const s = [e.source_type, f.source_type, f.status, f.student_type, f.level].filter(Boolean).join(" ");
  if (/regional|cantonal|state rule/i.test(s)) return "regional";
  return /\bnational\b/i.test(s) ? "national" : "university";
}

/** `only`: the names of the files to read; the fees of all other files stay as they are */
export function read(dir: string, only: string[] = []): Entry[] {
  for (const o of only) if (!FILES.includes(o)) throw new Error(`${o} is not one of the research files`);
  return FILES.filter((f) => !only.length || only.includes(f)).flatMap((file) => {
    const j: any = JSON.parse(readFileSync(join(dir, `${file}.json`), "utf8"));
    const list: any[] = Array.isArray(j) ? j : j.entries ?? j.samples ?? j.universities ?? j.records;
    return list.map((e): Entry => {
      const base = { file, country: str(e.country), university: str(e.university), website: e.almistudy_card_website ?? null };
      const fees: any[] = e.fees ?? [e, ...(e.grad_amount_min ? [{ ...e, amount_min: e.grad_amount_min, amount_max: e.grad_amount_max, unit: e.grad_unit, level: "graduate", url: e.grad_url ?? e.url }] : [])];
      const rows = fees.filter((f) => String(f.status ?? e.status).startsWith("VERIFIED")).map((f): Row => ({
        ...base, scope: scopeOf(e, f), level: str(f.level), studentType: str(f.student_type),
        min: f.amount_min ?? f.min ?? null, max: f.amount_max ?? f.max ?? null, currency: currencyOf(f.currency),
        unit: str(f.unit, f.period, f.per), year: str(f.academic_year, f.official_year), text: str(f.official_text, f.official_fee_text),
        oneCourse: /single[- ]course|example/i.test(`${f.notes ?? ""} ${f.student_type ?? ""}`) || (/^(UG|Bachelor)$/.test(str(f.level)) && e.ug_figure_is_single_course_example === true && /international|non-e/i.test(str(f.student_type))) || (/^(PGT|Master)$/.test(str(f.level)) && e.pg_figure_is_single_course_example === true && /international|non-e/i.test(str(f.student_type))),
        url: f.url ?? e.url ?? null, readDate: str(f.read_date, e.read_date, j.read_date),
      }));
      return { ...base, verified: String(e.status).startsWith("VERIFIED"), rows: String(e.status).startsWith("VERIFIED") ? rows : [] };
    });
  });
}
