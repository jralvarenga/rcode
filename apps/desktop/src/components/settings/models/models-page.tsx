import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Search } from "lucide-react"
import { useId, useMemo, useState } from "react"

import { DefaultModel } from "@/components/settings/models/default-model"
import { ModelRow } from "@/components/settings/models/model-row"
import { ProviderModels } from "@/components/settings/models/provider-models"
import {
  findAvailableModel,
  newChatModelChoice,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { matchesModel } from "@/lib/chat/model-search"
import { resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import type { ChatModel } from "@/models/chat"

/**
 * The model and reasoning new chats start with, the starred models, and every
 * model the connected CLIs offer, by provider.
 */
export function ModelsPage() {
  const id = useId()
  const [query, setQuery] = useState("")
  const agents = useAgentModels()
  const choice = usePreferences((state) => state.newChatDefault)
  const setDefault = usePreferences((state) => state.setNewChatDefault)
  const favorites = usePreferences((state) => state.favoriteModels)
  const toggleFavorite = usePreferences((state) => state.toggleFavoriteModel)
  const lastModel = usePreferences((state) => state.model)
  const lastEffort = usePreferences((state) => state.effort)
  const access = usePreferences((state) => state.access)
  const setAccess = usePreferences((state) => state.setAccess)

  const available = choice && findAvailableModel(agents, choice.model)
  // Without a default, show what a new chat would start with now.
  const current = choice
    ? { model: available ?? choice.model, effort: choice.effort }
    : newChatModelChoice(agents, undefined, {
        model: lastModel,
        effort: lastEffort,
      })
  const model = current.model
  const effort = model && resolveEffort(model, current.effort)
  const favoriteIds = new Set(favorites.map(({ id }) => id))

  const starred = useMemo(() => {
    return favorites.map((favorite) => {
      const provider = agents.find(({ id }) => id === favorite.agent)
      const live = provider?.models.find(({ id }) => id === favorite.id)
      return {
        model: live ?? favorite,
        // Until its provider lists it again, it can't be the default.
        isUnavailable: !live,
      }
    })
  }, [agents, favorites])

  /** Lists a model with its star and default controls. */
  function renderModel(
    item: ChatModel,
    { showsProvider = false, isUnavailable = false } = {}
  ) {
    return (
      <ModelRow
        isDefault={Boolean(choice) && item.id === model?.id}
        isStarred={favoriteIds.has(item.id)}
        isUnavailable={isUnavailable}
        key={item.id}
        model={item}
        onMakeDefault={() => setDefault({ model: item })}
        onStar={() => toggleFavorite(item)}
        showsProvider={showsProvider}
      />
    )
  }

  const groups = agents
    .map((agent) => ({
      agent,
      models: agent.models.filter((item) => matchesModel(item, query)),
    }))
    .filter(
      ({ agent, models }) =>
        !query.trim() || (agent.state === "ready" && models.length > 0)
    )

  return (
    <div className="flex max-w-2xl flex-col gap-10">
      <section className="flex flex-col gap-3">
        <h3 className="text-base font-medium">New chat default</h3>
        <DefaultModel
          access={access}
          agents={agents}
          effort={effort}
          isSet={Boolean(choice)}
          isUnavailable={Boolean(choice && !available)}
          model={model}
          onChange={(next, nextEffort) =>
            setDefault({ model: next, effort: nextEffort })
          }
          onAccessChange={setAccess}
          onUseLast={() => setDefault(undefined)}
        />
      </section>

      <section
        aria-labelledby={`${id}-starred`}
        className="flex flex-col gap-3"
      >
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium" id={`${id}-starred`}>
            Starred
          </h3>
          <p className="text-muted-foreground">
            The models you keep at hand. The model picker shows them behind its
            star.
          </p>
        </header>
        {starred.length > 0 ? (
          <ul className="flex flex-col">
            {starred.map(({ model: item, isUnavailable }) =>
              renderModel(item, { showsProvider: true, isUnavailable })
            )}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Star a model below to keep it here.
          </p>
        )}
      </section>

      <section
        aria-labelledby={`${id}-available`}
        className="flex flex-col gap-3"
      >
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium" id={`${id}-available`}>
            Available models
          </h3>
          <p className="text-muted-foreground">
            What each connected CLI offers right now.
          </p>
        </header>
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search models"
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search models"
            value={query}
          />
        </InputGroup>
        {groups.length > 0 ? (
          <div className="flex flex-col gap-1">
            {groups.map(({ agent, models }) => (
              <ProviderModels
                agent={agent}
                isSearching={Boolean(query.trim())}
                key={agent.id}
                models={models}
                renderModel={(item) => renderModel(item)}
              />
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No models match.
          </p>
        )}
      </section>
    </div>
  )
}
