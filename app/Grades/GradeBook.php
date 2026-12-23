<?php

namespace App\Grades;

use App\Assignments\Submissions;
use App\Audit\Audit;
use App\Availability\Availability;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\Scale;
use App\Models\Submission;
use App\Models\User;
use App\Notifications\Grades\MarkReleased;
use App\Personal\OwnDates;
use App\Quizzes\AttemptGrader;
use App\Settings\Settings;
use Carbon\CarbonInterface;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of grade_items, grade_categories and grades. */
final class GradeBook
{
    /** Assignment marks wait for "Release marks"; everything else is released from the start. */
    public static function itemFor(Activity $activity): GradeItem
    {
        return GradeItem::firstOrCreate(['activity_id' => $activity->id], [
            'course_id' => $activity->course_id,
            'max_points' => 100,
            'position' => self::nextPosition($activity->course_id),
            'is_visible' => $activity->type !== 'assignment' || ! Settings::get('grades_hide_until_release'),
        ]);
    }

    /** @param array<string, mixed> $data columns of grade_items */
    public static function addManualItem(Course $course, array $data): GradeItem
    {
        return DB::transaction(function () use ($course, $data) {
            $item = self::checked(new GradeItem($data + ['course_id' => $course->id, 'position' => self::nextPosition($course->id)]));
            $item->save();
            Audit::log('grade.changed', $item, $course, ['created' => $item->title]);
            self::arrange($course);

            return $item;
        });
    }

    /**
     * Change any setting of an item, with everything that follows from it: quiz scores, completion,
     * notifications and the order of the gradebook.
     *
     * @param  array<string, mixed>  $data
     */
    public static function updateItem(GradeItem $item, array $data): GradeItem
    {
        return DB::transaction(function () use ($item, $data) {
            $item = self::checked(GradeItem::with('activity')->lockForUpdate()->findOrFail($item->id)->fill($data));
            $changed = array_keys($item->getDirty());

            if ($changed === []) {
                return $item;
            }

            if ($item->pass_points !== null && (float) $item->pass_points > (float) $item->max_points) {
                throw ValidationException::withMessages(['pass_points' => __('The pass mark cannot be more than the maximum.')]);
            }

            // Automatic quiz marks are scaled to the new maximum below, so only typed marks limit it.
            $highest = (float) $item->grades()
                ->when(self::isQuiz($item), fn (Builder $q) => $q->whereNotNull('graded_by'))
                ->max('points');

            if ((float) $item->max_points < $highest) {
                throw ValidationException::withMessages(['max_points' => __('A mark of :mark has already been given, so the maximum cannot be lower than that.', ['mark' => $highest])]);
            }

            if (array_intersect(['type', 'scale_id'], $changed) && $item->grades()->whereNotNull('points')->exists()) {
                throw ValidationException::withMessages(['type' => __('Marks have already been given, so the grade type and scale cannot change.')]);
            }

            if (in_array('min_points', $changed) && $item->grades()->where('points', '<', $item->min_points)->exists()) {
                throw ValidationException::withMessages(['min_points' => __('A lower mark has already been given.')]);
            }

            $wasLocked = $item->getOriginal('locked') || $item->getOriginal('lock_after')?->isPast();
            $old = array_intersect_key($item->getOriginal(), array_flip($changed));
            $item->save();
            Audit::log('grade.changed', $item, $item->course, ['old' => $old, 'new' => $item->only($changed)]);

            if (in_array('max_points', $changed) && self::isQuiz($item)) {
                AttemptGrader::recordAllScores($item->activity);
            }

            if ($wasLocked && ! $item->isLocked()) {
                $item->grades()->where('locked', false)->with('user')->get()->each(fn (Grade $grade) => self::catchUp($item, $grade));
            }

            if (array_intersect(['pass_points', 'is_visible'], $changed)) {
                self::recheckCompletion($item);
            }

            if (in_array('is_visible', $changed) && $item->is_visible) {
                self::openAbove($item);
                $item->grades()->whereNotNull('points')->where('is_hidden', false)->with('user')->get()
                    ->each(fn (Grade $grade) => $grade->user->notify(new MarkReleased($item)));
            }

            if (in_array('category_id', $changed)) {
                self::arrange($item->course);
            }

            return $item;
        });
    }

