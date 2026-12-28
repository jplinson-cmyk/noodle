# How Noodle 2 is built

TypeScript everywhere. One Node program serves a JSON API and the built React screens, a second one does the slow and planned work. PostgreSQL holds everything.

| Job | Tool |
|---|---|
| Server | Node 26 runs the .ts files itself (no build), Fastify, tRPC, zod |
| Database | PostgreSQL 16, Kysely, plain SQL migrations |
| Planned work | pg-boss |
| Screens | React 19 in the browser only (no React Server Components), React Router (declarative), TanStack Query, Tailwind 4, Radix, Heroicons |
| Tests | Vitest on a real PostgreSQL, playwright-core with the Chrome of the PC |

No other package without a strong reason. Versions are exact, at least a week old, install scripts are off.

## 1. Folders

```
server/main.ts, worker.ts     start the web program, the planned work
server/admin.ts, demo.ts      the first administrator; demo data, on an empty database too
server/core/                  used by every module (section 4)
server/db/                    client.ts, types.ts (generated: node server/db/types-make.ts), migrations/*.sql, migrate.ts
server/rights/                who may do what, one file per thing
server/modules/{name}/        module.ts, router.ts, more files
shared/                       zod schemas, constants and pure functions that server and browser both use
web/app/                      shell, router, api client
web/ui/                       the component kit; import from 'web/ui/index.ts'
web/modules/{name}/           index.tsx (routes, activity screens, blocks), pages
tests/kit/                    test tools; tests/{module}/*.test.ts; tests/browser/*.test.ts
```

Modules: accounts, people, messages, home, courses, content, site, directory, gradebook, assignments, questions, quizzes, forums, lesson, workshop, feedback, resources, knowledge, records, lti, groups, reports, backups, addons.

`server/modules/index.ts` and `web/modules/index.ts` list all of them already. A builder never edits these lists, `server/core`, `server/rights`, `web/app`, `web/ui` or another module; what is missing there is reported.

```
npm run build                             the screens, into dist/
npm run dev                               instead of building: Vite beside the server at NOODLE_SERVER (http://localhost:8091)
npm start                                 the web program; brings the database up to date first
node server/worker.ts                     the planned work
node server/admin.ts "Full Name" address  the first administrator, prints the link to choose a password
```

## 2. Rules for the code

- Node strips types only: no enum, no namespace, no parameter properties, no decorators. Imports end in .ts or .tsx. `import type` for types.
- Small functions in modules, no classes unless they hold state. Names as in the PHP version, so that both can be compared.
- `npm run types`, `npm run lint` and the tests of your part are clean when you finish.
- English texts straight in the code, plain words. No translation layer.
- Comment only a why that the code cannot show.
- A known limit gets `shortcut: <limit>, <when to change it>`.

## 3. Database

- The tables are those of Noodle 1 (`migrations/0001_noodle_1.sql`), so the data of an existing site can stay where it is. Later changes: `migrations/NNNN_name.sql`, one transaction each. Do not change a table without need.
- Times are `timestamp without time zone` in UTC. The client reads them as UTC `Date` and writes UTC, whatever the PC's time zone. In JSON they are ISO strings.
- `int8` and `numeric` arrive as numbers. `json` arrives parsed.
- Only Kysely or its `sql` tag with parameters. Never build SQL from strings.
- `inTransaction(ctx, async (ctx) => ...)` for every change of more than one row. Where two people can want the same last thing: `.forUpdate()`, or a unique key with `onConflict`.
- A list never asks one query per row. Lists that can grow are paged on the server.
- Deleted things have `deleted_at`; queries leave them out.

## 4. The core (the first argument is always `ctx`)

The types say the rest; this is what there is. Files are in `server/core` unless noted.

