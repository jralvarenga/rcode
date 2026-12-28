import { agentNames } from "@/lib/chat/options"
import { readProviders } from "@/lib/orchestration/targets"
import { EFFORT_OPTION, iso, named, toDriver } from "@/lib/remote/names"
import type { RemoteStream } from "@/lib/remote/rpc"
import { getHost } from "@/lib/remote/world"
import type { ChatModel } from "@/models/chat"

type Provider = Awaited<ReturnType<typeof readProviders>>[number]

let providers: readonly Provider[] = []
let checkedAt = 0
let reading: Promise<void> | undefined

/** Asks every CLI for its models again. They're kept for a while. */
export function refreshProviders(): Promise<void> {
  reading ??= readProviders()
    .then((found) => {
      providers = found
      checkedAt = Date.now()
    })
    .finally(() => {
      reading = undefined
    })
  return reading
}

/** The models apps can choose from, once their CLIs answered. */
export async function readModels(): Promise<ChatModel[]> {
  if (!checkedAt) await refreshProviders()
  return providers.flatMap(({ models }) => models)
}

function toModel(model: ChatModel): Record<string, unknown> {
  const { cliId, name, isDefault, efforts, defaultEffort } = model
  return {
    slug: cliId,
    name: named(name, cliId),
    isCustom: false,
    isDefault,
    capabilities: efforts.length
      ? {
          optionDescriptors: [
            {
              id: EFFORT_OPTION,
              label: "Effort",
              type: "select",
              role: "reasoning",
              options: efforts.map(({ id, label }) => ({
                id,
                label: named(label, id),
                isDefault: id === defaultEffort,
              })),
              ...(defaultEffort && { currentValue: defaultEffort }),
            },
          ],
        }
      : null,
  }
}

function toProvider({
  id,
  models,
  problem,
}: Provider): Record<string, unknown> {
  const isSignedOut = problem?.includes("signed in") ?? false
  const isInstalled = !problem?.includes("installed")
  return {
    instanceId: toDriver(id),
    driver: toDriver(id),
    displayName: agentNames[id],
    enabled: true,
    installed: isInstalled,
    version: null,
    status: problem ? "error" : "ready",
    auth: {
      status: isSignedOut
        ? "unauthenticated"
        : problem
          ? "unknown"
          : "authenticated",
    },
    checkedAt: iso(checkedAt),
    ...(problem && { message: problem }),
    supportedRuntimeModes: [
      "approval-required",
      "auto-accept-edits",
      "full-access",
    ],
    showInteractionModeToggle: false,
    supportsConversationRollback: false,
    models: models.map(toModel),
    slashCommands: [],
    skills: [],
  }
}

/** What apps read first: who this is, and the agents it has. */
export function readConfig(): Record<string, unknown> {
  const { environment, auth, home } = getHost()
  const folder = named(home, "/")
  return {
    environment,
    auth,
    cwd: folder,
    homeDirectory: folder,
    serverTime: iso(Date.now()),
    // rcode's keys and logs are its own, but apps expect to read these.
    keybindingsConfigPath: `${folder}/.rcode/keybindings.json`,
    keybindings: [],
    issues: [],
    providers: providers.map(toProvider),
    availableEditors: [],
    observability: {
      logsDirectoryPath: folder,
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
      otlpLogsEnabled: false,
    },
    settings: {},
    shellResumeCompletionMarker: true,
    threadResumeCompletionMarker: true,
    // Keys pasted in an app are kept out of its messages. References need
    // T3 Code's secret providers, which rcode doesn't have.
    pastedSecretFiles: true,
  }
}

/** Follows that, since the CLIs can answer after an app connects. */
export function configStream(): RemoteStream {
  let sent: readonly Provider[] | undefined
  return {
    pull: () => {
      if (sent === providers) return []
      const isFirst = !sent
      sent = providers
      return [
        isFirst
          ? { version: 1, type: "snapshot", config: readConfig() }
          : {
              version: 1,
              type: "providerStatuses",
              payload: { providers: providers.map(toProvider) },
            },
      ]
    },
  }
}
