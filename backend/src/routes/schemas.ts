import { z } from "zod"
import { ROW_ID_PATTERN } from "../db/ids"
import { policyDateOrderError, resolveVin } from "../policyRules"
import {
  driverRatingEnum,
  invoiceItemCategoryEnum,
  invoiceItemTypeEnum,
  paymentMethodEnum,
  reminderTriggerEnum,
  scheduledEmailStatusEnum,
  trustLedgerEntryTypeEnum,
  userRoleEnum,
} from "../db/schema"
import {
  insertAutoPolicySchema,
  insertCarrierSchema,
  insertClientSchema,
  insertPersonSchema,
  insertPolicyLogSchema,
  insertVehicleSchema,
} from "../db/validation"
import { TRUST_REPORT_RANGES } from "../repositories/trustLedger"

// Presigned uploads only accept these three types; enforced both when
// generating the upload URL (signed as the required Content-Type header) and
// again here.
export const ATTACHMENT_MIME_TYPES = ["application/pdf", "image/png", "image/jpeg"] as const

// drizzle-zod includes an optional `id` and `z.date()` timestamp fields on
// every insert schema (the latter can never pass a JSON body, since JSON has
// no Date type), so every route body schema omits them. Date-only columns
// (`date` in pg) come back as bare `z.string()` with no format check, so
// those are re-added with `z.iso.date()` to reject garbage before it reaches
// the DB.

export const idParam = z.string().regex(ROW_ID_PATTERN)

export const searchQuery = z.object({ q: z.string().trim().min(2).max(100) })

// A standard VIN, which is all the decoder takes: exactly 17 characters, never
// I, O, or Q (excluded by the standard so they can't be misread as 1 and 0).
const vin = z
  .string()
  .trim()
  .toUpperCase()
  .length(17, "A VIN is 17 characters")
  .regex(/^[A-HJ-NPR-Z0-9]+$/, "Invalid VIN")

export const vinDecodeQuery = z.object({ vin })

// Everywhere a vehicle is written. `vin` is only trimmed and capped here
// because whether it is acceptable depends on `pre1981`, the model year and -
// on update - the VIN already stored (see resolveVin in policyRules.ts).
// `pre1981` is the "This is a pre-1981 vehicle" checkbox; it is not a column.
const vehicleVinFields = {
  vin: z.string().trim().max(17, "A VIN is 17 characters"),
  pre1981: z.boolean().optional(),
}

// Create paths have no stored row to compare against, so the request alone
// decides: apply the VIN rule here and drop `pre1981` from what is inserted.
function applyVinRule<T extends { vin: string; year: number; pre1981?: boolean }>(
  { pre1981, ...vehicle }: T,
  ctx: z.RefinementCtx
) {
  const resolved = resolveVin({ vin: vehicle.vin, year: vehicle.year, pre1981 })
  if ("error" in resolved) {
    ctx.addIssue({ code: "custom", path: ["vin"], message: resolved.error })
    return z.NEVER
  }
  return { ...vehicle, vin: resolved.vin }
}

const omitMeta = { id: true, orgId: true, createdAt: true, updatedAt: true } as const

// Address state/zip columns come back from drizzle-zod as bare nullable
// strings; re-tighten them here so bad values are rejected before the DB.
const stateCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "State must be a 2-letter code")
  .nullable()
  .optional()

const zipCode = z
  .string()
  .trim()
  .regex(/^\d{5}(-\d{4})?$/, "Enter a 5-digit ZIP")
  .nullable()
  .optional()

export const createPersonBody = insertPersonSchema
  .omit(omitMeta)
  .extend({ dateOfBirth: z.iso.date() })
export const updatePersonBody = createPersonBody.partial()

export const createClientBody = insertClientSchema.omit(omitMeta).extend({
  mailingState: stateCode,
  mailingZip: zipCode,
  physicalState: stateCode,
  physicalZip: zipCode,
  phones: z.array(z.string().trim().min(1).max(20)).optional(),
  emails: z.array(z.email().max(255)).optional(),
})
export const updateClientBody = createClientBody.partial()

const policyCoreBody = insertAutoPolicySchema.omit(omitMeta).extend({
  effectiveDate: z.iso.date(),
  expirationDate: z.iso.date(),
  policyState: stateCode,
  policyZip: zipCode,
})

// Nested create: vehicles get policyId injected server-side; a driver either
// references an existing person (reusing their drivers row when one exists)
// or creates a new person + driver in the same transaction.
// On PATCH the nested vehicles keep `pre1981` and an unchecked `vin`:
// updateAutoPolicyWithDetails applies the VIN rule against the stored
// vehicles, inside the transaction that replaces them.
export const updatePolicyVehicle = insertVehicleSchema
  .omit({ ...omitMeta, policyId: true })
  .extend(vehicleVinFields)
