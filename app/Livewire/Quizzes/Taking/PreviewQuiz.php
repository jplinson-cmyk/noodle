<?php

namespace App\Livewire\Quizzes\Taking;

use App\Enums\AttemptStatus;
use App\Enums\QuestionBehaviour;
use App\Models\Activity;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\AnswerMarker;
use App\Quizzes\AttemptGrader;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Responses;
use App\Quizzes\ReviewOptions;
use App\Quizzes\Taking\Progress;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Staff go through the quiz as students see it. There is no attempt, so nothing reaches the reports or the gradebook. */
class PreviewQuiz extends Component
{
    #[Locked]
    public Activity $activity;

    /** Names this try in the session, where the drawn questions and their keys wait. */
    #[Locked]
    public string $try = '';

    /** Counts from 1. */
    #[Locked]
    public int $page = 1;

    #[Locked]
    public bool $finished = false;

    /** @var array<int, mixed> by place in the quiz; shapes: App\Quizzes\Responses */
    public array $responses = [];

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_unless($this->activity->type === 'quiz' && $this->activity->course !== null, 404);

        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);

        if ($this->try === '') {
            $this->restart();
        }
    }

    public function restart(): void
    {
        abort_if(AttemptQuestions::problem($this->activity) !== null, 404);

        $this->try = Str::random(12);
        session(['quiz-preview' => [$this->try => AttemptQuestions::draw($this->activity)]]); // only the newest one is kept

        $this->reset('page', 'finished');
        $this->resetValidation();
        $this->responses = $this->answers()->mapWithKeys(fn (QuizAnswer $answer) => [$answer->id => Responses::toInput($answer->question, null)])->all();
    }

    public function goTo(int $page): void
    {
        $this->page = $page;
        $this->dispatch('page-shown');
    }

    /** Puts the right answer into every question that has one. */
    public function fillIn(): void
    {
        foreach ($this->answers() as $answer) {
            if ($right = AnswerMarker::rightResponse($answer->question, $answer->answer_key)) {
                $this->responses[$answer->id] = Responses::toInput($answer->question, $right);
            }
        }

        $this->resetValidation();
    }

    public function finish(): void
    {
        $this->resetValidation();

        foreach ($this->answers() as $answer) {
            try {
                $this->response($answer);
            } catch (InvalidArgumentException $e) {
                $this->addError("responses.{$answer->id}", $e->getMessage());
                $this->page = $this->pages()->search($answer->page) + 1;
                $this->dispatch('answer-refused', id: $answer->id);

                return;
            }
        }

        $this->finished = true;
        $this->dispatch('page-shown');
    }

    public function render(): View
    {
        $answers = $this->answers();
        $pages = $this->pages();
        $this->page = max(1, min($this->page, $pages->count()));

        foreach ($answers as $answer) {
            try {
                $answer->response = $this->response($answer);
            } catch (InvalidArgumentException) {
                continue; // finish() says what is wrong with it
            }

            if ($this->finished) {
                $answer->points = AttemptGrader::points($answer, QuestionBehaviour::Deferred);
                $answer->state = AnswerMarker::state($answer->question, $answer->points === null ? null : $answer->points / max(0.01, (float) $answer->max_points), $answer->response);
            }
        }

        $status = $this->finished ? AttemptStatus::Graded : AttemptStatus::InProgress;

        return view('livewire.quizzes.taking.preview-quiz', [
            'quiz' => $this->activity->quiz,
            'answers' => $answers,
            'pages' => $pages,
            'attempt' => (new QuizAttempt)->forceFill(['status' => $status])->setRelation('activity', $this->activity)->setRelation('user', Auth::user()), // for the panel, never saved
            'visible' => $this->finished ? $answers : $answers->where('page', $pages[$this->page - 1]),
            'numbers' => Progress::numbers($answers),
            'last' => $this->page === $pages->count(),
            'status' => $status,
            'show' => array_fill_keys(ReviewOptions::WHAT, $this->finished),
            'earned' => $answers->sum('points'),
            'total' => $answers->sum('max_points'),
        ])->title(__('Preview: :quiz', ['quiz' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Collection<int, QuizAnswer> never saved; their id is their place in the quiz */
    private function answers(): Collection
    {
        // 419 makes the browser offer to load the page again, which starts a new preview.
        return collect(session("quiz-preview.{$this->try}") ?? abort(419))
            ->map(fn (array $row) => (new QuizAnswer)->forceFill(['id' => $row['position'], ...$row]));
    }

    /** @return Collection<int, int> the page numbers, without gaps */
    private function pages(): Collection
    {
        return $this->answers()->pluck('page')->unique()->sort()->values();
    }

    /**
     * @return array<string, mixed>|null
     *
     * @throws InvalidArgumentException
     */
    private function response(QuizAnswer $answer): ?array
    {
        return Responses::fromInput($answer->question, $this->responses[$answer->id] ?? null);
    }
}
