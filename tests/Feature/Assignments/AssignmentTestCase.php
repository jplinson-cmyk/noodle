<?php

namespace Tests\Feature\Assignments;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Assignments\AssignmentHome;
use App\Livewire\Assignments\MarkSubmission;
use App\Livewire\Assignments\SubmissionList;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Group;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\TestCase;

abstract class AssignmentTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected Activity $activity;

    protected User $teacher;

    protected User $assistant;

    protected User $student;

    protected User $classmate;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->freezeSecond();

        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create(['name' => 'Ada First']);
        $this->classmate = User::factory()->enrolledIn($this->course)->create(['name' => 'Ben Second']);
        $this->activity = $this->assignment(['due_at' => now()->addWeek()]);
    }

    /** An assignment whose marks are not released, as a new one is in the app. */
    protected function assignment(array $activity = [], array $settings = []): Activity
    {
        $assignment = Activity::factory()->for($this->course)->assignment($settings)->create($activity)->refresh();
        $assignment->gradeItem->update(['is_visible' => false]);

        return $assignment;
    }

    protected function sent(?User $by = null, array $values = []): Submission
    {
        return Submission::factory()->submitted()->create($values + [
            'activity_id' => $this->activity->id,
            'user_id' => ($by ?? $this->student)->id,
        ]);
    }

    protected function home(?User $as = null, ?Activity $activity = null): Testable
    {
        return Livewire::actingAs(($as ?? $this->student)->fresh())
            ->test(AssignmentHome::class, ['activity' => ($activity ?? $this->activity)->fresh()]);
    }

    protected function listing(?User $as = null): Testable
    {
        return Livewire::actingAs(($as ?? $this->teacher)->fresh())
            ->test(SubmissionList::class, ['activity' => $this->activity->fresh()]);
    }

    protected function marking(Submission $submission, ?User $as = null): Testable
    {
        return Livewire::actingAs(($as ?? $this->teacher)->fresh())
            ->test(MarkSubmission::class, ['submission' => $submission->fresh()]);
    }

    /** The grader opened by student, as for someone who sent nothing. */
    protected function grader(User|string $student, ?User $as = null): Testable
    {
        return Livewire::actingAs(($as ?? $this->teacher)->fresh())->test(MarkSubmission::class, [
            'activity' => $this->activity->fresh(), 'participant' => $student instanceof User ? (string) $student->id : $student,
        ]);
    }

    protected function group(User ...$members): Group
    {
        $group = Group::factory()->for($this->course)->create();
        Groups::add($group, collect($members)->pluck('id')->all());

        return $group;
    }

    protected function work(?User $of = null): ?Submission
    {
        return Submission::where('user_id', ($of ?? $this->student)->id)->where('activity_id', $this->activity->id)
            ->orderByDesc('number')->first();
    }
}
