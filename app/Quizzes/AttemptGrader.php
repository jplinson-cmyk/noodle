<?php

namespace App\Quizzes;

use App\Enums\AttemptStatus;
use App\Enums\GradingMethod;
use App\Enums\QuestionBehaviour;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class AttemptGrader
{
    /**
     * Marks a finished attempt from its snapshot, sets its status and records the grade.
     * Safe to run again: marks a person gave are kept.
     */
    public static function grade(QuizAttempt $attempt): void
    {
        DB::transaction(function () use ($attempt) {
            self::hold($attempt);
            $waiting = false;

            foreach ($attempt->answers()->get() as $answer) {
                if ($answer->marked_by === null) {
                    $answer->points = self::points($answer, $attempt->behaviour);
                }

                // The state is about the answer itself: right after three tries is right, though it earns less.
                $share = match (true) {
                    $answer->marked_by === null => AnswerMarker::fraction($answer->question, $answer->answer_key, $answer->response),
                    $answer->max_points > 0 => $answer->points / $answer->max_points,
                    default => 0.0,
                };
                $answer->state = AnswerMarker::state($answer->question, $share, $answer->response);
                $answer->save();

                $waiting = $waiting || $answer->points === null;
            }

            $attempt->forceFill(['status' => $waiting ? AttemptStatus::Submitted : AttemptStatus::Graded])->save();

            self::recordScore($attempt->activity()->withTrashed()->first(), $attempt->user);
        });
    }

    /** Call it in a transaction before changing marks, so people marking other answers of the same attempt wait and see them. */
    public static function hold(QuizAttempt $attempt): void
    {
        $attempt->setRawAttributes(QuizAttempt::lockForUpdate()->findOrFail($attempt->id)->getAttributes(), true);
    }

    /**
     * The mark for one answer, counting earlier tries. Null = a person has to mark it.
     * A last answer that was never checked counts as one more try.
     */
    public static function points(QuizAnswer $answer, QuestionBehaviour $behaviour): ?float
    {
        $max = (float) $answer->max_points;
        $tries = $answer->tries ?? [];

        if ($tries === [] || in_array($behaviour, [QuestionBehaviour::Deferred, QuestionBehaviour::Immediate], true)) {
            return AnswerMarker::mark($answer->question, $answer->answer_key, $max, $answer->response);
        }

        $responses = array_column($tries, 'response');

        if (! AnswerMarker::isBlank($answer->response) && $answer->response != end($responses)) {
            $responses[] = $answer->response;
        }

        $penalty = self::penalty($answer->answer_key, $behaviour);
        $earned = [];

        foreach ($responses as $index => $response) {
            $fraction = AnswerMarker::fraction($answer->question, $answer->answer_key, $response);

            if ($fraction === null) {
                return null;
            }

            $earned[] = max(0, $fraction - $index * $penalty / 100);
        }

        // Adaptive keeps the best try. Interactive stops at the last one.
        return round(($behaviour === QuestionBehaviour::Interactive ? end($earned) : max($earned)) * $max, 5);
    }

    /**
     * What each wrong try costs, in percent of the question's mark.
     *
     * @param  array<string, mixed>|null  $key
     */
    public static function penalty(?array $key, QuestionBehaviour $behaviour): float
    {
        return match ($behaviour) {
            QuestionBehaviour::Adaptive, QuestionBehaviour::Interactive => (float) ($key['penalty'] ?? 100 / 3),
            default => 0.0,
        };
    }

    /**
     * Sends the student's quiz score to the gradebook, from the attempts the grading method counts.
     */
    public static function recordScore(Activity $activity, User $student): void
    {
        $method = $activity->quiz->grading_method;

        $share = fn () => self::share($activity->quiz->attempts()
            ->where('user_id', $student->id)
            ->where('status', '!=', AttemptStatus::InProgress)
            ->withSum('answers', 'points')
            ->withSum('answers', 'max_points')
            ->orderBy('number')
            ->get(), $method);

        if ($share() === null) {
            return;
        }

        $item = GradeBook::itemFor($activity);

        DB::transaction(function () use ($item, $student, $share) {
            GradeBook::row($item, $student);

            if (($now = $share()) !== null) {
                GradeBook::record($item, $student, round($now * $item->max_points, 2));
            }
        });
    }

    /**
     * Records every student's score again, after the grading method or the item's maximum changes.
     */
    public static function recordAllScores(Activity $activity): void
    {
        User::whereIn('id', $activity->quiz->attempts()->where('status', AttemptStatus::Graded)->select('user_id'))
            ->each(fn (User $student) => self::recordScore($activity, $student));
    }

    /**
     * The student's result as a share of the maximum, 0 to 1. Null when nothing counts yet.
     *
     * @param  Collection<int, QuizAttempt>  $attempts  finished ones, oldest first, with answers_sum_points and answers_sum_max_points
     */
    public static function share(Collection $attempts, GradingMethod $method): ?float
    {
        $attempts = $attempts->filter(fn (QuizAttempt $attempt) => $attempt->answers_sum_max_points > 0);

        // The first attempt counts even while an essay in it waits, so a later one must not take its place.
        $shares = ($method === GradingMethod::First ? $attempts->take(1) : $attempts)
            ->where('status', AttemptStatus::Graded)
            ->map(fn (QuizAttempt $attempt) => $attempt->answers_sum_points / $attempt->answers_sum_max_points);

        return $shares->isEmpty() ? null : (float) match ($method) {
            GradingMethod::Highest => $shares->max(),
            GradingMethod::Average => $shares->avg(),
            GradingMethod::First => $shares->first(),
            GradingMethod::Latest => $shares->last(),
        };
    }
}
