<?php

namespace App\Content;

use App\Activities\ActivityTypes;
use App\Availability\Availability as Restrictions;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use App\Models\User;
use App\Personal\OwnDates;
use Illuminate\Support\Collection;

/** What one person sees in a course, in reading order. The course page, the course index and Previous and Next all read it. */
final class Contents
{
    /**
     * Sections with their activities, and the activities of subsections in $activity->subsection->activities.
     * A section that is listed but locked by "Restrict access" comes without activities. A student's activities carry
     * the student's own dates, so these copies are for showing only: never save them.
     *
     * @return Collection<int, Section>
     */
    public static function for(Course $course, User $user): Collection
    {
        $staff = $user->canMark($course);
        // By the role this person acts in here, so not visibleTo(): a guest or a teacher trying out a role has no enrolment that says it.
        $visible = fn ($query) => $staff ? $query : $query->visibleToStudents();

        $sections = $course->sections()
            ->when(! $staff, fn ($query) => $query->where('is_visible', true))
            ->with(['activities' => $visible, 'activities.subsection.activities' => $visible])
            ->get();

        // Filled in by hand, so asking a hundred activities who may open them costs no queries.
        foreach ($sections as $section) {
            foreach ($section->activities as $activity) {
                $activity->setRelation('course', $course)->setRelation('section', $section);
                $activity->subsection?->setRelation('course', $course)->setRelation('parentActivity', $activity)
                    ->activities->each(fn (Activity $inside) => $inside->setRelation('course', $course)->setRelation('section', $activity->subsection));
            }
        }

        if ($staff) {
            return $sections;
        }

        $dates = OwnDates::of($user);
        $sections->each(fn (Section $section) => $section->activities
            ->each(fn (Activity $activity) => $dates->apply($activity)->subsection?->activities->each($dates->apply(...))));

        // What sits in a locked section or subsection is not shown either: check() looks at everything around it.
        $keepShown = fn (Section $section) => $section->setRelation('activities',
            $section->activities->filter(fn (Activity $activity) => Restrictions::check($activity, $user)->shown)->values());

        return $sections->filter(fn (Section $section) => Restrictions::check($section, $user)->shown)
            ->each(fn (Section $section) => $keepShown($section)->activities
                ->each(fn (Activity $activity) => $activity->subsection && $keepShown($activity->subsection)))
            ->values();
    }

    /**
     * Every activity with a page of its own that this person can open now.
     *
     * @return Collection<int, Activity>
     */
    public static function pages(Course $course, User $user): Collection
    {
        $staff = $user->canMark($course);
        $inline = array_keys(array_filter(ActivityTypes::all(), fn ($type) => $type->showsInline()));

        return self::for($course, $user)
            ->flatMap(fn (Section $section) => $section->activities->flatMap(fn (Activity $activity) => [$activity, ...($activity->subsection->activities ?? [])]))
            ->reject(fn (Activity $activity) => in_array($activity->type, $inline, true)
                || (! $staff && ($activity->waits() || ! $activity->access($user)->open)))
            ->values();
    }

    /** @return array{?Activity, ?Activity} the activities before and after this one */
    public static function neighbours(Activity $activity, User $user): array
    {
        $pages = self::pages($activity->course, $user);
        $at = $pages->search(fn (Activity $page) => $page->is($activity));

        return $at === false ? [null, null] : [$pages->get($at - 1), $pages->get($at + 1)];
    }
}
