<?php

namespace Addons\Appointments;

use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use App\Livewire\Calendar\Entries;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Date;

/** The hourly job. Students hear once about each booking that starts within a day, staff once about each day of an activity. */
final class Reminders
{
    public static function send(): void
    {
        $now = now();
        $days = [];

        Booking::query()->whereNull('reminded_at')
            ->whereHas('slot', fn (Builder $slot) => $slot->whereBetween('starts_at', [$now, $now->addDay()])
                ->whereHas('activity', fn (Builder $activity) => $activity->visibleToStudents()))
            ->with(['user.enrolments', 'slot.host', 'slot.activity.course'])
            ->eachById(function (Booking $booking) use ($now, &$days): void {
                $slot = $booking->slot;

                if ($booking->user->suspended_at !== null || $booking->user->cannot('view', $slot->activity)
                    // First the mark and then the notice. A booking that was cancelled a moment ago has no row to mark.
                    || Booking::whereKey($booking->id)->whereNull('reminded_at')->update(['reminded_at' => $now]) !== 1) {
                    return;
                }

                $booking->user->notify(new Notice('booked', $slot));

                $key = $slot->host_id.' '.$slot->activity_id.' '.Entries::local($slot->starts_at, $slot->host)->toDateString();
                $first = $days[$key] ?? $slot;
                $days[$key] = $slot->starts_at->lt($first->starts_at) ? $slot : $first;
            });

        foreach ($days as $slot) {
            self::remindHost($slot, $now);
        }
    }

    /** Not again when an earlier run told them about the same day. */
    private static function remindHost(Slot $slot, CarbonInterface $now): void
    {
        $day = Entries::local($slot->starts_at, $slot->host)->toDateString();
        $sameDay = Slot::where('activity_id', $slot->activity_id)->where('host_id', $slot->host_id)
            ->where('starts_at', '>=', LocalTime::toUtc($day, $slot->host))
            ->where('starts_at', '<', LocalTime::toUtc(Date::parse($day)->addDay()->toDateString(), $slot->host));

        if ($slot->host->suspended_at === null && $slot->host->canMark($slot->activity->course)
            && Booking::whereIn('appointments_slot_id', $sameDay->select('id'))->where('reminded_at', '<', $now)->doesntExist()) {
            $slot->host->notify(new Notice('hosting', $slot));
        }
    }
}
