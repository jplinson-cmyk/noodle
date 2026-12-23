# Changelog

Every release of Noodle, newest first. Versions follow [Semantic Versioning](https://semver.org):
the first number changes when an update needs work from you, the second when something is added,
the third when something is repaired.

## In progress

- **Phase 2, plugins:** add activities and blocks made by others, and learning games.
- **Phase 3, themes:** change the whole look of a site by installing a theme.

## 1.0.1 - 2026-12-23

Makes compulsory two-step sign-in safe to turn on. Update before you require it.

### Security

- Who still has to set up two-step sign-in, or choose a new password, no longer sees messages and notifications on pages that stay open, such as the front page.
- Turning on two-step sign-in logs the person out on every other device, and ends "Keep me logged in" there.
- The key of an unfinished set-up only shows in the browser that started it.

### Repaired

- A code typed with a space, such as `123 456`, now works when you log in.
- A log in that waits for its code while an administrator resets two-step sign-in goes back to the log in page. It used to end in an error page.
- A refused code now says what to do.

### Changed

- **Use another phone:** people who must use two-step sign-in can move it to a new phone themselves.
- The setting names course assistants too. They were already included.
- The README explains the way back in when the only administrator is locked out.

## 1.0.0 - 2026-12-23

The first release: the complete learning platform.

### Included

- **Courses:** sections, course index, completion, badges, groups, enrolment, backup, restore and copy.
- **Activities:** assignment, quiz with question bank, forum, lesson, workshop, wiki, glossary, database, feedback, choice, external tool, and pages, files, folders, links and books.
- **Marks:** gradebook, rubrics and marking guides, overrides, import, export and reports.
- **People:** dashboard, calendar, messages, notifications, profiles, private files, cohorts and roles.
- **Administration:** accounts, course categories, appearance, logs, policies, privacy requests and scheduled tasks.
- **Set-up on Windows:** the first start downloads the packages, makes the database and asks for the administrator.
- **Daily backup** of the whole site, and a restore that rebuilds it on another PC.

### Security

- Our own review with the OWASP Top 10 and ASVS as a guide, with automatic tests in `tests/Feature/Review`. This is not a certificate.
- Pages tell the browser to refuse scripts from other sites and to stay out of other sites' frames.
- New passwords are checked against lists of leaked passwords. Only the first five characters of a scrambled form leave the server.

### Not included

- H5P, SCORM, video meetings and AI features.
- Roles of your own. The built-in roles are fixed.
