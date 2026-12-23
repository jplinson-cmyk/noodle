<?php

namespace App\Livewire\Quizzes\Reports;

use App\Enums\AttemptStatus;
use App\Enums\GradingMethod;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use App\People\Download;
use App\People\ParticipantQuery;
use App\Quizzes\Taking\Progress;
use App\Support\LocalTime;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Query\JoinClause;
use Illuminate\Support\Collection as BaseCollection;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Url;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The table of people and their attempts that Grades and Responses share: filters, columns, sorting, pages and download.
 * One row for each attempt, and one for a person without any when the filter asks for them.
 */
trait ListsAttempts
{
    use ReportPage, WithPagination;

    /** Changing one of these starts again at page one. */
    private const FILTERS = ['who', 'state', 'counted', 'first', 'last', 'size'];

    /** with, without, either: enrolled students by whether they have attempted. all: everyone who has, also former students. */
    #[Url(except: 'with')]
    public string $who = 'with';

    /** finished, in_progress, overdue, abandoned, or empty for every state. */
    #[Url]
    public string $state = '';

    /** At most one attempt of each student: the one their grade comes from. */
    #[Url]
    public bool $counted = false;

    #[Url]
    public string $first = '';

    #[Url]
    public string $last = '';

    #[Url(except: 30)]
    public int $size = 30;

    #[Url(except: 'name')]
    public string $sort = 'name';

    #[Url(except: 'asc')]
    public string $direction = 'asc';

    /** @var list<string> the columns that show, besides the name */
    public array $columns = ['email', 'state', 'started', 'completed', 'duration', 'grade', 'questions'];

    public function updatedListsAttempts(string $property): void
    {
        if (in_array($property, self::FILTERS, true)) {
            $this->resetPage();
        }
    }

    public function sortBy(string $column): void
    {
        abort_unless(in_array($column, ['name', 'email', 'started', 'completed', 'grade'], true), 422);

        $this->direction = $this->sort === $column && $this->direction === 'asc' ? 'desc' : 'asc';
        $this->sort = $column;
        $this->resetPage();
    }

    public function downloadTable(string $format): StreamedResponse
    {
        Download::start('attempts.downloaded', $this->activity, $this->activity->course);

        $questions = $this->questions();
        $max = (float) $this->activity->gradeItem?->max_points;

        $rows = (function () use ($questions, $max) {
            foreach ($this->people()->lazy(200)->chunk(200) as $people) {
                $attempts = $this->attemptsOf($people->pluck('attempt_id'));

                foreach ($people as $person) {
                    $attempt = $attempts->get($person->attempt_id);

                    yield [
                        $person->name,
                        $person->email,
                        $attempt ? $this->stateLabel($attempt) : '',
                        $attempt ? (string) LocalTime::display($attempt->started_at) : '',
                        $attempt ? (string) LocalTime::display($attempt->submitted_at) : '',
                        $attempt ? (string) Progress::duration($attempt) : '',
                        $attempt ? $this->grade($attempt, $max) : null,
                        ...$this->cells($questions, $attempt),
                    ];
                }
            }
        })();

        return Download::table($format, $this->activity->title.' '.$this->reportName(), [
            __('Name'), __('Email address'), __('State'), __('Started on'), __('Completed on'), __('Time taken'),
            __('Grade out of :max', ['max' => $max]), ...$this->headings($questions),
        ], $rows);
    }

    /** The grade of one attempt, or null while something in it waits for a mark. */
    protected function grade(QuizAttempt $attempt, float $max): ?float
    {
        return $attempt->status === AttemptStatus::Graded && $attempt->answers_sum_max_points > 0
            ? round($attempt->answers_sum_points / $attempt->answers_sum_max_points * $max, $this->activity->quiz->decimals_grade)
            : null;
    }

    protected function stateLabel(QuizAttempt $attempt): string
    {
        return match (true) {
            $attempt->status === AttemptStatus::Abandoned => __('Never submitted'),
            $attempt->status !== AttemptStatus::InProgress => __('Finished'),
            $attempt->isExpired() => __('Overdue'),
            default => __('In progress'),
        };
    }

