<?php

namespace Tests\Feature\Access;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Section;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** One running course with a person in every role. */
abstract class AccessTestCase extends TestCase
{
    use RefreshDatabase;

    public Course $course;

    public User $student;

    /** @var array<string, User> in the column order of the permission table, plus a teacher of another course */
    public array $people;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        Section::factory()->for($this->course)->create();
        $this->student = $this->person(CourseRole::Student);

        $this->people = [
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'teacher' => $this->person(CourseRole::Teacher),
            'assistant' => $this->person(CourseRole::Assistant),
            'student' => $this->student,
            'other' => User::factory()->create(),
            'teacher elsewhere' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create(),
        ];
    }

    public function person(CourseRole $role): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    /** @param array<string, mixed> $settings */
    public function activity(string $type = 'page', array $attributes = [], array $settings = []): Activity
    {
        return Activity::factory()->{$type}($settings)->create(['course_id' => $this->course->id] + $attributes);
    }

    /** Changes the shared course and forgets every stale copy of it. */
    public function courseWith(array $attributes): Course
    {
        $this->course->update($attributes);

        return $this->course;
    }

    public function enrolmentOf(User $user): Enrolment
    {
        return $this->course->enrolments()->where('user_id', $user->id)->sole();
    }

    /**
     * @param  string  $expected  one letter per person: Y allowed, f forbidden (403), n not found (404).
     *                            The teacher of another course is always treated like "other".
     */
    public function assertAccess(string $expected, callable $status): void
    {
        $expected .= substr($expected, -1);
        $actual = '';

        foreach ($this->people as $user) {
            $actual .= [200 => 'Y', 403 => 'f', 404 => 'n'][$status($user)];
        }

        $this->assertSame($expected, $actual, 'Order: '.implode(', ', array_keys($this->people)));
    }
}
