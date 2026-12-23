<?php

namespace App\Livewire\Reports;

use App\Groups\Groups;
use App\Models\AuditEvent;
use App\Models\Enrolment;
use App\Models\User;
use App\People\CourseLog;
use App\People\Download;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Url;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Who did what in this course. */
class Logs extends Report
{
    protected const ABILITY = 'viewLogs';

    protected const TITLE = 'Logs';

    private const MAX_DOWNLOAD = 20000;

    #[Url]
    public string $person = '';

    /** One day, in the reader's own time zone. */
    #[Url]
    public string $day = '';

    #[Url]
    public string $activityId = '';

    #[Url]
    public string $action = '';

    #[Url]
    public string $level = '';

    #[Url]
    public string $origin = '';

    public function download(string $format): StreamedResponse
    {
        abort_unless(isset(Download::FORMATS[$format]), 422);
        Download::start('logs.downloaded', $this->course, $this->course);

        // shortcut: at most 20,000 lines in one file; make the file in the background when a course needs more.
        $rows = $this->events()->limit(self::MAX_DOWNLOAD)->get()->chunk(500)
            ->flatMap(fn ($events) => CourseLog::rows($this->course, $events))
            ->map(fn (array $row) => array_values(array_diff_key($row, ['id' => 0])));

        return Download::table($format, $this->course->code.' logs', [
            __('Time'), __('User full name'), __('Affected user'), __('Event context'), __('Component'), __('Event name'), __('Description'), __('Origin'), __('IP address'),
        ], $rows);
    }

    public function render(): View
    {
        $events = $this->events()->paginate(self::PER_PAGE);

        return $this->page('livewire.reports.logs', [
            'events' => $events,
            'leftOut' => $this->nameless() !== [],
            'rows' => CourseLog::rows($this->course, $events->getCollection()),
            'people' => User::whereIn('id', Enrolment::where('course_id', $this->course->id)->select('user_id'))->orderBy('name')->get(['id', 'name']),
            'activities' => $this->course->activities()->orderBy('title')->get(['id', 'title']),
        ]);
    }

    /** @return list<int> assignments whose work this list leaves out, because it is about one person or group */
    private function nameless(): array
    {
        return ctype_digit($this->person) || $this->groupId() !== null ? once(fn () => CourseLog::nameless($this->course)) : [];
    }

    /** @return Builder<AuditEvent> newest first */
    private function events(): Builder
    {
        $day = preg_match('/^\d{4}-\d{2}-\d{2}$/D', $this->day) && strtotime($this->day) ? LocalTime::toUtc($this->day) : null;

        return Groups::limitCourse(CourseLog::of($this->course), Auth::user(), $this->course, $this->groupId())
            ->when(ctype_digit($this->person), fn (Builder $query) => $query->where('user_id', (int) $this->person))
            ->when($this->nameless(), fn (Builder $query, array $ids) => CourseLog::whereNotInside($query, $ids))
            ->when(ctype_digit($this->activityId), fn (Builder $query) => CourseLog::whereActivity($query, (int) $this->activityId))
            ->when(isset(CourseLog::ACTIONS[$this->action]), fn (Builder $query) => CourseLog::whereAction($query, $this->action))
            ->when(isset(CourseLog::LEVELS[$this->level]), fn (Builder $query) => CourseLog::whereLevel($query, $this->level))
            ->when(isset(CourseLog::ORIGINS[$this->origin]), fn (Builder $query) => $this->origin === 'web' ? $query->whereNotNull('user_id') : $query->whereNull('user_id'))
            ->when($day, fn (Builder $query) => $query->where('created_at', '>=', $day)->where('created_at', '<', $day->copy()->addDay()))
            ->latest('created_at')->latest('id');
    }
}
