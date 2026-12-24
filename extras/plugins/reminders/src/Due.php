<?php

namespace Addons\Reminders;

use Addons\Reminders\Models\Rule;
use Addons\Reminders\Models\Sent;
use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Assignments\Dates;
use App\Assignments\Roster;
use App\Availability\Availability;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\CourseUserFlag;
use App\Models\Submission;
use App\Models\User;
use App\Notifications\Registry;
use App\Quizzes\Taking\Limits;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Collection as Values;

/**
 * Who gets which reminder at this moment. The daily job and "Who would get it today" both ask here, so they never differ.
 * Reads a whole course at once: nothing here asks the database about one student, except for an activity with "Restrict access".
 */
final readonly class Due
{
    /**
     * @param  Values<int, ?CarbonInterface>  $visits  last visit by student id
     * @param  Values<int, Values<int, Sent>>  $sent  everything this course sent before, by student id
     */
    private function __construct(private Values $visits, private Values $sent) {}

    /** @return Collection<int, User> the students this rule writes to now, by name. A rule that is off answers as if it were on. */
    public static function for(Rule $rule): Collection
    {
        return self::among($rule->course, Rule::where('course_id', $rule->course_id)->where('is_on', true)->orWhere('id', $rule->id)->get())[$rule->id];
    }

    /**
     * Somebody who fits several rules hears from one of them only, and from none when this course wrote to them today.
     *
     * @param  Collection<int, Rule>  $rules  of this course
     * @return array<int, Collection<int, User>> students by rule id
     */
    public static function among(Course $course, Collection $rules): array
    {
        $rules->loadMissing('activity.section.parentActivity.section')->each->setRelation('course', $course);
        $sent = Sent::whereIn('reminders_rule_id', Rule::where('course_id', $course->id)->select('id'))->get()->toBase()->groupBy('user_id');
        $day = new self(CourseUserFlag::where('course_id', $course->id)->pluck('last_accessed_at', 'user_id'), $sent);
        $free = self::students($course)->reject(fn (User $student) => $sent->get($student->id)?->contains(fn (Sent $one) => $one->sent_at->isToday()));
        $due = [];

        // Work that is due cannot wait until tomorrow, so the first due date goes first.
        foreach ($rules->sortBy(fn (Rule $rule) => [$rule->kind === Kind::Unfinished ? (int) $rule->activity?->due_at?->timestamp : PHP_INT_MAX, $rule->id]) as $rule) {
            $due[$rule->id] = $day->fitting($rule, $free->filter(fn (User $student) => $day->mayHear($rule, $student)));
            $free = $free->diffKeys($due[$rule->id]);
        }

        return $due;
    }

    /** Why a course sends nothing at all now, in words for its teacher. */
    public static function closed(Course $course): ?string
    {
        return match (true) {
            ! $course->is_published => __('No reminders go out, because this course is still a draft.'),
            ! $course->hasStarted() => __('No reminders go out yet, because this course has not started.'),
            $course->hasEnded() => __('No reminders go out any more, because this course has ended.'),
            default => null,
        };
    }

    /** Why a rule about an activity can reach nobody, in words for the teacher. */
    public static function problem(Rule $rule): ?string
    {
        $activity = $rule->activity;

        return match (true) {
            $rule->kind !== Kind::Unfinished => null,
            $activity === null, $activity->trashed(), $activity->section === null => __('This reminder reaches nobody, because its activity is gone.'),
            ActivityTypes::for($activity) instanceof MissingType => __('This reminder reaches nobody, because its activity is not available at the moment.'),
            ! $activity->is_visible, ! $activity->section->isShown() => __('This reminder reaches nobody, because its activity is hidden from students.'),
            ! $rule->course->tracksCompletion() => __('This reminder reaches nobody, because completion tracking is off for this course.'),
            $activity->completion_rule === CompletionRule::None => __('This reminder reaches nobody, because its activity has no completion conditions. Set them in the settings of the activity.'),
            default => null,
        };
    }

    /** @return Collection<int, User> students of this course who still have something to do in it and listen to reminders, by id */
    private static function students(Course $course): Collection
    {
        if (self::closed($course) !== null) {
            return new Collection;
        }

        $here = fn ($enrolment) => $enrolment->where('course_id', $course->id);

        return GradeBook::students($course)->whereNull('suspended_at')
            ->whereHas('enrolments', fn ($enrolment) => $here($enrolment)->whereNull('completed_at'))
            ->with(['enrolments' => $here, 'preferences', 'groups'])
            ->get()->keyBy('id')->filter(self::listens(...));
    }

    /** Somebody who switched these messages off everywhere gets none, and none is counted. */
    private static function listens(User $student): bool
    {
        $notice = new StudyReminder('', '', 0);

        return collect($notice->via($student))->contains(fn (string $channel) => Registry::allows($student, $notice, $channel));
    }

    /**
     * @param  Collection<int, User>  $students
     * @return Collection<int, User>
     */
    private function fitting(Rule $rule, Collection $students): Collection
    {
        if ($rule->kind === Kind::Unfinished) {
            return $this->unfinished($rule, $students);
        }

        return $students->filter(function (User $student) use ($rule): bool {
            $enrolment = $student->enrolments->first();
            $seen = $this->seen($student);

            // Nobody can come before the course is open and their place in it has started.
            return ($seen !== null) === ($rule->kind === Kind::Away)
                && collect([$seen, $enrolment->created_at, $enrolment->starts_at, $rule->course->starts_at, $rule->open_since])->filter()->max()->lte(now()->subDays($rule->days));
        });
    }

    /** Whether there are reminders of this rule left for this student, and the last one was long enough ago. */
    private function mayHear(Rule $rule, User $student): bool
    {
        $before = $this->sent->get($student->id, collect())->where('reminders_rule_id', $rule->id);

        // Somebody who came back and stays away again starts again.
        if ($rule->kind === Kind::Away && $seen = $this->seen($student)) {
            $before = $before->filter(fn (Sent $one) => $one->sent_at->gt($seen));
        }

        // Counted in days, because the job never runs at exactly the same second.
        return $before->count() < $rule->max_times
            && ($rule->kind === Kind::Unfinished || ! $before->max('sent_at')?->startOfDay()->addDays($rule->days)->isFuture());
    }

    /** The course page and the list of participants each keep a last visit. A restored course has only the second. */
    private function seen(User $student): ?CarbonInterface
    {
        return collect([$this->visits->get($student->id), $student->enrolments->first()->last_accessed_at])->filter()->max();
    }

    /**
     * @param  Collection<int, User>  $students
     * @return Collection<int, User>
     */
    private function unfinished(Rule $rule, Collection $students): Collection
    {
        if (self::problem($rule) !== null) {
            return new Collection;
        }

        $activity = $rule->activity->setRelation('course', $rule->course);
        $done = ActivityCompletion::where('activity_id', $activity->id)->pluck('user_id');

        // Work that only waits for its mark is up to the teacher.
        if ($activity->completion_rule === CompletionRule::Graded) {
            $done = $done->concat(ActivityTypes::for($activity)->submitters($activity));
        }

        $students = $students->diffKeys($done->flip());
        $dates = self::dueDates($activity, $students);
        $places = collect([$activity, $activity->section, $activity->section->parentActivity, $activity->section->parentActivity?->section]);
        $restricted = $places->contains(fn ($place) => $place?->availability !== null);

        // shortcut: some queries for each student with a restricted activity; ask for all at once when App\Availability can.
        return $students->filter(fn (User $student) => $dates->get($student->id)?->betweenIncluded(now(), now()->addDays($rule->days))
            && (! $restricted || Availability::check($activity, $student)->open));
    }

    /**
     * Each student's own due date, with overrides and extensions. Null without one, and while they cannot work on it.
     *
     * @param  Collection<int, User>  $students
     * @return Values<int, ?CarbonInterface> by student id
     */
    private static function dueDates(Activity $activity, Collection $students): Values
    {
        if ($activity->type === 'assignment' && $activity->assignment !== null) {
            return Dates::forMany($activity, $students->modelKeys(), self::extended($activity, $students))
                ->map(fn (Dates $own) => $own->notOpenYet() || $own->closed() ? null : $own->deadline());
        }

        if ($activity->type === 'quiz' && $activity->quiz !== null) {
            return $students->toBase()->map(fn (User $student) => Limits::for($activity, $student))
                ->map(fn (Limits $own) => $own->notYetOpen() || $own->closed() ? null : $own->dueAt);
        }

        $open = ! $activity->opens_at?->isFuture() && ($activity->closes_at?->isFuture() ?? true);

        return $students->toBase()->map(fn () => $open ? $activity->due_at : null);
    }

    /**
     * @param  Collection<int, User>  $students
     * @return Values<int, Submission> work with an extension by student id, group work under every member
     */
    private static function extended(Activity $activity, Collection $students): Values
    {
        $work = Submission::query()->current()->where('activity_id', $activity->id)->whereNotNull('extended_until')->get();
        $teams = $work->contains('group_id', '!=', null) ? Roster::teams($activity, $students->modelKeys()) : collect();

        return $work->toBase()->mapWithKeys(fn (Submission $row) => array_fill_keys(
            $row->group_id === null ? [$row->user_id] : $teams->filter(fn (Values $groups) => $groups->contains($row->group_id))->keys()->all(),
            $row,
        ));
    }
}
