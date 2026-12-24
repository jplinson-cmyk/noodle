import { randomBytes, randomUUID } from 'node:crypto'
import { hashSync } from 'bcryptjs'
import { type Kysely, type Selectable, sql } from 'kysely'
import type { DB } from '../../server/db/types.ts'

/** Tables of the framework of Noodle 1 and of the program itself. No test makes rows in them. */
export const withoutFactory = ['cache', 'cache_locks', 'failed_jobs', 'job_batches', 'jobs', 'migrations', 'password_reset_tokens', 'quiz_questions'] as const

/** One row of settings for each activity. t.make.quiz() makes the activity and this row. */
const settingsOf = {
  assignment: 'assignments',
  book: 'books',
  choice: 'choices',
  database: 'record_sets',
  feedback: 'feedbacks',
  file: 'file_resources',
  folder: 'folders',
  forum: 'forums',
  glossary: 'glossaries',
  lesson: 'lessons',
  link: 'links',
  lti: 'lti_activities',
  page: 'pages',
  quiz: 'quizzes',
  wiki: 'wikis',
  workshop: 'workshops',
} as const satisfies Record<string, keyof DB>

/** t.make.{name} to the table it fills. */
const tableOf = {
  activityCompletion: 'activity_completions',
  activityOutcome: 'activity_outcome',
  assignmentOverride: 'assignment_overrides',
  assignmentParticipant: 'assignment_participants',
  auditEvent: 'audit_events',
  backup: 'backups',
  badge: 'badges',
  badgeAward: 'badge_awards',
  blockedUser: 'blocked_users',
  bookChapter: 'book_chapters',
  calendarEvent: 'calendar_events',
  calendarSubscription: 'calendar_subscriptions',
  category: 'categories',
  choiceAnswer: 'choice_answers',
  choiceOption: 'choice_options',
  cohort: 'cohorts',
  cohortMember: 'cohort_members',
  contact: 'contacts',
  conversation: 'conversations',
  conversationMember: 'conversation_members',
  course: 'courses',
  courseCopy: 'course_copies',
  courseUserFlag: 'course_user_flags',
  dashboardBlock: 'dashboard_blocks',
  dataRequest: 'data_requests',
  discussion: 'discussions',
  discussionStar: 'discussion_stars',
  discussionSubscription: 'discussion_subscriptions',
  enrolment: 'enrolments',
  enrolmentMethod: 'enrolment_methods',
  feedbackAnswer: 'feedback_answers',
  feedbackItem: 'feedback_items',
  feedbackRespondent: 'feedback_respondents',
  feedbackResponse: 'feedback_responses',
  feedbackTemplate: 'feedback_templates',
  file: 'files',
  forumSubscription: 'forum_subscriptions',
  glossaryAlias: 'glossary_aliases',
  glossaryCategory: 'glossary_categories',
  glossaryCategoryEntry: 'glossary_category_entry',
  glossaryComment: 'glossary_comments',
  glossaryEntry: 'glossary_entries',
  grade: 'grades',
  gradeCategory: 'grade_categories',
  gradeItem: 'grade_items',
  gradeLetter: 'grade_letters',
  gradingComment: 'grading_comments',
  gradingCriterion: 'grading_criteria',
  gradingForm: 'grading_forms',
  gradingLevel: 'grading_levels',
  gradingResult: 'grading_results',
  group: 'groups',
  groupMember: 'group_members',
  grouping: 'groupings',
  groupingGroup: 'grouping_groups',
  lessonAnswer: 'lesson_answers',
  lessonAttempt: 'lesson_attempts',
  lessonPage: 'lesson_pages',
  ltiTool: 'lti_tools',
  message: 'messages',
  messageDeletion: 'message_deletions',
  notification: 'notifications',
  outcome: 'outcomes',
  policyAgreement: 'policy_agreements',
  post: 'posts',
  postRating: 'post_ratings',
  postRead: 'post_reads',
  privateFolder: 'private_folders',
  privateFolderFile: 'private_folder_files',
  profileField: 'profile_fields',
  passkey: 'passkeys',
  profileValue: 'profile_values',
  questionCategory: 'question_categories',
  questionTag: 'question_tags',
  questionVersion: 'question_versions',
  quizAnswer: 'quiz_answers',
  quizAttempt: 'quiz_attempts',
  quizFeedbackBand: 'quiz_feedback_bands',
  quizOverride: 'quiz_overrides',
  quizSection: 'quiz_sections',
  quizSlot: 'quiz_slots',
  recentItem: 'recent_items',
  record: 'records',
  recordComment: 'record_comments',
  recordField: 'record_fields',
  recordValue: 'record_values',
  scale: 'scales',
  scheduledRun: 'scheduled_runs',
  section: 'sections',
  session: 'sessions',
  setting: 'settings',
  sitePolicy: 'policies',
  submission: 'submissions',
  submissionComment: 'submission_comments',
  user: 'users',
  userPreference: 'user_preferences',
  wikiComment: 'wiki_comments',
  wikiPage: 'wiki_pages',
  wikiVersion: 'wiki_versions',
  workshopAssessment: 'workshop_assessments',
  workshopCriterion: 'workshop_criteria',
  workshopLevel: 'workshop_levels',
  workshopScore: 'workshop_scores',
  workshopSubmission: 'workshop_submissions',
} as const satisfies Record<string, keyof DB>

