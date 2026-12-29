import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/ui/components/tabs"
import { useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { OneTimeCode } from "@/components/settings/accounts/one-time-code"
import { CopyField } from "@/components/settings/outside/copy-field"
import { LevelPicker } from "@/components/settings/outside/level-picker"
import { useOutsideCode } from "@/hooks/outside/use-outside"
import { useHasPassed } from "@/hooks/remote/use-has-passed"
import type { OutsideLevel, OutsideStatus } from "@/models/outside"

interface Props {
  status: OutsideStatus
}

/** How to add rcode to each kind of app, with its own address filled in. */
export function SetupSteps({ status }: Props) {
  const { url, tunnelUrl } = status
  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-base font-medium">Connect an app</h3>
      <Tabs className="gap-5" defaultValue="claude">
        <TabsList>
          <TabsTrigger className="px-3" value="claude">
            <AgentIcon agent="claude" />
            Claude Code
          </TabsTrigger>
          <TabsTrigger className="px-3" value="codex">
            <AgentIcon agent="openai" />
            Codex
          </TabsTrigger>
          <TabsTrigger className="px-3" value="other">
            ChatGPT and others
          </TabsTrigger>
        </TabsList>
        <TabsContent value="claude">
          <Steps>
            <Step text="Add rcode from a terminal">
              <CopyField
                label="Command"
                value={`claude mcp add --transport http rcode ${url}`}
              />
            </Step>
            <Step text="In Claude Code, type /mcp, pick rcode and choose Authenticate" />
            <Step text="Approve it here, at the top of this page" />
          </Steps>
        </TabsContent>
        <TabsContent value="codex">
          <Steps>
            <Step text="Add rcode from a terminal">
              <CopyField
                label="Command"
                value={`codex mcp add rcode --url ${url}`}
              />
            </Step>
            <Step text="Sign in">
              <CopyField label="Command" value="codex mcp login rcode" />
            </Step>
            <Step text="Approve it here, at the top of this page" />
          </Steps>
        </TabsContent>
        <TabsContent value="other">
          <Steps>
            {tunnelUrl ? (
              <Step text="Add a custom connector or MCP server with this address. ChatGPT has them under Settings → Apps → Advanced settings. No client ID is needed.">
                <CopyField label="Address from anywhere" value={tunnelUrl} />
              </Step>
            ) : (
              <Step text="Apps that run in the cloud, like ChatGPT, can’t reach this computer’s own address. Turn on T3 Connect in Remote access to get one they can, or use this one in apps on this computer:">
                <CopyField label="Address" value={url} />
              </Step>
            )}
            <Step text="Sign in when the app asks, then approve it here, at the top of this page" />
          </Steps>
        </TabsContent>
      </Tabs>
      <CodeMaker />
    </section>
  )
}

function Steps({ children }: { children: React.ReactNode }) {
  return (
    <ol className="flex list-none flex-col [counter-reset:step]">{children}</ol>
  )
}

function Step({
  text,
  children,
}: {
  text: string
  children?: React.ReactNode
}) {
  return (
    <li className="relative flex gap-4 pb-6 [counter-increment:step] before:z-1 before:grid before:size-6 before:shrink-0 before:place-items-center before:rounded-full before:bg-muted before:text-xs before:font-medium before:tabular-nums before:content-[counter(step)] after:absolute after:top-7 after:bottom-1 after:left-3 after:w-px after:bg-border last:pb-0 last:after:hidden">
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <p className="text-sm/6">{text}</p>
        {children}
      </div>
    </li>
  )
}

/** A one-time code to approve a sign-in page opened away from this window. */
function CodeMaker() {
  const make = useOutsideCode()
  const [level, setLevel] = useState<OutsideLevel>("ask")
  const made = make.data
  const isExpired = useHasPassed(made?.expiresAt ?? 0)
  const until =
    made &&
    new Date(made.expiresAt).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    })

  return (
    <div className="mt-2 flex flex-col gap-4 border-t pt-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium">Signing in on another device?</p>
          <p className="text-muted-foreground">
            Type a code on its sign-in page instead. It works once.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LevelPicker
            label="What the app may do"
            onChange={setLevel}
            value={level}
          />
          <Button
            disabled={make.isPending}
            onClick={() => make.mutate(level)}
            size="sm"
            variant="outline"
          >
            {make.isPending && <Spinner />}
            {made ? "New code" : "Make a code"}
          </Button>
        </div>
      </div>
      {made && !isExpired && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <OneTimeCode code={made.code} />
          <p className="text-muted-foreground" role="status">
            Works until {until}
          </p>
        </div>
      )}
    </div>
  )
}