    public static function deleteManualItem(GradeItem $item): void
    {
        DB::transaction(function () use ($item) {
            $item->delete();
            Audit::log('grade.changed', $item, $item->course, ['deleted' => $item->title]);
        });
    }

    /**
     * Every mark is written here.
     *
     * - $marker null means automatic: it never replaces a mark a person typed on purpose.
     * - $feedback null leaves the feedback as it is; an empty string clears it.
     * - A person clearing the mark brings the activity's own mark back, if there is one.
     * - $source: 'activity' is the activity's own mark. 'gradebook' and 'import' override it, and the activity
     *   cannot change it until the override is cleared. 'bulk' fills an empty cell, and any later mark replaces it.
     * - The same points again from the gradebook is only new feedback, so who gave the mark and the override stay.
     */
    public static function record(GradeItem $item, User $student, ?float $points, ?string $feedback = null, ?User $marker = null, string $source = 'activity'): Grade
    {
        if ($marker?->is($student)) {
            throw new AuthorizationException(__('You cannot mark your own work.'));
        }

        self::checkPoints($item, $points);

        return DB::transaction(function () use ($item, $student, $points, $feedback, $marker, $source) {
            // The work before the grade, as when it is marked from the work itself. The other order can deadlock.
            if ($marker !== null && $item->activity?->type === 'assignment') {
                Submission::where('activity_id', $item->activity_id)->where('user_id', $student->id)->orderBy('id')->lockForUpdate()->get('id');
            }

            $grade = self::row($item, $student);
            $locked = $grade->locked || $item->isLocked();

            if ($marker === null && ($locked || $grade->overridden || ($grade->graded_by !== null && ! $grade->is_filler))) {
                // Kept for when the override or the lock is removed. Not an edit, so the date stays.
                Grade::whereKey($grade->id)->toBase()->update(['activity_points' => $points]);

                return $grade;
            }

            // Somebody gave a mark after the empty cells were looked up.
            if ($source === 'bulk' && $grade->points !== null) {
                return $grade;
            }

            if ($locked) {
                throw ValidationException::withMessages(['points' => __('This grade is locked. Unlock it in the gradebook first.')]);
            }

            if ($source === 'activity' && $grade->overridden) {
                throw ValidationException::withMessages(['points' => __('This grade was changed in the gradebook. Clear it there to mark it here.')]);
            }

            $by = $marker?->id;
            $restored = $points === null && $grade->overridden && $grade->activity_points !== null;

            if ($restored) {
                $points = min((float) $grade->activity_points, (float) $item->max_points);
                $by = $item->activity?->type === 'assignment' ? $by : null;
            }

            $old = $grade->only('points', 'graded_by');
            $points = $points === null ? null : round($points, 2);
            $grade->feedback = $feedback === null ? $grade->feedback : (trim($feedback) ?: null);

            if ($source === 'activity' || $restored || $points !== ($grade->points === null ? null : (float) $grade->points)) {
                $grade->points = $points;
                $grade->graded_by = $points === null ? null : $by;
                $grade->is_filler = $source === 'bulk' && $points !== null;
                $grade->overridden = in_array($source, ['gradebook', 'import'], true) && $item->activity_id !== null && $points !== null && ! $restored;
            }

            if ($source === 'activity') {
                $grade->activity_points = $grade->points;
            }

            if ($grade->isDirty()) {
                $tell = $points !== null && $grade->isDirty(['points', 'feedback', 'is_filler']);
                // The log is kept for good, so it says that the feedback changed and never what it says.
                $said = $grade->isDirty('feedback') ? ['feedback_changed' => true] : [];
                $grade->save();

                Audit::log('grade.changed', $grade, $item->course, [
                    'student_id' => $student->id,
                    'source' => $source,
                    'old' => $old,
                    'new' => $grade->only('points', 'graded_by'),
                ] + $said);
                self::checkPassed($item, $student, $grade->is_hidden ? null : $grade->points);

                if ($tell && $item->is_visible && ! $grade->is_hidden) {
                    $student->notify(new MarkReleased($item));
                }
            }

            if ($marker !== null && $grade->points === null && self::isQuiz($item)) {
                AttemptGrader::recordScore($item->activity, $student);
                $grade->refresh();
            }

            // Work marked from the gradebook must leave the "Needs marking" list too. A zero given in bulk is not a mark for it.
            if ($marker !== null && $points !== null && ! $grade->is_filler && $item->activity?->type === 'assignment') {
                Submissions::markedInGradebook($item->activity, $student);
            }

            return $grade;
        });
    }

