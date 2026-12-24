<?php

namespace App\Settings;

use App\Audit\Audit;
use App\Models\Setting;
use InvalidArgumentException;

/** Site settings an admin can change. Secrets never go here: they stay in .env. */
final class Settings
{
    /** Every allowed key with its default. Labels, help and rules are in SettingsRegistry. */
    public const DEFAULTS = [
        // General
        'site_name' => 'Noodle',
        'timezone' => 'UTC',
        'registration_open' => false,
        'support_email' => null,
        'max_upload_mb' => 20,

        // Front page
        'site_short_name' => null,
        'front_summary' => null,
        'front_items_guest' => ['summary', 'courses'],
        'front_items_user' => [],
        'front_category_depth' => 1,
        'front_courses_per_page' => 12,
        'force_login' => false,

        // Location
        'force_timezone' => false,
        'default_country' => null,
        'default_city' => null,

        // Security
        'password_min_length' => 12,
        'password_require_mixed' => true, // the rule live sites had before this was a setting
        'password_check_breached' => true,
        'lockout_attempts' => 5,
        'lockout_minutes' => 15,
        'session_timeout_minutes' => 120,
        'two_factor_policy' => 'optional', // optional, staff or everyone
        'post_edit_minutes' => 30,

        // Sign-in and registration
        'allowed_email_domains' => null,
        'denied_email_domains' => null,
        'registration_notice' => null,
        'login_instructions' => null,

        // Features and people
        'completion_enabled' => true,
        'linear_navigation' => true,
        'messaging_enabled' => true,
        'my_courses_enabled' => true,
        'students_see_participants' => true,
        'allow_guest_access' => false,
        'default_email_notifications' => true,
        'disabled_activity_types' => [],

        // Courses
        'course_default_category' => null,
        'course_default_published' => false,
        'course_default_show_grades' => true,
        'course_default_end_after_days' => null,
        'course_default_completion' => true,
        'backup_auto' => false,
        'backup_keep' => 3,

        // Grades
        'grades_decimal_places' => 2,
        'grades_show_percent' => false,
        'grades_hide_until_release' => true,

        // Appearance. The four images hold a path on the private disk; see SiteImages.
        'theme' => null, // id of a theme in the add-ons folder; see App\Addons\Theme
        'brand_colour' => null,
        'logo' => null,
        'logo_compact' => null,
        'favicon' => null,
        'login_background' => null,
        'default_home' => 'dashboard', // dashboard, courses or site
        'custom_menu' => [], // [['label' =>, 'url' =>, 'new_tab' => bool]]
        'colour_modes' => true,
        'welcome_message' => null,

        // Server
        'mail_from_name' => null,
        'mail_reply_to' => null,
        'maintenance_mode' => false,
        'maintenance_message' => null,
        'maintenance_announce_at' => null,
        'audit_retention_days' => 180, // page views and sign-ins only; 0 keeps them
        'privacy_contact_email' => null,
    ];

    public static function get(string $key): mixed
    {
        self::check($key);

        // Scoped, so one query serves a whole request or queued job.
        return array_replace(self::DEFAULTS, app('noodle.settings'))[$key];
    }

    /** True once an admin has saved a value of their own. */
    public static function stored(string $key): bool
    {
        self::check($key);

        return array_key_exists($key, app('noodle.settings'));
    }

    public static function set(string $key, mixed $value): void
    {
        self::check($key);

        Setting::updateOrCreate(['key' => $key], ['value' => $value]);

        app()->forgetInstance('noodle.settings');
    }

    /** What every admin screen calls: saves a changed value and records old and new in the log. */
    public static function change(string $key, mixed $value): bool
    {
        $old = self::get($key);

        if ($old === $value) {
            // Saving a default is a choice too: PasswordPolicy enforces its rules only once they are saved.
            self::stored($key) || self::set($key, $value);

            return false;
        }

        self::set($key, $value);
        Audit::log('settings.changed', data: ['key' => $key, 'old' => $old, 'new' => $value]);

        return true;
    }

    private static function check(string $key): void
    {
        if (! array_key_exists($key, self::DEFAULTS)) {
            throw new InvalidArgumentException("Unknown setting [{$key}].");
        }
    }
}
