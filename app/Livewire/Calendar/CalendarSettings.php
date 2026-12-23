<?php

namespace App\Livewire\Calendar;

use App\Models\User;
use App\Support\Preferences;
use Carbon\CarbonInterface;

/** Calendar preferences, with the defaults for people who never opened that page. */
final class CalendarSettings
{
    public const DEFAULTS = [
        'time_format' => 'default', // default, 12 or 24
        'first_day' => 'default', // default, or 0 (Sunday) to 6
        'max_events' => 10,
        'lookahead' => 21,
        'remember' => true,
        'hidden_types' => [],
    ];

    public static function get(User $user, string $key): mixed
    {
        return Preferences::get($user, "calendar.{$key}", self::DEFAULTS[$key]);
    }

    public static function set(User $user, string $key, mixed $value): void
    {
        Preferences::set($user, "calendar.{$key}", $value);
    }

    /** @return int 0 for Sunday to 6 for Saturday; Monday unless the person chose another day */
    public static function firstDay(User $user): int
    {
        $day = self::get($user, 'first_day');

        return $day === 'default' ? CarbonInterface::MONDAY : (int) $day;
    }

    public static function time(CarbonInterface $local, User $user): string
    {
        return $local->format(self::get($user, 'time_format') === '12' ? 'g:i A' : 'H:i');
    }
}
