<?php

namespace App\Livewire\Reports;

use App\People\CourseLog;
use Illuminate\Contracts\View\View;

/** The newest events, refreshed while the page is open. */
class LiveLogs extends Report
{
    protected const ABILITY = 'viewLogs';

    protected const TITLE = 'Live logs';

    public bool $paused = false;

    public function render(): View
    {
        return $this->page('livewire.reports.live-logs', [
            'rows' => CourseLog::rows($this->course, CourseLog::of($this->course)->latest('created_at')->latest('id')->limit(self::PER_PAGE)->get()),
        ]);
    }
}
