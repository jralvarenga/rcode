interface T3CodeFeature {
  name: string
  text: string
}

/** What T3 Code's apps can do once they're connected to rcode. */
export const t3CodeFeatures: readonly T3CodeFeature[] = [
  {
    name: "Chats",
    text: "Read them and send messages, with replies as they stream. Snooze them and keep them in groups.",
  },
  {
    name: "Permissions and questions",
    text: "Answer what an agent asks, and plan with it in plan mode.",
  },
  {
    name: "Diffs and files",
    text: "Review what changed, and browse and edit the files.",
  },
  {
    name: "Terminals",
    text: "Open a terminal on the computer that runs rcode.",
  },
  {
    name: "Git",
    text: "Commit, push and open a pull request.",
  },
  {
    name: "Notifications",
    text: "With T3 Connect, your phone tells you when an agent finishes, fails or needs an answer.",
  },
]
