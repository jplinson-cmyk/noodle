// node server/demo.ts: made-up people and two courses with work at every stage. Never for a live site.
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { hash } from 'bcryptjs'
import { type Given, makers, type Row, readColumns } from '../tests/kit/make.ts'
import { config } from './config.ts'
import { connect, type Db } from './db/client.ts'
import { migrate } from './db/migrate.ts'

type Person = Row<'users'>
type Activity = Row<'activities'>
type Section = Row<'sections'>
type Kind = 'single_choice' | 'multiple_choice' | 'short_answer' | 'numeric' | 'essay'
type Response = { selected: string[] } | { text: string }
type Talk = { title: string; body: string; replies: [by: number | null, text: string][] }
type CourseText = {
  category: string
  title: string
  code: string
  summary: string
  page: [title: string, body: string]
  link: [title: string, url: string]
  file: [title: string, name: string, content: string]
  essay: { title: string; intro: string; due: number }
  marked: string
  questions: { kind: Kind; points: number; version?: Given<'question_versions'>; good: Response; weak: Response; scores: [good: number | null, weak: number | null] }[]
  talk: Talk
}

const options = (...texts: string[]) => ({ options: texts.map((text, index) => ({ id: `a${index + 1}`, text })), shuffle: true, numbering: 'abc' })

const astronomy: CourseText = {
  category: 'Science',
  title: 'Introduction to Astronomy',
  code: 'AST-101',
  summary: 'The night sky, the Solar System and how we know what we know.',
  page: [
    'How this course works',
    '## Welcome\n\nEach week has a short reading, something to practise and a place to talk.\n\n- Plan for **two hours** a week\n- Start with the reading\n- Ask in the forum when you are stuck',
  ],
  link: ["Tonight's sky, from NASA", 'https://science.nasa.gov/skywatching/'],
  file: ['Observation sheet', 'observation-sheet.txt', 'Date:\nPlace:\nWhat I looked for:\nWhat I saw:\n'],
  essay: { title: 'Moon diary', intro: 'Watch the Moon on **three evenings** and describe what changed. About 300 words.', due: -2 },
  marked: 'Clear observations, and you spotted the change in rising time. Next time, note the time of each sighting.',
  questions: [
    { kind: 'single_choice', points: 2, good: { selected: ['a1'] }, weak: { selected: ['a2'] }, scores: [2, 0] },
    { kind: 'multiple_choice', points: 2, good: { selected: ['a1', 'a2'] }, weak: { selected: ['a1', 'a3'] }, scores: [2, 0] },
    {
      kind: 'short_answer',
      points: 1,
      version: { text: 'Which galaxy do we live in?', answer_key: { accepted: ['Milky Way', 'The Milky Way'] }, general_feedback: 'The Sun is one of its many billions of stars.' },
      good: { text: 'the milky way' },
      weak: { text: 'Andromeda' },
      scores: [1, 0],
    },
    {
      kind: 'numeric',
      points: 1,
      version: {
        text: 'About how many days does the Moon take to orbit the Earth once?',
        answer_key: { value: 27.3, tolerance: 0.5 },
        general_feedback: 'It takes about 27.3 days, measured against the stars.',
      },
      good: { text: '27.3' },
      weak: { text: '27' },
      scores: [1, 1],
    },
    {
      kind: 'essay',
      points: 4,
      good: { text: "The Earth's axis is tilted, so each half leans towards the Sun for part of the year and gets more direct light." },
      weak: { text: 'The Earth moves closer to the Sun in summer.' },
      scores: [null, null],
    },
  ],
  talk: {
    title: 'What did you see first?',
    body: 'Tell us the first thing you noticed when you looked up this week.',
    replies: [
      [0, 'The Moon, and one very bright point next to it. I think it was Jupiter.'],
      [1, 'Mostly cloud here. I will try again tomorrow.'],
      [null, 'Jupiter is a good guess, Amara. Check whether it twinkles: planets hardly do.'],
    ],
  },
}

