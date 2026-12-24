<?php

namespace App\Courses;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Audit\Audit;
use App\Availability\Conditions;
use App\Content\Outline;
use App\Content\SubsectionType;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Course;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\Group;
use App\Models\Grouping;
use App\Models\Scale;
use App\Models\Section;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Adds copies of sections and activities of one course to the end of another. Nothing that is there changes, and
 * people's work, marks and posts are never copied. Callers authorise both courses first.
 */
final class ImportContent
{
    /** @var list<array{Section|Activity, Section|Activity}> originals with their copies */
    private array $pairs = [];

    /** @var list<string> */
    private array $skipped = [];

    private int $sections = 0;

    /** @param  array{names: bool, visibility: bool, groups: bool, gradebook: bool}  $options */
    private function __construct(private Course $from, private Course $to, private array $options) {}

    /**
     * Can take long when there are many files, so pages queue RunImport.
     *
     * @param  list<int>  $sectionIds
     * @param  list<int>  $activityIds
     * @param  array{names: bool, visibility: bool, groups: bool, gradebook: bool}  $options
     * @return array{sections: int, activities: int, skipped: list<string>}
     */
    public static function run(Course $from, Course $to, array $sectionIds, array $activityIds, array $options): array
    {
        $import = new self($from, $to, $options);

        return DB::transaction(function () use ($import, $from, $to, $sectionIds, $activityIds) {
            $groups = $import->groups();
            $items = $import->freeGradeItems();
            $gradebook = $import->gradebook($items);

            foreach ($from->sections()->whereKey($sectionIds)->get() as $section) {
                $import->section($section, $activityIds);
            }

            $items->each(fn (GradeItem $item) => GradeItem::whereKey($item->id)->toBase()->update($item->only('category_id', 'scale_id')));
            $import->relink($groups, $gradebook);

            $result = [
                'sections' => $import->sections,
                'activities' => count(array_filter($import->pairs, fn (array $pair) => $pair[0] instanceof Activity)),
                'skipped' => $import->skipped,
            ];
            Audit::log('course.imported', $to, $to, ['from' => $from->code, ...$result]);

            return $result;
        });
    }

    /**
     * Where each group and grouping leads: the one with the same name here, made first if that was asked for.
     *
     * @return array{groups: array<int, int>, groupings: array<int, int>}
     */
    private function groups(): array
    {
        $map = [];

        foreach (['groups' => Group::class, 'groupings' => Grouping::class] as $kind => $model) {
            $here = $model::where('course_id', $this->to->id)->pluck('id', 'name');
            $map[$kind] = [];

            foreach ($model::where('course_id', $this->from->id)->get() as $old) {
                if (! $here->has($old->name) && $this->options['groups']) {
                    $here[$old->name] = $model::create([
                        'course_id' => $this->to->id,
                        ...$old->only($kind === 'groups' ? ['name', 'description', 'messaging', 'visibility'] : ['name', 'description']),
                    ])->id;
                }

                if ($here->has($old->name)) {
                    $map[$kind][$old->id] = $here[$old->name];
                }
            }
        }

        if ($this->options['groups']) {
            DB::table('grouping_groups')->insertOrIgnore(
                DB::table('grouping_groups')->whereIn('grouping_id', array_keys($map['groupings']))->get()
                    ->map(fn ($link) => ['grouping_id' => $map['groupings'][$link->grouping_id], 'group_id' => $map['groups'][$link->group_id]])->all()
            );
        }

        return $map;
    }

    /**
     * Activity types copy their grade settings through their own form rules, which refuse a category or scale of
     * another course. So inside this transaction the originals have no category, and a scale from here.
     *
     * @return Collection<int, GradeItem> with the values to put back
     */
    private function freeGradeItems(): Collection
    {
        $items = GradeItem::where('course_id', $this->from->id)
            ->where(fn ($query) => $query->whereNotNull('category_id')->orWhereNotNull('scale_id'))
            ->with('scale')->lockForUpdate()->get();

        foreach ($items as $item) {
            $scale = $item->scale;

            if ($scale?->course_id !== null) {
                $scale = Scale::where('course_id', $this->to->id)->where('name', $scale->name)->get()->firstWhere('words', $scale->words)
                    ?? tap($scale->replicate()->unsetRelations()->fill(['course_id' => $this->to->id]))->save();
            }

            GradeItem::whereKey($item->id)->toBase()->update(['category_id' => null, 'scale_id' => $scale?->id]);
        }

        return $items;
    }

