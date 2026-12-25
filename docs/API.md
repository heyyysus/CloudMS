# API Reference: Clients, Persons, Policies, Vehicles, Policy Logs, Carriers, Accounting, Search, VIN decode

This documents the HTTP API for managing the personal-auto book of business:
clients, persons, auto policies, vehicles, policy logs, carriers,
cross-entity search, and VIN decoding.
It complements [`AUTH_SESSIONS_EXPLAINED.md`](./AUTH_SESSIONS_EXPLAINED.md),
which covers login/session mechanics and the `admin`/`staff` role model in
depth — this doc assumes that context and focuses on the resource routes.

## Conventions

- **Mounting**: routers are mounted at the app root (e.g. `GET /clients`, not
  `GET /api/v1/clients`) — nginx strips the `/api/v1` prefix before
  proxying to the backend, matching the existing `/auth/*` routes.
- **Auth**: every route below requires a valid `session` cookie bound to an
  active organization (`requireAuth` — see `auth/middleware.ts`). There is no
  anonymous access. A session with no org bound (or whose membership in its
  bound org was deactivated) gets `403 { error: "No active organization",
  code: "ORG_REQUIRED" }` from every route below, regardless of resource —
  see the **Auth for frontend clients** section.
- **Tenancy**: the session's organization never appears in a URL, header, or
  body. As of #119 and #120, people, clients, carriers, policies, vehicles,
  search, policy logs, policy attachments, and accounting documents (invoices,
  payments, receipts) are all scoped to the session's organization: a row
  belonging to another organization answers exactly as a missing row does —
  `404` on get/patch/delete, absent from lists and search results — never
  `403` and never a distinguishable error message. A carrier's NAIC and a
  policy's policy number are unique per organization rather than globally, so
  two agencies can hold the same NAIC or policy number. See
  [`multitenancy.md`](./multitenancy.md) for the rollout plan.
- **Roles**: `staff` and `admin`. Admins pass every `requireRole` check
  (admin-bypass), so the tables below only call out where a route is
  restricted beyond plain authentication.