    /**
     * Gives 0 to every active student without a mark, or only to these students. Returns how many were given one.
     *
     * @param  ?Builder<User>  $among
     */
    public static function fillZeros(GradeItem $item, User $marker, ?Builder $among = null): int
    {
        return DB::transaction(function () use ($item, $marker, $among) {
            self::hold([$item->id]);
            $students = $among ?? self::studentsFor($item->course, $marker);
            $students = ($item->activity ? Groups::limit($students, $marker, $item->activity, null, 'users.id') : $students)
                ->whereKeyNot($marker->id)
                ->whereDoesntHave('grades', fn (Builder $q) => $q->where('grade_item_id', $item->id)
                    ->where(fn (Builder $done) => $done->whereNotNull('points')->orWhere('locked', true)))
                ->get();

            $students->each(fn (User $student) => self::record($item, $student, max(0, (float) $item->min_points), null, $marker, 'bulk'));

            return $students->count();
        });
    }

    /**
     * Hide or show, lock or unlock, leave out or count one student's grade.
     *
     * @param  array{is_hidden?: bool, hidden_until?: ?CarbonInterface, locked?: bool, excluded?: bool}  $flags  a date to come hides the grade until then
     */
    public static function flag(GradeItem $item, User $student, array $flags): Grade
    {
        return DB::transaction(function () use ($item, $student, $flags) {
            $grade = self::row($item, $student)->fill(Arr::only($flags, ['is_hidden', 'hidden_until', 'locked', 'excluded']));

            if ($grade->isDirty('hidden_until') && $grade->hidden_until !== null) {
                $grade->is_hidden = $grade->hidden_until->isFuture();
            }

            if (! $grade->is_hidden) {
                $grade->hidden_until = null;
            }

            $changed = array_keys($grade->getDirty());

            if ($changed === []) {
                return $grade;
            }

            $old = array_intersect_key($grade->getOriginal(), array_flip($changed));
            $grade->save();
            Audit::log('grade.changed', $grade, $item->course, ['student_id' => $student->id, 'source' => 'gradebook', 'old' => $old, 'new' => $grade->only($changed)]);

            if (in_array('locked', $changed) && ! $grade->locked && ! $item->isLocked()) {
                self::catchUp($item, $grade);
            }

            if (in_array('is_hidden', $changed)) {
                self::checkPassed($item, $student, $grade->is_hidden ? null : $grade->points);

                if (! $grade->is_hidden && $item->is_visible && $grade->points !== null) {
                    $student->notify(new MarkReleased($item));
                }
            }

            return $grade;
        });
    }

    /** Nobody can change a locked grade, not even its activity. Locking a category locks what is inside, now and later. */
    public static function lock(GradeItem|GradeCategory|Grade $what, bool $on = true): void
    {
        match (true) {
            $what instanceof Grade => self::flag($what->gradeItem, $what->user, ['locked' => $on]),
            $what instanceof GradeItem => self::updateItem($what, ['locked' => $on] + ($on ? [] : ['lock_after' => null])),
            default => self::cover($what, ['locked' => $on]),
        };
    }

    /** Hidden grades never reach the student. Hiding a category hides what is inside, now and later. */
    public static function hide(GradeItem|GradeCategory|Grade $what, bool $on = true): void
    {
        match (true) {
            $what instanceof Grade => self::flag($what->gradeItem, $what->user, ['is_hidden' => $on, 'hidden_until' => null]),
            $what instanceof GradeItem => self::updateItem($what, ['is_visible' => ! $on, 'hidden_until' => null]),
            default => self::cover($what, ['is_visible' => ! $on, 'hidden_until' => null]),
        };
    }

    /** Shows the marks whose "hidden until" time has come. Runs every minute. */
    public static function releaseDue(): void
    {
        self::items(GradeItem::where('is_visible', false)->where('hidden_until', '<=', now())->select('course_id'))
            ->where('is_visible', false)->where('hidden_until', '<=', now())->whereHas('course')
            ->get()->each(fn (GradeItem $item) => self::hide($item, false));

        // Only the category itself: the items inside have dates of their own, and some may stay hidden.
        GradeCategory::where('is_visible', false)->where('hidden_until', '<=', now())->get()
            ->each(fn (GradeCategory $category) => $category->update(['is_visible' => true, 'hidden_until' => null]));

        Grade::where('is_hidden', true)->where('hidden_until', '<=', now())->whereHas('gradeItem.course')->with('gradeItem', 'user')
            ->get()->each(fn (Grade $grade) => self::hide($grade, false));
    }

