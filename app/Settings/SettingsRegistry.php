<?php

namespace App\Settings;

use App\Courses\Categories;
use App\Support\LocalTime;
use Closure;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * The settings pages of Site administration. App\Livewire\Admin\SiteSettings draws any of them at route admin.settings.page.
 *
 * A page has tab, group, label, order and fields. A field has type, label, help, rules and options (a closure, value => label).
 * Types: text, email, textarea, number, bool, select, colour, datetime, image, slots (up to three choices in order) and menu (links).
 * Every key must be in Settings::DEFAULTS. `each` holds rules for what is inside a list.
 */
final class SettingsRegistry
{
    /** @return array<string, array{tab: string, group: string, label: string, order: int, fields: array<string, array<string, mixed>>}> */
    public static function pages(): array
    {
        $minutes = fn (int $max) => ['required', 'integer', 'min:1', "max:{$max}"];

        return [
            'site' => self::page('General', 'Site', 'Site settings', 10, [
                'site_name' => self::field('text', 'Full site name', 'Shown in the top bar, page titles and emails.', ['required', 'string', 'max:100']),
                'site_short_name' => self::field('text', 'Short site name', 'Used where there is little room.', ['nullable', 'string', 'max:30']),
                'support_email' => self::field('email', 'Help email', 'Shown to people who need help.', ['nullable', 'email', 'max:255']),
                'max_upload_mb' => self::field('number', 'Largest upload (MB)', 'Applies to every file. This server allows up to '.self::serverLimitMb().' MB.', ['required', 'integer', 'min:1', 'max:'.self::serverLimitMb()]),
            ]),
            'front-page' => self::page('General', 'Site', 'Front page settings', 20, [
                'front_summary' => self::field('textarea', 'Front page summary', 'A welcome text. You can use Markdown.', ['nullable', 'string', 'max:20000']),
                'front_items_guest' => self::field('slots', 'Front page for visitors', 'What people see before they log in, in this order.', ['array', 'max:3'], self::frontItems(...), ['*' => ['nullable', 'in:'.implode(',', array_keys(self::frontItems()))]]),
                'front_items_user' => self::field('slots', 'Front page when logged in', 'Leave all three empty to show the same as visitors see.', ['array', 'max:3'], self::frontItems(...), ['*' => ['nullable', 'in:'.implode(',', array_keys(self::frontItems()))]]),
                'front_category_depth' => self::field('number', 'Category levels', 'How many levels of categories the list shows.', ['required', 'integer', 'min:1', 'max:5']),
                'front_courses_per_page' => self::field('number', 'Courses per page', 'More courses go to the next page.', ['required', 'integer', 'min:1', 'max:100']),
            ]),
            'location' => self::page('General', 'Location', 'Location settings', 30, [
                'timezone' => self::field('select', 'Default time zone', 'Used for anyone who has not chosen their own.', ['required', 'timezone'], self::timezones(...)),
                'force_timezone' => self::field('bool', 'Force the default time zone', 'Everyone uses the site time zone and cannot choose another.'),
                'default_country' => self::field('select', 'Default country', 'Filled in on new accounts.', ['nullable', 'string', 'size:2'], Countries::all(...)),
                'default_city' => self::field('text', 'Default city', 'Filled in on new accounts.', ['nullable', 'string', 'max:100']),
            ]),
            'security' => self::page('General', 'Security', 'Site security settings', 40, [
                'force_login' => self::field('bool', 'Ask everyone to log in', 'Visitors go straight to the log in page and never see the front page.'),
                'password_min_length' => self::field('number', 'Shortest password', 'Number of characters. Longer is safer.', ['required', 'integer', 'min:8', 'max:64']),
                'password_require_mixed' => self::field('bool', 'Ask for mixed characters', 'A new password needs a capital letter, a small letter, a number and a symbol.'),
                'password_check_breached' => self::field('bool', 'Refuse leaked passwords', 'Checks a new password against a public list of leaked ones. The password itself is never sent.'),
                'lockout_attempts' => self::field('number', 'Log in tries', 'After this many tries the person has to wait.', ['required', 'integer', 'min:3', 'max:100']),
                'lockout_minutes' => self::field('number', 'Waiting time (minutes)', 'How long the tries are counted.', $minutes(1440)),
                'session_timeout_minutes' => self::field('number', 'Log out after (minutes)', 'Time without any activity before a person is logged out. Whoever ticked "Keep me logged in on this device" stays logged in.', ['required', 'integer', 'min:5', 'max:43200']),
                'post_edit_minutes' => self::field('number', 'Time to edit forum posts (minutes)', 'How long people can change their own post after sending it.', ['required', 'integer', 'min:0', 'max:43200']),
            ]),
            'sign-in' => self::page('General', 'Security', 'Sign-in and registration', 50, [
                'registration_open' => self::field('bool', 'People can create their own account', 'When off, only invited people can join.'),
                'allowed_email_domains' => self::field('text', 'Allowed email domains', 'Separate them with commas, such as school.example. Empty allows all.', ['nullable', 'string', 'max:1000']),
                'denied_email_domains' => self::field('text', 'Refused email domains', 'Separate them with commas.', ['nullable', 'string', 'max:1000']),
                'registration_notice' => self::field('textarea', 'Registration notice', 'Shown above the registration form. You can use Markdown.', ['nullable', 'string', 'max:5000']),
                'login_instructions' => self::field('textarea', 'Log in instructions', 'Shown on the log in page. You can use Markdown.', ['nullable', 'string', 'max:5000']),
                'two_factor_policy' => self::field('select', 'Two-step sign-in', 'People who must use it are sent to set it up.', ['required', 'in:optional,staff,everyone'], fn () => [
                    'optional' => __('Optional'), 'staff' => __('Required for administrators, managers, teachers and assistants'), 'everyone' => __('Required for everyone'),
                ]),
            ]),
            'features' => self::page('General', 'Features', 'Advanced features', 60, [
                'completion_enabled' => self::field('bool', 'Completion tracking', 'Courses can track which activities a person has finished.'),
                'linear_navigation' => self::field('bool', 'Previous and Next activity', 'Shows a bar at the foot of each activity that leads through the course.'),
                'messaging_enabled' => self::field('bool', 'Messaging', 'People can send each other messages.'),
                'my_courses_enabled' => self::field('bool', 'My courses page', 'Shows My courses in the top bar.'),
                'students_see_participants' => self::field('bool', 'Students see participants', 'Students can open the list of people in their course.'),
                'allow_guest_access' => self::field('bool', 'Guest access', 'Teachers can open a course to visitors who are not enrolled.'),
                'default_email_notifications' => self::field('bool', 'Email notifications for new people', 'Each person can change this later.'),
            ]),
            'course-defaults' => self::page('Courses', 'Courses', 'Course default settings', 30, [
                'course_default_category' => self::field('select', 'Category', 'Where a new course goes unless another is chosen.', ['nullable', 'integer', 'exists:categories,id'], Categories::options(...)),
                'course_default_published' => self::field('bool', 'Show new courses to students', 'When off, a new course starts as a draft.'),
                'course_default_show_grades' => self::field('bool', 'Show the gradebook to students', 'The starting choice for a new course.'),
                'course_default_completion' => self::field('bool', 'Track completion', 'The starting choice for a new course.'),
                'course_default_end_after_days' => self::field('number', 'Course length (days)', 'Sets the end date of a new course. Empty means no end date.', ['nullable', 'integer', 'min:1', 'max:3650']),
            ]),
            'backup-defaults' => self::page('Courses', 'Backup', 'Automatic backups', 60, [
                'backup_auto' => self::field('bool', 'Back up courses every night', 'Makes a backup of each course that changed.'),
                'backup_keep' => self::field('number', 'Backups to keep', 'Older automatic backups of the same course are deleted.', ['required', 'integer', 'min:1', 'max:30']),
            ]),
            'grades' => self::page('Grades', 'Grades', 'Grade settings', 10, [
                'grades_decimal_places' => self::field('number', 'Decimal places', 'How many decimals grades show.', ['required', 'integer', 'min:0', 'max:5']),
                'grades_show_percent' => self::field('bool', 'Show percentages', 'Shows the percentage next to the grade.'),
                'grades_hide_until_release' => self::field('bool', 'Hide new grades until released', 'Students see a grade only after the teacher releases it.'),
            ]),
            'theme' => self::page('Appearance', 'Theme', 'Theme settings', 10, [
                'brand_colour' => self::field('colour', 'Brand colour', 'Used for buttons and links. It must be dark enough to read against white.', ['nullable', 'regex:/^#[0-9a-fA-F]{6}$/D', self::readable(...)]),
                'login_background' => self::field('image', 'Log in page picture', 'Shown beside the log in form on wide screens. PNG or JPG, up to 1 MB.', ['mimes:png,jpg,jpeg', 'max:1024']),
                'welcome_message' => self::field('textarea', 'Welcome message', 'Shown over the log in page picture.', ['nullable', 'string', 'max:500']),
                'colour_modes' => self::field('bool', 'Dark mode', 'People can choose light, dark or the setting of their device.'),
            ]),
            'logos' => self::page('Appearance', 'Theme', 'Logos', 20, [
                'logo' => self::field('image', 'Logo', 'Replaces the site name in the top bar. PNG or JPG, up to 1 MB. About 300 by 100 pixels works well.', ['mimes:png,jpg,jpeg', 'max:1024']),
                'logo_compact' => self::field('image', 'Compact logo', 'A small square mark for phones. PNG or JPG, up to 1 MB.', ['mimes:png,jpg,jpeg', 'max:1024']),
                'favicon' => self::field('image', 'Favicon', 'The small picture on the browser tab. PNG or ICO, up to 1 MB.', ['mimes:png,ico', 'max:1024']),
            ]),
            'navigation' => self::page('Appearance', 'Navigation', 'Navigation', 30, [
                'default_home' => self::field('select', 'Start page', 'Where people arrive after they log in.', ['required', 'in:dashboard,courses,site'], fn () => [
                    'dashboard' => __('Dashboard'), 'courses' => __('My courses'), 'site' => __('Home'),
                ]),
                'custom_menu' => self::field('menu', 'Custom menu', 'Extra links in the top bar, up to 10. Use a full web address, or start with / for a page of this site.', ['array', 'max:10'], null, [
                    '*.label' => ['required', 'string', 'max:40'],
                    '*.url' => ['required', 'string', 'max:500', 'regex:~^(https?://[^\s/]|/(?![/\\\\]))\S*$~iD'],
                    '*.new_tab' => ['boolean'],
                ]),
            ]),
            'email' => self::page('Server', 'Email', 'Outgoing email settings', 10, [
                'mail_from_name' => self::field('text', 'Sender name', 'Empty uses the site name.', ['nullable', 'string', 'max:100']),
                'mail_reply_to' => self::field('email', 'Reply address', 'Where replies go. Empty uses the help email.', ['nullable', 'email', 'max:255']),
            ]),
            'maintenance' => self::page('Server', 'Server', 'Maintenance mode', 20, [
                'maintenance_mode' => self::field('bool', 'Maintenance mode', 'Only administrators can use the site while this is on.'),
                'maintenance_message' => self::field('textarea', 'Message', 'What everyone else sees. You can use Markdown.', ['nullable', 'string', 'max:5000']),
                'maintenance_announce_at' => self::field('datetime', 'Announced start', 'Shows a banner before this time, so people can save their work.', ['nullable', 'date']),
            ]),
            'cleanup' => self::page('Server', 'Server', 'Clean-up', 40, [
                'audit_retention_days' => self::field('number', 'Keep page views and log ins (days)', '0 keeps them for good. All other log entries are always kept.', ['required', 'integer', 'min:0', 'max:3650']),
            ]),
            'privacy' => self::page('Users', 'Privacy and policies', 'Privacy settings', 90, [
                'privacy_contact_email' => self::field('email', 'Privacy contact', 'Where questions about personal data go. Empty uses the help email.', ['nullable', 'email', 'max:255']),
            ]),
        ];
    }