    /**
     * People joined to their attempts, filtered and in order. Each row has attempt_id.
     *
     * @return Builder<User>
     */
    protected function people(): Builder
    {
        $course = $this->activity->course;
        $state = fn (Builder $query) => match ($this->state) {
            'finished' => $query->whereIn('quiz_attempts.status', [AttemptStatus::Submitted, AttemptStatus::Graded]),
            'in_progress' => $query->where('quiz_attempts.status', AttemptStatus::InProgress)
                ->where(fn (Builder $end) => $end->whereNull('quiz_attempts.expires_at')->orWhere('quiz_attempts.expires_at', '>', now())),
            'overdue' => $query->where('quiz_attempts.status', AttemptStatus::InProgress)->where('quiz_attempts.expires_at', '<=', now()),
            'abandoned' => $query->where('quiz_attempts.status', AttemptStatus::Abandoned),
            default => $query,
        };

        $query = User::query()
            ->select('users.*', 'quiz_attempts.id as attempt_id')
            ->leftJoin('quiz_attempts', fn (JoinClause $join) => $join
                ->on('quiz_attempts.user_id', '=', 'users.id')
                ->where('quiz_attempts.activity_id', $this->activity->id))
            ->when($this->who !== 'all', fn (Builder $q) => $q
                ->whereIn('users.id', GradeBook::students($course)->reorder()->select('users.id')))
            ->when($this->first !== '' || $this->last !== '', fn (Builder $q) => $q
                ->whereIn('users.id', ParticipantQuery::for($course, [], first: $this->first, last: $this->last)->select('user_id')));

        match ($this->who) {
            'without' => $query->whereNull('quiz_attempts.id'),
            'either' => $this->state === '' ? $query : $query->where(fn (Builder $either) => $either->whereNull('quiz_attempts.id')->orWhere($state)),
            default => $state($query->whereNotNull('quiz_attempts.id')),
        };

        if ($this->counted && $this->activity->quiz->grading_method !== GradingMethod::Average) {
            $query->where(fn (Builder $either) => $either->whereNull('quiz_attempts.id')->orWhere('quiz_attempts.id', '=', $this->countedAttempt()));
        }

        Groups::limit($query, Auth::user(), $this->activity, $this->chosenGroup($this->activity), 'users.id');

        $time = ['started' => 'quiz_attempts.started_at', 'completed' => 'quiz_attempts.submitted_at'][$this->sort] ?? null;
        $by = match ($this->sort) {
            'email' => 'users.email',
            'grade' => $this->share('quiz_attempts.id'),
            default => $time ?? 'users.name',
        };

        return $query
            // Databases disagree on where empty times go, so they always count as the earliest.
            ->when($time, fn (Builder $q) => $q->orderByRaw("{$time} is null ".($this->direction === 'desc' ? 'asc' : 'desc')))
            ->orderBy($by, $this->direction === 'desc' ? 'desc' : 'asc')
            ->orderBy('users.id')->orderBy('quiz_attempts.number');
    }

    /**
     * The id of the attempt that AttemptGrader::share() takes the grade of a row's person from.
     *
     * @return Builder<QuizAttempt>
     */
    private function countedAttempt(): Builder
    {
        $attempts = QuizAttempt::from('quiz_attempts as own')->select('own.id')
            ->where('own.activity_id', $this->activity->id)->whereColumn('own.user_id', 'users.id')
            ->limit(1);

        return match ($this->activity->quiz->grading_method) {
            // The first one counts even while an essay in it waits for a mark.
            GradingMethod::First => $attempts->where('own.status', '!=', AttemptStatus::InProgress)->orderBy('own.number'),
            GradingMethod::Latest => $attempts->where('own.status', AttemptStatus::Graded)->orderByDesc('own.number'),
            default => $attempts->where('own.status', AttemptStatus::Graded)->orderByDesc($this->share('own.id'))->orderBy('own.number'),
        };
    }

    /**
     * The part of the marks an attempt earned, for sorting. Times 1.0, or whole numbers would be divided without a remainder.
     *
     * @return Builder<QuizAnswer>
     */
    private function share(string $attemptId): Builder
    {
        return QuizAnswer::selectRaw('coalesce(1.0 * sum(points) / nullif(sum(max_points), 0), -1)')->whereColumn('quiz_attempt_id', $attemptId);
    }

    /** @return LengthAwarePaginator<int, User> */
    protected function peoplePage(): LengthAwarePaginator
    {
        return $this->people()->paginate(in_array($this->size, [10, 30, 50, 100], true) ? $this->size : 30);
    }

    /**
     * @param  iterable<int, ?int>  $ids
     * @return Collection<int, QuizAttempt> by id
     */
    protected function attemptsOf(iterable $ids): Collection
    {
        return $this->activity->attempts()->whereKey(collect($ids)->filter()->all())
            ->with(['answers' => fn ($answers) => $answers->select($this->answerColumns())])
            ->withSum('answers', 'points')->withSum('answers', 'max_points')
            ->get()->keyBy('id');
    }

    /** @return array<string, mixed> what both tables need in their view */
    protected function table(): array
    {
        $people = $this->peoplePage();
        $max = (float) $this->activity->gradeItem?->max_points;

        return [
            'quiz' => $this->activity->quiz,
            'people' => $people,
            'attempts' => $this->attemptsOf($people->pluck('attempt_id')),
            'questions' => $this->questions(),
            'maximum' => $max,
            // Passed along, because a public method could be called from the browser with any attempt.
            'gradeOf' => fn (QuizAttempt $attempt) => $this->grade($attempt, $max),
            'stateOf' => $this->stateLabel(...),
        ];
    }

    /** @return list<string> */
    abstract protected function answerColumns(): array;

    abstract protected function reportName(): string;

    /** @return list<string> the headings of the question columns in a download */
    abstract protected function headings(BaseCollection $questions): array;

    /** @return list<string|float|null> what a download shows for each question */
    abstract protected function cells(BaseCollection $questions, ?QuizAttempt $attempt): array;
}
