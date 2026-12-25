import type { Metadata } from "next";
import { money } from "@/lib/fees/core";
import { currentFees, FEES, feesOf } from "@/lib/fees/current";
import { UNSAFE, UNSAFE_SEEN } from "@/lib/fees/safety";
import { getAllCountries, getUniversitiesByCountrySlug, hadOldTuitionLine } from "@/lib/page-relations";

// Owner only: proxy.ts asks for STUDY_ADMIN_PASSWORD before this page renders.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Fee checks", robots: { index: false, follow: false } };

export default async function FeeAdmin() {
  const now = await currentFees();
  const r = now.from === "database" ? now.store.state.runs.at(-1) : undefined;
  const lastRun =
    now.from === "repo" ? "This is a preview. It does not use the fee database, and the daily check does not run here."
    : now.from === "nowhere" ? "The fee database could not be read. Every number is hidden until it can."
    : r ? `Last check ${r.at.slice(0, 16).replace("T", " ")} UTC: ${r.pages} pages read, ${r.verified} fees confirmed, ${r.needsRecheck} need a recheck.`
    : "The daily check has not run yet.";

  const fees = await feesOf(getAllCountries().flatMap((c) => getUniversitiesByCountrySlug(c.slug)), now);
  const countries = [];
  let shown = 0;
  for (const c of getAllCountries()) {
    const unis = getUniversitiesByCountrySlug(c.slug);
    const rows = unis.flatMap((u) => (fees.get(u.id) ?? []).map((p) => ({ u, ...p })));
    shown += rows.filter((r) => !r.hidden).length;
    const recheck = rows.filter((r) => r.hidden);
    const old = unis.filter((u) => !fees.has(u.id) && hadOldTuitionLine(u.id));
    if (recheck.length || old.length) countries.push({ c, recheck, old });
  }
  const unsafe = countries.flatMap((x) => x.recheck.filter((r) => r.fee.danger));
  const recheckCount = countries.reduce((n, x) => n + x.recheck.length, 0);
  const oldCount = countries.reduce((n, x) => n + x.old.length, 0);
  countries.sort((a, b) => b.recheck.length - a.recheck.length || b.old.length - a.old.length);

  return (
    <main className="mx-auto w-full max-w-4xl px-6 py-10 text-sm">
      <h1 className="text-2xl font-semibold tracking-tight mb-3">Fee checks</h1>
      <p className="mb-1">{lastRun}</p>
      <p className="mb-6">
        {shown} of {FEES.length} fees are shown. {recheckCount} need a recheck. {oldCount} universities had an old fee
        line without a source; it is hidden.
      </p>
      <section className="mb-6 rounded border border-red-300 p-3">
        <h2 className="font-medium">Unsafe links, hidden from visitors: {UNSAFE.length + unsafe.length}</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {UNSAFE.map((x) => <li key={x.site}>{x.why} ({x.site}, seen {UNSAFE_SEEN}, closed by hand)</li>)}
          {unsafe.map(({ u, fee }) => <li key={fee.id}>{u.name}, {u.country.name}: {fee.danger!.reason}. The address was <span className="break-all">{fee.sourceUrl}</span></li>)}
        </ul>
      </section>
      {countries.map(({ c, recheck, old }) => (
        <details key={c.slug} open={recheck.length > 0} className="border-t border-zinc-200 py-3">
          <summary className="cursor-pointer font-medium">
            {c.name}: {recheck.length} to recheck, {old.length} old lines hidden
          </summary>
          <ul className="mt-2 space-y-2">
            {recheck.map(({ u, fee, hidden }) => (
              <li key={fee.id}>
                <span className="font-medium">{u.name}</span> · {fee.label}
                {fee.amount && fee.currency ? ` (was ${money(fee)}, ${fee.academicYear ?? "no year"})` : ""}
                <br />
                Reason: {hidden}.{" "}
                {fee.danger ? <span className="break-all">{fee.sourceUrl}</span> : <a className="underline break-all" href={fee.sourceUrl} target="_blank" rel="noopener noreferrer">{fee.sourceUrl}</a>}
              </li>
            ))}
            {old.length ? (
              <li>
                <span className="font-medium">Reason: no fee source, academic year or read date.</span>{" "}
                {old.map((u) => u.name).join(" · ")}
              </li>
            ) : null}
          </ul>
        </details>
      ))}
    </main>
  );
}
