/**
 * The fee database (Neon Postgres). Production only: Vercel gives previews the same connection, so the code itself
 * refuses to open it anywhere else, and a preview shows the fees of its own lib/fees/records.json.
 *
 *   fees         the fee records, a copy of the reviewed lib/fees/records.json
 *   fee_queue    what the daily check knows about each fee, and the day it is due again
 *   fee_runs     one row per daily check        fee_reads  every reading of every fee, with the reason if it failed
 *   fee_backups  all fees and the whole queue as they were before each write (the last 31)
 *   fee_meta     one row: a version, so two writers can never overwrite each other
 */
import { Client } from "pg";
import { day, dueDate, hashOf, type FeeRecord, type FeeState, type RunSummary, type StateFile } from "./core";

const ATTEMPTS = 3; // a sleeping Neon database needs a moment to wake up
const KEEP_BACKUPS = 31;

// The Vercel connection is named DATABASE_URL, so its variables carry that word twice. The plain names work too.
const POOLED = ["DATABASE_URL_DATABASE_URL", "DATABASE_URL"];
const DIRECT = ["DATABASE_URL_UNPOOLED", "DATABASE_URL_DATABASE_URL_UNPOOLED", "DATABASE_URL_POSTGRES_URL_NON_POOLING"];

const first = (names: string[]) => (process.env.VERCEL_ENV === "production" ? names.map((n) => process.env[n]).find(Boolean) ?? null : null);
export const inProduction = () => process.env.VERCEL_ENV === "production";
export const pooledUrl = () => first(POOLED);
export const directUrl = () => first(DIRECT);

export async function withDb<T>(url: string | null, work: (db: Client) => Promise<T>): Promise<T> {
  if (!url) throw new Error("the fee database is not connected");
  for (let attempt = 1; ; attempt++) {
    // no statement_timeout here: it is a startup parameter, and a pooled connection may refuse those
    const db = new Client({ connectionString: url, connectionTimeoutMillis: 8_000, query_timeout: 15_000 });
    db.on("error", () => {}); // a dropped connection also fails the query below, which is where it is handled
    try {
      await db.connect();
    } catch (e) {
      await db.end().catch(() => {});
      if (attempt >= ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, 500 * attempt));
      continue;
    }
    try {
      return await work(db);
    } finally {
      await db.end().catch(() => {});
    }
  }
}

async function transaction<T>(db: Client, work: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    const out = await work();
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

// ── Tables ──────────────────────────────────────────────────────────────────

// Add a new entry for a change; never edit one that has run. `json`, not `jsonb`: jsonb changes the order of keys.
const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: "001_fees",
    sql: `
      CREATE TABLE fees (
        id text PRIMARY KEY, university_id text NOT NULL, record json NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE fee_queue (
        fee_id text PRIMARY KEY REFERENCES fees(id) ON DELETE CASCADE, due_on text NOT NULL, state json);
      CREATE INDEX fees_university ON fees (university_id);
      CREATE INDEX fee_queue_due ON fee_queue (due_on);
      CREATE TABLE fee_runs (id bigserial PRIMARY KEY, at timestamptz NOT NULL, summary json NOT NULL);
      CREATE TABLE fee_reads (
        id bigserial PRIMARY KEY, run_id bigint NOT NULL REFERENCES fee_runs(id), fee_id text NOT NULL, read_on date NOT NULL,
        url text NOT NULL, status text NOT NULL, reason text);
      CREATE INDEX fee_reads_fee ON fee_reads (fee_id, id);
      CREATE TABLE fee_backups (id bigserial PRIMARY KEY, taken_at timestamptz NOT NULL DEFAULT now(), before_what text NOT NULL, data json NOT NULL);
      CREATE TABLE fee_meta (
        id int PRIMARY KEY CHECK (id = 1), version int NOT NULL, refreshed_for text NOT NULL DEFAULT '', refreshed_on text NOT NULL DEFAULT '');
      INSERT INTO fee_meta (id, version) VALUES (1, 0);`,
  },
];