    /**
     * Where each grade category and manual grade item leads: the one with the same name here, or else a new one.
     *
     * @param  Collection<int, GradeItem>  $items  with their original categories
     * @return array{categories: array<int, int>, items: array<int, int>}
     */
    private function gradebook(Collection $items): array
    {
        $map = ['categories' => [], 'items' => []];

        if (! $this->options['gradebook']) {
            return $map;
        }

        $old = GradeCategory::where('course_id', $this->from->id)->orderBy('position')->orderBy('id')->get()->groupBy('parent_id');
        $copy = function (int $parent, ?int $into) use (&$copy, &$map, $old): void {
            foreach ($old->get($parent, []) as $category) {
                $map['categories'][$category->id] = $new = (GradeCategory::where('course_id', $this->to->id)->where('name', $category->name)->first()
                    ?? GradeBook::saveCategory($this->to, ['parent_id' => $into] + $category->only([
                        'name', 'aggregation', 'exclude_empty', 'drop_lowest', 'keep_highest', 'max_points', 'weight', 'extra_credit', 'display', 'decimals',
                    ])))->id;
                $copy($category->id, $new);
            }
        };

        foreach ($old->get('', []) as $root) {
            $copy($root->id, null);
        }

        foreach (GradeItem::where('course_id', $this->from->id)->whereNull('activity_id')->orderBy('position')->get() as $item) {
            $map['items'][$item->id] = (GradeItem::where('course_id', $this->to->id)->whereNull('activity_id')->where('title', $item->title)->first()
                ?? GradeBook::addManualItem($this->to, [
                    'category_id' => $map['categories'][$items->find($item->id)?->category_id ?? 0] ?? null,
                ] + $item->only(['title', 'type', 'scale_id', 'max_points', 'pass_points', 'is_visible', 'weight', 'extra_credit', 'display', 'decimals'])))->id;
        }

        return $map;
    }

    /** @param  list<int>  $activityIds */
    private function section(Section $section, array $activityIds): void
    {
        $into = $section->isGeneral() ? $this->to->sections()->where('position', 0)->sole() : $this->newSection($section);

        foreach ($section->activities()->whereKey($activityIds)->with('subsection')->get() as $activity) {
            try {
                $copy = Outline::duplicate($activity, $into);
            } catch (ValidationException) {
                $this->skipped[] = $activity->title;

                continue;
            }

            $this->pairs[] = [$activity, $copy];

            if ($activity->type === SubsectionType::KEY) {
                $new = $copy->subsection()->sole();
                $this->pairs[] = [$activity->subsection, $new];
                $inside = $new->activities()->get();
                // An activity whose add-on is not here was left out of the copy.
                [$missing, $copied] = $activity->subsection->activities()->get()->partition(fn (Activity $one) => ActivityTypes::for($one) instanceof MissingType);
                array_push($this->skipped, ...$missing->pluck('title'));

                foreach ($copied->values() as $index => $original) {
                    $this->pairs[] = [$original, $inside[$index]];
                }
            }
        }
    }

    private function newSection(Section $section): Section
    {
        $copy = $section->replicate()->unsetRelations();
        $copy->forceFill([
            'course_id' => $this->to->id,
            'position' => Outline::nextSectionPosition($this->to->id),
            'is_highlighted' => false,
            'availability' => null,
            ...$this->options['names'] ? [] : ['title' => '', 'summary' => null],
            ...$this->options['visibility'] ? [] : ['is_visible' => true],
        ])->save();

        $this->pairs[] = [$section, $copy];
        $this->sections++;

        return $copy;
    }

    /**
     * @param  array{groups: array<int, int>, groupings: array<int, int>}  $groups
     * @param  array{categories: array<int, int>, items: array<int, int>}  $gradebook
     */
    private function relink(array $groups, array $gradebook): void
    {
        $activities = collect($this->pairs)->filter(fn (array $pair) => $pair[0] instanceof Activity)
            ->mapWithKeys(fn (array $pair) => [$pair[0]->id => $pair[1]->id]);
        $old = GradeItem::whereIn('activity_id', $activities->keys())->get()->keyBy('activity_id');
        $new = GradeItem::whereIn('activity_id', $activities->values())->get()->keyBy('activity_id');
        $items = $gradebook['items'];

        foreach ($activities as $from => $to) {
            if ($old->has($from) && $new->has($to)) {
                $items[$old[$from]->id] = $new[$to]->id;
                $new[$to]->update($old[$from]->only('weight', 'extra_credit', 'display', 'decimals')
                    + ['category_id' => $gradebook['categories'][$old[$from]->category_id ?? 0] ?? null]);
            }
        }

        $ids = ['activities' => $activities->all(), 'items' => $items] + $groups;

        foreach ($this->pairs as [$from, $to]) {
            $to->update([
                'availability' => $from->availability === null ? null : Conditions::remap($from->availability, $ids),
                ...$from instanceof Activity ? [
                    'group_mode' => $from->group_mode,
                    'grouping_id' => $groups['groupings'][$from->grouping_id ?? 0] ?? null,
                ] : [],
            ]);
        }
    }
}