```ts
// context.ts, trpc.ts, errors.ts, http.ts
Context = { db, user: User | null, session, ip, memo, web }      PersonContext: user and session are there      systemContext(db)
inTransaction(ctx, async (ctx) => ...)      afterCommit(ctx, fn)      afterRollback(ctx, fn)      once(ctx, 'key', read)
router, person, open, loggedIn, always      // person is the rule. open: nobody has to be logged in. loggedIn: something is left to do first. always: also during maintenance
refuse(why?) 403      missing() 404      conflict(why) 409      fieldErrors({ title: 'This title is used already.' }) 400, shown at the field      found(row): the row, or 404
app.get('/x/:id', asPerson(async (ctx, request, reply) => ...))      asAnyone(...)      numberIn(request, 'id')      askedFor(request, 'name')

// module.ts
defineModule({ name, router, activityTypes, http, jobs, notices, menus, blocks, contentTables, peopleTables, ownData, erase, resets, nextStep, start, on })
emit(ctx, 'group.deleting', { groupId, courseId })      // on: { 'group.deleting': async (ctx, event) => ... }; the events are in Events
all('activityTypes')

// activities.ts
defineActivityType({ key, label, description, icon, category, defaults, settings (zod), load, save, ... })      // the rest has a default, see ActivityType
activityType(key) 404 when unknown      activityTypeOf(activity) never fails: a stand-in with missing: true
findActivity(ctx, id, courseId?)      createActivity(ctx, courseId, type, input)      changeActivity(ctx, activity, input)

// outline.ts: sections and activities of a course and their order
contents(ctx, course)      pages(ctx, course)      neighbours(ctx, course, activityId)      addSection, moveSection, placeActivity, duplicateActivity, deleteActivity, restoreActivity, ...

// what everybody uses
settings.get(ctx, 'site_name')      settings.change(ctx, { ... })      preferences.get(ctx, userId, name, otherwise)      preferences.set(ctx, userId, name, value)
audit(ctx, 'grade.updated', { subject: ['activity', id], courseId, data, userId })
notify(ctx, userIds, { type, title, body, url, courseId, mail, at, once, only, data })      // bell, mail and what people chose; the type is a NoticeType of the module
defineJob({ name, data (zod), run, failed, tries, minutes, every: '*/5 * * * *', when })      enqueue(ctx, 'job.name', data, { at, once })      // in the transaction of the change
sendMail(ctx, to, { subject, greeting, lines, button, ... })      limit(key, max, seconds)      tooMany(seconds)
time.toUtc(ctx, local, field)      time.forInput(ctx, moment)      time.show(ctx, moment)      time.zoneOf(ctx)      time.clockOf(ctx)
clean(text)      contains(column, search)      escapeHtml      slug

// files.ts, body-images.ts, download.ts, csv.ts
files.store(ctx, { to: ['activity', id], collection, upload, only, maxKb, course, field })      files.write      files.copy      files.of(ctx, 'activity', ids, collection)      files.remove(ctx, ...rows)      files.url(file)      files.view(file)
bodyImages.append(ctx, to, body, { upload, alt, field })      bodyImages.prune(ctx, owner, body)      bodyImages.copy(ctx, from, to, body)
startDownload(ctx, 'grades.downloaded', { courseId })      sendTable(reply, format, name, head, rows, separator?)      sendZip(reply, name, entries)      sendFile(...)
readCsv(text): { rows, numbers, separator }      // numbers: the number of each row as a spreadsheet shows it, for messages such as "Row 7: ..."

// completion.ts
viewed(ctx, activity)      record(ctx, activity, who, 'submitted')      forget(ctx, activity, who)      recheck(ctx, activity)      progress(ctx, courseIds, userId)      tracked(ctx, courseId)

// gradebook.ts: import * as gradebook
itemFor(ctx, activity)      updateItem(ctx, item, data)      record(ctx, item, studentId, points, { source, feedback, ... })      gradesChanged goes by itself
openColumn / closeColumn(ctx, activity)      deleteItem / restoreItem(ctx, item)      touch(ctx, grade): the same mark again, for newer work      tree(ctx, courseId)      total(ctx, courseId, userId, releasedOnly)      forStudent      students(ctx, course, groupId)      scalesFor, letters, shown
advanced-grading.ts: activeForm, markFrom, storePicks, results, saveForm

// groups.ts
limit(ctx, activity, 'submissions.user_id', groupId)      reaches(ctx, activity, userId)      choices(ctx, activity)      menu(ctx, activity): for <GroupMenu>, null without groups      limitCourse / courseChoices(ctx, course)      groupsOf(ctx, userId, courseId)

// availability.ts, own-dates.ts, calendar.ts
check(ctx, activity | section, userId): { open, shown, reasons }      state(ctx, activity, userId)      rights.activity.datesOf(ctx, activity, userId): with overrides and extensions
entries(ctx, from, to, courseId?)      deadlines(ctx, from, to)
```

An activity type answers the same questions as `App\Activities\ActivityType`. Its screens are registered in the browser under the same key. Four hooks are new, so that nothing outside checks for a type by name:

- `staffLinks(activity, ctx)`: the tabs for staff, as `{ label, url, also? }[]`. `also`: other addresses that belong to the tab.
- `leavesOut(ctx, activity)`: `{ title, description }` that the page around it hides.
- `opensDirectly(ctx, ids)`: which of these lead straight to `/activities/:id/open`. The module answers that address in its `http`.
- `rescore(ctx, activity, userId?)`: works the mark out again, after staff take back a mark they typed.

What the program itself answers: `core.start` (site, person, menus), `core.course({ courseId })` (title, menu and rights in a course), `core.activity({ activityId })` (title, type, course, section, tabs and rights of an activity). A page never asks its own module for these.

The module `content` has the page of every activity (`/activities/:activity`), its form, viewing and the tick: `content.activity`, `view`, `tick`, `newForm`, `editForm`, `create`, `change`. An activity type writes none of it.

