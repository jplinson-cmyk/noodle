<?php

namespace App\Grades;

use App\Enums\Aggregation;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use Illuminate\Support\Collection;

/**
 * The categories and items of one course, and the sums over them. Nothing here is stored.
 *
 * Every aggregation is expressed as "how much does each child count", so a total is always the
 * weighted average of its children, and each item's part in the course total follows from it.
 */
final class GradeTree
{
    /** What totals() gives when the totals are kept from the reader. */
    public const NO_TOTALS = ['kept' => true, 'percent' => null, 'marked_share' => 0.0, 'categories' => [], 'shares' => []];

    /** The course total. Not saved yet in a course where nobody changed its settings. */
    public readonly GradeCategory $root;

    /** @var array<int, list<GradeItem|GradeCategory>> children by category id, in order; 0 is the course total */
    private array $inside = [];

    /** @param  Collection<int, GradeItem>  $items */
    public function __construct(Course $course, Collection $items)
    {
        $this->root = $course->gradeCategories->firstWhere('parent_id', null) ?? new GradeCategory;

        foreach ($course->gradeCategories->whereNotNull('parent_id')->toBase()->concat($items) as $node) {
            $parent = $node instanceof GradeItem ? $node->category_id : $node->parent_id;
            $this->inside[$parent === $this->root->id ? 0 : (int) $parent][] = $node;
        }

        foreach ($this->inside as &$nodes) {
            usort($nodes, fn ($a, $b) => [$a->position, $a instanceof GradeItem, $a->id] <=> [$b->position, $b instanceof GradeItem, $b->id]);
        }
    }

    /** @return list<GradeItem|GradeCategory> */
    public function children(?GradeCategory $category = null): array
    {
        return $this->inside[$category === null || $category->is($this->root) ? 0 : (int) $category->id] ?? [];
    }

    /**
     * Depth first: a category, what is inside it, then its total. The course total comes last.
     *
     * @return list<array{kind: 'category'|'item'|'total', node: GradeItem|GradeCategory, depth: int}>
     */
    public function rows(?GradeCategory $category = null, int $depth = 0): array
    {
        $rows = [];

        foreach ($this->children($category) as $node) {
            if ($node instanceof GradeItem) {
                $rows[] = ['kind' => 'item', 'node' => $node, 'depth' => $depth];
            } else {
                array_push($rows, ['kind' => 'category', 'node' => $node, 'depth' => $depth], ...$this->rows($node, $depth + 1));
            }
        }

        $rows[] = ['kind' => 'total', 'node' => $category ?? $this->root, 'depth' => $depth];

        return $rows;
    }

    /**
     * Categories a node may be put in, by indented name. A category cannot go inside itself.
     *
     * @return array<int, string>
     */
    public function options(?GradeCategory $except = null, ?GradeCategory $in = null, int $depth = 0): array
    {
        $options = [];

        foreach ($this->children($in) as $node) {
            if ($node instanceof GradeCategory && ! $node->is($except)) {
                $options += [$node->id => str_repeat('– ', $depth).$node->name] + $this->options($except, $node, $depth + 1);
            }
        }

        return $options;
    }

    /**
     * One student's totals.
     *
     * - categories: by category id, the course total under 0
     * - shares: by item id, the percentage of the course total each marked item makes up
     *
     * @param  Collection<int, ?Grade>  $grades  keyed by grade item id; plain rows with points and excluded will do
     * @return array{percent: ?float, marked_share: float, categories: array<int, array{percent: ?float, points: ?float, min: float, max: float}>, shares: array<int, float>}
     */
    public function totals(Collection $grades): array
    {
        $course = $this->work($this->root, $grades);

        return [
            'percent' => $course['categories'][0]['percent'] ?? null,
            'marked_share' => 100 * ($course['marked'] ?? 0.0),
            'categories' => $course['categories'] ?? [],
            'shares' => array_map(fn (float $share) => 100 * $share, $course['leaves'] ?? []),
        ];
    }

    /**
     * How much each child counts inside its category, as a percentage, whoever has a mark.
     *
     * @return array<string, float> keyed "item-1" or "category-1"
     */
    public function weights(): array
    {
        return $this->work($this->root, collect())['weights'] ?? [];
    }

