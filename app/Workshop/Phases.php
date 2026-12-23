<?php

namespace App\Workshop;

use App\Audit\Audit;
use App\Enums\WorkshopPhase;
use App\Models\Workshop;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

final class Phases
{
    /** Any phase can follow any other. Grades go out when the workshop closes and are hidden again when it reopens. */
    public static function change(Workshop $workshop, WorkshopPhase $to, bool $automatic = false): void
    {
        DB::transaction(function () use ($workshop, $to, $automatic) {
            // Only the request that really changes the phase does the rest.
            $from = $workshop->phase;
            $changed = Workshop::whereKey($workshop->activity_id)->where('phase', $from)->where('phase', '!=', $to)
                ->update(['phase' => $to, 'updated_at' => now()]);
            $workshop->refresh();

            if (! $changed) {
                return;
            }

            Audit::log('workshop.phase_changed', $workshop->activity, $workshop->activity->course, [
                'old' => $from->value, 'new' => $to->value, 'automatic' => $automatic,
            ]);

            if ($to === WorkshopPhase::Closed) {
                Grading::send($workshop);
            }

            if (in_array(WorkshopPhase::Closed, [$from, $to], true)) {
                Grading::show($workshop, $to === WorkshopPhase::Closed);
            }
        });
    }

    /** After the submission deadline: allocate and move on, if staff asked for that. Each happens once. */
    public static function catchUp(Workshop $workshop): void
    {
        if ($workshop->phase !== WorkshopPhase::Submission || ! Submissions::deadlinePassed($workshop)) {
            return;
        }

        $plan = $workshop->scheduled_allocation;

        if (($plan['enabled'] ?? false) && ($plan['done_at'] ?? null) === null) {
            DB::transaction(function () use ($workshop, $plan) {
                $locked = Workshop::lockForUpdate()->find($workshop->activity_id);

                if (($locked->scheduled_allocation['done_at'] ?? null) === null) {
                    $result = Allocation::random($workshop, $plan + Allocation::defaults());
                    $workshop->update(['scheduled_allocation' => ['done_at' => now()->toIso8601String(), 'result' => $result] + $plan]);
                }
            });
        }

        // Without a working form nobody could assess, so this waits until staff have finished it.
        if ($workshop->auto_switch && Grading::formReady($workshop)) {
            // Used up, so staff can go back to the submission phase without being sent on again.
            $workshop->update(['auto_switch' => false]);
            self::change($workshop, WorkshopPhase::Assessment, automatic: true);
        }
    }

    public static function runDue(): void
    {
        Workshop::with('activity.course')
            ->where('phase', WorkshopPhase::Submission)
            ->where(fn (Builder $either) => $either->where('auto_switch', true)->orWhereNotNull('scheduled_allocation'))
            ->whereHas('activity', fn (Builder $activity) => $activity->where('due_at', '<=', now()))
            ->get()
            ->each(self::catchUp(...));
    }
}
