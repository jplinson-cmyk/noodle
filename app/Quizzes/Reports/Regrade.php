<?php

namespace App\Quizzes\Reports;

use App\Audit\Audit;
use App\Enums\AttemptStatus;
use App\Models\Activity;
use App\Models\QuestionVersion;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\QuizSlot;
use App\Quizzes\AttemptGrader;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Taking\Progress;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Marks finished attempts again with the questions as they are now. Marks a person gave stay. */
class Regrade
{
    /**
     * @param  Builder<QuizAttempt>  $attempts  of this activity
     * @param  bool  $save  false = only say what would change
     * @return list<array{attempt: int, name: string, number: int, question: string, from: ?float, to: ?float}>
     */
    public function __invoke(Activity $activity, Builder $attempts, bool $save): array
    {
        $slots = $activity->quiz->slots()->with('question.versions')->get()->keyBy('position');
        $changes = [];

        $attempts->whereIn('status', [AttemptStatus::Submitted, AttemptStatus::Graded])
            ->with(['user', 'answers.bankQuestion.versions'])
            ->chunkById(50, function (Collection $chunk) use ($activity, $slots, $save, &$changes) {
                foreach ($chunk as $attempt) {
                    $attempt->setRelation('activity', $activity);
                    array_push($changes, ...$this->one($attempt, $slots, $save));
                }
            });

        if ($save) {
            Audit::log('quiz.regraded', $activity, $activity->course, ['changed' => count($changes)]);
        }

        return $changes;
    }

    /**
     * @param  Collection<int, QuizSlot>  $slots  by position
     * @return list<array{attempt: int, name: string, number: int, question: string, from: ?float, to: ?float}>
     */
    private function one(QuizAttempt $attempt, Collection $slots, bool $save): array
    {
        $numbers = Progress::numbers($attempt->answers);
        $changes = [];

        foreach ($attempt->answers as $answer) {
            if ($answer->marked_by !== null || Progress::isInformation($answer)) {
                continue;
            }

            $from = $answer->points === null ? null : (float) $answer->points;
            $this->renew($answer, $slots->get($answer->slot));
            $to = AttemptGrader::points($answer, $attempt->behaviour);

            // Below 0.005 it is the same mark, saved before more than 2 decimals were kept.
            if (($from === null) !== ($to === null) || abs($from - $to) >= 0.005) {
                $changes[] = [
                    'attempt' => $attempt->id, 'name' => $attempt->user->name, 'number' => $attempt->number,
                    'question' => $numbers[$answer->id], 'from' => $from, 'to' => $to,
                ];
            }
        }

        if ($save) {
            DB::transaction(function () use ($attempt) {
                AttemptGrader::hold($attempt);
                $attempt->answers->each->save();
                AttemptGrader::grade($attempt);
            });
        }

        return $changes;
    }

    /** Gives an answer the key and the mark the question has now, if they still fit what the student saw. */
    private function renew(QuizAnswer $answer, ?QuizSlot $slot): void
    {
        $same = $slot !== null && ($slot->isRandom() || $slot->question_id === $answer->question_id);
        $version = $same && ! $slot->isRandom() ? $slot->currentVersion() : $answer->bankQuestion?->versions->first();

        if ($same) {
            $answer->max_points = $slot->mark;
        }

        if ($version !== null && ($key = $this->keyFor($answer, $version)) !== null) {
            $answer->answer_key = $key;
        }
    }

    /**
     * Null when the new version asks something else, such as other choices. Then the key the student had stays.
     *
     * @return array<string, mixed>|null
     */
    private function keyFor(QuizAnswer $answer, QuestionVersion $version): ?array
    {
        // Every attempt has its own numbers in a calculated question, so its key cannot be made again.
        if ($version->type->value === 'calculated') {
            return null;
        }

        $new = AttemptQuestions::snapshot($version);
        $ids = fn (array $question) => array_map(
            fn (string $part) => Arr::sort(array_map(
                fn (array $item) => $item['id'].':'.implode(',', Arr::sort(array_column($item['options'] ?? [], 'id'))),
                $question[$part] ?? [],
            )),
            ['options', 'stems', 'items', 'gaps'],
        );

        return $new['question']['type'] === $answer->question['type']
            && array_map(array_values(...), $ids($new['question'])) === array_map(array_values(...), $ids($answer->question))
                ? $new['answer_key'] : null;
    }
}
