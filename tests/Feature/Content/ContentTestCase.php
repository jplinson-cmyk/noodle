<?php

namespace Tests\Feature\Content;

use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\Section;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

abstract class ContentTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected Section $section;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();

        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->section = Section::factory()->for($this->course)->create(['title' => 'Week one']);
    }

    protected function person(string $role, ?Course $course = null): User
    {
        return match ($role) {
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'other' => User::factory()->create(),
            'teacher elsewhere' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create(),
            default => User::factory()->enrolledIn($course ?? $this->course, CourseRole::from($role))->create(),
        };
    }
}
