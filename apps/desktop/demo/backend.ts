import type { Channel, InvokeArgs } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import type { z } from "zod"

import type { hostStatusSchema } from "@/models/accounts/connection"
import type {
  agentKeySchema,
  agentStatusSchema,
} from "@/models/agents/connection"
import type { SessionAnswer } from "@/models/agents/session"
import type { AgentId } from "@/models/chat"
import type { listedTerminalsSchema } from "@/models/terminal"

import { savedChats } from "./data/chats"
import {
  changedFiles,
  changesOf,
  commit,
  createPull,
  evidenceOf,
  gitStatus,
  hasCommits,
  push,
  readFile,
} from "./data/git"
import {
  activity,
  detailOf,
  editPull,
  inbox,
  LOGIN,
  lookUp,
  patchOf,
  summaryOf,
} from "./data/github"
import {
  editIssue,
  issueAccounts,
  issueChoices,
  issueInbox,
  issueOf,
} from "./data/issues"
import { cliModels } from "./data/models"
import {
  addWorktree,
  ago,
  branches,
  checkedOut,
  descriptions,
  files,
  HOME,
  mainFolder,
  projects,
  TUNA_SHOP,
  worktrees,
} from "./data/projects"
import { previewOf, searchMessages } from "./data/search"
import { limits, usageReport } from "./data/usage"
import { runs, workflows } from "./data/workflows"
import { findScript } from "./scripts"
import { type CallTool, Session } from "./session"
import { Shell } from "./terminal"

/** What a command gets. The app's own code says what is in it. */
// biome-ignore lint/suspicious/noExplicitAny: each command has its own fields
type Args = any
type Command = (args: Args) => unknown

const GiB = 1024 ** 3
const NOT_HERE = "The demo doesn’t have this. Install rcode to use it."

const sessions = new Map<string, Session>()
const shells = new Map<string, Shell>()
const toolCalls = new Map<
  number,
  (reply: { text: string; isError: boolean }) => void
>()
let lastCall = 0

/** Asks the app to run one of its tools, and waits for `answer_agent_tool`. */
const callTool: CallTool = async (chatId, tool, input) => {
  lastCall += 1
  const id = lastCall
  const answered = new Promise<{ text: string; isError: boolean }>((resolve) =>
    toolCalls.set(id, resolve)
  )
  await emit("agent-tool-call", { id, chatId, tool, arguments: input })
  const { text, isError } = await answered
  toolCalls.delete(id)
  if (isError) throw new Error(text)
  return text
}

const versions: Partial<Record<AgentId, [string, string]>> = {
  claude: ["2.4.1", "Max"],
  openai: ["0.98.0", "Plus"],
  grok: ["2.3.0", "Pro"],
  opencode: ["2.7.0", "Anthropic"],
  copilot: ["1.0.129", "Pro"],
}

/** The keys each agent takes. What is typed here is never kept. */
const keys: Partial<Record<AgentId, z.input<typeof agentKeySchema>[]>> = {
  claude: [
    {
      variable: "ANTHROPIC_API_KEY",
      label: "Anthropic API key",
      isSaved: false,
    },
  ],
  openai: [
    { variable: "OPENAI_API_KEY", label: "OpenAI API key", isSaved: false },
  ],
  grok: [
    { variable: "XAI_API_KEY", label: "xAI API key", isSaved: false },
    { variable: "CURSOR_API_KEY", label: "Cursor API key", isSaved: false },
  ],
  copilot: [
    {
      variable: "COPILOT_GITHUB_TOKEN",
      label: "GitHub token",
      isSaved: false,
    },
  ],
  opencode: [
    {
      variable: "ANTHROPIC_API_KEY",
      label: "Anthropic API key",
      isSaved: true,
    },
    {
      variable: "OPENROUTER_API_KEY",
      label: "OpenRouter API key",
      isSaved: false,
    },
  ],
  kiro: [{ variable: "KIRO_API_KEY", label: "Kiro API key", isSaved: false }],
}

