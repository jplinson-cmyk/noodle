<?php

namespace App\Support;

use App\Livewire\Calendar\CalendarSettings;
use App\Models\User;
use App\Settings\Settings;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\Date;

/** Times are stored in UTC and typed and shown in the person's own timezone. */
final class LocalTime
{
    /** Validate the text as a date first: anything unreadable throws. */
    public static function toUtc(?string $local, ?User $u = null): ?CarbonInterface
    {
        // PostgreSQL has no year 0 and stops with an error at one.
        return blank($local) ? null : Date::parse($local, self::zone($u))->utc()->max('0001-01-01');
    }

    /** For <input type="datetime-local">. */
    public static function forInput(?CarbonInterface $utc, ?User $u = null): ?string
    {
        return $utc?->copy()->setTimezone(self::zone($u))->format('Y-m-d\TH:i');
    }

    public static function display(?CarbonInterface $utc, ?User $u = null): ?string
    {
        $u ??= auth()->user();
        $clock = $u && CalendarSettings::get($u, 'time_format') === '12' ? 'g:i A' : 'H:i';

        return $utc?->copy()->setTimezone(self::zone($u))->format("j M Y, {$clock} T");
    }

    private static function zone(?User $u): string
    {
        return Settings::get('force_timezone') ? Settings::get('timezone') : ($u ?? auth()->user())->timezone ?? Settings::get('timezone');
    }
}
