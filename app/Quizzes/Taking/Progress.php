<?php

namespace App\Quizzes\Taking;

use App\Enums\AttemptStatus;
use App\Models\Quiz;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\AnswerMarker;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;

/** The words, numbers and icons of the question blocks and the navigation panel. */
final class Progress
{
    /**
     * Question numbers by answer id. Text between questions gets an "i", as it is no question.
     *
     * @param  Collection<int, QuizAnswer>  $answers  in the order shown
     * @return array<int, string>
     */
    public static function numbers(Collection $answers): array
    {
        $number = 0;
        $numbers = [];

        foreach ($answers as $answer) {
            $numbers[$answer->id] = self::isInformation($answer) ? 'i' : (string) ++$number;
        }

        return $numbers;
    }

    public static function isInformation(QuizAnswer $answer): bool
    {
        return $answer->question['type'] === 'description';
    }

    /**
     * What this person may know about a question: answered, unanswered, correct, partial, incorrect, needs_marking, information or hint.
     *
     * @param  array<string, bool>  $show  from Shown::to()
     */
    public static function state(QuizAnswer $answer, array $show): string
    {
        $known = $answer->state;

        // An adaptive question stays open, so what it is worth so far is in its last try.
        if ($known === null && ($tries = $answer->tries) && end($tries)['response'] == $answer->response) {
            $known = AnswerMarker::state($answer->question, end($tries)['fraction'], $answer->response);
        }

        // Attempts from before states were kept only have the mark.
        if ($known === null && $answer->points !== null) {
            $known = AnswerMarker::state($answer->question, $answer->points / max(0.01, (float) $answer->max_points), $answer->response);
        }

        return match (true) {
            self::isInformation($answer) => 'information',
            $known === 'hint' => 'hint',
            AnswerMarker::isBlank($answer->response) => 'unanswered',
            $known === 'needs_marking' => 'needs_marking',
            $known !== null && $show['correct'] => $known,
            default => 'answered',
        };
    }

    /** @return array{0: string, 1: ?string, 2: string} the words, an icon, and the colours of its button in the panel */
    public static function describe(string $state, AttemptStatus $status): array
    {
        $open = $status === AttemptStatus::InProgress;

        return match ($state) {
            'information' => [__('Information'), null, ''],
            'unanswered' => [$open ? __('Not yet answered') : __('Not answered'), null, ''],
            'hint' => [__('Try again'), 'arrow-path', 'border-warning-line bg-warning-soft text-warning'],
            'needs_marking' => [$open ? __('Answer saved') : __('Requires grading'), null, 'bg-neutral-soft'],
            'correct' => [__('Correct'), 'check', 'border-success-line bg-success-soft text-success'],
            'partial' => [__('Partially correct'), 'minus', 'border-warning-line bg-warning-soft text-warning'],
            'incorrect' => [__('Incorrect'), 'x-mark', 'border-danger-line bg-danger-soft text-danger'],
            default => [$open ? __('Answer saved') : __('Complete'), null, 'bg-neutral-soft'],
        };
    }

    /** "1 hour 5 minutes", or null while it runs. */
    public static function duration(QuizAttempt $attempt): ?string
    {
        return $attempt->submitted_at?->diffForHumans($attempt->started_at, ['syntax' => CarbonInterface::DIFF_ABSOLUTE, 'parts' => 2]);
    }

    /** The overall feedback for a grade, or null when no band is written for it. */
    public static function overallFeedback(Quiz $quiz, ?float $share): ?string
    {
        return $share === null ? null : $quiz->feedbackBands
            ->first(fn ($band) => round($share * 100, 2) >= (float) $band->min_percent)?->text;
    }
}
