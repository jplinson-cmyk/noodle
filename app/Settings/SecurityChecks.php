<?php

namespace App\Settings;

use App\Addons\Addons;
use App\Backups\SiteBackup;
use App\Enums\SiteRole;
use App\Models\User;
use App\Support\LocalTime;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;

/** What the Security checks report and the notices on Site administration say about this site. */
final class SecurityChecks
{
    /** @return list<array{key: string, title: string, status: 'ok'|'warning'|'critical', detail: string, url: ?string}> url = the page that fixes it */
    public static function all(): array
    {
        $length = (int) Settings::get('password_min_length');
        $live = app()->isProduction();
        $unsafeAdmins = User::where('site_role', SiteRole::Admin)->whereNull('suspended_at')->whereNull('two_factor_confirmed_at')->count();
        $enforced = PasswordPolicy::rule() !== null;
        $open = Settings::get('registration_open');
        $backup = SiteBackup::latest();
        $broken = array_filter(Addons::all(), fn (array $addon) => $addon['kind'] === 'plugin' && $addon['problem'] !== null);

        return [
            self::check('https', __('Secure connection (HTTPS)'),
                request()->isSecure() ? 'ok' : ($live ? 'critical' : 'warning'),
                request()->isSecure() ? __('Pages are sent encrypted.') : __('Passwords travel unencrypted. Install a certificate and open the site with https.')),
            self::check('debug', __('Error details'),
                ! config('app.debug') ? 'ok' : ($live ? 'critical' : 'warning'),
                ! config('app.debug') ? __('Visitors see a plain error page.') : __('Errors show code and settings to everyone. Set APP_DEBUG to false in the server file.')),
            self::check('env', __('Server file'),
                is_file(public_path('.env')) ? 'critical' : 'ok',
                is_file(public_path('.env')) ? __('A .env file is in the public folder. Remove it and change every password in it.') : __('No .env file is in the public folder.')),
            self::check('admins', __('Two-step sign-in for administrators'),
                $unsafeAdmins ? 'warning' : 'ok',
                $unsafeAdmins ? trans_choice('{1} :count administrator has not set it up.|[2,*] :count administrators have not set it up.', $unsafeAdmins) : __('All of them do.'),
                route('admin.settings.page', 'sign-in')),
            self::check('password', __('Password rules'),
                $enforced && $length >= 12 && Settings::get('password_check_breached') ? 'ok' : 'warning',
                ! $enforced ? __('Not enforced yet on this test site. Save the site security settings once to switch them on.') : __('Shortest password: :length characters. Leaked passwords are :state.', ['length' => $length, 'state' => Settings::get('password_check_breached') ? __('refused') : __('accepted')]),
                route('admin.settings.page', 'security')),
            self::check('registration', __('Registration'),
                $open && blank(Settings::get('allowed_email_domains')) ? 'warning' : 'ok',
                match (true) {
                    ! $open => __('Only invited people can join.'),
                    blank(Settings::get('allowed_email_domains')) => __('Anyone with an email address can create an account. Limit it to your own email domains.'),
                    default => __('Open for the allowed email domains only.'),
                }, route('admin.settings.page', 'sign-in')),
            self::check('mail', __('Email'),
                self::mailWorks() ? 'ok' : 'warning',
                self::mailWorks() ? __('The site sends email.') : __('Email is only written to a file on the server, so invitations and password links reach nobody.'),
                route('admin.settings.page', 'email')),
            self::check('scheduler', __('Scheduled tasks'),
                self::schedulerRuns() ? 'ok' : 'warning',
                self::schedulerRuns() ? __('A task ran in the last 24 hours.') : __('No task has run in the last 24 hours. Reminders, backups and clean-up depend on them.'),
                route('admin.tasks')),
            self::check('backup', __('Backup of the whole site'),
                $backup !== null && $backup >= now()->subDays(2)->timestamp && ! SiteBackup::onSameDisk() ? 'ok' : 'warning',
                match (true) {
                    SiteBackup::folder() === null => __('No backup is made. Set BACKUP_FOLDER in the server file to a folder on another disk.'),
                    ! is_dir(SiteBackup::folder()) => __('The folder :folder cannot be reached. Is the disk connected?', ['folder' => SiteBackup::folder()]),
                    $backup === null => __('There is none yet. The first one is made within a few minutes while the scheduled tasks run. If this stays, see the result there.'),
                    SiteBackup::onSameDisk() => __('The backups are on the same disk as the site, so one broken disk takes both. Set BACKUP_FOLDER in the server file to a folder on another disk.'),
                    default => __('The last one was made on :date.', ['date' => LocalTime::display(Date::createFromTimestamp($backup))]),
                }, route('admin.tasks')),
            self::check('addons', __('Plugins'),
                $broken || Addons::state() === null ? 'warning' : 'ok',
                match (true) {
                    Addons::state() === null => __('The list of plugins could not be read, so all of them are off.'),
                    $broken !== [] => implode(' ', array_map(fn (array $addon) => $addon['name'].': '.$addon['problem'], $broken)),
                    default => __('No plugin was switched off by an error, and their files are the published ones.'),
                }, route('admin.addons')),
        ];
    }

    /** @return list<array{key: string, title: string, status: string, detail: string, url: ?string}> */
    public static function failing(): array
    {
        return array_values(array_filter(self::all(), fn (array $check) => $check['status'] !== 'ok'));
    }

    public static function mailWorks(): bool
    {
        return ! in_array(config('mail.default'), ['log', 'array', null], true);
    }

    private static function schedulerRuns(): bool
    {
        return DB::table('scheduled_runs')->where('started_at', '>=', Date::now()->subDay())->exists();
    }

    /** @return array{key: string, title: string, status: string, detail: string, url: ?string} */
    private static function check(string $key, string $title, string $status, string $detail, ?string $url = null): array
    {
        return compact('key', 'title', 'status', 'detail', 'url');
    }
}
