<?php

namespace App\Livewire\Lesson;

use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Models\Activity;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Models\LessonPage;
use App\People\Download;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Attempts of every student, and how each question was answered. */
class Reports extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    /** attempts or questions */
    #[Url]
    public string $report = 'attempts';

    #[Url]
    public string $group = '';

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'lesson', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        abort_unless(Auth::user()->canMark($this->activity->course), 403);
    }

    public function updatedGroup(): void
    {
        $this->resetPage();
    }

    public function delete(int $id): void
    {
        Gate::authorize('update', $this->activity);
        $attempt = $this->attempts()->with('user')->findOrFail($id)->setRelation('activity', $this->activity);

        Attempts::delete($attempt);
        Flux::toast(variant: 'success', text: __('Attempt deleted.'));
    }

    /** The report on screen, for everyone in the chosen group and not only this page. */
    public function download(): StreamedResponse
    {
        Download::start('lesson_report.downloaded', $this->activity, $this->activity->course);

        if ($this->report === 'questions') {
            return Download::table('csv', "{$this->activity->title} questions", [__('Question'), __('Tries'), __('Right'), __('Answers')], $this->questions()->map(fn (array $row) => [
                $row['page']->title, $row['tries'], $row['page']->type === 'essay' ? null : $row['right'],
                $row['answers']->map(fn (int $count, string $text) => "{$text} ({$count})")->implode("\n"),
            ]));
        }

        return Download::table('csv', "{$this->activity->title} attempts", [__('Name'), __('Email'), __('Attempt'), __('Started'), __('Finished'), __('Minutes'), __('Score %')],
            $this->attempts()->with('user')->get()->sortBy([['user.name', 'asc'], ['user_id', 'asc'], ['number', 'asc']])->map(fn (LessonAttempt $attempt) => [
                $attempt->user->name, $attempt->user->email, $attempt->number,
                LocalTime::display($attempt->started_at), $attempt->finished_at ? LocalTime::display($attempt->finished_at) : null,
                $attempt->finished_at ? round($attempt->started_at->diffInSeconds($attempt->finished_at) / 60, 1) : null,
                $attempt->percent === null ? null : (float) $attempt->percent,
            ]));
    }

    public function render(): View
    {
        $byPage = $this->report === 'questions';

        return view('livewire.lesson.reports', [
            'byPage' => $byPage,
            'groups' => Groups::choices(Auth::user(), $this->activity),
            'summary' => $this->summary(),
            ...$byPage ? ['questions' => $this->questions()] : $this->students(),
        ])->title(__('Reports'))->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    /** @return array<string, mixed> */
    private function students(): array
    {
        $students = Groups::limit(GradeBook::students($this->activity->course), Auth::user(), $this->activity, $this->groupId(), 'users.id')->paginate(50);

        return [
            'students' => $students,
            'attempts' => $this->attempts()->whereIn('user_id', $students->modelKeys())->orderBy('number')->get()->groupBy('user_id'),
        ];
    }

    /** @return array<string, float|int|null> scores in percent, times in seconds */
    private function summary(): array
    {
        $done = $this->attempts()->whereNotNull('finished_at')->get(['id', 'percent', 'started_at', 'finished_at']);
        $times = $done->map(fn (LessonAttempt $attempt) => $attempt->started_at->diffInSeconds($attempt->finished_at));
        $scores = $done->pluck('percent')->filter(fn ($percent) => $percent !== null)->map(floatval(...));

        return [
            'count' => $done->count(),
            'average' => $scores->avg(), 'highest' => $scores->max(), 'lowest' => $scores->min(),
            'time' => $times->avg(), 'longest' => $times->max(), 'shortest' => $times->min(),
        ];
    }

    /** @return Collection<int, array{page: LessonPage, tries: int, right: int, answers: Collection<string, int>}> */
    private function questions(): Collection
    {
        // shortcut: counts in memory, count per answer in the database when a lesson has tens of thousands of tries.
        $tries = LessonAnswer::whereNotNull('max_points')->whereIn('lesson_attempt_id', $this->attempts()->select('lesson_attempts.id'))
            ->orderBy('id')->get(['lesson_page_id', 'response', 'is_correct'])->groupBy('lesson_page_id');

        return $this->activity->lesson->pages->filter->isQuestion()->values()->map(function (LessonPage $page) use ($tries) {
            $rows = $tries->get($page->id, collect());

            return [
                'page' => $page,
                'tries' => $rows->count(),
                'right' => $rows->where('is_correct', true)->count(),
                'answers' => $page->type === 'essay' ? collect()
                    : $rows->flatMap(fn (LessonAnswer $row) => $row->response['texts'] ?? [])->countBy()->sortDesc()->take(10),
            ];
        });
    }

    /** @return Builder<LessonAttempt> the attempts this member of staff may see */
    private function attempts(): Builder
    {
        return Groups::limit(
            LessonAttempt::where('lesson_attempts.activity_id', $this->activity->id)->where('is_preview', false)
                ->whereIn('user_id', GradeBook::students($this->activity->course)->reorder()->select('users.id')),
            Auth::user(), $this->activity, $this->groupId(),
        );
    }

    private function groupId(): ?int
    {
        return ctype_digit($this->group) ? (int) $this->group : null;
    }
}
