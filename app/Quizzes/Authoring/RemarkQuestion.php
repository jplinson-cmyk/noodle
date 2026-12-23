<?php

namespace App\Quizzes\Authoring;

use App\Audit\Audit;
use App\Enums\AttemptStatus;
use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionVersion;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\AttemptGrader;
use App\Quizzes\AttemptQuestions;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

/**
 * Applies a corrected answer key to attempts of one quiz that were started before the correction.
 */
class RemarkQuestion
{
    /**
     * @param  QuestionVersion|null  $version  the version this quiz uses; null = the latest
     * @return array{updated: int, by_hand: int, changed: int}
     */
    public function __invoke(Question $question, Activity $quiz, ?QuestionVersion $version = null): array
    {
        $result = ['updated' => 0, 'by_hand' => 0, 'changed' => 0];

        $version ??= $question->latestVersion;

        DB::transaction(function () use ($question, $quiz, $version, &$result) {
            // The attempts before their answers, as when one answer is marked. The other order can deadlock.
            QuizAttempt::where('activity_id', $quiz->id)->whereHas('answers', fn ($answer) => $answer->where('question_id', $question->id))
                ->orderBy('id')->lockForUpdate()->get('id');
            $new = $version->type->value === 'calculated' ? null : AttemptQuestions::snapshot($version);
            $attempts = [];

            $answers = QuizAnswer::with('attempt')->where('question_id', $question->id)
                ->whereHas('attempt', fn ($attempt) => $attempt->where('activity_id', $quiz->id));

            foreach ($answers->lazyById() as $answer) {
                if ($answer->marked_by !== null) {
                    $result['by_hand']++;

                    continue;
                }

                $key = $new === null
                    ? $this->calculated($answer, $version->answer_key, $version->general_feedback)
                    : ($this->fits($new['question'], $new['answer_key'], $answer->question) ? $new['answer_key'] : null);

                if ($key === null) {
                    $result['changed']++;

                    continue;
                }

                $answer->update(['answer_key' => $key]);
                $result['updated']++;

                if (! in_array($answer->attempt->status, [AttemptStatus::InProgress, AttemptStatus::Abandoned], true)) {
                    $attempts[$answer->attempt->id] = $answer->attempt;
                }
            }

            foreach ($attempts as $attempt) {
                AttemptGrader::grade($attempt);
            }

            Audit::log('question.remarked', $quiz, $quiz->course, ['question_id' => $question->id, ...$result]);
        });

        return $result;
    }

    /**
     * Whether the new key can mark what the student saw: same type, and every part the key names was there.
     *
     * @param  array<string, mixed>  $new
     * @param  array<string, mixed>  $key
     * @param  array<string, mixed>  $shown
     */
    private function fits(array $new, array $key, array $shown): bool
    {
        $ids = fn (array $question, string $list) => collect($question[$list] ?? [])->pluck('text', 'id')->sortKeys()->all();

        if ($new['type'] !== ($shown['type'] ?? null)) {
            return false;
        }

        return match ($new['type']) {
            'single_choice', 'multiple_choice', 'true_false' => array_diff($key['correct'] ?? [], array_keys($ids($shown, 'options'))) === [],
            'matching' => $ids($new, 'stems') === $ids($shown, 'stems') && array_diff($key['pairs'], array_keys($ids($shown, 'options'))) === [],
            'ordering' => $ids($new, 'items') === $ids($shown, 'items'),
            'gap_select', 'cloze' => array_map(fn (array $gap) => [$gap['id'], $gap['kind'], $ids($gap, 'options')], $new['gaps'])
                === array_map(fn (array $gap) => [$gap['id'], $gap['kind'], $ids($gap, 'options')], $shown['gaps'] ?? []),
            default => true,
        };
    }

    /**
     * The corrected formula with the numbers this student got.
     *
     * @param  array<string, mixed>  $key
     * @return array<string, mixed>|null
     */
    private function calculated(QuizAnswer $answer, array $key, ?string $explanation): ?array
    {
        $values = $answer->answer_key['values'] ?? null;

        try {
            return $values === null ? null : [...Formula::key($key, $values), 'explanation' => $explanation];
        } catch (InvalidArgumentException) {
            return null; // the new formula uses a number this student never got
        }
    }
}
