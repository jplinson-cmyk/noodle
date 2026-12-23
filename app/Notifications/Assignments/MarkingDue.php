<?php

namespace App\Notifications\Assignments;

use App\Models\Activity;
use App\Models\User;
use Carbon\CarbonInterface;
use Ramsey\Uuid\Uuid;

/** "Remind me to grade by". */
class MarkingDue extends WorkReceived
{
    /** The id depends on the marker and the date, so one date can only ever store one notice. */
    public function __construct(Activity $activity, User $marker, CarbonInterface $by)
    {
        parent::__construct($activity);

        $this->id = self::idFor($activity, $marker, $by);
    }

    public static function idFor(Activity $activity, User $marker, CarbonInterface $by): string
    {
        return Uuid::uuid5(Uuid::NAMESPACE_URL, "assignment-marking-due/{$activity->id}/{$marker->id}/{$by->getTimestamp()}")->toString();
    }

    /** Stored at once, so the next hourly run sees it even when the queue is slow. */
    public function viaConnections(): array
    {
        return ['database' => 'sync'];
    }

    public function databaseType(): string
    {
        return 'assignment.marking_due';
    }

    protected function title(): string
    {
        return __('Work for ":title" is still waiting to be marked', ['title' => $this->activity->title]);
    }
}
