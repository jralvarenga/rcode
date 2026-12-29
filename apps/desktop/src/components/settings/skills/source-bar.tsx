import { Button } from "@repo/ui/components/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { FolderGit2 } from "lucide-react"
import type { FormEvent } from "react"

interface Props {
  id: string
  value: string
  isPending: boolean
  /** Whether the skills shown are the ones of what is written. */
  isFound: boolean
  onChange: (value: string) => void
  onFind: () => void
}

/** The top of the dialog: the repository to look for skills in. */
export function SourceBar({
  id,
  value,
  isPending,
  isFound,
  onChange,
  onFind,
}: Props) {
  const isReady = Boolean(value.trim()) && !isPending

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (isReady) onFind()
  }

  return (
    <form
      className="flex h-16 shrink-0 items-center gap-2 border-b pr-14 pl-3"
      noValidate
      onSubmit={submit}
    >
      <InputGroup className="flex-1 border-0 bg-transparent shadow-none dark:bg-transparent">
        <InputGroupAddon>
          {isPending ? <Spinner /> : <FolderGit2 aria-hidden="true" />}
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Repository"
          autoCapitalize="off"
          autoComplete="off"
          className="font-mono"
          id={id}
          onChange={({ target }) => onChange(target.value)}
          placeholder="owner/name or a Git link"
          readOnly={isPending}
          spellCheck={false}
          value={value}
        />
      </InputGroup>
      {!isFound && (
        <Button disabled={!isReady} size="sm" type="submit">
          Find skills
        </Button>
      )}
    </form>
  )
}
