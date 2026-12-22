const storageKey = "last-greeting"

const greetings = [
  "What’s up?",
  "What are we building?",
  "What’s next?",
  "What are we shipping today?",
  "Where should we start?",
  "What’s on your mind?",
  "Got a bug to squash?",
  "What are we fixing?",
  "Ready when you are",
  "Let’s build something",
  "What’s the plan?",
  "Back at it",
  "Pick up where you left off?",
  "What should the agents do?",
  "Got an idea? Let’s try it",
  "What needs doing?",
] as const

/** Picks a random greeting, never the one shown last time. */
export function pickGreeting(): string {
  const last = localStorage.getItem(storageKey)
  const options = greetings.filter((greeting) => greeting !== last)
  return options[Math.floor(Math.random() * options.length)] ?? greetings[0]
}

/** Remembers the greeting on screen, also across app launches. */
export function rememberGreeting(greeting: string): void {
  localStorage.setItem(storageKey, greeting)
}
