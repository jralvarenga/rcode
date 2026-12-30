import { errorMessage } from "@/lib/errors"
import { createAssetUrl } from "@/lib/remote/assets"
import { launchChat, readChat, runCommand } from "@/lib/remote/commands"
import { configStream, readConfig, refreshProviders } from "@/lib/remote/config"
import { createFileHandlers } from "@/lib/remote/file-methods"
import { createGitHandlers } from "@/lib/remote/git-methods"
import { iso } from "@/lib/remote/names"
import { parsePayload } from "@/lib/remote/payload"
import {
  chatRecords,
  placeRequest,
  toProjection,
  turnRecords,
} from "@/lib/remote/records"
import {
  type RemoteStream,
  RpcFailure,
  type RpcHandlers,
  refusal,
} from "@/lib/remote/rpc"
import { answerSecretRequest, storePastedSecret } from "@/lib/remote/secrets"
import { lastSequence } from "@/lib/remote/sequence"
import {
  type NumberedStream,
  notFound,
  readShell,
  shellStream,
  threadStream,
} from "@/lib/remote/streams"
import { createTerminalHandlers } from "@/lib/remote/terminal-methods"
import { type Row, remoteRequests, remoteSecrets } from "@/lib/remote/threads"
import { takeUploads } from "@/lib/remote/uploads"
import { getContext } from "@/lib/remote/world"
import {
  commandSchema,
  launchSchema,
  refreshInputSchema,
  threadInputSchema,
  turnItemInputSchema,
} from "@/models/remote-protocol"

/** Commands whose results are kept, so one sent again doesn't run again. */
const MOST_REMEMBERED = 500

const results = new Map<string, Promise<unknown>>()

/** Runs a command once, however often a bad connection makes an app send it. */
function once(commandId: string, run: () => Promise<unknown>) {
  const known = results.get(commandId)
  if (known) return known
  const result = run()
  results.set(commandId, result)
  // One that failed can be tried again.
  result.catch(() => results.delete(commandId))
  for (const id of results.keys()) {
    if (results.size <= MOST_REMEMBERED) break
    results.delete(id)
  }
  return result
}

type Session = {
  /** The connection, which image addresses are made for. */
  connection: number
  canOperate: boolean
  canUseTerminals: boolean
  /** Sends what is new, before a command's answer says it was done. */
  touch: () => void
}

/** The part of T3 Code's protocol rcode answers, for one connection. */
export function createHandlers({
  connection,
  canOperate,
  canUseTerminals,
  touch,
}: Session): RpcHandlers {
  const numbered = new Set<NumberedStream>()
  const git = createGitHandlers(canOperate)
  const terminals = createTerminalHandlers(canUseTerminals)
  const files = createFileHandlers({
    canWrite: canOperate,
    canReadIgnored: canUseTerminals,
  })

  const follow = (stream: NumberedStream): RemoteStream => {
    numbered.add(stream)
    return { pull: stream.pull, close: () => numbered.delete(stream) }
  }

  /** How far this app has been told, which it waits for after a command. */
  const told = (): number => {
    touch()
    return Math.min(
      lastSequence(),
      ...[...numbered].map((stream) => stream.sequence())
    )
  }

  const requireOperate = () => {
    if (!canOperate) throw refusal("This device can only read.")
  }

  return {
    open: (method, payload) => {
      switch (method) {
        case "subscribeServerConfig":
          return configStream()
        case "orchestration.subscribeShell":
          return follow(shellStream())
        case "orchestration.subscribeThread":
          return follow(threadStream(readInput(payload).threadId))
        default:
          return git.open(method, payload) ?? terminals.open(method, payload)
      }
    },
    call: async (method, payload) => {
      switch (method) {
        case "server.probe":
          return { serverTime: iso(Date.now()) }
        case "server.getConfig":
          return readConfig()
        case "server.getSettings":
          return {}
        case "server.refreshProviders":
          if (asksForModels(payload)) await refreshProviders()
          return { providers: readConfig().providers }
        case "orchestration.getArchivedShellSnapshot": {
          const { projects, archivedThreads } = readShell()
          return {
            schemaVersion: 1,
            snapshotSequence: lastSequence(),
            projects,
            threads: archivedThreads,
          }
        }
        case "orchestration.getThreadProjection":
          return readProjection(readInput(payload).threadId)
        case "orchestration.getTurnItem":
          return { item: await readItem(payload) }
        case "assets.createUrl":
          return createAssetUrl(payload, {
            connection,
            canReadIgnored: canUseTerminals,
          })
        case "assets.persistChatAttachments":
          requireOperate()
          return takeUploads(payload)
        case "orchestration.launchThread":
          requireOperate()
          return launch(payload, told)
        case "secrets.answerRequest":
          requireOperate()
          await answerSecretRequest(payload)
          touch()
          return null
        case "secrets.storePasted":
          requireOperate()
          return storePastedSecret(payload)
        case "orchestration.dispatchCommand":
          requireOperate()
          await dispatch(payload)
          return { sequence: told() }
        default: {
          const answer =
            git.call(method, payload) ??
            files.call(method, payload) ??
            terminals.call(method, payload)
          if (!answer) throw refusal("rcode doesn’t have this yet.")
          return answer
        }
      }
    },
  }
}

