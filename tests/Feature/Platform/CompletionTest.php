<?php

namespace Tests\Feature\Platform;

use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CompletionTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();
        $this->course = Course::factory()->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    public function test_only_the_fact_the_activity_asks_for_counts(): void
    {
        $activity = $this->activity('submitted');

        Completion::record($activity, $this->student, 'viewed');
        Completion::record($activity, $this->student, 'manual');
        $this->assertDatabaseEmpty('activity_completions');

        Completion::record($activity, $this->student, 'submitted');
        Completion::record($activity, $this->student, 'submitted');
        $this->assertDatabaseCount('activity_completions', 1);
    }

    public function test_staff_outsiders_and_former_students_are_never_recorded(): void
    {
        $activity = $this->activity('viewed');
        $former = User::factory()->enrolledIn($this->course)->create();
        $former->enrolments()->update(['ended_at' => now()]);

        foreach ([
            User::factory()->admin()->create(),
            User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(),
            User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create(),
            User::factory()->create(),
            $former,
        ] as $user) {
            Completion::record($activity, $user, 'viewed');
        }

        $this->assertDatabaseEmpty('activity_completions');
    }

    public function test_progress_counts_visible_activities_with_a_rule(): void
    {
        $done = $this->activity('viewed');
        $this->activity('manual', ['opens_at' => now()->addDay()]);
        $this->activity('none');
        $this->activity('viewed', ['section_id' => Section::factory()->hidden()->for($this->course)->create()->id]);
        $hidden = $this->activity('viewed');
        $deleted = $this->activity('viewed');

        foreach ([$done, $hidden, $deleted] as $activity) {
            Completion::record($activity, $this->student, 'viewed');
        }

        $hidden->update(['is_visible' => false]);
        $deleted->delete();

        $this->assertSame(['completed' => 1, 'tracked' => 2], Completion::progress($this->course, $this->student));
        $this->assertSame(['completed' => 0, 'tracked' => 2], Completion::progress($this->course, User::factory()->create()));
    }

    public function test_the_course_is_completed_once_and_reopened_only_by_losing_a_completion(): void
    {
        $first = $this->activity('viewed');
        $second = $this->activity('manual');

        Completion::record($first, $this->student, 'viewed');
        $this->assertNull($this->completedAt());

        Completion::record($second, $this->student, 'manual');
        $finished = $this->completedAt();
        $this->assertNotNull($finished);

        $this->travel(1)->day();
        $later = $this->activity('viewed');
        $this->assertEquals($finished, $this->completedAt());

        Completion::record($later, $this->student, 'viewed');
        $this->assertEquals($finished, $this->completedAt());

        Completion::forget($later, User::factory()->enrolledIn($this->course)->create());
        $this->assertEquals($finished, $this->completedAt());

        Completion::forget($second, $this->student);
        $this->assertNull($this->completedAt());
        $this->assertDatabaseCount('activity_completions', 2);
    }

    private function completedAt(): mixed
    {
        return $this->course->enrolments()->where('user_id', $this->student->id)->sole()->completed_at;
    }

    /** @param array<string, mixed> $attributes */
    private function activity(string $rule, array $attributes = []): Activity
    {
        return Activity::factory()->create(['course_id' => $this->course->id, 'completion_rule' => $rule] + $attributes);
    }
}