    /**
     * Add or change a category. Pass the course total ($tree->root) to change how the whole course adds up.
     *
     * @param  array<string, mixed>  $data  columns of grade_categories
     */
    public static function saveCategory(Course $course, array $data, ?GradeCategory $category = null): GradeCategory
    {
        return DB::transaction(function () use ($course, $data, $category) {
            $root = self::root($course);
            $category = $category === null
                ? new GradeCategory(['course_id' => $course->id, 'position' => self::nextPosition($course->id), 'parent_id' => $root->id])
                : ($category->exists ? $category : $root);
            $isRoot = $category->is($root);

            $category->fill(Arr::except($data, $isRoot ? ['parent_id', 'name', 'weight', 'extra_credit', 'is_visible', 'hidden_until', 'locked'] : ['parent_id', 'hides_partial_total']));
            self::settleHiding($category);

            if (! $isRoot && array_key_exists('parent_id', $data)) {
                $parent = self::parent($course, $category, $data['parent_id']);
                $category->parent_id = $parent->id;
                self::inherit($category, $parent);
            }

            if ($category->isDirty()) {
                $flags = $isRoot || ! $category->exists ? [] : ($category->isDirty(['is_visible', 'hidden_until']) ? $category->only('is_visible', 'hidden_until') : [])
                    + ($category->isDirty('locked') ? $category->only('locked') : []);
                $old = array_intersect_key($category->getOriginal(), $category->getDirty());
                $new = $category->getDirty();
                $category->save();
                Audit::log('grade.changed', $category, $course, ['old' => $old, 'new' => $new]);
                self::arrange($course);

                if ($flags !== []) {
                    self::cover($category, $flags);
                }
            }

            return $category;
        });
    }

    /** What is inside moves up to the category around it. */
    public static function deleteCategory(GradeCategory $category): void
    {
        abort_if($category->parent_id === null, 404);

        DB::transaction(function () use ($category) {
            $up = GradeCategory::findOrFail($category->parent_id);
            GradeItem::withTrashed()->where('category_id', $category->id)->update(['category_id' => $up->parent_id === null ? null : $up->id]);
            GradeCategory::where('parent_id', $category->id)->update(['parent_id' => $up->id]);
            Audit::log('grade.changed', $category, $category->course, ['deleted' => $category->name]);
            $category->delete();
            self::arrange($category->course);
        });
    }

    /** Puts an item or category in a category (null = directly in the course) at a place counted from 0, by default last. */
    public static function move(GradeItem|GradeCategory $node, ?int $parentId, int $place = PHP_INT_MAX): void
    {
        DB::transaction(function () use ($node, $parentId, $place) {
            $course = $node->course;
            $node = $node instanceof GradeItem
                ? self::updateItem($node, ['category_id' => $parentId])
                : self::saveCategory($course, ['parent_id' => $parentId], $node);

            $tree = self::tree($course);
            $parent = $course->gradeCategories->find($node instanceof GradeItem ? $node->category_id : $node->parent_id);
            $siblings = array_values(array_filter($tree->children($parent), fn ($other) => ! $other->is($node)));
            array_splice($siblings, max(0, min($place, count($siblings))), 0, [$node]);

            foreach ($siblings as $index => $sibling) {
                $sibling->newQuery()->whereKey($sibling->id)->toBase()->update(['position' => $index + 1]);
            }

            self::arrange($course);
        });
    }

    public static function tree(Course $course): GradeTree
    {
        return new GradeTree($course->load('gradeCategories'), self::items([$course->id])->get());
    }

    /** Call this after an activity's completion rule changes. */
    public static function recheckCompletion(GradeItem $item): void
    {
        if ($item->activity?->completion_rule !== CompletionRule::Passed) {
            return;
        }

        $item->grades()->with('user')->get()
            ->each(fn (Grade $grade) => self::checkPassed($item, $grade->user, $grade->is_hidden ? null : $grade->points));
    }

