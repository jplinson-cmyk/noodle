<?php

namespace App\Livewire\Quizzes\Reports;

use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\AnswerMarker;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;
use Livewire\Component;

/** Results > Responses: what everyone answered, side by side. */
class Responses extends Component
{
    use ListsAttempts;

    public bool $showResponse = true;

    public bool $showRight = false;

    public bool $showText = false;

    public function render(): View
    {
        return $this->framed(view('livewire.quizzes.reports.responses', [
            ...$this->table(),
            'parts' => $this->parts(),
            'cell' => $this->cell(...),
        ]), __('Responses'));
    }

    /** What one cell says. */
    private function cell(string $part, ?QuizAnswer $answer): string
    {
        return $answer === null ? '' : match ($part) {
            'text' => Str::squish(strip_tags(Str::markdown((string) $answer->question['prompt'], ['html_input' => 'strip']))),
            'response' => AnswerMarker::describe($answer->question, $answer->response),
            'right' => AnswerMarker::rightAnswer($answer->question, $answer->answer_key),
        };
    }

    /** @return array<string, string> the chosen columns for each question, with their labels */
    private function parts(): array
    {
        return array_filter([
            'text' => $this->showText ? __('Question :number') : null,
            'response' => $this->showResponse ? __('Response :number') : null,
            'right' => $this->showRight ? __('Right answer :number') : null,
        ]);
    }

    protected function answerColumns(): array
    {
        return ['id', 'quiz_attempt_id', 'slot', 'position', 'question', 'answer_key', 'response', 'points', 'max_points', 'state'];
    }

    protected function reportName(): string
    {
        return __('Responses');
    }

    protected function headings(Collection $questions): array
    {
        return $questions->flatMap(fn (array $question) => array_map(
            fn (string $label) => str_replace(':number', (string) $question['number'], $label), array_values($this->parts()),
        ))->all();
    }

    protected function cells(Collection $questions, ?QuizAttempt $attempt): array
    {
        $answers = $attempt?->answers->keyBy('slot');

        return $questions->flatMap(fn (array $question, int $slot) => array_map(
            fn (string $part) => $this->cell($part, $answers?->get($slot)), array_keys($this->parts()),
        ))->all();
    }
}
