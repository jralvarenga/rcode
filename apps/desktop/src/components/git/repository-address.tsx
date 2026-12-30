const field =
  "field-sizing-content min-w-4 bg-transparent outline-none placeholder:text-muted-foreground/60"

interface Props {
  hostname: string
  owner: string
  name: string
  ownerPlaceholder: string
  onOwnerChange: (owner: string) => void
  onNameChange: (name: string) => void
}

/** The address the repository will have, whose owner and name are written. */
export function RepositoryAddress({
  hostname,
  owner,
  name,
  ownerPlaceholder,
  onOwnerChange,
  onNameChange,
}: Props) {
  return (
    <div className="flex h-11 min-w-0 items-center gap-1 rounded-xl border bg-muted/40 px-3.5 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
      <span
        className="max-w-[50%] shrink-0 truncate text-muted-foreground"
        title={hostname}
      >
        {hostname}
      </span>
      <Slash />
      <input
        aria-label="Owner"
        autoCapitalize="off"
        autoComplete="off"
        className={`${field} max-w-[40%] shrink-0`}
        onChange={(event) => onOwnerChange(event.target.value)}
        placeholder={ownerPlaceholder}
        size={Math.max(owner.length, 4)}
        spellCheck={false}
        type="text"
        value={owner}
      />
      <Slash />
      <input
        aria-label="Repository name"
        autoCapitalize="off"
        autoComplete="off"
        className={`${field} flex-1 font-medium`}
        data-publish-name
        onChange={(event) => onNameChange(event.target.value)}
        placeholder="name"
        spellCheck={false}
        type="text"
        value={name}
      />
    </div>
  )
}

function Slash() {
  return (
    <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
      /
    </span>
  )
}
