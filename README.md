<p align="center"><img src=".github/images/logo.svg" alt="Noodle logo" width="96"></p>
<h1 align="center">Noodle</h1>
<p align="center">A complete learning platform for schools, trainers and teams.<br>Courses, quizzes, assignments, marks and messages in one place, on your own computer or server.</p>
<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.1-0f6cbf" alt="Version 1.0.1">
  <img src="https://img.shields.io/badge/license-MIT-2e7d32" alt="MIT license">
  <img src="https://img.shields.io/badge/PHP-8.3-777bb4" alt="PHP 8.3">
  <img src="https://img.shields.io/badge/Laravel-13-ff2d20" alt="Laravel 13">
  <img src="https://img.shields.io/badge/PostgreSQL-16-336791" alt="PostgreSQL 16">
</p>
<p align="center">
  <a href="#set-up-on-windows">Set up</a> ·
  <a href="#requirements">Requirements</a> ·
  <a href="#tech-stack">Tech stack</a> ·
  <a href="#backups">Backups</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

![A course page with its index, progress bar and activities](.github/images/course.png)

> [!NOTE]
> **Plugins and themes are still in progress.** They come in the next phases. See the [roadmap](#roadmap).

## What you can do with it

| Area | What is in it |
|---|---|
| **Courses** | Sections, course index, completion, badges, groups, enrolment, backup, restore and copy |
| **Activities** | Assignment, quiz with question bank, forum, lesson, workshop, wiki, glossary, database, feedback, choice, external tool (LTI), pages, files, folders, links and books |
| **Marks** | Gradebook, rubrics, marking guides, overrides, import, export and reports |
| **People** | Dashboard, calendar, messages, notifications, profiles, private files, cohorts and roles |
| **Administration** | Accounts, course categories, appearance, logs, policies, privacy requests and scheduled tasks |

## Screenshots

| | |
|---|---|
| ![Dashboard of a student](.github/images/dashboard.png)<br>**Dashboard:** timeline, recent items and calendar | ![Quiz page with earlier attempts](.github/images/quiz.png)<br>**Quiz:** attempts, marks and review |
| ![Grader report of a teacher](.github/images/gradebook.png)<br>**Gradebook:** every mark of the class in one table | ![Course page in edit mode](.github/images/course-editing.png)<br>**Edit mode:** teachers change the course on the page itself |
| ![Month calendar](.github/images/calendar.png)<br>**Calendar:** deadlines, course events and your own | ![Course page in dark mode](.github/images/dark.png)<br>**Dark mode:** each person can choose |

<p align="center"><img src=".github/images/phone.png" alt="Course page on a phone" width="260"><br><b>Works on a phone</b></p>

The people in these pictures are made up.

## Requirements

| You need | Version | Why |
|---|---|---|
| Windows, 64-bit | 10 or 11 | For the one-click start. Other systems: see [Set up from source](#set-up-from-source) |
| PHP | 8.3 or newer | Runs Noodle |
| PostgreSQL | 16 | Stores everything |
| Composer | 2 | Downloads the PHP packages on the first start |
| Internet connection | | For the first start, for updates, and to check new passwords against leaked ones |
| Free disk space | 1 GB | Plus room for uploads. The disk for backups needs at least 2 GB free |

Noodle works in current versions of Chrome and Edge. Firefox and Safari should work but are not tested yet.

## Set up on Windows

Plan about 30 minutes. Most of it is waiting for downloads.

### 1. Install four programs

Open **PowerShell** from the Start menu and run these lines one by one:

```powershell
winget install --id PHP.PHP.8.3
```

```powershell
winget install --id Microsoft.VCRedist.2015+.x64
```

```powershell
winget install --id PostgreSQL.PostgreSQL.16 --interactive
```

The PostgreSQL installer asks for a password. Choose a strong one and keep it. Noodle makes its own separate database and never needs it. Keep everything else as it is, and untick **Stack Builder** on the last page.

Then install **Composer** with `Composer-Setup.exe` from [getcomposer.org/download](https://getcomposer.org/download/). If it asks for PHP, choose the PHP 8.3 you just installed.

### 2. Download Noodle

This repository is private, so sign in to GitHub with an account that was invited.

1. Open **Releases** on the right side of this page and download `noodle-1.0.1.zip`.
2. Right-click the file, choose **Properties**, tick **Unblock** and choose **OK**. Without this, Windows may refuse to start it.
3. Unpack it in your own user folder, `C:\Users\your name`. That makes the folder `noodle` there. Do not use the desktop or Documents when OneDrive copies them.

### 3. Start it

Double-click **`start-noodle.cmd`** in the folder `noodle`. The first start takes 5 to 10 minutes and does this by itself:

1. It downloads the PHP packages.
2. It makes a database of its own, with its own password, that only this PC can reach.
3. It asks for the name and email address of the administrator.
4. It opens a page where you choose your password.

After that you are ready to log in at **http://localhost:8090**. Later starts take a few seconds.

### Every day

- **Start:** double-click `start-noodle.cmd`.
- **Stop:** close the three Noodle windows. The database keeps running quietly until the PC shuts down.
- **Never delete or move `storage\postgres`.** All courses, people and marks are in it.

## Settings

Settings are in the file `.env` in the Noodle folder. The first start makes it. Restart Noodle after a change.

| Setting | What it does |
|---|---|
| `BACKUP_FOLDER` | Folder for the daily backup, best on another disk |
| `MAIL_MAILER`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_SCHEME`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM_ADDRESS` | Your mail service. Set `MAIL_MAILER=smtp`, and `MAIL_SCHEME=smtps` when the port is 465. Until then Noodle sends no email |
| `APP_URL` | The address of the site |

Everything else, such as the name, the colours, who can register and the password rules, is on the page **Site administration**.

> [!IMPORTANT]
> `.env` holds the key and the database password of your site. Never share it, and never upload it.

## Backups

Set a folder in `.env`, for example:

```ini
BACKUP_FOLDER="E:/Noodle backups"
```

Noodle then makes one zip a day while it is running, with the database, the uploads, the settings and the program. It keeps at least the last 14. With less than 2 GB free on that disk it makes none, and **Site administration** then shows a warning.

**To restore:**

1. Restart the PC, so that no other copy of Noodle is running.
2. Unpack the backup in a new, empty folder with a short name.
3. Double-click `start-noodle.cmd` in it. After about a minute the site opens, and everybody logs in again.

More help is in `how-to-restore.txt` in the backup folder.

A backup is not encrypted and holds everything, passwords of the server included. Keep it somewhere only you can reach, and keep a second copy outside the building.

## Update to a new version

1. Close the three Noodle windows.
2. Make a copy of your newest backup in a safe place.
3. Download the new zip from **Releases**, unblock it, and unpack it in the same place as the first time. Choose **Replace**. Your courses, uploads and `.env` are not in the zip, so they stay.
4. Double-click `start-noodle.cmd`. It downloads the new packages and updates the database.

## Set up from source

For developers. You also need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.18, 24.11, 26 or newer.

**On Windows**, in PowerShell. Check first that `php -v` shows 8.3. `composer install` can take 5 to 10 minutes:

```powershell
git clone https://github.com/jplinson-cmyk/noodle.git
cd noodle
$env:PHPRC = "$PWD\dev\noodle.ini"
composer install
npm ci
npm run build
.\start-noodle.cmd
```

**On Linux or macOS**, with an empty PostgreSQL 16 database of your own. Not tested by hand yet:

```bash
git clone https://github.com/jplinson-cmyk/noodle.git
cd noodle
cp .env.example .env
# Now fill in DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME and DB_PASSWORD in .env.
# On a real site, also set APP_ENV=production, APP_DEBUG=false and LOG_LEVEL=warning.
composer setup
php artisan noodle:admin "Full Name" "name@example.com"
php artisan queue:work &
php artisan schedule:work &
php artisan serve --port=8090
```

**Demo courses and people**, only for trying things out. Set `APP_ENV=local` in `.env` first. Noodle refuses them on a real site:

```powershell
php artisan db:seed
```

The demo log ins are then in `storage/app/demo-accounts.txt`.

**Tests.** They use a database in memory, so your data is safe:

```powershell
composer test
```

## Tech stack

| Part | Made with |
|---|---|
| Language | PHP 8.3 |
| Framework | [Laravel 13](https://laravel.com) |
| Pages that react without reloading | [Livewire 4](https://livewire.laravel.com) with Alpine.js |
| Buttons, forms and menus | [Flux](https://fluxui.dev) (free edition) |
| Styling | [Tailwind CSS 4](https://tailwindcss.com) |
| Log in, two-step codes | [Laravel Fortify](https://laravel.com/docs/fortify) |
| Database | [PostgreSQL 16](https://www.postgresql.org) |
| Building the styles and scripts | [Vite](https://vite.dev) |
| Tests and code style | [PHPUnit 12](https://phpunit.de), [Pint](https://laravel.com/docs/pint) |

### Where to find things

| Folder | What is in it |
|---|---|
| `app` | The program, one folder per subject, such as `Quizzes`, `Grades` and `Forums` |
| `resources/views` | The pages |
| `routes/modules` | The addresses of the pages |
| `database/migrations` | The structure of the database |
| `tests` | The automatic tests |
| `dev` | PHP settings, and the script that makes or restores the database |

## Security

- Two-step log in, limits on log in tries, and a warning by email when a password changes.
- Every page and action checks on the server what the person may do.
- **Site administration** warns when something is not safe yet, such as a missing certificate or backup.

Found a weakness? Report it privately to the owner of this repository, not in a public issue.

### Before real people use it

1. Put it on a real web server with HTTPS. The one-click start is for one PC.
2. Set up a mail service and a backup folder in `.env`.
3. Turn on two-step log in for administrators and teachers.
4. Let somebody independent test the security. No software is 100% secure.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Noodle needs PHP 8.3" or "PostgreSQL 16" | Install it with the command on the screen, close the window and start again |
| "The packages could not be downloaded" | Check the internet connection and that Composer is installed, then start again |
| "Another copy of Noodle is still running" | Restart the PC, then open only one |
| The browser opens before Noodle is ready | Wait five seconds and reload the page |
| PHP is installed, but Noodle still asks for it, or `VCRUNTIME140.dll` is missing | Run the second command of step 1 again |
| "This folder holds a database, but the settings file .env is missing" | Put `.env` back from your newest backup |
| Somebody lost the phone for two-step log in | A recovery code works too. Without one, an administrator opens that person under **Site administration → Users** and chooses **Reset two-step sign-in**. If the only administrator is locked out, see [below](#the-only-administrator-is-locked-out) |
| Something else | Read the text in the Noodle window first. Then look at the end of the newest `laravel` file and of `postgres.log` in `storage\logs` |

### The only administrator is locked out

Make a second administrator on the PC itself. Start Noodle, open **PowerShell**, and run these lines with your own folder and name, and an email address that has no account yet:

```powershell
cd "C:\Users\your name\noodle"
```

```powershell
& "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\PHP.PHP.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe\php.exe" -c dev\noodle.ini artisan noodle:admin "Full Name" "name@example.com"
```

Open the link it shows, choose a password, and set up two-step log in for the new account. Then open the first administrator under **Site administration → Users** and choose **Reset two-step sign-in**.

## Roadmap

| Phase | What | Status |
|---|---|---|
| 1 | The learning platform | Done since version 1.0.0 |
| 2 | **Plugins:** activities and blocks made by others, and learning games | In progress |
| 3 | **Themes:** change the whole look of a site | In progress |

What changed in each version is in the [changelog](CHANGELOG.md).

## License

Noodle has the [MIT license](LICENSE). Parts made by others keep their own licence, see the [notices](THIRD-PARTY-NOTICES.md). One of them, Flux, is not MIT. The download leaves its program files out, and the first start gets them from the makers. Read [its terms](https://fluxui.dev) before you share a changed copy.

Noodle is an independent project with its own code. It is not connected with Moodle or any other learning platform.
