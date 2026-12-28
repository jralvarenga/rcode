import type { z } from "zod"

/**
 * Reads what an app sent. Effect writes a field that is there but `undefined`
 * as `null`, so a `null` the schema refuses counts as left out.
 */
export function parsePayload<T>(
  schema: z.ZodType<T>,
  payload: unknown
): z.ZodSafeParseResult<T> {
  const input = schema.safeParse(payload)
  if (input.success) return input
  const cleaned = structuredClone(payload)
  const dropped = input.error.issues.filter(({ path }) =>
    dropNull(cleaned, path)
  )
  return dropped.length > 0 ? schema.safeParse(cleaned) : input
}

/** Whether there was a `null` in that place, which it takes out. */
function dropNull(payload: unknown, path: PropertyKey[]): boolean {
  const key = path.at(-1)
  let parent = payload
  for (const step of path.slice(0, -1)) {
    if (!isObject(parent)) return false
    parent = parent[step]
  }
  // An item of a list can't be left out.
  if (key === undefined || !isObject(parent) || Array.isArray(parent)) {
    return false
  }
  if (parent[key] !== null) return false
  delete parent[key]
  return true
}

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value !== null
}