function agentStatus(id: AgentId): z.input<typeof agentStatusSchema> {
  const [version, plan] = versions[id] ?? []
  const command = { claude: "claude", openai: "codex", grok: "grok" }
  const name = id in command ? command[id as keyof typeof command] : id
  return {
    id,
    installed: Boolean(version),
    path: version ? `${HOME}/.local/bin/${name}` : null,
    version: version ?? null,
    latestVersion: version ?? null,
    updateAvailable: false,
    auth: version ? "signedIn" : "unknown",
    account: plan ? { email: "you@tuna.shop", plan } : null,
    installCommand: `install ${name}`,
    signInCommand: `${name} login`,
    updateCommand: null,
    source: version ? "native" : null,
    editsWithoutAsking: false,
    message: null,
  }
}

function hostStatus(
  id: z.input<typeof hostStatusSchema>["id"]
): z.input<typeof hostStatusSchema> {
  const isGithub = id === "github"
  const name = {
    github: "gh",
    origin: "origin",
    gitlab: "glab",
    bitbucket: "bkt",
    forgejo: "gt",
    bitbucketDataCenter: "bkt",
    azure: "az",
    onepassword: "op",
  }[id]
  return {
    id,
    installed: isGithub,
    path: isGithub ? "/opt/homebrew/bin/gh" : null,
    version: isGithub ? "2.90.0" : null,
    auth: isGithub ? "signedIn" : "signedOut",
    accounts: isGithub
      ? [
          {
            key: LOGIN,
            login: LOGIN,
            name: "You",
            avatarUrl: null,
            hostname: "github.com",
            active: true,
            error: null,
          },
        ]
      : [],
    installCommand: `brew install ${name}`,
    signInCommand: `${name} auth login`,
    message: null,
  }
}

function listTerminals(): z.input<typeof listedTerminalsSchema> {
  const own = [...shells].map(([id, shell], index) => ({
    id,
    kind: "own" as const,
    pid: 5200 + index,
    scope: shell.scope,
    app: null,
    appPath: null,
    tty: `ttys${String(index + 4).padStart(3, "0")}`,
    shell: "zsh",
    folder: shell.folder,
    command: null,
    commandLine: null,
    startedAt: shell.startedAt,
    servers: [],
    processes: [{ pid: 5200 + index, command: "zsh", depth: 0 }],
    running: null,
    conversation: null,
    openAs: null,
    hostsApp: false,
  }))
  return [
    ...own,
    {
      id: "ttys001",
      kind: "outside",
      pid: 4100,
      scope: null,
      app: "Ghostty",
      appPath: null,
      tty: "ttys001",
      shell: "zsh",
      folder: TUNA_SHOP,
      command: "bun dev",
      commandLine: "bun dev",
      startedAt: ago(0, 4),
      servers: [
        {
          pid: 4102,
          port: 5173,
          host: "localhost",
          name: "Vite",
          isWeb: true,
          job: null,
        },
      ],
      processes: [
        { pid: 4100, command: "zsh", depth: 0 },
        { pid: 4101, command: "bun dev", depth: 1 },
        { pid: 4102, command: "vite", depth: 2 },
      ],
      running: 4101,
      conversation: null,
      openAs: null,
      hostsApp: false,
    },
  ]
}

function describe({ folders, path }: Args) {
  return {
    path: path ?? `${folders[0]}/PROJECT.md`,
    text: descriptions[folders[0]] ?? null,
    modifiedAt: ago(9),
    candidates: [],
  }
}

const skills = [
  {
    name: "code-review",
    description: "Reviews a change before you read it",
    folder: `${HOME}/.claude/skills/code-review`,
  },
  {
    name: "testing",
    description: "Decides which tests a change needs",
    folder: `${HOME}/.claude/skills/testing`,
  },
]

/** A comment with its files, which stay in the page, so it only names them. */
function nameFiles(body: string, files: { name: string }[]): string {
  // A backtick or a line break would end the code it's shown as.
  const names = files.map(({ name }) => `\`${name.replace(/[`\s]+/g, " ")}\``)
  return [body, names.join(" ")].filter(Boolean).join("\n\n")
}

const nothing: Command = () => null
const none: Command = () => []

