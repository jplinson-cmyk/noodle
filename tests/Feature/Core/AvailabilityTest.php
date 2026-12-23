<?php

namespace Tests\Feature\Core;

use App\Enums\Availability;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class AvailabilityTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Times are seconds from now; 0 is the exact moment.
     *
     * @return array<string, array<string, mixed>>
     */
    public static function situations(): array
    {
        $hidden = Availability::Hidden;
        $notYet = Availability::NotYetOpen;
        $open = Availability::Open;
        $closed = Availability::Closed;

        return [
            'no dates' => ['expected' => $open],
            'course not published' => ['expected' => $hidden, 'course' => ['is_published' => false]],
            'a second before the course starts' => ['expected' => $hidden, 'course' => ['starts_at' => 1]],
            'exactly at the course start' => ['expected' => $open, 'course' => ['starts_at' => 0]],
            'a second before the course ends' => ['expected' => $open, 'course' => ['ends_at' => 1]],
            'exactly at the course end' => ['expected' => $closed, 'course' => ['ends_at' => 0]],
            'course ended before the activity opened' => ['expected' => $notYet, 'course' => ['ends_at' => -1], 'activity' => ['opens_at' => 60]],
            'section hidden' => ['expected' => $hidden, 'section' => ['is_visible' => false]],
            'activity hidden' => ['expected' => $hidden, 'activity' => ['is_visible' => false]],
            'hidden and not open yet' => ['expected' => $hidden, 'activity' => ['is_visible' => false, 'opens_at' => 60]],
            'a second before it opens' => ['expected' => $notYet, 'activity' => ['opens_at' => 1]],
            'exactly at opening' => ['expected' => $open, 'activity' => ['opens_at' => 0]],
            'late but not closed' => ['expected' => $open, 'activity' => ['due_at' => -60, 'closes_at' => 1]],
            'late and never closes' => ['expected' => $open, 'activity' => ['due_at' => -60]],
            'exactly at closing' => ['expected' => $closed, 'activity' => ['closes_at' => 0]],
            'extended past closing' => ['expected' => $open, 'activity' => ['closes_at' => -60], 'extension' => 1],
            'extension ends exactly now' => ['expected' => $closed, 'activity' => ['closes_at' => -60], 'extension' => 0],
            'an extension never closes it early' => ['expected' => $open, 'activity' => ['closes_at' => 60], 'extension' => -1],
            'an extension does not beat the course end' => ['expected' => $closed, 'course' => ['ends_at' => 0], 'activity' => ['closes_at' => -60], 'extension' => 60],
            'an extension does not open it early' => ['expected' => $notYet, 'activity' => ['opens_at' => 60], 'extension' => 120],
        ];
    }

    /**
     * @param  array<string, mixed>  $course
     * @param  array<string, mixed>  $section
     * @param  array<string, mixed>  $activity
     */
    #[DataProvider('situations')]
    public function test_a_student_gets_the_right_state_and_the_scopes_agree(
        Availability $expected, array $course = [], array $section = [], array $activity = [], ?int $extension = null
    ): void {
        [$subject, $student] = $this->scene($course, $section, $activity);

        if ($extension !== null) {
            Submission::factory()->for($subject)->for($student)->create(['extended_until' => now()->addSeconds($extension)]);
        }

        $this->assertState($expected, $subject, $student);
        $this->assertTrue(Activity::visibleTo(User::factory()->enrolledIn($subject->course, CourseRole::Assistant)->create())->exists());
        $this->assertTrue(Activity::visibleTo(User::factory()->manager()->create())->exists());
    }

    public function test_only_the_students_own_current_extension_counts(): void
    {
        [$activity, $student] = $this->scene([], [], ['closes_at' => -60]);

        Submission::factory()->for($activity)->create(['extended_until' => now()->addDay()]);
        $this->assertState(Availability::Closed, $activity, $student);

        Submission::factory()->for($activity)->for($student)->create(['extended_until' => now()->addDay()]);
        $this->assertState(Availability::Open, $activity, $student);

        Submission::factory()->for($activity)->for($student)->create(['number' => 2]);
        $this->assertState(Availability::Closed, $activity, $student);
    }

    public function test_people_outside_the_course_get_nothing(): void
    {
        [$activity] = $this->scene();
        $elsewhere = Course::factory()->create();

        $outsiders = [
            User::factory()->create(),
            User::factory()->enrolledIn($elsewhere)->create(),
            User::factory()->enrolledIn($elsewhere, CourseRole::Teacher)->create(),
            Enrolment::factory()->for($activity->course)->ended()->create()->user,
            Enrolment::factory()->for($activity->course)->teacher()->ended()->create()->user,
        ];

        foreach ($outsiders as $outsider) {
            $this->assertState(Availability::Hidden, $activity, $outsider);
        }
    }

    public function test_deleted_activities_and_courses_disappear_for_everyone(): void
    {
        [$activity, $student] = $this->scene();
        $teacher = User::factory()->enrolledIn($activity->course, CourseRole::Teacher)->create();
        $admin = User::factory()->admin()->create();

        $activity->delete();
        $this->assertState(Availability::Hidden, $activity, $student);
        $this->assertFalse(Activity::visibleTo($teacher)->exists());
        $this->assertFalse(Activity::visibleTo($admin)->exists());

        $activity->restore();
        $activity->course->delete();
        $this->assertState(Availability::Hidden, $activity->fresh(), $student);
        $this->assertFalse(Activity::visibleTo($teacher)->exists());
        $this->assertFalse(Activity::visibleTo($admin)->exists());
    }

    public function test_staff_get_the_state_their_students_see(): void
    {
        [$activity] = $this->scene([], [], ['opens_at' => 60]);
        $teacher = User::factory()->enrolledIn($activity->course, CourseRole::Teacher)->create();

        $this->assertSame(Availability::NotYetOpen, $activity->availability($teacher));

        $activity->update(['is_visible' => false]);
        $this->assertSame(Availability::Hidden, $activity->availability($teacher));
        $this->assertFalse(Activity::openTo($teacher)->exists());
    }

    /**
     * @param  array<string, mixed>  $course
     * @param  array<string, mixed>  $section
     * @param  array<string, mixed>  $activity
     * @return array{Activity, User}
     */
    private function scene(array $course = [], array $section = [], array $activity = []): array
    {
        $this->freezeSecond();

        $dates = fn (array $values) => array_map(fn ($value) => is_int($value) ? now()->addSeconds($value) : $value, $values);
        $subject = Activity::factory()->for(Course::factory()->state($dates($course)))->assignment()->create($dates($activity));
        $subject->section->update($section);

        return [$subject->fresh(), User::factory()->enrolledIn($subject->course)->create()];
    }

    private function assertState(Availability $expected, Activity $activity, User $user): void
    {
        $this->assertSame($expected, $activity->availability($user));
        $this->assertSame($expected !== Availability::Hidden, Activity::visibleTo($user)->whereKey($activity->id)->exists(), 'visibleTo disagrees');
        $this->assertSame($expected === Availability::Open, Activity::openTo($user)->whereKey($activity->id)->exists(), 'openTo disagrees');
    }
}
