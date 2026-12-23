<?php

namespace App\Quizzes;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\AttemptStatus;
use App\Enums\QuestionBehaviour;
use App\Models\Activity;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\QuizOverride;
use App\Models\User;
use App\Quizzes\Taking\Limits;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use SensitiveParameter;
use Throwable;

/** The only writer of attempts and of the answers students give. */
class Attempts
{
    private const DEFAULT_GRACE_SECONDS = 86400;

    /**
     * Returns the student's open attempt, or starts one from a snapshot of the current questions.
     */
    public static function start(Activity $activity, User $user, #[SensitiveParameter] ?string $password = null): QuizAttempt
    {
        Gate::forUser($user)->authorize('attempt', $activity);

        // Outside the transaction, so refusing a new attempt does not undo this one ending.
        if ($current = self::current($activity, $user)) {
            return $current;
        }

        self::checkPassword($activity, $user, $password);

        try {
            return DB::transaction(fn () => self::open($activity, $user));
        } catch (UniqueConstraintViolationException) {
            // Another click got in first.
            return self::current($activity, $user) ?? abort(409);
        }
    }

    /** The student's open attempt. One whose time is up is closed, not returned. */
    public static function current(Activity $activity, User $user): ?QuizAttempt
    {
        $attempt = $activity->attempts()->whereBelongsTo($user)->where('status', AttemptStatus::InProgress)->first();

        return $attempt && ! self::ended($attempt) ? $attempt : null;
    }

    /** When answering stops: the attempt's own limit, or sooner if the quiz or course now closes earlier. */
    public static function endsAt(QuizAttempt $attempt): ?CarbonInterface
    {
        $activity = $attempt->activity;

        return $activity === null ? $attempt->expires_at : self::earliest(
            $attempt->expires_at,
            Limits::for($activity, $attempt->user)->closesAt,
            $activity->course?->ends_at,
        );
    }

    /** The last moment to submit: the end, or the end of the grace period where the quiz gives one. */
    public static function deadline(QuizAttempt $attempt): ?CarbonInterface
    {
        $end = self::endsAt($attempt);
        $quiz = $attempt->activity?->quiz;

        return $quiz?->time_expiry_action === 'grace'
            ? $end?->copy()->addSeconds($quiz->grace_seconds ?? self::DEFAULT_GRACE_SECONDS)
            : $end;
    }

    /** In the grace period: it can still be submitted, but not changed. */
    public static function late(QuizAttempt $attempt): bool
    {
        return $attempt->status === AttemptStatus::InProgress && self::past(self::endsAt($attempt)) && ! self::past(self::deadline($attempt));
    }

    /**
     * Why this student cannot start another attempt, or null when they can.
     *
     * @param  Collection<int, QuizAttempt>  $attempts  theirs, oldest first
     */
    public static function refusal(Activity $activity, User $user, Collection $attempts): ?string
    {
        $limits = Limits::for($activity, $user);

        if ($limits->attempts !== null && $attempts->count() >= $limits->attempts) {
            return __('No more attempts are allowed.');
        }

        $quiz = $activity->quiz;
        $delay = $attempts->count() === 1 ? $quiz->delay_first_seconds : $quiz->delay_later_seconds;
        $next = $delay ? $attempts->last()?->submitted_at?->copy()->addSeconds($delay) : null;

        if ($next?->isFuture()) {
            return $limits->closesAt && $next->gte($limits->closesAt)
                ? __('You cannot attempt this quiz again: it closes before your waiting time is over.')
                : __('You must wait until :time to re-attempt.', ['time' => LocalTime::display($next, $user)]);
        }

        return AttemptQuestions::problem($activity) === null ? null : __('This quiz is not ready yet.');
    }

    /** @param  array<string, mixed>|null  $response  the shape AnswerMarker describes; null = unanswered */
    public static function save(QuizAnswer $answer, ?array $response): void
    {
        self::change($answer, function (QuizAnswer $answer) use ($response) {
            self::mustBeOpen($answer);

            $answer->update(['response' => $response]);
        });
    }

    /** "Check": marks the saved answer now, as the quiz's behaviour says. */
    public static function check(QuizAnswer $answer): void
    {
        self::change($answer, function (QuizAnswer $answer, QuizAttempt $attempt) {
            self::mustBeOpen($answer);
            abort_unless(self::canCheck($answer, $attempt->behaviour), 403);

            if (AnswerMarker::isBlank($answer->response)) {
                throw ValidationException::withMessages(["responses.{$answer->id}" => __('Answer the question before you check it.')]);
            }

            $tries = $answer->tries ?? [];

            // Checking the same answer twice costs nothing.
            if ($tries !== [] && end($tries)['response'] == $answer->response && $attempt->behaviour !== QuestionBehaviour::Interactive) {
                return;
            }

            $fraction = AnswerMarker::fraction($answer->question, $answer->answer_key, $answer->response);
            $tries[] = ['response' => $answer->response, 'fraction' => $fraction, 'at' => now()->toIso8601String()];
            $done = match ($attempt->behaviour) {
                QuestionBehaviour::Immediate => true,
                QuestionBehaviour::Interactive => $fraction >= 1 || count($tries) > count($answer->answer_key['hints'] ?? []),
                default => false, // adaptive questions stay open until the attempt is submitted
            };

            $answer->update([
                'tries' => $tries,
                'state' => match (true) {
                    $done => AnswerMarker::state($answer->question, $fraction, $answer->response),
                    $attempt->behaviour === QuestionBehaviour::Interactive => 'hint',
                    default => null,
                },
            ]);
        });
    }

    /** "Try again": opens a question that is showing a hint. */
    public static function tryAgain(QuizAnswer $answer): void
    {
        self::change($answer, function (QuizAnswer $answer) {
            abort_unless($answer->state === 'hint', 403);

            $hint = $answer->answer_key['hints'][count($answer->tries) - 1] ?? [];

            $answer->update(['state' => null, 'response' => ($hint['clear'] ?? false) ? self::keepRight($answer) : $answer->response]);
        });
    }

    public static function flag(QuizAnswer $answer, bool $flagged): void
    {
        $answer->update(['flagged' => $flagged]);
    }

    /** Whether "Check" does anything for this question. Nobody can mark an essay on the spot. */
    public static function canCheck(QuizAnswer $answer, QuestionBehaviour $behaviour): bool
    {
        return ! $behaviour->isDeferred() && ! in_array($answer->question['type'], ['essay', 'description'], true);
    }

    /** Ends the attempt and marks what was saved. Doing it twice changes nothing. */
    public static function submit(QuizAttempt $attempt): void
    {
        DB::transaction(function () use ($attempt) {
            if (! self::finish($attempt, AttemptStatus::Submitted)) {
                return;
            }

            AttemptGrader::grade($attempt);
            Completion::record($attempt->activity, $attempt->user, 'submitted');
            Audit::log('attempt.submitted', $attempt, $attempt->activity->course);
        });
    }

    /** True when the attempt is over. Closes it first if its time is up: submitted or not counted, as the quiz says. */
    public static function ended(QuizAttempt $attempt): bool
    {
        if ($attempt->status === AttemptStatus::InProgress && self::past(self::deadline($attempt))) {
            $attempt->activity->quiz->time_expiry_action === 'submit' ? self::submit($attempt) : self::abandon($attempt);
        }

        return $attempt->status !== AttemptStatus::InProgress;
    }

    /** Closes every attempt whose time is up. Returns how many. */
    public static function expireOverdue(): int
    {
        $count = 0;

        // Attempts in a deleted activity or course wait until it is restored.
        $overdue = QuizAttempt::where('status', AttemptStatus::InProgress)
            ->whereHas('activity.course')
            ->where(fn (Builder $query) => $query
                ->where('expires_at', '<=', now())
                ->orWhereHas('activity', fn (Builder $activity) => $activity->where('closes_at', '<=', now()))
                ->orWhereHas('activity.course', fn (Builder $course) => $course->where('ends_at', '<=', now()))
                ->orWhereHas('quiz.overrides', fn (Builder $override) => $override->where('closes_at', '<=', now())));

        foreach ($overdue->lazyById() as $attempt) {
            try {
                $count += (int) self::ended($attempt);
            } catch (Throwable $e) {
                report($e); // one bad attempt must not hold up the rest
            }
        }

        return $count;
    }

    /**
     * Gives open attempts their end again. Call it after the dates, the time limit or an override of a quiz changes.
     *
     * @param  QuizOverride|null  $override  only for the people of this one
     */
    public static function retime(Activity $activity, ?QuizOverride $override = null): void
    {
        $activity->load('quiz.overrides');

        $activity->attempts()->where('status', AttemptStatus::InProgress)
            ->when($override?->user_id, fn (Builder $query, int $id) => $query->where('user_id', $id))
            ->when($override?->group_id, fn (Builder $query, int $id) => $query
                ->whereIn('user_id', DB::table('group_members')->where('group_id', $id)->select('user_id')))
            ->with('user.groups')->get()
            ->each(fn (QuizAttempt $attempt) => $attempt->update([
                'expires_at' => self::end($activity, $attempt->user, $attempt->started_at),
            ]));
    }

    private static function abandon(QuizAttempt $attempt): void
    {
        DB::transaction(function () use ($attempt) {
            if (self::finish($attempt, AttemptStatus::Abandoned)) {
                Audit::log('attempt.abandoned', $attempt, $attempt->activity->course);
            }
        });
    }

    /** False when it was already over. */
    private static function finish(QuizAttempt $attempt, AttemptStatus $status): bool
    {
        $now = now();

        $changed = QuizAttempt::whereKey($attempt->id)->where('status', AttemptStatus::InProgress)->update([
            'status' => $status,
            'submitted_at' => min($now, self::deadline($attempt) ?? $now),
        ]);

        $attempt->refresh();

        return $changed > 0;
    }

    /** Runs a change to one answer while nothing else can end or change its attempt. */
    private static function change(QuizAnswer $answer, callable $change): void
    {
        DB::transaction(function () use ($answer, $change) {
            $attempt = QuizAttempt::lockForUpdate()->findOrFail($answer->quiz_attempt_id);

            if ($attempt->status !== AttemptStatus::InProgress || self::past(self::endsAt($attempt))) {
                throw new AuthorizationException(__('This attempt has ended. Nothing more can be saved.'));
            }

            $change($answer->refresh(), $attempt);
        });
    }

    private static function mustBeOpen(QuizAnswer $answer): void
    {
        if ($answer->state !== null) {
            throw new AuthorizationException(__('This question is finished. Its answer can no longer change.'));
        }
    }

    /**
     * The right parts of an answer, for a hint that clears the rest.
     *
     * @return array<string, mixed>|null
     */
    private static function keepRight(QuizAnswer $answer): ?array
    {
        [$question, $key, $response] = [$answer->question, $answer->answer_key, $answer->response];

        $kept = match ($question['type']) {
            'multiple_choice' => ['selected' => array_values(array_intersect($response['selected'], $key['correct'] ?? []))],
            'matching' => ['pairs' => array_intersect_assoc($response['pairs'], $key['pairs'])],
            'gap_select', 'cloze' => ['gaps' => collect($question['gaps'])
                ->filter(fn (array $gap) => AnswerMarker::gap($gap, $key['gaps'][$gap['id']] ?? [], $response['gaps'][$gap['id']] ?? null) >= 1)
                ->mapWithKeys(fn (array $gap) => [$gap['id'] => $response['gaps'][$gap['id']]])->all()],
            default => null,
        };

        return AnswerMarker::isBlank($kept) ? null : $kept;
    }

    private static function checkPassword(Activity $activity, User $user, #[SensitiveParameter] ?string $password): void
    {
        $hashes = Limits::for($activity, $user)->passwords;

        if ($hashes === []) {
            return;
        }

        $tries = "quiz-password:{$activity->id}:{$user->id}";

        if (RateLimiter::tooManyAttempts($tries, 10)) {
            throw ValidationException::withMessages(['password' => __('Too many tries. Wait a minute and try again.')]);
        }

        if (blank($password) || ! collect($hashes)->contains(fn (string $hash) => Hash::check($password, $hash))) {
            RateLimiter::hit($tries);

            throw ValidationException::withMessages(['password' => __('That is not the password of this quiz.')]);
        }

        RateLimiter::clear($tries);
    }

    private static function past(?CarbonInterface $moment): bool
    {
        return $moment !== null && ! $moment->isFuture();
    }

    private static function earliest(?CarbonInterface ...$dates): ?CarbonInterface
    {
        return collect($dates)->filter()->min();
    }

    private static function end(Activity $activity, User $user, CarbonInterface $from): ?CarbonInterface
    {
        $limits = Limits::for($activity, $user);

        return self::earliest(
            $limits->minutes ? $from->copy()->addMinutes($limits->minutes) : null,
            $limits->closesAt,
            $activity->course->ends_at,
        );
    }

    private static function open(Activity $activity, User $user): QuizAttempt
    {
        // One query, so a second click cannot slip in between the checks below.
        $attempts = $activity->attempts()->whereBelongsTo($user)->orderBy('number')->get();

        if ($current = $attempts->firstWhere('status', AttemptStatus::InProgress)) {
            return $current;
        }

        if ($refusal = self::refusal($activity, $user, $attempts)) {
            throw new AuthorizationException($refusal);
        }

        $quiz = $activity->quiz;
        $now = now();
        $last = $quiz->builds_on_last ? $attempts->last() : null;

        $attempt = $activity->attempts()->create([
            'user_id' => $user->id,
            'number' => ($attempts->last()?->number ?? 0) + 1,
            'status' => AttemptStatus::InProgress,
            'behaviour' => $quiz->behaviour,
            'started_at' => $now,
            'expires_at' => self::end($activity, $user, $now),
        ]);

        // Building on the last attempt keeps its questions, so the answers still belong to them.
        $attempt->answers()->createMany($last
            ? $last->answers->map->only(['question_id', 'slot', 'position', 'page', 'heading', 'max_points', 'question', 'answer_key', 'response'])
            : AttemptQuestions::draw($activity, $user));

        Audit::log('attempt.started', $attempt, $activity->course);

        return $attempt;
    }
}
