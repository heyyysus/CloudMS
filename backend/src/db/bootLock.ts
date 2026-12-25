import { sql } from "drizzle-orm"
import { adminDb } from "./pools"

// One advisory lock for every step of the boot chain (Dockerfile CMD:
// extensions, migrate, roles, rls). Several containers can start at once, and
// none of these steps is safe against a copy of itself: two CREATE EXTENSION
// IF NOT EXISTS collide on pg_extension's unique index, and two grant scripts
// fail with "tuple concurrently updated". Holding the same key makes the
// second container wait, then find the work done.
//
// Arbitrary. Advisory locks are per database, so this only has to differ from
// the app's other keys (the reminder planner's, in jobs/planner.ts).
export const BOOT_LOCK_KEY = 1810000001

type AdminTx = Parameters<Parameters<typeof adminDb.transaction>[0]>[0]

// Call first inside the step's transaction. The lock is released when that
// transaction ends, including when the process dies.
export async function takeBootLock(tx: AdminTx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOOT_LOCK_KEY})`)
}
