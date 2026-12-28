import { z } from 'zod'
import { logFilters } from '../../../shared/site.ts'
import { missing } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, isYes, site } from '../../rights/index.ts'
import { switchType, typeList } from './activity-types.ts'
import { securityChecks } from './checks.ts'
import { hub, notices } from './hub.ts'
import { eventNames, logPage } from './logs.ts'
import { mailFacts, testMail } from './mail.ts'
import { removePicture, saveSettings, settingChanges, settingsForm } from './settings.ts'
import { runTask, taskList } from './tasks.ts'

const name = z.string().max(150)
const page = z.number().int().min(1).max(1_000_000).default(1)

/** Settings, plugins and the server. */
const admin = person.use(async ({ ctx, next }) => {
  allow(await site.manageSettings(ctx))
  return next()
})
/** The logs. */
const auditor = person.use(async ({ ctx, next }) => {
  allow(await site.viewAuditLog(ctx))
  return next()
})

export const siteRouter = router({
  /** Somebody who does not manage the site does not learn that it is there. */
  hub: person.query(async ({ ctx }) => (isYes(await site.manage(ctx)) ? hub(ctx) : missing())),
  notices: admin.query(({ ctx }) => notices(ctx)),

  settings: admin.input(z.object({ page: name })).query(({ ctx, input }) => settingsForm(ctx, input.page)),
  saveSettings: admin.input(z.object({ page: name, values: z.record(z.string().max(100), z.unknown()) })).mutation(({ ctx, input }) => saveSettings(ctx, input.page, input.values)),
  removePicture: admin.input(z.object({ key: name })).mutation(({ ctx, input }) => removePicture(ctx, input.key)),

  activityTypes: admin.query(({ ctx }) => typeList(ctx)),
  switchType: admin.input(z.object({ key: name, on: z.boolean() })).mutation(({ ctx, input }) => switchType(ctx, input.key, input.on)),

  checks: admin.query(({ ctx }) => securityChecks(ctx)),
  logs: auditor.input(logFilters.extend({ page })).query(({ ctx, input: { page, ...filters } }) => logPage(ctx, filters, page)),
  eventNames: auditor.query(({ ctx }) => eventNames(ctx)),
  changes: auditor.input(z.object({ page })).query(({ ctx, input }) => settingChanges(ctx, input.page)),

  mail: admin.query(({ ctx }) => mailFacts(ctx)),
  testMail: admin.mutation(({ ctx }) => testMail(ctx)),
  tasks: admin.query(({ ctx }) => taskList(ctx)),
  runTask: admin.input(z.object({ name })).mutation(({ ctx, input }) => runTask(ctx, input.name)),
})
