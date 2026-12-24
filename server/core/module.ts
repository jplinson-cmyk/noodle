import type { AnyTRPCRouter } from '@trpc/server'
import type { FastifyInstance } from 'fastify'
import type { Start } from '../../shared/start.ts'
import type { DB } from '../db/client.ts'
import type { Answer } from '../rights/answer.ts'
import type { CourseRow } from '../rights/facts.ts'
import type { Activity, ActivityType, Course } from './activities.ts'
import type { Context, PersonContext } from './context.ts'
import type { Job } from './jobs.ts'
import type { NoticeType } from './notify.ts'

export type Item = {
  label: string
  /** '/courses/:course/groups': the menus of a course fill in the number. */
  url: string
  order: number
  /** More addresses that belong to it, so it stays marked there: ['/courses/:course/groupings']. */
  also?: string[]
}

/** A page of Site administration. Only administrators see it, unless `can` says who does. */
export type AdminItem = Item & { tab: AdminTab; group: string; can?: (ctx: PersonContext) => Answer | Promise<Answer> }
export type AdminTab = 'General' | 'Users' | 'Courses' | 'Grades' | 'Plugins' | 'Appearance' | 'Server' | 'Reports'
/** more: under "More", not in the row itself. */
export type CourseItem = Item & { more?: boolean; can: (ctx: PersonContext, course: CourseRow) => Promise<Answer> }
export type CourseReportItem = Item & { can: (ctx: PersonContext, course: CourseRow) => Promise<Answer> }

/** A block people can put on their Dashboard. The browser draws it under the same key. */
export type Block = { key: string; label: string }

/** table => [table its rows hang on, column], parents first. Null for the courses themselves. */
export type CourseTables = Partial<Record<keyof DB, [parent: keyof DB, column: string] | null>>

/** One line on the page "Reset course". What an activity type deletes is its own reset(). */
export type Reset = { key: string; label: string; run: (ctx: Context, course: Course) => Promise<void> }

/** The page where somebody has to do something first. proof: they still have to show who they are, so the site shows nothing of theirs. */
export type Step = { url: string; proof?: boolean }

/** What happened in one part of the program and matters in another. Inside the transaction of the change. */
export type Events = {
  /** Before the group is deleted: let go of it here, or it cannot go. */
  'group.deleting': { groupId: number; courseId: number }
  'activity.completed': { activity: Pick<Activity, 'id' | 'course_id'>; userIds: number[] }
  'enrolment.started': { courseId: number; userIds: number[] }
  'enrolment.completed': { courseId: number; userIds: number[] }
  'enrolment.ended': { courseId: number; userIds: number[] }
  'person.loggedIn': { userId: number }
  /** The course got other settings. */
  'course.changed': { courseId: number }
}

export type Module = {
  name: string
  /** The API of the module: trpc.{name}.{procedure} in the browser. */
  router?: AnyTRPCRouter
  activityTypes?: ActivityType[]
  /** Addresses that are not part of the API: downloads, feeds, LTI. See core/http.ts. */
  http?: (app: FastifyInstance) => void
  jobs?: Job[]
  notices?: NoticeType[]
  /** person: the menu under the name of the person. Below 100 above the line, from 100 on below it. */
  menus?: { person?: Item[]; admin?: AdminItem[]; course?: CourseItem[]; courseReports?: CourseReportItem[] }
  blocks?: Block[]
  /** For backups: what belongs to a course, and what its people did there. */
  contentTables?: CourseTables
  peopleTables?: CourseTables
  /** What the site knows about one person, for "Your data". */
  ownData?: (ctx: Context, userId: number) => Promise<Record<string, unknown>>
  /** Somebody's account is erased: take their traces out of this module. */
  erase?: (ctx: Context, userId: number) => Promise<void>
  resets?: Reset[]
  /** What this person has to do before the site is open to them. Asked in every request, so ask little. */
  nextStep?: (ctx: PersonContext) => Promise<Step | null>
  /** What only this module knows about the frame of every page. Visitors see it, too. */
  start?: (ctx: Context) => Promise<Partial<Pick<Start['site'], 'hasPolicies' | 'theme'>>>
  on?: { [Name in keyof Events]?: (ctx: Context, event: Events[Name]) => Promise<void> }
}

export const defineModule = <const Given extends Module>(module: Given): Given => module

let installed: Module[] = []

/** server/modules/index.ts calls it with everything the program has, and once more with the plugins that are on. */
export function install(modules: Module[]): void {
  const twice = modules.find((one, index) => modules.findIndex((other) => other.name === one.name) !== index)
  if (twice) throw new Error(`There are two modules with the name ${twice.name}.`)
  installed = modules
}

export const modules = (): readonly Module[] => installed

/** One part of every module, in one list: all('notices'). */
export function all<Key extends 'activityTypes' | 'jobs' | 'notices' | 'blocks' | 'resets'>(key: Key): NonNullable<Module[Key]>[number][] {
  return installed.flatMap((module) => (module[key] ?? []) as NonNullable<Module[Key]>[number][])
}

/** Tells every module that listens. If one of them fails, the whole change is taken back. */
export async function emit<Name extends keyof Events>(ctx: Context, name: Name, event: Events[Name]): Promise<void> {
  for (const module of installed) await module.on?.[name]?.(ctx, event)
}
