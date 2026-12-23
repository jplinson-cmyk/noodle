<?php

namespace App\Personal;

use App\Livewire\Calendar\Entries;
use App\Models\CalendarEvent;
use App\Models\User;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** The only writer of calendar events people add. Callers authorise first. */
final class Events
{
    /** @param  array<string, mixed>  $values */
    public static function create(User $user, array $values, int $weeks = 1): void
    {
        DB::transaction(function () use ($user, $values, $weeks) {
            $series = $weeks > 1 ? (string) Str::uuid() : null;

            for ($week = 0; $week < $weeks; $week++) {
                CalendarEvent::create([
                    ...$values,
                    'user_id' => $user->id,
                    'series' => $series,
                    'starts_at' => self::shift($values['starts_at'], $week * 7, $user),
                    'ends_at' => self::shift($values['ends_at'], $week * 7, $user),
                ]);
            }
        });
    }

    /**
     * For a whole series, the others keep their day but take the new time, length and text.
     *
     * @param  array<string, mixed>  $values
     */
    public static function update(CalendarEvent $event, array $values, bool $series, User $user): void
    {
        DB::transaction(function () use ($event, $values, $series, $user) {
            if ($series && $event->series !== null) {
                $from = Entries::local($event->starts_at, $user)->startOfDay();

                self::series($event)->whereKeyNot($event->id)->get()
                    ->each(function (CalendarEvent $other) use ($values, $from, $user) {
                        $days = (int) round($from->diffInDays(Entries::local($other->starts_at, $user)->startOfDay()));

                        $other->update([
                            ...$values,
                            'starts_at' => self::shift($values['starts_at'], $days, $user),
                            'ends_at' => self::shift($values['ends_at'], $days, $user),
                        ]);
                    });
            }

            $event->update($values);
        });
    }

    public static function delete(CalendarEvent $event, bool $series): void
    {
        $series && $event->series !== null
            ? self::series($event)->delete()
            : $event->delete();
    }

    /**
     * In this course only: a course restored from a backup has events of the same series.
     *
     * @return Builder<CalendarEvent>
     */
    private static function series(CalendarEvent $event): Builder
    {
        return CalendarEvent::where('series', $event->series)->where('course_id', $event->course_id);
    }

    /** Whole days on the person's own clock, so nine o'clock stays nine o'clock when the clocks change. */
    private static function shift(?CarbonInterface $at, int $days, User $user): ?CarbonInterface
    {
        return $at === null ? null : LocalTime::toUtc(Entries::local($at, $user)->addDays($days)->format('Y-m-d H:i'), $user);
    }
}
