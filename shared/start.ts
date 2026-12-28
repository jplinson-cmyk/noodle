/** What the frame of every page is drawn from. The core answers it: trpc.core.start, trpc.core.course and trpc.core.activity. */

export type MenuItem = {
  label: string
  /** A page of this site, with its numbers filled in: '/courses/4/groups'. */
  url: string
  order: number
  /** More addresses that belong to it. */
  also?: string[]
  /** Sits under "More". */
  more?: boolean
}

/** Nobody has to be logged in for it, so there is nothing in it that a visitor may not know. */
export type Start = {
  site: {
    name: string
    shortName: string | null
    /** The zone of the site, for visitors. */
    zone: string
    logo: string | null
    logoCompact: string | null
    favicon: string | null
    loginBackground: string | null
    /** Markdown, on the pages around logging in. */
    welcome: string | null
    summary: string | null
    supportEmail: string | null
    /** There is a policy that this person may read. */
    hasPolicies: boolean
    registrationOpen: boolean
    myCourses: boolean
    colourModes: boolean
    brand: string | null
    theme: { light: Record<string, string>; dark: Record<string, string>; choices: Record<string, string> } | null
    /** The links an administrator added to the top bar. */
    menu: { label: string; url: string; new_tab: boolean }[]
    /** at: announced, as an ISO time, while that is still to come. on: only administrators can use the site now. */
    maintenance: { at: string | null; on: boolean; message: string }
    maxUploadMb: number
    /** Where people arrive after they log in: the setting "Start page". */
    home: string
  }
  person: {
    id: number
    name: string
    email: string
    picture: string | null
    /** The zone their times are shown in. */
    zone: string
    clock: '12' | '24'
    isAdmin: boolean
    managesSite: boolean
    verified: boolean
    /** What they have to do first, such as '/policies/agree', or null. */
    next: string | null
    /** They still have to show who they are (a new password, two steps), so the site shows nothing of theirs. */
    mustProve: boolean
  } | null
  personMenu: MenuItem[]
}

/** What stands around the pages of one course. */
export type CourseStart = {
  id: number
  title: string
  code: string
  /** May change the course: shows the Edit mode switch on its pages. */
  canEdit: boolean
  menu: MenuItem[]
}

/** What stands above every page of one activity. */
export type ActivityStart = {
  id: number
  title: string
  /** False: students do not see it, or not what it sits in. */
  isVisible: boolean
  /** missing: its add-on is turned off or gone, so there is nothing to show. */
  type: { key: string; label: string; icon: string; category: string; missing: boolean }
  course: { id: number; code: string }
  section: { id: number; title: string }
  /** Teachers and assistants. */
  isStaff: boolean
  canEdit: boolean
  /** The activity, its settings and the pages of its type. Empty for students. */
  tabs: { label: string; url: string; also?: string[] }[]
}
