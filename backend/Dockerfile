FROM node:krypton AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:krypton AS prod-deps

WORKDIR /app

COPY package*.json ./
# Source maps and type declarations are never loaded at runtime.
RUN npm ci --omit=dev \
  && find node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' \) -delete

FROM node:krypton-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package*.json ./

# The migrations migrate.js applies. It resolves ../../drizzle from dist/db,
# which is /app/drizzle here.
COPY drizzle ./drizzle

# Prepare the database, then serve. Each step exits non-zero on failure, so
# `&&` stops the boot before the server listens on a schema that is not ready:
#   extensions - pgcrypto and pg_trgm, which the migrations' DDL needs.
#   migrate    - applies the checked-in SQL in ./drizzle that has not run yet,
#                in one transaction, under an advisory lock so containers
#                starting together take turns. Nothing is diffed against the
#                live database and nothing can prompt.
#   roles      - (re)grants the app role.
#   rls        - re-applies row-level security. schema.ts does not declare
#                the policies, so no migration creates them; this step does.
#   bootstrap  - PLATFORM_OWNER_EMAIL if set, and the automation user.
CMD ["sh", "-c", "node dist/db/extensions.js && node dist/db/migrate.js && node dist/db/roles.js && node dist/db/rls.js && node dist/db/bootstrap.js && node dist/index.js"]