const writing: CourseText = {
  category: 'Study skills',
  title: 'Writing for Study',
  code: 'WRI-101',
  summary: 'Plan, draft and improve a short piece of academic writing.',
  page: ['Plan before you write', '## Three questions\n\n1. What am I being asked?\n2. What do I already know?\n3. What is the one thing I want the reader to remember?'],
  link: ['Find books and articles', 'https://openlibrary.org/'],
  file: ['Planning template', 'planning-template.txt', 'Question:\nMain point:\nEvidence 1:\nEvidence 2:\nConclusion:\n'],
  essay: { title: 'One strong paragraph', intro: 'Write one paragraph that makes a point, supports it and explains why it matters.', due: 7 },
  marked: 'A clear point with good evidence. The last sentence could say more about why it matters.',
  questions: [
    {
      kind: 'single_choice',
      points: 2,
      version: {
        text: 'What should the first sentence of a paragraph usually do?',
        content: options('State the main point', 'List the sources', 'Repeat the title'),
        general_feedback: 'Readers follow you more easily when they know the point first.',
      },
      good: { selected: ['a1'] },
      weak: { selected: ['a3'] },
      scores: [2, 0],
    },
    {
      kind: 'multiple_choice',
      points: 2,
      version: {
        text: 'Which of these need a source?',
        content: options('A figure from a report', "Another writer's idea", 'Your own conclusion'),
        general_feedback: 'Say where facts and ideas came from. Your own thinking needs no source.',
      },
      good: { selected: ['a1', 'a2'] },
      weak: { selected: ['a1'] },
      scores: [2, 0],
    },
    {
      kind: 'short_answer',
      points: 1,
      version: {
        text: "What do we call using someone's words without saying so?",
        answer_key: { accepted: ['plagiarism', 'plagiarising'] },
        general_feedback: 'Plagiarism includes copying ideas, not only words.',
      },
      good: { text: 'Plagiarism' },
      weak: { text: 'copying' },
      scores: [1, 0],
    },
    {
      kind: 'numeric',
      points: 1,
      version: {
        text: 'You have 600 words and plan three equal parts. How many words is each part?',
        answer_key: { value: 200, tolerance: 0 },
        general_feedback: '600 divided by 3 is 200.',
      },
      good: { text: '200' },
      weak: { text: '200' },
      scores: [1, 1],
    },
    {
      kind: 'essay',
      points: 4,
      version: { text: 'Explain in your own words why a plan saves time.' },
      good: { text: 'A plan shows me what is missing before I start, so I rewrite less.' },
      weak: { text: 'Because it is faster.' },
      scores: [null, null],
    },
  ],
  talk: {
    title: 'How do you plan?',
    body: 'Lists, maps, sticky notes? Share what works for you.',
    replies: [
      [0, 'I write the conclusion first and work backwards.'],
      [1, 'Sticky notes on the wall. I can move them around.'],
      [null, "Both good. Try each other's way once and tell us how it went."],
    ],
  },
}

/** Fills an empty database and gives back the accounts, one line each. Rows are written directly, so nobody is notified and dates can lie in the past. */
export async function demo(db: Db, storage: string): Promise<string[]> {
  if (await db.selectFrom('users').select('id').where('email', '=', 'admin@noodle.test').executeTakeFirst()) {
    throw new Error('The demo data is already here. To start again, make an empty database.')
  }
  const columns = await readColumns(db)
  return db.transaction().execute((trx) => fill(trx, makers(trx, columns), storage))
}