type Tables = typeof tableOf
type Settings = typeof settingsOf
type SettingsType = keyof Settings
type Table = Exclude<keyof DB, (typeof withoutFactory)[number]>

export type Row<T extends keyof DB> = Selectable<DB[T]>
/** Any columns of the table; the factory fills the rest. A json column takes the value itself, not text. */
export type Given<T extends keyof DB> = Partial<Row<T>>

/** What a column gets when the test does not say it. A function may look at the columns that are known already. */
type Defaults<T extends keyof DB> = { [C in keyof Row<T>]?: Row<T>[C] | ((own: Given<T>) => Row<T>[C] | Promise<Row<T>[C]>) }

type Person = { id: number }
type Activity = Row<'activities'>
type QuestionKind = keyof typeof questionKinds

export type Make = { [Name in keyof Tables]: (given?: Given<Tables[Name]>) => Promise<Row<Tables[Name]>> } & {
  /** The activity with its row of settings (and its grade item): t.make.quiz({ course_id }, { max_attempts: 2 }). The type 'file' is t.make.fileActivity. */
  [Type in Exclude<SettingsType, 'file'>]: (given?: Given<'activities'>, settings?: Given<Settings[Type]>) => Promise<Activity>
} & {
  fileActivity(given?: Given<'activities'>, settings?: Given<'file_resources'>): Promise<Activity>
  /** An activity of any type, also one that nobody knows. */
  activity(given?: Given<'activities'>): Promise<Activity>
  /** A question with its first version. */
  question(kind?: QuestionKind, version?: Given<'question_versions'>, given?: Given<'questions'>): Promise<Row<'questions'>>
  /** The same, in the question bank of the course and on the last place of the quiz. */
  questionIn(quiz: { id: number }, kind?: QuestionKind, version?: Given<'question_versions'>, slot?: Given<'quiz_slots'>): Promise<Row<'questions'>>
  /** A new person with this role in the course. */
  teacher(course: { id: number }, given?: Given<'users'>): Promise<Row<'users'>>
  assistant(course: { id: number }, given?: Given<'users'>): Promise<Row<'users'>>
  student(course: { id: number }, given?: Given<'users'>): Promise<Row<'users'>>
  administrator(given?: Given<'users'>): Promise<Row<'users'>>
  manager(given?: Given<'users'>): Promise<Row<'users'>>
  /** A group with these people in it. */
  groupOf(course: { id: number }, people: Person[], given?: Given<'groups'>): Promise<Row<'groups'>>
}

const options = (...texts: string[]) => texts.map((text, index) => ({ id: `a${index + 1}`, text }))

export const questionKinds = {
  single_choice: {
    name: 'Closest planet',
    text: 'Which planet is closest to the Sun?',
    general_feedback: 'Mercury orbits nearest to the Sun.',
    content: { options: options('Mercury', 'Venus', 'Mars'), shuffle: true, numbering: 'abc' },
    answer_key: { correct: ['a1'] },
  },
  multiple_choice: {
    name: 'Planets',
    text: 'Which of these are planets?',
    general_feedback: 'The Moon is a satellite of Earth.',
    content: { options: options('Venus', 'Mars', 'The Moon'), shuffle: true, numbering: 'abc' },
    answer_key: { correct: ['a1', 'a2'] },
  },
  true_false: {
    name: 'Earth and Sun',
    text: 'The Earth goes round the Sun.',
    content: {
      options: [
        { id: 'true', text: 'True' },
        { id: 'false', text: 'False' },
      ],
    },
    answer_key: { correct: ['true'], feedback: { true: 'Yes, once a year.', false: 'Think about the year.' } },
  },
  short_answer: { name: 'Capital of France', text: 'What is the capital of France?', content: null, answer_key: { accepted: ['Paris'] } },
  numeric: { name: 'Pi', text: 'What is pi to two decimal places?', content: null, answer_key: { value: 3.14, tolerance: 0.01 } },
  essay: { name: 'Seasons', text: 'Explain why the seasons change.', content: { format: 'editor', lines: 10, required: false }, answer_key: null },
  matching: {
    name: 'Animal sounds',
    text: 'Match each animal with its sound.',
    content: {
      stems: [
        { id: 's1', text: 'Dog' },
        { id: 's2', text: 'Cat' },
      ],
      options: [
        { id: 'o1', text: 'Barks' },
        { id: 'o2', text: 'Meows' },
        { id: 'o3', text: 'Neighs' },
      ],
      shuffle: true,
    },
    answer_key: { pairs: { s1: 'o1', s2: 'o2' } },
  },
  description: { name: 'Read this', text: 'Read the text before you go on.', default_mark: 0, content: null, answer_key: null },
} satisfies Record<string, Given<'question_versions'>>

