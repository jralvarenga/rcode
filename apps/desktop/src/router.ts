import { createRouter } from "@tanstack/react-router"

import { RouteError } from "@/components/route-error"
import { RouteNotFound } from "@/components/route-not-found"
import { routeTree } from "@/routeTree.gen"

/** The app's router. Routes live in `src/routes`, one file each. */
export const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteError,
  defaultNotFoundComponent: RouteNotFound,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
