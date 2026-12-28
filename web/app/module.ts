import { type ComponentType, lazy, type ReactNode } from 'react'
import type { BoundForm } from '../ui/form.tsx'
import type { Answer } from './api.ts'

type Load<Props> = () => Promise<{ default: ComponentType<Props> }>

export type Route = {
  /** The same address as in Noodle 1: '/courses/:course/participants'. */
  path: string
  /** Loaded when somebody goes there: () => import('./participants.tsx') */
  page: Load<object>
  /** page: top bar and a column. wide: the column takes the whole width. login: the site on the left, a form on the right. bare: nothing around it, for printing. */
  frame?: 'page' | 'wide' | 'login' | 'bare'
  /** person: logged in (the rule). guest: only without log in. everyone: both. This is comfort, the server decides. */
  who?: 'person' | 'guest' | 'everyone'
}

/** What the browser needs for a kind of activity. The key is that of its defineActivityType on the server. */
export type ActivityScreens = {
  /** The activity itself. The page of the content module draws title, tabs, dates and completion around it. */
  page: Load<{ activityId: number; courseId: number }>
  /** The type's own fields in the settings form. They stand under `settings` in the form's values. */
  settings?: Load<{ form: BoundForm; courseId: number; activityId: number | null }>
  /** Printed on the course page itself, for types with showsInline. */
  inline?: Load<{ activityId: number; courseId: number }>
}

/** A block of the Dashboard. It draws a <Block> itself. config is what the person filled in. */
export type BlockScreen = Load<{ config: Record<string, unknown> }>

/** Places in the frame that belong to one module. */
type Places = {
  /** The course index in the left drawer (content). */
  courseIndex?: Load<{ courseId: number; activityId?: number | null }>
  /** Above every page of a course: the role somebody tries out, or that they read as a guest (people). */
  courseNotice?: Load<{ courseId: number }>
  /** <MenuItem>s in the menu of the person while they are in a course: "Switch role to..." (people). */
  courseRole?: Load<{ courseId: number }>
  /** Buttons in the top bar with their number of unread things (messages). Use <TopBarButton>. */
  bell?: Load<object>
  messages?: Load<object>
  /** Around the sections of a course, where the course page only lists them. It draws them its own way, or shows its children. */
  sectionList?: Load<{ courseId: number; sections: Answer['content']['course']['sections']; children: ReactNode }>
}

export type Screens = {
  routes: Route[]
  activities?: Record<string, ActivityScreens>
  blocks?: Record<string, BlockScreen>
  places?: Places
}

export const defineScreens = (screens: Screens): Screens => screens

const loaded = new Map<unknown, ComponentType<never>>()

/** The screen of a place, from the module that has it. */
export const placed = <Name extends keyof Places>(modules: Screens[], name: Name): Places[Name] => modules.find((module) => module.places?.[name])?.places?.[name]

/** React.lazy makes a new component on every call, which would throw away what a page holds. So each is made once. */
export function lazily<Props extends object>(load: Load<Props>): ComponentType<Props> {
  let component = loaded.get(load) as ComponentType<Props> | undefined
  if (!component) {
    component = lazy(load) as unknown as ComponentType<Props>
    loaded.set(load, component as ComponentType<never>)
  }
  return component
}
