import { z } from "zod"

import { errorMessage } from "@/lib/errors"
import {
  answerSecret,
  type SecretSource,
  saveSecrets,
} from "@/lib/orchestration/secrets"
import { readChat } from "@/lib/remote/commands"
import { parsePayload } from "@/lib/remote/payload"
import { RpcFailure } from "@/lib/remote/rpc"
import { secretItemId } from "@/lib/remote/threads"
import {
  isOnePasswordReference,
  onePasswordAccounts,
  toProviderId,
} from "@/lib/secrets/one-password"
import type { SecretRequest } from "@/models/secret"

/** T3 Code's reasons, which its apps turn into their own words. */
type Reason =
  | "not_found"
  | "already_answered"
  | "fields_mismatch"
  | "agent_stopped"
  | "store_failed"
  | "reference_unreadable"

const value = z.string().trim().min(1)

const referenceSchema = z.object({
  provider: z.string(),
  reference: z.string().trim(),
})

/** T3 Code's `SecretRequestAnswerInput`. */
const answerSchema = z.object({
  threadId: z.string().min(1),
  turnItemId: z.string().min(1),
  answer: z.union([
    z.object({ type: z.literal("save"), secret: value }),
    z.object({ type: z.literal("save"), values: z.record(z.string(), value) }),
    z.object({ type: z.literal("decline") }),
    z.object({
      type: z.literal("reference"),
      reference: referenceSchema,
    }),
  ]),
})

/** T3 Code's `SecretStorePastedInput`. */
const pastedSchema = z.union([
  z.object({ threadId: z.string().min(1), value: value.max(4096) }),
  z.object({ threadId: z.string().min(1), reference: referenceSchema }),
])

/**
 * Fails the way T3 Code's apps read, with only a reason. What was typed is
 * never in it.
 */
function failure(reason: Reason, provider?: string): RpcFailure {
  const failed = new RpcFailure({
    _tag: "SecretRequestError",
    reason,
    ...(provider && { provider }),
    message: reason,
  })
  // Apps word it from the reason, and their schema has no field for it.
  Reflect.deleteProperty(failed.error, "message")
  return failed
}

/** Where 1Password keeps a key, when the provider is an account that is on. */
function toSource({
  provider,
  reference,
}: z.infer<typeof referenceSchema>): SecretSource {
  const account = onePasswordAccounts().find(
    ({ id }) => toProviderId(id) === provider
  )
  if (!account || !isOnePasswordReference(reference)) {
    throw failure("reference_unreadable", provider)
  }
  return { reference, account: account.id }
}

/** The values to save by field, or `null` when they don't fit the card. */
function toValues(
  request: SecretRequest,
  answer: { secret: string } | { values: Record<string, string> }
): Record<string, SecretSource> | null {
  if ("secret" in answer) {
    const [only] = request.fields
    return request.fields.length === 1 && only
      ? { [only.name]: answer.secret }
      : null
  }
  const names = new Set(request.fields.map(({ name }) => name))
  const isKnown = Object.keys(answer.values).every((name) => names.has(name))
  const isComplete = request.fields.every(
    ({ name, isOptional }) => isOptional || answer.values[name]
  )
  return isKnown && isComplete && Object.keys(answer.values).length
    ? answer.values
    : null
}

/** What an app gave, nothing when it declined, or `null` when it doesn't fit. */
function readAnswer(
  request: SecretRequest,
  answer: z.infer<typeof answerSchema>["answer"]
): Record<string, SecretSource> | undefined | null {
  if (answer.type === "decline") return undefined
  if (answer.type === "save") return toValues(request, answer)
  const [only] = request.fields
  // Only a card with one value takes a reference, as in rcode.
  return request.isSingle && only
    ? { [only.name]: toSource(answer.reference) }
    : null
}

/**
 * Answers a secret card from a paired app, as the card in rcode would. The
 * value goes to Rust like a typed one, and the app learns only how it ended.
 */
export async function answerSecretRequest(payload: unknown): Promise<null> {
  const input = parsePayload(answerSchema, payload)
  if (!input.success) throw failure("fields_mismatch")
  const { threadId, turnItemId, answer } = input.data
  const chat = await readChat(threadId).catch(() => {
    throw failure("not_found")
  })
  const request = chat.requests.find(
    (asked): asked is SecretRequest =>
      asked.type === "secret" && secretItemId(asked.id) === turnItemId
  )
  if (!request) throw failure("already_answered")
  const values = readAnswer(request, answer)
  if (values === null) throw failure("fields_mismatch")
  try {
    await answerSecret(threadId, request, values)
  } catch (error) {
    // Whatever else it says stays here, since it could quote a reference.
    const isStopped = errorMessage(error).includes("was stopped")
    if (isStopped) throw failure("agent_stopped")
    throw answer.type === "reference"
      ? failure("reference_unreadable", answer.reference.provider)
      : failure("store_failed")
  }
  return null
}

/**
 * Keeps a key pasted in an app's composer out of the chat, in a file only
 * this user reads, and returns its path for the app to put in the message.
 */
export async function storePastedSecret(
  payload: unknown
): Promise<{ file: string }> {
  const input = parsePayload(pastedSchema, payload)
  if (!input.success) throw failure("store_failed")
  const { threadId } = input.data
  await readChat(threadId).catch(() => {
    throw failure("not_found")
  })
  const given = "reference" in input.data ? input.data.reference : undefined
  const source = "value" in input.data ? input.data.value : given
  if (!source) throw failure("store_failed")
  const kept = await saveSecrets(threadId, {
    value: typeof source === "string" ? source : toSource(source),
  }).catch((error: unknown) => {
    if (error instanceof RpcFailure) throw error
    throw given
      ? failure("reference_unreadable", given.provider)
      : failure("store_failed")
  })
  const file = kept.value
  if (!file) throw failure("store_failed")
  return { file }
}
