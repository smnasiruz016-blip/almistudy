// Proves lib/fees/db.ts on a real, EMPTY, throwaway Postgres on this machine (CI starts one). Refuses any other host.
//   FEES_TEST_DB=postgresql://user:pass@127.0.0.1:5433/db npm run test:fees-db
import { Client } from "pg";
import records from "../lib/fees/records.json";
import { day, dueDate, hashOf, type FeeRecord } from "../lib/fees/core";
import { directUrl, migrate, pooledUrl, prepare, readStore, saveRun, syncRecords, withDb } from "../lib/fees/db";
import { feesOf } from "../lib/fees/current";
import { runCheck } from "../lib/fees/run";
import { getUniversityById } from "../lib/page-relations";

const url = process.env.FEES_TEST_DB ?? "";
if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("FEES_TEST_DB must be a throwaway database on this machine");
const FEES = records.fees as FeeRecord[];
let bad = 0;
const ok = (name: string, pass: boolean, more = "") => { if (!pass) bad++; console.log(`${pass ? "PASS" : "FAIL"}  ${name}${more ? `  (${more})` : ""}`); };
const env = (o: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(o)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
const refused = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return e instanceof Error ? e.message || e.name : String(e); } };

const db = new Client({ connectionString: url });
await db.connect();
const n = async (sql: string) => Number((await db.query(`SELECT count(*) AS n FROM ${sql}`)).rows[0].n);
if ((await n("pg_tables WHERE schemaname = 'public'")) > 0) throw new Error("the test database is not empty");

// ── where it may be opened
env({ DATABASE_URL_DATABASE_URL: "postgresql://x@pooled/x", DATABASE_URL_UNPOOLED: "postgresql://x@direct/x", VERCEL_ENV: "preview" });
ok("a preview with the production variables gets no connection", pooledUrl() === null && directUrl() === null && (await refused(prepare(FEES))) === "the fee database is not connected");
env({ VERCEL_ENV: undefined });
ok("a developer's machine gets no connection", pooledUrl() === null && directUrl() === null);
env({ VERCEL_ENV: "production" });
ok("production reads with the pooled and migrates with the direct variable", pooledUrl()!.includes("@pooled") && directUrl()!.includes("@direct"));

// ── tables and records
env({ DATABASE_URL_DATABASE_URL: url, DATABASE_URL_UNPOOLED: url });
const uni = getUniversityById("UNI_0159")!;
const all = [...new Set(FEES.map((f) => f.universityId))].map((id) => getUniversityById(id)!);
const shown = async () => [...(await feesOf(all)).values()].flat().filter((p) => !p.hidden).length;
const linkOnly = [...(await feesOf([uni])).values()].flat();
ok("tables missing: links only, no number", linkOnly.length > 0 && linkOnly.every((p) => p.hidden));
const both = await Promise.all([withDb(url, migrate), withDb(url, migrate)]);
ok("two migrations at the same time: the tables are created once", both.flat().length === 1);
const empty = [...(await feesOf([uni])).values()].flat();
ok("tables empty: links only, no number", empty.every((p) => p.hidden === "the fee database does not hold this record yet"));
ok("the records are stored", (await prepare(FEES)).stored === FEES.length && (await n("fees")) === FEES.length && (await n("fee_queue")) === FEES.length);
const again = await prepare(FEES);
ok("a second deployment writes nothing", again.stored + again.removed + again.migrations.length === 0 && (await n("fee_backups")) === 1);
const store = await readStore(db);
ok("every record comes back exactly (same hash)", FEES.every((f) => hashOf(store.records.get(f.id)!) === hashOf(f)));
const visible = await shown();
ok("the pages show the proven fees", visible > 0, `${visible} of ${FEES.length}`);

