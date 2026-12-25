import { execFile } from "node:child_process"
import { randomInt } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { is } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { getTableConfig, PgTable } from "drizzle-orm/pg-core"
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api"
import { Client } from "pg"
import { afterAll, describe, expect, it } from "vitest"
import { BOOT_LOCK_KEY } from "./bootLock"
import { MIGRATIONS_FOLDER, runMigrations } from "./migrate"
import * as schema from "./schema"

// Every test here gets a database of its own, created empty and dropped at
// the end, because "a fresh database" is the thing under test and the shared
// one is never fresh. The names carry a random suffix, so parallel runs on
// one cluster do not collide (CLAUDE.md, concurrent agents).
const adminUrl = process.env.DATABASE_ADMIN_URL!
const created: string[] = []

async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    return await run(client)
  } finally {
    await client.end()
  }
}

// template0, not the default template1: a cluster whose template1 already
// carries pgcrypto would hide what the missing-extension test relies on.
async function freshDatabase(options: { extensions: boolean } = { extensions: true }) {
  const url = new URL(adminUrl)
  const name = `${url.pathname.slice(1)}_migrate_${randomInt(1e9)}`
  await withClient(adminUrl, (client) =>
    client.query(`create database "${name}" template template0`)
  )
  created.push(name)
  url.pathname = `/${name}`
  if (options.extensions) {
    // What extensions.ts does ahead of migrate in the boot chain.
    await withClient(url.toString(), async (client) => {
      await client.query("create extension pgcrypto")
      await client.query("create extension pg_trgm")
    })
  }
  return url.toString()
}

afterAll(async () => {
  await withClient(adminUrl, async (client) => {
    for (const name of created) {
      await client.query(`drop database if exists "${name}" with (force)`)
    }
  })
})

async function publicTables(url: string): Promise<string[]> {
  const result = await withClient(url, (client) =>
    client.query("select tablename from pg_tables where schemaname = 'public' order by 1")
  )
  return result.rows.map((row) => row.tablename)
}

async function recordedMigrations(url: string): Promise<number> {
  return withClient(url, async (client) => {
    const table = await client.query("select to_regclass('drizzle.__drizzle_migrations') as name")
    if (table.rows[0].name === null) return 0
    const count = await client.query("select count(*)::int as n from drizzle.__drizzle_migrations")
    return count.rows[0].n
  })
}

// One boot-chain step: the file itself, run as its own process, so the exit
// code is the one `&&` in the Dockerfile CMD acts on.
function runStep(
  step: "extensions" | "migrate" | "roles" | "rls" | "seed",
  url: string,
  env: Record<string, string> = {}
): Promise<{ code: number; output: string }> {
  const appUrl = new URL(process.env.DATABASE_URL!)
  appUrl.pathname = new URL(url).pathname
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["-r", "ts-node/register/transpile-only", path.resolve(__dirname, `${step}.ts`)],
      { env: { ...process.env, ...env, DATABASE_ADMIN_URL: url, DATABASE_URL: appUrl.toString() } },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1
        resolve({ code, output: stdout + stderr })
      }
    )
  })
}

const runCli = (url: string) => runStep("migrate", url)

// The schema half of the Dockerfile CMD, stopping at the first failure the
// way `&&` does.
async function runBootChain(url: string): Promise<{ code: number; output: string }> {
  let output = ""
  for (const step of ["extensions", "migrate", "roles", "rls"] as const) {
    const result = await runStep(step, url)
    output += result.output
    if (result.code !== 0) return { code: result.code, output }
  }
  return { code: 0, output }
}

const declaredTables = Object.values(schema)
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => getTableConfig(table).name)
  .sort()

