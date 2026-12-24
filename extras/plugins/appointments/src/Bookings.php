<?php

namespace Addons\Appointments;

use Addons\Appointments\Models\Book;
use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\Enrolment;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of bookings. Callers authorise first. */
final class Bookings
{
    /** @return Builder<Booking> */
    public static function in(Activity $activity): Builder
    {
        return Booking::whereIn('appointments_slot_id', Slot::where('activity_id', $activity->id)->select('id'));
    }

    /**
     * Booking the same time twice, from two windows, is one booking.
     *
     * @param  CarbonInterface  $seen  the start this student read, because staff may move the time meanwhile
     *
     * @throws ValidationException when somebody else was first, or the time is gone, moved or over
     */
    public static function book(Activity $activity, int $slotId, CarbonInterface $seen, User $user, ?string $note): void
    {
        DB::transaction(function () use ($activity, $slotId, $seen, $user, $note): void {
            // The last place goes to one person, and two windows of one person do not go over the limit.
            // Always the time first and then the person, so that nobody waits for each other.
            $slot = Slot::where('activity_id', $activity->id)->lockForUpdate()->find($slotId);
            User::whereKey($user->id)->lockForUpdate()->value('id');

            if ($slot?->bookings()->where('user_id', $user->id)->exists()) {
                return;
            }

            $limit = Book::of($activity)->max_bookings;

            $problem = match (true) {
                $slot === null => __('This time was cancelled a moment ago. Choose another one.'),
                $slot->starts_at->isPast() => __('This time has already started. Choose another one.'),
                ! $slot->starts_at->eq($seen) => __('This time was moved a moment ago. Look at the new time first.'),
                $slot->bookings()->count() >= $slot->places => __('Somebody else was faster and took the last place. Choose another time.'),
                self::in($activity)->where('user_id', $user->id)->count() >= $limit => trans_choice('You can book :count time here, and you have it already.|You can book :count times here, and you have them already.', $limit),
                default => null,
            };

            if ($problem !== null) {
                throw ValidationException::withMessages(['time' => $problem]);
            }

            $slot->bookings()->create(['user_id' => $user->id, 'note' => blank($note) ? null : trim($note)]);
        });

        self::settle($activity, [$user->id]);
    }

    /**
     * By the student, in time, or by staff at any moment before the start.
     *
     * @return bool false when somebody else removed it a moment ago
     */
    public static function remove(Activity $activity, Booking $booking): bool
    {
        $removed = Booking::whereKey($booking->id)->delete() === 1;
        self::settle($activity, [$booking->user_id]);

        return $removed;
    }

    /**
     * "Book a time" is done as long as there is a booking. Call this after every change. One change of a person waits for
     * the other here and then looks at what is left, because somebody can cancel one time while booking the next.
     *
     * @param  list<int>  $userIds
     */
    public static function settle(Activity $activity, array $userIds): void
    {
        if ($activity->completion_rule !== CompletionRule::Submitted) {
            return;
        }

        User::whereKey($userIds)->with('enrolments')->get()->each(fn (User $user) => DB::transaction(function () use ($activity, $user): void {
            Enrolment::where('course_id', $activity->course_id)->where('user_id', $user->id)->lockForUpdate()->first();

            // The booking cannot go either before this is written.
            self::in($activity)->where('user_id', $user->id)->sharedLock()->first() === null
                ? Completion::forget($activity, $user)
                : Completion::record($activity, $user, 'submitted');
        }));
    }

    /** @return list<array<string, mixed>> for "Download my data" */
    public static function ownData(User $user): array
    {
        return Booking::where('user_id', $user->id)
            ->with(['slot.activity' => fn ($activity) => $activity->withTrashed()])
            ->orderBy('id')->get()
            ->map(fn (Booking $booking) => [
                'activity' => $booking->slot->activity->title,
                'time' => $booking->slot->starts_at->toIso8601String(),
                'minutes' => $booking->slot->minutes,
                'note' => $booking->note,
                'was_here' => $booking->attended,
            ])->all();
    }

    /**
     * Times to come are free again. Of the old ones only the notes go, because they can hold anything.
     * A free time of an erased member of staff goes too; one that somebody booked stays, so that a teacher can give it away.
     */
    public static function erase(User $user): void
    {
        $offered = Slot::where('host_id', $user->id)->where('starts_at', '>', now());
        (clone $offered)->orderBy('id')->lockForUpdate()->get('id'); // nobody books one while it goes
        $offered->whereDoesntHave('bookings')->delete();
        Booking::where('user_id', $user->id)
            ->whereIn('appointments_slot_id', Slot::where('starts_at', '>', now())->select('id'))->delete();
        Booking::where('user_id', $user->id)->update(['note' => null]);
    }
}