    /**
     * @param  Collection<int, ?Grade>  $grades
     * @return ?array<string, mixed> null when nothing inside counts
     */
    private function work(GradeCategory $category, Collection $grades): ?array
    {
        $regular = $extra = $below = $weights = [];
        $method = $category->aggregation;

        foreach ($this->children($category) as $node) {
            if ($node instanceof GradeCategory) {
                if (! $inside = $this->work($node, $grades)) {
                    continue;
                }

                $below += $inside['categories'];
                $weights += $inside['weights'];
                $child = $inside;
            } else {
                $grade = $grades->get($node->id);

                if (! $node->takesPoints() || $grade?->excluded) {
                    continue;
                }

                $floor = (float) $node->min_points;
                $range = (float) $node->max_points - $floor;
                $mark = $grade?->points === null ? null : ((float) $grade->points - $floor) / $range;
                $child = ['mark' => $mark, 'full' => $range, 'seen' => $range, 'floor' => $floor, 'marked' => $mark === null ? 0.0 : 1.0, 'leaves' => [$node->id => 1.0]];
            }

            $child['key'] = ($node instanceof GradeItem ? 'item-' : 'category-').$node->id;
            $child['set'] = $node->weight === null ? null : (float) $node->weight;
            $node->extra_credit && $method->allowsExtraCredit() ? $extra[] = $child : $regular[] = $child;
        }

        $regular = array_values(array_filter($this->weigh($method, $regular), fn (array $child) => $child['weight'] > 0));

        if ($regular === []) {
            return null;
        }

        $all = array_sum(array_column($regular, 'weight'));
        $full = array_sum(array_column($regular, 'full'));

        foreach ($regular as $child) {
            $weights[$child['key']] = 100 * $child['weight'] / $all;
        }

        foreach ($extra as $child) {
            $weights[$child['key']] = $method === Aggregation::Natural && $child['set'] !== null ? $child['set'] : 100 * $child['full'] / $full;
        }

        $counted = $this->counted($category, $regular);
        $points = array_sum(array_column($counted, 'seen'));
        $mark = $counted === [] ? null : 0.0;
        $leaves = [];

        foreach ($counted as $child) {
            $mark += $child['weight'] * $child['mark'];
            $leaves += array_map(fn (float $share) => $share * $child['weight'], $child['leaves']);
        }

        foreach ($counted === [] ? [] : array_filter($extra, fn (array $child) => $child['mark'] !== null) as $child) {
            $share = $method === Aggregation::Natural && $child['set'] !== null ? $child['set'] / 100 : $child['seen'] / $points;
            $mark += $share * $child['mark'];
            $leaves += array_map(fn (float $part) => $part * $share, $child['leaves']);
        }

        $natural = $method === Aggregation::Natural;
        $mark = $mark === null ? null : min(1.0, $mark);
        $floor = $natural ? array_sum(array_column($mark === null ? $regular : $counted, 'floor')) : (float) $category->min_points;
        $seen = match (true) {
            ! $natural => (float) $category->max_points - $floor,
            $mark === null => $full,
            default => $points,
        };

        return [
            'mark' => $mark,
            'full' => $natural ? $full : $seen,
            'seen' => $seen,
            'floor' => $floor,
            'marked' => array_sum(array_map(fn (array $child) => $child['weight'] * $child['marked'], $regular)) / $all,
            'leaves' => $leaves,
            'weights' => $weights,
            'categories' => $below + [$category->is($this->root) || ! $category->exists ? 0 : $category->id => [
                'percent' => $mark === null ? null : 100 * $mark,
                'points' => $mark === null ? null : $floor + $mark * $seen,
                'min' => $floor,
                'max' => $floor + $seen,
            ]],
        ];
    }

    /**
     * Adds what each child counts for, before looking at who has a mark.
     *
     * @param  list<array<string, mixed>>  $children
     * @return list<array<string, mixed>>
     */
    private function weigh(Aggregation $method, array $children): array
    {
        // Natural: the weights typed by a person are percentages, and the rest is shared by maximum.
        $left = max(0, 100 - array_sum(array_column($children, 'set')));
        $shared = array_sum(array_map(fn (array $child) => $child['set'] === null ? $child['full'] : 0, $children));

        return array_map(fn (array $child) => $child + ['weight' => match ($method) {
            Aggregation::Natural => $child['set'] ?? $left * $child['full'] / $shared,
            Aggregation::WeightedMean => $child['set'] ?? 1.0,
            Aggregation::SimpleWeighted => $child['full'],
            default => 1.0,
        }], $children);
    }

    /**
     * The children that make up this student's total, with weights that add up to 1.
     *
     * @param  list<array<string, mixed>>  $children
     * @return list<array<string, mixed>>
     */
    private function counted(GradeCategory $category, array $children): array
    {
        $children = $category->exclude_empty
            ? array_values(array_filter($children, fn (array $child) => $child['mark'] !== null))
            : array_map(fn (array $child) => ['mark' => $child['mark'] ?? 0.0] + $child, $children);

        if ($children === []) {
            return [];
        }

        usort($children, fn (array $a, array $b) => $a['mark'] <=> $b['mark']);
        // At least one mark always stays, so a total never disappears because of these two settings.
        $children = array_slice($children, min($category->drop_lowest, count($children) - 1));

        if ($category->keep_highest > 0) {
            $children = array_slice($children, -$category->keep_highest);
        }

        $count = count($children);

        switch ($category->aggregation) {
            case Aggregation::Natural:
                // A category that is only partly marked counts for the points that were on offer so far.
                foreach ($children as &$child) {
                    $child['weight'] *= $child['set'] === null ? $child['seen'] / $child['full'] : 1;
                }
                unset($child);
                break;
            case Aggregation::Lowest:
                $children = array_slice($children, 0, 1);
                break;
            case Aggregation::Highest:
                $children = array_slice($children, -1);
                break;
            case Aggregation::Median:
                $children = array_slice($children, intdiv($count - 1, 2), $count % 2 ? 1 : 2);
                break;
            case Aggregation::Mode:
                $same = collect($children)->groupBy(fn (array $child) => (string) round($child['mark'], 4));
                $most = $same->max(fn (Collection $group) => $group->count());
                $children = $same->filter(fn (Collection $group) => $group->count() === $most)->last()->all();
                break;
            default:
        }

        $all = array_sum(array_column($children, 'weight'));

        return array_map(fn (array $child) => ['weight' => $child['weight'] / $all] + $child, $children);
    }
}