async function fill(db: Db, make: ReturnType<typeof makers>, storage: string): Promise<string[]> {
  const now = new Date()
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000)
  /** So many days from today, at this hour. */
  const day = (days: number, hour = 0) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days, hour))
  const months = (count: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + count, now.getUTCDate()))
  const accounts: string[] = []

  async function person(name: string, account: string, more: Given<'users'> = {}): Promise<Person> {
    const password = randomBytes(12).toString('base64url')
    const email = `${account}@noodle.test`
    accounts.push(`${name.padEnd(15)} ${email.padEnd(25)} ${password}`)
    return make.user({ name, email, password: await hash(password, 12), ...more })
  }

  async function store(activity: Activity, name: string, content: string, more: Given<'files'> = {}): Promise<void> {
    const file = await make.file({
      attachable_id: activity.id,
      path: `files/${randomBytes(20).toString('hex')}`,
      name,
      mime: 'text/plain',
      size: content.length,
      uploaded_by: teacher.id,
      ...more,
    })
    await mkdir(path.join(storage, 'files'), { recursive: true })
    await writeFile(path.join(storage, file.path), content)
  }

  async function discussion(forum: Activity, { title, body, replies }: Talk): Promise<Row<'discussions'>> {
    const made = await make.discussion({ activity_id: forum.id, user_id: teacher.id, title, is_pinned: true, created_at: ago(72), last_post_at: ago(72 - replies.length) })
    const opening = await make.post({ discussion_id: made.id, user_id: teacher.id, body, created_at: ago(72) })
    for (const [index, [by, text]] of replies.entries()) {
      const { id } = by === null ? assistant : student(by)
      await make.post({ discussion_id: made.id, user_id: id, body: text, parent_id: opening.id, created_at: ago(71 - index) })
    }
    return made
  }

  await person('Ada Lindqvist', 'admin', { site_role: 'admin' })
  const teacher = await person('Tomas Reyes', 'teacher')
  const assistant = await person('Priya Nair', 'assistant')
  const amara = await person('Amara Osei', 'student1', {
    city: 'Wellington',
    country: 'NZ',
    description: 'I like **galaxies** and long walks.',
    interests: ['Astronomy', 'Hiking'],
  })
  const ben = await person('Ben Carter', 'student2', { email_visibility: 'hidden' })
  const chloe = await person('Chloe Martin', 'student3')
  const dev = await person('Dev Patel', 'student4')
  const ella = await person('Ella Novak', 'student5')
  const students = [amara, ben, chloe, dev, ella]
  const student = (index: number) => students[index] as Person

  // A cohort, an extra profile question and a policy. The policy stays a draft, so nobody is stopped when they log in.
  const cohort = await make.cohort({ name: 'Autumn group', code: 'AUT' })
  for (const { id } of students) await make.cohortMember({ cohort_id: cohort.id, user_id: id })
  const tutor = await make.profileField({ name: 'Tutor group', shortname: 'tutor_group', type: 'menu', options: ['North', 'South'] })
  await make.profileValue({ profile_field_id: tutor.id, user_id: amara.id, value: 'North' })
  await make.sitePolicy({ title: 'House rules', body: '## House rules\n\n- Be kind.\n- Hand in your own work.', status: 'draft' })

  /**
   * Amara has finished everything (78% of the marked work). Ben handed in and is waiting for marks.
   * Chloe has started. Dev did the quiz less well and handed in. Ella has done nothing.
   */
  async function course(text: CourseText) {
    const { id: category_id } = await make.category({ name: text.category })
    const { title, code, summary } = text
    const made = await make.course({ category_id, title, code, summary, starts_at: day(-21), ends_at: months(3) })
    const course_id = made.id
    await make.enrolment({ course_id, user_id: teacher.id, role: 'teacher' })
    await make.enrolment({ course_id, user_id: assistant.id, role: 'assistant' })
    for (const { id } of students) await make.enrolment({ course_id, user_id: id, completed_at: id === amara.id ? ago(1) : null })

    const start = await make.section({ course_id, title: 'Start here' })
    const practise = await make.section({ course_id, title: 'Practise' })
    const talk = await make.section({ course_id, title: 'Talk' })

    const reading = await make.page({ section_id: start.id, title: text.page[0], completion_rule: 'viewed' }, { body: text.page[1] })
    const website = await make.link({ section_id: start.id, title: text.link[0], completion_rule: 'manual' }, { url: text.link[1] })
    const download = await make.fileActivity({ section_id: start.id, title: text.file[0], completion_rule: 'viewed' })
    await store(download, text.file[1], text.file[2])

    const { due } = text.essay
    const due_at = day(due, 17)
    const assignment = await make.assignment({
      section_id: practise.id,
      title: text.essay.title,
      intro: text.essay.intro,
      completion_rule: 'submitted',
      due_at,
      closes_at: day(due + 7, 17),
    })
    const quiz = await make.quiz(
      {
        section_id: practise.id,
        title: 'Check what you know',
        intro: 'Five short questions. You have two attempts.',
        completion_rule: 'submitted',
        due_at: day(5, 17),
      },
      { max_attempts: 2 },
    )
    const forum = await make.forum({ section_id: talk.id, title: 'Course forum', completion_rule: 'submitted' })

    const essayItem = await gradeItem(assignment, { weight: 40, max_points: 100, pass_points: 50 })
    const quizItem = await gradeItem(quiz, { weight: 20, max_points: 10, pass_points: 5 })
    await make.gradeItem({ course_id, title: 'Final paper exam', weight: 40 })

    const questions: Row<'questions'>[] = []
    for (const { kind, points, version } of text.questions) {
      const name = version?.text ? { name: version.text.length > 60 ? `${version.text.slice(0, 60).trimEnd()}...` : version.text } : {}
      questions.push(await make.questionIn(quiz, kind, { ...name, default_mark: points, created_by: teacher.id, ...version }, { mark: points }))
    }

    // Late when the due date has passed, on time when it has not.
    const handedIn = new Date(Math.min(due_at.getTime(), now.getTime()) - 86_400_000)
    const late = new Date(Math.min(due_at.getTime() + 3 * 3_600_000, ago(1).getTime()))
    const answer = (by: Person) => `This is ${by.name}'s demo answer to "${assignment.title}".\n\nIt is sample text, so there is something to open and mark.`
    const submission = (by: Person, status: string, submitted_at: Date | null) =>
      make.submission({ activity_id: assignment.id, user_id: by.id, status, submitted_at, body: submitted_at ? answer(by) : 'First notes. Not finished yet.' })
    await submission(amara, 'marked', handedIn)
    await submission(ben, 'submitted', late)
    await submission(chloe, 'draft', null)
    await submission(dev, 'submitted', new Date(handedIn.getTime() - 5 * 3_600_000))
    await make.grade({ grade_item_id: essayItem.id, user_id: amara.id, points: 72, feedback: text.marked, graded_by: teacher.id })

    async function attempt(by: Person, status: string, which: 0 | 1, essayPoints: number | null, answered = 5) {
      const finished = status !== 'in_progress'
      const made = await make.quizAttempt({ activity_id: quiz.id, user_id: by.id, status, started_at: ago(3), submitted_at: finished ? ago(2) : null })
      let sum = 0
      for (const [index, { good, weak, scores }] of text.questions.entries()) {
        const points = finished ? (scores[which] ?? essayPoints) : null
        sum += points ?? 0
        await make.quizAnswer({
          quiz_attempt_id: made.id,
          question_id: (questions[index] as { id: number }).id,
          response: index < answered ? [good, weak][which] : null,
          points,
          marked_by: finished && scores[which] === null && essayPoints !== null ? assistant.id : null,
        })
      }
      // The five questions are worth 10 points together, as the quiz is in the gradebook.
      if (status === 'graded') await make.grade({ grade_item_id: quizItem.id, user_id: by.id, points: sum })
    }
    await attempt(amara, 'graded', 0, 3)
    await attempt(ben, 'submitted', 0, null)
    await attempt(chloe, 'in_progress', 0, null, 2)
    await attempt(dev, 'graded', 1, 1)

    const first = await discussion(forum, text.talk)

    const done: [Person, Activity[]][] = [
      [amara, [reading, website, download, assignment, quiz, forum]],
      [ben, [reading, download, assignment, quiz, forum]],
      [chloe, [reading]],
      [dev, [reading, website, assignment, quiz]],
    ]
    for (const [{ id }, activities] of done) {
      for (const activity of activities) await make.activityCompletion({ activity_id: activity.id, user_id: id, completed_at: ago(1) })
    }
    return { course_id, start, practise, talk, assignment, quiz, questions, first }
  }

  const gradeItem = (activity: Activity, values: Given<'grade_items'>) =>
    db.updateTable('grade_items').set(values).where('activity_id', '=', activity.id).returningAll().executeTakeFirstOrThrow()

  const sky = await course(astronomy)
  const essays = await course(writing)

  // A text area, a folder, a book and a choice in the astronomy course.
  await make.activity({
    type: 'label',
    section_id: sky.start.id,
    title: 'Before you begin',
    intro: '**No telescope needed.** Your eyes and a dark spot are enough for the first three weeks.',
  })
  const folder = await make.folder({ section_id: sky.start.id, title: 'Observation records', intro: 'Blank records to print and take outside.' })
  for (const [name, inside] of [
    ['moon-record.txt', 'Moon'],
    ['planet-record.txt', 'Planets'],
    ['how-to-use.txt', null],
  ] as const) {
    await store(folder, name, 'Date:\nTime:\nWhat I saw:\n', { collection: 'folder', folder: inside })
  }
  const book = await make.book({ section_id: sky.practise.id, title: 'A short guide to the night sky' })
  for (const [title, body, is_subchapter] of [
    ['Finding your way', 'Face **south** in the northern hemisphere, or **north** in the southern one. Most planets cross that part of the sky.', false],
    ['Let your eyes adjust', 'Wait twenty minutes in the dark. Do not look at your phone.', true],
    ['The Moon', 'The Moon rises about fifty minutes later each day.\n\n- New Moon: not visible\n- First quarter: high at sunset\n- Full Moon: rises at sunset', false],
    ['Planets', 'Planets shine steadily. Stars twinkle.', false],
  ] as const) {
    await make.bookChapter({ activity_id: book.id, title, body, is_subchapter })
  }
  const choice = await make.choice(
    { section_id: sky.talk.id, title: 'Which evening suits you for a group session?', intro: 'Pick one. You can change it later.' },
    { allow_update: true, publish: 'answered' },
  )
  await make.choiceOption({ activity_id: choice.id, text: 'Tuesday' })
  const wednesday = await make.choiceOption({ activity_id: choice.id, text: 'Wednesday' })
  const thursday = await make.choiceOption({ activity_id: choice.id, text: 'Thursday' })
  await make.choiceAnswer({ choice_option_id: wednesday.id, user_id: amara.id })
  await make.choiceAnswer({ choice_option_id: wednesday.id, user_id: ben.id })
  await make.choiceAnswer({ choice_option_id: thursday.id, user_id: chloe.id })

  // The section everyone starts with, the section everyone is on, and a subsection.
  const general = await make.section({
    course_id: sky.course_id,
    title: '',
    position: 0,
    summary: 'Start with the first section, then work down the page. Tick things off as you go.',
  })
  await db.updateTable('sections').set({ is_highlighted: true }).where('id', '=', sky.practise.id).execute()
  const extra = await make.activity({ type: 'subsection', section_id: sky.practise.id, title: 'Extra practice' })
  const inside: Section = await db.selectFrom('sections').selectAll().where('parent_activity_id', '=', extra.id).executeTakeFirstOrThrow()
  await make.page(
    { section_id: inside.id, title: 'Three evenings with the Moon', completion_rule: 'manual', intro: 'Fifteen minutes, outside.', show_description: true },
    { body: 'Find the Moon on three evenings this week. Note the time and how high it is.' },
  )

  // What finishes the astronomy course, and a page that opens after the quiz.
  const criteria = { match: 'all', activities: { match: 'all', ids: [sky.assignment.id, sky.quiz.id] }, grade: 50 }
  await db
    .updateTable('courses')
    .set({ completion_criteria: JSON.stringify(criteria) })
    .where('id', '=', sky.course_id)
    .execute()
  await make.page(
    {
      section_id: sky.practise.id,
      title: 'A harder observation',
      completion_rule: 'manual',
      availability: { must: true, match: 'all', show: true, conditions: [{ type: 'completion', activity_id: sky.quiz.id, state: 'complete', show: true }] },
    },
    { body: 'Find Saturn with binoculars. It looks like a star that is slightly stretched.' },
  )

  // Two teams.
  const grouping = await make.grouping({ course_id: sky.course_id, name: 'Project teams' })
  const comet = await make.groupOf({ id: sky.course_id }, [amara, ben], { name: 'Team Comet' })
  const nova = await make.groupOf({ id: sky.course_id }, [chloe, dev], { name: 'Team Nova' })
  for (const { id } of [comet, nova]) await make.groupingGroup({ grouping_id: grouping.id, group_id: id })

  // A Database with approved entries, one that waits for approval and a comment.
  const sightings = await make.database(
    { section_id: sky.practise.id, title: 'Our sightings', intro: 'Add what you saw in the sky. Your teacher checks each entry before others see it.' },
    { needs_approval: true, allows_comments: true, sort_descending: true },
  )
  const fields: Row<'record_fields'>[] = []
  for (const [index, field] of [
    { type: 'text', name: 'What I saw', is_required: true },
    { type: 'date', name: 'Date', is_required: true },
    { type: 'radio', name: 'Seen with', choices: ['Eyes only', 'Binoculars', 'Telescope'] },
    { type: 'textarea', name: 'Notes' },
  ].entries()) {
    fields.push(await make.recordField({ activity_id: sightings.id, position: index + 1, ...field }))
  }
  const records: Row<'records'>[] = []
  for (const [by, what, days, seen, notes, is_approved] of [
    [amara, 'Jupiter and two moons', 6, 'Binoculars', 'The moons looked like **tiny stars** in a line.', true],
    [ben, 'The Pleiades', 4, 'Eyes only', 'I counted six stars.', true],
    [dev, 'A satellite', 1, 'Eyes only', 'It crossed the sky in about four minutes.', false],
  ] as const) {
    const record = await make.record({ activity_id: sightings.id, user_id: by.id, is_approved })
    for (const [index, value] of [what, day(-days).toISOString().slice(0, 10), seen, notes].entries()) {
      await make.recordValue({ record_id: record.id, record_field_id: (fields[index] as { id: number }).id, value })
    }
    records.push(record)
  }
  await make.recordComment({ record_id: (records[0] as { id: number }).id, user_id: teacher.id, body: 'Well spotted. Look again next week: the moons will have moved.' })

  // A wiki the class writes together, with a changed page, a comment and a link to a page still to be written.
  const wiki = await make.wiki(
    { section_id: sky.talk.id, title: 'Our sky dictionary', intro: 'Explain a word in your own words, or improve what someone else wrote.' },
    { first_page: 'Words we know' },
  )
  const words = await make.wikiPage({ activity_id: wiki.id, title: 'Words we know' })
  const firstWords = 'Add a word to the list, then follow its link to explain it.\n\n- [[Constellation]]'
  await make.wikiVersion({ wiki_page_id: words.id, user_id: teacher.id, body: firstWords })
  await make.wikiVersion({ wiki_page_id: words.id, user_id: amara.id, body: `${firstWords}\n- [[Eclipse]]` })
  const constellation = await make.wikiPage({ activity_id: wiki.id, title: 'Constellation' })
  await make.wikiVersion({
    wiki_page_id: constellation.id,
    user_id: ben.id,
    body: 'A pattern of stars that people gave a name, such as **Orion**. See all [[Words we know|our words]].',
  })
  await make.wikiComment({ wiki_page_id: constellation.id, user_id: teacher.id, body: 'Clear. Can you add where to find Orion in the sky?' })

  // A Workshop in the assessment phase: four drafts, two assessments each, one of them done.
  const introduction = "Improve each other's introduction"
  const workshop = await make.workshop(
    { section_id: essays.practise.id, title: introduction, intro: 'Share your introduction, then help two classmates to make theirs better.', due_at: ago(24) },
    {
      phase: 'assessment',
      submission_instructions: 'Paste the introduction of your essay. About 100 words.',
      assessment_instructions: 'Read it twice. Say one thing that works and one thing to change.',
    },
  )
  // Two columns in the gradebook, hidden until the workshop is closed.
  await make.gradeItem({ activity_id: workshop.id, max_points: 80, is_visible: false })
  const assessing = await make.gradeItem({ course_id: essays.course_id, title: `${introduction} (assessment)`, max_points: 20, is_visible: false })
  await db.updateTable('workshops').set({ assessment_item_id: assessing.id }).where('activity_id', '=', workshop.id).execute()
  const clear = await make.workshopCriterion({ activity_id: workshop.id, description: 'The main point is clear.' })
  const matters = await make.workshopCriterion({ activity_id: workshop.id, description: 'The reader learns why it matters.' })
  const drafts: Row<'workshop_submissions'>[] = []
  for (const [index, [title, body]] of [
    ['Why cities need trees', 'Trees cool a street by several degrees. This essay argues that every new road should come with shade.'],
    ['Reading on paper', 'Many students remember more from paper. I will compare three studies and explain what they share.'],
    ['Learning in the morning', 'Schools start early, but young people wake late. This matters because tired students learn less.'],
    ['The value of mistakes', 'A mistake shows what to practise next. I will show how two teachers use mistakes in class.'],
  ].entries()) {
    drafts.push(await make.workshopSubmission({ activity_id: workshop.id, user_id: student(index).id, title, body }))
  }
  // Each of the four reads the next two.
  for (const [index, { id }] of drafts.entries()) {
    for (const further of [1, 2]) {
      const finished = index === 0 && further === 1
      const assessment = await make.workshopAssessment({
        workshop_submission_id: id,
        user_id: student((index + further) % 4).id,
        ...(finished && { percent: 75, feedback: 'A strong start. One example would make it better.', assessed_at: now }),
      })
      if (finished) {
        await make.workshopScore({ workshop_assessment_id: assessment.id, workshop_criterion_id: clear.id, points: 9, comment: 'I knew your point after one sentence.' })
        await make.workshopScore({ workshop_assessment_id: assessment.id, workshop_criterion_id: matters.id, points: 6, comment: 'Say who feels the heat most.' })
      }
    }
  }

  // A grade category and a learning outcome in the astronomy course, and a scale for every course.
  const root = await make.gradeCategory({ course_id: sky.course_id })
  const coursework = await make.gradeCategory({ course_id: sky.course_id, parent_id: root.id, name: 'Coursework', weight: 60 })
  await make.scale({ name: 'Taking part', words: ['Rarely', 'Sometimes', 'Often'], description: 'How often somebody joins in.' })
  const outcome = await make.outcome({ course_id: sky.course_id, short_name: 'AST1' })
  for (const activity of [sky.assignment, sky.quiz]) {
    await gradeItem(activity, { category_id: coursework.id })
    await make.activityOutcome({ outcome_id: outcome.id, activity_id: activity.id })
  }

  // Events, a badge someone has and a personal choice.
  await make.calendarEvent({ type: 'site', user_id: teacher.id, title: 'Library closed for repairs', starts_at: day(6, 9) })
  await make.calendarEvent({
    type: 'course',
    user_id: teacher.id,
    course_id: sky.course_id,
    title: 'Observing evening',
    location: 'School roof',
    starts_at: day(3, 19),
    ends_at: day(3, 21),
  })
  await make.calendarEvent({ user_id: amara.id, title: 'Study group', starts_at: day(2, 9) })
  const badge = await make.badge({
    course_id: sky.course_id,
    created_by: teacher.id,
    name: 'Night sky observer',
    description: 'Joined an observing evening and named five constellations.',
  })
  await make.badgeAward({ badge_id: badge.id, user_id: amara.id, awarded_by: teacher.id, awarded_at: ago(48) })
  await make.courseUserFlag({ user_id: amara.id, course_id: sky.course_id, starred: true })

  // In the writing course Dev's second try at the quiz ran out of time, and Ella gets longer than the rest.
  await db.updateTable('quizzes').set({ time_limit_minutes: 30, time_expiry_action: 'abandon' }).where('activity_id', '=', essays.quiz.id).execute()
  await make.quizOverride({ activity_id: essays.quiz.id, user_id: ella.id, time_limit_minutes: 45 })
  const ended = ago(70 / 60)
  const abandoned = await make.quizAttempt({
    activity_id: essays.quiz.id,
    user_id: dev.id,
    status: 'abandoned',
    started_at: ago(100 / 60),
    expires_at: ended,
    submitted_at: ended,
  })
  for (const { id } of essays.questions) await make.quizAnswer({ quiz_attempt_id: abandoned.id, question_id: id })

  // An announcements board, a starred discussion, a few messages and a contact request.
  const announcements = await make.forum({ section_id: general.id, title: 'Announcements' }, { students_can_start: false, subscription_mode: 'forced' })
  await discussion(announcements, {
    title: 'Welcome to Astronomy',
    body: 'The first task is in **week 1**. Bring something warm for the evening session.\n\nSee you there!',
    replies: [],
  })
  await make.discussionStar({ discussion_id: sky.first.id, user_id: amara.id })
  for (const [other, lines] of [
    [
      teacher,
      [
        [teacher, 'Hello Amara, thank you for your question in class. Did the diagram help?'],
        [amara, 'Yes, it did. I see it now!'],
      ],
    ],
    [
      ben,
      [
        [ben, 'Are you coming to the evening session?'],
        [ben, 'I can bring my binoculars.'],
      ],
    ],
  ] as [Person, [Person, string][]][]) {
    const pair = [amara.id, other.id].sort((a, b) => a - b)
    const { id: conversation_id } = await make.conversation({ pair_key: pair.join(':'), last_message_at: now })
    for (const { id } of [amara, other]) await make.conversationMember({ conversation_id, user_id: id })
    for (const [sender, body] of lines) {
      const last = await make.message({ conversation_id, sender_id: sender.id, body })
      await db.updateTable('conversation_members').set({ last_read_id: last.id }).where('conversation_id', '=', conversation_id).where('user_id', '=', sender.id).execute()
    }
  }
  await make.contact({ user_id: amara.id, contact_id: ben.id })
  await make.contact({ user_id: chloe.id, contact_id: amara.id, accepted_at: null })

  // Group work graded with a rubric: one team has handed in, the other has more time.
  const poster = await make.assignment(
    {
      section_id: sky.practise.id,
      title: 'Team poster: one planet',
      intro: 'Choose a planet and explain it on one page. One of you hands in for the whole team.',
      due_at: day(3, 17),
    },
    { team_submission: true, grading_method: 'rubric' },
  )
  const rubric = await make.gradingForm({ activity_id: poster.id, name: 'Poster rubric', options: { comments: true, show_comments: true } })
  for (const [title, levels] of [
    ['Facts', ['Several mistakes', 'Mostly right', 'All correct, with sources']],
    ['Layout', ['Hard to follow', 'Clear', 'Clear and nice to look at']],
  ] as const) {
    const criterion = await make.gradingCriterion({ grading_form_id: rubric.id, title })
    for (const body of levels) await make.gradingLevel({ grading_criterion_id: criterion.id, body })
  }
  await make.submission({
    activity_id: poster.id,
    user_id: ben.id,
    group_id: comet.id,
    status: 'submitted',
    submitted_at: ago(2),
    body: '# Saturn\n\nSaturn is the sixth planet from the Sun. Its rings are mostly ice.',
  })
  await make.assignmentOverride({ activity_id: poster.id, group_id: nova.id, due_at: day(6, 17) })

  // A survey with answers.
  const survey = await make.feedback({ section_id: sky.talk.id, title: 'How is the course going?', intro: 'Three questions. Nobody sees who wrote what.' })
  const pace = await make.feedbackItem({
    activity_id: survey.id,
    type: 'rated',
    prompt: 'How is the pace?',
    is_required: true,
    options: {
      style: 'radio',
      choices: [
        { id: 'slow', text: 'Too slow', value: 1 },
        { id: 'right', text: 'Just right', value: 3 },
        { id: 'fast', text: 'Too fast', value: 5 },
      ],
    },
  })
  const liked = await make.feedbackItem({
    activity_id: survey.id,
    type: 'choice',
    prompt: 'What helped you?',
    options: {
      style: 'checkbox',
      choices: [
        { id: 'book', text: 'The short guide' },
        { id: 'quiz', text: 'The quiz' },
        { id: 'talk', text: 'Talking with others' },
      ],
    },
  })
  const change = await make.feedbackItem({ activity_id: survey.id, type: 'long_text', prompt: 'What should change?' })
  for (const [index, [a, b, c]] of (
    [
      [['right'], ['book', 'talk'], 'More evenings outside, please.'],
      [['fast'], ['book'], null],
      [['right'], ['quiz'], 'Nothing!'],
    ] as const
  ).entries()) {
    // Anonymous: no person and no hour with the answers.
    const response = await make.feedbackResponse({ activity_id: survey.id, submitted_at: day(0) })
    await make.feedbackRespondent({ activity_id: survey.id, user_id: student(index).id })
    await make.feedbackAnswer({ feedback_response_id: response.id, feedback_item_id: pace.id, value: a })
    await make.feedbackAnswer({ feedback_response_id: response.id, feedback_item_id: liked.id, value: b })
    await make.feedbackAnswer({ feedback_response_id: response.id, feedback_item_id: change.id, value: c })
  }

  // A glossary with an entry to approve.
  const glossary = await make.glossary(
    { section_id: sky.talk.id, title: 'Words of the night sky', intro: 'Add a word you met this week.' },
    { approves_by_default: false, allows_comments: true, display_format: 'full_author' },
  )
  const entry = (by: Person, concept: string, definition: string) =>
    make.glossaryEntry({ activity_id: glossary.id, user_id: by.id, concept, definition, is_whole_word: true, is_approved: by === teacher })
  const ecliptic = await entry(teacher, 'Ecliptic', 'The path the Sun seems to follow across the sky. The planets stay close to it.')
  await make.glossaryAlias({ glossary_entry_id: ecliptic.id, name: "Sun's path" })
  await entry(teacher, 'Magnitude', 'How bright something looks. A **smaller** number is brighter.')
  await entry(amara, 'Terminator', 'The line between day and night on the Moon. Craters are easiest to see there.')

  // A lesson with two ways through it. Practice, so it adds no column to the gradebook.
  const lesson = await make.lesson(
    { section_id: sky.practise.id, title: 'Star or planet?', intro: 'A short practice lesson. Your answers decide what you see next.' },
    { is_practice: true, shows_progress: true, default_feedback: true, allows_retakes: true, max_tries: 2 },
  )
  const row = (text: string, more: { points?: number; jump?: string; feedback?: string } = {}) => ({
    id: randomBytes(4).toString('hex'),
    text,
    match: '',
    feedback: more.feedback ?? '',
    points: String(more.points ?? 0),
    jump: more.jump ?? 'next',
  })
  const page = (type: string, title: string, body: string, answers: ReturnType<typeof row>[], position: number) =>
    make.lessonPage({ activity_id: lesson.id, type, title, body, answers, position })
  await page('content', 'A hint', 'Stars are so far away that our air makes them **twinkle**. Planets are close and shine steadily.', [row('Go on')], 1)
  const question = await page(
    'choice',
    'Which one is the planet?',
    'Think about what our air does to the light.',
    [
      row('The steady one', { points: 1, feedback: 'Planets are close, so their light stays steady.' }),
      row('The one that twinkles', { jump: 'this', feedback: 'Twinkling is what stars do.' }),
    ],
    2,
  )
  await page(
    'numeric',
    'How many planets?',
    'How many planets can you see without a telescope?',
    [row('5', { points: 1, feedback: 'Mercury, Venus, Mars, Jupiter and Saturn.' })],
    3,
  )
  const ways = [row('I want a hint'), row('I know this', { jump: String(question.id) })]
  await page('content', 'Look up', 'Two bright points stand in the west. One twinkles and one does not.', ways, 0)

  return accounts
}

if (import.meta.main) {
  if (config.production) throw new Error('The demo data must not be loaded on a live site.')
  const db = connect({ max: 1 })
  try {
    await migrate(db)
    const accounts = await demo(db, config.storage)
    const file = path.join(config.storage, 'demo-accounts.txt')
    await writeFile(file, `Demo accounts for this computer only. Do not use them on a live site.\n\n${accounts.join('\n')}\n`, { mode: 0o600 })
    console.log(`Demo accounts are listed in ${file}`)
  } finally {
    await db.destroy()
  }
}
