<?php

namespace Tests\Feature\Gradebook;

use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Livewire\Grades\MyGrades;
use App\Livewire\Grades\Overview;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\GradeItem;
use App\Models\QuizOverride;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

class StudentGradesTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    public function test_a_student_sees_their_released_marks_feedback_and_total(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz', 'due_at' => '2030-05-04 10:00']);
        $this->mark($quiz->gradeItem, 81.5, '**Well argued** <script>alert(1)</script>');
        $this->item('Paper exam');

        $this->actingAs($this->student)->get(route('grades.mine', $this->course))->assertOk()
            ->assertSee(['Week one quiz', '4 May 2030', '81.50', '0–100', '81.50%', '50.00% of the released work', 'Paper exam', 'Not marked yet'])
            ->assertSee('<strong>Well argued</strong>', false)
            ->assertDontSee('<script>alert(1)</script>', false);
    }

    public function test_the_report_shows_the_students_own_due_date(): void
    {
        $this->item('Paper exam');
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz', 'due_at' => '2030-05-04 10:00']);
        QuizOverride::create(['activity_id' => $quiz->id, 'user_id' => $this->student->id, 'due_at' => '2030-05-17 10:00']);

        $this->actingAs($this->student)->get(route('grades.mine', $this->course))->assertSee('17 May 2030')->assertDontSee('4 May 2030');
    }

    public function test_an_unreleased_mark_does_not_show_anywhere(): void
    {
        $assignment = Activity::factory()->for($this->course)->assignment()->create(['title' => 'First essay']);
        GradeBook::updateItem($assignment->gradeItem, ['is_visible' => false]);
        $this->mark($assignment->gradeItem->fresh(), 33.25, 'Hidden feedback');
        $this->mark($this->item('Paper exam'), 90);

        Livewire::actingAs($this->student)->test(MyGrades::class, ['course' => $this->course])
            ->assertSee(['Paper exam', '90.00%'])
            ->assertDontSee(['First essay', '33.25', 'Hidden feedback', '61.6']);
        Livewire::actingAs($this->student)->test(Overview::class)->assertSee('90.00%')->assertDontSee('61.6');
    }

    public function test_a_hidden_activity_is_left_out_unless_the_student_already_has_a_mark(): void
    {
        $secret = Activity::factory()->for($this->course)->quiz()->hidden()->create(['title' => 'Surprise quiz']);
        $marked = Activity::factory()->for($this->course)->quiz()->hidden()->create(['title' => 'Withdrawn quiz']);
        $this->mark($marked->gradeItem, 70);

        $this->actingAs($this->student)->get(route('grades.mine', $this->course))
            ->assertSee('Withdrawn quiz')
            ->assertDontSee('Surprise quiz')
            ->assertDontSee(route('activities.show', $marked), false)
            ->assertDontSee(route('activities.show', $secret), false);
    }

    public function test_a_student_never_sees_another_students_marks(): void
    {
        $other = User::factory()->enrolledIn($this->course)->create(['name' => 'Other Person']);
        $item = $this->item('Paper exam');
        GradeBook::record($item, $other, 12.34, 'For someone else', $this->teacher);

        $this->actingAs($this->student)->get(route('grades.mine', $this->course))
            ->assertSee('Not marked yet')
            ->assertDontSee(['Other Person', '12.34', 'For someone else']);
    }

    public function test_only_active_students_of_the_course_have_a_grades_page(): void
    {
        $left = Enrolment::factory()->for($this->course)->ended()->create()->user;
        $url = route('grades.mine', $this->course);

        $this->get($url)->assertRedirect(route('login'));
        $this->actingAs($this->teacher)->get($url)->assertForbidden();
        $this->actingAs($left)->get($url)->assertNotFound();
        $this->actingAs(User::factory()->create())->get($url)->assertNotFound();

        $this->course->update(['is_published' => false]);
        $this->actingAs($this->student)->get($url)->assertNotFound();
    }

    public function test_removal_takes_effect_on_an_already_open_page(): void
    {
        $page = Livewire::actingAs($this->student)->test(MyGrades::class, ['course' => $this->course]);
        $this->course->enrolments()->where('user_id', $this->student->id)->update(['ended_at' => now()]);
        $this->actingAs($this->student->fresh());

        $page->call('$refresh')->assertNotFound();
    }

    public function test_the_overview_lists_only_my_courses_with_the_right_links(): void
    {
        $this->mark($this->item('Paper exam'), 64);
        $foreign = Course::factory()->create(['title' => 'Somewhere else entirely']);

        $this->actingAs($this->student)->get(route('grades.overview'))->assertOk()
            ->assertSee([$this->course->title, '64.00%'])
            ->assertSee(route('grades.mine', $this->course), false)
            ->assertDontSee(route('grades.course', $this->course), false)
            ->assertDontSee($foreign->title);

        $this->actingAs($this->teacher)->get(route('grades.overview'))->assertOk()
            ->assertSee(route('grades.course', $this->course), false)
            ->assertDontSee('64.00%');

        $this->actingAs(User::factory()->create())->get(route('grades.overview'))->assertOk()->assertSee('No grades yet');
    }

    private function item(string $title): GradeItem
    {
        return GradeItem::factory()->for($this->course)->create(['title' => $title]);
    }

    private function mark(GradeItem $item, float $points, ?string $feedback = null): void
    {
        GradeBook::record($item, $this->student, $points, $feedback, $this->teacher);
    }
}