/** Needs the direct connection. Safe to run twice, also at the same time. */
export async function migrate(db: Client): Promise<string[]> {
  return transaction(db, async () => {
    await db.query("SELECT pg_advisory_xact_lock(74100244)");
    await db.query("CREATE TABLE IF NOT EXISTS fee_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await db.query("SELECT name FROM fee_migrations")).rows.map((r) => r.name));
    const todo = MIGRATIONS.filter((m) => !done.has(m.name));
    for (const m of todo) {
      await db.query(m.sql);
      await db.query("INSERT INTO fee_migrations (name) VALUES ($1)", [m.name]);
    }
    return todo.map((m) => m.name);
  });
}

// ── Reading ─────────────────────────────────────────────────────────────────

export type Store = { version: number; records: Map<string, FeeRecord>; state: StateFile; refreshedFor: string; refreshedOn: string };

/** one statement per table inside one snapshot, so a write in between can never mix old and new.
 *  One page asks only for its own universities; without `only` everything is read. */
export async function readStore(db: Client, only: string[] | null = null): Promise<Store> {
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const meta = (await db.query("SELECT version, refreshed_for, refreshed_on FROM fee_meta WHERE id = 1")).rows[0];
  const rows = (await db.query("SELECT f.id, f.record, q.state FROM fees f LEFT JOIN fee_queue q ON q.fee_id = f.id WHERE $1::text[] IS NULL OR f.university_id = ANY($1)", [only])).rows;
  const runs = (await db.query("SELECT summary FROM fee_runs ORDER BY id DESC LIMIT 30")).rows;
  await db.query("COMMIT");
  const states: Record<string, FeeState> = {};
  for (const r of rows) if (r.state) states[r.id] = r.state;
  return {
    version: meta.version, refreshedFor: meta.refreshed_for, refreshedOn: meta.refreshed_on,
    records: new Map(rows.map((r) => [r.id, r.record])),
    state: { version: 1, updatedAt: runs[0]?.summary.at ?? "", runs: runs.map((r) => r.summary as RunSummary).reverse(), fees: states },
  };
}

// ── Writing: always the same order: take the version, back up, write ─────────

async function claim(db: Client, version: number): Promise<void> {
  const r = await db.query("UPDATE fee_meta SET version = version + 1 WHERE id = 1 AND version = $1", [version]);
  if (r.rowCount !== 1) throw new Error("another run changed the fee database; nothing was written");
}

async function backup(db: Client, why: string): Promise<void> {
  await db.query(
    `INSERT INTO fee_backups (before_what, data) SELECT $1, json_build_object(
       'fees', (SELECT coalesce(json_agg(record ORDER BY id), '[]') FROM fees),
       'queue', (SELECT coalesce(json_agg(q ORDER BY fee_id), '[]') FROM fee_queue q))`, [why]);
  await db.query("DELETE FROM fee_backups WHERE id NOT IN (SELECT id FROM fee_backups ORDER BY id DESC LIMIT $1)", [KEEP_BACKUPS]);
}

const QUEUE = `INSERT INTO fee_queue (fee_id, due_on, state) SELECT fee_id, due_on, state FROM json_to_recordset($1) AS x(fee_id text, due_on text, state json)
  ON CONFLICT (fee_id) DO UPDATE SET due_on = excluded.due_on, state = excluded.state`;

/** Makes the fees table equal to the reviewed records of this deployment. No difference → nothing is written. */
export async function syncRecords(db: Client, fees: FeeRecord[]): Promise<{ stored: number; removed: number }> {
  const store = await readStore(db);
  const changed = fees.filter((f) => JSON.stringify(store.records.get(f.id)) !== JSON.stringify(f));
  const wanted = new Set(fees.map((f) => f.id));
  const gone = [...store.records.keys()].filter((id) => !wanted.has(id));
  if (!changed.length && !gone.length) return { stored: 0, removed: 0 };
  await transaction(db, async () => {
    await claim(db, store.version);
    await backup(db, "new fee records");
    await db.query("DELETE FROM fees WHERE id = ANY($1)", [gone]);
    await db.query(
      `INSERT INTO fees (id, university_id, record) SELECT id, university_id, record FROM json_to_recordset($1) AS x(id text, university_id text, record json)
       ON CONFLICT (id) DO UPDATE SET university_id = excluded.university_id, record = excluded.record, updated_at = now()`,
      [JSON.stringify(changed.map((f) => ({ id: f.id, university_id: f.universityId, record: f })))]);
    // what the check learned about a fee stays only while the claim itself is the same
    await db.query(QUEUE, [JSON.stringify(changed.map((f) => {
      const s = store.state.fees[f.id];
      const state = s?.hash === hashOf(f) ? s : null;
      return { fee_id: f.id, due_on: dueDate(f, state ?? undefined), state };
    }))]);
  });
  return { stored: changed.length, removed: gone.length };
}

export type Reading = { id: string; url: string; status: string; reason?: string };

/** the result of one daily check, all or nothing */
export async function saveRun(db: Client, store: Store, fees: FeeRecord[], state: StateFile, summary: RunSummary, results: Reading[], refreshed: { for: string; on: string }): Promise<void> {
  await transaction(db, async () => {
    await claim(db, store.version);
    await backup(db, "daily check");
    await db.query(QUEUE, [JSON.stringify(fees.filter((f) => state.fees[f.id]).map((f) => ({ fee_id: f.id, due_on: dueDate(f, state.fees[f.id]), state: state.fees[f.id] })))]);
    const run = (await db.query("INSERT INTO fee_runs (at, summary) VALUES ($1, $2) RETURNING id", [summary.at, JSON.stringify(summary)])).rows[0].id;
    await db.query(
      `INSERT INTO fee_reads (run_id, fee_id, read_on, url, status, reason) SELECT $1, id, $2::date, url, status, reason
       FROM json_to_recordset($3) AS x(id text, url text, status text, reason text)`, [run, day(new Date(summary.at)), JSON.stringify(results)]);
    await db.query("UPDATE fee_meta SET refreshed_for = $1, refreshed_on = $2 WHERE id = 1", [refreshed.for, refreshed.on]);
  });
}

/** Tables and records of this deployment, in the database. Runs in the production build and again before every check. */
export async function prepare(fees: FeeRecord[]): Promise<{ migrations: string[]; stored: number; removed: number }> {
  return withDb(directUrl(), async (db) => ({ migrations: await migrate(db), ...(await syncRecords(db, fees)) }));
}
