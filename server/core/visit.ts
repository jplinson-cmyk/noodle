import { TRPCError } from '@trpc/server'
import type { Context, PersonContext } from './context.ts'
import { refuse } from './errors.ts'
import { modules, type Step } from './module.ts'
import { settings } from './settings.ts'

/** The announced start of maintenance while it is still to come. With the mode off the site never closes, so there is nothing to announce. */
export async function maintenanceAt(ctx: Context): Promise<Date | null> {
  const at = (await settings.get(ctx, 'maintenance_mode')) ? await settings.get(ctx, 'maintenance_announce_at') : null
  return at && new Date(at).getTime() > Date.now() ? new Date(at) : null
}

export const isClosed = async (ctx: Context): Promise<boolean> => (await settings.get(ctx, 'maintenance_mode')) && (await maintenanceAt(ctx)) === null

/** What everyone else reads meanwhile, with Markdown. */
export const closedText = async (ctx: Context): Promise<string> => (await settings.get(ctx, 'maintenance_message')) ?? 'The site is being updated. Please come back soon.'

/** 503 for everyone but administrators during maintenance. */
export async function demandOpenSite(ctx: Context): Promise<void> {
  if (ctx.user?.site_role !== 'admin' && (await isClosed(ctx))) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: await closedText(ctx) })
}

export function demandPerson(ctx: Context): asserts ctx is PersonContext {
  if (!ctx.user || !ctx.session) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Log in first.' })
}

/** What somebody has to do before the site is open to them, or null. The modules know: see nextStep in module.ts. */
export async function nextStep(ctx: PersonContext): Promise<Step | null> {
  let first: Step | null = null
  for (const module of modules()) {
    const step = await module.nextStep?.(ctx)
    if (step?.proof) return step
    first ??= step ?? null
  }
  return first
}

const unfinished = 'Finish setting up your account first.'

export async function demandReady(ctx: PersonContext): Promise<void> {
  if (await nextStep(ctx)) refuse(unfinished)
}

/** Before showing anything of a person whose account is not ready: they must have proved at least that it is them. */
export async function demandProof(ctx: PersonContext): Promise<void> {
  if ((await nextStep(ctx))?.proof) refuse(unfinished)
}
