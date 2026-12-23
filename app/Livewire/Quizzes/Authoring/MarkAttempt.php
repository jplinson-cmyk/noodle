<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Enums\AttemptStatus;
use App\Groups\Groups;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Reports\MarkAnswer;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Mark attempt')]
class MarkAttempt extends Component
{
    #[Locked]
    public QuizAttempt $attempt;

    /** @var array<int, array{points: string, feedback: string}> keyed by answer id */
    public array $marks = [];

    /** @var array<int, array{points: string, feedback: string}> what $marks held before this person changed it */
    #[Locked]
    public array $loaded = [];

    #[Locked]
    public string $status = '';

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        Gate::authorize('mark', $this->attempt);
    }

    public function mount(): void
    {
        $this->fillMarks();
    }

    public function save(): void
    {
        $this->store();
        $this->fillMarks();
        $this->status = $this->attempt->status === AttemptStatus::Graded
            ? __('Marks saved. This attempt is fully marked.')
            : __('Marks saved. Some answers still need a mark.');
    }

    public function saveAndNext(): void
    {
        $this->store();

        $next = $this->nextAttempt();

        $this->redirect($next
            ? route('quizzes.mark', $next)
            : route('quizzes.attempts', $this->attempt->activity), navigate: true);
    }

    public function render(): View
    {
        return view('livewire.quizzes.authoring.mark-attempt', [
            'answers' => $this->answers(),
            'finished' => $this->isFinished(),
            'hasNext' => $this->nextAttempt() !== null,
        ]);
    }

    private function store(): void
    {
        abort_unless($this->isFinished(), 404);

        $answers = $this->answers();
        $this->keepNewerValues($answers);
        $rules = [];

        foreach ($answers as $answer) {
            $rules["marks.{$answer->id}.points"] = [
                // An essay mark cannot be taken back, because there is no automatic mark to fall back on.
                $answer->marked_by && $answer->question['type'] === 'essay' ? 'required' : 'nullable',
                'numeric', 'decimal:0,2', 'min:0', 'max:'.(float) $answer->max_points,
            ];
            $rules["marks.{$answer->id}.feedback"] = ['nullable', 'string', 'max:10000'];
        }

        $this->validate($rules, [
            'marks.*.points.required' => __('Enter a mark.'),
            'marks.*.points.numeric' => __('Enter a number.'),
            'marks.*.points.decimal' => __('Use at most 2 decimals.'),
            'marks.*.points.min' => __('The mark cannot be below 0.'),
            'marks.*.points.max' => __('The mark cannot be above :max.'),
        ]);

        DB::transaction(function () use ($answers) {
            AttemptGrader::hold($this->attempt);

            foreach ($answers as $answer) {
                $points = MarkAnswer::shown($this->marks[$answer->id]['points'] ?? null);
                $feedback = trim((string) ($this->marks[$answer->id]['feedback'] ?? ''));

                $answer->feedback = $feedback === '' ? null : $feedback;

                // Only a changed mark becomes a person's mark. A cleared one goes back to automatic.
                if ($points !== MarkAnswer::shown($answer->points)) {
                    $answer->points = $points === '' ? null : $points;
                    $answer->marked_by = $points === '' ? null : Auth::id();
                }

                $answer->save();
            }

            AttemptGrader::grade($this->attempt);
        });

        $this->attempt->refresh();
    }

    private function fillMarks(): void
    {
        $this->marks = $this->loaded = $this->stored($this->answers());
    }

    /**
     * Another marker or a re-mark may have changed an answer since the form was filled.
     * A field this person left alone takes the newer value. One they changed too needs a second save.
     *
     * @param  Collection<int, QuizAnswer>  $answers
     */
    private function keepNewerValues(Collection $answers): void
    {
        $stored = $this->stored($answers);
        $clashes = [];

        foreach ($stored as $id => $fields) {
            foreach ($fields as $field => $now) {
                $typed = $this->marks[$id][$field] ?? '';
                $before = $this->loaded[$id][$field];

                if ($typed === $before) {
                    $this->marks[$id][$field] = $now;
                } elseif ($now !== $before && $now !== $typed) {
                    $clashes["marks.{$id}.{$field}"] = $field === 'points'
                        ? __('This mark is now :points. It changed after you opened the page. Save again to use yours instead.', ['points' => $now])
                        : __('This feedback changed after you opened the page. Save again to replace it with yours.');
                }
            }
        }

        $this->loaded = $stored;

        if ($clashes !== []) {
            throw ValidationException::withMessages($clashes);
        }
    }

    /**
     * @param  Collection<int, QuizAnswer>  $answers
     * @return array<int, array{points: string, feedback: string}>
     */
    private function stored(Collection $answers): array
    {
        return $answers->mapWithKeys(fn (QuizAnswer $answer) => [$answer->id => [
            'points' => MarkAnswer::shown($answer->points),
            'feedback' => $answer->feedback ?? '',
        ]])->all();
    }

    /** @return Collection<int, QuizAnswer> */
    private function answers(): Collection
    {
        return $this->attempt->answers()->with('marker')->get();
    }

    private function isFinished(): bool
    {
        return $this->attempt->status !== AttemptStatus::InProgress;
    }

    /** The oldest other attempt that needs marking and this person may mark. Never the marker's own. */
    private function nextAttempt(): ?QuizAttempt
    {
        return Groups::limit(QuizAttempt::where('activity_id', $this->attempt->activity_id), Auth::user(), $this->attempt->activity)
            ->where('status', AttemptStatus::Submitted)
            ->whereKeyNot($this->attempt->id)
            ->where('user_id', '!=', Auth::id())
            ->oldest('submitted_at')
            ->oldest('id')
            ->first();
    }
}
