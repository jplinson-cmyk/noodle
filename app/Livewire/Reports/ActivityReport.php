<?php

namespace App\Livewire\Reports;

use App\Content\Contents;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\AuditEvent;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;

/** How often each activity was opened, and when last. */
class ActivityReport extends Report
{
    protected const TITLE = 'Activity report';

    public function render(): View
    {
        $views = Groups::limitCourse(AuditEvent::query(), Auth::user(), $this->course, $this->groupId())
            ->where('course_id', $this->course->id)->where('name', 'activity.viewed')
            ->where('subject_type', (new Activity)->getMorphClass())
            ->groupBy('subject_id')->toBase()
            ->selectRaw('subject_id, count(*) as views, count(distinct user_id) as people, max(created_at) as last_at')
            ->get()->keyBy('subject_id');

        return $this->page('livewire.reports.activity-report', [
            'sections' => Contents::for($this->course, Auth::user()),
            'views' => $views,
        ]);
    }
}
