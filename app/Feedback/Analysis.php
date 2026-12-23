<?php

namespace App\Feedback;

use App\Groups\Groups;
use App\Models\Activity;
use App\Models\FeedbackAnswer;
use App\Models\FeedbackItem;
use App\Models\FeedbackResponse;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;

/** Counts answers question by question. */
final class Analysis
{
    /**
     * The responses this person may see. With separate groups see isClosedTo().
     *
     * @return Builder<FeedbackResponse>
     */
    public static function responses(Activity $activity, User $viewer, ?int $groupId = null): Builder
    {
        $query = FeedbackResponse::where('activity_id', $activity->id);

        // A student who may read the analysis reads the whole of it.
        return $viewer->canMark($activity->course) ? Groups::limit($query, $viewer, $activity, $groupId) : $query;
    }

    /** Nobody can tell which group an anonymous answer came from, so an assistant with groups of their own reads none. */
    public static function isClosedTo(Activity $activity, User $viewer): bool
    {
        return $activity->feedback->is_anonymous && $viewer->canMark($activity->course) && Groups::visibleTo($viewer, $activity) !== null;
    }

    /**
     * @param  Collection<int, FeedbackItem>  $items
     * @param  Builder<FeedbackResponse>  $responses
     * @return list<array{item: FeedbackItem, answered: int, average: ?float, choices: list<array{text: string, value: ?float, count: int, percent: float}>, texts: list<string>}>
     */
    public static function of(Collection $items, Builder $responses): array
    {
        $answers = FeedbackAnswer::whereIn('feedback_item_id', $items->pluck('id'))
            ->whereIn('feedback_response_id', $responses->clone()->select('id'))
            ->get()
            ->reject(fn (FeedbackAnswer $answer) => $answer->value === null)
            // Not in the order people answered, nor in one that can be worked out from the ids.
            ->shuffle()
            ->groupBy('feedback_item_id');

        return $items->whereIn('type', Questions::ASKED)->map(function (FeedbackItem $item) use ($answers) {
            $values = $answers->get($item->id, collect())->pluck('value');
            $picked = $values->flatten()->countBy();
            $choices = collect($item->options['choices'] ?? [])->map(fn (array $choice) => [
                'text' => $choice['text'],
                'value' => isset($choice['value']) ? (float) $choice['value'] : null,
                'count' => $count = $picked->get($choice['id'], 0),
                'percent' => $values->isEmpty() ? 0.0 : 100 * $count / $values->count(),
            ]);

            return [
                'item' => $item,
                'answered' => $values->count(),
                'average' => match (true) {
                    $values->isEmpty() => null,
                    $item->type === 'numeric' => (float) $values->avg(),
                    $item->type === 'rated' => $choices->sum(fn (array $choice) => $choice['value'] * $choice['count']) / max(1, $choices->sum('count')),
                    default => null,
                },
                'choices' => $choices->all(),
                'texts' => $choices->isEmpty() ? $values->map(fn (mixed $value) => (string) $value)->all() : [],
            ];
        })->values()->all();
    }
}