const people = ['Nora Larsen', 'Omar Haddad', 'Lucia Romano', 'Kofi Mensah', 'Ingrid Vos', 'Mateo Silva', 'Yuki Tanaka', 'Zara Khan', 'Felix Braun', 'Leila Aziz']
const subjects = ['Astronomy', 'Marine Biology', 'Music Theory', 'World History', 'Statistics', 'Creative Writing', 'Geology', 'Public Speaking']
const paragraph = 'Read the chapter first. Then write down three things you did not know before.'

/** The password of every made-up person of a test. A low cost keeps the tests quick. */
export const testPassword = 'password'
const passwordHash = hashSync(testPassword, 4)

const reviewParts = ['attempt', 'correct', 'marks', 'specific', 'general', 'answer', 'overall']
const seen = (yes: boolean) => Object.fromEntries(reviewParts.map((part) => [part, yes]))
export const quizReview = { during: seen(false), immediately: seen(true), open: seen(true), closed: seen(true) }

// Runs on for the whole worker, so no two things of a test get the same name.
let count = 0
const nth = () => ++count
const day = (days: number) => new Date(Date.now() + days * 86_400_000)

type AnyDb = Kysely<Record<string, Record<string, unknown>>>
/** Table to its json columns and the columns that hold the time of writing. */
export type Columns = Map<string, { json: string[]; stamps: string[] }>

export async function readColumns(db: Kysely<DB>): Promise<Columns> {
  const { rows } = await sql<{ table_name: string; column_name: string; data_type: string }>`
    select table_name, column_name, data_type from information_schema.columns where table_schema = 'public'`.execute(db)
  const columns: Columns = new Map()
  for (const { table_name, column_name, data_type } of rows) {
    const table = columns.get(table_name) ?? { json: [], stamps: [] }
    if (data_type === 'json' || data_type === 'jsonb') table.json.push(column_name)
    if (column_name === 'created_at' || column_name === 'updated_at') table.stamps.push(column_name)
    columns.set(table_name, table)
  }
  return columns
}

