<?php

namespace Tests\Feature\Interface;

use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Livewire\Home\Blocks\Timeline;
use App\Livewire\Home\Dashboard;
use App\Livewire\My\Courses;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\QuizAttempt;
use App\Models\Section;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\TestCase;

class DashboardTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    private function assignment(array $state = [], ?Course $course = null): Activity
    {
        return Activity::factory()->for($course ?? $this->course)->assignment()->create($state);
    }

    private function dashboard(User $user): Testable
    {
        return Livewire::actingAs($user)->test(Dashboard::class);
    }

    private function timeline(User $user, string $filter): Testable
    {
        return Livewire::actingAs($user)->test(Timeline::class)->call('choose', 'filter', $filter);
    }

    public function test_cal_1_student_sees_courses_progress_and_what_is_due(): void
    {
        $this->assignment(['title' => 'Tide pool essay', 'due_at' => now()->addDays(3)]);
        $this->assignment(['title' => 'Far away essay', 'due_at' => now()->addDays(15)]);
        $done = Activity::factory()->for($this->course)->page()->create(['completion_rule' => CompletionRule::Viewed]);
        Activity::factory()->for($this->course)->page()->create(['completion_rule' => CompletionRule::Viewed]);
        ActivityCompletion::factory()->create(['activity_id' => $done->id, 'user_id' => $this->student->id]);

        $this->dashboard($this->student)
            ->assertSee('Marine biology')
            ->assertSee('Tide pool essay')
            ->assertSee('Far away essay')
            ->assertSeeHtml('aria-valuenow="50"')
            ->assertDontSee('to mark');

        $this->timeline($this->student, 'week')->assertSee('Tide pool essay')->assertDontSee('Far away essay');
    }

    public function test_cmp_4_no_progress_bar_when_nothing_is_tracked(): void
    {
        $this->assignment();

        $this->dashboard($this->student)->assertDontSeeHtml('role="progressbar"');
    }

    public function test_cal_4_late_work_is_called_overdue_until_it_is_handed_in_or_closed(): void
    {
        $essay = $this->assignment(['title' => 'Late essay', 'due_at' => now()->subDay()]);
        $this->assignment(['title' => 'Closed essay', 'due_at' => now()->subDays(2), 'closes_at' => now()->subDay()]);

        $this->dashboard($this->student)->assertDontSee('Closed essay');
        $this->timeline($this->student, 'overdue')->assertSee('Late essay');

        Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $this->student->id]);

        $this->dashboard($this->student)->assertDontSee('Late essay');
    }

    public function test_a_personal_extension_replaces_the_deadline(): void
    {
        $essay = $this->assignment(['title' => 'Extended essay', 'due_at' => now()->subDays(3), 'closes_at' => now()->subDay()]);
        Submission::factory()->create(['activity_id' => $essay->id, 'user_id' => $this->student->id, 'extended_until' => now()->addDays(2)]);

        $this->dashboard($this->student)->assertSee('Extended essay');
        $this->timeline($this->student, 'overdue')->assertDontSee('Extended essay');
    }

    public function test_student_never_sees_hidden_unpublished_or_foreign_things(): void
    {
        $soon = ['due_at' => now()->addDay()];
        $this->assignment(['title' => 'Hidden activity', 'is_visible' => false] + $soon);
        Activity::factory()->for(Section::factory()->hidden()->for($this->course))->assignment()->create(['title' => 'In hidden section'] + $soon);

        $draft = Course::factory()->unpublished()->create(['title' => 'Draft course']);
        Enrolment::factory()->for($this->student)->for($draft)->create();
        $this->assignment(['title' => 'Draft course essay'] + $soon, $draft);

        $left = Course::factory()->create(['title' => 'Course I left']);
        Enrolment::factory()->for($this->student)->for($left)->ended()->create();
        $this->assignment(['title' => 'Essay I left'] + $soon, $left);

        $foreign = Course::factory()->create(['title' => 'Not my course']);
        $this->assignment(['title' => 'Not my essay'] + $soon, $foreign);

        $deleted = Course::factory()->create(['title' => 'Deleted course']);
        Enrolment::factory()->for($this->student)->for($deleted)->create();
        $this->assignment(['title' => 'Deleted essay'] + $soon, $deleted);
        $deleted->delete();

        $page = $this->dashboard($this->student)->assertSee('Marine biology');

        foreach (['Hidden activity', 'In hidden section', 'Draft course', 'Course I left', 'Essay I left', 'Not my course', 'Not my essay', 'Deleted course', 'Deleted essay'] as $secret) {
            $page->assertDontSee($secret);
        }
    }

    public function test_cal_1_teacher_and_assistant_see_what_needs_marking_in_their_courses_only(): void
    {
        $essay = $this->assignment(['title' => 'Kelp essay']);
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Kelp quiz']);
        Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $this->student->id]);
        QuizAttempt::factory()->submitted()->create(['activity_id' => $quiz->id, 'user_id' => $this->student->id]);

        // Not waiting: a draft, a marked one, and work by someone who has left.
        Submission::factory()->create(['activity_id' => $essay->id, 'user_id' => User::factory()->enrolledIn($this->course)]);
        Submission::factory()->marked()->create(['activity_id' => $essay->id, 'user_id' => User::factory()->enrolledIn($this->course)]);
        $gone = Enrolment::factory()->for($this->course)->ended()->create();
        Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $gone->user_id]);

        $other = $this->assignment(['title' => 'Other teacher essay'], Course::factory()->create());
        Submission::factory()->submitted()->create(['activity_id' => $other->id, 'user_id' => User::factory()->enrolledIn($other->course)]);

        foreach ([CourseRole::Teacher, CourseRole::Assistant] as $role) {
            $this->dashboard(User::factory()->enrolledIn($this->course, $role)->create())
                ->assertSee('1 to mark')
                ->assertSee(route('assignments.submissions', $essay))
                ->assertSee(route('quizzes.attempts', $quiz))
                ->assertDontSee('Other teacher essay');
        }

        $this->dashboard($this->student)->assertDontSee('to mark')->assertDontSee(route('assignments.submissions', $essay));
    }

    public function test_work_to_mark_is_oldest_deadline_first_and_undated_last(): void
    {
        foreach (['No date' => null, 'Second' => now()->subDay(), 'First' => now()->subDays(2)] as $title => $due) {
            $essay = $this->assignment(['title' => $title.' essay', 'due_at' => $due]);
            Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $this->student->id]);
        }

        $this->dashboard(User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create())
            ->assertSeeInOrder(['First essay', 'Second essay', 'No date essay']);
    }

    public function test_only_managers_get_the_button_for_a_new_course(): void
    {
        $courses = fn (User $user) => Livewire::actingAs($user)->test(Courses::class);
        $courses(User::factory()->manager()->create())->assertSee(route('courses.create'));

        $teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();

        foreach ([$teacher, $this->student, User::factory()->create()] as $user) {
            $courses($user)->assertDontSee(route('courses.create'));
        }
    }

    public function test_someone_without_a_course_gets_a_way_forward(): void
    {
        $this->dashboard(User::factory()->create())->assertSee('You are not in a course yet')->assertSee(route('courses.index'));
    }

    public function test_x_10_more_rows_do_not_mean_more_queries(): void
    {
        $queries = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->dashboard($this->student->fresh());

            return count(DB::getQueryLog());
        };

        $this->assignment(['due_at' => now()->addDay()]);
        $queries(); // Site settings load once.
        $before = $queries();

        foreach (range(1, 4) as $i) {
            $course = Course::factory()->create();
            Enrolment::factory()->for($this->student)->for($course)->create();
            $this->assignment(['due_at' => now()->addDays($i)], $course);
            $this->assignment(['due_at' => now()->subDays(3), 'closes_at' => now()->subDay()], $course);
        }

        $this->assertSame($before, $queries());
    }
}
