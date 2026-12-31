import {
  Archive,
  Brain,
  Cable,
  CalendarClock,
  CircleUser,
  CloudSync,
  Cpu,
  FolderGit2,
  Globe,
  HardDrive,
  Import,
  Keyboard,
  type LucideIcon,
  Palette,
  Plug,
  ScanLine,
  Settings2,
  Smartphone,
  Sparkles,
  TabletSmartphone,
  Wrench,
} from "lucide-react"

export const settingsSectionIds = [
  "general",
  "accounts",
  "appearance",
  "keyboard",
  "windowCapture",
  "sync",
  "worktrees",
  "archived",
  "storage",
  "remote",
  "outside",
  "providers",
  "models",
  "mcp",
  "schedules",
  "devices",
  "browser",
  "skills",
  "import",
  "memory",
] as const

export type SettingsSectionId = (typeof settingsSectionIds)[number]

export type SettingsSection = {
  id: SettingsSectionId
  title: string
  description: string
  icon: LucideIcon
  /** Other words people search for. */
  keywords: string
}

export type SettingsGroup = {
  label?: string
  sections: readonly SettingsSection[]
}

/** The Settings sidebar, group by group. */
export const settingsGroups: readonly SettingsGroup[] = [
  {
    sections: [
      {
        id: "general",
        title: "General",
        description:
          "How rcode behaves in every chat, and where it opens your code.",
        icon: Settings2,
        keywords:
          "steer steering queue follow-up followup message wait interrupt chat settle settled settling inactive merged editor open in vscode vs code cursor zed windsurf finder terminal review guide tour instructions",
      },
      {
        id: "accounts",
        title: "Accounts",
        description:
          "Where your code lives, through each host’s own CLI, so rcode never sees those sign-ins. Linear, Jira and ClickUp are here for their issues, with a key you type or keep in 1Password. So are 1Password and T3 Code.",
        icon: CircleUser,
        keywords:
          "github gh gitlab glab bitbucket bkt forgejo codeberg gitea gt data center cursor origin azure devops az git host linear jira atlassian clickup issue issues tracker api key token t3 connect 1password op vault secret key sign in login out switch",
      },
      {
        id: "appearance",
        title: "Appearance",
        description: "Light or dark, the sidebar, the colors and the mascot.",
        icon: Palette,
        keywords:
          "theme dark light system mode color palette custom import export contrast mascot cat sidebar chats list group project",
      },
      {
        id: "keyboard",
        title: "Keyboard",
        description:
          "Shortcuts for every main action. Click one’s keys to press new ones.",
        icon: Keyboard,
        keywords:
          "shortcuts shortcut keys keyboard bindings keybindings hotkeys record reset menu",
      },
      {
        id: "windowCapture",
        title: "Window capture",
        description: "Attach a picture of a window to your chat draft.",
        icon: ScanLine,
        keywords:
          "capture screenshot snapshot screen recording accessibility shift shortcut picture",
      },
      {
        id: "sync",
        title: "Settings sync",
        description:
          "Keep your settings in a Git repository, the same on every computer.",
        icon: CloudSync,
        keywords:
          "sync settings.json repository repo git github import export backup dotfiles computers machines",
      },
      {
        id: "worktrees",
        title: "Worktrees",
        description:
          "Separate checkouts of a repository, so several chats can work on it at the same time.",
        icon: FolderGit2,
        keywords: "git worktree checkout branch prefix location folder path",
      },
      {
        id: "archived",
        title: "Archived chats",
        description:
          "Chats you took off the sidebar. Restore one to go on with it, or delete it for good.",
        icon: Archive,
        keywords: "archive restore delete history",
      },
      {
        id: "storage",
        title: "Storage",
        description: "What’s left on your disk, and what rcode uses.",
        icon: HardDrive,
        keywords:
          "disk space full free clear clean cleanup clean up mole mo cache caches compact delete attachments folders size",
      },
      {
        id: "remote",
        title: "Remote access",
        description:
          "Use rcode from a browser, or from your phone with the T3 Code app, keep it running without a window, and let it hand work to your other computers.",
        icon: Smartphone,
        keywords:
          "remote mobile phone ios iphone ipad android t3 t3code tailscale server headless service background browser web vps login computer computers machine desktop hand off network lan wifi pair pairing qr code device devices connect cloudflare tunnel account anywhere internet",
      },
      {
        id: "outside",
        title: "Other apps",
        description:
          "Use rcode from Claude Code in a terminal, Codex or ChatGPT. They can read your chats and, if you let them, start new ones.",
        icon: Cable,
        keywords:
          "mcp outside agents other apps external claude code codex chatgpt connector oauth sign in approve revoke terminal cli api integration use rcode in another app",
      },
    ],
  },
  {
    label: "Agents",
    sections: [
      {
        id: "providers",
        title: "Providers",
        description:
          "rcode runs the agent CLIs you already pay for. Each one keeps its own sign-in, which rcode never sees, or uses an API key you save here.",
        icon: Plug,
        keywords:
          "agents connect cli sign in login install chatgpt codex openai claude anthropic cursor grok xai antigravity gemini google opencode github copilot pi kiro amazon aws fx vercel muse meta api key token",
      },
      {
        id: "models",
        title: "Models",
        description:
          "Choose what new chats start with, and star the models you use most.",
        icon: Cpu,
        keywords:
          "default reasoning effort new chat star starred favorite favorites access permissions",
      },
      {
        id: "mcp",
        title: "MCP servers",
        description:
          "Tools your agents reach outside of rcode. Add a server once and every agent gets it, and see the ones each agent already has.",
        icon: Wrench,
        keywords:
          "mcp server servers tools connector connectors integration plugin oauth sign in stdio http linear github notion figma neon",
      },
      {
        id: "schedules",
        title: "Scheduled tasks",
        description:
          "Prompts rcode sends to an agent at their time, while it’s open. Ask any agent to schedule one.",
        icon: CalendarClock,
        keywords:
          "schedule scheduled recurring repeat daily interval cron automation orchestrator run later",
      },
      {
        id: "devices",
        title: "Devices",
        description:
          "See and use iOS simulators and Android emulators live in rcode, and let agents use them too.",
        icon: TabletSmartphone,
        keywords:
          "device simulator emulator ios iphone android live stream touch tap agents control expo hub",
      },
      {
        id: "browser",
        title: "Browser",
        description:
          "The sign-ins of the built-in browser you and your agents share. Import them from a browser on this computer, or clear them.",
        icon: Globe,
        keywords:
          "browser built-in preview cookies cookie import sign in signed in login session chrome safari firefox edge brave arc vivaldi opera zen helium chromium clear sign out logout",
      },
      {
        id: "skills",
        title: "Skills",
        description:
          "Instructions your agents follow for a kind of task. Add one once and every agent on this computer gets it.",
        icon: Sparkles,
        keywords:
          "skill skills rstack skill.md install add remove update repository github agents claude codex",
      },
      {
        id: "import",
        title: "Import chats",
        description:
          "Bring in the chats you had with your agents outside of rcode. Each one goes on where it was, and stays in its own CLI too.",
        icon: Import,
        keywords:
          "import session sessions conversation conversations history resume continue transcript claude code codex cursor grok antigravity gemini t3",
      },
      {
        id: "memory",
        title: "Memory",
        description: "What rcode remembers between chats.",
        icon: Brain,
        keywords: "",
      },
    ],
  },
]

/** Finds a section by id. */
export function settingsSection(id: SettingsSectionId): SettingsSection {
  for (const group of settingsGroups) {
    const match = group.sections.find((section) => section.id === id)
    if (match) return match
  }
  throw new Error(`Unknown settings section: ${id}`)
}

/** Keeps the groups and sections whose title or keywords have every word. */
export function searchSettings(
  query: string,
  showWindowCapture = true
): SettingsGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return settingsGroups
    .map((group) => ({
      ...group,
      sections: group.sections.filter(({ id, title, keywords }) => {
        if (id === "windowCapture" && !showWindowCapture) return false
        const text = `${title} ${keywords}`.toLowerCase()
        return words.every((word) => text.includes(word))
      }),
    }))
    .filter((group) => group.sections.length > 0)
}
