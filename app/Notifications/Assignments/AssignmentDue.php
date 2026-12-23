<?php

namespace App\Notifications\Assignments;

use App\Models\Activity;
use App\Models\User;
use Carbon\CarbonInterface;
use Ramsey\Uuid\Uuid;

class AssignmentDue extends AssignmentNotice
{
    /** The id depends on the student and the deadline, so one deadline can only ever store one notice. */
    public function __construct(Activity $activity, User $student, CarbonInterface $deadline)
    {
        parent::__construct($activity);

        $this->id = self::idFor($activity, $student, $deadline);
    }

    public static function idFor(Activity $activity, User $student, CarbonInterface $deadline): string
    {
        return Uuid::uuid5(Uuid::NAMESPACE_URL, "assignment-due/{$activity->id}/{$student->id}/{$deadline->getTimestamp()}")->toString();
    }

    /** Stored at once, so the next hourly run sees it even when the queue is slow. */
    public function viaConnections(): array
    {
        return ['database' => 'sync'];
    }

    public function databaseType(): string
    {
        return 'assignment.due';
    }

    protected function title(): string
    {
        return __('":title" is due within 24 hours', ['title' => $this->activity->title]);
    }
}