    /**
     * A name from the address or a component, so an unknown one is a 404.
     *
     * @return array{tab: string, group: string, label: string, order: int, fields: array<string, array<string, mixed>>}
     */
    public static function get(string $page): array
    {
        return self::pages()[$page] ?? throw new NotFoundHttpException('Unknown settings page.');
    }

    /**
     * Fields whose label, help or key hold every word.
     *
     * @return array<string, list<string>> page => field keys
     */
    public static function search(string $text): array
    {
        $found = [];

        foreach (self::pages() as $name => $page) {
            foreach ($page['fields'] as $key => $field) {
                if (self::matches($text, __($field['label']).' '.__($field['help']).' '.$key)) {
                    $found[$name][] = $key;
                }
            }
        }

        return $found;
    }

    public static function matches(string $text, string $in): bool
    {
        $words = preg_split('/\s+/', trim($text), -1, PREG_SPLIT_NO_EMPTY);

        return $words !== [] && Str::containsAll($in, $words, ignoreCase: true);
    }

    /** A stored value in words, for "Default:" and the list of changes. */
    public static function describe(?array $field, mixed $value): string
    {
        return match (true) {
            $value === null, $value === '', $value === [] => __('Empty'),
            is_bool($value) => $value ? __('Yes') : __('No'),
            is_array($value) => implode(', ', array_map(
                fn (mixed $item) => is_array($item) ? (string) ($item['label'] ?? '') : self::describe($field, $item),
                $value,
            )),
            ($field['type'] ?? null) === 'image' => __('A picture'),
            ($field['type'] ?? null) === 'datetime' => (string) LocalTime::display(Date::parse($value)),
            ($field['options'] ?? null) !== null => (string) (($field['options'])()[$value] ?? $value),
            default => (string) $value,
        };
    }

