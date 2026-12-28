import type { z } from "zod"

import { errorMessage } from "@/lib/errors"
import { parsePayload } from "@/lib/remote/payload"
import { RpcFailure } from "@/lib/remote/rpc"
import { redactSecrets } from "@/models/change-record"

/** Git repeats a remote's address in its errors, which can have a token in it. */
export function cleanGitError(error: unknown): string {
  // The address stays readable once who signs in there is taken out.
  const text = redactSecrets(
    errorMessage(error).replace(/([a-z][\w+.-]*:\/\/)[^\s/@]+@/gi, "$1")
  ).trim()
  return text || "Git couldn’t do it."
}

/** Says why git didn't do something, the way apps show it. */
export function gitFailure(
  operation: string,
  cwd: string,
  error: unknown
): RpcFailure {
  // A refusal already says it in a way apps know.
  if (error instanceof RpcFailure) return error
  const detail = cleanGitError(error)
  return new RpcFailure({
    _tag: "GitCommandError",
    operation,
    command: "git",
    cwd,
    detail,
    message: detail,
  })
}

/** The same, for the one method that only knows this kind of error. */
export function processFailure(
  operation: string,
  cwd: string,
  error: unknown
): RpcFailure {
  if (error instanceof RpcFailure) return error
  const detail = cleanGitError(error)
  return new RpcFailure({
    _tag: "VcsProcessExitError",
    operation,
    command: "git",
    cwd,
    exitCode: 1,
    detail,
    message: detail,
  })
}

/** The same, for what takes several steps. */
export function managerFailure(
  operation: string,
  cwd: string,
  error: unknown
): RpcFailure {
  if (error instanceof RpcFailure) return error
  const detail = cleanGitError(error)
  return new RpcFailure({
    _tag: "GitManagerError",
    operation,
    cwd,
    detail,
    message: detail,
  })
}

/** Reads what an app sent, or says that it can't be understood. */
export function readInput<T>(schema: z.ZodType<T>, payload: unknown): T {
  const input = parsePayload(schema, payload)
  if (input.success) return input.data
  throw new RpcFailure({
    _tag: "EnvironmentAuthorizationError",
    message: "rcode can’t read this request. Update rcode or the app.",
    requiredScope: "orchestration:operate",
  })
}
