<?php

namespace App\Feedback;

use App\Models\Activity;
use App\Models\FeedbackItem;
use App\Support\LocalTime;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * What each kind of survey question holds, accepts and stores.
 *
 * options by type:
 * - choice, rated: style (radio, checkbox, dropdown), horizontal, choices [['id', 'text', 'value' (rated only)]]
 * - numeric: min, max. short_text: max_length. information: shows (date, course, category)
 */
final class Questions
{
    /** The ones a person answers. */
    public const ASKED = ['choice', 'rated', 'numeric', 'short_text', 'long_text'];

    private const LONGEST = 20000;

    /** @return array<string, string> */
    public static function types(): array
    {
        return [
            'choice' => __('Multiple choice'),
            'rated' => __('Multiple choice (rated)'),
            'numeric' => __('Numeric answer'),
            'short_text' => __('Short text answer'),
            'long_text' => __('Longer text answer'),
            'label' => __('Text and media area'),
            'information' => __('Information'),
            'page_break' => __('Page break'),
        ];
    }

    /**
     * Split at each page break. Never an empty page.
     *
     * @param  Collection<int, FeedbackItem>  $items
     * @return list<Collection<int, FeedbackItem>>
     */
    public static function pages(Collection $items): array
    {
        $pages = [collect()];

        foreach ($items as $item) {
            if ($item->type === 'page_break') {
                $pages[] = collect();
            } else {
                end($pages)->push($item);
            }
        }

        return array_values(array_filter($pages, fn (Collection $page) => $page->isNotEmpty())) ?: [collect()];
    }

    /**
     * Question numbers by item id. Texts and page breaks have none.
     *
     * @param  Collection<int, FeedbackItem>  $items
     * @return array<int, int>
     */
    public static function numbers(Collection $items): array
    {
        return $items->whereIn('type', self::ASKED)->values()
            ->mapWithKeys(fn (FeedbackItem $item, int $index) => [$item->id => $index + 1])->all();
    }

    /**
     * Validation rules for answers.{item id}.
     *
     * @param  Collection<int, FeedbackItem>  $items
     * @return array<string, list<mixed>>
     */
    public static function rules(Collection $items): array
    {
        $rules = [];

        foreach ($items->whereIn('type', self::ASKED) as $item) {
            $key = "answers.{$item->id}";
            $needed = $item->is_required ? 'required' : 'nullable';
            $ids = array_column($item->options['choices'] ?? [], 'id');

            if (($item->options['style'] ?? null) === 'checkbox') {
                $rules[$key] = [$needed, 'array'];
                $rules["{$key}.*"] = [Rule::in($ids)];

                continue;
            }

            $rules[$key] = [$needed, ...match ($item->type) {
                'choice', 'rated' => ['string', Rule::in($ids)],
                'numeric' => ['numeric', ...self::limits($item)],
                'short_text' => ['string', 'max:'.($item->options['max_length'] ?? 255)],
                default => ['string', 'max:'.self::LONGEST],
            }];
        }

        return $rules;
    }

    /** A validated answer as it is stored. Null = left blank. */
    public static function clean(FeedbackItem $item, mixed $value): mixed
    {
        return match ($item->type) {
            'choice', 'rated' => array_values(array_filter((array) $value, fn (mixed $id) => is_string($id) && $id !== '')) ?: null,
            'numeric' => is_numeric($value) ? (float) $value : null,
            default => blank($value) ? null : trim((string) $value), // "0" is an answer
        };
    }

    /** A stored answer as people read it. Null = no answer. */
    public static function text(FeedbackItem $item, mixed $value): ?string
    {
        if ($value === null || $value === []) {
            return null;
        }

        return is_array($value)
            ? collect($item->options['choices'] ?? [])->whereIn('id', $value)->pluck('text')->implode(', ')
            : (string) $value;
    }

    /** What an information item shows. The date is only known once the answers are sent. */
    public static function information(FeedbackItem $item, Activity $activity): string
    {
        return match ($item->options['shows'] ?? 'course') {
            'date' => (string) LocalTime::display(now()),
            'category' => (string) $activity->course->category?->name,
            default => $activity->course->title,
        };
    }

    /** @param  array<string, mixed>  $values */
    public static function add(Activity $activity, array $values): FeedbackItem
    {
        return FeedbackItem::create([
            ...$values,
            'activity_id' => $activity->id,
            'position' => (int) $activity->feedback->items()->max('position') + 1,
        ]);
    }

    /** @param  list<int>  $ids  every item of the survey, in the new order */
    public static function reorder(array $ids): void
    {
        DB::transaction(function () use ($ids) {
            foreach ($ids as $index => $id) {
                FeedbackItem::whereKey($id)->update(['position' => $index + 1]);
            }
        });
    }

    /** @return list<string> */
    private static function limits(FeedbackItem $item): array
    {
        return [
            ...isset($item->options['min']) ? ['min:'.$item->options['min']] : [],
            ...isset($item->options['max']) ? ['max:'.$item->options['max']] : [],
        ];
    }
}
