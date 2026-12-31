import { useQueries, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useComputers } from "@/hooks/computers/use-computers"
import {
  balancedComputer,
  checkoutLeftHere,
  HERE,
  useLoadBalancing,
} from "@/lib/computers/balance"
import { askComputer, fetchCapacity } from "@/lib/computers/commands"
import { placeOfFolder } from "@/lib/computers/place"
import type { Payload } from "@/lib/computers/requests"
import { fetchGitStatus } from "@/lib/git/commands"
import { useHost } from "@/lib/host/host"
import { whileFocused } from "@/lib/on-screen"
import { useProjectStore } from "@/lib/projects/store"
import type { Computer, ProjectPlace } from "@/models/computer"

const SAMPLE_EVERY = 10_000
const PREFLIGHT_MS = 4_000

type Target = Payload<"projectCapacity">["target"]
interface Input {
  folder: string | undefined
  target: Target | undefined
  isNew: boolean
  keepHere: boolean
  selection: string | undefined
}

/** Checks the destination without giving it a prompt or starting an agent. */
export async function checkProjectComputer(
  id: string,
  place: ProjectPlace,
  target: Target
) {
  const timeout = AbortSignal.timeout(PREFLIGHT_MS)
  return new Promise<Awaited<ReturnType<typeof fetchCapacity>>>(
    (resolve, reject) => {
      const fail = () =>
        reject(new Error("That computer didn’t answer in time."))
      timeout.addEventListener("abort", fail, { once: true })
      void askComputer(id, "projectCapacity", { place, target })
        .then(resolve, reject)
        .finally(() => timeout.removeEventListener("abort", fail))
    }
  )
}

/** Finds other copies of the draft’s project and scores the reachable ones. */
export function useChatComputer({
  folder,
  target,
  isNew,
  keepHere,
  selection,
}: Input) {
  const settings = useLoadBalancing()
  const elsewhere = useHost(({ computer }) => Boolean(computer))
  const project = useProjectStore(({ projects }) =>
    projects.some(
      ({ folders }) => folder !== undefined && folders.includes(folder)
    )
  )
  const enabled =
    isTauri() && !elsewhere && isNew && project && Boolean(folder && target)
  const { data: computers, isPending: computersPending } = useComputers(enabled)
  const canCheck = enabled && Boolean(computers?.length)
  const checked = useQuery({
    queryKey: ["chat-routing", "place", folder],
    enabled: canCheck,
    queryFn: () => placeOfFolder(folder ?? ""),
    staleTime: SAMPLE_EVERY,
    retry: false,
  })
  const place = checked.data
  const picksItself = settings.enabled && !keepHere && !selection
  const git = useQuery({
    queryKey: ["chat-routing", "checkout", folder],
    enabled:
      canCheck && (picksItself || Boolean(selection && selection !== HERE)),
    queryFn: () => fetchGitStatus(folder ?? ""),
    staleTime: SAMPLE_EVERY,
    refetchInterval: whileFocused(SAMPLE_EVERY),
    retry: false,
  })
  const known = canCheck ? (computers ?? []) : []
  const capacities = useQueries({
    queries: known.map(({ id }) => ({
      queryKey: ["chat-routing", id, place, target],
      enabled: Boolean(place && target),
      queryFn: () => {
        if (!place || !target)
          throw new Error("The chat has no project or model.")
        return checkProjectComputer(id, place, target)
      },
      staleTime: SAMPLE_EVERY,
      refetchInterval: whileFocused(SAMPLE_EVERY),
      retry: false,
    })),
  })
  const local = useQuery({
    queryKey: ["chat-routing", "local"],
    enabled: canCheck && picksItself,
    queryFn: fetchCapacity,
    refetchInterval: whileFocused(SAMPLE_EVERY),
    staleTime: SAMPLE_EVERY,
    retry: false,
  })
  const candidates = known.flatMap((computer, index) => {
    const sampled = capacities[index]
    return sampled?.data && !sampled.isError
      ? [
          {
            id: computer.id,
            capacity: sampled.data,
            receivedAt: sampled.dataUpdatedAt,
          },
        ]
      : []
  })
  const available = known.filter(
    ({ id }) =>
      candidates.some((candidate) => candidate.id === id) || selection === id
  )
  const automatic = enabled && picksItself
  // Only a checkout that holds nothing of its own is sent away by itself.
  const leftHere = checkoutLeftHere(git.isError ? undefined : git.data)
  const clean = git.isSuccess && !leftHere
  const scored =
    local.data && clean && candidates.length
      ? [
          { id: HERE, capacity: local.data, receivedAt: local.dataUpdatedAt },
          ...candidates,
        ]
      : []
  const picked = automatic
    ? balancedComputer(
        scored.map((sample) => ({
          ...sample,
          weight: settings.weights[sample.id] ?? 50,
        })),
        Date.now()
      )
    : selection
  const computer: Computer | undefined = known.find(({ id }) => id === picked)
  const checking =
    automatic &&
    (computersPending ||
      (canCheck &&
        (checked.isPending ||
          (Boolean(place) &&
            (local.isPending ||
              git.isPending ||
              capacities.some(({ isPending }) => isPending))))))
  return {
    available,
    computer,
    place,
    checking,
    automatic,
    /** Said before sending to a computer the person picked. */
    leftHere:
      selection && selection !== HERE && !git.isPending ? leftHere : undefined,
    show: enabled && Boolean(known.length),
  }
}
