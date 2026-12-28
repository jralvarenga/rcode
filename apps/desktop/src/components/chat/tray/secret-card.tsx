import { Button } from "@repo/ui/components/button"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from "@repo/ui/components/item"
import { ArrowUpRight, KeyRound, LockKeyhole, ShieldCheck } from "lucide-react"
import { type FormEvent, useId, useRef, useState } from "react"

import { SecretInput } from "@/components/chat/tray/secret-input"
import { agentNames } from "@/lib/chat/options"
import { showError } from "@/lib/errors"
import { openLink } from "@/lib/external"
import type { SecretSource } from "@/lib/orchestration/secrets"
import {
  isOnePasswordReference,
  useOnePassword,
} from "@/lib/secrets/one-password"
import type { AgentId } from "@/models/chat"
import type { SecretField, SecretRequest } from "@/models/secret"

interface Props {
  request: SecretRequest
  agent: AgentId
  /** Gets what was given by field, or nothing when it's declined. */
  onAnswer: (values?: Record<string, SecretSource>) => Promise<void>
}

/** The field a 1Password reference is written in, in place of the value. */
const referenceField: SecretField = {
  name: "value",
  label: "1Password reference",
  placeholder: "op://vault/item/field",
  isVisible: true,
}

/**
 * Asks for a key or a password without it entering the chat. What is typed
 * stays in this card until it's saved, and is lost when the card is left.
 */
export function SecretCard({ request, agent, onAnswer }: Props) {
  const { label, reason, url, fields, isSingle, delivery } = request
  const account = useOnePassword((state) => state.account)
  const [values, setValues] = useState<Record<string, string>>({})
  const [reference, setReference] = useState("")
  const [usesOnePassword, setUsesOnePassword] = useState(false)
  const [isSending, setSending] = useState(false)
  // Enter and a click can both come before the next render.
  const isSent = useRef(false)
  const id = useId()
  const host = url && URL.canParse(url) ? new URL(url).host : undefined
  // Only one value can come from a reference, as in T3 Code.
  const canUseOnePassword = Boolean(account) && isSingle
  const isReference = canUseOnePassword && usesOnePassword

  const typed = Object.fromEntries(
    fields.flatMap(({ name }) => {
      const value = values[name]?.trim()
      return value ? [[name, value]] : []
    })
  )
  const canSave = isReference
    ? isOnePasswordReference(reference.trim())
    : Object.keys(typed).length > 0 &&
      fields.every(({ name, isOptional }) => isOptional || typed[name])
  const privacy = isReference
    ? "Read once with 1Password on this computer, and kept out of the chat."
    : delivery === "secretRef"
      ? "Kept out of the chat. Only rcode’s own tools can use it, once, for 24 hours."
      : "Kept out of the chat. The agent’s commands can read it for 24 hours."

  async function send(answer?: Record<string, SecretSource>): Promise<void> {
    if (isSent.current) return
    isSent.current = true
    setSending(true)
    try {
      await onAnswer(answer)
    } catch (error) {
      showError(error, "Couldn’t answer the agent")
      isSent.current = false
      setSending(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!canSave) return
    void send(isReference ? { value: { reference: reference.trim() } } : typed)
  }

  return (
    <Item
      aria-label={`${agentNames[agent]} asks for ${label}`}
      className="gap-3 rounded-2xl bg-card shadow-sm"
      render={<form autoComplete="off" onSubmit={submit} />}
      variant="outline"
    >
      <ItemMedia className="self-start" variant="icon">
        <KeyRound className="text-question" />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>{label}</ItemTitle>
        <ItemDescription className="line-clamp-none max-h-24 scroll-fade overflow-y-auto wrap-anywhere whitespace-pre-line">
          {reason}
        </ItemDescription>
      </ItemContent>
      {url && host && (
        <Button
          className="max-w-2/5 self-start"
          onClick={() => openLink(url)}
          size="xs"
          title={url}
          type="button"
          variant="outline"
        >
          <span className="truncate">{host}</span>
          <ArrowUpRight />
        </Button>
      )}
      {/* However many there are, the buttons below stay in view. */}
      <div className="-m-1 flex max-h-[36svh] w-[calc(100%+0.5rem)] min-w-0 scroll-fade flex-col gap-2.5 overflow-y-auto p-1">
        {isReference ? (
          <SecretInput
            describedBy={`${id}-privacy`}
            field={referenceField}
            hidesLabel
            isDisabled={isSending}
            key="reference"
            onChange={setReference}
            value={reference}
          />
        ) : (
          fields.map((field) => (
            <SecretInput
              describedBy={`${id}-privacy`}
              field={field}
              hidesLabel={isSingle}
              isDisabled={isSending}
              key={field.name}
              onChange={(value) =>
                setValues((all) => ({ ...all, [field.name]: value }))
              }
              value={values[field.name] ?? ""}
            />
          ))
        )}
        {canUseOnePassword && (
          <Button
            className="self-start text-muted-foreground"
            disabled={isSending}
            onClick={() => setUsesOnePassword(!usesOnePassword)}
            size="xs"
            type="button"
            variant="ghost"
          >
            <LockKeyhole />
            {isReference ? "Enter the value instead" : "Use 1Password"}
          </Button>
        )}
      </div>
      <ItemFooter className="flex-wrap">
        <p
          className="flex min-w-0 flex-1 basis-56 items-center gap-1.5 text-xs text-muted-foreground"
          id={`${id}-privacy`}
        >
          <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" />
          {privacy}
        </p>
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            disabled={isSending}
            onClick={() => void send()}
            size="sm"
            type="button"
            variant="ghost"
          >
            Decline
          </Button>
          <Button disabled={isSending || !canSave} size="sm" type="submit">
            Save privately
          </Button>
        </div>
      </ItemFooter>
    </Item>
  )
}
