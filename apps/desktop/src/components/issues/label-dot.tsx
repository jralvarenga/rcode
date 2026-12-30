interface Props {
  /** Six hexadecimal digits, as the tracker keeps it. */
  color: string | null
}

/** A label's or a state's own color, or a quiet one when it has none. */
export function LabelDot({ color }: Props) {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full bg-muted-foreground/50"
      style={color ? { backgroundColor: `#${color.replace(/^#/, "")}` } : {}}
    />
  )
}
