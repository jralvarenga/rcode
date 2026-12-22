interface Props {
  code: string
}

/** The code a sign-in page asks for, one cell per character like the page. */
export function OneTimeCode({ code }: Props) {
  const characters = Array.from(code, (character, position) => ({
    character,
    position,
  }))

  return (
    <output aria-label={`One-time code ${code}`} className="flex gap-1.5">
      {characters.map(({ character, position }) =>
        character === "-" ? (
          <span
            key={position}
            className="flex w-3 items-center justify-center text-muted-foreground"
          >
            -
          </span>
        ) : (
          <span
            key={position}
            className="flex h-11 w-9 items-center justify-center rounded-lg border bg-muted/60 font-mono text-xl font-medium"
          >
            {character}
          </span>
        )
      )}
    </output>
  )
}
