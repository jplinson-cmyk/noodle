<?php

namespace Addons\Levels\Livewire;

use Addons\Levels\Models\ActivityPoints;
use Addons\Levels\Models\CourseRules;
use App\Audit\Audit;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\Course;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** What gives points in a course, how many a level takes and whether there is a ranking. */
#[Title('Points settings')]
class Settings extends Component
{
    #[Locked]
    public Course $course;

    /** @var array<string, mixed> the columns of levels_courses */
    public array $settings = [];

    /** @var array<int, mixed> other numbers by activity id; empty means the standard one */
    public array $own = [];

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
        $this->settings = CourseRules::of($course)->only(['is_on', 'points_activity', 'points_post', 'posts_per_day', 'points_course', 'points_second_level', 'ranking']);
        $ids = $this->tracked()->modelKeys();
        $this->own = ActivityPoints::whereKey($ids)->pluck('points', 'activity_id')->all() + array_fill_keys($ids, '');
    }

    public function save(): void
    {
        $this->authorize('update', $this->course);

        $valid = $this->validate([
            'settings.is_on' => ['required', 'boolean'],
            'settings.points_activity' => ['required', 'integer', 'between:0,1000'],
            'settings.points_post' => ['required', 'integer', 'between:0,1000'],
            'settings.posts_per_day' => ['required', 'integer', 'between:1,100'],
            'settings.points_course' => ['required', 'integer', 'between:0,10000'],
            'settings.points_second_level' => ['required', 'integer', 'between:1,10000'],
            'settings.ranking' => ['required', 'boolean'],
            'own.*' => ['nullable', 'integer', 'between:0,1000'],
        ], attributes: [
            'settings.points_activity' => __('points for a finished activity'),
            'settings.points_post' => __('points for a forum post'),
            'settings.posts_per_day' => __('forum posts that count per day'),
            'settings.points_course' => __('points for finishing the course'),
            'settings.points_second_level' => __('points for level 2'),
            'own.*' => __('points'),
        ]);

        // Only activities of this course, whatever the browser sent.
        [$other, $standard] = collect($valid['own'] ?? [])->only($this->tracked()->modelKeys())->partition(fn (mixed $points) => filled($points));

        DB::transaction(function () use ($valid, $other, $standard): void {
            CourseRules::firstOrCreate(['course_id' => $this->course->id]);
            // Two teachers who save at the same moment wait for each other here, or the numbers of both would mix.
            CourseRules::where('course_id', $this->course->id)->lockForUpdate()->sole()->update($valid['settings']);
            ActivityPoints::whereKey($standard->keys())->delete();
            ActivityPoints::upsert($other->map(fn (mixed $points, int $id) => ['activity_id' => $id, 'points' => (int) $points])->values()->all(), 'activity_id', ['points']);
            Audit::log('levels.settings_updated', $this->course, $this->course, $valid['settings']);
        });

        Flux::toast(variant: 'success', text: __('Points settings saved.'));

        // To a page that has the new course menu.
        $this->redirectRoute($valid['settings']['is_on'] ? 'levels.course' : 'courses.show', $this->course, navigate: true);
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);

        $second = filter_var($this->settings['points_second_level'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 10000]]);

        return view('levels::livewire.settings', [
            'sections' => $this->tracked()->groupBy('section_id')->sortBy(fn (Collection $activities) => $activities->first()->section->place()),
            'starts' => $second === false ? [] : array_map(fn (int $level) => CourseRules::startOf($level, $second), [2 => 2, 3 => 3, 4 => 4, CourseRules::HIGHEST => CourseRules::HIGHEST]),
        ])->layoutData(['course' => $this->course]);
    }

    /** @return Collection<int, Activity> the activities a student can finish */
    private function tracked(): Collection
    {
        return Activity::where('course_id', $this->course->id)->where('completion_rule', '!=', CompletionRule::None)
            ->whereHas('section')->with('section.parentActivity.section')->orderBy('position')->get()
            ->each(fn (Activity $activity) => $activity->section->setRelation('course', $this->course));
    }
}
