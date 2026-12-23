<?php

namespace App\Courses;

use App\Activities\ActivityType;
use App\Activities\ActivityTypes;
use App\Audit\Audit;
use App\Availability\Facts;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\CalendarEvent;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use ReflectionMethod;
use Throwable;

/** Empties a course for a new group of students. Its sections, activities and teachers stay. Callers authorise first. */
final class ResetCourse
{
    /**
     * The kinds of activity in this course that can delete people's work.
     *
     * @return Collection<string, ActivityType> by key
     */
    public static function types(Course $course): Collection
    {
        return collect(ActivityTypes::all())
            ->only(Activity::where('course_id', $course->id)->distinct()->pluck('type'))
            ->filter(fn (ActivityType $type) => (new ReflectionMethod($type, 'reset'))->class !== ActivityType::class);
    }

    /**
     * @param  array{starts_at?: CarbonInterface, ends_at?: CarbonInterface, events?: bool, types?: list<string>, completion?: bool, grades?: bool, grade_items?: bool, roles?: list<string>}  $what
     * @return list<array{label: string, done: bool}>
     */
    public static function run(Course $course, array $what): array
    {
        $steps = [];

        if ($dates = array_intersect_key($what, ['starts_at' => 1, 'ends_at' => 1])) {
            $steps[] = [__('Course dates'), fn () => $course->update($dates)];
        }

        if ($what['events'] ?? false) {
            $steps[] = [__('Course events'), fn () => CalendarEvent::where('course_id', $course->id)->where('type', 'course')->get()->each->delete()];
        }

        foreach (self::types($course)->only($what['types'] ?? []) as $key => $type) {
            $steps[] = [$type->label(), fn () => Activity::where('course_id', $course->id)->where('type', $key)
                ->with('course')->get()->each(fn (Activity $activity) => $type->reset($activity))];
        }

        if ($what['completion'] ?? false) {
            $steps[] = [__('Completion'), function () use ($course): void {
                ActivityCompletion::whereIn('activity_id', Activity::withTrashed()->where('course_id', $course->id)->select('id'))->delete();
                Enrolment::where('course_id', $course->id)->update(['completed_at' => null, 'self_completed_at' => null, 'completed_activity_ids' => null]);
            }];
        }

        if ($what['grades'] ?? false) {
            $steps[] = [__('Grades'), fn () => Grade::whereIn('grade_item_id', GradeItem::withTrashed()->where('course_id', $course->id)->select('id'))->delete()];
        }

        if ($what['grade_items'] ?? false) {
            $steps[] = [__('Grade items and categories'), function () use ($course): void {
                GradeItem::where('course_id', $course->id)->whereNull('activity_id')->get()->each(GradeBook::deleteManualItem(...));

                // One at a time: what was inside a deleted category has just moved.
                while ($category = GradeCategory::where('course_id', $course->id)->whereNotNull('parent_id')->first()) {
                    GradeBook::deleteCategory($category);
                }
            }];
        }

        if ($what['roles'] ?? []) {
            $steps[] = [__('Enrolments'), fn () => $course->enrolments()->whereNull('ended_at')->with(['user', 'course'])
                ->whereIn('role', array_diff($what['roles'], [CourseRole::Teacher->value]))->get()
                ->each(fn (Enrolment $enrolment) => Enrolments::end($enrolment))];
        }

        $result = array_map(function (array $step): array {
            try {
                DB::transaction($step[1]);
            } catch (Throwable $e) {
                report($e); // the other steps still run, and the page names this one

                return ['label' => $step[0], 'done' => false];
            }

            return ['label' => $step[0], 'done' => true];
        }, $steps);

        Facts::forget();
        Audit::log('course.reset', $course, $course, ['steps' => array_column($result, 'done', 'label')]);

        return $result;
    }
}
