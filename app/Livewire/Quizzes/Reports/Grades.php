<?php

namespace App\Livewire\Quizzes\Reports;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\AttemptStatus;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Reports\Regrade;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Results > Grades: every attempt with its mark for each question. */
class Grades extends Component
{
    use ListsAttempts;

    /** @var list<int|string> attempt ids */
    public array $selected = [];

    /** The most changed marks to list after a regrade. The page holds on to them. */
    private const CHANGES_SHOWN = 200;

    /** @var array{saved: bool, count: int, rows: list<array<string, mixed>>}|null what the last regrade changed, or would change */
    #[Locked]
    public ?array $regraded = null;

    public function selectPage(bool $on): void
    {
        $this->selected = $on ? $this->peoplePage()->pluck('attempt_id')->filter()->map(strval(...))->values()->all() : [];
    }

    /** The ticked attempts, or every attempt of the group in the group menu. */
    public function regrade(Regrade $regrade, bool $save = false, bool $all = false): void
    {
        $rows = $regrade($this->activity, $all ? $this->reachable($this->chosenGroup($this->activity)) : $this->chosen(), $save);

        $this->regraded = ['saved' => $save, 'count' => count($rows), 'rows' => array_slice($rows, 0, self::CHANGES_SHOWN)];
    }

    public function deleteSelected(): void
    {
        $chosen = $this->chosen()->with('user')->get();

        DB::transaction(function () use ($chosen) {
            foreach ($chosen as $attempt) {
                $attempt->answers()->delete();
                $attempt->delete();
                Audit::log('attempt.deleted', $this->activity, $this->activity->course, ['user_id' => $attempt->user_id, 'number' => $attempt->number]);
            }

            foreach ($chosen->unique('user_id') as $attempt) {
                $this->afterDeleting($attempt);
            }
        });

        $this->reset('selected', 'regraded');
        Flux::modal('delete-attempts')->close();
        Flux::toast(trans_choice('{1}1 attempt deleted.|[0,*]:count attempts deleted.', $chosen->count()));
    }

    public function render(): View
    {
        return $this->framed(view('livewire.quizzes.reports.grades', [
            ...$this->table(),
            'average' => $this->average(),
            'marksOf' => $this->marks(...),
            'canChange' => Gate::allows('update', $this->activity),
        ]), __('Grades'));
    }

    /** @return Builder<QuizAttempt> the ticked attempts */
    private function chosen(): Builder
    {
        return $this->reachable()->whereKey($this->selected);
    }

    /** @return Builder<QuizAttempt> the attempts that belong to this quiz and that this person may see and change */
    private function reachable(?int $group = null): Builder
    {
        Gate::authorize('update', $this->activity);

        return Groups::limit(QuizAttempt::where('activity_id', $this->activity->id), Auth::user(), $this->activity, $group);
    }

    /** The grade follows from the attempts that are left. With none left, the mark goes too. */
    private function afterDeleting(QuizAttempt $attempt): void
    {
        $left = $this->activity->attempts()->where('user_id', $attempt->user_id)->where('status', '!=', AttemptStatus::InProgress)
            ->withSum('answers', 'points')->withSum('answers', 'max_points')->orderBy('number')->get();

        AttemptGrader::share($left, $this->activity->quiz->grading_method) === null
            ? GradeBook::record(GradeBook::itemFor($this->activity), $attempt->user, null)
            : AttemptGrader::recordScore($this->activity, $attempt->user);

        if ($this->activity->completion_rule === CompletionRule::Submitted && $left->where('status', '!=', AttemptStatus::Abandoned)->isEmpty()) {
            Completion::forget($this->activity, $attempt->user);
        }
    }

    /**
     * Over every marked attempt in the filter, not only this page.
     *
     * @return array{grade: ?float, questions: Collection<int, float>, count: int, ranges: list<int>} ranges: attempts in each tenth of the maximum
     */
    private function average(): array
    {
        $marked = fn () => QuizAttempt::whereIn('id', $this->people()->reorder()->select('quiz_attempts.id'))->where('status', AttemptStatus::Graded);

        // shortcut: reads two sums for each attempt; work it out in the database when a quiz has tens of thousands.
        $shares = $marked()->select('id')->withSum('answers', 'points')->withSum('answers', 'max_points')->toBase()->get()
            ->where('answers_sum_max_points', '>', 0)
            ->map(fn (object $attempt) => $attempt->answers_sum_points / $attempt->answers_sum_max_points);

        return [
            'grade' => $shares->isEmpty() ? null : $shares->avg() * (float) $this->activity->gradeItem?->max_points,
            'questions' => QuizAnswer::whereIn('quiz_attempt_id', $marked()->select('id'))->groupBy('slot')
                ->selectRaw('slot, avg(points) as average')->pluck('average', 'slot')->map(floatval(...)),
            'count' => $shares->count(),
            'ranges' => $shares->reduce(function (array $ranges, float $share) {
                $ranges[max(0, min(9, (int) floor(round($share * 10, 6))))]++; // full marks belong to the last range

                return $ranges;
            }, array_fill(0, 10, 0)),
        ];
    }

    /**
     * The answers with a mark to show: none while the attempt runs, or when it does not count.
     *
     * @return Collection<int, QuizAnswer> by place in the quiz
     */
    private function marks(?QuizAttempt $attempt): Collection
    {
        return in_array($attempt?->status, [AttemptStatus::Submitted, AttemptStatus::Graded], true) ? $attempt->answers->keyBy('slot') : new Collection;
    }

    protected function answerColumns(): array
    {
        return ['id', 'quiz_attempt_id', 'slot', 'position', 'points', 'max_points', 'state', 'flagged'];
    }

    protected function reportName(): string
    {
        return __('Grades');
    }

    protected function headings(Collection $questions): array
    {
        return $questions->map(fn (array $question) => __('Q. :number /:max', ['number' => $question['number'], 'max' => $question['max']]))->values()->all();
    }

    protected function cells(Collection $questions, ?QuizAttempt $attempt): array
    {
        $answers = $this->marks($attempt);

        return $questions->map(function (array $question, int $slot) use ($answers) {
            $answer = $answers->get($slot);

            return match (true) {
                $answer === null => '',
                $answer->points === null => __('Requires grading'),
                default => round((float) $answer->points, $this->activity->quiz->markDecimals()),
            };
        })->values()->all();
    }
}
