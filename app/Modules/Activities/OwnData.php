<?php

namespace App\Modules\Activities;

use App\Feedback\Responses;
use App\Lesson\Attempts;
use App\Models\Feedback;
use App\Models\FeedbackResponse;
use App\Models\GlossaryComment;
use App\Models\GlossaryEntry;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Models\User;

/** What one person wrote in surveys, glossaries and lessons, for the copy of their own data. */
final class OwnData
{
    /** @return array<string, list<array<string, mixed>>> */
    public static function of(User $person): array
    {
        return [
            // An anonymous answer cannot be found again, not even for its author.
            'feedback_responses' => FeedbackResponse::where('user_id', $person->id)->with('answers')->orderBy('id')->get()->map(function (FeedbackResponse $response) {
                $feedback = Feedback::with(['activity', 'items'])->find($response->activity_id);
                $items = $feedback->items->whereIn('id', $response->answers->pluck('feedback_item_id'));
                $texts = Responses::texts($response, $items);

                return [
                    'survey' => $feedback->activity?->title,
                    'sent_at' => $response->submitted_at,
                    'answers' => $items->map(fn ($item) => ['question' => $item->prompt, 'answer' => $texts[$item->id]])->values()->all(),
                ];
            })->all(),
            'glossary_entries' => GlossaryEntry::where('user_id', $person->id)->with(['activity', 'aliases'])->orderBy('id')->get()->map(fn (GlossaryEntry $entry) => [
                'glossary' => $entry->activity?->title,
                'concept' => $entry->concept,
                'definition' => $entry->definition,
                'keywords' => $entry->aliases->pluck('name')->all(),
                'written_at' => $entry->created_at,
            ])->all(),
            'glossary_comments' => GlossaryComment::where('user_id', $person->id)->orderBy('id')->get()
                ->map(fn (GlossaryComment $comment) => ['text' => $comment->body, 'written_at' => $comment->created_at])->all(),
            'lesson_attempts' => LessonAttempt::where('user_id', $person->id)->with(['activity.lesson', 'answers.page'])->orderBy('id')->get()->map(function (LessonAttempt $attempt) use ($person) {
                $released = $attempt->activity && Attempts::showsScore($attempt->activity, $person);

                return [
                    'lesson' => $attempt->activity?->title,
                    'number' => $attempt->number,
                    'started_at' => $attempt->started_at,
                    'finished_at' => $attempt->finished_at,
                    'percent' => $released ? $attempt->percent : null,
                    'answers' => $attempt->answers->whereNotNull('response')->map(fn (LessonAnswer $answer) => [
                        'question' => $answer->page?->title,
                        'answer' => $answer->response['texts'] ?? [],
                        'feedback' => $released ? $answer->feedback : null,
                    ])->values()->all(),
                ];
            })->all(),
        ];
    }
}
