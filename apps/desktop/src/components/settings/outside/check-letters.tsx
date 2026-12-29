import { cn } from "@repo/ui/lib/utils"

interface Props {
  letters: string
  className?: string
}

/**
 * The letters of a sign-in, in the same cells as on the page the app opened,
 * so the two are matched at a glance.
 */
export function CheckLetters({ letters, className }: Props) {
  return (
    <span
      aria-label={`Letters ${Array.from(letters).join(" ")}`}
      className={cn("flex shrink-0 gap-1.5", className)}
      role="img"
    >
      {Array.from(letters, (letter, index) => (
        <span
          aria-hidden="true"
          className="grid h-11 w-9 place-items-center rounded-lg bg-muted font-mono text-xl font-medium"
          // biome-ignore lint/suspicious/noArrayIndexKey: letters can repeat
          key={index}
        >
          {letter}
        </span>
      ))}
    </span>
  )
}
