<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Enums\QuestionBehaviour;
use App\Livewire\Quizzes\Authoring\Concerns\WorksInBank;
use App\Models\Course;
use App\Models\QuizAnswer;
use App\Quizzes\AnswerMarker;
use App\Quizzes\AttemptGrader;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Attempts;
use App\Quizzes\Responses;
use App\Quizzes\ReviewOptions;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Staff try a question out. Nothing is saved. */
class PreviewQuestion extends Component
{
    use WorksInBank;

    #[Locked]
    public int $questionId;

    /** Null = the latest version. */
    #[Locked]
    public ?int $version = null;

    /** Names this try in the session, where the frozen question and its key wait. */
    #[Locked]
    public string $try = '';

    #[Locked]
    public bool $finished = false;

    /** Answers checked so far, in the shape of QuizAnswer::$tries. */
    #[Locked]
    public array $tries = [];

    /** The last check was wrong and its hint shows, until "Try again". */
    #[Locked]
    public bool $hinting = false;

    /** A QuestionBehaviour. */
    public string $behaviour = 'deferred';

    /** What is typed, in the shape of App\Quizzes\Responses. */
    public mixed $answer = null;

    public string|int|float $mark = 1;

    public bool $show_answer = true;

    public bool $show_feedback = true;

    public function mount(Course $course, int $question): void
    {
        $this->course = $course;
        Gate::authorize('update', $course);

        $this->questionId = $this->question($question)->id;
        $this->version = request()->integer('version') ?: null;
        $this->restart();
        $this->mark = (string) (float) $this->shown()['mark'];
    }

    public function restart(): void
    {
        session()->forget("question-previews.{$this->try}");

        $versions = $this->question($this->questionId)->versions();
        // Written into the query, because PostgreSQL stops with an error at a value too big for the column.
        $version = $this->version ? $versions->whereIntegerInRaw('number', [$this->version])->firstOrFail() : $versions->firstOrFail();

        $this->try = Str::random(12);
        session(["question-previews.{$this->try}" => [...AttemptQuestions::snapshot($version, true), 'name' => $version->name, 'number' => $version->number, 'mark' => $version->default_mark]]);

        $this->answer = Responses::toInput($this->shown()['question'], null);
        $this->reset('finished', 'tries', 'hinting');
        $this->resetValidation();
    }

    public function updatedBehaviour(): void
    {
        $this->restart();
    }

    public function fillIn(): void
    {
        $shown = $this->shown();
        $this->answer = Responses::toInput($shown['question'], AnswerMarker::rightResponse($shown['question'], $shown['answer_key']));
        $this->resetValidation();
    }

    /** Marks the answer now, as the chosen behaviour does in an attempt. */
    public function check(): void
    {
        $shown = $this->shown();
        $behaviour = $this->behaviour();
        abort_if($this->finished || $this->hinting || ! Attempts::canCheck($this->asAnswer(null), $behaviour), 404);

        $response = $this->response();

        if (AnswerMarker::isBlank($response)) {
            throw ValidationException::withMessages(['answer' => __('Answer the question before you check it.')]);
        }

        $interactive = $behaviour === QuestionBehaviour::Interactive;

        // Checking the same answer twice costs nothing.
        if ($interactive || $this->tries === [] || end($this->tries)['response'] != $response) {
            $this->tries[] = ['response' => $response, 'fraction' => $fraction = AnswerMarker::fraction($shown['question'], $shown['answer_key'], $response)];
            $this->finished = $behaviour === QuestionBehaviour::Immediate
                || ($interactive && ($fraction >= 1 || count($this->tries) > count($shown['answer_key']['hints'] ?? [])));
            $this->hinting = $interactive && ! $this->finished;
        }
    }

    public function tryAgain(): void
    {
        abort_unless($this->hinting, 404);

        ['question' => $question, 'answer_key' => $key] = $this->shown();

        if ($key['hints'][count($this->tries) - 1]['clear'] ?? false) {
            $this->answer = Responses::toInput($question, AnswerMarker::keepRight($question, $key, end($this->tries)['response']));
        }

        $this->hinting = false;
    }

    public function finish(): void
    {
        $this->validate(['mark' => ['required', 'numeric', 'between:0,999999.99']]);
        $this->response();
        $this->finished = true;
        $this->hinting = false;
    }

    public function render(): View
    {
        $shown = $this->shown();
        $response = $this->finished ? $this->response() : null;
        $last = end($this->tries) ?: null;

        return view('livewire.quizzes.authoring.preview-question', [
            'name' => $shown['name'],
            'number' => $shown['number'],
            'question' => $shown['question'],
            'key' => $shown['answer_key'],
            'response' => $response,
            'earned' => $this->finished ? AttemptGrader::points($this->asAnswer($response), $this->behaviour()) : null,
            'behaviours' => QuestionBehaviour::cases(),
            'canCheck' => Attempts::canCheck($this->asAnswer(null), $this->behaviour()),
            'last' => $last,
            'hint' => $this->hinting ? ($shown['answer_key']['hints'][count($this->tries) - 1] ?? null) : null,
            'left' => count($shown['answer_key']['hints'] ?? []) + 1 - count($this->tries),
            'show' => array_replace(array_fill_keys(ReviewOptions::WHAT, true), ['answer' => $this->show_answer, 'specific' => $this->show_feedback, 'general' => $this->show_feedback]),
        ])->title(__('Preview: :question', ['question' => $shown['name']]))->layoutData(['course' => $this->course]);
    }

    private function behaviour(): QuestionBehaviour
    {
        return QuestionBehaviour::tryFrom($this->behaviour) ?? QuestionBehaviour::Deferred;
    }

    /**
     * The try as an answer of an attempt, so that it is marked by the same rules. Never saved.
     *
     * @param  array<string, mixed>|null  $response
     */
    private function asAnswer(?array $response): QuizAnswer
    {
        ['question' => $question, 'answer_key' => $key] = $this->shown();

        return new QuizAnswer(['question' => $question, 'answer_key' => $key, 'response' => $response, 'tries' => $this->tries, 'max_points' => max(0, min(999999.99, (float) $this->mark))]);
    }

    /** @return array<string, mixed> */
    private function shown(): array
    {
        return session("question-previews.{$this->try}") ?? abort(404);
    }

    /** @return array<string, mixed>|null */
    private function response(): ?array
    {
        try {
            return Responses::fromInput($this->shown()['question'], $this->answer);
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['answer' => $e->getMessage()]);
        }
    }
}
