import "dotenv/config"
import { ensureBaselineUsers } from "./baselineUsers"

// Runs at container start (see Dockerfile CMD), after migrate.ts and roles.ts,
// before the server boots. Unlike db:seed this is safe against live data:
// every insert is insert-if-absent. Runs on adminDb since the app role has no
// reason to write these baseline rows itself.
async function main() {
  await ensureBaselineUsers()
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
