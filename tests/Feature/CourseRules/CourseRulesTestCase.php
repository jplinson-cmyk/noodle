<?php

namespace Tests\Feature\CourseRules;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

abstract class CourseRulesTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected Section $section;

    protected User $teacher;

    protected User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['is_published' => true, 'starts_at' => null, 'ends_at' => null]);
        $this->section = Section::factory()->for($this->course)->create(['position' => 1, 'title' => 'Week one']);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    /** @param  array<string, mixed>  $attributes */
    protected function activity(array $attributes = []): Activity
    {
        return Activity::factory()->for($this->section)->create(['course_id' => $this->course->id] + $attributes);
    }

    /**
     * @param  list<array<string, mixed>>  $conditions
     * @return array<string, mixed>
     */
    protected function rules(array $conditions, bool $must = true, string $match = 'all', bool $show = true): array
    {
        return [
            'must' => $must, 'match' => $match, 'show' => $show,
            'conditions' => array_map(fn (array $condition) => $condition + ['show' => true], $conditions),
        ];
    }
}
