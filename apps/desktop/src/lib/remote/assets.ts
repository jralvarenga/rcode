import { z } from "zod"

import { useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { requireCheckout } from "@/lib/remote/folders"
import { parsePayload } from "@/lib/remote/payload"
import { RpcFailure } from "@/lib/remote/rpc"
import { findUpload } from "@/lib/remote/uploads"
import { allChats } from "@/lib/remote/world"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatAttachment } from "@/models/chat"

/**
 * Images T3 Code's apps show, through addresses that only work for the
 * connection that asked, for a few minutes. Rust checks that each is a raster
 * image inside the folders named here, and serves it.
 */

const text = z.string().trim().min(1).max(4096)

const resourceSchema = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("workspace-file"), threadId: text, path: text }),
  z.object({ _tag: z.literal("media-file"), threadId: text, path: text }),
  z.object({ _tag: z.literal("draft-workspace-file"), cwd: text, path: text }),
  z.object({ _tag: z.literal("attachment"), attachmentId: text }),
])

const inputSchema = z.object({
  resource: z.looseObject({ _tag: z.string() }),
})

/** Where Rust finds the file, as `AssetSource` in assets.rs. */
export type AssetSource =
  | { kind: "attachment"; chatId: string; saved: string }
  | {
      kind: "reply"
      chatId: string
      folder: string | null
      otherFolders: string[]
      path: string
      readsIgnored: boolean
    }
  | { kind: "workspace"; folder: string; path: string; readsIgnored: boolean }

const assetUrlSchema = z.object({
  relativeUrl: z.string().min(1),
  expiresAt: z.number(),
  name: z.string(),
})

type Asked = {
  /** The connection the address is for. */
  connection: number
  /** Whether files git ignores may be shown, as with reading them. */
  canReadIgnored: boolean
}

/** Answers `assets.createUrl`. */
export async function createAssetUrl(
  payload: unknown,
  { connection, canReadIgnored }: Asked
): Promise<Record<string, unknown>> {
  const input = parsePayload(inputSchema, payload)
  if (!input.success) {
    throw new RpcFailure({
      _tag: "EnvironmentAuthorizationError",
      message: "rcode can’t read this request. Update rcode or the app.",
      requiredScope: "orchestration:read",
    })
  }
  const asked = input.data.resource
  const source = await findSource(asked, canReadIgnored)
  try {
    const { relativeUrl, expiresAt } = await callDesktop(
      "remote_asset",
      { connection, source },
      assetUrlSchema
    )
    return { relativeUrl, expiresAt }
  } catch (error) {
    throw notFound(asked, error)
  }
}

/** Finds where a resource an app named is, or says it isn't one to show. */
export async function findSource(
  asked: { _tag: string },
  canReadIgnored: boolean
): Promise<AssetSource> {
  const resource = resourceSchema.safeParse(asked)
  // Tool output has no images in rcode, and the rest isn't a file of a chat.
  if (!resource.success) {
    throw new RpcFailure({
      _tag: "AssetPreviewTypeValidationError",
      resource: asked,
      message: "rcode can’t show this.",
    })
  }
  const found = resource.data
  switch (found._tag) {
    case "attachment": {
      const attachment = findAttachment(found.attachmentId)
      if (!attachment?.saved) {
        throw new RpcFailure({
          _tag: "AssetAttachmentNotFoundError",
          resource: asked,
          message: "This file isn’t on this computer anymore.",
        })
      }
      return {
        kind: "attachment",
        chatId: attachment.chatId,
        saved: attachment.saved,
      }
    }
    case "workspace-file":
    case "media-file": {
      const chat = allChats().find(({ id }) => id === found.threadId)
      if (!chat) throw notFound(asked, "This chat doesn’t exist anymore.")
      const { projects } = useProjectStore.getState()
      return {
        kind: "reply",
        chatId: chat.id,
        folder: workFolder(chat) ?? null,
        otherFolders: otherFolders(projects, chat.folder),
        path: found.path,
        readsIgnored: canReadIgnored,
      }
    }
    case "draft-workspace-file": {
      const folder = await requireCheckout(found.cwd).catch((error) => {
        throw notFound(asked, error)
      })
      return {
        kind: "workspace",
        folder,
        path: found.path,
        readsIgnored: canReadIgnored,
      }
    }
  }
}

/** A file of a message, or one a device sent ahead of its message. */
function findAttachment(id: string): ChatAttachment | undefined {
  const upload = findUpload(id)
  if (upload) return upload
  for (const chat of Object.values(useChatStore.getState().chats)) {
    const prompts = [...chat.turns.map(({ prompt }) => prompt), ...chat.queue]
    for (const prompt of prompts) {
      const found = prompt?.attachments.find(
        (attachment) => attachment.id === id
      )
      if (found) return found
    }
  }
  return undefined
}

function notFound(resource: { _tag: string }, error: unknown): RpcFailure {
  if (error instanceof RpcFailure) return error
  return new RpcFailure({
    _tag:
      resource._tag === "attachment"
        ? "AssetAttachmentNotFoundError"
        : "AssetWorkspaceAssetNotFoundError",
    resource,
    message:
      error instanceof Error ? error.message : String(error || "Not found."),
  })
}
