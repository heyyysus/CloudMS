import "dotenv/config"
import { defineConfig } from "drizzle-kit"

// `out` is where `npm run db:generate` writes migrations and where
// src/db/migrate.ts reads them from. Only `db:studio` uses dbCredentials:
// generate diffs schema.ts against drizzle/meta, never against a database.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_ADMIN_URL!,
  },
})
