import type { Context } from '../core/context.ts'
import { type Answer, yesIf } from './answer.ts'
import { isAdmin, managesSite } from './roles.ts'

/** The settings of the site, add-ons, themes and the health page. */
export const manageSettings = async (ctx: Context): Promise<Answer> => yesIf(isAdmin(ctx.user))
export const viewAuditLog = manageSettings
/** Courses, categories, people and reports of the whole site: administrators and managers. */
export const manage = async (ctx: Context): Promise<Answer> => yesIf(managesSite(ctx.user))