export const createPolicyVehicle = updatePolicyVehicle.transform(applyVinRule)

// dlNumber is optional on both branches — an agency may not have it yet
// (e.g. a prospect client), so drivers can be recorded without one. A form
// client sends "" for a DL it doesn't have; that means "not on file", not an
// invalid value.
const optionalDlNumber = z
  .string()
  .trim()
  .max(50)
  .optional()
  .transform((value) => (value === "" ? undefined : value))

export const createPolicyDriver = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("existing"),
    personId: idParam,
    dlNumber: optionalDlNumber,
    rating: z.enum(driverRatingEnum.enumValues).optional(),
    sr22: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("new"),
    person: createPersonBody,
    dlNumber: optionalDlNumber,
    rating: z.enum(driverRatingEnum.enumValues).default("rated"),
    sr22: z.boolean().default(false),
  }),
])

const policyDrivers = z.array(createPolicyDriver).optional()

function checkPolicyChildren(
  body: { vehicles?: { vin: string }[]; drivers?: z.infer<typeof createPolicyDriver>[] },
  ctx: z.RefinementCtx
) {
  const vins = new Set<string>()
  body.vehicles?.forEach((vehicle, i) => {
    // Upcased: the PATCH schema leaves vin as typed, and two spellings of one
    // VIN are still the same vehicle twice.
    const vin = vehicle.vin.toUpperCase()
    if (vins.has(vin)) {
      ctx.addIssue({
        code: "custom",
        path: ["vehicles", i, "vin"],
        message: `Duplicate VIN in payload: ${vehicle.vin}`,
      })
    }
    vins.add(vin)
  })
  const personIds = new Set<string>()
  body.drivers?.forEach((driver, i) => {
    if (driver.kind !== "existing") return
    if (personIds.has(driver.personId)) {
      ctx.addIssue({
        code: "custom",
        path: ["drivers", i, "personId"],
        message: `Duplicate driver personId in payload: ${driver.personId}`,
      })
    }
    personIds.add(driver.personId)
  })
}

function checkPolicyDates(
  body: { effectiveDate: string; expirationDate: string },
  ctx: z.RefinementCtx
) {
  const message = policyDateOrderError(body.effectiveDate, body.expirationDate)
  if (message) ctx.addIssue({ code: "custom", path: ["expirationDate"], message })
}

export const createPolicyBody = policyCoreBody
  .extend({ vehicles: z.array(createPolicyVehicle).optional(), drivers: policyDrivers })
  .superRefine(checkPolicyChildren)
  .superRefine(checkPolicyDates)

// Partial like other update bodies, but vehicles/drivers are replace-all: key
// absent leaves that collection untouched, [] clears it, [...] replaces it.
// endorsementEffectiveDate isn't a policy column - it's the date this
// specific edit takes effect, used only on the generated change form/log
// (see recordPolicyChangeForm in routes/policies.ts), so it's edit-only.
// No date-order or VIN rule here: both apply only to what the request changes,
// which takes the stored row to tell (updateAutoPolicyWithDetails).
export const updatePolicyBody = policyCoreBody
  .partial()
  .extend({
    vehicles: z.array(updatePolicyVehicle).optional(),
    drivers: policyDrivers,
    endorsementEffectiveDate: z.iso.date().optional(),
  })
  .superRefine(checkPolicyChildren)

const vehicleBody = insertVehicleSchema.omit(omitMeta).extend(vehicleVinFields)
export const createVehicleBody = vehicleBody.transform(applyVinRule)
// Unchecked for the same reason as updatePolicyVehicle: updateVehicle applies
// the VIN rule against the stored row.
export const updateVehicleBody = vehicleBody.partial()

// logNumber and authorId are assigned server-side (a per-policy counter and
// the session user), never accepted from the client. Logs are immutable, so
// there is no update body.
export const createPolicyLogBody = insertPolicyLogSchema
  .omit({ id: true, orgId: true, createdAt: true, logNumber: true, authorId: true })
  .extend({
    policyId: idParam,
    body: z.string().trim().min(1).max(5000),
  })

// storageKey/fileName round-trip from the presign response back to confirm;
// mimeType/sizeBytes are never trusted from the client at confirm time - the
// route re-derives them from R2's HeadObject response instead.
export const presignAttachmentBody = z.object({
  policyId: idParam,
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(ATTACHMENT_MIME_TYPES),
  sizeBytes: z.number().int().positive(),
})