describe("runMigrations", { timeout: 60_000 }, () => {
  it("builds the whole schema on a fresh database, and a second run does nothing", async () => {
    const url = await freshDatabase()

    expect(await runMigrations({ connectionString: url })).toEqual({ applied: 1 })
    expect(await publicTables(url)).toEqual(declaredTables)

    expect(await runMigrations({ connectionString: url })).toEqual({ applied: 0 })
    expect(await recordedMigrations(url)).toBe(1)
  })

  // #181: `drizzle-kit push` asked to truncate a populated auto_policies and
  // production crash-looped on the unanswered prompt. A boot against tables
  // that hold rows has to exit 0 and leave every row where it was.
  it("exits 0 against populated tenant tables and leaves the rows intact", async () => {
    const url = await freshDatabase()
    await runMigrations({ connectionString: url })

    // relfilenode changes on TRUNCATE and on any table rewrite, so an
    // unchanged one says more than a row count could.
    const snapshot = () =>
      withClient(url, async (client) => {
        const policies = await client.query(
          "select id, org_id, policy_number from auto_policies order by id"
        )
        const carriers = await client.query("select id, org_id, naic from carriers order by id")
        const files = await client.query(
          "select relname, relfilenode from pg_class where relname in ('auto_policies', 'carriers') order by 1"
        )
        return { policies: policies.rows, carriers: carriers.rows, files: files.rows }
      })

    await withClient(url, async (client) => {
      const db = drizzle(client)
      const [org] = await db
        .insert(schema.organizations)
        .values({ name: "Acme Insurance", slug: "acme" })
        .returning()
      const [carrier] = await db
        .insert(schema.carriers)
        .values({ orgId: org.id, name: "Progressive", naic: "24260" })
        .returning()
      const [person] = await db
        .insert(schema.persons)
        .values({
          orgId: org.id,
          firstName: "Jane",
          lastName: "Doe",
          dateOfBirth: "1980-01-01",
          gender: "f",
          relationToInsured: "self",
        })
        .returning()
      const [client_] = await db
        .insert(schema.clients)
        .values({ orgId: org.id, namedInsuredId: person.id })
        .returning()
      await db.insert(schema.autoPolicies).values({
        orgId: org.id,
        clientId: client_.id,
        carrierId: carrier.id,
        policyNumber: "POL-1",
        effectiveDate: "2026-01-01",
        expirationDate: "2027-01-01",
      })
    })
    const before = await snapshot()
    expect(before.policies).toHaveLength(1)
    expect(before.carriers).toHaveLength(1)

    const result = await runCli(url)

    expect(result.output).toContain("No pending migrations")
    expect(result.code).toBe(0)
    expect(await snapshot()).toEqual(before)
  })

  it("applies each migration once when two boots run at the same time", async () => {
    const url = await freshDatabase()

    const results = await Promise.all([
      runMigrations({ connectionString: url }),
      runMigrations({ connectionString: url }),
    ])

    expect(results.map((result) => result.applied).sort()).toEqual([0, 1])
    expect(await recordedMigrations(url)).toBe(1)
    expect(await publicTables(url)).toEqual(declaredTables)
  })

  // Smoke test for the whole chain. The compiled chain failed 5 of 6 such
  // starts before the shared boot lock; under ts-node the two processes
  // rarely overlap, so the next test is the one that pins the lock.
  it("lets two whole boot chains start at the same time on an empty database", async () => {
    const url = await freshDatabase({ extensions: false })

    const results = await Promise.all([runBootChain(url), runBootChain(url)])

    expect(results.map((result) => result.output).join("\n")).not.toMatch(/error/i)
    expect(results.map((result) => result.code)).toEqual([0, 0])
    expect(await recordedMigrations(url)).toBe(1)
    expect(await publicTables(url)).toEqual(declaredTables)
  })

  // Two CREATE EXTENSION IF NOT EXISTS collide on pg_extension's unique index
  // and two grant scripts fail with "tuple concurrently updated", so no step
  // may run beside a copy of itself. Holding the lock here and watching the
  // step queue behind it proves that without depending on timing.
  it.each(["extensions", "migrate", "roles", "rls"] as const)(
    "%s waits for the boot lock, then exits 0",
    async (step) => {
      const url = await freshDatabase({ extensions: false })
      expect((await runBootChain(url)).code).toBe(0)

      await withClient(url, async (holder) => {
        await holder.query("select pg_advisory_lock($1)", [BOOT_LOCK_KEY])
        const running = runStep(step, url)
        let finished = false
        void running.then(() => (finished = true))

        // pg_locks is cluster-wide; advisory locks are per database.
        const waiting = async () =>
          (
            await holder.query(
              `select count(*)::int as n from pg_locks
               where locktype = 'advisory' and not granted
                 and database = (select oid from pg_database where datname = current_database())`
            )
          ).rows[0].n
        while (!finished && (await waiting()) === 0) {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }

        expect(finished, `${step} ran without taking the boot lock`).toBe(false)
        await holder.query("select pg_advisory_unlock($1)", [BOOT_LOCK_KEY])
        expect((await running).code).toBe(0)
      })
    }
  )

  // Without pgcrypto the baseline fails partway down, at the first id
  // DEFAULT, after the enum types before it have already been created.
  it("exits non-zero and rolls everything back when a migration fails", async () => {
    const url = await freshDatabase({ extensions: false })

    const result = await runCli(url)

    expect(result.output).toContain("gen_random_bytes")
    expect(result.code).toBe(1)
    expect(await publicTables(url)).toEqual([])
    expect(await recordedMigrations(url)).toBe(0)
    const types = await withClient(url, (client) =>
      client.query(
        "select count(*)::int as n from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public'"
      )
    )
    expect(types.rows[0].n).toBe(0)
  })

  it("refuses a database that has tables but no recorded migrations", async () => {
    const url = await freshDatabase()
    await withClient(url, async (client) => {
      await client.query("create table carriers (id integer primary key)")
      await client.query("insert into carriers values (1)")
    })

    await expect(runMigrations({ connectionString: url })).rejects.toThrow(/no recorded migrations/)

    const rows = await withClient(url, (client) => client.query("select id from carriers"))
    expect(rows.rows).toEqual([{ id: 1 }])
  })
})