/** The factories for one database. */
export function makers(db: Kysely<DB>, columns: Columns): Make {
  const any = db as unknown as AnyDb

  async function one<T extends Table>(table: T, given: Given<T> = {}): Promise<Row<T>> {
    const own: Record<string, unknown> = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined))
    const about = columns.get(table)
    for (const stamp of about?.stamps ?? []) own[stamp] ??= new Date()
    for (const [column, value] of Object.entries(defaults[table])) {
      if (!(column in own)) own[column] = typeof value === 'function' ? await (value as (own: object) => unknown)(own) : value
    }
    // An array would arrive as a PostgreSQL array, not as json.
    for (const column of about?.json ?? []) if (own[column] != null) own[column] = JSON.stringify(own[column])
    return (await any.insertInto(table).values(own).returningAll().executeTakeFirstOrThrow()) as Row<T>
  }

  const id = (table: Table) => async () => ((await one(table)) as unknown as { id: number }).id
  const settings = (type: SettingsType) => async () => (await activity({ type })).id

  /** One more than the highest so far, among the rows that share these columns. */
  const next =
    (table: Table, column: string, among: string[], first = 1) =>
    async (own: object) => {
      let query = any.selectFrom(table).select(({ fn }) => fn.max(column).as('highest'))
      for (const same of among) query = query.where(same, '=', (own as Record<string, unknown>)[same])
      const { highest } = await query.executeTakeFirstOrThrow()
      return highest === null ? first : Number(highest) + 1
    }

  async function of<T extends Table, C extends keyof Row<T> & string>(table: T, key: number | null | undefined, column: C): Promise<Row<T>[C]> {
    return (
      (await any
        .selectFrom(table as string)
        .select(column as string)
        .where('id', '=', key)
        .executeTakeFirstOrThrow()) as Row<T>
    )[column]
  }

  const latestVersion = (question?: number) =>
    db
      .selectFrom('question_versions')
      .selectAll()
      .where('question_id', '=', question as number)
      .orderBy('number', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow()
  const slotOf = async (own: Given<'quiz_answers'>) =>
    db
      .selectFrom('quiz_slots')
      .selectAll()
      .where('activity_id', '=', await of('quiz_attempts', own.quiz_attempt_id, 'activity_id'))
      .where('question_id', '=', own.question_id ?? null)
      .limit(1)
      .executeTakeFirst()

  // A table that is missing here does not pass the type check.
  const defaults: { [T in Table]: Defaults<T> } = {
    activities: {
      type: 'page',
      title: () => `Task ${nth()}`,
      course_id: async ({ section_id }) => (section_id ? of('sections', section_id, 'course_id') : id('courses')()),
      section_id: async ({ course_id }) =>
        (
          (await db
            .selectFrom('sections')
            .select('id')
            .where('course_id', '=', course_id as number)
            .where('parent_activity_id', 'is', null)
            .where('deleted_at', 'is', null)
            .orderBy('position')
            .limit(1)
            .executeTakeFirst()) ?? (await one('sections', { course_id }))
        ).id,
      position: next('activities', 'position', ['section_id']),
    },
    activity_completions: { activity_id: id('activities'), user_id: id('users'), completed_at: () => new Date() },
    activity_outcome: { outcome_id: id('outcomes'), activity_id: id('activities') },
    assignment_overrides: { activity_id: settings('assignment'), user_id: async ({ group_id }) => (group_id ? null : id('users')()) },
    assignment_participants: { activity_id: settings('assignment'), user_id: id('users'), number: next('assignment_participants', 'number', ['activity_id']) },
    assignments: { activity_id: settings('assignment') },
    audit_events: { name: 'user.login' },
    backups: { course_id: id('courses'), created_by: id('users') },
    badge_awards: { badge_id: id('badges'), user_id: id('users'), awarded_at: () => new Date(), hash: () => randomBytes(20).toString('hex') },
    badges: {
      course_id: id('courses'),
      name: () => `Badge ${nth()}`,
      description: 'Finished every task on time.',
      status: 'active',
      criteria: { manual: true },
      created_by: id('users'),
    },
    blocked_users: { user_id: id('users'), blocked_id: id('users') },
    book_chapters: { activity_id: settings('book'), title: () => `Chapter ${nth()}`, body: paragraph, position: next('book_chapters', 'position', ['activity_id'], 0) },
    books: { activity_id: settings('book') },
    calendar_events: { type: 'user', user_id: id('users'), title: () => `Event ${nth()}`, starts_at: () => day(1) },
    calendar_subscriptions: { user_id: id('users'), type: 'user', name: () => `Calendar ${nth()}`, url: 'https://calendar.example/feed.ics' },
    categories: { name: () => `Category ${nth()}` },
    choice_answers: { choice_option_id: id('choice_options'), activity_id: ({ choice_option_id }) => of('choice_options', choice_option_id, 'activity_id'), user_id: id('users') },
    choice_options: { activity_id: settings('choice'), text: () => `Option ${nth()}`, position: next('choice_options', 'position', ['activity_id'], 0) },
    choices: { activity_id: settings('choice') },
    cohort_members: { cohort_id: id('cohorts'), user_id: id('users') },
    cohorts: { name: () => `Year ${nth()}` },
    contacts: { user_id: id('users'), contact_id: id('users'), accepted_at: () => new Date() },
    conversation_members: { conversation_id: id('conversations'), user_id: id('users') },
    conversations: { type: ({ group_id }) => (group_id ? 'group' : 'private') },
    course_copies: { source_id: id('courses'), user_id: id('users'), settings: {} },
    course_user_flags: { user_id: id('users'), course_id: id('courses') },
    courses: {
      category_id: id('categories'),
      title: () => `${subjects[nth() % subjects.length]} ${count}`,
      code: () => `CRS-${nth()}`,
      summary: 'A short course with something to read, to do and to talk about.',
      is_published: true,
    },
    dashboard_blocks: { user_id: id('users'), type: 'calendar', region: 'main', position: next('dashboard_blocks', 'position', ['user_id', 'region'], 0) },
    data_requests: { user_id: id('users'), requested_by: ({ user_id }) => user_id as number, type: 'export' },
    discussion_stars: { discussion_id: id('discussions'), user_id: id('users') },
    discussion_subscriptions: { discussion_id: id('discussions'), user_id: id('users'), is_subscribed: true },
    discussions: { activity_id: settings('forum'), user_id: id('users'), title: () => `Question ${nth()}`, last_post_at: ({ created_at }) => created_at ?? new Date() },
    enrolment_methods: { course_id: id('courses'), type: 'self', position: next('enrolment_methods', 'position', ['course_id'], 0) },
    enrolments: { course_id: id('courses'), user_id: id('users'), role: 'student' },
    feedback_answers: {
      feedback_item_id: id('feedback_items'),
      feedback_response_id: async ({ feedback_item_id }) => (await one('feedback_responses', { activity_id: await of('feedback_items', feedback_item_id, 'activity_id') })).id,
      value: 'Just right',
    },
    feedback_items: { activity_id: settings('feedback'), type: 'short_text', prompt: () => `Question ${nth()}?`, position: next('feedback_items', 'position', ['activity_id']) },
    feedback_respondents: { activity_id: settings('feedback'), user_id: id('users') },
    feedback_responses: { activity_id: settings('feedback'), number: next('feedback_responses', 'number', ['activity_id']), submitted_at: () => new Date() },
    feedback_templates: { user_id: id('users'), title: () => `Template ${nth()}`, items: [{ type: 'short_text', prompt: 'What helped you?' }] },
    feedbacks: { activity_id: settings('feedback') },
    file_resources: { activity_id: settings('file') },
    files: {
      attachable_type: 'activity',
      attachable_id: settings('file'),
      collection: 'content',
      disk: 'local',
      path: () => `files/${randomUUID()}`,
      name: 'notes.pdf',
      mime: 'application/pdf',
      size: 1024,
      uploaded_by: id('users'),
    },
    folders: { activity_id: settings('folder') },
    forum_subscriptions: { activity_id: settings('forum'), user_id: id('users'), is_subscribed: true },
    forums: { activity_id: settings('forum') },
    glossaries: { activity_id: settings('glossary') },
    glossary_aliases: { glossary_entry_id: id('glossary_entries'), name: () => `Other word ${nth()}` },
    glossary_categories: { activity_id: settings('glossary'), name: () => `Topic ${nth()}` },
    glossary_category_entry: {
      glossary_entry_id: id('glossary_entries'),
      glossary_category_id: async ({ glossary_entry_id }) => (await one('glossary_categories', { activity_id: await of('glossary_entries', glossary_entry_id, 'activity_id') })).id,
    },
    glossary_comments: { glossary_entry_id: id('glossary_entries'), user_id: id('users'), body: 'Well put.' },
    glossary_entries: {
      activity_id: settings('glossary'),
      user_id: id('users'),
      concept: () => `Word ${nth()}`,
      sort_key: ({ concept }) => String(concept).toLowerCase(),
      definition: 'What it means, in plain words.',
      is_approved: true,
    },
    grade_categories: { course_id: id('courses') },
    grade_items: {
      course_id: async ({ activity_id }) => (activity_id ? of('activities', activity_id, 'course_id') : id('courses')()),
      title: ({ activity_id }) => (activity_id ? null : 'Paper exam'),
      position: next('grade_items', 'position', ['course_id']),
    },
    grade_letters: { letter: 'A', lower_percent: 90 },
    grades: { grade_item_id: id('grade_items'), user_id: id('users'), points: 70 },
    grading_comments: { grading_form_id: id('grading_forms'), position: next('grading_comments', 'position', ['grading_form_id'], 0), body: 'Show your sources.' },
    grading_criteria: { grading_form_id: id('grading_forms'), position: next('grading_criteria', 'position', ['grading_form_id'], 0), title: () => `Criterion ${nth()}` },
    grading_forms: { activity_id: settings('assignment'), method: 'rubric', status: 'ready', name: () => `Rubric ${nth()}` },
    grading_levels: { grading_criterion_id: id('grading_criteria'), points: next('grading_levels', 'points', ['grading_criterion_id'], 0), body: 'Clear' },
    grading_results: { submission_id: id('submissions'), grading_criterion_id: id('grading_criteria'), points: 1 },
    group_members: { group_id: id('groups'), user_id: id('users'), added_at: () => new Date() },
    grouping_groups: {
      grouping_id: id('groupings'),
      group_id: async ({ grouping_id }) => (await one('groups', { course_id: await of('groupings', grouping_id, 'course_id') })).id,
    },
    groupings: { course_id: id('courses'), name: () => `Grouping ${nth()}` },
    groups: { course_id: id('courses'), name: () => `Group ${nth()}` },
    lesson_answers: {
      lesson_attempt_id: id('lesson_attempts'),
      lesson_page_id: async ({ lesson_attempt_id }) => (await one('lesson_pages', { activity_id: await of('lesson_attempts', lesson_attempt_id, 'activity_id') })).id,
    },
    lesson_attempts: { activity_id: settings('lesson'), user_id: id('users'), number: next('lesson_attempts', 'number', ['activity_id', 'user_id']), started_at: () => new Date() },
    lesson_pages: {
      activity_id: settings('lesson'),
      type: 'content',
      title: () => `Page ${nth()}`,
      body: paragraph,
      answers: () => [{ id: randomBytes(4).toString('hex'), text: 'Go on', match: '', feedback: '', points: '0', jump: 'next' }],
      position: next('lesson_pages', 'position', ['activity_id'], 0),
    },
    lessons: { activity_id: settings('lesson') },
    links: { activity_id: settings('link'), url: 'https://example.com/reading' },
    lti_activities: { activity_id: settings('lti'), lti_tool_id: id('lti_tools') },
    lti_tools: { name: () => `Tool ${nth()}`, url: 'https://tool.example/launch', login_url: 'https://tool.example/login', client_id: () => randomUUID() },
    message_deletions: { message_id: id('messages'), user_id: ({ message_id }) => of('messages', message_id, 'sender_id') },
    messages: {
      sender_id: id('users'),
      conversation_id: async ({ sender_id }) => {
        const conversation = await one('conversations')
        await one('conversation_members', { conversation_id: conversation.id, user_id: sender_id })
        await one('conversation_members', { conversation_id: conversation.id })
        return conversation.id
      },
      body: 'Are you coming to the evening session?',
    },
    notifications: {
      id: () => randomUUID(),
      type: 'grade.released',
      notifiable_type: 'user',
      notifiable_id: id('users'),
      data: () => JSON.stringify({ title: 'Your work was marked', body: 'Open it to read the comments.', url: '/home' }),
    },
    outcomes: { course_id: id('courses'), short_name: () => `OUT${nth()}`, name: 'Explains why the Moon has phases' },
    pages: { activity_id: settings('page'), body: paragraph },
    policies: { title: () => `Policy ${nth()}`, body: 'Be kind. Hand in your own work.', status: 'active' },
    policy_agreements: { policy_id: id('policies'), version: ({ policy_id }) => of('policies', policy_id, 'version'), user_id: id('users'), agreed_at: () => new Date() },
    post_ratings: { post_id: id('posts'), user_id: id('users'), rating: 80 },
    post_reads: { post_id: id('posts'), user_id: id('users') },
    posts: { discussion_id: id('discussions'), user_id: id('users'), body: 'I think it was Jupiter.' },
    private_folder_files: {
      folder_id: id('private_folders'),
      file_id: async ({ folder_id }) => {
        const owner = await of('private_folders', folder_id, 'user_id')
        return (await one('files', { attachable_type: 'user', attachable_id: owner, collection: 'private', uploaded_by: owner })).id
      },
    },
    private_folders: { user_id: id('users'), name: () => `Folder ${nth()}` },
    profile_fields: { shortname: () => `field_${nth()}`, name: () => `Field ${nth()}`, type: 'text' },
    passkeys: { user_id: id('users'), credential_id: () => `credential-${nth()}`, public_key: 'cHVibGljIGtleQ', name: 'Phone' },
    profile_values: { profile_field_id: id('profile_fields'), user_id: id('users'), value: 'North' },
    question_categories: { course_id: id('courses'), name: () => `Questions ${nth()}` },
    question_tags: { question_id: id('questions'), tag: () => `tag${nth()}` },
    question_versions: {
      question_id: id('questions'),
      number: next('question_versions', 'number', ['question_id']),
      type: 'short_answer',
      name: 'Capital of France',
      text: 'What is the capital of France?',
      answer_key: { accepted: ['Paris'] },
    },
    questions: { category_id: id('question_categories'), type: 'single_choice' },
    quiz_answers: {
      quiz_attempt_id: id('quiz_attempts'),
      question_id: async ({ quiz_attempt_id }) => (await questionIn({ id: await of('quiz_attempts', quiz_attempt_id, 'activity_id') })).id,
      position: next('quiz_answers', 'position', ['quiz_attempt_id']),
      slot: async (own) => (await slotOf(own))?.position ?? null,
      // What an attempt keeps of a question, as AttemptQuestions::snapshot does it for the kinds made here.
      question: async ({ question_id }: Given<'quiz_answers'>) => {
        const { type, text, content } = await latestVersion(question_id)
        const { shuffle: _, ...shown } = (content ?? {}) as Record<string, unknown>
        return { type, prompt: text, ...shown }
      },
      answer_key: async ({ question_id }: Given<'quiz_answers'>) => {
        const { answer_key, general_feedback } = await latestVersion(question_id)
        return { ...(answer_key as object | null), explanation: general_feedback }
      },
      max_points: async (own) => (await slotOf(own))?.mark ?? (await latestVersion(own.question_id)).default_mark,
    },
    quiz_attempts: {
      activity_id: settings('quiz'),
      user_id: id('users'),
      number: next('quiz_attempts', 'number', ['activity_id', 'user_id']),
      status: 'in_progress',
      started_at: () => new Date(),
    },
    quiz_feedback_bands: { activity_id: settings('quiz'), min_percent: 0, text: 'Read the chapter again.' },
    quiz_overrides: { activity_id: settings('quiz'), user_id: async ({ group_id }) => (group_id ? null : id('users')()) },
    quiz_sections: { activity_id: settings('quiz'), heading: () => `Part ${nth()}`, position: next('quiz_sections', 'position', ['activity_id']) },
    quiz_slots: {
      activity_id: settings('quiz'),
      question_id: async ({ random_category_id }) => (random_category_id ? null : (await question()).id),
      section_id: async ({ activity_id }) =>
        (
          await db
            .selectFrom('quiz_sections')
            .select('id')
            .where('activity_id', '=', activity_id as number)
            .orderBy('position', 'desc')
            .limit(1)
            .executeTakeFirstOrThrow()
        ).id,
      position: next('quiz_slots', 'position', ['activity_id']),
    },
    quizzes: { activity_id: settings('quiz'), review: quizReview },
    recent_items: { user_id: id('users'), activity_id: id('activities'), visited_at: () => new Date() },
    record_comments: { record_id: id('records'), user_id: id('users'), body: 'Well spotted.' },
    record_fields: { activity_id: settings('database'), type: 'text', name: () => `Field ${nth()}`, position: next('record_fields', 'position', ['activity_id'], 0) },
    record_sets: { activity_id: settings('database') },
    record_values: {
      record_field_id: id('record_fields'),
      record_id: async ({ record_field_id }) => (await one('records', { activity_id: await of('record_fields', record_field_id, 'activity_id') })).id,
      value: 'Jupiter and two moons',
    },
    records: { activity_id: settings('database'), user_id: id('users'), is_approved: true },
    scales: { name: () => `Scale ${nth()}`, words: ['Rarely', 'Sometimes', 'Often'] },
    scheduled_runs: { task: 'backup', started_at: () => new Date() },
    sections: { course_id: id('courses'), title: () => `Week ${nth()}`, position: next('sections', 'position', ['course_id']) },
    sessions: { id: () => randomBytes(32).toString('hex'), user_id: id('users'), payload: '{}', last_activity: () => Math.floor(Date.now() / 1000) },
    settings: { key: () => `setting_${nth()}`, value: '1' },
    submission_comments: { submission_id: id('submissions'), user_id: id('users'), body: 'May I hand in one day later?' },
    submissions: {
      activity_id: settings('assignment'),
      user_id: id('users'),
      number: next('submissions', 'number', ['activity_id', 'user_id']),
      status: 'draft',
      submitted_at: ({ status }) => (status === 'draft' ? null : new Date()),
      body: paragraph,
      modified_at: ({ submitted_at }) => submitted_at ?? new Date(),
    },
    user_preferences: { user_id: id('users'), name: () => `preference_${nth()}`, value: '1' },
    users: {
      name: () => people[nth() % people.length] as string,
      email: ({ name }) =>
        `${String(name)
          .toLowerCase()
          .replaceAll(/[^a-z]+/g, '.')}${nth()}@noodle.test`,
      email_verified_at: () => new Date(),
      password: passwordHash,
    },
    wiki_comments: { wiki_page_id: id('wiki_pages'), user_id: id('users'), body: 'Clear. Can you add a picture?' },
    wiki_pages: {
      activity_id: settings('wiki'),
      space: 'all',
      title: () => `Page ${nth()}`,
      title_key: ({ title }) => String(title).trim().replaceAll(/\s+/g, ' ').toLowerCase().slice(0, 220),
    },
    wiki_versions: { wiki_page_id: id('wiki_pages'), number: next('wiki_versions', 'number', ['wiki_page_id']), user_id: id('users'), body: paragraph },
    wikis: { activity_id: settings('wiki'), first_page: 'Home' },
    workshop_assessments: { workshop_submission_id: id('workshop_submissions'), user_id: id('users') },
    workshop_criteria: { activity_id: settings('workshop'), description: 'The main point is clear.', position: next('workshop_criteria', 'position', ['activity_id'], 0) },
    workshop_levels: { workshop_criterion_id: id('workshop_criteria'), definition: 'Clear', points: next('workshop_levels', 'points', ['workshop_criterion_id'], 0) },
    workshop_scores: {
      workshop_assessment_id: id('workshop_assessments'),
      workshop_criterion_id: async ({ workshop_assessment_id }) => {
        const submission = await of('workshop_assessments', workshop_assessment_id, 'workshop_submission_id')
        return (await one('workshop_criteria', { activity_id: await of('workshop_submissions', submission, 'activity_id') })).id
      },
      points: 8,
    },
    workshop_submissions: { activity_id: settings('workshop'), user_id: id('users'), title: () => `Draft ${nth()}`, body: paragraph, submitted_at: () => new Date() },
    workshops: { activity_id: settings('workshop') },
  }

  async function activity(given: Given<'activities'> = {}, more: object = {}): Promise<Activity> {
    const type = given.type ?? 'page'
    const made = await one('activities', { ...given, type })
    if (Object.hasOwn(settingsOf, type)) await one(settingsOf[type as SettingsType], { activity_id: made.id, ...more })
    if (type === 'quiz') await one('quiz_sections', { activity_id: made.id, heading: null })
    if (type === 'subsection') await one('sections', { course_id: made.course_id, parent_activity_id: made.id, title: '', position: 0 })
    if (type === 'assignment' || type === 'quiz') await one('grade_items', { activity_id: made.id })
    return made
  }

  async function question(kind: QuestionKind = 'single_choice', version: Given<'question_versions'> = {}, given: Given<'questions'> = {}) {
    const made = await one('questions', { ...given, type: version.type ?? kind })
    await one('question_versions', { question_id: made.id, number: 1, type: kind, ...questionKinds[kind], ...version })
    return made
  }

  async function questionIn(quiz: { id: number }, kind?: QuestionKind, version: Given<'question_versions'> = {}, slot: Given<'quiz_slots'> = {}) {
    const course = await db
      .selectFrom('activities')
      .innerJoin('courses', 'courses.id', 'activities.course_id')
      .select(['courses.id', 'courses.title'])
      .where('activities.id', '=', quiz.id)
      .executeTakeFirstOrThrow()
    const bank =
      (await db
        .selectFrom('question_categories')
        .select('id')
        .where('course_id', '=', course.id)
        .where('parent_id', 'is', null)
        .orderBy('position')
        .orderBy('id')
        .limit(1)
        .executeTakeFirst()) ?? (await one('question_categories', { course_id: course.id, name: `Default for ${course.title}`.slice(0, 190) }))
    const made = await question(kind, version, { category_id: bank.id, created_by: version.created_by })
    await one('quiz_slots', { activity_id: quiz.id, question_id: made.id, ...slot })
    return made
  }

  const withRole =
    (role: string) =>
    async (course: { id: number }, given?: Given<'users'>): Promise<Row<'users'>> => {
      const user = await one('users', given)
      await one('enrolments', { course_id: course.id, user_id: user.id, role })
      return user
    }

  return {
    ...Object.fromEntries(Object.entries(tableOf).map(([name, table]) => [name, (given?: object) => one(table, given)])),
    ...Object.fromEntries(
      Object.keys(settingsOf).map((type) => [type === 'file' ? 'fileActivity' : type, (given?: Given<'activities'>, more?: object) => activity({ ...given, type }, more)]),
    ),
    activity,
    question,
    questionIn,
    teacher: withRole('teacher'),
    assistant: withRole('assistant'),
    student: withRole('student'),
    administrator: (given?: Given<'users'>) => one('users', { ...given, site_role: 'admin' }),
    manager: (given?: Given<'users'>) => one('users', { ...given, site_role: 'manager' }),
    async groupOf(course: { id: number }, members: Person[], given?: Given<'groups'>) {
      const group = await one('groups', { ...given, course_id: course.id })
      for (const { id: user_id } of members) await one('group_members', { group_id: group.id, user_id })
      return group
    },
  } as Make
}