export const confirmAttachmentBody = z.object({
  policyId: idParam,
  storageKey: z.string().trim().min(1),
  fileName: z.string().trim().min(1).max(255),
  description: z.string().trim().max(2000).nullable().optional(),
})

// Default (omitted) is "inline" - the presigned URL renders in the browser
// for the preview dialog. "attachment" adds a Content-Disposition header so
// the same URL forces a save instead.
export const attachmentLinkQuery = z.object({
  disposition: z.enum(["inline", "attachment"]).optional(),
})

// One log, many attachments: the UI picks files in the attachments list and
// then chooses a single log for all of them. The cap is a sanity bound on a
// batch a human assembled by clicking, not a product limit.
export const linkPolicyLogAttachmentsBody = z.object({
  logId: idParam,
  attachmentIds: z.array(idParam).min(1).max(50),
})

// drizzle-zod only knows the column lengths, so the optional detail fields are
// re-declared here to validate format and to fold a blank input from the admin
// form into a real NULL. `undefined` is passed through untouched so that
// `updateCarrierBody` (this schema, partialed) leaves omitted fields alone
// rather than nulling them - Drizzle skips undefined values in `.set()`.
const blankToNull = <T extends z.ZodType>(inner: T) =>
  z
    .union([z.literal(""), inner])
    .nullable()
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null))

export const createCarrierBody = insertCarrierSchema.omit(omitMeta).extend({
  name: z.string().trim().min(1).max(150),
  naic: z.string().trim().min(1).max(10),
  isActive: z.boolean().optional(),
  phone: blankToNull(z.string().trim().max(30)),
  email: blankToNull(z.email().max(255)),
  website: blankToNull(z.url().max(255)),
  producerCode: blankToNull(z.string().trim().max(50)),
  notes: blankToNull(z.string().trim().max(2000)),
})
export const updateCarrierBody = createCarrierBody.partial()

// Money arrives as a JSON number or a decimal string; normalize to a
// 2-decimal string for the numeric(12,2) columns. `positiveMoney` rejects 0,
// negatives, anything finer than a cent (0.004 would store as 0.00), and
// anything the column cannot hold (Postgres answers that with an error the
// app would report as a 500).
export const MAX_MONEY = 9_999_999_999.99
const WHOLE_CENTS = /^(\d+|\d*\.\d{1,2})$/
const positiveMoney = z.union([z.number(), z.string().trim().min(1)]).transform((value, ctx) => {
  const text = typeof value === "number" ? String(value) : value
  const n = Number(text)
  if (!Number.isFinite(n) || n <= 0) {
    ctx.addIssue({ code: "custom", message: "Must be a positive amount" })
    return z.NEVER
  }
  if (n > MAX_MONEY) {
    ctx.addIssue({ code: "custom", message: `Amount exceeds the maximum of ${MAX_MONEY}` })
    return z.NEVER
  }
  if (!WHOLE_CENTS.test(text)) {
    ctx.addIssue({ code: "custom", message: "Amounts are whole cents (at most 2 decimals)" })
    return z.NEVER
  }
  return n.toFixed(2)
})

const SWEEP_TYPES: readonly string[] = [
  "new_business_sweep",
  "installment_payment_sweep",
  "endorsement_sweep",
]

// A line item's type fixes its category and whether a carrier is allowed:
// sweep types must be category "sweep" (money to a carrier); fee types must be
// category "agency" (money to the agency, no carrier). The carrier on a sweep
// item is optional here - the repository defaults it to the policy's carrier.
export const createInvoiceItemBody = z
  .object({
    category: z.enum(invoiceItemCategoryEnum.enumValues),
    type: z.enum(invoiceItemTypeEnum.enumValues),
    carrierId: idParam.nullable().optional(),
    description: z.string().trim().max(500).nullable().optional(),
    amount: positiveMoney,
  })
  .superRefine((item, ctx) => {
    const isSweep = SWEEP_TYPES.includes(item.type)
    if (isSweep && item.category !== "sweep") {
      ctx.addIssue({
        code: "custom",
        path: ["category"],
        message: "Sweep types require category 'sweep'",
      })
    }
    if (!isSweep && item.category !== "agency") {
      ctx.addIssue({
        code: "custom",
        path: ["category"],
        message: "Fee types require category 'agency'",
      })
    }
    if (!isSweep && item.carrierId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["carrierId"],
        message: "Agency fee items must not have a carrier",
      })
    }
  })

export const createInvoiceBody = z
  .object({
    policyId: idParam,
    note: z.string().trim().max(2000).nullable().optional(),
    items: z.array(createInvoiceItemBody).min(1),
  })
  // Each item fits numeric(12,2) on its own; their sum is the invoice total
  // and must fit too.
  .refine((body) => body.items.reduce((sum, item) => sum + Number(item.amount), 0) <= MAX_MONEY, {
    path: ["items"],
    message: `Invoice total exceeds the maximum of ${MAX_MONEY}`,
  })