    /**
     * Never stored, always worked out. Both figures are percentages, null when nothing is marked.
     *
     * @return array{percent: ?float, marked_share: float}
     */
    public static function total(Course $course, User $student, bool $releasedOnly): array
    {
        $items = $releasedOnly
            ? self::forStudent(collect([$course]), $student)->get($course->id, collect())
            : self::items([$course->id])->with(['grades' => fn ($q) => $q->where('user_id', $student->id)])->get();

        return self::summarise($items, self::ownGrades($items));
    }

    /**
     * @param  Collection<int, GradeItem>  $items  of one course
     * @param  Collection<int, ?Grade>  $grades  one student's grades, keyed by grade item id
     * @return array{percent: ?float, marked_share: float}
     */
    public static function summarise(Collection $items, Collection $grades): array
    {
        $course = $items->first()?->course;

        return $course
            ? Arr::only((new GradeTree($course, $items))->totals($grades), ['percent', 'marked_share'])
            : ['percent' => null, 'marked_share' => 0.0];
    }

    /**
     * Items of these courses, without those whose activity was deleted.
     *
     * @param  iterable<int>|Builder<GradeItem>  $courseIds
     * @return Builder<GradeItem>
     */
    public static function items(iterable|Builder $courseIds): Builder
    {
        return GradeItem::whereIn('course_id', $courseIds)
            ->where(fn (Builder $q) => $q->whereNull('activity_id')->orWhereHas('activity'))
            ->with(['activity.section', 'activity.course', 'course.gradeCategories', 'scale'])
            ->orderBy('position')->orderBy('id');
    }

    /**
     * The items a student may see, each with only their own grade loaded, grouped by course id.
     * A hidden activity is left out unless they already have a mark, so its title cannot leak.
     * So is an item whose grade was hidden for this student alone.
     *
     * @param  Collection<int, Course>  $courses
     * @return Collection<int, Collection<int, GradeItem>>
     */
    public static function forStudent(Collection $courses, User $student): Collection
    {
        return self::items($courses->pluck('id'))
            ->where('is_visible', true)
            ->where('type', '!=', 'none')
            ->where(fn (Builder $q) => $q->whereNull('activity_id')
                ->orWhereHas('activity', fn (Builder $activity) => $activity->visibleToStudents())
                ->orWhereHas('grades', fn (Builder $grade) => $grade->where('user_id', $student->id)->whereNotNull('points')))
            ->whereDoesntHave('grades', fn (Builder $grade) => $grade->where('user_id', $student->id)->where('is_hidden', true))
            ->with(['grades' => fn ($q) => $q->where('user_id', $student->id)])
            ->get()
            ->groupBy('course_id');
    }

    /**
     * forStudent() for a page: also without the activities "Restrict access" keeps secret, unless they already have a mark.
     * Not part of forStudent(), because the restrictions ask that one for marks.
     *
     * @param  Collection<int, Course>  $courses
     * @return Collection<int, Collection<int, GradeItem>> no entry for a course with nothing to show
     */
    public static function listedFor(Collection $courses, User $student): Collection
    {
        $secret = Availability::hiddenIds($student);
        $dates = OwnDates::of($student); // the report prints when each item is due

        return self::forStudent($courses, $student)
            ->each(fn (Collection $items) => $items->each(fn (GradeItem $item) => $item->activity ? $dates->apply($item->activity) : null))
            ->map(fn (Collection $items) => $items->reject(fn (GradeItem $item) => in_array($item->activity_id, $secret, true) && $item->grades->first()?->points === null)->values())
            ->filter(fn (Collection $items) => $items->isNotEmpty());
    }

    /**
     * @param  Collection<int, GradeItem>  $items
     * @return Collection<int, ?Grade> keyed by grade item id
     */
    public static function ownGrades(Collection $items): Collection
    {
        return $items->mapWithKeys(fn (GradeItem $item) => [$item->id => $item->grades->first()]);
    }

