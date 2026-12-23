<?php

namespace Tests\Feature\Integration;

use App\Models\Course;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class JoinWithoutKeyTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_course_without_a_key_cannot_be_joined_with_a_blank_one(): void
    {
        $course = Course::factory()->create(['is_published' => true, 'self_enrolment' => true, 'enrolment_key' => null]);
        $user = User::factory()->create();

        $this->assertFalse($user->can('selfEnrol', [$course, '']));
        $this->assertFalse($user->can('selfEnrol', [$course, null]));

        $course->update(['enrolment_key' => 'KEY12345']);
        $this->assertTrue($user->can('selfEnrol', [$course, 'KEY12345']));
    }
}
