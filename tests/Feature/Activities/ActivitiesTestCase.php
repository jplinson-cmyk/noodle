<?php

namespace Tests\Feature\Activities;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

abstract class ActivitiesTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected User $student;

    protected User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->student = $this->member();
        $this->teacher = $this->member(CourseRole::Teacher);
    }

    protected function member(CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    /**
     * An activity saved the way the settings form saves it.
     *
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $fields
     */
    protected function activity(string $type, array $settings = [], array $fields = [], ?Course $course = null): Activity
    {
        $activity = Activity::factory()->for($course ?? $this->course)->create(['type' => $type, ...$fields]);
        $kind = ActivityTypes::get($type);
        $kind->save($activity, $settings + $kind->defaults());

        return $activity->fresh();
    }
}
