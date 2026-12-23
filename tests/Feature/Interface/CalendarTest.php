<?php

namespace Tests\Feature\Interface;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\QuizAttempt;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class CalendarTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-03-10 12:00:00');
        $this->course = Course::factory()->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    private function quiz(array $state): Activity
    {
        return Activity::factory()->for($this->course)->quiz()->create($state);
    }

    private function calendar(User $user, ?string $month = null): TestResponse
    {
        return $this->actingAs($user)->get(route('calendar', array_filter(['month' => $month])))->assertOk();
    }

    public function test_cal_2_shows_one_month_with_links(): void
    {
        $quiz = $this->quiz(['title' => 'March quiz', 'due_at' => '2026-03-20 15:00:00']);
        $this->quiz(['title' => 'May quiz', 'due_at' => '2026-05-20 15:00:00']);

        $this->calendar($this->student)
            ->assertSee('March 2026')
            ->assertSee('March quiz')
            ->assertSee(route('activities.show', $quiz))
            ->assertDontSee('May quiz')
            ->assertSee(route('calendar', ['month' => '2026-02']))
            ->assertSee(route('calendar', ['month' => '2026-04']));

        $this->calendar($this->student, '2026-05')->assertSee('May 2026')->assertSee('May quiz');
    }

    public function test_cal_3_moving_a_deadline_moves_the_entry(): void
    {
        $quiz = $this->quiz(['title' => 'Moving quiz', 'due_at' => '2026-05-02 15:00:00']);
        $this->calendar($this->student, '2026-05')->assertSee('Moving quiz');

        $quiz->update(['due_at' => '2026-06-15 15:00:00']);

        $this->calendar($this->student, '2026-05')->assertDontSee('Moving quiz');
        $this->calendar($this->student, '2026-06')->assertSee('Moving quiz');
    }

    public function test_cal_4_says_overdue_or_done_in_words(): void
    {
        $quiz = $this->quiz(['title' => 'Old quiz', 'due_at' => '2026-03-02 15:00:00']);
        $this->calendar($this->student)->assertSee('Overdue');

        QuizAttempt::factory()->graded()->create(['activity_id' => $quiz->id, 'user_id' => $this->student->id]);
        $this->calendar($this->student)->assertDontSee('Overdue')->assertSee('Done');

        // Nobody else's work changes what I see.
        $other = User::factory()->enrolledIn($this->course)->create();
        $this->calendar($other)->assertSee('Overdue');
    }

    public function test_staff_see_their_deadlines_but_are_never_overdue(): void
    {
        $this->quiz(['title' => 'Old quiz', 'due_at' => '2026-03-02 15:00:00']);

        $this->calendar(User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create())
            ->assertSee('Old quiz')
            ->assertDontSee('Overdue');
    }

    public function test_a_page_nobody_can_finish_is_not_overdue(): void
    {
        Activity::factory()->for($this->course)->page()->create(['title' => 'Reading', 'due_at' => '2026-03-02 15:00:00']);

        $this->calendar($this->student)->assertSee('Reading')->assertDontSee('Overdue');
    }

    public function test_must_not_show_hidden_activities_or_courses_i_am_not_in(): void
    {
        $this->quiz(['title' => 'Hidden quiz', 'due_at' => '2026-03-20 15:00:00', 'is_visible' => false]);
        $visible = $this->quiz(['title' => 'Visible quiz', 'due_at' => '2026-03-20 15:00:00']);

        $this->calendar($this->student)->assertSee('Visible quiz')->assertDontSee('Hidden quiz');

        $ended = User::factory()->create();
        Enrolment::factory()->for($ended)->for($this->course)->ended()->create();

        foreach ([$ended, User::factory()->create(), User::factory()->admin()->create()] as $outsider) {
            $this->calendar($outsider)->assertDontSee('Visible quiz');
        }

        $visible->course->update(['is_published' => false]);
        $this->calendar($this->student)->assertDontSee('Visible quiz');
    }

    public function test_days_follow_the_persons_timezone(): void
    {
        $this->quiz(['title' => 'Late night quiz', 'due_at' => '2026-03-31 20:30:00']);
        $this->student->update(['timezone' => 'Asia/Karachi']);

        // 20:30 UTC on 31 March is 01:30 on 1 April in Karachi.
        $this->calendar($this->student, '2026-04')->assertSee('01:30')->assertSee('Wednesday 1 April');
    }

    public function test_nonsense_months_fall_back_to_this_month(): void
    {
        foreach (['2026-13', 'x', '9999-01', '2026-03-01; drop'] as $month) {
            $this->calendar($this->student, $month)->assertSee('March 2026');
        }
    }

    public function test_x_10_more_rows_do_not_mean_more_queries(): void
    {
        $queries = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->calendar($this->student->fresh());

            return count(DB::getQueryLog());
        };
        $add = function (Course $course): void {
            Activity::factory()->for($course)->assignment()->create(['due_at' => '2026-03-20 15:00:00']);
            Activity::factory()->for($course)->assignment()->create(['due_at' => '2026-03-02 15:00:00', 'closes_at' => '2026-03-03 15:00:00']);
        };

        $add($this->course);
        $queries(); // Site settings load once.
        $before = $queries();

        foreach (range(1, 4) as $i) {
            $add($course = Course::factory()->create());
            Enrolment::factory()->for($this->student)->for($course)->create();
        }

        $this->assertSame($before, $queries());
    }

    public function test_guests_are_sent_to_log_in(): void
    {
        $this->get(route('calendar'))->assertRedirect(route('login'));
    }
}
