<?php

namespace App\Assignments;

use App\Models\Activity;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** The random number each student gets in an anonymous assignment. Numbers are given once and never change. */
final class Participants
{
    /**
     * @param  Collection<int, int>  $userIds
     * @return Collection<int, int> number by user id
     */
    public static function numbers(Activity $activity, Collection $userIds): Collection
    {
        $known = fn () => DB::table('assignment_participants')->where('activity_id', $activity->id)->pluck('number', 'user_id');
        $numbers = $known();

        while (($missing = $userIds->diff($numbers->keys()))->isNotEmpty()) {
            // Two people opening the page at once may clash, so rows that lose are ignored and tried again.
            DB::table('assignment_participants')->insertOrIgnore($missing->map(fn (int $id) => [
                'activity_id' => $activity->id,
                'user_id' => $id,
                'number' => random_int(1000, 9999 + 10 * $userIds->count()),
            ])->values()->all());

            $numbers = $known();
        }

        return $numbers;
    }
}
