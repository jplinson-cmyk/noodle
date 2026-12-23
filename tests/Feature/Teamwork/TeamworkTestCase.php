<?php

namespace Tests\Feature\Teamwork;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

abstract class TeamworkTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected User $teacher;

    protected User $student;

    protected User $classmate;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->freezeSecond();

        $this->course = Course::factory()->create();
        $this->teacher = $this->member('Tara Teacher', CourseRole::Teacher);
        $this->student = $this->member('Ada First');
        $this->classmate = $this->member('Ben Second');
    }

    protected function member(string $name, CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create(['name' => $name]);
    }

    /**
     * @param  class-string  $settingsModel
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $values
     */
    protected function activity(string $type, string $settingsModel, array $settings = [], array $values = []): Activity
    {
        $activity = Activity::factory()->for($this->course)->create(['type' => $type] + $values);
        $settingsModel::factory()->create(['activity_id' => $activity->id] + $settings);

        return $activity->fresh();
    }
}
