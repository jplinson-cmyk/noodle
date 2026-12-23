<?php

namespace App\Accounts;

use App\Audit\Audit;
use App\Models\Cohort;
use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

/** The only writer of cohorts and their members. Callers authorise first. */
final class Cohorts
{
    /** @param  array{name: string, code: ?string, description: ?string, visible: bool}  $data */
    public static function save(Cohort $cohort, array $data): Cohort
    {
        return DB::transaction(function () use ($cohort, $data) {
            $cohort->fill($data)->save();
            Audit::log($cohort->wasRecentlyCreated ? 'cohort.created' : 'cohort.updated', $cohort, data: ['name' => $cohort->name]);

            return $cohort;
        });
    }

    /** The people keep their accounts and their courses. */
    public static function delete(Cohort $cohort): void
    {
        DB::transaction(function () use ($cohort) {
            $count = $cohort->members()->detach();
            Audit::log('cohort.deleted', $cohort, data: ['name' => $cohort->name, 'members' => $count]);
            $cohort->delete();
        });
    }

    /**
     * People already in the cohort, erased accounts and people who still have to confirm their address are left out.
     *
     * @param  array<int|string>  $userIds
     * @return int how many were added
     */
    public static function add(Cohort $cohort, array $userIds): int
    {
        return DB::transaction(function () use ($cohort, $userIds) {
            $added = 0;

            foreach (array_chunk($userIds, 500) as $chunk) {
                $added += DB::table('cohort_members')->insertOrIgnore(
                    User::whereKey($chunk)->whereNull('erased_at')->sureOfAddress()->pluck('id')->map(fn (int $id) => [
                        'cohort_id' => $cohort->id,
                        'user_id' => $id,
                        'added_by' => Auth::id(),
                        'created_at' => now(),
                    ])->all(),
                );
            }

            if ($added > 0) {
                Audit::log('cohort.members_changed', $cohort, data: ['added' => $added]);
            }

            return $added;
        });
    }

    /** @param  array<int|string>  $userIds */
    public static function remove(Cohort $cohort, array $userIds): int
    {
        return DB::transaction(function () use ($cohort, $userIds) {
            $removed = $cohort->members()->detach($userIds);

            if ($removed > 0) {
                Audit::log('cohort.members_changed', $cohort, data: ['removed' => $removed]);
            }

            return $removed;
        });
    }
}