## 5. Rights: asked on the server, every time

- Every procedure starts with a right: `allow(await course.update(ctx, theCourse))`. The screen hides what is not allowed, but that is comfort, not protection.
- `import { allow, isYes, onlyAllowed, activity, course, ... } from 'server/rights/index.ts'`. An answer is `'yes' | 'no' | 'missing' | { no: 'why' }`. 'missing' becomes 404. In a condition: `isYes(...)`, never the answer itself, because every answer is truthy.
- `activity.view`, `update`, `participate` (hand in, post), `complete`; `activity.within.view(ctx, activityId)` when you have only the number.
- An id from the browser is looked up inside its parent (this answer in this attempt of this person).
- Lists of people for staff go through `groups.limit`, one person through `groups.reaches`.
- Never send a field the person may not see (marks not released, right answers during an attempt, email addresses, hidden activities). Choose columns by name; never return a whole row of a person.

## 6. Security

- Log in: opaque token in a cookie (httpOnly, sameSite lax, secure on https), only its SHA-256 in the database. A new password ends all other sessions.
- Changes only by POST with JSON and an Origin that is this site. Uploads the same.
- Strict Content-Security-Policy: scripts only from this site, nothing inline.
- Text people wrote: React text or `<Markdown>`. `dangerouslySetInnerHTML` only inside `<Markdown>`. HTML in Markdown is not allowed through; links only http, https, mailto.
- Files of people are sent as downloads or in a sandbox, never as a page of this site.
- Limits on log in, codes, mails, searches and anything expensive.
- Addresses typed by people (calendar feeds, LTI) go only through `core/fetch-outside.ts`, which refuses the own network.
- Secrets in the database are encrypted with `core/secret.ts`. Nothing secret in logs.

`tests/core/security.test.ts` tries these with real requests to a running server: another Host (400), another Origin (403), another content type (415), a change by GET (405), a body that is too large (413), an old cookie after a new password (401). The limits themselves are in `server/app.ts`.

## 7. Screens

- Same addresses, same place for every button, same look as Noodle 1, light and dark, 320 px to wide.
- Only components of `web/ui` and names of colours (`bg-surface`, `text-ink`, `text-muted`, `border-line`, `bg-accent`). No hex values.
- `const course = useQuery(trpc.courses.show.queryOptions({ id }))`, then `<Load query={course}>{(course) => ...}</Load>`: it draws loading and errors. `whole` when the page is nothing without it. An empty list gets `<EmptyState>`.
- After any change everything on the screen is asked for again, so no page refreshes anything itself.
- A change without a form: `useMutation(trpc.x.y.mutationOptions(told))`; `told` shows the error as a message.
- Forms: `useForm(schema, trpc.x.y.mutationOptions(), { values, input, done, saved })`, `<Form form={form}>`, `<Input label="Title" {...form.field('title')} />`, `<Submit>`. Messages stand at the field. A button that is working is disabled.
- A table's search, filter, order and page live in the address: `useList`, `SearchField`, `SortHeader`, `Pagination`. Which group it shows: `<GroupMenu menu value onChange>`.
- `useUnsaved(dirty)` of `web/app/unsaved.ts` asks before somebody leaves with changes that are not saved: by a link, with Back or by closing the page.
- Every page sets its title and has one h1 (`<PageHeader>` does both), works with the keyboard, and every field has a label.
- Pages load when they are needed: `page: () => import('./page.tsx')`. The first download is about 370 kB in all; section 10 says what makes it grow.
- `useNumber('course')` reads the address, 404 when it is no number. `useHashTarget()` scrolls to #id once the answer is there.
- A module may draw the sections of a course in its own way where the course page only lists them: `places: { sectionList: () => import('./tiles.tsx') }`.
  The component gets `courseId`, `sections` (as `content.course` answers them, without General) and `children`, the usual list, which it returns for a course that is not its own.
- A page in a course: `useFrame({ courseId })` and `<CourseNav courseId={courseId} />`. A page of an activity, for staff too: `<ActivityPage activityId query heading="Submissions">{(data, activity) => ...}</ActivityPage>`, which draws title, breadcrumbs, tabs and the course around it.

## 8. Tests

`const t = await makeKit()` gives a clean database, `t.make.course()`, `t.as(user).assignments.submit({...})` (calls the API as that person) and `t.http(user)`. All of it: `tests/README.md`. For every module: the main road; every procedure for a guest, a stranger, a student, an assistant limited to a group, a teacher and an administrator; the rules of the PHP tests; and two people at the same moment where that matters. Port what the PHP tests check, not how.

## 9. How to build a module

The example is `resources` with the types page and link: `shared/resources.ts`, `server/modules/resources`, `web/modules/resources`, `tests/resources`, `tests/browser/resources.test.ts`. In this order:

