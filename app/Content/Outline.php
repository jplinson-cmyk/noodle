<?php

namespace App\Content;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\QuizAttempt;
use App\Models\Section;
use App\Models\Submission;
use Illuminate\Support\Facades\DB;

/**
 * The order, copying and removal of sections and activities in a course.
 *
 * Section positions run 1, 2, 3 without gaps, because "Section 3" and "week 3" are read from them.
 * Position 0 is the General section, which stays where it is.
 */
class Outline
{
    /** General and some unnamed sections, for a new course. */
    public static function begin(Course $course, int $sections = 4): void
    {
        foreach (range(0, $sections) as $position) {
            $course->sections()->create(['title' => '', 'position' => $position]);
        }
    }

    /** An unnamed section at this place, or at the end. */
    public static function addSection(Course $course, ?int $position = null): Section
    {
        return DB::transaction(function () use ($course, $position) {
            $section = $course->sections()->create(['title' => '', 'position' => self::nextSectionPosition($course->id)]);

            if ($position !== null) {
                self::placeSection($section, $position);
            }

            return $section->refresh();
        });
    }

    /** $step is -1 (up) or 1 (down). At either end nothing happens. */
    public static function moveSection(Section $section, int $step): void
    {
        DB::transaction(function () use ($section, $step) {
            $ids = self::sectionIds($section->course_id);

            self::renumber(Section::class, self::swap($ids, $section->id, $step), 1);
        });
    }

    /** $position counts from 1; anything past either end means that end. General does not move. */
    public static function placeSection(Section $section, int $position): void
    {
        if ($section->isGeneral()) {
            return;
        }

        DB::transaction(function () use ($section, $position) {
            $ids = self::sectionIds($section->course_id);

            self::renumber(Section::class, self::insert($ids, $section->id, $position - 1), 1);
        });
    }

    /** Past the end of its section, an activity goes into the section next door. */
    public static function moveActivity(Activity $activity, int $step): void
    {
        DB::transaction(function () use ($activity, $step) {
            $ids = self::activityIds($activity->section_id);
            $moved = self::swap($ids, $activity->id, $step);

            if ($moved !== $ids) {
                self::renumber(Activity::class, $moved);

                return;
            }

            $sections = self::sectionIds($activity->course_id, withGeneral: true);
            $at = array_search($activity->section_id, $sections);
            $next = $at === false ? null : ($sections[$at + $step] ?? null);

            if ($next === null) {
                return;
            }

            $neighbours = self::activityIds($next);
            $activity->forceFill(['section_id' => $next])->save();

            self::renumber(Activity::class, $step > 0
                ? [$activity->id, ...$neighbours]
                : [...$neighbours, $activity->id]);
        });
    }

    /** $position counts from 0; anything past the end means the end. False, and nothing moves, for a subsection inside another. */
    public static function placeActivity(Activity $activity, Section $into, int $position): bool
    {
        abort_if($into->course_id !== $activity->course_id, 404);

        if ($activity->type === SubsectionType::KEY && $into->parent_activity_id !== null) {
            return false;
        }

        DB::transaction(function () use ($activity, $into, $position) {
            $activity->forceFill(['section_id' => $into->id])->save();

            self::renumber(Activity::class, self::insert(self::activityIds($into->id), $activity->id, $position));
        });

        return true;
    }

    /** A copy right after the original, or at the end of $into. Work, marks and completions are never copied. */
    public static function duplicate(Activity $activity, ?Section $into = null): Activity
    {
        return DB::transaction(function () use ($activity, $into) {
            $section = $into ?? $activity->section;

            $copy = $activity->replicate(['group_mode', 'grouping_id'])->unsetRelations();
            $copy->forceFill([
                'course_id' => $section->course_id,
                'section_id' => $section->id,
                'position' => self::nextActivityPosition($section->id),
            ]);

            // Groups and rules point at things in the same course, so they only make sense there.
            if ($section->course_id === $activity->course_id) {
                $copy->forceFill($activity->only('group_mode', 'grouping_id'));
            } else {
                $copy->availability = null;
            }

            $copy->save();
            ActivityTypes::for($activity)->duplicate($activity, $copy);

            if ($into === null) {
                $at = array_search($activity->id, self::activityIds($section->id));
                self::placeActivity($copy, $section, $at + 1);
            }

            return $copy->refresh();
        });
    }

