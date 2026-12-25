import "dotenv/config"
import path from "node:path"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"

// Applies the checked-in migrations in backend/drizzle (see Dockerfile CMD and
// package.json's db:migrate). The SQL was written by `npm run db:generate` and
// reviewed in a pull request, so a boot runs exactly what was merged: nothing
// is diffed against the live database, and nothing can prompt (#181).
//
// Every pending migration runs in one transaction. A failure rolls all of it
// back and exits non-zero, which stops the boot chain before the server
// starts - the container never serves on a half-applied schema.

// The same relative path from src/db (ts-node) and from dist/db (the image,
// where the Dockerfile copies the folder to /app/drizzle).
export const MIGRATIONS_FOLDER = path.resolve(__dirname, "../../drizzle")

// Arbitrary. Advisory locks are per database, so this only has to differ from
// the app's other keys (the reminder planner's, in jobs/planner.ts).
const MIGRATE_LOCK_KEY = 1810000001

async function appliedCount(client: Client): Promise<number> {
  const table = await client.query("select to_regclass('drizzle.__drizzle_migrations') as name")
  if (table.rows[0].name === null) return 0
  const count = await client.query("select count(*)::int as n from drizzle.__drizzle_migrations")
  return count.rows[0].n
}

// A database built by the old `drizzle-kit push` path has the tables but no
// record of any migration, so the baseline would die on its first CREATE TYPE.
// Say what is actually wrong instead.
async function assertNotBuiltByPush(client: Client): Promise<void> {
  const tables = await client.query(
    "select count(*)::int as n from pg_tables where schemaname = 'public'"
  )
  if (tables.rows[0].n === 0) return
  throw new Error(
    "This database has tables but no recorded migrations, so it predates " +
      "backend/drizzle. Recreate it, or mark the baseline as applied: see " +
      "'Databases built before migrations' in README.md."
  )
}

// Runs on its own connection rather than adminDb's pool: the lock below is a
// session lock, which belongs to one connection, and a pool hands out a
// different connection per query.
export async function runMigrations(
  options: { connectionString?: string; migrationsFolder?: string } = {}
): Promise<{ applied: number }> {
  const client = new Client({
    connectionString: options.connectionString ?? process.env.DATABASE_ADMIN_URL,
  })
  await client.connect()
  try {
    // drizzle's migrator does not serialise itself: it reads the last applied
    // migration outside its transaction, so two containers booting together
    // would both run the same SQL and one would fail. The lock makes the
    // second wait, then find nothing left to apply. Closing the connection
    // releases it, including when this process is killed mid-migration.
    const attempt = await client.query("select pg_try_advisory_lock($1) as locked", [
      MIGRATE_LOCK_KEY,
    ])
    if (!attempt.rows[0].locked) {
      console.log("Another process is migrating this database; waiting for it")
      await client.query("select pg_advisory_lock($1)", [MIGRATE_LOCK_KEY])
    }

    const before = await appliedCount(client)
    if (before === 0) await assertNotBuiltByPush(client)
    await migrate(drizzle(client), {
      migrationsFolder: options.migrationsFolder ?? MIGRATIONS_FOLDER,
    })
    return { applied: (await appliedCount(client)) - before }
  } finally {
    await client.end()
  }
}

if (require.main === module) {
  runMigrations()
    .then(({ applied }) => {
      console.log(applied === 0 ? "No pending migrations" : `Applied ${applied} migration(s)`)
      process.exit(0)
    })
    .catch((err) => {
      console.error(err)
      process.exit(1)
    })
}
