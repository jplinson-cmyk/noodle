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

`server/modules/index.ts` and `web/modules/index.ts` list all of them already. A builder never edits these lists, `server/core`, `server/rights`, `web/ui` or another module; what is missing there is reported.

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

```ts
type Context = { db: Db; user: User | null; session: Session | null; ip: string }   // jobs use systemContext()

// server/core/trpc.ts
router, open, person        // open: nobody has to be logged in. person: logged in, active, account ready; ctx.user is set
// server/core/errors.ts
refuse()                    // 403: may see it, may not do it
missing()                   // 404: does not exist, or the person may not know that it exists
fieldErrors({ title: 'This title is used already.' })     // shown under the field
// server/core/module.ts
defineModule({ name, router, activityTypes, http, jobs, notices, menus, blocks, contentTables, peopleTables, ownData, erase, resets })
settings.get(ctx, 'site_name') / settings.change(ctx, {...})
audit(ctx, 'grade.updated', { subject: ['activity', id], courseId, userId, data })
notify(ctx, userIds, { type, title, body, url, courseId })          // bell, mail and preferences
enqueue(ctx, 'job.name', data)                                      // in the same transaction as the change
files.store(ctx, {...}) / files.remove / files.url                  // checks kind and size by content
sendTable(reply, format, name, head, rows)                          // csv, xlsx; safe against formulas
time.toUtc / time.show / time.zoneOf(ctx)
activityType(key), activityTypeOf(activity)                         // the second never fails: MissingType
completion.record(ctx, activity, userId, 'submitted'), completion.forget
gradebook.itemFor, updateItem, record, total, students
groups.limit, groups.reaches, groups.choices
availability.check(ctx, activity | section, userId)
```

An activity type is `defineActivityType({ key, label, icon, category, defaults, settings (zod), load, save, completionRules, submitters, duplicate, ... })`, the same questions as `App\Activities\ActivityType`. Its screens are registered in the browser under the same key.

## 5. Rights: asked on the server, every time

- Every procedure starts with a right: `allow(await course.update(ctx, theCourse))`. The screen hides what is not allowed, but that is comfort, not protection.
- `server/rights` answers `'yes' | 'no' | 'missing'`. 'missing' becomes 404.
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

## 7. Screens

- Same addresses, same place for every button, same look as Noodle 1, light and dark, 320 px to wide.
- Only components of `web/ui` and names of colours (`bg-surface`, `text-ink`, `text-muted`, `border-line`, `bg-accent`). No hex values.
- `const course = useQuery(trpc.courses.show.queryOptions({ id }))`. Every page has a loading, an empty and an error state (`<Load query={...}>`).
- Forms: `useForm(schema, mutation)` from the kit. Messages stand at the field. A button that is working is disabled.
- A table's search, filter, order and page live in the address.
- Every page sets its title, has one h1, works with the keyboard, and every field has a label.
- Pages load when they are needed (`lazy`).

## 8. Tests

`const t = await makeKit()` gives a clean database, `t.make.course()`, `t.as(user).assignments.submit({...})` (calls the API as that person) and `t.http(user)`. For every module: the main road; every procedure for a guest, a stranger, a student, an assistant limited to a group, a teacher and an administrator; the rules of the PHP tests; and two people at the same moment where that matters. Port what the PHP tests check, not how.