    /**
     * Active students of a course, by name.
     *
     * @return Builder<User>
     */
    public static function students(Course $course): Builder
    {
        return User::whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
            ->where('course_id', $course->id)
            ->where('role', CourseRole::Student))
            ->orderBy('name')->orderBy('id');
    }

    /**
     * The students this member of staff may see, or only those of one group.
     * With separate groups an assistant sees the groups they belong to.
     *
     * @return Builder<User>
     */
    public static function studentsFor(Course $course, User $viewer, ?int $groupId = null): Builder
    {
        $groups = $course->group_mode === 'separate' && ! $viewer->canTeach($course)
            ? Groups::of($viewer, $course)->modelKeys()
            : null;

        if ($groupId !== null) {
            abort_unless($groups === null ? $course->groups()->whereKey($groupId)->exists() : in_array($groupId, $groups, true), 404);
            $groups = [$groupId];
        }

        return self::students($course)->when($groups !== null, fn (Builder $q) => $q
            ->whereIn('users.id', DB::table('group_members')->whereIn('group_id', $groups)->select('user_id')));
    }

    /**
     * The grades of these students that this member of staff may see, by student id and then item id.
     *
     * @param  Collection<int, GradeItem>  $items
     * @param  array<int>  $studentIds
     * @return Collection<int, Collection<int, Grade>>
     */
    public static function gradesFor(Collection $items, array $studentIds, User $viewer): Collection
    {
        return self::reachableGrades($items, $viewer)->whereIn('user_id', $studentIds)->with('marker')->get()->groupBy('user_id')->map->keyBy('grade_item_id');
    }

    /**
     * The grades of these items that this member of staff may see. An order or an average of all of them tells about the rest.
     *
     * @param  Collection<int, GradeItem>  $items
     * @return Builder<Grade>
     */
    public static function reachableGrades(Collection $items, User $viewer): Builder
    {
        $grades = Grade::whereIn('grade_item_id', $items->pluck('id'));

        foreach ($items as $item) {
            // Only an assistant in an activity with separate groups is ever limited here.
            if ($item->activity !== null && Groups::visibleTo($viewer, $item->activity) !== null) {
                $grades->where(fn (Builder $either) => $either->where('grade_item_id', '!=', $item->id)
                    ->orWhere(fn (Builder $own) => Groups::limit($own, $viewer, $item->activity)));
            }
        }

        return $grades;
    }

    /**
     * Average, lowest and highest total of each category, the course total under 0, over the students who have one.
     * The average fits Scales::total().
     *
     * @param  Collection<int, GradeItem>  $items
     * @param  Builder<User>  $students
     * @return array<int, array{percent: float, points: float, min: float, max: float, lowest: float, highest: float, marks: int}>
     */
    public static function totalStatistics(GradeTree $tree, Collection $items, Builder $students, User $viewer): array
    {
        $totals = [];

        foreach ($students->clone()->reorder('users.id')->pluck('users.id')->chunk(500) as $ids) {
            // Plain rows: this reads every grade of the course.
            $grades = self::reachableGrades($items, $viewer)->whereIn('user_id', $ids)->whereNotNull('points')->toBase()
                ->get(['grade_item_id', 'user_id', 'points', 'excluded'])->groupBy('user_id');

            foreach ($grades as $own) {
                foreach ($tree->totals($own->keyBy('grade_item_id'))['categories'] as $id => $total) {
                    if ($total['percent'] !== null) {
                        $totals[$id][] = $total;
                    }
                }
            }
        }

        return array_map(function (array $all) {
            $percents = collect($all)->pluck('percent');
            [$percent, $points, $min] = [$percents->avg(), collect($all)->avg('points'), collect($all)->avg('min')];

            return [
                'percent' => $percent,
                'points' => $points,
                'min' => $min,
                'max' => $min + ($percent > 0 ? 100 * ($points - $min) / $percent : 1),
                'lowest' => $percents->min(),
                'highest' => $percents->max(),
                'marks' => count($all),
            ];
        }, $totals);
    }

    /** Some courses keep every total from a student for as long as one of their grades is hidden. */
    public static function showsTotals(Course $course, User $student): bool
    {
        return ! $course->gradeCategories->firstWhere('parent_id', null)?->hides_partial_total
            || self::items([$course->id])->whereIn('type', ['value', 'scale'])
                ->where(fn (Builder $q) => $q->whereNull('activity_id')->orWhereHas('activity', fn (Builder $activity) => $activity->visibleToStudents()))
                ->where(fn (Builder $q) => $q->where('is_visible', false)
                    ->orWhereHas('grades', fn (Builder $grade) => $grade->where('user_id', $student->id)->where('is_hidden', true)))
                ->doesntExist();
    }

    /**
     * Average, lowest and highest mark and the number of marks, by item id. Excluded grades are left out, and those this person may not see.
     *
     * @param  Collection<int, GradeItem>  $items
     * @param  Builder<User>  $students
     * @return Collection<int, Grade>
     */
    public static function statistics(Collection $items, Builder $students, User $viewer): Collection
    {
        return self::reachableGrades($items, $viewer)
            ->whereIn('user_id', $students->clone()->reorder()->select('users.id'))
            ->whereNotNull('points')->where('excluded', false)
            ->groupBy('grade_item_id')
            ->selectRaw('grade_item_id, avg(points) as average, min(points) as lowest, max(points) as highest, count(*) as marks')
            ->get()->keyBy('grade_item_id');
    }

    public static function percent(?float $value): string
    {
        return $value === null ? '–' : number_format(round($value, 2), 2).'%';
    }

    public static function isQuiz(GradeItem $item): bool
    {
        return $item->activity?->type === 'quiz';
    }

    /** The settings that depend on each other, put right before saving. */
    private static function checked(GradeItem $item): GradeItem
    {
        if ($item->type !== 'value') {
            $item->min_points = 0;
        } elseif ((float) $item->min_points !== 0.0 && (float) $item->min_points >= (float) $item->max_points) {
            throw ValidationException::withMessages(['min_points' => __('The minimum must be lower than the maximum.')]);
        }

        if ($item->type === 'scale') {
            $scale = Scale::for($item->course)->find($item->scale_id)
                ?? throw ValidationException::withMessages(['scale_id' => __('Choose a scale.')]);
            $item->max_points = count($scale->words);
        } else {
            $item->scale_id = null;
        }

        if ($item->category_id !== null && $item->isDirty('category_id')) {
            $category = GradeCategory::where('course_id', $item->course_id)->find($item->category_id)
                ?? throw ValidationException::withMessages(['category_id' => __('Choose a category of this course.')]);
            $item->category_id = $category->parent_id === null ? null : $category->id;
        }

        self::settleHiding($item);

        if (isset($category)) {
            self::inherit($item, $category);
        }

        return $item;
    }

    /** A date to come hides until then, and what is visible has no date. */
    private static function settleHiding(GradeItem|GradeCategory $node): void
    {
        if ($node->isDirty('hidden_until') && $node->hidden_until !== null) {
            $node->is_visible = $node->hidden_until->isPast();
        }

        if ($node->is_visible && $node->hidden_until !== null) {
            $node->hidden_until = null;
        }
    }

    /** What is put in a hidden or locked category becomes hidden or locked too. */
    private static function inherit(GradeItem|GradeCategory $node, GradeCategory $into): void
    {
        if (! $into->is_visible && $node->is_visible) {
            $node->is_visible = false;
            $node->hidden_until = $into->hidden_until;
        }

        $node->locked = $node->locked || $into->locked;
    }

    /**
     * Gives a category these settings, with everything inside it at any depth.
     *
     * @param  array{is_visible?: bool, hidden_until?: ?CarbonInterface, locked?: bool}  $flags
     */
    private static function cover(GradeCategory $category, array $flags): void
    {
        DB::transaction(function () use ($category, $flags) {
            $isRoot = $category->parent_id === null;

            if (! $isRoot && $category->fill($flags)->isDirty()) {
                $category->save();
                Audit::log('grade.changed', $category, $category->course, ['new' => $flags]);
            }

            $until = $flags['hidden_until'] ?? null;

            foreach (self::tree($category->course)->rows($isRoot ? null : $category) as ['kind' => $kind, 'node' => $node]) {
                if ($kind === 'total') {
                    continue;
                }

                // Something that is hidden for longer, or without a date, must not come out on this date.
                $longer = $until && ! $node->is_visible && ($node->hidden_until === null || $node->hidden_until > $until);
                $new = $longer ? Arr::only($flags, 'locked') : $flags;

                $node instanceof GradeCategory
                    ? $node->update($new)
                    : self::updateItem($node, $new + (($flags['locked'] ?? true) ? [] : ['lock_after' => null]));
            }
        });
    }

    /** A category with something visible in it is not hidden any more, so what is added later shows as well. */
    private static function openAbove(GradeItem $item): void
    {
        for ($category = $item->category; $category; $category = GradeCategory::find($category->parent_id)) {
            if (! $category->is_visible) {
                $category->update(['is_visible' => true, 'hidden_until' => null]);
            }
        }
    }

    private static function checkPoints(GradeItem $item, ?float $points): void
    {
        if ($points === null) {
            return;
        }

        $message = match (true) {
            ! $item->takesPoints() => __('This item takes feedback only.'),
            $item->type === 'scale' && ($points < 1 || fmod($points, 1.0) !== 0.0) => __('Choose a word from the scale.'),
            ! ($points >= (float) $item->min_points && $points <= (float) $item->max_points) => __('Enter a mark from :min to :max.', ['min' => (float) $item->min_points, 'max' => (float) $item->max_points]),
            default => null,
        };

        if ($message !== null) {
            throw ValidationException::withMessages(['points' => $message]);
        }
    }

    /**
     * Call it first in a transaction that writes the marks of several people. Two of those at once would wait for each other's marks.
     *
     * @param  array<int>  $itemIds
     */
    public static function hold(array $itemIds): void
    {
        // Handed in work first, because marking locks it before the grade.
        Submission::whereIn('activity_id', GradeItem::whereKey($itemIds)->select('activity_id'))->orderBy('id')->lockForUpdate()->get('id');
        GradeItem::whereKey($itemIds)->orderBy('id')->lockForUpdate()->get('id');
    }

    /** The student's mark, locked. A mark made from several attempts must lock it before it reads them, or two at once each miss the other. */
    public static function row(GradeItem $item, User $student): Grade
    {
        $id = Grade::firstOrCreate(['grade_item_id' => $item->id, 'user_id' => $student->id])->id;

        return Grade::lockForUpdate()->findOrFail($id);
    }

    /** After unlocking: an automatic mark that changed in the meantime comes through. */
    private static function catchUp(GradeItem $item, Grade $grade): void
    {
        if (! $grade->overridden && $grade->graded_by === null && $grade->activity_points !== null) {
            self::record($item, $grade->user, min((float) $grade->activity_points, (float) $item->max_points));
        }
    }

    /**
     * The course total's settings. The course row is locked, so two people cannot create it twice. By an update that
     * changes nothing: lockForUpdate() also stops everyone who only refers to the course, such as the audit log.
     */
    private static function root(Course $course): GradeCategory
    {
        Course::withTrashed()->whereKey($course->id)->toBase()->update(['id' => $course->id]);

        return GradeCategory::firstOrCreate(['course_id' => $course->id, 'parent_id' => null]);
    }

    /** The category to put $category in, refusing another course, itself and anything inside it. */
    private static function parent(Course $course, GradeCategory $category, ?int $parentId): GradeCategory
    {
        $parent = $parentId === null ? self::root($course) : GradeCategory::where('course_id', $course->id)->find($parentId);

        for ($up = $parent; $up && ! ($category->exists && $up->is($category)); $up = GradeCategory::find($up->parent_id)) {
            if ($up->parent_id === null) {
                return $parent;
            }
        }

        throw ValidationException::withMessages(['parent_id' => __('Choose another category.')]);
    }

    /** Numbers categories and items from top to bottom, so a flat list has the same order as the tree. */
    private static function arrange(Course $course): void
    {
        $rows = array_filter(self::tree($course)->rows(), fn (array $row) => $row['kind'] !== 'total');

        foreach (array_values($rows) as $index => ['node' => $node]) {
            if ((int) $node->position !== $index + 1) {
                $node->newQuery()->whereKey($node->id)->toBase()->update(['position' => $index + 1]);
            }
        }

        $course->unsetRelation('gradeCategories');
    }

    private static function nextPosition(int $courseId): int
    {
        return 1 + max(
            (int) GradeItem::withTrashed()->where('course_id', $courseId)->max('position'),
            (int) GradeCategory::where('course_id', $courseId)->max('position'),
        );
    }

    /** Only a released mark counts, so completion never gives away a mark that is still hidden. */
    private static function checkPassed(GradeItem $item, User $student, float|string|null $points): void
    {
        $activity = $item->activity;

        if ($activity?->completion_rule !== CompletionRule::Passed) {
            return;
        }

        $passed = $item->is_visible && $points !== null && $item->pass_points !== null
            && (float) $points >= (float) $item->pass_points;

        $passed ? Completion::record($activity, $student, 'passed') : Completion::forget($activity, $student);
    }
}
