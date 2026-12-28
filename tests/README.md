# Tests

```
npx vitest run                         all tests
npx vitest run tests/forums            one part
npx vitest run -t "late work"          by name
```

They need a PostgreSQL server where they may make databases: `127.0.0.1:5440`, user `noodle`, no password. Another one: `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USERNAME`, `TEST_DB_PASSWORD`. All their databases start with `n2_test_`, and no other is ever touched. `node tests/kit/database.ts` removes them.

## A test

```ts
import { expect, test } from 'vitest'
import { makeKit } from '../kit/index.ts'

test('a student hands in, and the teacher is told', async () => {
  const t = await makeKit() // no rows, no files, no mails, the real time
  const course = await t.make.course({ title: 'Astronomy' })
  const student = await t.make.student(course)
  const teacher = await t.make.teacher(course)
  const essay = await t.make.assignment({ course_id: course.id, title: 'Moon diary' }, { word_limit: 300 })

  await t.at('2026-01-05 09:00') // UTC; the clock stands still from here
  await t.as(student).assignments.save({ activityId: essay.id, body: 'Three evenings.', uploads: [], statement: false })

  await t.jobs.all() // what waits, such as mails
  expect(await t.notices(teacher)).toEqual([expect.objectContaining({ url: `/assignments/${essay.id}` })])
  expect((await t.mails())[0]).toMatchObject({ to: teacher.email })
})
```

|                                                      |                                                                                                                                                                                                                      |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t.make.course({ ... })`                             | A row of any table. What is not given gets a sensible value, and rows it hangs on are made too. Names are those of the tables in the singular: `quizAttempt`, `calendarEvent`. A JSON column takes the value itself. |
| `t.make.quiz(activity, settings)`                    | An activity with its row of settings. Also `assignment`, `book`, `forum`, `lesson`, ...; the type file is `fileActivity`. `t.make.activity({ type })` for any type.                                                  |
| `t.make.question('numeric', { text, default_mark })` | A question with a version that fits its kind. `questionIn(quiz, kind)` puts it into a quiz.                                                                                                                          |
| `t.make.student(course)`                             | A person in this course. Also `teacher`, `assistant`; `administrator()`, `manager()`; `groupOf(course, people)`.                                                                                                     |
| `t.as(user).module.procedure(input)`                 | The API as this person. `null`: nobody is logged in.                                                                                                                                                                 |
| `t.http(user)`                                       | Whole requests: `get(url)`, `post(url, body)`, `upload(name, content)`. The last gives the note that a form sends along.                                                                                             |
| `t.ctx`, `t.ctxOf(user)`                             | To call functions directly, without and with a person.                                                                                                                                                               |
| `t.jobs.run('name', data)`, `t.jobs.all()`           | One job now; everything that waits.                                                                                                                                                                                  |
| `t.db`                                               | The database, for looking and for what no factory does.                                                                                                                                                              |

## Rights in one statement

```ts
const course = await t.make.course()
const { expectRights, teacher, otherStudent, group } = await t.everybody(course)

await expectRights((api) => api.courses.form({ courseId: course.id }), {
  guest: 'login',
  stranger: 404,
  student: 403,
  otherStudent: 403,
  assistant: 403,
  teacher: 'ok',
  manager: 'ok',
  administrator: 'ok',
})
```

`student` and `assistant` are in one group, `otherStudent` is in another, and the course has separate groups. Everybody is asked, from the one who may do least on, and the whole table is compared at once. The call can also be a request: `(_, person) => t.http(person).get(url)`. `'ok'` means that it did not fail; what it may show is a test of its own.

## Two people at the same moment

Transactions in a test are real ones:

```ts
const answers = await Promise.allSettled([t.as(one).resources.pick(last), t.as(two).resources.pick(last)])
```

## In the browser

```ts
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Program, startProgram } from '../browser/kit.ts'

let program: Program
beforeAll(async () => {
  program = await startProgram()
}, 180_000)
afterAll(() => program?.stop())

test('the course page', async () => {
  const visit = await program.open('teacher', { width: 390, dark: true })
  await visit.go('/courses/1')
  await visit.page.getByRole('button', { name: 'Edit' }).click()
  await visit.shot('course.png')
  expect(await visit.problems()).toEqual([])
})
```

It builds the screens when they changed, starts the program on a port and a database of its own with the data of `server/demo.ts`, and uses the Chrome of the PC. People: `admin`, `teacher`, `assistant`, `student1` to `student5`, or `null`. `problems()` gives errors in the console, answers from 400 on (`404: /api/site.hub`, a line for each question), requests that failed, fields, buttons, links and pictures without a name, and a page wider than its window.

## Good to know

- `LEFT OUT: server/modules/... cannot be loaded` means that this module is not finished, or has a mistake: the tests go on without it. A page that is not written yet fails only when it is opened. `npm run types` and `npm run build` are strict.
- `await t.at(...)` sets the clock of Node, of the queue and `now()` of the database. `current_timestamp` and `current_date` in SQL do not follow it.
- The program in the browser tests is the one for the web only. What waits, such as mails and copies of courses, is done by `await runWaiting(program.db)` from `server/core/jobs.ts`.
- Ids of two tables never look alike, so an id that went to the wrong place is found.
- A table without a factory in `tests/kit/make.ts` does not pass the type check.
- Passwords of people from `t.make.user()` are `testPassword`.
