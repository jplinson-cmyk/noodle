# Plugins and themes

Extra parts that a site adds and removes by itself, under Site administration > Plugins > Add-ons. Noodle works without them.
`node dev/addons.ts` checks and packs everything here. `plugins/checklist` is the example of a whole plugin: copy its shape.

## A plugin: plugins/{id}/

| File | What it is |
|---|---|
| `noodle.json` | id, name, kind `plugin`, version, needs (oldest Noodle), description, author, licence |
| `server/module.ts` | `export default defineModule({ name: '{id}', ... })`, the same as every module of Noodle ([ARCHITECTURE.md](../ARCHITECTURE.md)) |
| `server/**`, `shared/**` | Its other files. `.ts` that Node runs itself, so no enums and no build |
| `web/index.tsx` | `export default defineScreens({ routes, activities, blocks, ... })`. Built into one file |
| `migrations/0001_tables.sql` | Its tables. Without a way back: removing with data drops them |
| `README.md`, `LICENSE.txt` | What it does, what is in a course backup, what erasing and a reset delete; your licence |

1. Choose an id: 3 to 20 small letters. Copy the checklist, and change `noodle.json` and all names.
2. Write the tables, then `server/tables.ts`: `ctx.db` does not know them, and `tables(ctx)` does.
3. Write the server. End `server/router.ts` with `export type Api = typeof yourRouter`.
4. Write the screens. `web/api.ts` makes `trpc` for your router: `trpc.show.queryOptions(...)`, without the id in front.
5. Test it in `tests/addons/{id}.test.ts`. `withPlugin(module)` turns it on for that file: `npx vitest run tests/addons/{id}.test.ts`.
6. Run `node dev/addons.ts`. It writes the zips to `release/` and the sum of your version to `server/modules/addons/official.json`. Save that file in git: a site accepts only what is in it.
7. Install `release/plugin-{id}-{version}.zip` on a site of your own, and look at every page: light and dark, 390 pixels wide, and with only the keyboard.

## What it may use

- On the server `server/core/**`, `server/rights/**`, `shared/**` and the packages of Noodle, imported from where the source stands: `'../../../../server/core/errors.ts'`.
- In the screens what `web/app/for-plugins.ts` lists: `web/ui/index.ts`, most of `web/app`, React, the router, the queries and zod.
- Types from anywhere (`import type`), because they are gone when it runs.
- Its own names only, all starting with its id: tables and activity types and blocks `{id}` or `{id}_more`, notices `{id}.more`, jobs `{id}-more`, pages `/addons/{id}/...`. Noodle puts `/addons/{id}` in front of what `http` listens to.
- Not `start` and not `nextStep`, because every page waits for those.

## Traps

- **Rights.** Ask in every procedure, and look up every id inside its parent. A plugin can do whatever Noodle can, so a mistake here is a hole in the site.
- **Backup.** Every table goes into `contentTables` or `peopleTables`, or its rows are missing after a restore. TypeScript does not know their names: `as object as CourseTables`.
- **People.** A table with a user in it needs `ownData`, `erase`, and for an activity `reset`.
- **Completion.** After a change that can finish an activity, call `record` or `forget` in the same transaction, and lock first when two requests can come at one moment.
- **Data that is gone.** After "remove with data" and "restore from Deleted items" an activity has no rows of yours. Every page has to open then too.
- **Changes on the server** are followed by a new read of every query on the page. Do not write that yourself.
- **Look.** Use the kit. A Tailwind class works when Noodle has it, or when it was there when the program was built; a class of your own in a site that is older than your plugin does nothing. No `<style>` and no script in the page: the browser refuses both.
- **Migrations.** Never change one that somebody has. Add the next number, and make it work with data in the tables. They run in one transaction with the installation.
- **Loading.** Do nothing while a file is loaded: no timers, no files, no questions. An error there, or outside a request later, turns the plugin off.
- **Versions.** Every change of a file, also of the README, gives another sum, and a newer Vite can too. Raise the version for every one that is published. Nobody had this version yet? Take its line out of `official.json` and run the script again.
- **Line ends.** Save with LF. The script refuses Windows line ends.
- **After a change** a site needs the new zip. To see changes at once, test with vitest: a running program keeps the code that it loaded.

## A theme: themes/{id}/

Only `noodle.json`, `README.md` and `LICENSE.txt`, with a picture `themes/{id}.png` beside the folder for the list of releases. No code and no css.

- `light` and `dark` each have eight colours as `#1a2b3c`: accent, link, paper, surface, sunk, ink, muted, line.
- `choices` has one of each: topbar plain/line/accent, corners, width, cards, heading, font and login. `server/modules/addons/theme.ts` has them all.
- Text needs a contrast of 4.5 on what is behind it, and buttons carry white text. The script and the site say which colour is wrong.
- A site accepts any theme that passes, also one that is not from here.
