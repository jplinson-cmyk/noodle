<?php

namespace Addons\Checklist;

use Addons\Checklist\Models\Checklist;
use Addons\Checklist\Models\ChecklistItem;
use Addons\Checklist\Models\ChecklistTick;
use App\Activities\ActivityType;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Support\LocalTime;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ChecklistType extends ActivityType
{
    public const MAX = 100;

    // Texts, because a menu in the browser cannot match an empty choice against null.
    public const EMPTY_ROW = ['id' => null, 'text' => '', 'kind' => 'must', 'due_at' => '', 'linked_activity_id' => ''];

    public function key(): string
    {
        return 'checklist';
    }

    public function label(): string
    {
        return __('Checklist');
    }

    public function description(): string
    {
        return __('A list of things to do, ticked by the student, by the teacher or by finishing another activity.');
    }

    public function icon(): string
    {
        return 'check-circle';
    }

    public function category(): string
    {
        return 'interactive';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Tick everything you must do') : parent::completionLabel($rule);
    }

    public function defaults(): array
    {
        return ['items' => array_fill(0, 5, self::EMPTY_ROW), 'who_ticks' => 'student', 'removed' => []];
    }

    public function rules(): array
    {
        return [
            'items' => ['required', 'array', 'list', 'max:'.self::MAX],
            'items.*.id' => ['nullable', 'integer'],
            'items.*.text' => ['nullable', 'string', 'max:500'],
            'items.*.kind' => ['required', Rule::in(['must', 'may', 'heading'])],
            'items.*.due_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'items.*.linked_activity_id' => ['nullable', 'integer'],
            'who_ticks' => ['required', Rule::in(['student', 'teacher', 'both'])],
            'removed' => ['array'],
            'removed.*' => ['integer'],
        ];
    }

    public function settingsView(): string
    {
        return 'checklist::settings';
    }

    public function load(Activity $a): array
    {
        $items = ChecklistItem::where('activity_id', $a->id)->orderBy('position')->orderBy('id')->get();

        return [
            'items' => $items->map(fn (ChecklistItem $item) => [
                ...$item->only('id', 'text', 'kind'),
                'due_at' => (string) LocalTime::forInput($item->due_at),
                'linked_activity_id' => $item->linked_activity_id ?? '',
            ])->pad(min(self::MAX, $items->count() + 2), self::EMPTY_ROW)->all(),
            'who_ticks' => Checklists::of($a)->who_ticks,
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $rows = collect($settings['items'])->filter(fn (array $row) => filled($row['text'] ?? null))->values();

        if ($rows->isEmpty()) {
            throw ValidationException::withMessages(['settings.items' => __('Write at least one item.')]);
        }

        if ($a->completion_rule === CompletionRule::Submitted && $rows->where('kind', 'must')->isEmpty()) {
            throw ValidationException::withMessages(['settings.items' => __('Students finish this list by ticking what they must do, so at least one item has to be a "Must do".')]);
        }

        // Whoever ticks one of these at this moment is waited for, so no tick is deleted without a warning.
        $old = ChecklistItem::where('activity_id', $a->id)->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        $ticked = Checklists::removed($a, $rows->all());

        if ($ticked->except($settings['removed'] ?? [])->isNotEmpty()) {
            throw ValidationException::withMessages(['settings.removed' => __('People have ticked items that you took out. Nothing is saved yet. Say below that they can go, or leave this page to keep them.')]);
        }

        $gone = $old->keys()->diff($rows->pluck('id'));
        ChecklistTick::whereIn('checklist_item_id', $gone)->delete();
        ChecklistItem::whereIn('id', $gone)->delete();

        Checklist::updateOrCreate(['activity_id' => $a->id], ['who_ticks' => $settings['who_ticks']]);

        // A link to anything else (a tampered form, or a copy in another course) is left out, and then people tick the item.
        $linkable = Activity::where('course_id', $a->course_id)->whereKeyNot($a->id)
            ->whereIn('id', $rows->pluck('linked_activity_id')->map(fn (mixed $id) => (int) $id))->pluck('id');

        foreach ($rows as $position => $row) {
            $isHeading = $row['kind'] === 'heading';
            $linked = (int) ($row['linked_activity_id'] ?? 0);

            // An id from another list (a tampered form, or a copy) is not in $old, so it only adds an item here.
            ($old[$row['id'] ?? 0] ?? new ChecklistItem(['activity_id' => $a->id]))->fill([
                'text' => trim($row['text']),
                'kind' => $row['kind'],
                'due_at' => $isHeading ? null : LocalTime::toUtc($row['due_at'] ?? null),
                'linked_activity_id' => ! $isHeading && $linkable->contains($linked) ? $linked : null,
                'position' => $position,
            ])->save();
        }

        Checklists::checkAll($a);
    }

    /** An empty list, such as one that came back from "Deleted items", stays empty. */
    public function duplicate(Activity $from, Activity $to): void
    {
        if (ChecklistItem::where('activity_id', $from->id)->exists()) {
            parent::duplicate($from, $to);
        }
    }

    public function reset(Activity $a): void
    {
        ChecklistTick::whereIn('checklist_item_id', ChecklistItem::where('activity_id', $a->id)->select('id'))->delete();
    }

    public function submitters(Activity $a): array
    {
        return Checklists::done($a);
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Students'), 'url' => route('checklist.overview', $a)]];
    }

    public function component(): string
    {
        return 'checklist::view';
    }
}
