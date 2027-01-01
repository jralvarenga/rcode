import type { CatAnimation } from "@repo/ui/lib/mascot/frames"

interface FeatureGroup {
  title: string
  /** What the cat on the group's line does. */
  cat: CatAnimation
  features: readonly { name: string; text: string }[]
}

export const featureGroups: readonly FeatureGroup[] = [
  {
    title: "Chats",
    cat: "reading",
    features: [
      {
        name: "Several models at once",
        text: "Send one prompt to up to four models, each in its own worktree, and keep the answer you like.",
      },
      {
        name: "Switch agents midway",
        text: "Start with Claude and go on with Codex. The next one gets what was said and done.",
      },
      {
        name: "Rewind",
        text: "Go back to before a message, and take the files in its worktree with you.",
      },
      {
        name: "Side questions",
        text: "Type /btw to ask something in a tab of its own while the agent keeps working.",
      },
      {
        name: "Search everything",
        text: "⌘K finds chats, messages, projects, pull requests and issues.",
      },
      {
        name: "Project memory",
        text: "Finished work is written up in Markdown, so the next agent knows what the last one did.",
      },
    ],
  },
  {
    title: "Shipping",
    cat: "testing",
    features: [
      {
        name: "Pull requests",
        text: "Read, review and merge them from GitHub, GitLab, Bitbucket and Azure DevOps.",
      },
      {
        name: "Issues",
        text: "GitHub, GitLab, Linear, Jira, ClickUp and Azure DevOps on one page.",
      },
      {
        name: "Commit, push, open a PR",
        text: "One button does all three, and writes the message and the description.",
      },
      {
        name: "Merge conflicts",
        text: "When your pull request conflicts, the agent that wrote it is asked to resolve it.",
      },
      {
        name: "A shared browser",
        text: "The agent clicks through your app. You point at an element and say what’s wrong.",
      },
      {
        name: "Terminals",
        text: "Press ⌘J on any page. rcode also finds the ones you left open in other apps.",
      },
    ],
  },
  {
    title: "While you’re away",
    cat: "look-around",
    features: [
      {
        name: "Watches",
        text: "An agent can wait for a check, a review or a file, and wake up when it changes.",
      },
      {
        name: "Schedules",
        text: "Ask for something every morning, and it runs whenever rcode is open.",
      },
      {
        name: "Workflows",
        text: "Chain agents, scripts and approvals. A run goes on where it was after a restart.",
      },
      {
        name: "Plan limits",
        text: "A chat that ran out of plan can go on by itself once the limit resets.",
      },
    ],
  },
  {
    title: "On every computer",
    cat: "syncing",
    features: [
      {
        name: "MCP servers",
        text: "Add one once, and every agent gets it. Your secrets stay on your computer.",
      },
      {
        name: "Skills",
        text: "Install them from a Git repository, for all your agents at the same time.",
      },
      {
        name: "Settings sync",
        text: "Your settings follow you through a Git repository you own.",
      },
      {
        name: "Run as a server",
        text: "Chats, watches and schedules go on after you quit rcode, and your devices still reach it.",
      },
      {
        name: "Other computers",
        text: "Pair rcode with rcode, or connect over SSH, and run chats over there.",
      },
      {
        name: "Guest links",
        text: "Share one chat with a teammate, who opens it in their browser.",
      },
    ],
  },
]