- **Response shape**: list/detail endpoints return the repository row shape
  (or a repository's existing joined/"with details" shape) directly — none
  of these tables hold secrets, unlike `users`/`sessions`, so no field
  whitelisting is needed.
- **Errors**: `{ "error": string }`. Status codes:
  - `400` — request body/query failed validation (Zod), or the body is not
    valid JSON (`{ "error": "Malformed JSON body" }`)
  - `401` — no/invalid/expired session
  - `403` — authenticated but wrong role
  - `404` — no row with that id
  - `409` — a Postgres constraint would be violated (duplicate unique value,
    or a foreign key still referencing the row being deleted)
  - `413` / `415` — body too large, or in a charset or encoding the body
    parser cannot read
  - `500` — unexpected error (logged server-side, no detail leaked to the client)
- **Row ids**: every id and foreign key, in every route's params/body/
  response, is an opaque 22-character base64url string
  (`^[A-Za-z0-9_-]{22}$`), not a sequential integer — see
  [`multitenancy.md`](./multitenancy.md#row-ids) for why. A `:id` route param
  that doesn't match that pattern gets **404**, the same as a well-formed id
  with no matching row: the two are made indistinguishable on purpose so a
  malformed guess can't be told apart from an absent row (unlike the `400`
  a malformed *body* field gets).

## Auth for frontend clients

Session auth is cookie-based, not a bearer token — see
[`AUTH_SESSIONS_EXPLAINED.md`](./AUTH_SESSIONS_EXPLAINED.md) for the full
mechanics. What a frontend integration needs to know:

- The `session` cookie is `httpOnly`, so client-side JS cannot read it — the
  browser just needs to send it automatically. Any `fetch`/`axios` call to
  these endpoints **must** set `credentials: "include"` (fetch) or
  `withCredentials: true` (axios), or the cookie won't be sent and every
  request will 401.
- There is no refresh-token flow; a session lasts 7 days and a fresh login
  is required after that (or after 401).
- Every route below uses `requireSession` (authenticated, but no active
  org required), not `requireAuth` — they have to work for a session that
  isn't bound to an org yet. Every other route in this doc requires
  `requireAuth`.

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/google` | body `{ idToken }`. Sets the cookie. `403 Account not authorized` if there's no user row for the verified email, the user is disabled, or the user has zero active org memberships (same message for all three - doesn't leak which). Auto-binds the session's org if the user has exactly one active membership; leaves it unbound (`null`) if they have more than one. |
| GET | `/auth/me` | current `{ user, org, memberships }` for the session. `user.role` and `org` are `null` when the session has no org bound. |
| POST | `/auth/org` | body `{ orgId }`. Re-binds the session to an org the caller has an active membership in; `403 Not a member of that organization` otherwise. Returns the same shape as the two above. This is how a multi-membership user (or one switching orgs) picks/changes which org their session is bound to. |
| POST | `/auth/logout` | clears the cookie and deletes the session row. |
| GET | `/auth/avatar` | `302` to the caller's profile picture: a short-lived signed R2 URL for an uploaded one, else the picture Google reported at sign-in. `404` when there is neither. Meant as an `<img src>`; the cookie authorizes it. |
| PUT | `/auth/avatar` | body is the raw image bytes with an `image/*` `Content-Type`; JPEG, PNG, WebP or GIF, sniffed from the bytes, max 2 MB (`413`). Stored in the attachments bucket under `avatars/<userId>/`, replacing any previous upload. Returns the same `{ user, org, memberships }` shape as the routes above. `503` when R2 is not configured. |

`user.avatarVersion` is `null` when the user has no picture, otherwise an
opaque token that changes whenever the picture does - append it to the
`/auth/avatar` URL as a query string so the browser never shows a stale one.
Google's picture is recorded at every sign-in until the user uploads their
own; after that the upload wins and sign-in never touches it again.

`POST /auth/google` and `POST /auth/org` both return, and `GET /auth/me`
always returns:

```json
{
  "user": {
    "id": "F78F3zeSZZj2UmfP0hYjqw",
    "email": "a@example.com",
    "name": "A",
    "role": "admin",
    "isPlatformOwner": false
  },
  "org": { "id": "5b4UX2tHkZlKKQxcPr3dnA", "name": "Acme Agency", "slug": "acme" },
  "memberships": [
    { "orgId": "5b4UX2tHkZlKKQxcPr3dnA", "name": "Acme Agency", "slug": "acme", "role": "admin" }
  ]
}
```

`org` is `null` and `user.role` is `null` when the session has no org bound
(new login with multiple memberships, or after `/auth/org` rejected a
switch). `memberships` lists every org the user has an *active* membership
in, regardless of which one (if any) the session is currently bound to.
`user.isPlatformOwner` is independent of `role` and of any org binding — it
is a deployment-level capability seeded from `PLATFORM_OWNER_EMAIL`, not a
membership. `POST /organizations` (below) is the only route that checks it.
A platform owner is also the one case `POST /auth/google` lets through with
zero active memberships, since they act before any organization exists.

## No pagination

None of the list endpoints below (`/persons`, `/clients`, `/policies`,
`/vehicles`, `/policy-logs`, `/carriers`) accept or return pagination params (`page`,
`cursor`, `limit`, etc.) — they always return the full table. Only the
search endpoints (`?q=`) cap results (10 or 50, see below). A frontend
should not build pagination UI against these list endpoints yet.

## Response shapes

Field names below match the JSON keys returned by the API (camelCase, as
serialized from the Drizzle row types in `src/types/index.ts`). Every bare
row includes `id`, `createdAt`, and `updatedAt` (ISO datetime strings)
unless noted.

- **Person** (bare): `id`, `firstName`, `lastName`, `dateOfBirth` (`"YYYY-MM-DD"`),
  `maritalStatus` (nullable), `gender`, `relationToInsured`, `createdAt`, `updatedAt`.
- **Client** (bare, e.g. nested as `client` in Policy detail): `id`,
  `namedInsuredId`, `secondNamedInsuredId` (nullable), `mailingAddress`
  (nullable), `physicalAddress` (nullable), `createdAt`, `updatedAt`. **No
  nested objects** — just the foreign key ids. Plain `GET /clients` does
  **not** return this bare shape (see below).
- **Client detail** (`GET /clients/:id`, and the create/update response):
  the bare Client fields **plus** `namedInsured` (Person),
  `secondNamedInsured` (Person, nullable), `phones` (array of
  `{ id, clientId, phoneNumber, createdAt }`), `emails` (array of
  `{ id, clientId, email, createdAt }`), `policies` (array of bare
  AutoPolicy rows).
- **AutoPolicy** (bare, e.g. from plain `GET /policies`): `id`, `clientId`,
  `carrierId`, `policyNumber`, `policyAddress1`, `policyAddress2`,
  `policyCity`, `policyState`, `policyZip` (all nullable), `effectiveDate`,
  `expirationDate`, `status`, `createdAt`, `updatedAt`.
- **Policy detail** (`GET /policies/:id`): the bare AutoPolicy fields
  **plus** `client` (bare Client), `carrier` (bare Carrier), `vehicles`
  (array of bare Vehicle rows), `policyDrivers` (array of
  `{ id, policyId, driverId, createdAt, driver: { ...driver fields, person: Person } }`).
- **Vehicle** (bare): `id`, `policyId`, `vin`, `make`, `model`, `year`,
  `garagingZip`, ten coverage fields (`coverageBi`, `coveragePd`,
  `coverageUmbi`, `coverageUmpd`, `coverageCdw`, `coverageMedpay`,
  `coverageColl`, `coverageComp`, `coverageRentalReimbursement`,
  `coverageTowing`, all nullable strings), `createdAt`, `updatedAt`.
  These columns are free text; the frontend coverage dropdowns constrain
  entry to a standard set of limit/deductible values defined in
  `frontend/src/lib/coverage-options.ts` (a value outside that list, e.g. one
  entered before the dropdown existed, is still accepted and displayed as-is).
  `coverageCdw` (collision deductible waiver) is presented as a checkbox that
  mirrors the vehicle's `coverageColl` value rather than being entered
  directly: waived stores the current Collision deductible, unwaived stores
  `null`.
- **Carrier** (bare): `id`, `name`, `naic`, `createdAt`, `updatedAt`.

**Important — `GET /clients` (with or without `q`) never returns the bare
Client row.** Both return the **Client detail shape minus `policies`**:
bare Client fields + `namedInsured`, `secondNamedInsured`, `phones`,
`emails` — no `policies` array either way. A frontend list view can render
an insured's name straight off either response without branching on
whether `q` was passed.

- Plain `GET /clients` returns every client in the org, ordered by the
  named insured's last name then first name.
- `GET /clients?q=` returns the same shape but filtered to the query match
  and capped at 50 results (see below). Unlike the bare list, the `?q=`
  branch has no `ORDER BY` at all, so its order is unspecified — sort
  client-side if you need one.
- `GET /policies?q=` returns a **custom projection**, not a bare
  AutoPolicy row: `{ id, policyNumber, status, effectiveDate,
  expirationDate, clientId, clientName }` — note there is no `carrierId`,
  `policyAddress`, or `createdAt`/`updatedAt` here, and `clientName` (a
  derived `"First Last"` string) doesn't exist anywhere else in the API.
  Plain `GET /policies` (no `q`) returns bare AutoPolicy rows instead.
- `GET /search?q=` returns `{ clients: [...], policies: [...] }` using
  these same two search-result shapes (client-detail-minus-policies, and
  the policy projection), not the bare/detail shapes.

## Persons

`persons` is the shared record for any individual: named insured,
co-insured, or driver.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/persons` | any | `listPersons()` |
| GET | `/persons/:id` | any | `findPersonById(id)`, 404 if missing |
| POST | `/persons` | any | body validated against `createPersonBody` |
| PATCH | `/persons/:id` | any | partial body, `.partial()` of the create schema |
| DELETE | `/persons/:id` | **admin** | 409 if referenced by a client or driver (no cascade) |

Body fields: `firstName`, `lastName`, `dateOfBirth` (`YYYY-MM-DD`),
`maritalStatus` (optional; `single`/`married`/`divorced`/`widowed`/`separated`),
`gender` (`m`/`f`/`other`), `relationToInsured`
(`self`/`spouse`/`child`/`sibling`/`significant-other`/`other-related`/`other`).

Example response (`GET /persons/:id`):

```json
{
  "id": "asPKUHKVllwJIJ2akLAHew",
  "firstName": "Jane",
  "lastName": "Doe",
  "dateOfBirth": "1987-07-22",
  "maritalStatus": "married",
  "gender": "f",
  "relationToInsured": "self",
  "createdAt": "2026-07-14T17:48:07.653Z",
  "updatedAt": "2026-07-14T17:48:07.653Z"
}
```

## Clients

A `clients` row is a household/account: a named insured (+ optional
co-insured), mailing/physical address, phones, emails, and policies.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/clients` | any | `listClients()` — detail-minus-`policies` shape, ordered by last name then first name; add `?q=` to search instead (see below) |
| GET | `/clients/:id` | any | `getClientWithDetails(id)` — includes `namedInsured`, `secondNamedInsured`, `phones`, `emails`, `policies`; 404 if missing |
| POST | `/clients` | any | creates the client row, then replaces phones/emails if provided |
| PATCH | `/clients/:id` | any | partial; only touches phones/emails if those keys are present |
| DELETE | `/clients/:id` | **admin** | 409 if the client still has policies (no cascade) |

Body fields: `namedInsuredId` (person id, required), `secondNamedInsuredId`
(optional person id), `mailingAddress`, `physicalAddress` (both optional
free text), `phones` (optional `string[]`), `emails` (optional `string[]`).

**Phones/emails are replace-all, not diffed**: omitting `phones` from a
PATCH body leaves existing phone rows untouched; passing `phones: []`
deletes all of them; passing `phones: [...]` replaces the full set. Same
for `emails`. This keeps the write model simple since these rows have no
identity worth preserving beyond their value.

Example response (`GET /clients/:id`, `POST /clients`, and `PATCH
/clients/:id` all include the trailing `policies` array shown below; plain
`GET /clients` and `GET /clients?q=` return this same shape minus
`policies` — see [Response shapes](#response-shapes)):

```json
{
  "id": "V_XKe5zEUUAUtIrZ8Uo5fQ",
  "namedInsuredId": "uJDhJKFXiT_GhYMsgnSnNw",
  "secondNamedInsuredId": null,
  "mailingAddress": "42 Wallaby Way",
  "physicalAddress": null,
  "createdAt": "2026-07-14T17:48:07.653Z",
  "updatedAt": "2026-07-14T17:48:07.653Z",
  "namedInsured": { "id": "uJDhJKFXiT_GhYMsgnSnNw", "firstName": "Smoke", "lastName": "Tester", "...": "..." },
  "secondNamedInsured": null,
  "phones": [
    { "id": "izFFNuDEbIDqsNi4KygxzQ", "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ", "phoneNumber": "555-867-5309", "createdAt": "2026-07-14T17:48:07.653Z" }
  ],
  "emails": [
    { "id": "P42OrLdpCdrTHdEpqC-H6w", "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ", "email": "smoke@example.com", "createdAt": "2026-07-14T17:48:07.653Z" }
  ],
  "policies": [
    { "id": "D4oED1x1JG_DyT9t1CHPCA", "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ", "carrierId": "uOsyWqOgvLnutT9kgJZe4A", "policyNumber": "SMOKE-POL-001", "...": "..." }
  ]
}
```

## Auto Policies

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/policies` | any | `listAutoPolicies()`; `?clientId=` filters to one client; `?q=` searches instead |
| GET | `/policies/:id` | any | `getPolicyWithDetails(id)` — includes `client`, `carrier`, `vehicles`, and `policyDrivers` (each with its `driver` and that driver's `person`); 404 if missing |
| POST | `/policies` | any | body validated against `createPolicyBody`; may include nested `vehicles`/`drivers` (see below), created atomically with the policy |
| PATCH | `/policies/:id` | any | partial; may include `vehicles`/`drivers` (replace-all, see below); the whole update — parent fields plus both child collections — runs in one transaction |
| DELETE | `/policies/:id` | **admin** | vehicles and policy-driver links cascade automatically |

Body fields: `clientId`, `carrierId`, `policyNumber` (unique),
`policyAddress1`, `policyAddress2`, `policyCity`, `policyState`, `policyZip`
(all optional), `effectiveDate`, `expirationDate` (`YYYY-MM-DD`), `status`
(optional; `pending`/`active`/`cancelled`/`expired`, default `pending`).

**Date order:** `expirationDate` must be after `effectiveDate`, or the request
is a `400` (`"Expiration date must be after the effective date"`).

- **POST** always checks it.
- **PATCH checks it only when the request changes a date.** A date that is
  omitted, or sent with its stored value, is not a change. So a policy already
  stored with inverted or equal dates still accepts a PATCH of `status`, its
  vehicles, or anything else, and is only held to the rule once one of its
  dates moves.
- When a PATCH changes one date, it is compared with the stored other one. The
  policy row is locked for that comparison, so two concurrent single-date
  PATCHes cannot each pass against a date the other is replacing.

Both POST and PATCH additionally accept:

- `vehicles` (optional array): vehicle objects as in the [Vehicles](#vehicles)
  body fields, minus `policyId` (injected server-side). Each may carry
  `pre1981`; the [VIN rules](#vin-rules) apply to each.
- `drivers` (optional array): each entry is either
  `{ "kind": "existing", "personId": string, "dlNumber"?: string, "rating"?: "rated"|"excluded", "sr22"?: boolean }`
  — reusing that person's `drivers` row if one already exists (in which case
  `dlNumber`/`rating`/`sr22` are ignored) — or
  `{ "kind": "new", "person": {...Person body fields...}, "dlNumber"?: string, "rating"?: ..., "sr22"?: ... }`,
  which creates the person and driver in the same transaction. `dlNumber` is
  optional on both branches: an agency may not have a driver's license
  number yet (e.g. a prospect client), so a `drivers` row can be created or
  reused without one. A blank or whitespace-only `dlNumber` is treated the
  same as an omitted one and is stored as `NULL`.

**On PATCH, `vehicles`/`drivers` are replace-all, not diffed**: omitting the
key leaves that collection untouched; `[]` deletes every row in it;
`[...]` replaces the full set (so vehicle row ids change on every PATCH that
includes `vehicles`). Removing a driver only deletes its `policy_drivers`
link — the underlying `drivers`/`persons` rows are never deleted, since a
person may be a client, an insured, or linked to another policy. The parent
field update and both child replacements happen inside one transaction, so a
validation failure (e.g. an unknown `personId`) rolls back the whole PATCH.

Replace-all sends no vehicle ids, so an incoming vehicle is matched to a
stored one **by VIN**: a VIN already on the policy counts as unchanged (see
[VIN rules](#vin-rules)), any other VIN is new.

Example response (`GET /policies/:id`, `POST /policies`, and
`PATCH /policies/:id` all return this same detail shape):

```json
{
  "id": "D4oED1x1JG_DyT9t1CHPCA",
  "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ",
  "carrierId": "uOsyWqOgvLnutT9kgJZe4A",
  "policyNumber": "SMOKE-POL-001",
  "policyAddress1": null,
  "policyAddress2": null,
  "policyCity": null,
  "policyState": null,
  "policyZip": null,
  "effectiveDate": "2026-01-01",
  "expirationDate": "2027-01-01",
  "status": "pending",
  "createdAt": "2026-07-14T17:48:07.653Z",
  "updatedAt": "2026-07-14T17:48:07.653Z",
  "client": { "id": "V_XKe5zEUUAUtIrZ8Uo5fQ", "namedInsuredId": "uJDhJKFXiT_GhYMsgnSnNw", "...": "..." },
  "carrier": { "id": "uOsyWqOgvLnutT9kgJZe4A", "name": "SmokeCarrier", "naic": "SMK0000001", "...": "..." },
  "vehicles": [{ "id": "wRqmZCTnAfAYpVePwYOsLg", "policyId": "D4oED1x1JG_DyT9t1CHPCA", "vin": "1HGCM82633A123456", "...": "..." }],
  "policyDrivers": [
    {
      "id": "b9quhBm6NM7MfEQm6-eONw",
      "policyId": "D4oED1x1JG_DyT9t1CHPCA",
      "driverId": "3_U63RWO1XBQ2fI_TV2MBQ",
      "createdAt": "2026-07-14T17:48:07.653Z",
      "driver": { "id": "3_U63RWO1XBQ2fI_TV2MBQ", "personId": "uJDhJKFXiT_GhYMsgnSnNw", "dlNumber": "D1234567", "rating": "rated", "sr22": false, "person": { "id": "uJDhJKFXiT_GhYMsgnSnNw", "firstName": "Smoke", "...": "..." } }
    }
  ]
}
```

Note: `GET /policies?q=` and `GET /policies?clientId=` do **not** return
this shape — see the projection under
[Response shapes](#response-shapes) and the example in the Search section
below.

## Vehicles

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/vehicles` | any | `?policyId=` filters to one policy (`listVehiclesByPolicyId`); omitted, lists all (`listVehicles`) |
| GET | `/vehicles/:id` | any | `findVehicleById(id)`, 404 if missing |
| POST | `/vehicles` | any | body validated against `createVehicleBody` |
| PATCH | `/vehicles/:id` | any | partial |
| DELETE | `/vehicles/:id` | any (no admin restriction) | |

Body fields: `policyId`, `vin` (unique per policy; see
[VIN rules](#vin-rules)), `pre1981` (optional boolean, request-only), `make`,
`model`, `year`,
`garagingZip`, plus ten optional coverage limit strings: `coverageBi`,
`coveragePd`, `coverageUmbi`, `coverageUmpd`, `coverageCdw`,
`coverageMedpay`, `coverageColl`, `coverageComp`,
`coverageRentalReimbursement`, `coverageTowing`.

### VIN rules

The same rules apply to `POST /vehicles`, `PATCH /vehicles/:id`, and nested
`vehicles` on `POST /policies` and `PATCH /policies/:id`. A stored VIN is
always trimmed and upcased.

| `pre1981` | Accepted `vin` | Also required |
|---|---|---|
| omitted or `false` | exactly 17 characters, `A-Z`/`0-9` excluding `I`, `O`, `Q` (the `/vin-decode` rule) | |
| `true` | 1 to 17 characters, `A-Z`/`0-9` (`I`, `O`, `Q` allowed) | `year` before 1981 |

`pre1981` is the form's "This is a pre-1981 vehicle" checkbox: VINs were not
standardised to 17 characters before model year 1981. It is **not stored and
never returned** — it only selects the rule for this request. `pre1981: true`
with a `year` of 1981 or later is a `400` whatever the VIN, so the flag cannot
admit a short VIN on a modern vehicle. On `PATCH /vehicles/:id` the stored
`year` is used when the request sends none.

**The VIN is checked only when the request sets or changes it.** Rows written
before these rules existed may hold a short or empty VIN, and they stay
editable:

- `PATCH /vehicles/:id` without `vin`, `year` or `pre1981` never checks the
  VIN.
- A `vin` equal to the stored one (ignoring case and surrounding spaces) is
  unchanged: it is accepted and kept as stored, even if the rules above would
  reject it. On `PATCH /policies/:id` "the stored one" is any vehicle already
  on that policy with that VIN.
- One exception: a vehicle whose stored `year` is before 1981 cannot move to
  1981 or later while keeping a VIN that is not a standard 17-character one.

Errors are `400`: `"A VIN is 17 characters"`, `"Invalid VIN"`,
`"A pre-1981 VIN is 1 to 17 letters and digits"`,
`"Only a vehicle with a model year before 1981 can be marked pre-1981"`.

## Policy Logs

A `policy_logs` row is a free-text note attached to a policy — staff and
admins use it to record a running history of calls, changes, and other
activity on that policy. **Logs are append-only**: there is no PATCH or
DELETE, only create and list.

Logs come from two places. Most are typed by a staff member through `POST
/policy-logs` below. The rest are written automatically by accounting actions
— creating or voiding an invoice, recording or voiding a payment each append
one (see [Accounting](#accounting)). An auto-written log is an ordinary
`policy_logs` row in every respect: it shares the policy's `logNumber`
sequence and is authored by the user who performed the action, so there is no
`source` flag to filter on. Its body identifies it, e.g. `Invoice #42 created
— total $400.00 (new business sweep $300.00, new business fee $100.00).`

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/policy-logs?policyId=` | any | `listPolicyLogsByPolicyId(policyId)`; `policyId` is required; newest first (`logNumber` descending) |
| POST | `/policy-logs` | any | body validated against `createPolicyLogBody`; 404 if `policyId` doesn't reference a policy |

Body fields: `policyId` (required), `body` (required, 1-5000 characters,
trimmed).

`logNumber` and `authorId` are **never accepted from the client** — the
server assigns them:

- `logNumber` is a counter scoped to the policy, starting at 1 and counting
  up (1, 2, 3, ... independently per `policyId`), computed inside the same
  transaction as the insert.
- `authorId` is always the session user (`req.user.id`) — the log records
  who was actually authenticated when it was created, not a client-supplied
  value.

Example response (`GET /policy-logs?policyId=D4oED1x1JG_DyT9t1CHPCA`, `POST /policy-logs`):

```json
[
  {
    "id": "f6TaYWX6Hc0o_9-0tsTOZA",
    "policyId": "D4oED1x1JG_DyT9t1CHPCA",
    "logNumber": 2,
    "body": "Sent updated declarations page to the client.",
    "createdAt": "2026-07-15T14:00:00.000Z",
    "author": { "id": "wBbO-5fcM_WaEinFFstt8g", "name": "Jane Staff", "email": "jane@example.com" }
  },
  {
    "id": "xvFXFPad0-NJeRaKJEXLtg",
    "policyId": "D4oED1x1JG_DyT9t1CHPCA",
    "logNumber": 1,
    "body": "Called the client to confirm garaging address.",
    "createdAt": "2026-07-14T17:48:07.653Z",
    "author": { "id": "wBbO-5fcM_WaEinFFstt8g", "name": "Jane Staff", "email": "jane@example.com" }
  }
]
```

Note the `author` field is a small joined object (`id`, `name`, `email`),
not just an `authorId`, and there is no `updatedAt` — logs are immutable
once created, so there is nothing to have been updated.

## Policy Log Attachments

A `policy_log_attachments` row files one policy attachment under one policy
log, so opening a log shows the documents that belong to it. Staff create
these from the Attachments subtab — select one or more files, then pick a
single log — and the server creates them too: the change form, invoice, and
receipt PDFs it generates are linked to the log the same action appended.

Unlike logs and attachments, **links are not append-only**. An association is
an editorial judgement, so any authenticated user may remove any link,
including one somebody else made. Removing a link never touches the log or
the attachment.

Both ends must belong to the same policy. Voided documents follow the same
visibility rule as `GET /policy-attachments`: a link whose attachment is
voided is withheld from staff and returned to admins.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/policy-log-attachments?policyId=` | any | every link on the policy, newest first; `policyId` is required. One call serves every log — filter client-side by `logId` |
| POST | `/policy-log-attachments` | any | body validated against `linkPolicyLogAttachmentsBody`; returns 201 with the created links |
| DELETE | `/policy-log-attachments/:id` | any | `:id` is the **link's** id, not the attachment's; 204, or 404 if unknown |

POST body: `logId` (required), `attachmentIds` (required, 1-50 row ids). Many
attachments to one log — the shape of the selection UI.
Re-linking a pair that is already linked is a no-op rather than a conflict,
so a double submit is safe. Returns 404 for an unknown `logId` or
`attachmentId`, and 400 when an attachment belongs to a different policy than
the log.

`linkedBy` is **never accepted from the client** — it is always the session
user, and it credits whoever made the link, which is not necessarily the
attachment's uploader.

Example response (`GET /policy-log-attachments?policyId=D4oED1x1JG_DyT9t1CHPCA`):

```json
[
  {
    "id": "cNQFr-VHtvqt40RDhwzrVA",
    "logId": "f6TaYWX6Hc0o_9-0tsTOZA",
    "createdAt": "2026-07-15T14:05:00.000Z",
    "linkedBy": { "id": "wBbO-5fcM_WaEinFFstt8g", "name": "Jane Staff", "email": "jane@example.com" },
    "attachment": {
      "id": "YZIcUd60lcipF6QRl5WhdQ",
      "policyId": "D4oED1x1JG_DyT9t1CHPCA",
      "fileName": "Policy Change Form.pdf",
      "description": "Auto-generated summary of this edit",
      "mimeType": "application/pdf",
      "sizeBytes": 41230,
      "isVoided": false,
      "sourceType": "policy_change",
      "sourceId": "D4oED1x1JG_DyT9t1CHPCA",
      "createdAt": "2026-07-15T14:05:00.000Z",
      "uploadedBy": { "id": "wBbO-5fcM_WaEinFFstt8g", "name": "Jane Staff", "email": "jane@example.com" }
    }
  }
]
```

The attachment is embedded rather than referenced so a client can render a
log's documents without also holding the attachments list — and so an admin
still sees a voided document here after it has dropped out of that list. As
everywhere else, `storageKey` is never included; download URLs come from
`GET /policy-attachments/:id/link`.

## Carriers

Included because policies require a `carrierId` — without a carriers
endpoint there'd be no way to create a policy through the API. Reads are open
to any signed-in user because the policy forms need the list to render their
carrier picker; writes are admin-only, since carriers are shared reference
data that policies, invoice items, and the trust ledger all point at.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/carriers` | any | `listCarriers()` — every carrier, active and inactive |
| GET | `/carriers/:id` | any | `findCarrierById(id)`, 404 if missing |
| POST | `/carriers` | **admin** | `name`, `naic` (unique); optional details below |
| PATCH | `/carriers/:id` | **admin** | partial |
| DELETE | `/carriers/:id` | **admin** | 409 if the carrier is referenced anywhere |

Fields: `name` (≤150), `naic` (≤10, unique), `isActive` (default `true`),
`phone` (≤30), `email`, `website`, `producerCode` (≤50), `notes` (≤2000).
Every optional field accepts `null` or `""` and is stored as `NULL`; `email`
and `website` are format-checked. A PATCH leaves any field it omits untouched.

`isActive` is how a carrier is retired: every FK into `carriers` is `ON DELETE
no action`, so a carrier that has ever been used cannot be deleted. An
inactive carrier drops out of the picker for new policies but still displays
on policies already written on it.

Status codes specific to these routes:

- `409` on POST/PATCH — a carrier with that NAIC already exists.
- `409` on DELETE — the carrier is referenced by existing policies or invoices.

## Organizations

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/organizations` | **platform owner** | `requireSession`, not `requireAuth`, same reason as POST below. `listOrganizations()` - every organization, ordered by name. Response `{ organizations: [{ id, name, slug }] }`. |
| POST | `/organizations` | **platform owner** | `requireSession`, not `requireAuth` - no org context exists yet. Body `{ name, slug, admin: { email, name? } }`. Creates the organization and seats `admin` as its first admin in one call, atomically: if seating the admin fails (duplicate/deleted email), the organization is rolled back too, so a create never leaves a zero-admin org behind. |

`slug` is lowercase letters, digits, and hyphens, unique across all
organizations (`409` on a collision). The response is
`{ organization, admin: { id, email, name, role }, email }`; `admin.role` is
always `"admin"`, and `email` is the welcome send's outcome in the same shape
`POST /users/invite` returns it (`{ status: "sent" | "failed", resendId? }`).
The organization and its admin are committed before the send, so a `failed`
email still comes back with `201` - the admin exists and can sign in, they
just have not been told. This is how the very first organization on a deployment gets
created — see `PLATFORM_OWNER_EMAIL` in `backend/.env.example` and
`docs/multitenancy.md`'s Onboarding section. Out of scope for now: adding a
second admin to an existing org (`POST /users/invite` with `role: "admin"`,
once the org has its first member with an active session, covers that),
renaming, or deleting an organization.

## Users

Administers **memberships of the caller's active org**, not a global user
list — every route here operates on `org_memberships` scoped to `req.orgId`,
even though the path says `/users/:id` (`:id` is a user id; the route looks
up that user's membership in the caller's org). Every route here is
admin-only (of the active org).

| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/users/invite` | **admin** | body `{ email, name?, role? }`. Creates the user row (if the email is new) or adds a membership to an existing one, and sends the welcome email. |
| GET | `/users` | **admin** | every member of the active org, ordered by user id - includes disabled (but not platform-deleted) members. |
| PATCH | `/users/:id` | **admin** | body `{ name?, role?, isActive? }`. `name` updates the (global) user row; `role`/`isActive` update the caller's-org membership only. |
| POST | `/users/:id/resend-welcome` | **admin** | re-sends the welcome email for the caller's-org membership; body `{ email: <result> }` |
| DELETE | `/users/:id` | **admin** | deactivates the membership (`isActive: false`) and drops that org's sessions for the user. Not a global delete - the user row, and any membership in another org, are untouched. `204` on success. |
| POST | `/users/:id/restore` | **admin** | reachable only after a *platform-level* delete (see below, not `DELETE /users/:id` above) reverses it and re-activates (or creates) the membership in the caller's org. |

User rows from these routes carry `id`, `email`, `name`, `role`, `isActive`,
`hasSignedIn`, `createdAt`, and `updatedAt`. `googleSub` is never exposed;
`hasSignedIn` reports whether it is set, which distinguishes an invited user
who has never signed in from one who has. `email` is not editable — it is the
identity the Google account is matched on, so changing it would orphan the
login rather than rename it. **`role` and `isActive` are the caller's-org
membership's, not the user row's** — the user row has its own `isActive`
too, but that's the platform-level flag (see below), not what these
responses report.

One guard applies to PATCH and DELETE:

- `400` — an admin tried to change their own role, disable their own
  account, or delete themselves. Renaming yourself is allowed.

That single rule is also what keeps the *organization* from ever losing its
last admin, so there is no separate "last admin" check: `requireAuth` +
`requireRole("admin")` mean the caller is always an active admin of this org,
and they can only ever demote, disable, or delete someone else, so they
themselves always survive the change.

Disabling (PATCH `isActive: false`) or deleting a membership deletes that
user's sessions **in this org only**, so they are logged out of it
immediately rather than at their next request - a session they hold in a
different org is untouched. (`requireAuth` also rejects a deactivated
membership with `403 { code: "ORG_REQUIRED" }` on its next request even if a
session row survives, and `POST /auth/google` won't auto-bind to an org
where the membership is inactive.)

Re-inviting an email that already has a (deactivated) membership in the
caller's org reactivates it (`201`, updating `role`) rather than creating a
duplicate `users` row; re-inviting an email that's already an *active*
member of the org is a `409`. There is also a separate, platform-level
"account is disabled everywhere" state (`users.deletedAt`, distinct from any
org's membership `isActive`) that these routes don't produce — it's reserved
for a future platform-admin capability. `POST /users/invite` surfaces it as
`409 { error: "This email belonged to a deleted user", deletedUserId }`, and
`POST /users/:id/restore` is how it's undone.

The welcome-email result is never fatal: a mail failure comes back as
`{ status: "failed", error }` alongside a `201`/`200`, because the account
itself was created or updated successfully.

## Accounting

The agency runs a **trust-accounting** model. A client pays the agency, the
money sits in the agency **trust account**, and once an invoice is paid in
full the agency "sweeps" the carrier's share out to the carrier and keeps its
fee. Every transaction is a policy-scoped **invoice** (one or more line items)
plus the **payments** made against it; each payment mints a **receipt**. The
**trust ledger** records every movement of money in/out of the trust account.

All accounting records are **immutable** — there is no PATCH or DELETE.
Corrections are made by **voiding**, which posts reversing trust-ledger entries
rather than editing or deleting rows. Voiding is **admin-only** (both the
invoice and the payment routes); everything else here is open to any
authenticated user. All invoices, payments, and receipts are
listable with just a `clientId` (or a `policyId`), per requirement.

Every one of those writes also appends a [policy log](#policy-logs) describing
it — invoice created, invoice voided, payment recorded, payment voided —
authored by the acting user. The log is written in the same transaction as the
accounting record, so the two cannot disagree: a request that 4xxs (a payment
against a closed invoice, a void refused for having active payments) writes no
log at all.

### Money format

Monetary values are **decimal strings** backed by `numeric(12,2)` columns
(e.g. `"400.00"`). Amounts nested inside a related object (e.g. `payment.amount`
inside a receipt, or `items[].amount` inside an invoice) are canonical decimals
and **may drop trailing zeros** (`"300"` == `"300.00"`); parse before comparing.
Top-level computed fields (`total`, `amountPaid`, `amountApplied`, `changeGiven`,
`amountDueAfter`, trust `balance`) always carry two decimals.

Amounts sent in a body (`items[].amount`, payment `amount`) may be a JSON
number or a decimal string. They must be positive, whole cents (at most two
decimals: `0.004` and `"10.005"` are `400`), and at most `9999999999.99`, the
column maximum; an invoice's items must also sum to no more than that.

### Invoices

An invoice belongs to a policy and has one or more line items. Each item is one
of two **categories**: `sweep` (the carrier's share — money that leaves trust to
a carrier) or `agency` (the agency's fee). The item `type` fixes the category:

- **sweep** types: `new_business_sweep`, `installment_payment_sweep`, `endorsement_sweep`
- **agency** types: `new_business_fee`, `installment_payment_fee`, `endorsement_fee`

A sweep item defaults its `carrierId` to the policy's carrier (overridable per
item); an agency item never carries a carrier. `status` is `open` (amount still
due), `closed` (paid in full), or `void`. `total`/`amountPaid` are server-managed.

Every invoice carries an `invoiceNumber` — a plain integer allocated per
organization (1, 2, 3, ... independently per agency), alongside its `id`.
`id` is still the opaque row id that URLs and query keys use; `invoiceNumber`
is what's printed on PDFs and policy-log entries.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/invoices?clientId=` or `?policyId=` | any | list, newest first; one filter required |
| GET | `/invoices/:id` | any | full detail: items (+carrier), payments, receipts, client, creator |
| POST | `/invoices` | any | `createInvoiceBody`; 404 if `policyId` missing; 201 with detail |
| POST | `/invoices/:id/void` | admin | 409 if it has active (non-voided) payments; void those first |

Create body: `policyId` (required), `note` (optional), `items[]` (min 1) — each
`{ category, type, carrierId?, description?, amount }`. `createdBy` is stamped
from the session user, never accepted from the client.

### Payments & receipts

Recording a payment applies as much as the invoice still owes; any excess is
**change handed back** (recorded on the receipt, never held in trust). When a
payment settles the invoice, the invoice **closes** and the carrier/agency
shares are swept out of trust. Invoices support **installments** — multiple
payments over time until closed. Payment methods: `cash`, `check`,
`credit_card`, `debit_card`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/payments?clientId=` or `?policyId=` | any | list, newest first |
| GET | `/payments/:id` | any | detail with receipt + invoice |
| POST | `/payments` | any | `recordPaymentBody`; 404 unknown invoice; 409 if invoice not `open`; **201 returns the receipt** |
| POST | `/payments/:id/void` | admin | reverses trust entries, reopens the invoice, voids the receipt; 409 if already void |
| GET | `/receipts?clientId=` or `?policyId=` | any | list, newest first |
| GET | `/receipts/:id` | any | receipt detail |

Payment body: `invoiceId`, `method`, `amount` (> 0), `note` (optional, on the
payment), `receiptNote` (optional, on the receipt). `createdBy` is the session
user. A receipt carries `amountApplied`, `changeGiven`, `amountDueAfter`, and
`invoiceClosed` (whether this payment closed the invoice), plus a
`receiptNumber` — a plain integer allocated per organization, alongside its
`id`, the same way `invoiceNumber` works above.

### Trust ledger

Every payment/sweep/fee (and their reversals) is a `trust_ledger` row with a
`direction` of `in` or `out`. Balance = sum(in) − sum(out); reversals are
opposite-direction rows that net out automatically.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/trust-ledger?clientId=` or `?policyId=` | any | ledger rows, newest first |
| GET | `/trust-balance?clientId=` or `?policyId=` | any | `{ clientId\|policyId, balance }` |

Entry types: `payment_received` (in), `carrier_sweep` (out, carries `carrierId`),
`agency_fee` (out). A fully collected-and-settled transaction nets the trust
balance back to `0.00`.

### Trust reporting

Org-wide reads over the same `trust_ledger` rows, admin-only: a date-ranged
summary, a bucketed series, and a paginated entry list. All three take
`?range=this-month|last-3-months|ytd|all-time` and bucket in the
organization's `reminder_timezone` (`this-month` by day, `last-3-months` by
week, `ytd` and `all-time` by month) — a `date_trunc` on the wall-clock
reading of `created_at`, the read-side inverse of the send-hour conversion the
reminder planner (`jobs/planner.ts`) does on write. All three are
**as-corrected**: a reversal and the row it reverses are both excluded, not
netted.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/trust-report/summary` | admin | `{ rangeStart, rangeEnd, granularity, openingBalance, totalIn, totalOut, closingBalance }` |
| GET | `/trust-report/series` | admin | one point per bucket, oldest first: `{ bucketStart, balance, in, out }`; `balance` is the running balance at the end of the bucket |
| GET | `/trust-report/entries` | admin | paginated, newest first: `{ rows, total, limit, offset }` |

`rangeStart`, `rangeEnd` and `bucketStart` are `YYYY-MM-DD` dates in the
organization's time zone. `rangeEnd` is always today; `rangeStart` is `null`
for `all-time`. `granularity` is `day`, `week` or `month`.

`series` runs through today and includes buckets with no activity. `all-time`
starts at the first entry, and is `[]` with no entries. Weeks start on Monday,
so the first week of `last-3-months` can start before `rangeStart`; it counts
only entries inside the range.

`openingBalance` is the as-corrected net strictly before the range (`0.00` for
`all-time`, which has no lower bound); `closingBalance` = opening + in − out.

`entries` accepts `limit` (default 50, max 200) and `offset` (default 0), plus
optional `entryType`, `itemType` (an invoice item type, e.g.
`new_business_sweep`), and `carrierId` filters. Each entry adds `entryDate`
(`createdAt` as a `YYYY-MM-DD` date in the organization's time zone), `clientId`,
`clientName`, `policyId`, `policyNumber`, `carrierId`/`carrierName` (sweep
entries only), and `itemType` (null for `payment_received`) to the ledger
row's own fields. `total` counts every match, even when `offset` is past the
last page.

## Search

### Method: Postgres trigram (`pg_trgm`)

The searchable fields are mostly **identifiers and short strings** — phone
numbers, emails, policy numbers, names, addresses — where a user is as
likely to type a *fragment in the middle* of the value ("looking up the last
4 of a phone number", "partial policy number") as a prefix or a whole word.
That rules out two tempting alternatives:

- **Prefix trie**: fast for autocomplete, but prefix-only — it can't find
  `"555-1234"` inside `"(310) 555-1234"`. It would also need to be rebuilt
  in-memory on every write and resynced across backend instances, which is
  extra complexity this app doesn't need yet.
- **Postgres full-text search (`tsvector`)**: built for word-boundary
  matching in prose. A partial policy number or a mid-word name fragment
  isn't a "word" in the FTS sense, so it simply wouldn't match.

**`pg_trgm`** indexes every 3-character fragment of a column, so
`col ILIKE '%term%'` becomes an index-backed lookup (via a GIN index)
instead of a sequential scan, and it naturally supports substring matches
anywhere in the value. It's one extension + a handful of indexes, no new
infrastructure, and it upgrades cleanly later (e.g. `similarity()` ranking,
typo tolerance) without an API change.

GIN trigram indexes exist on: `persons.first_name`, `persons.last_name`,
a combined `first_name || ' ' || last_name` expression (so a two-word query
like `"john smi"` matches across both columns), `clients.mailing_address`,
`clients.physical_address`, `client_phones.phone_number`,
`client_emails.email`, `auto_policies.policy_number`, and
`auto_policies.policy_address`. See migration `0000_past_trauma.sql`.

Search input is escaped (`%`, `_`, `\`) before being wrapped in `%...%`, so
a literal `%` or `_` in a search term is treated literally, not as an SQL
wildcard.

### Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/search?q=` | unified search across clients and policies; `q` min length 2; returns `{ clients: [...], policies: [...] }`, up to 10 of each |
| GET | `/clients?q=` | same client match, up to 50 results, client-detail-minus-`policies` shape (see [Response shapes](#response-shapes)) |
| GET | `/policies?q=` | same policy match, up to 50 results, custom projection (see [Response shapes](#response-shapes)) |

**Client match** (name, phone, email, address): named insured's first/last/full
name, co-insured's first/last/full name, any phone, any email, mailing
address, physical address.

**Policy match** (policy number, address): `policyNumber`, `policyAddress`.

`/search` results are lightweight projections for a global search bar (id,
display name/number, and enough context to disambiguate — e.g. a client's
insured names and a matched phone/email; a policy's number, status, and
client name) rather than the full nested detail shape; fetch
`/clients/:id` or `/policies/:id` for the full record.

Example response (`GET /search?q=Smoke`):

```json
{
  "clients": [
    {
      "id": "V_XKe5zEUUAUtIrZ8Uo5fQ",
      "namedInsuredId": "uJDhJKFXiT_GhYMsgnSnNw",
      "secondNamedInsuredId": null,
      "mailingAddress": "42 Wallaby Way",
      "physicalAddress": null,
      "createdAt": "2026-07-14T17:48:07.653Z",
      "updatedAt": "2026-07-14T17:48:07.653Z",
      "namedInsured": { "id": "uJDhJKFXiT_GhYMsgnSnNw", "firstName": "Smoke", "lastName": "Tester", "...": "..." },
      "secondNamedInsured": null,
      "phones": [{ "id": "izFFNuDEbIDqsNi4KygxzQ", "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ", "phoneNumber": "555-867-5309", "createdAt": "..." }],
      "emails": [{ "id": "P42OrLdpCdrTHdEpqC-H6w", "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ", "email": "smoke@example.com", "createdAt": "..." }]
    }
  ],
  "policies": [
    {
      "id": "D4oED1x1JG_DyT9t1CHPCA",
      "policyNumber": "SMOKE-POL-001",
      "status": "pending",
      "effectiveDate": "2026-01-01",
      "expirationDate": "2027-01-01",
      "clientId": "V_XKe5zEUUAUtIrZ8Uo5fQ",
      "clientName": "Smoke Tester"
    }
  ]
}
```

Note the client entries here have no `policies` array (unlike
`GET /clients/:id`), and the policy entries have no `carrierId`,
`policyAddress`, `createdAt`, or `updatedAt` — just the fields shown above,
plus the derived `clientName`. `GET /clients?q=` returns the same client
shape as a bare array (no `{ clients, policies }` wrapper); `GET
/policies?q=` returns the same policy shape as a bare array.

Example error (`GET /search?q=a`, below the minimum length of 2):

```json
{ "error": "Too small: expected string to have >=2 characters" }
```

## VIN decode

Decodes a VIN into year/make/model so vehicle entry can be prefilled. The
lookup is served by the **NHTSA vPIC API**
(`https://vpic.nhtsa.dot.gov/api/vehicles/decodevinvalues/:vin`), proxied
through this route rather than called from the browser: it keeps the vendor URL
and response shape out of the client, puts the call behind the same session
auth as everything else, and gives caching one place to live. **Responses are
not cached yet.**

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/vin-decode?vin=` | any | `vin` is required: exactly 17 characters, `A-Z`/`0-9` excluding `I`, `O`, `Q`; lowercase input is upcased before the upstream call |

Status codes specific to this route:

- `200` — the lookup completed. `isValid` says whether vPIC recognized the VIN;
  see below.
- `400` — `vin` missing or malformed (`"A VIN is 17 characters"` / `"Invalid VIN"`).
- `502` — vPIC was unreachable, timed out (5s), or answered with an error status.

**An unrecognized VIN is a `200`, not a `404`** — the response carries
`isValid: false`. A caller can then distinguish "no such VIN" from "the lookup
itself failed" (`502`) without treating both as errors. Fields vPIC couldn't
determine are omitted rather than returned as empty strings.

Example response (`GET /vin-decode?vin=1HGCM82633A123456`):

```json
{ "isValid": true, "year": "2003", "make": "HONDA", "model": "Accord" }
```

Example response for a VIN vPIC can't identify:

```json
{ "isValid": false }
```

## Client email

Sends an email to a client, via **Resend**'s HTTP API (see `backend/src/mailer.ts`).
Admin-only, since it's a free-text send. Recipients are restricted to
addresses already recorded on the client (`client_emails`) — `to` narrows
which of those addresses receive the message, it never adds a new one, so a
compromised session can't turn this into an open relay.

| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/clients/:clientId/send-email` | admin | body: `{ subject, body, to? }`; `to` (optional) is an array of addresses that must already be on file for the client — omit it to send to every address on file |

Status codes specific to this route:

- `201` — sent. Body is `{ id, to }`, where `id` is the Resend message id and
  `to` is the resolved recipient list.
- `400` — `subject`/`body` missing or invalid, or `to` includes an address not
  on file for this client.
- `404` — no client with that id.
- `422` — the client has no email address on file.
- `502` — Resend was unreachable, timed out (10s), or answered with an error
  status (e.g. rate limited).
- `503` — `RESEND_API_KEY` or `MAIL_FROM` isn't configured on the server.

Example response (`POST /clients/QekS3I2NUUTEgksVBqMMZg/send-email`, body
`{ "subject": "Renewal", "body": "Your policy renews soon." }`):

```json
{ "id": "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794", "to": ["client@example.com"] }
```

## Correspondence templates

Reusable, client-facing email templates, authored by admins and sent by staff
(see "Correspondence sends" below). Distinct from the singleton `welcome`
invite email: these are keyed by id and scoped to `kind = "correspondence"`, so
the welcome template never appears in this list and can never be sent to a
client.

Subject and body may reference `{{mergeField}}` tokens. The allowed names are a
fixed server-side catalog (`CORRESPONDENCE_MERGE_FIELDS` in
`backend/src/emails.ts`), returned alongside the list so an editor's field help
stays in sync; a write naming an unknown field is rejected with a `400`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/correspondence-templates` | staff | returns `{ templates, mergeFields }`. Open to staff because they pick a template when sending — authoring below stays admin-only |
| POST | `/correspondence-templates` | admin | body: `{ name, subject, body }`; the unique `key` is derived from `name` |
| PATCH | `/correspondence-templates/:id` | admin | full replace, same body as POST |
| DELETE | `/correspondence-templates/:id` | admin | `204`. Past sends survive: `email_log.template_key` is a plain column, not an FK |

## Correspondence sends

Sends an admin-authored correspondence template (see above) to a client, scoped
to one policy so the message can merge that policy's details and so the send is
recorded in that policy's log.

Open to **staff** as well as admins, unlike the free-text send above. What
makes that safe is that the sender never supplies wording: `templateId` names
a template, and the server re-renders its subject and body at send time. The
recipients, however, are *not* restricted to the client's on-file addresses —
staff routinely need to copy a lienholder or a colleague — so every address is
written to `email_log` with the acting user in `triggered_by`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/policies/:policyId/merge-fields` | any | resolved merge-field values for this policy, for previewing a template before sending |
| POST | `/policies/:policyId/send-correspondence` | staff | body: `{ templateId, to, cc? }`; `to` is 1–20 addresses, `cc` up to 20. Addresses are lowercased, and an address may not appear in both |

`GET /policies/:policyId/merge-fields` returns `{ values }`, a map keyed by
every name in the correspondence merge-field catalog — the same map the send
route renders the outgoing message with, so a client-side preview matches what
the recipient receives:

```json
{
  "values": {
    "clientFullName": "Jane Doe",
    "clientEmail": "jane@example.com",
    "policyNumber": "POL-100482",
    "carrierName": "Progressive",
    "agentName": "Alex Agent"
  }
}
```

A field the client hasn't given us (say, a phone number) resolves to `""`
rather than null, matching how the renderer treats an unknown token.

Status codes specific to `POST /policies/:policyId/send-correspondence`:

- `201` — sent. Body is `{ id, to, cc, subject }`, where `id` is the Resend
  message id and `subject` is the merge-rendered subject line.
- `400` — `to` empty or over 20, a malformed address, or an address in both
  `to` and `cc`.
- `404` — no policy with that id, or no *correspondence* template with that id.
  The singleton `welcome` template is kind-scoped out of this lookup, so it can
  never be sent to a client.
- `502` / `503` — as for `/clients/:clientId/send-email` above.

A successful send writes one `email_log` row per address (`to` and `cc` alike)
and appends one entry to the policy's log:

```
Correspondence sent — "Renewal Notice" to jane@example.com; cc spouse@example.com.
```

A failed send still writes its `email_log` rows, with `status: "failed"`, but
appends no policy log entry — the policy's history never claims a message went
out that didn't.

## Automated reminders

Standing rules that send a correspondence template on their own, off a date on
the policy — the "renewal reminder 30 days out" an agency configures once
instead of remembering. Nothing here depends on host cron: an interval timer
inside every app container runs the same pass, and Postgres arbitrates. The
planner takes `pg_try_advisory_xact_lock` so only one container plans per tick,
and the dispatcher claims work with `FOR UPDATE SKIP LOCKED` so every container
can send at once without two of them sending the same message. Running several
app containers needs no extra configuration.

A rule is `enabled = false` when created, so nothing is ever sent before an
admin has read the rule back and turned it on. Rules, templates and the queue
are all organization-scoped; rules are unique per organization on
`(trigger, offsetDays)` — two rules at the same offset in the same
organization would send a client two emails the same morning.

Sends are attributed to a bootstrapped `automation@cloudms.local` user
(`isActive: false`, so it can never sign in), which is what `policy_logs`
requires for its non-null author and what `email_log.triggered_by` records.
`{{agentName}}` is the one merge field that resolves differently than on a
manual send: with no logged-in agent, it renders the sending organization's
`name`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/reminder-rules` | staff | returns `{ rules }`, each with the template it sends. Open to staff so a policy's Activities tab can name the rule behind a reminder |
| POST | `/reminder-rules` | admin | body: `{ name, offsetDays, templateId, trigger?, enabled? }`. `offsetDays` is days *before* expiration; negative sends after it. `templateId` is looked up scoped to `kind = "correspondence"` |
| PATCH | `/reminder-rules/:id` | admin | partial — `{ enabled }` alone is the common edit |
| DELETE | `/reminder-rules/:id` | admin | `204`. Cascades the rule's queued (unsent) reminders; sends already made survive in `email_log` and the policy log |
| GET | `/scheduled-emails` | any | the agency-wide queue; `?status=pending,failed` filters (comma-separated) |
| POST | `/scheduled-emails/:id/cancel` | staff | `pending` → `cancelled` |
| POST | `/reminders/tick` | admin | runs one plan+dispatch pass synchronously |

Status codes specific to these routes:

- `404` on POST/PATCH `/reminder-rules` — `templateId` names no correspondence
  template. The `welcome` invite answers `404` here too, by design.
- `409` on POST/PATCH `/reminder-rules` — a rule already exists at that
  trigger/offset.
- `409` on cancel — the reminder is no longer `pending` (already sending, sent,
  failed, or cancelled). The guard is in the `UPDATE`'s `WHERE`, so a stale UI
  can't cancel something already in flight.

`POST /reminders/tick` skips the planner election, so an admin who asks for a
pass always gets one rather than "another container was already planning". It
is also the seam for driving the scheduler from outside the process — an
external cron calling this endpoint — with no code change.

## Policy activities

What is scheduled to happen on a policy, behind the **Activities** subtab.

The shape is deliberately generic rather than "a list of scheduled emails": the
`id` is namespaced (`"scheduled-email:qD4BxrBkL_cWdu8zdyw7LQ"`) and every row carries `kind` and
`source`, so manually created tasks can join this list later without the
contract changing. Today `scheduled_emails` is the only source and every row is
`source: "automation"`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/policies/:policyId/activities` | any | returns `{ activities }` — upcoming *and* already-sent, so the tab shows history rather than emptying out |

An unknown or another org's policy id returns `404`.

```json
{
  "activities": [
    {
      "id": "scheduled-email:qD4BxrBkL_cWdu8zdyw7LQ",
      "kind": "reminder",
      "title": "30-day renewal reminder",
      "detail": "Renewal Notice",
      "scheduledFor": "2026-09-18T14:00:00.000Z",
      "sentAt": null,
      "status": "pending",
      "source": "automation",
      "cancellable": true,
      "lastError": null
    }
  ]
}
```
