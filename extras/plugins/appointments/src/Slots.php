<?php

namespace Addons\Appointments;

use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use App\Models\Activity;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of the times people can book. Callers authorise first. */
final class Slots
{
    /** The most times one press of the button makes. */
    public const MOST = 100;

    /** The longest time in minutes. */
    public const LONGEST = 720;

    /**
     * The starts of a row of times. All of it is in UTC, so a change of the clock in between is right by itself.
     *
     * @return list<CarbonInterface> one more than MOST when there would be too many
     */
    public static function row(CarbonInterface $from, CarbonInterface $until, int $minutes, int $pause): array
    {
        $starts = [];

        for ($start = $from; $start->addMinutes($minutes)->lte($until) && count($starts) <= self::MOST; $start = $start->addMinutes($minutes + $pause)) {
            $starts[] = $start;
        }

        return $starts;
    }

    /**
     * @param  list<CarbonInterface>  $starts
     * @param  array{host_id: int, minutes: int, places: int, place: ?string, note: ?string}  $values
     */
    public static function add(Activity $activity, array $starts, array $values): void
    {
        DB::transaction(function () use ($activity, $starts, $values): void {
            foreach ($starts as $start) {
                Slot::create([...$values, 'activity_id' => $activity->id, 'starts_at' => $start]);
            }
        });
    }

    /**
     * Whoever booked it hears about it once.
     *
     * @param  array{starts_at: CarbonInterface, host_id: int, minutes: int, places: int, place: ?string, note: ?string}  $values
     *
     * @throws ValidationException
     */
    public static function change(Slot $slot, array $values): void
    {
        [$slot, $kind, $before] = DB::transaction(function () use ($slot, $values): array {
            $slot = self::locked($slot);
            $booked = $slot->bookings()->count();

            if ($values['places'] < $booked) {
                throw ValidationException::withMessages(['places' => trans_choice(':count person has booked this time, so it needs at least that many places.|:count people have booked this time, so it needs at least that many places.', $booked)]);
            }

            $before = $slot->starts_at;
            $slot->fill($values);
            $kind = match (true) {
                $slot->isDirty('starts_at') => 'moved',
                $slot->isDirty(['minutes', 'place', 'host_id']) => 'changed',
                default => null,
            };
            $slot->save();

            if ($kind === 'moved') {
                $slot->bookings()->update(['reminded_at' => null]); // the day before is another day now
            }

            return [$slot, $kind, $before];
        });

        if ($kind !== null) {
            self::tell($slot, $slot->bookings()->pluck('user_id')->all(), new Notice($kind, $slot, $before));
        }
    }

    /** @throws ValidationException */
    public static function delete(Slot $slot): void
    {
        [$slot, $userIds] = DB::transaction(function () use ($slot): array {
            $slot = self::locked($slot);
            // Locked, so that whoever cancels at this moment is not told as well.
            $userIds = $slot->bookings()->lockForUpdate()->pluck('user_id')->all();
            $slot->bookings()->delete();
            $slot->delete();

            return [$slot, $userIds];
        });

        Bookings::settle($slot->activity, $userIds);
        self::tell($slot, $userIds, new Notice('cancelled', $slot));
    }

    /** Staff take one person off a time, for example because it is too late to do it themselves. */
    public static function removeBooking(Booking $booking): void
    {
        $slot = $booking->slot ?? throw self::gone();

        if ($slot->starts_at->isPast()) {
            throw ValidationException::withMessages(['time' => __('This time has already started, so it stays as it is.')]);
        }

        if (Bookings::remove($slot->activity, $booking)) {
            self::tell($slot, [$booking->user_id], new Notice('cancelled', $slot));
        }
    }

    /** What somebody reads when a colleague was faster. */
    public static function gone(): ValidationException
    {
        return ValidationException::withMessages(['time' => __('This was deleted already, so there is nothing left to change.')]);
    }

    /**
     * Whether this person is somewhere else at one of these moments, in any course.
     *
     * @param  non-empty-list<CarbonInterface>  $starts  in order
     */
    public static function overlaps(int $hostId, array $starts, int $minutes, ?int $except = null): bool
    {
        $others = Slot::where('host_id', $hostId)->whereHas('activity.course')
            ->when($except, fn ($query) => $query->whereKeyNot($except))
            ->whereBetween('starts_at', [$starts[0]->subMinutes(self::LONGEST), end($starts)->addMinutes($minutes)])
            ->get(['starts_at', 'minutes']);

        return collect($starts)->contains(fn (CarbonInterface $start) => $others->contains(
            fn (Slot $other) => $other->starts_at->lt($start->addMinutes($minutes)) && $other->ends()->gt($start)));
    }

    /** Nobody can book it while it changes. */
    private static function locked(Slot $slot): Slot
    {
        $slot = Slot::lockForUpdate()->find($slot->id) ?? throw self::gone();

        if ($slot->starts_at->isPast()) {
            throw ValidationException::withMessages(['time' => __('This time has already started, so it stays as it is.')]);
        }

        return $slot;
    }

    /**
     * People who left the course hear nothing.
     *
     * @param  list<int>  $userIds
     */
    private static function tell(Slot $slot, array $userIds, Notice $notice): void
    {
        User::whereKey($userIds)
            ->whereHas('enrolments', fn ($enrolment) => $enrolment->active()->where('course_id', $slot->activity->course_id))
            ->get()->each(fn (User $user) => $user->notify($notice));
    }
}