/** Apps also ask for plan limits this way, which starts no CLI here. */
function asksForModels(payload: unknown): boolean {
  const input = parsePayload(refreshInputSchema, payload)
  return !(input.success && input.data.limitsOnly)
}

function readInput(payload: unknown): { threadId: string } {
  const input = parsePayload(threadInputSchema, payload)
  if (!input.success) throw notFound("unknown")
  return input.data
}

async function readProjection(threadId: string): Promise<Row> {
  const chat = await readChat(threadId).catch((error: unknown) => {
    throw notFound(threadId, errorMessage(error))
  })
  const asked = [...remoteRequests(chat), ...remoteSecrets(chat)].flatMap(
    (request) => placeRequest(chat, request, Date.now()) ?? []
  )
  const records = chatRecords(chat, asked, () => "short")
  return toProjection(chat, records, getContext())
}

/** Finds one thing in a chat with all of what it returned. */
async function readItem(payload: unknown): Promise<Row | null> {
  const input = parsePayload(turnItemInputSchema, payload)
  if (!input.success) return null
  const { threadId, itemId } = input.data
  const chat = await readChat(threadId).catch((error: unknown) => {
    throw notFound(threadId, errorMessage(error))
  })
  for (const [index, turn] of chat.turns.entries()) {
    // Its id has the id of its turn in it.
    if (!itemId.includes(turn.id)) continue
    const place = { chatId: chat.id, turn, index, detail: "full" as const }
    const item = turnRecords(place).turnItems.find(({ id }) => id === itemId)
    if (item) return item
  }
  return null
}

async function launch(
  payload: unknown,
  told: () => number
): Promise<Record<string, unknown>> {
  const input = parsePayload(launchSchema, payload)
  if (!input.success) {
    throw refusal("rcode can’t start this chat. Update rcode or the app.")
  }
  const { commandId, projectId } = input.data
  try {
    const threadId = await once(commandId, () => launchChat(input.data))
    const projection = await readProjection(String(threadId))
    return { threadId, projection, resumed: false, sequence: told() }
  } catch (error) {
    throw new RpcFailure({
      _tag: "OrchestrationV2ThreadLaunchError",
      commandId,
      projectId,
      message: errorMessage(error),
    })
  }
}

async function dispatch(payload: unknown): Promise<void> {
  const input = parsePayload(commandSchema, payload)
  if (!input.success) throw refusal("rcode can’t do this yet.")
  const { commandId, type } = input.data
  try {
    await once(commandId, () => runCommand(input.data))
  } catch (error) {
    throw new RpcFailure({
      _tag: "OrchestrationV2DispatchCommandError",
      commandId,
      commandType: type,
      message: errorMessage(error),
    })
  }
}