// Lives here for the throwaway database: the seed wipes every table, so it can
// never run against the shared one.
describe("db:seed", { timeout: 60_000 }, () => {
  // The seed goes through repository functions, which see no rows under
  // row-level security unless each call runs in its org's scope. Policies
  // then throw; notes, invoices and payments are skipped without an error.
  it("seeds policies and financials with row-level security on", async () => {
    const url = await freshDatabase({ extensions: false })
    expect((await runBootChain(url)).code).toBe(0)

    const result = await runStep("seed", url, { PLATFORM_OWNER_EMAIL: "owner@example.com" })
    expect(result.code, result.output).toBe(0)

    await withClient(url, async (client) => {
      const perOrg = await client.query(
        `select o.slug, count(p.id)::int as n from organizations o
         left join auto_policies p on p.org_id = o.id group by 1 order by 1`
      )
      expect(perOrg.rows).toEqual([
        { slug: "default-org", n: 300 },
        { slug: "second-org", n: 2 },
      ])
      // Backdated rows, not just any: the backdating runs on the admin
      // connection, so it only lands if the row was committed first.
      for (const table of ["auto_policies", "policy_logs", "invoices", "payments", "receipts"]) {
        const old = await client.query(
          `select count(*)::int as n from ${table} where created_at < now() - interval '1 day'`
        )
        expect(old.rows[0].n, table).toBeGreaterThan(0)
      }
      // The wipe deletes what db:bootstrap created; the seed has to put it back.
      const baseline = await client.query(
        `select email, is_platform_owner, is_active from users
         where email in ('automation@cloudms.local', 'owner@example.com') order by email`
      )
      expect(baseline.rows).toEqual([
        { email: "automation@cloudms.local", is_platform_owner: false, is_active: false },
        { email: "owner@example.com", is_platform_owner: true, is_active: true },
      ])
    })
  })
})

// The drift guard. migrate only ever applies what is in backend/drizzle, so
// a schema.ts edit with no generated migration would ship code that expects
// columns no database has. Diffing schema.ts against the latest snapshot is
// what `drizzle-kit generate` does; anything it would emit fails here.
describe("checked-in migrations", () => {
  it("cover every change in schema.ts", async () => {
    const journal = JSON.parse(
      readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")
    )
    const latest = journal.entries[journal.entries.length - 1]
    const snapshot = JSON.parse(
      readFileSync(
        path.join(MIGRATIONS_FOLDER, "meta", `${latest.tag.split("_")[0]}_snapshot.json`),
        "utf8"
      )
    )

    const pending = await generateMigration(snapshot, generateDrizzleJson(schema, snapshot.id))

    expect(
      pending,
      "schema.ts has changes with no migration: run `npm run db:generate` and commit backend/drizzle"
    ).toEqual([])
  })
})
