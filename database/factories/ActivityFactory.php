<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\Assignment;
use App\Models\Course;
use App\Models\Forum;
use App\Models\Link;
use App\Models\Page;
use App\Models\Quiz;
use App\Models\Section;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Database\Eloquent\Model;

/**
 * By default an open, visible activity of type file, which needs no settings row.
 * Give it a course, a section, both or neither; the two always match.
 * Each type state also creates the settings row, and the grade item for an assignment or quiz:
 * Activity::factory()->for($course)->quiz(['max_attempts' => 2])->create()
 *
 * @extends Factory<Activity>
 */
class ActivityFactory extends Factory
{
    public function definition(): array
    {
        return [
            'type' => 'file',
            'title' => fake()->sentence(3),
        ];
    }

    public function configure(): static
    {
        return $this->afterMaking(function (Activity $activity) {
            if (! $activity->section_id) {
                $activity->course_id ??= Course::factory()->create()->id;
                $activity->section_id = Section::where('course_id', $activity->course_id)->orderBy('position')->value('id')
                    ?? Section::factory()->create(['course_id' => $activity->course_id])->id;
            }

            $activity->course_id ??= Section::findOrFail($activity->section_id)->course_id;
            $activity->position ??= Activity::where('section_id', $activity->section_id)->count() + 1;
        });
    }

    /** A saved activity with no settings row, for the settings factories to attach to. */
    public static function bare(string $type): int
    {
        $activity = Activity::factory()->make(['type' => $type]);
        $activity->save();

        return $activity->id;
    }

    /** @param  array<string, mixed>  $settings */
    public function page(array $settings = []): static
    {
        return $this->ofType('page', Page::factory(), $settings);
    }

    /** @param  array<string, mixed>  $settings */
    public function link(array $settings = []): static
    {
        return $this->ofType('link', Link::factory(), $settings);
    }

    /** @param  array<string, mixed>  $settings */
    public function assignment(array $settings = []): static
    {
        return $this->ofType('assignment', Assignment::factory(), $settings);
    }

    /** @param  array<string, mixed>  $settings */
    public function quiz(array $settings = []): static
    {
        return $this->ofType('quiz', Quiz::factory(), $settings);
    }

    /** @param  array<string, mixed>  $settings */
    public function forum(array $settings = []): static
    {
        return $this->ofType('forum', Forum::factory(), $settings);
    }

    public function hidden(): static
    {
        return $this->state(['is_visible' => false]);
    }

    public function notYetOpen(): static
    {
        return $this->state(['opens_at' => now()->addWeek()]);
    }

    public function closed(): static
    {
        return $this->state(['due_at' => now()->subDays(2), 'closes_at' => now()->subDay()]);
    }

    /**
     * @param  Factory<covariant Model>  $settingsRow
     * @param  array<string, mixed>  $settings
     */
    private function ofType(string $type, Factory $settingsRow, array $settings): static
    {
        return $this->state(['type' => $type])->afterCreating(
            fn (Activity $activity) => $settingsRow->create(['activity_id' => $activity->id] + $settings)
        );
    }
}
