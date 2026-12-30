import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@repo/ui/components/context-menu"
import {
  AppWindow,
  Archive,
  ArchiveRestore,
  CircleCheck,
  CircleDot,
  Copy,
  ExternalLink,
  FolderInput,
  GitPullRequest,
  Monitor,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  Undo2,
  Users,
} from "lucide-react"
import { GroupMenu } from "@/components/sidebar/group-menu"
import { SnoozeMenu } from "@/components/sidebar/snooze-menu"
import { openLinkDialog } from "@/lib/chat/link-dialog"
import { openLinkIssueDialog } from "@/lib/chat/link-issue-dialog"
import { isPartOfAnother, isSettled } from "@/lib/chat/list"
import { openMoveProjectDialog } from "@/lib/chat/move-dialog"
import { pinChat, unarchiveChat, unsettleChat } from "@/lib/chat/organize"
import { popOutChat } from "@/lib/chat-windows/store"
import { chatWindowsSupported } from "@/lib/chat-windows/windows"
import { openMoveDialog } from "@/lib/computers/move-dialog"
import { openShareDialog } from "@/lib/guests/dialog"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  /** The chats shown under it in its list. */
  below: readonly ListedChat[]
  onRename: () => void
  /** Opens it in a new tab, without leaving the current one. */
  onOpenInTab: () => void
  onArchive: (ids: readonly string[]) => void
  onSettle: () => void
  onDelete: () => void
}

function copy(text: string): void {
  navigator.clipboard.writeText(text).catch(() => undefined)
}

/**
 * What a right-click on a chat offers. A draft can only be opened in a new
 * tab, copied or deleted.
 */
export function ChatMenu({
  chat,
  below,
  onRename,
  onOpenInTab,
  onArchive,
  onSettle,
  onDelete,
}: Props) {
  const { id, title, folder, isPinned, isUnsent, archivedAt } = chat
  const isDone = isSettled(chat)
  const place = workFolder(chat)
  // Archiving many at once never stops an agent, and drafts have no archive.
  const quiet = below.filter((other) => !other.activity && !other.isUnsent)

  return (
    <ContextMenuContent className="min-w-52" finalFocus="none">
      <ContextMenuItem onSelect={onOpenInTab}>
        <ExternalLink />
        Open in new tab
      </ContextMenuItem>
      {chatWindowsSupported && !isUnsent && (
        <ContextMenuItem onSelect={() => popOutChat(id)}>
          <AppWindow />
          Open in new window
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      {!isUnsent && (
        <>
          {!archivedAt && !isDone && (
            <ContextMenuItem onSelect={() => pinChat(id, !isPinned)}>
              {isPinned ? <PinOff /> : <Pin />}
              {isPinned ? "Unpin" : "Pin"}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={onRename}>
            <Pencil />
            Rename
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => openLinkDialog({ id, folder })}>
            <GitPullRequest />
            Link pull request…
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => openLinkIssueDialog(id)}>
            <CircleDot />
            Link issue…
          </ContextMenuItem>
          {!archivedAt && !isPartOfAnother(chat) && (
            <>
              <GroupMenu chat={chat} />
              <ContextMenuItem onSelect={() => openMoveProjectDialog(id)}>
                <FolderInput />
                Move to project…
              </ContextMenuItem>
            </>
          )}
          {!archivedAt && (
            <ContextMenuItem onSelect={() => openMoveDialog(chat)}>
              <Monitor />
              Continue on another computer…
            </ContextMenuItem>
          )}
          {!archivedAt && (
            <ContextMenuItem onSelect={() => openShareDialog(chat)}>
              <Users />
              Share with guest…
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Copy />
          Copy
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem onSelect={() => copy(title)}>Title</ContextMenuItem>
          {place && (
            <ContextMenuItem onSelect={() => copy(place)}>
              Folder path
            </ContextMenuItem>
          )}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      {archivedAt && (
        <>
          <ContextMenuItem onSelect={() => unarchiveChat(id)}>
            <ArchiveRestore />
            Restore
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}
      {!isUnsent && !archivedAt && (
        <>
          <SnoozeMenu chat={chat} />
          {isDone ? (
            <ContextMenuItem onSelect={() => unsettleChat(id)}>
              <Undo2 />
              Un-settle
            </ContextMenuItem>
          ) : (
            <ContextMenuItem disabled={!!chat.activity} onSelect={onSettle}>
              <CircleCheck />
              Settle
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => onArchive([id])}>
            <Archive />
            {chat.activity ? "Stop and archive" : "Archive"}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!quiet.length}
            onSelect={() => onArchive(quiet.map((other) => other.id))}
          >
            <Archive />
            Archive all below
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuItem onSelect={onDelete} variant="destructive">
        <Trash2 />
        Delete…
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
