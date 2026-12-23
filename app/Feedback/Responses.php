<?php

namespace App\Feedback;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\FeedbackAnswer;
use App\Models\FeedbackItem;
use App\Models\FeedbackResponse;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;

/** The only writer of survey responses. Callers authorise and validate first. */
final class Responses
{
    public static function hasAnswered(Activity $activity, User $user): bool
    {
        return DB::table('feedback_respondents')->where('activity_id', $activity->id)->where('user_id', $user->id)->exists();
    }

    /** @param  array<int, mixed>  $answers  validated, by item id */
    public static function send(Activity $activity, User $user, array $answers): FeedbackResponse
    {
        $feedback = $activity->feedback;

        $response = DB::transaction(function () use ($activity, $feedback, $user, $answers) {
            // The key on this table settles a double click.
            $first = DB::table('feedback_respondents')->insertOrIgnore(['activity_id' => $activity->id, 'user_id' => $user->id]);

            if (! $first && ! $feedback->allows_many) {
                throw ValidationException::withMessages(['answers' => __('You have already answered these questions.')]);
            }

            $response = FeedbackResponse::create([
                'activity_id' => $activity->id,
                'user_id' => $feedback->is_anonymous ? null : $user->id,
                'number' => self::freeNumber($activity),
                'submitted_at' => $feedback->is_anonymous ? now()->startOfDay() : now(),
            ]);

            foreach ($feedback->items->whereIn('type', [...Questions::ASKED, 'information']) as $item) {
                FeedbackAnswer::create([
                    'feedback_response_id' => $response->id,
                    'feedback_item_id' => $item->id,
                    'value' => match (true) {
                        $item->type !== 'information' => Questions::clean($item, $answers[$item->id] ?? null),
                        // The minute would show who wrote it.
                        $feedback->is_anonymous && ($item->options['shows'] ?? null) === 'date' => now()->toDateString(),
                        default => Questions::information($item, $activity),
                    },
                ]);
            }

            return $response;
        });

        Completion::record($activity, $user, 'submitted');

        if ($feedback->notifies_staff) {
            Notification::send(self::teachers($activity), new FeedbackSent($activity, $feedback->is_anonymous ? null : $user));
        }

        return $response;
    }

    /** Someone who gave their name may answer again. An anonymous answer cannot be traced back to a person. */
    public static function delete(Activity $activity, FeedbackResponse $response): void
    {
        DB::transaction(function () use ($activity, $response) {
            $response->answers()->delete();
            $response->delete();

            if ($response->user_id && ! $activity->feedback->responses()->where('user_id', $response->user_id)->exists()) {
                DB::table('feedback_respondents')->where('activity_id', $activity->id)->where('user_id', $response->user_id)->delete();
                Completion::forget($activity, $response->user);
            }

            Audit::log('feedback.response_deleted', $activity, $activity->course, ['number' => $response->number]);
        });
    }

    public static function clear(Activity $activity): void
    {
        FeedbackAnswer::whereIn('feedback_response_id', FeedbackResponse::where('activity_id', $activity->id)->select('id'))->delete();
        FeedbackResponse::where('activity_id', $activity->id)->delete();
        DB::table('feedback_respondents')->where('activity_id', $activity->id)->delete();
    }

    /** Random, so the numbers do not show the order people answered in. */
    private static function freeNumber(Activity $activity): int
    {
        do {
            $number = random_int(1000, 999999);
        } while (FeedbackResponse::where('activity_id', $activity->id)->where('number', $number)->exists());

        return $number;
    }

    /** @return Collection<int, User> */
    private static function teachers(Activity $activity): Collection
    {
        return User::whereNull('suspended_at')->whereNull('erased_at')
            ->whereIn('id', $activity->course->enrolments()->active()->where('role', CourseRole::Teacher)->select('user_id'))
            ->get();
    }

    /**
     * Each answer of a response by item id, with nothing for a question left blank.
     *
     * @param  Collection<int, FeedbackItem>  $items
     * @return array<int, ?string>
     */
    public static function texts(FeedbackResponse $response, Collection $items): array
    {
        $values = $response->answers->pluck('value', 'feedback_item_id');

        return $items->mapWithKeys(fn (FeedbackItem $item) => [$item->id => Questions::text($item, $values->get($item->id))])->all();
    }
}
