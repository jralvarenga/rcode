import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import {
  fetchComputers,
  forgetComputer,
  pairComputer,
  pairSshComputer,
} from "@/lib/computers/commands"
import { type MoveInput, moveChat } from "@/lib/computers/move"
import { openComputer } from "@/lib/host/open-computer"
import type { Computer } from "@/models/computer"

const queryKey = ["computers"]

/** The other computers this one can use (FR-RM-3). */
export function useComputers(enabled = true): UseQueryResult<Computer[]> {
  return useQuery({
    queryKey,
    queryFn: fetchComputers,
    enabled: enabled && isTauri(),
    meta: { errorTitle: "Couldn’t read your computers" },
  })
}

/** Pairs with a computer by the link it shows. */
export function usePairComputer(): UseMutationResult<Computer, Error, string> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: pairComputer,
    meta: { errorTitle: "Couldn’t add the computer" },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  })
}

/** Adds an SSH-managed computer and starts its loopback forward. */
export function usePairSshComputer(): UseMutationResult<
  Computer,
  Error,
  string
> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: pairSshComputer,
    meta: { errorTitle: "Couldn’t add the SSH computer" },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  })
}

/** Forgets a computer, until it's paired again. */
export function useForgetComputer(): UseMutationResult<void, Error, string> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: forgetComputer,
    meta: { errorTitle: "Couldn’t remove the computer" },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  })
}

type OpenInput = Parameters<typeof openComputer>

/** Shows another computer's chats in this window, or this one's again. */
export function useOpenComputer(): UseMutationResult<void, Error, OpenInput> {
  return useMutation({
    mutationFn: (input: OpenInput) => openComputer(...input),
    meta: { errorTitle: "Couldn’t open the other computer" },
  })
}

/** Has a chat go on on another computer. */
export function useMoveChat(): UseMutationResult<void, Error, MoveInput> {
  return useMutation({
    mutationFn: ({ chatId, computer }: MoveInput) => moveChat(chatId, computer),
    meta: { errorTitle: "Couldn’t move the chat" },
  })
}