1. **Read the PHP**: models, policies, Livewire components, views and tests of your part. The rules, the texts and the tests are the contract.

2. **shared/{module}.ts**: the zod schemas of the forms with their messages, and constants. The server and the form use the same schema.

```ts
export const linkSettings = z.object({ url: z.string().trim().min(1, 'Enter an address.').refine(isWebAddress, '...'), display: z.enum([...]) })
```

3. **server/modules/{module}/**: one file per thing (`page.ts`, `link.ts`), a thin `router.ts`, and `module.ts` that lists what there is. An activity type:

```ts
export const pageType = defineActivityType<PageSettings>({
  key: 'page', label: 'Page', description: '...', icon: 'document-text', category: 'resource',
  defaults, settings: pageSettings,
  load: async (ctx, { id }) => ({ ...defaults, ...(await read(ctx, id)) }),
  async save(ctx, { id }, settings) { ... },      // already in a transaction, the right is asked, the settings are checked
})
```

4. **Procedures**: input, find it, ask for the right, answer with chosen fields.

```ts
page: person.input(z.object({ activityId: z.number().int().min(0) })).query(async ({ ctx, input }) => {
  const activity = await findActivity(ctx, input.activityId)
  if (activity.type !== 'page') missing()
  allow(await rights.view(ctx, activity))
  return ...
}),
```

5. **module.ts**: `contentTables: { pages: ['activities', 'activity_id'] }` for backups, `peopleTables`, `ownData` and `erase` for what people did, `menus` for its links.

6. **web/modules/{module}/index.tsx**: `defineScreens({ routes, activities, blocks, places })`. A type has a `page` (what stands under the title) and `settings` (its fields in the form of the activity):

```tsx
export default function Page({ activityId }: { activityId: number }) {
  const page = useQuery(trpc.resources.page.queryOptions({ activityId }))
  return <Load query={page}>{({ body }) => <Markdown text={body} />}</Load>
}
export default function LinkSettingsForm({ form }: { form: BoundForm }) {
  return <Input label="Address" required {...form.field('url')} />
}
```

7. **Tests**: the main road, what is refused, `expectRights` for every procedure, and the screens on a phone in the dark and on a wide screen in the light, each with `expect(await visit.problems()).toEqual([])`.

8. **Done** when `npx tsc --noEmit`, `npx biome check .` and your tests are clean, and you have looked at your own screenshots.

## 10. Traps

- **zod in the first download.** Whatever `web/app` or `web/ui` imports is loaded before the log in page. A file of `shared` with a schema in it brings zod along, so constants for the frame stand in files without one (`shared/initials.ts`, `shared/start.ts`). `import type` costs nothing.
- **An answer about a right is a text.** `if (await course.update(...))` is always true. `allow(...)` or `isYes(...)`.
- **`ctx` inside a transaction is another one.** `inTransaction(ctx, async (ctx) => ...)`: use the inner one, or the query runs outside and can wait for itself forever.
- **`ctx.memo`** keeps what was read once in a request. After you change it in the same request, `forget(ctx)` of that file or `ctx.memo.delete(key)`.
- **Dates of one person.** `activity.due_at` is not what counts: overrides and extensions do. `rights.activity.datesOf`, never the column. A closed activity with an extension is open.
- **A picture or file of an activity** is copied, backed up and guarded by its row in `files`. Text that points at it needs `duplicate` of its own, as page has.
- **A form keeps following the server** until somebody types. Give `useForm` the answer itself as `values`; do not copy it into state.
- **Every field of the schema is sent.** A field with `z.preprocess` is required, also when it is empty: send `null` or `''`.
- **`defaults` in a const of its own.** A type that reads `pageType.defaults` inside its own definition does not pass the type check.
- **GET changes nothing**, so opening a page is a change of its own: `content.view` is a mutation that the page of the activity sends. Your page does not. One exception: a page of a quiz ends an attempt whose time is up, as the job of every minute does.
- **`to` and `href`.** `to` is a page of the program, `href` an address that the server answers, such as a download. A new one of the second kind also goes into `shared/from-server.ts`; `tests/core/from-server.test.ts` names one that was forgotten.
- **The clock.** `now()` in SQL and `new Date()` follow `t.at()` in tests; `current_timestamp` and `current_date` do not.
- **A name for a test to find** is what a screen reader hears: two flex children give "Done : title". Prefer `/^Done/`.
- **`process.kill` on Windows** ends a program at once: nothing in an exit handler runs there.
- **A busy PC.** With several builders at work a test that starts Node takes 40 seconds. Give such a test its own time limit, and look at the load before you look for a fault. "Too many clients" means that the throwaway PostgreSQL has its 100 connections in use: stop your trial server while tests run, and run the test again.
