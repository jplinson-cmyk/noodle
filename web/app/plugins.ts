import type { TRPCClient } from '@trpc/client'
import type { AnyTRPCRouter, inferRouterOutputs } from '@trpc/server'
import type { TRPCOptionsProxy } from '@trpc/tanstack-react-query'
import { modules } from '../modules/index.ts'
import { api, trpc } from './api.ts'
import type { Screens } from './module.ts'

/**
 * The API of a plugin, which the program itself does not know: const { trpc } = apiOf<Api>('checklist'), with type Api = typeof checklistRouter
 * from its server/router.ts. Then trpc.show.queryOptions({ activityId }).
 */
export const apiOf = <Api extends AnyTRPCRouter>(id: string) => ({ trpc: (trpc as never)[id], api: (api as never)[id] }) as { trpc: TRPCOptionsProxy<Api>; api: TRPCClient<Api> }
/** What the procedures of a plugin answer: AnswerOf<Api>['show'] */
export type AnswerOf<Api extends AnyTRPCRouter> = inferRouterOutputs<Api>

let added: Promise<true> | undefined

/** Puts the screens of the plugins that are on beside those of the program. Once, before the first page is drawn. */
export const addPlugins = (): Promise<true> =>
  (added ??= add().catch((error) => {
    added = undefined
    throw error
  }))

async function add(): Promise<true> {
  const list = await api.addons.screens.query()
  if (list.length === 0) return true
  // Only a site with plugins needs this file. What stands in it is what a plugin finds under the name noodle.
  const { shared } = await import('./for-plugins.ts')
  Object.assign(globalThis, { noodle: shared })
  const found = await Promise.all(
    list.map(async ({ id, url }) => {
      try {
        return ownOf(id, ((await import(/* @vite-ignore */ url)) as { default: Screens }).default)
      } catch (error) {
        // The site goes on without it, and its activities say that they are not available.
        console.error(`The screens of the plugin ${id} cannot be used.`, error)
        return []
      }
    }),
  )
  modules.push(...found.flat())
  return true
}

/** A plugin has its pages under its own name, and never takes the place of a page of the program. */
const ownOf = (id: string, { routes, ...rest }: Screens): Screens => ({ ...rest, routes: routes.filter((route) => route.path.startsWith(`/addons/${id}/`)) })
