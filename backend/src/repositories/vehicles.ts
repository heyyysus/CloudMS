import { and, eq } from "drizzle-orm"
import { db } from "../db"
import { autoPolicies, vehicles } from "../db/schema"
import { resolveVin } from "../policyRules"
import type { NewVehicle, Vehicle } from "../types"
import { CrossOrgReferenceError } from "./errors"

export async function listVehicles(orgId: string): Promise<Vehicle[]> {
  return db.select().from(vehicles).where(eq(vehicles.orgId, orgId))
}

export async function listVehiclesByPolicyId(orgId: string, policyId: string): Promise<Vehicle[]> {
  return db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.policyId, policyId), eq(vehicles.orgId, orgId)))
}

export async function findVehicleById(orgId: string, id: string): Promise<Vehicle | undefined> {
  const [row] = await db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.id, id), eq(vehicles.orgId, orgId)))
  return row
}

export async function createVehicle(
  orgId: string,
  input: Omit<NewVehicle, "orgId">
): Promise<Vehicle> {
  return db.transaction(async (tx) => {
    const [policy] = await tx
      .select()
      .from(autoPolicies)
      .where(and(eq(autoPolicies.id, input.policyId), eq(autoPolicies.orgId, orgId)))
    if (!policy) throw new CrossOrgReferenceError()

    const [row] = await tx
      .insert(vehicles)
      .values({ ...input, orgId })
      .returning()
    return row
  })
}

// A vehicle update the VIN rules refuse; the route surfaces it as a 400.
export class VehicleWriteError extends Error {}

export interface UpdateVehicleInput extends Partial<Omit<NewVehicle, "orgId">> {
  // "This is a pre-1981 vehicle" - a request flag, not a column.
  pre1981?: boolean
}

export async function updateVehicle(
  orgId: string,
  id: string,
  { pre1981, ...input }: UpdateVehicleInput
): Promise<Vehicle | undefined> {
  return db.transaction(async (tx) => {
    if (input.policyId !== undefined) {
      const [policy] = await tx
        .select()
        .from(autoPolicies)
        .where(and(eq(autoPolicies.id, input.policyId), eq(autoPolicies.orgId, orgId)))
      if (!policy) throw new CrossOrgReferenceError()
    }

    // The VIN rule weighs the request against the stored VIN and year, so the
    // row is locked until this write commits: otherwise a concurrent PATCH
    // could change the half this request did not send.
    const [stored] = await tx
      .select({ vin: vehicles.vin, year: vehicles.year })
      .from(vehicles)
      .where(and(eq(vehicles.id, id), eq(vehicles.orgId, orgId)))
      .for("update")
    if (!stored) return undefined

    // Only a request that touches the VIN, the year or the flag is checked; a
    // stored VIN the rules would reject must not block an unrelated edit.
    const values = { ...input }
    if (input.vin !== undefined || input.year !== undefined || pre1981 !== undefined) {
      const resolved = resolveVin(
        { vin: input.vin ?? stored.vin, year: input.year ?? stored.year, pre1981 },
        stored
      )
      if ("error" in resolved) throw new VehicleWriteError(resolved.error)
      if (input.vin !== undefined) values.vin = resolved.vin
    }

    const [row] = await tx
      .update(vehicles)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(vehicles.id, id), eq(vehicles.orgId, orgId)))
      .returning()
    return row
  })
}

export async function deleteVehicle(orgId: string, id: string): Promise<boolean> {
  const deleted = await db
    .delete(vehicles)
    .where(and(eq(vehicles.id, id), eq(vehicles.orgId, orgId)))
    .returning({ id: vehicles.id })
  return deleted.length > 0
}
