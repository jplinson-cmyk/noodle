<?php

namespace App\Notifications;

use App\Models\User;
use App\Support\Modules;
use App\Support\Preferences;
use Illuminate\Notifications\Notification;

/**
 * Every kind of notice a person can choose about, and what they chose. A notice is recognised by its databaseType().
 * Mail without one, such as a password link or an invitation, is never held back.
 *
 * Another module adds its own with a 'notification_types' key in its register.php:
 * [['key' => 'quiz.marked', 'group' => 'Quiz', 'label' => 'Your quiz was marked', 'mail' => true]]
 * With 'staff' => true only people who teach somewhere see it in their preferences.
 */
final class Registry
{
    private const TYPES = [
        ['key' => 'message.received', 'group' => 'Messages', 'label' => 'Personal messages, when you have not read them yet', 'web' => null, 'mail' => true],
        ['key' => 'message.contact_request', 'group' => 'Messages', 'label' => 'Contact requests', 'mail' => false],
        ['key' => 'forum.post', 'group' => 'Forum', 'label' => 'New posts in forums and discussions you follow', 'mail' => true],
        ['key' => 'forum.digest', 'group' => 'Forum', 'label' => 'Daily forum summary, if you chose one', 'web' => null, 'mail' => true],
        ['key' => 'assignment.received', 'group' => 'Assignment', 'label' => 'Work handed in by students', 'staff' => true],
        ['key' => 'assignment.marking_due', 'group' => 'Assignment', 'label' => 'Marking due soon', 'staff' => true],
        ['key' => 'assignment.due', 'group' => 'Assignment', 'label' => 'Work due soon', 'mail' => true],
        ['key' => 'assignment.returned', 'group' => 'Assignment', 'label' => 'Work returned to you', 'mail' => true],
        ['key' => 'feedback.sent', 'group' => 'Feedback', 'label' => 'Answers to a feedback form', 'staff' => true],
        ['key' => 'grade.released', 'group' => 'Grades', 'label' => 'Marks that are ready', 'mail' => true],
        ['key' => 'course.added', 'group' => 'Course', 'label' => 'Being added to a course', 'mail' => true],
        ['key' => 'enrolment.ending', 'group' => 'Course', 'label' => 'Your time in a course ending soon'],
        ['key' => 'course.note', 'group' => 'Course', 'label' => 'Notes from staff to several people'],
        ['key' => 'course.copied', 'group' => 'Course', 'label' => 'A course copy that is ready', 'staff' => true],
        ['key' => 'forum.announcement', 'group' => 'Course', 'label' => 'Course announcements', 'mail' => true],
        ['key' => 'badge.awarded', 'group' => 'System', 'label' => 'New badges'],
        ['key' => 'account.message', 'group' => 'System', 'label' => 'Messages from the site administrators'],
        ['key' => 'account.data_ready', 'group' => 'System', 'label' => 'Your data is ready to download'],
    ];

    /** @return array<string, array{key: string, group: string, label: string, web: bool|null, mail: bool|null, staff: bool}> null = this channel does not exist */
    public static function types(): array
    {
        return collect([...self::TYPES, ...Modules::get('notification_types')])
            ->map(fn (array $type) => $type + ['web' => true, 'mail' => true, 'staff' => false])
            ->keyBy('key')->all();
    }

    /** @param  string  $channel  web or mail */
    public static function chosen(User $user, string $key, string $channel): bool
    {
        $default = self::types()[$key][$channel] ?? null;

        return $default !== null && Preferences::get($user, "notify.{$key}.{$channel}", $default);
    }

    /** Asked for every notice just before it is sent. */
    public static function allows(User $user, Notification $notification, string $channel): bool
    {
        $key = method_exists($notification, 'databaseType') ? $notification->databaseType($user) : null;
        $channel = $channel === 'database' ? 'web' : $channel;

        // Kinds that nobody can choose about are always sent.
        if ($key === null || ! array_key_exists($channel, self::types()[$key] ?? [])) {
            return true;
        }

        return ! Preferences::get($user, 'notify.disabled', false) && self::chosen($user, $key, $channel);
    }
}
