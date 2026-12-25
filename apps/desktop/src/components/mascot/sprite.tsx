interface Props {
  /** One string per row. A letter picks a color, and a dot leaves a hole. */
  rows: readonly string[]
  /** The Tailwind fill of each letter. */
  fills: Readonly<Record<string, string>>
  x?: number
  y?: number
}

/** Draws pixel art inside an SVG whose units are pixels. */
export function Sprite({ rows, fills, x = 0, y = 0 }: Props) {
  return rows.flatMap((row, top) =>
    // Neighbors of a color are one rect, so no seams show between them.
    [...row.matchAll(/([^.])\1*/g)].map((run) => (
      <rect
        className={fills[run[0].charAt(0)]}
        height={1}
        // biome-ignore lint/suspicious/noArrayIndexKey: a pixel is its place
        key={`${top}-${run.index}`}
        width={run[0].length}
        x={x + run.index}
        y={y + top}
      />
    ))
  )
}