export const recordPaymentBody = z.object({
  invoiceId: idParam,
  method: z.enum(paymentMethodEnum.enumValues),
  amount: positiveMoney,
  note: z.string().trim().max(2000).nullable().optional(),
  receiptNote: z.string().trim().max(2000).nullable().optional(),
})

export const voidBody = z.object({
  reason: z.string().trim().max(2000).nullable().optional(),
})

// `to` restricts the send to a subset of the client's on-file addresses; the
// route rejects any address not already on the client record. Omitted means
// every address on file.
export const sendClientEmailBody = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
  to: z.array(z.email()).min(1).max(20).optional(),
})

// Recipients for a correspondence send. Unlike sendClientEmailBody above,
// addresses are NOT restricted to the client's on-file set - staff may copy a
// lienholder or a colleague. The body can't be forged in exchange: it is
// always re-rendered server-side from the admin-authored template named by
// templateId, so this can only ever relay approved wording. The 20-address
// caps match sendClientEmailBody.
const recipientList = z.array(z.email().trim().toLowerCase().max(255)).max(20)

export const sendCorrespondenceBody = z.object({
  templateId: idParam,
  to: recipientList.min(1),
  cc: recipientList.optional(),
})

export const inviteUserBody = z.object({
  email: z.email().trim().toLowerCase().max(255),
  name: z.string().trim().min(1).max(150).nullable().optional(),
  role: z.enum(userRoleEnum.enumValues).default("staff"),
})

// Email is deliberately not editable: it is the identity the Google account is
// matched on, so changing it would orphan the login rather than rename it.
export const updateUserBody = z.object({
  name: z.string().trim().min(1).max(150).nullable().optional(),
  role: z.enum(userRoleEnum.enumValues).optional(),
  isActive: z.boolean().optional(),
})

export const setActiveOrgBody = z.object({
  orgId: idParam,
})

// Lowercase letters, digits and hyphens only - mirrors the "default-org" /
// "second-org" slugs seed data already uses, and is simple enough that a
// platform owner can type one by hand.
const orgSlug = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/, "Slug must be lowercase letters, numbers, and hyphens")

export const createOrganizationBody = z.object({
  name: z.string().trim().min(1).max(150),
  slug: orgSlug,
  admin: z.object({
    email: z.email().trim().toLowerCase().max(255),
    name: z.string().trim().min(1).max(150).nullable().optional(),
  }),
})

export const updateEmailTemplateBody = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
})

export const createCorrespondenceTemplateBody = z.object({
  name: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
})

// Full-replace PATCH: same shape as create.
export const updateCorrespondenceTemplateBody = createCorrespondenceTemplateBody

// offsetDays is days *before* the trigger date, and is deliberately allowed to
// go negative so a rule can chase an expired policy a week after the fact. The
// bounds are sanity limits, not business rules: beyond a couple of years in
// either direction a reminder is almost certainly a typo.
export const createReminderRuleBody = z.object({
  name: z.string().trim().min(1).max(120),
  trigger: z.enum(reminderTriggerEnum.enumValues).default("policy_expiration"),
  offsetDays: z.number().int().min(-730).max(730),
  templateId: idParam,
  enabled: z.boolean().default(false),
})

// PATCH is partial here, unlike the correspondence-template PATCH: the common
// edit is flipping `enabled` on its own from a switch in the list.
export const updateReminderRuleBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    offsetDays: z.number().int().min(-730).max(730).optional(),
    templateId: idParam.optional(),
    enabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No fields to update" })

export const scheduledEmailQuery = z.object({
  status: z
    .string()
    .optional()
    .transform((raw) =>
      raw
        ?.split(",")
        .map((part) => part.trim())
        .filter(Boolean)
    )
    .pipe(z.array(z.enum(scheduledEmailStatusEnum.enumValues)).optional()),
})

// Reusable page shape - a query string arrives as strings, so limit/offset
// need coercion; the max keeps a single request from asking for a page big
// enough to matter as a cost concern.
export const paginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})

export const trustRangeQuery = z.object({
  range: z.enum(TRUST_REPORT_RANGES).default("this-month"),
})

export const trustReportEntriesQuery = trustRangeQuery.extend(paginationQuery.shape).extend({
  entryType: z.enum(trustLedgerEntryTypeEnum.enumValues).optional(),
  itemType: z.enum(invoiceItemTypeEnum.enumValues).optional(),
  carrierId: idParam.optional(),
})