    /** The largest file the web server itself takes. */
    public static function serverLimitMb(): int
    {
        return max(1, intdiv((int) UploadedFile::getMaxFilesize(), 1024 * 1024));
    }

    /** @return array<string, string> */
    public static function frontItems(): array
    {
        return [
            'summary' => __('Front page summary'),
            'courses' => __('List of courses'),
            'categories' => __('List of categories'),
            'search' => __('Course search'),
        ];
    }

    /** @return array{tab: string, group: string, label: string, order: int, fields: array<string, array<string, mixed>>} */
    private static function page(string $tab, string $group, string $label, int $order, array $fields): array
    {
        return compact('tab', 'group', 'label', 'order', 'fields');
    }

    /**
     * @param  list<mixed>  $rules
     * @param  array<string, list<mixed>>  $each
     * @return array<string, mixed>
     */
    private static function field(string $type, string $label, string $help, array $rules = ['boolean'], ?Closure $options = null, array $each = []): array
    {
        return compact('type', 'label', 'help', 'rules', 'options', 'each');
    }

    /** @return array<string, string> */
    private static function timezones(): array
    {
        $zones = timezone_identifiers_list();

        return array_combine($zones, array_map(fn (string $zone) => str_replace('_', ' ', $zone), $zones));
    }

    /** White text sits on this colour, so it needs a WCAG contrast of 4.5 to 1 against white. */
    private static function readable(string $attribute, mixed $value, Closure $fail): void
    {
        if (! is_string($value) || ! preg_match('/^#[0-9a-f]{6}$/iD', $value)) {
            return; // The regex rule reports it.
        }

        [$r, $g, $b] = array_map(function (string $part): float {
            $share = hexdec($part) / 255;

            return $share <= 0.04045 ? $share / 12.92 : (($share + 0.055) / 1.055) ** 2.4;
        }, str_split(substr($value, 1), 2));

        if (1.05 / (0.2126 * $r + 0.7152 * $g + 0.0722 * $b + 0.05) < 4.5) {
            $fail(__('This colour is too light to read. Choose a darker one.'));
        }
    }
}
