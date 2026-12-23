import { cn } from "@repo/ui/lib/utils"
import { useState } from "react"

import { ContributionHeatmap } from "@/components/home/contribution-heatmap"
import { HomeChatList } from "@/components/home/home-chat-list"
import { HomeComposer } from "@/components/home/home-composer"
import { HomeHeader } from "@/components/home/home-header"
import { HomeEnter } from "@/components/home/home-motion"
import { HomePullRequests } from "@/components/home/home-pull-requests"
import { HomeUsage } from "@/components/home/home-usage"
import { useActiveChats } from "@/hooks/home/use-active-chats"

/**
 * Home: what needs the person, what the agents are doing, what's left of
 * their plans and what shipped, over a composer that opens a new chat. Its
 * parts come in one after another as it opens, reserving room for the
 * content they expect.
 */
export function HomePage() {
  const { working, waiting } = useActiveChats()
  const [isLeaving, setLeaving] = useState(false)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
        <div
          className={cn(
            "@container mx-auto flex w-full max-w-[920px] flex-col gap-12 px-8 pt-10 pb-10 transition-[opacity,translate,filter] duration-150 ease-out motion-reduce:transition-none",
            isLeaving && "-translate-y-2 opacity-0 blur-[2px]"
          )}
        >
          <HomeEnter index={0}>
            <HomeHeader waiting={waiting.length} working={working.length} />
          </HomeEnter>
          <div className="grid items-start gap-x-12 gap-y-12 @[720px]:grid-cols-[minmax(0,1fr)_16rem]">
            <HomeEnter index={1}>
              <HomeChatList waiting={waiting} working={working} />
            </HomeEnter>
            <HomeEnter index={2}>
              <HomeUsage />
            </HomeEnter>
          </div>
          <HomeEnter index={3}>
            <ContributionHeatmap />
          </HomeEnter>
          <HomeEnter index={4}>
            <HomePullRequests />
          </HomeEnter>
        </div>
      </div>
      <HomeComposer onLeave={() => setLeaving(true)} />
    </div>
  )
}
