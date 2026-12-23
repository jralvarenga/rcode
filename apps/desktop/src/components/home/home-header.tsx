import { useEffect, useState } from "react"

const dateFormat = new Intl.DateTimeFormat("en", {
  weekday: "long",
  month: "long",
  day: "numeric",
})

/** The local calendar date, as `YYYY-MM-DD`, to match what the label says. */
function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

interface Props {
  working: number
  waiting: number
}

/**
 * The date, then one sentence about the agents: what needs an answer and
 * what is still going. The figures stand out, the rest stays quiet.
 */
export function HomeHeader({ working, waiting }: Props) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <header className="flex flex-col gap-2">
      <time className="text-sm text-muted-foreground" dateTime={localDate(now)}>
        {dateFormat.format(now)}
      </time>
      <h1 className="max-w-[34ch] font-heading text-3xl leading-tight font-medium tracking-tight text-balance text-muted-foreground">
        {waiting === 0 && working === 0 ? (
          <>
            <span className="text-foreground">All quiet.</span> Start something
            below.
          </>
        ) : (
          <>
            {waiting > 0 && (
              <>
                <span className="text-foreground">
                  {waiting} {waiting === 1 ? "chat" : "chats"}
                </span>{" "}
                {waiting === 1 ? "needs" : "need"} your answer
                {working > 0 ? ", and " : "."}
              </>
            )}
            {working > 0 && (
              <>
                <span className="text-foreground">
                  {working} {working === 1 ? "agent" : "agents"}
                </span>{" "}
                {working === 1 ? "is" : "are"} working.
              </>
            )}
          </>
        )}
      </h1>
    </header>
  )
}
