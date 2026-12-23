<?php

namespace App\Livewire\Reports;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Enrolment;
use App\People\BulkMessage;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Url;

/** Who did, and above all who did not, take part in one activity. */
class Participation extends Report
{
    protected const TITLE = 'Course participation';

    public const PERIODS = [1, 2, 3, 4, 5, 6, 7, 14, 21, 28, 60, 90, 180];

    /** Where people's work is kept, and the column with its date. Feedback is left out because it can be anonymous. */
    private const POSTS = [
        'assignment' => ['submissions', 'submitted_at'],
        'quiz' => ['quiz_attempts', 'started_at'],
        'choice' => ['choice_answers', 'created_at'],
        'glossary' => ['glossary_entries', 'created_at'],
        'database' => ['records', 'created_at'],
        'workshop' => ['workshop_submissions', 'submitted_at'],
        'forum' => ['posts', 'created_at'],
        'wiki' => ['wiki_versions', 'created_at'],
    ];

    #[Url]
    public ?int $activityId = null;

    /** Days back; empty for always. */
    #[Url]
    public string $period = '';

    #[Url]
    public string $role = 'student';

    /** views or posts */
    #[Url]
    public string $action = 'views';

    /** @var list<int|string> user ids */
    public array $selected = [];

    public string $message = '';

    public function updated(string $property): void
    {
        if (! str_starts_with($property, 'selected') && $property !== 'message') {
            parent::updated($property);
            $this->selected = [];
        }
    }

    public function selectPage(bool $on): void
    {
        $this->selected = $on ? $this->rows()->paginate(self::PER_PAGE)->pluck('user_id')->all() : [];
    }

    /** Ticks everyone in the list who did nothing. */
    public function selectIdle(): void
    {
        $activity = $this->activity(abort: true);

        $this->selected = $this->rows()->pluck('user_id')->diff($this->counts($activity)->keys())->values()->all();
    }

    public function sendMessage(): void
    {
        $this->validate(['message' => BulkMessage::RULES]);

        // Looked up through the list on screen, so ids from elsewhere fall away.
        $people = $this->rows()->whereIn('user_id', array_map(intval(...), $this->selected))->pluck('user_id')->all();

        if ($people === []) {
            throw ValidationException::withMessages(['message' => __('Select at least one person first.')]);
        }

        BulkMessage::send($this->course, $people, $this->message);
        $this->reset('message', 'selected');
    }

    public function render(): View
    {
        $activity = $this->activity();

        return $this->page('livewire.reports.participation', [
            'activities' => $this->course->activities()->visibleTo(auth()->user())->whereNotIn('type', ['label', 'subsection'])->orderBy('title')->get(['id', 'title', 'type']),
            'activity' => $activity,
            'rows' => $activity ? $this->rows()->paginate(self::PER_PAGE) : null,
            'counts' => $activity ? $this->counts($activity) : collect(),
            'canPost' => $activity && isset(self::POSTS[$activity->type]),
        ]);
    }

    private function activity(bool $abort = false): ?Activity
    {
        $activity = $this->activityId ? $this->course->activities()->find($this->activityId) : null;
        abort_if($abort && ! $activity, 404);

        return $activity;
    }

    /** @return \Illuminate\Database\Eloquent\Builder<Enrolment> */
    private function rows(): \Illuminate\Database\Eloquent\Builder
    {
        return $this->people(CourseRole::tryFrom($this->role));
    }

    /** @return Collection<int, int> how often each person did it, by person. People who did nothing are missing. */
    private function counts(Activity $activity): Collection
    {
        [$table, $date] = self::POSTS[$activity->type] ?? [null, null];
        $since = in_array((int) $this->period, self::PERIODS, true) ? now()->subDays((int) $this->period) : null;

        $query = match (true) {
            $this->action !== 'posts' || $table === null => AuditEvent::query()->toBase()->where('name', 'activity.viewed')
                ->where('subject_type', $activity->getMorphClass())->where('subject_id', $activity->id),
            $table === 'posts' => DB::table('posts')->whereNull('deleted_at')
                ->whereIn('discussion_id', DB::table('discussions')->where('activity_id', $activity->id)->whereNull('deleted_at')->select('id')),
            $table === 'wiki_versions' => DB::table('wiki_versions')
                ->whereIn('wiki_page_id', DB::table('wiki_pages')->where('activity_id', $activity->id)->select('id')),
            default => DB::table($table)->where('activity_id', $activity->id)->whereNotNull($date)
                ->when(in_array($table, ['glossary_entries', 'records'], true), fn (Builder $query) => $query->whereNull('deleted_at')),
        };

        return $query->when($since, fn (Builder $query) => $query->where($this->action === 'posts' && $date ? $date : 'created_at', '>=', $since))
            ->whereNotNull('user_id')->groupBy('user_id')->selectRaw('user_id, count(*) as n')->pluck('n', 'user_id');
    }
}
