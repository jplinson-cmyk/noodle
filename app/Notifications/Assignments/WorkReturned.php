<?php

namespace App\Notifications\Assignments;

class WorkReturned extends AssignmentNotice
{
    public function databaseType(): string
    {
        return 'assignment.returned';
    }

    protected function title(): string
    {
        return __('":title" was returned to you for another try', ['title' => $this->activity->title]);
    }
}
