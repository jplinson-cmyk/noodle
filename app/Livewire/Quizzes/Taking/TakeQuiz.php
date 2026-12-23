<?php

namespace App\Livewire\Quizzes\Taking;

use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use App\Quizzes\Responses;
use App\Quizzes\Taking\Progress;
use App\Quizzes\Taking\Shown;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use InvalidArgumentException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One page of an attempt. */
class TakeQuiz extends Component
{
    use RunsAttempt;

    /** @var array<int, mixed> what the student entered on this page, by answer id; shapes: App\Quizzes\Responses */
    public array $responses = [];

    /** Counts from 1. */
    #[Locked]
    public int $page = 1;

    public function mount(QuizAttempt $attempt): void
    {
        Gate::authorize('view', $attempt);

        $this->attempt = $attempt;

        if ($this->cannotAnswer()) {
            return;
        }

        Gate::authorize('update', $attempt);

        $this->open($this->isSequential() ? $attempt->current_page : (request()->integer('page') ?: $attempt->current_page));
    }

    /** Saves each answer as it changes. The browser sends one answer, or all of them at once. */
    public function updatedResponses(mixed $value, ?string $key): void
    {
        if ($this->cannotAnswer()) {
            return;
        }

        Gate::authorize('update', $this->attempt);

        foreach ($key === null ? array_keys($this->responses) : [(int) $key] as $id) {
            $this->keep($this->answer($id));
        }
    }

    /** Any page in free navigation; only the next one in sequential navigation. */
    public function goTo(int $page): void
    {
        if ($this->cannotAnswer() || $this->hasUnsavedAnswer()) {
            return;
        }

        Gate::authorize('update', $this->attempt);
        abort_if($this->isSequential() && $page !== $this->page + 1, 403);

        $this->open($page);
        $this->dispatch('page-shown');
    }

    /** "Finish attempt": on to the summary. */
    public function finish(): void
    {
        if (! $this->cannotAnswer() && ! $this->hasUnsavedAnswer()) {
            $this->redirectRoute('quizzes.summary', $this->attempt);
        }
    }

    public function check(int $id): void
    {
        $this->act($id, Attempts::check(...));
    }

    public function tryAgain(int $id): void
    {
        $this->act($id, Attempts::tryAgain(...));
    }

    public function flagQuestion(int $id): void
    {
        $this->act($id, fn (QuizAnswer $answer) => Attempts::flag($answer, ! $answer->flagged));
    }

    public function render(): View
    {
        $quiz = $this->attempt->activity->quiz;
        $show = Shown::to(Auth::user(), $this->attempt);

        return view('livewire.quizzes.taking.take-quiz', [
            ...$this->clock(),
            'quiz' => $quiz,
            'show' => $show,
            'shown' => $this->shownAnswers(),
            // Only for questions the student has checked, and only used where the review grid allows it.
            'keys' => $this->attempt->answers()->whereNotNull('tries')->pluck('answer_key', 'id'),
            'numbers' => Progress::numbers($this->answers),
            'last' => $this->page === count($this->pages),
            'sequential' => $this->isSequential(),
        ])->title($this->attempt->activity->title)->layoutData($this->around());
    }

    private function act(int $id, callable $action): void
    {
        if ($this->cannotAnswer()) {
            return;
        }

        Gate::authorize('update', $this->attempt);

        $answer = $this->answer($id);

        if ($this->getErrorBag()->has("responses.{$id}")) {
            return; // the last change is not saved, so there is nothing to check yet
        }

        $action($answer);

        unset($this->answers);
        $this->responses[$id] = $this->toInput($this->answer($id));
    }

    /** True when the time for answering is over, and the person is on their way to another page. */
    private function cannotAnswer(): bool
    {
        if ($this->isOver()) {
            return true;
        }

        if (Attempts::late($this->attempt)) {
            $this->redirectRoute('quizzes.summary', $this->attempt);

            return true;
        }

        return false;
    }

    /** An answer with an error is not saved, so leaving the page would lose it. Takes the student to it instead. */
    private function hasUnsavedAnswer(): bool
    {
        $field = $this->getErrorBag()->keys()[0] ?? null;

        if ($field !== null) {
            $this->dispatch('answer-refused', id: (int) str($field)->after('responses.')->value());
        }

        return $field !== null;
    }

    private function open(int $page): void
    {
        $this->page = max(1, min($page, count($this->pages)));

        if ($this->attempt->current_page !== $this->page) {
            $this->attempt->update(['current_page' => $this->page]);
        }

        $this->responses = $this->shownAnswers()
            ->mapWithKeys(fn (QuizAnswer $answer) => [$answer->id => $this->toInput($answer)])->all();
    }

    /** @return Collection<int, QuizAnswer> */
    private function shownAnswers(): Collection
    {
        return $this->answers->where('page', $this->pages[$this->page - 1] ?? 1)->values();
    }

    private function answer(int $id): QuizAnswer
    {
        return $this->shownAnswers()->find($id) ?? abort(404);
    }

    private function toInput(QuizAnswer $answer): mixed
    {
        return Responses::toInput($answer->question, $answer->response);
    }

    private function keep(QuizAnswer $answer): void
    {
        $field = "responses.{$answer->id}";
        $this->resetErrorBag($field);

        try {
            $response = Responses::fromInput($answer->question, $this->responses[$answer->id] ?? null);
        } catch (InvalidArgumentException $e) {
            $this->addError($field, $e->getMessage());

            return;
        }

        if ($answer->state === null && $response != $answer->response) {
            Attempts::save($answer, $response);
        }
    }

    private function isSequential(): bool
    {
        return $this->attempt->activity->quiz->navigation === 'sequential';
    }
}
