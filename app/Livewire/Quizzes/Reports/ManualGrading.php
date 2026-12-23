<?php

namespace App\Livewire\Quizzes\Reports;

use App\Enums\AttemptStatus;
use App\Groups\Groups;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\Reports\MarkAnswer;
use Flux\Flux;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** Results > Manual grading: one question at a time, for everyone who answered it. */
class ManualGrading extends Component
{
    use ReportPage, WithPagination;

    public const SIZES = [10, 20, 50, 100];

    /** The place of the chosen question in the quiz. Empty shows the list of questions. */
    #[Url]
    public ?int $slot = null;

    /** waiting, marked (by a person) or all */
    #[Url(except: 'waiting')]
    public string $which = 'waiting';

    #[Url(except: 20)]
    public int $size = 20;

    /** @var array<int, array{points: string, comment: string}> by answer id */
    public array $marks = [];

    /** @var array<int, array{points: string, comment: string}> what $marks held before this person changed it */
    #[Locked]
    public array $loaded = [];

    public function open(int $slot, string $which = 'waiting'): void
    {
        $this->slot = $slot;
        $this->which = $which;
        $this->startOver();
    }

    public function back(): void
    {
        $this->reset('slot', 'which');
        $this->startOver();
    }

    public function updated(string $property): void
    {
        if (in_array($property, ['which', 'size', 'group'], true)) {
            $this->startOver();
        }
    }

    public function save(MarkAnswer $mark): void
    {
        $answers = $this->answers()->with('attempt.user')->findMany(array_keys($this->loaded));
        $changed = $answers->filter(fn (QuizAnswer $answer) => $this->typed($answer) !== $this->loaded[$answer->id]);

        $this->resetErrorBag();
        $this->refuseClashes($changed);
        $changed->isEmpty() || $this->validate(
            $changed->flatMap(fn (QuizAnswer $answer) => [
                "marks.{$answer->id}.points" => MarkAnswer::rules($answer),
                "marks.{$answer->id}.comment" => ['nullable', 'string', 'max:10000'],
            ])->all(),
            [
                'marks.*.points.required' => __('Enter a mark.'),
                'marks.*.points.numeric' => __('Enter a number.'),
                'marks.*.points.decimal' => __('Use at most 2 decimals.'),
                'marks.*.points.min' => __('The mark cannot be below 0.'),
                'marks.*.points.max' => __('The mark cannot be above :max.'),
            ],
        );

        DB::transaction(function () use ($changed, $mark) {
            foreach ($changed as $answer) {
                $answer->attempt->setRelation('activity', $this->activity);
                $mark($answer, $this->marks[$answer->id]['points'], $this->marks[$answer->id]['comment'], Auth::user());
            }
        });

        // Marked answers leave the waiting list, so the next ones move up to this page.
        if ($this->which !== 'waiting' && $this->rows()->hasMorePages()) {
            $this->nextPage();
        }

        $this->reset('marks', 'loaded');
        Flux::toast(trans_choice('{0}Nothing to save.|{1}1 mark saved.|[2,*]:count marks saved.', $changed->count()));
        $this->dispatch('page-shown');

        if ($this->which === 'waiting' && $this->rows()->isEmpty()) {
            $this->back();
        }
    }

    public function render(): View
    {
        $question = $this->slot === null ? null : ($this->questions()->get($this->slot) ?? abort(404));

        if ($question === null) {
            return $this->framed(view('livewire.quizzes.reports.manual-grading', [
                'question' => null, 'questions' => $this->questions(), 'counts' => $this->counts(),
            ]), __('Manual grading'));
        }

        $answers = $this->rows();

        foreach ($answers as $answer) {
            $this->loaded[$answer->id] ??= $this->stored($answer);
            $this->marks[$answer->id] ??= $this->loaded[$answer->id];
        }

        return $this->framed(view('livewire.quizzes.reports.manual-grading', [
            'question' => $question, 'answers' => $answers, 'decimals' => $this->activity->quiz->markDecimals(),
        ]), __('Manual grading'));
    }

    private function startOver(): void
    {
        $this->reset('marks', 'loaded');
        $this->resetErrorBag();
        $this->resetPage();
    }

    /** @return LengthAwarePaginator<int, QuizAnswer> */
    private function rows(): LengthAwarePaginator
    {
        $query = $this->answers()->where('slot', $this->slot)->with(['attempt.user', 'marker']);

        match ($this->which) {
            'marked' => $query->whereNotNull('marked_by'),
            'all' => null,
            default => $query->whereNull('points'),
        };

        return $query->orderBy('quiz_attempt_id')->paginate(in_array($this->size, self::SIZES, true) ? $this->size : 20);
    }

    /**
     * Answers of finished attempts that this person may mark. Never their own.
     *
     * @return Builder<QuizAnswer>
     */
    private function answers(): Builder
    {
        $attempts = Groups::limit(QuizAttempt::where('activity_id', $this->activity->id), Auth::user(), $this->activity, $this->chosenGroup($this->activity))
            ->whereIn('status', [AttemptStatus::Submitted, AttemptStatus::Graded])
            ->where('user_id', '!=', Auth::id());

        return QuizAnswer::whereIn('quiz_attempt_id', $attempts->select('id'));
    }

    /** @return Collection<int, object{slot: int, waiting: int, marked: int, total: int}> by place in the quiz */
    private function counts(): Collection
    {
        return $this->answers()->groupBy('slot')
            ->selectRaw('slot, count(*) as total, sum(case when points is null then 1 else 0 end) as waiting, sum(case when marked_by is not null then 1 else 0 end) as marked')
            ->toBase()->get()->keyBy('slot');
    }

    /** @return array{points: string, comment: string} */
    private function stored(QuizAnswer $answer): array
    {
        return ['points' => MarkAnswer::shown($answer->points), 'comment' => (string) $answer->feedback];
    }

    /** @return array{points: string, comment: string} */
    private function typed(QuizAnswer $answer): array
    {
        $typed = $this->marks[$answer->id] ?? [];
        $points = trim((string) ($typed['points'] ?? ''));

        return $this->marks[$answer->id] = [
            'points' => is_numeric($points) ? (string) (float) $points : $points, // "2.50" and "2.5" are the same mark
            'comment' => (string) ($typed['comment'] ?? ''),
        ];
    }

    /** @param  Collection<int, QuizAnswer>  $changed */
    private function refuseClashes(Collection $changed): void
    {
        $clashes = [];

        foreach ($changed as $answer) {
            if ($this->stored($answer) !== $this->loaded[$answer->id]) {
                $this->loaded[$answer->id] = $this->stored($answer);
                $clashes["marks.{$answer->id}.points"] = __('Someone else marked this after you opened the page: :points. Save again to use yours instead.', [
                    'points' => $answer->points === null ? __('no mark') : MarkAnswer::shown($answer->points),
                ]);
            }
        }

        if ($clashes !== []) {
            throw ValidationException::withMessages($clashes);
        }
    }
}
