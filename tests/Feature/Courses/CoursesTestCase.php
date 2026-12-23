<?php

namespace Tests\Feature\Courses;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Models\Course;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

abstract class CoursesTestCase extends TestCase
{
    use RefreshDatabase;

    protected function siteUser(SiteRole $role): User
    {
        return User::factory()->create(['site_role' => $role]);
    }

    /** @param  array<string, mixed>  $attributes */
    protected function course(array $attributes = []): Course
    {
        return Course::factory()->create([
            'is_published' => true, 'self_enrolment' => false, 'enrolment_key' => null, 'starts_at' => null, 'ends_at' => null, ...$attributes,
        ]);
    }

    protected function enrolled(Course $course, CourseRole $role, bool $ended = false): User
    {
        $user = User::factory()->create();
        $course->enrolments()->create(['user_id' => $user->id, 'role' => $role, 'ended_at' => $ended ? now() : null]);

        return $user;
    }
}