/** What Rust answers in the app. Anything else says it isn't in the demo. */
const commands: Record<string, Command> = {
  // The page runs the chats itself, with no server to ask.
  host_connection: nothing,
  load_shared_storage: () => ({}),
  save_shared_storage: nothing,

  // Chats and projects. They last until the page is closed.
  load_history: () => ({
    chats: savedChats,
    projects: projects.map((project) => ({
      id: project.id,
      data: JSON.stringify(project),
    })),
    drafts: [],
  }),
  load_chat: ({ chatId }) => savedChats.find(({ id }) => id === chatId) ?? null,
  save_chat: nothing,
  update_chat: nothing,
  delete_chat: nothing,
  save_draft: nothing,
  delete_draft: nothing,
  save_project: nothing,
  delete_project: nothing,
  project_favicon: nothing,
  project_description: describe,
  save_project_description: ({ folders, path, text }) => {
    descriptions[folders[0]] = text
    return describe({ folders, path })
  },
  chat_storage: () => ({
    historyBytes: 48_120,
    draftBytes: 0,
    attachmentBytes: 0,
  }),
  chat_heads: none,
  // The demo's history is small, so a pass ends at once.
  delete_old_steps: () => ({ cursor: null, deleted: 0, busyMs: 0 }),
  search_messages: ({ query }) => searchMessages(query),
  chat_preview: ({ chatId, turnId }) => previewOf(chatId, turnId),
  save_chat_group: nothing,
  delete_chat_group: nothing,

  // Agents.
  agent_status: ({ id }) => agentStatus(id),
  agent_models: ({ id }) => cliModels[id as AgentId],
  agent_keys: ({ id }) => keys[id as AgentId] ?? [],
  agent_usage: ({ id }) => limits[id as AgentId] ?? null,
  agent_tasks: none,
  agent_extras: () => ({
    commands: [],
    skills: skills.map(({ name, description, folder }) => ({
      name,
      description,
      path: `${folder}/SKILL.md`,
    })),
    plugins: [],
  }),
  agent_servers: none,
  test_agent_connection: () => ({
    ok: true,
    protocol: "Demo",
    elapsedMs: 210,
    message: null,
  }),
  offer_agent_tools: nothing,
  answer_agent_tool: ({ id, text, isError }) => {
    toolCalls.get(id)?.({ text, isError })
    return null
  },
  open_session: ({ chatId, provider, folder, events }) => {
    sessions.get(chatId)?.stop()
    sessions.set(
      chatId,
      new Session({
        chatId,
        provider,
        folder: folder ?? `${HOME}/chats/${chatId}`,
        events: events as Channel<unknown>,
        findScript,
        callTool,
      })
    )
    return null
  },
  send_turn: ({ chatId, text }) => {
    void sessions.get(chatId)?.send(text)
    return null
  },
  interrupt_turn: ({ chatId }) => {
    sessions.get(chatId)?.stop()
    return null
  },
  answer_request: ({ chatId, requestId, answer }) => {
    sessions.get(chatId)?.answer(requestId, answer as SessionAnswer)
    return null
  },
  close_session: ({ chatId }) => {
    sessions.get(chatId)?.stop()
    sessions.delete(chatId)
    return null
  },
  close_all_sessions: nothing,
  undo_changes: nothing,
  find_file: ({ folder, path }) =>
    files.includes(path) ? `${folder}/${path}` : null,

  text_file: ({ folder, path }) => readFile(folder, path),

  // Git and worktrees.
  workspace_branches: ({ folder }) => ({
    current: checkedOut.get(folder) ?? "main",
    main: "main",
    names: branches[mainFolder(folder)] ?? ["main"],
  }),
  workspace_branch_at: ({ folder }) => checkedOut.get(folder) ?? null,
  switch_branch: ({ folder, name }) => {
    const root = mainFolder(folder)
    checkedOut.set(folder, name)
    branches[root] = [...new Set([...(branches[root] ?? []), name])]
    worktrees[root] = (worktrees[root] ?? []).map((tree) =>
      tree.folder === folder ? { ...tree, branch: name } : tree
    )
    return null
  },
  workspace_changes: ({ folder, patch }) => changesOf(folder, Boolean(patch)),
  workspace_files: () => files,
  workspace_machine: () => "Your Mac",
  workspace_editors: () => [
    { id: "vsCode", name: "VS Code" },
    { id: "zed", name: "Zed" },
  ],
  list_worktrees: ({ folder }) => worktrees[mainFolder(folder)] ?? null,
  worktree_status: ({ folder }) => ({
    changed: changedFiles(folder).length,
    commits: hasCommits(folder) ? 1 : 0,
    base: "main",
  }),
  worktree_branches: ({ folder }) => [
    {
      name: checkedOut.get(folder) ?? "main",
      isCurrent: true,
      committedAt: ago(0, 5),
    },
  ],
  repository_pull_requests: ({ folder }) =>
    inbox.mine
      .filter(({ repository }) =>
        mainFolder(folder).endsWith(repository.replace("tuna-shop/", "/"))
      )
      .map(({ number, title, url, headRef, state, mergeable, createdAt }) => ({
        number,
        title,
        url,
        headRefName: headRef,
        isDraft: state === "draft",
        isCrossRepository: false,
        mergeable,
        createdAt,
      })),
  create_worktree: ({ worktree: { folder, branch, name } }) =>
    addWorktree(folder, branch || "new-branch", name),
  remove_worktree: ({ folder, path }) => {
    const root = mainFolder(folder)
    worktrees[root] = (worktrees[root] ?? []).filter(
      (tree) => tree.path !== path
    )
    return null
  },
  clean_worktree: ({ worktree }) => ({
    isRemoved: true,
    branch: checkedOut.get(worktree) ?? null,
    changed: 0,
  }),
  restore_worktree: () => false,
  run_workspace_script: () => ({
    output: "Done",
    success: true,
    timedOut: false,
  }),

  git_status: ({ folder }) => gitStatus(folder),
  git_commit: ({ folder }) => commit(folder),
  git_push: ({ folder }) => push(folder),
  create_pull_request: createPull,
  pull_request_upstream: nothing,
  branch_commits: none,
  checkout_commit_context: ({ folder }) => evidenceOf(folder),
  checkout_pull_request_context: ({ folder }) => ({
    ...evidenceOf(folder),
    base: "main",
    commits: "",
  }),
  folder_remote: nothing,
  repository_key: nothing,
  read_project_file: () => ({ text: null, modifiedAt: null }),
  note_session_saved: nothing,
  save_checkpoint: nothing,
  delete_checkpoints: nothing,
  checkpoint_state: () => "missing",

  // GitHub.
  account_status: ({ id }) => hostStatus(id),
  account_tasks: none,
  github_activity: () => activity,
  pull_request_inbox: () => inbox,
  pull_request_detail: ({ url }) => detailOf(url),
  pull_request_preview: ({ url }) => summaryOf(url),
  pull_request_diff: ({ url }) => patchOf(url),
  pull_request_edit: ({ url, change }) => {
    editPull(url, change)
    return null
  },
  pull_request_choices: () => ({ people: [], labels: [] }),
  pull_requests: ({ wanted }) => lookUp(wanted),

  load_pull_request_guide: nothing,
  issue_trackers: () => issueAccounts,
  issue_inbox: issueInbox,
  issue_detail: ({ url }) => issueOf(url),
  issue_choices: issueChoices,
  issue_edit: ({ url, change }) => {
    editIssue(url, change)
    return null
  },
  save_attachment: () => "file",
  delete_attachment: nothing,
  comment_with_files: ({ url, body, files }) => {
    editIssue(url, { kind: "comment", body: nameFiles(body, files) })
    return null
  },
  pull_request_comment: ({ url, body, files }) => {
    editPull(url, { kind: "comment", body: nameFiles(body, files) })
    return null
  },

  // Workflows.
  load_workflows: () => ({
    workflows: workflows.map((each) => JSON.stringify(each)),
    runs: runs.map((each) => JSON.stringify(each)),
  }),
  save_workflow: nothing,
  save_workflow_run: nothing,
  delete_workflow: nothing,
  delete_workflow_run: nothing,
  set_workflow_hooks: nothing,

  // Terminals.
  list_terminals: listTerminals,
  list_own_terminals: () =>
    listTerminals().filter(({ kind }) => kind === "own"),
  open_terminal: ({ id, scope, folder, onEvent }) => {
    shells.set(id, new Shell(folder ?? HOME, scope, onEvent))
    return null
  },
  write_terminal: ({ id, data }) => {
    shells.get(id)?.type(data)
    return null
  },
  read_terminal: nothing,
  resize_terminal: nothing,
  close_terminal: ({ id }) => {
    shells.delete(id)
    return null
  },
  app_icon: nothing,

  // Usage, storage and the rest of Settings.
  token_usage: ({ window }) => usageReport(window),
  disk_space: () => [
    { freeBytes: 412 * GiB, totalBytes: 994 * GiB, hasData: true },
  ],
  storage_usage: () => ({
    historyBytes: 8_400_000,
    reclaimableBytes: 0,
    attachmentBytes: 2_100_000,
    chatFolderBytes: 640_000,
    cacheBytes: 3_300_000,
  }),
  clear_storage: nothing,
  set_menu_keys: nothing,
  configure_window_capture: nothing,
  window_capture_permissions: () => ({
    supported: false,
    screen: false,
    accessibility: false,
  }),
  sweep_secrets: nothing,
  list_skills: () => ({
    skills: [],
    found: skills.map((skill) => ({ ...skill, agents: ["claude"] })),
    agents: ["claude", "openai", "grok"],
  }),
  list_computers: none,
  ssh_aliases: none,
  list_sessions: () => ({ run: "demo", sessions: [] }),
  guest_shares: none,
  outside_status: () => ({
    isEnabled: false,
    isRunning: false,
    port: 3784,
    url: "http://127.0.0.1:3784/mcp",
    tunnelUrl: null,
    waiting: [],
    agents: [],
  }),
  server_status: () => ({
    isEnabled: false,
    isRunning: false,
    startsAtLogin: false,
    canStartAtLogin: true,
  }),
  connect_status: () => ({
    isOn: false,
    account: null,
    phase: { kind: "off" },
    apps: [],
    phoneNotifications: false,
    hookBase: null,
  }),
  set_phone_activity: nothing,
  importable_sessions: () => ({ state: "ready", sessions: [], missing: 0 }),
  browser_import_sources: none,
  device_hub_status: () => ({ isInstalled: false, version: "" }),
  mole_status: () => ({
    supported: false,
    installed: false,
    installing: false,
    version: null,
  }),
  mcp_servers: () => ({ servers: [], agentServersOff: [] }),
  found_mcp_servers: none,
  mcp_server_icon: nothing,
  mcp_site_icon: nothing,
  remote_status: () => ({
    isEnabled: false,
    isRunning: false,
    name: "Your Mac",
    port: 3783,
    hasMoved: false,
    addresses: [],
    devices: [],
  }),
  remote_ready: () => ({ environment: {}, auth: {}, home: HOME }),
  remote_close: nothing,
  load_schedules: none,
  save_schedule: nothing,
  delete_schedule: nothing,
  set_background_work: nothing,
  can_update_app: () => false,
  list_devices: none,
  "plugin:window|set_theme": nothing,
  "plugin:app|version": () => "0.1.0",
  "plugin:path|resolve_directory": () => HOME,
  "plugin:path|join": ({ paths }) => paths.join("/"),
  "plugin:opener|open_url": ({ url }) => {
    // Its pull requests aren't on GitHub.
    if (String(url).startsWith("https://github.com/tuna-shop/")) {
      throw new Error("tuna-shop only exists in this demo.")
    }
    window.open(url, "_blank", "noopener,noreferrer")
    return null
  },
}

/** Answers a command of the app, as its Rust side would. */
export function answer(name: string, args?: InvokeArgs): unknown {
  const command = commands[name]
  if (!command) {
    if (import.meta.env.DEV) console.warn(`The demo has no ${name}.`)
    throw new Error(NOT_HERE)
  }
  return command(args)
}
