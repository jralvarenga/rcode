import { type UseMutationResult, useMutation } from "@tanstack/react-query"

import {
  createGuestShare,
  dismissGuestMessage,
  sendGuestMessage,
  shareOf,
  stopGuestShare,
  useGuestShares,
} from "@/lib/guests/shares"
import type { GuestLink, SharedChat } from "@/models/guest"

/** A chat's guest link, when it has one. */
export function useChatShare(chatId: string): SharedChat | undefined {
  return useGuestShares(({ shares }) => shareOf(shares, chatId))
}

/** Makes a chat's guest link, which ends the one it had. */
export function useCreateShare(): UseMutationResult<
  GuestLink,
  Error,
  { chatId: string; title: string }
> {
  return useMutation({
    mutationFn: ({ chatId, title }) => createGuestShare(chatId, title),
    meta: { errorTitle: "Couldn’t make a guest link" },
  })
}

/** Ends a chat's guest link. */
export function useStopShare(): UseMutationResult<void, Error, string> {
  return useMutation({
    mutationFn: (chatId: string) => stopGuestShare(chatId),
    meta: { errorTitle: "Couldn’t stop sharing" },
  })
}

type Answer = { shareId: string; messageId: string; isSent: boolean }

/** Sends a guest's message to the agent, or drops it. */
export function useAnswerGuest(): UseMutationResult<void, Error, Answer> {
  return useMutation({
    mutationFn: ({ shareId, messageId, isSent }: Answer) =>
      isSent
        ? sendGuestMessage(shareId, messageId)
        : dismissGuestMessage(shareId, messageId),
    meta: { errorTitle: "Couldn’t answer the guest" },
  })
}
