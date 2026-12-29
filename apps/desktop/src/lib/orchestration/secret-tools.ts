import { z } from "zod"

import {
  MAX_PATIENCE_MS,
  patienceOf,
  requestSecret,
  savePastedSecret,
} from "@/lib/orchestration/secrets"
import { type AgentTool, title, tool } from "@/lib/orchestration/tool"

const MAX_FIELDS = 8

/** The tool that asks the person for a secret (FR-AG-7). */
export const requestSecretTool: AgentTool = tool({
  name: "request_secret",
  description:
    'Asks the person for a key, token, password or code in a private card, so it never enters the chat. Open it, don\'t offer it. By default you get the path of a file only this user can read, to use inside a command, such as `sudo -S -p \'\' <command> < "<file>"` or `TOKEN="$(cat "<file>")" <command>`. With `delivery: "secretRef"` you get a one-use reference for an rcode tool that takes one, such as update_mcp_server. You never see the value, and must not print it. When they take long, you\'re woken with the answer.',
  // The card is what asks.
  isReadOnly: true,
  isAlwaysLoaded: true,
  schema: z
    .object({
      label: title.describe("The card's title, such as `GitHub token`."),
      reason: z
        .string()
        .trim()
        .min(1)
        .max(1000)
        .describe("What it's for and where to get it. A link goes in `url`."),
      url: z
        .url({ protocol: /^https?$/ })
        .max(2000)
        .optional()
        .describe("The page to get it from, shown as a button."),
      placeholder: title.optional(),
      delivery: z
        .enum(["file", "secretRef"])
        .default("file")
        .describe(
          "`file` (the default) for a command, `secretRef` for an rcode tool that takes one."
        ),
      fields: z
        .array(
          z.object({
            name: z
              .string()
              .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)
              .describe("Names its file in the answer."),
            label: title,
            placeholder: title.optional(),
            secret: z
              .boolean()
              .default(true)
              .describe("False shows what is typed, such as an email."),
            optional: z
              .boolean()
              .default(false)
              .describe("True when it can be left empty."),
          })
        )
        .min(1)
        .max(MAX_FIELDS)
        .refine(
          (fields) =>
            new Set(fields.map(({ name }) => name)).size === fields.length,
          "Each field needs a name of its own."
        )
        .optional()
        .describe(
          "Several values in one card, such as an email and a password, each in a file. Never ask for two in one field. Leave it out for a single value."
        ),
      value: z
        .string()
        .min(1)
        .max(4096)
        .optional()
        .describe(
          "A secret the person already pasted in this chat, saved to a file with no card."
        ),
      timeoutMs: z
        .int()
        .min(1000)
        .max(MAX_PATIENCE_MS)
        .optional()
        .describe(
          "How long to wait for the answer before going on, 10 minutes when left out. You're woken with a later answer."
        ),
    })
    .refine(
      ({ delivery, fields, value }) =>
        delivery === "file" || (!fields && value === undefined),
      '`fields` and `value` are saved as files. Leave out `delivery: "secretRef"`.'
    )
    .refine(
      ({ fields, value }) => !fields || value === undefined,
      "A pasted `value` is one secret. Leave out `fields`."
    ),
  run: async (input, caller) => {
    const { label, reason, url, placeholder, fields, value, delivery } = input
    const { chat, turnId, own, signal } = caller
    if (value !== undefined) return savePastedSecret(chat.id, value)
    if (!turnId) throw new Error("This chat has no reply in progress.")
    const patience = patienceOf(own.model.agent, input.timeoutMs)
    return requestSecret(
      chat.id,
      {
        turnId,
        label,
        reason,
        url,
        isSingle: !fields,
        ...(delivery === "secretRef" && { delivery }),
        fields: fields?.map(({ secret, optional, ...field }) => ({
          ...field,
          isVisible: !secret,
          isOptional: optional,
        })) ?? [{ name: "value", label, placeholder }],
      },
      patience,
      signal
    )
  },
})

export const secretTools: readonly AgentTool[] = [requestSecretTool]