// ── a daily check, 50 days ahead: every page is gone
const now = new Date(Date.now() + 50 * 86_400_000);
const check = async (at: Date) => {
  const s = await readStore(db);
  return { s, r: await runCheck({ fees: FEES, university: getUniversityById, state: s.state, fetchPage: async () => ({ ok: false, reason: "the page answered 404" }), now: at, dry: false }) };
};
const one = await check(now);
const save = (c: typeof one) => saveRun(db, c.s, FEES, c.r.state, c.r.summary, c.r.results, { for: "test", on: day(now) });
await save(one);
ok("the check is stored: run, readings, queue", (await n("fee_runs")) === 1 && (await n("fee_reads")) === one.r.results.length && one.r.results.length > 0, `${one.r.results.length} readings`);
ok("dead pages lose their number", (await shown()) < visible);
const queue = (await db.query("SELECT fee_id, due_on, state FROM fee_queue")).rows;
ok("the queue holds the next day for every fee", queue.every((q) => q.due_on === dueDate(FEES.find((f) => f.id === q.fee_id)!, q.state ?? undefined)));

// ── a backup before each write
const beforeSecond = JSON.stringify((await db.query("SELECT fee_id, due_on, state FROM fee_queue ORDER BY fee_id")).rows);
const two = await check(new Date(now.getTime() + 86_400_000));
await save(two);
const last = (await db.query("SELECT before_what, data FROM fee_backups ORDER BY id DESC LIMIT 1")).rows[0];
ok("the backup before the second write holds the queue exactly as it was", last.before_what === "daily check" && JSON.stringify(last.data.queue) === beforeSecond && last.data.fees.length === FEES.length);
ok("and the second write did change the queue", JSON.stringify((await db.query("SELECT fee_id, due_on, state FROM fee_queue ORDER BY fee_id")).rows) !== beforeSecond);

// ── nothing half-written
const counts = async () => [await n("fee_runs"), await n("fee_reads"), await n("fee_backups"), (await readStore(db)).version].join();
const c0 = await counts();
ok("a run that read an older version is refused and writes nothing", (await refused(save(one))).startsWith("another run changed") && (await counts()) === c0);
const three = await check(new Date(now.getTime() + 3 * 86_400_000));
three.r.results.push({ id: "x", url: null as never, status: "x" });
ok("a write that fails half-way leaves no trace", (await refused(save(three))) !== "" && (await counts()) === c0);

// ── an edited record
const target = FEES.find((f) => f.id === one.r.results[0].id)!;
const other = FEES.find((f) => f.id === one.r.results[1].id)!;
const edited = FEES.filter((f) => f.id !== other.id).map((f) => (f.id === target.id ? { ...f, amount: f.amount! + 1 } : f));
ok("an edited and a removed record: one stored, one removed", JSON.stringify(await syncRecords(db, edited)) === '{"stored":1,"removed":1}');
const s2 = await readStore(db);
ok("the edited fee forgets the old readings, the others keep theirs", !s2.state.fees[target.id] && !s2.records.has(other.id) && Object.keys(s2.state.fees).length === queue.filter((q) => q.state).length - 2);
ok("a record the database does not hold exactly is not shown", [...(await feesOf([getUniversityById(target.universityId)!])).values()].flat().find((p) => p.fee.id === target.id)!.hidden === "the fee database does not hold this record yet");
await syncRecords(db, FEES);
for (let i = 0; i < 35; i++) await syncRecords(db, i % 2 ? FEES : edited);
ok("31 backups are kept, not more", (await n("fee_backups")) === 31);

// ── the database is away
env({ DATABASE_URL_DATABASE_URL: "postgresql://x:x@127.0.0.1:9/x" });
const t = Date.now();
const away = [...(await feesOf(all)).values()].flat();
ok("database unreachable: every fee is a link, no number, no crash", away.length === FEES.length && away.every((p) => p.hidden === "the fee database could not be read"), `${Date.now() - t} ms`);
env({ DATABASE_URL_DATABASE_URL: undefined, DATABASE_URL: undefined });
ok("production without a connection: every fee is a link", [...(await feesOf(all)).values()].flat().every((p) => p.hidden));

await db.end();
console.log(bad ? `FEES DB: ${bad} FAILED` : "FEES DB: ALL PASS");
process.exit(bad ? 1 : 0);