    /** A copy right after the original, with everything in it that can be copied: an activity whose add-on is not here cannot. */
    public static function duplicateSection(Section $section): Section
    {
        return DB::transaction(function () use ($section) {
            $copy = $section->replicate()->unsetRelations();
            $copy->forceFill(['position' => self::nextSectionPosition($section->course_id), 'is_highlighted' => false])->save();

            $section->activities()->whereIn('type', array_keys(ActivityTypes::all()))->get()->each(fn (Activity $activity) => self::duplicate($activity, $copy));
            self::placeSection($copy, $section->position + 1);

            return $copy->refresh();
        });
    }

    public static function nextSectionPosition(int $courseId): int
    {
        return (int) Section::where('course_id', $courseId)->whereNull('parent_activity_id')->max('position') + 1;
    }

    public static function nextActivityPosition(int $sectionId): int
    {
        return (int) Activity::where('section_id', $sectionId)->max('position') + 1;
    }

    /** Anything people have handed in, tried, posted or been marked on. Without its add-on nobody can tell, so then the answer is yes. */
    public static function hasWork(Activity $activity): bool
    {
        $type = ActivityTypes::for($activity);

        return $type instanceof MissingType
            || Submission::where('activity_id', $activity->id)->exists()
            || QuizAttempt::where('activity_id', $activity->id)->exists()
            || Discussion::where('activity_id', $activity->id)->exists()
            || $type->submitters($activity) !== []
            || Grade::whereIn('grade_item_id', GradeItem::where('activity_id', $activity->id)->select('id'))->exists();
    }

    /** The section must be empty. The ones after it close the gap. */
    public static function deleteSection(Section $section): void
    {
        DB::transaction(function () use ($section) {
            $section->delete();
            self::renumber(Section::class, self::sectionIds($section->course_id), 1);
        });
    }

    /** Puts a deleted activity back, in the first live section if its own is gone. */
    public static function restoreActivity(Activity $activity): void
    {
        DB::transaction(function () use ($activity) {
            $sections = self::sectionIds($activity->course_id, withGeneral: true);

            if ($sections === []) {
                Section::onlyTrashed()->findOrFail($activity->section_id)->restore();
            }

            // Its section may also be the inside of a subsection that is still there.
            $sectionId = $sections === [] || Section::whereKey($activity->section_id)
                ->where(fn ($place) => $place->whereNull('parent_activity_id')->orWhereHas('parentActivity'))->exists()
                    ? $activity->section_id
                    : $sections[0];

            $activity->forceFill([
                'section_id' => $sectionId,
                'position' => self::nextActivityPosition($sectionId),
            ])->restore();
        });
    }

    /** @return array<int, int> without General unless asked, because General never changes place */
    private static function sectionIds(int $courseId, bool $withGeneral = false): array
    {
        return Section::where('course_id', $courseId)->whereNull('parent_activity_id')
            ->when(! $withGeneral, fn ($query) => $query->where('position', '>', 0))
            ->orderBy('position')->orderBy('id')->pluck('id')->all();
    }

    /** @return array<int, int> */
    private static function activityIds(int $sectionId): array
    {
        return Activity::where('section_id', $sectionId)->orderBy('position')->orderBy('id')->pluck('id')->all();
    }

    /**
     * @param  array<int, int>  $ids
     * @return array<int, int>
     */
    private static function swap(array $ids, int $id, int $step): array
    {
        $from = array_search($id, $ids);
        $to = $from + $step;

        if ($from !== false && isset($ids[$to])) {
            [$ids[$from], $ids[$to]] = [$ids[$to], $ids[$from]];
        }

        return $ids;
    }

    /**
     * @param  array<int, int>  $ids
     * @return array<int, int>
     */
    private static function insert(array $ids, int $id, int $position): array
    {
        $others = array_values(array_diff($ids, [$id]));
        array_splice($others, max(0, $position), 0, [$id]);

        return $others;
    }

    /**
     * @param  class-string<Section|Activity>  $model
     * @param  array<int, int>  $ids
     */
    private static function renumber(string $model, array $ids, int $first = 0): void
    {
        foreach (array_values($ids) as $index => $id) {
            $model::whereKey($id)->where('position', '!=', $first + $index)->update(['position' => $first + $index]);
        }
    }
}
