<?php

namespace App\Availability;

use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\GradeItem;
use App\Models\Section;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use WeakMap;

/**
 * Everything the restrictions of one course need to know about one person, each asked of the
 * database once per request. Whatever changes an answer calls forget(): see app/Modules/CourseRules.
 */
final class Facts
{
    /** @var ?WeakMap<User, array<int, self>> */
    private static ?WeakMap $known = null;

    /** @var array<string, mixed> */
    private array $answers = [];

    private function __construct(private readonly User $user, private readonly int $courseId) {}

    public static function of(User $user, int $courseId): self
    {
        self::$known ??= new WeakMap;
        $courses = self::$known[$user] ?? [];
        $courses[$courseId] ??= new self($user, $courseId);
        self::$known[$user] = $courses;

        return $courses[$courseId];
    }

    public static function forget(): void
    {
        self::$known = null;
    }

    public function course(): ?Course
    {
        return $this->once('course', fn () => Course::find($this->courseId));
    }

    /** @return ?array<string, mixed> */
    public function sectionTree(int $sectionId): ?array
    {
        return $this->sections()->get($sectionId)?->availability;
    }

    /** The subsection activity this section is the inside of. */
    public function parentOf(int $sectionId): ?int
    {
        return $this->sections()->get($sectionId)?->parent_activity_id;
    }

    /** @return ?array<string, mixed> */
    public function activityTree(int $activityId): ?array
    {
        return $this->once('activities', fn () => Activity::where('course_id', $this->courseId)
            ->whereNotNull('availability')->get(['id', 'availability'])->keyBy('id'))->get($activityId)?->availability;
    }

    /** The section holding a subsection activity. */
    public function sectionOf(int $activityId): ?int
    {
        return $this->once('parents', fn () => Activity::whereKey($this->sections()->pluck('parent_activity_id')->filter())
            ->pluck('section_id', 'id'))->get($activityId);
    }

    public function completed(int $activityId): bool
    {
        return $this->once('completed', fn () => ActivityCompletion::where('user_id', $this->user->id)
            ->whereIn('activity_id', Activity::where('course_id', $this->courseId)->select('id'))
            ->pluck('activity_id')->flip())->has($activityId);
    }

    /** Null when it is gone. Staff see the title, students only if they may know the activity exists. */
    public function activityTitle(int $activityId, bool $staff): ?string
    {
        $activity = $this->once('titles', fn () => Activity::where('course_id', $this->courseId)
            ->get(['id', 'title', 'section_id'])->keyBy('id'))->get($activityId);

        return match (true) {
            $activity === null => null,
            $staff => $activity->title,
            $this->once('listed', fn () => Activity::where('course_id', $this->courseId)->visibleToStudents()->pluck('id')->flip())->has($activityId)
                && Availability::shows($activity, $this) => $activity->title,
            default => __('another activity'),
        };
    }

    /**
     * The person's own mark as a percentage of the maximum, only once it is released: a restriction
     * must not give away a mark that is still hidden.
     */
    public function percent(int $gradeItemId): ?float
    {
        $item = $this->released()->get($gradeItemId);
        $points = $item?->grades->first()?->points;

        return $points === null ? null : 100 * (float) $points / (float) $item->max_points;
    }

    /** Null until there is a released mark, and always when the item has no pass mark. */
    public function passed(int $activityId): ?bool
    {
        $item = $this->released()->firstWhere('activity_id', $activityId);
        $points = $item?->grades->first()?->points;

        return $points === null || $item->pass_points === null ? null : (float) $points >= (float) $item->pass_points;
    }

    public function total(): ?float
    {
        return $this->once('total', fn () => GradeBook::total($this->course(), $this->user, releasedOnly: true)['percent']);
    }

    /** Null when it is gone. */
    public function itemTitle(int $gradeItemId, bool $staff): ?string
    {
        $item = $this->once('items', fn () => GradeItem::where('course_id', $this->courseId)
            ->get(['id', 'title', 'activity_id', 'is_visible'])->keyBy('id'))->get($gradeItemId);

        return match (true) {
            $item === null => null,
            $item->activity_id !== null => $this->activityTitle($item->activity_id, $staff),
            $staff || $item->is_visible => $item->title,
            default => __('another activity'),
        };
    }

    /** @return Collection<int, int> group ids */
    public function groups(): Collection
    {
        return $this->once('groups', fn () => DB::table('group_members')
            ->join('groups', 'groups.id', '=', 'group_members.group_id')
            ->where('groups.course_id', $this->courseId)->where('group_members.user_id', $this->user->id)
            ->pluck('groups.id'));
    }

    public function inGrouping(int $groupingId): bool
    {
        return $this->once("grouping-$groupingId", fn () => DB::table('grouping_groups')
            ->where('grouping_id', $groupingId)->whereIn('group_id', $this->groups())->exists());
    }

    /** Null when it is gone. Groups that are not visible to everyone keep their name from students. */
    public function groupName(int $id, bool $staff): ?string
    {
        $group = $this->once('group-names', fn () => DB::table('groups')->where('course_id', $this->courseId)
            ->get(['id', 'name', 'visibility'])->keyBy('id'))->get($id);

        return $group === null || $staff || $group->visibility === 'all' ? $group?->name : __('a certain group');
    }

    /** Null when it is gone. */
    public function groupingName(int $id): ?string
    {
        return $this->once('grouping-names', fn () => DB::table('groupings')->where('course_id', $this->courseId)->pluck('name', 'id'))->get($id);
    }

    public function profile(string $field): string
    {
        return (string) $this->user->getAttribute($field);
    }

    /** @return Collection<int, Section> */
    private function sections(): Collection
    {
        return $this->once('sections', fn () => Section::where('course_id', $this->courseId)
            ->where(fn ($either) => $either->whereNotNull('availability')->orWhereNotNull('parent_activity_id'))
            ->get(['id', 'availability', 'parent_activity_id'])->keyBy('id'));
    }

    /** @return Collection<int, GradeItem> */
    private function released(): Collection
    {
        return $this->once('released', fn () => GradeBook::forStudent(collect([$this->course()]), $this->user)
            ->get($this->courseId, collect())->keyBy('id'));
    }

    private function once(string $key, callable $ask): mixed
    {
        if (! array_key_exists($key, $this->answers)) {
            $this->answers[$key] = $ask();
        }

        return $this->answers[$key];
    }
}
