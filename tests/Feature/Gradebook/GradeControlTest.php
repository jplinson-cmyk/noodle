<?php

namespace Tests\Feature\Gradebook;

use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use App\Notifications\Grades\MarkReleased;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

/** Overriding, locking, hiding and the order of the gradebook. */
class GradeControlTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $student;

    private GradeItem $quiz;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
        $this->quiz = Activity::factory()->for($this->course)->quiz()->create()->gradeItem;
    }

    public function test_an_override_holds_until_it_is_cleared_and_then_the_activity_mark_returns(): void
    {
        $assignment = Activity::factory()->for($this->course)->assignment()->create()->gradeItem;
        GradeBook::record($assignment, $this->student, 60, null, $this->teacher);
        GradeBook::record($assignment, $this->student, 90, null, $this->teacher, 'gradebook');
        $this->assertTrue(Grade::sole()->overridden);

        try {
            GradeBook::record($assignment, $this->student, 70, null, $this->teacher);
            $this->fail('The activity changed an overridden grade.');
        } catch (ValidationException) {
            $this->assertEquals(90, Grade::sole()->points);
        }

        GradeBook::record($assignment, $this->student, null, null, $this->teacher, 'gradebook');
        $this->assertEquals(60, Grade::sole()->points);
        $this->assertFalse(Grade::sole()->overridden);
    }

    public function test_an_automatic_mark_replaces_a_bulk_zero_but_not_a_typed_mark(): void
    {
        GradeBook::fillZeros($this->quiz, $this->teacher);
        $this->assertSame('0.00', Grade::sole()->points);
        GradeBook::record($this->quiz, $this->student, 75);
        $this->assertEquals(75, Grade::sole()->points);

        GradeBook::record($this->quiz, $this->student, 40, null, $this->teacher, 'gradebook');
        GradeBook::record($this->quiz, $this->student, 100);
        $this->assertEquals(40, Grade::sole()->points);
    }

    public function test_feedback_typed_in_the_gradebook_does_not_take_over_the_activity_mark(): void
    {
        $assignment = Activity::factory()->for($this->course)->assignment()->create()->gradeItem;
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        GradeBook::record($assignment, $this->student, 60, null, $this->teacher);

        GradeBook::record($assignment, $this->student, 60, 'Well argued', $assistant, 'gradebook');
        $grade = $assignment->grades()->sole();
        $this->assertSame(['60.00', 'Well argued', false, $this->teacher->id], [$grade->points, $grade->feedback, $grade->overridden, $grade->graded_by]);
        GradeBook::record($assignment, $this->student, 70, null, $this->teacher);
        $this->assertEquals(70, $grade->fresh()->points);

        // An automatic mark stays automatic, and a real override stays an override.
        GradeBook::record($this->quiz, $this->student, 50);
        GradeBook::record($this->quiz, $this->student, 50, 'Nice', $this->teacher, 'import');
        GradeBook::record($this->quiz, $this->student, 80);
        $this->assertSame(['80.00', 'Nice'], array_values($this->quiz->grades()->sole()->only('points', 'feedback')));

        GradeBook::record($this->quiz, $this->student, 90, null, $this->teacher, 'gradebook');
        GradeBook::record($this->quiz, $this->student, 90, 'Oral part added', $assistant, 'gradebook');
        $this->assertTrue($this->quiz->grades()->sole()->overridden);
        $this->assertSame($this->teacher->id, $this->quiz->grades()->sole()->graded_by);
    }

    public function test_nobody_is_told_about_a_zero_given_in_bulk_until_a_real_mark_replaces_it(): void
    {
        GradeBook::fillZeros($this->quiz, $this->teacher);
        GradeBook::hide($this->quiz);
        GradeBook::hide($this->quiz->fresh(), false);
        Notification::assertNothingSent();

        GradeBook::record($this->quiz->fresh(), $this->student, 0);
        Notification::assertSentToTimes($this->student, MarkReleased::class, 1);
    }

    public function test_nobody_changes_a_locked_grade_and_the_quiz_catches_up_after_unlocking(): void
    {
        GradeBook::record($this->quiz, $this->student, 50);
        GradeBook::lock($this->quiz);

        GradeBook::record($this->quiz->fresh(), $this->student, 80);
        $this->assertEquals(50, Grade::sole()->points);
        $this->assertThrows(fn () => GradeBook::record($this->quiz->fresh(), $this->student, 90, null, $this->teacher, 'gradebook'), ValidationException::class);

        GradeBook::lock($this->quiz->fresh(), false);
        $this->assertEquals(80, Grade::sole()->points);

        // One student's grade, and a date in the past, lock as well.
        GradeBook::lock(Grade::sole());
        GradeBook::record($this->quiz->fresh(), $this->student, 10);
        $this->assertEquals(80, Grade::sole()->points);
        GradeBook::updateItem($this->quiz->fresh(), ['lock_after' => now()->subMinute()]);
        $this->assertTrue($this->quiz->fresh()->isLocked());
    }

    public function test_one_hidden_grade_leaves_the_students_pages_and_total(): void
    {
        $item = GradeItem::factory()->for($this->course)->create(['title' => 'Oral test']);
        GradeBook::record($item, $this->student, 12.34, 'Secret note', $this->teacher);
        GradeBook::hide(Grade::sole());

        $this->actingAs($this->student)->get(route('grades.mine', $this->course))->assertOk()->assertDontSee(['Oral test', '12.34', 'Secret note']);
        $this->assertNull(GradeBook::total($this->course, $this->student, true)['percent']);
        $this->assertFalse((new MarkReleased($item))->shouldSend($this->student));
        $this->assertFalse($this->student->can('view', Grade::sole()));
        $this->assertTrue($this->teacher->can('view', Grade::sole()));
    }

    public function test_hidden_until_releases_on_time_and_tells_students(): void
    {
        $item = GradeItem::factory()->for($this->course)->create();
        GradeBook::updateItem($item, ['hidden_until' => now()->addHour()]);
        GradeBook::record($item->fresh(), $this->student, 50, null, $this->teacher);

        GradeBook::releaseDue();
        $this->assertFalse($item->fresh()->is_visible);
        Notification::assertNothingSent();

        $this->travel(2)->hours();
        GradeBook::releaseDue();
        $this->assertTrue($item->fresh()->is_visible);
        Notification::assertSentTo($this->student, MarkReleased::class);
    }

    public function test_categories_move_nest_and_give_back_what_is_inside(): void
    {
        $item = GradeItem::factory()->for($this->course)->create();
        $outer = GradeBook::saveCategory($this->course, ['name' => 'Outer']);
        $inner = GradeBook::saveCategory($this->course, ['name' => 'Inner', 'parent_id' => $outer->id]);
        GradeBook::move($item, $inner->id);

        $this->assertThrows(fn () => GradeBook::move($outer->fresh(), $inner->id), ValidationException::class);

        $foreign = GradeBook::saveCategory(Course::factory()->create(), ['name' => 'Elsewhere']);
        $this->assertThrows(fn () => GradeBook::move($item->fresh(), $foreign->id), ValidationException::class);

        GradeBook::hide($outer->fresh());
        $this->assertFalse($item->fresh()->is_visible);
        $this->assertTrue($this->quiz->fresh()->is_visible);

        GradeBook::deleteCategory($inner);
        $this->assertSame($outer->id, $item->fresh()->category_id);
        GradeBook::deleteCategory($outer->fresh());
        $this->assertNull($item->fresh()->category_id);

        GradeBook::move($item->fresh(), null, 0);
        $this->assertSame([$item->id, $this->quiz->id], GradeBook::items([$this->course->id])->pluck('id')->all());
    }

    public function test_a_hidden_or_locked_category_passes_that_on_to_what_is_added_later(): void
    {
        $draft = GradeItem::factory()->for($this->course)->hidden()->create();
        $until = now()->addDay()->startOfSecond();
        $category = GradeBook::saveCategory($this->course, ['name' => 'Homework']);
        GradeBook::move($draft, $category->id);
        GradeBook::saveCategory($this->course, ['hidden_until' => $until, 'locked' => true], $category->fresh());
        $this->assertSame([false, true], array_values($category->fresh()->only('is_visible', 'locked')));

        $inside = GradeBook::saveCategory($this->course, ['name' => 'Week one', 'parent_id' => $category->id]);
        $added = GradeBook::addManualItem($this->course, ['title' => 'Essay', 'category_id' => $inside->id])->fresh();
        GradeBook::move($this->quiz, $category->id);

        foreach ([$added, $this->quiz->fresh()] as $item) {
            $this->assertFalse($item->is_visible);
            $this->assertTrue($item->locked);
            $this->assertEquals($until, $item->hidden_until);
        }

        // On the day, what was hidden without a date stays hidden.
        $this->travel(2)->days();
        GradeBook::releaseDue();
        $this->assertTrue($category->fresh()->is_visible);
        $this->assertTrue($added->fresh()->is_visible);
        $this->assertFalse($draft->fresh()->is_visible);
        $this->assertTrue($draft->fresh()->locked);

        // Releasing one item opens the categories around it, and unlocking works for everything inside.
        GradeBook::hide($category->fresh());
        GradeBook::hide($added->fresh(), false);
        $this->assertTrue($inside->fresh()->is_visible);
        $this->assertTrue($category->fresh()->is_visible);
        GradeBook::lock($category->fresh(), false);
        $this->assertFalse($added->fresh()->isLocked() || $inside->fresh()->locked || $category->fresh()->locked);
    }

    public function test_one_students_grade_can_be_hidden_until_a_date(): void
    {
        GradeBook::record($this->quiz, $this->student, 50);
        GradeBook::flag($this->quiz, $this->student, ['hidden_until' => now()->addHour()]);
        $this->assertTrue(Grade::sole()->is_hidden);
        GradeBook::releaseDue();
        $this->assertTrue(Grade::sole()->is_hidden);

        $this->travel(2)->hours();
        GradeBook::releaseDue();
        $this->assertSame([false, null], array_values(Grade::sole()->only('is_hidden', 'hidden_until')));
    }

    public function test_a_course_can_keep_totals_from_students_while_a_grade_is_hidden(): void
    {
        $item = GradeItem::factory()->for($this->course)->hidden()->create();
        GradeBook::record($this->quiz, $this->student, 73);
        $page = fn () => $this->actingAs($this->student->fresh())->get(route('grades.mine', $this->course))->assertOk();
        $overview = fn () => $this->get(route('grades.overview'))->assertOk();
        $page()->assertSeeInOrder(['Course total', '73.00%']);

        GradeBook::saveCategory($this->course, ['hides_partial_total' => true], GradeBook::tree($this->course)->root);
        $this->assertSame(1, substr_count($page()->getContent(), '73.00%')); // Only the quiz itself.
        $overview()->assertDontSee('73.00%');

        GradeBook::hide($item, false);
        $page()->assertSeeInOrder(['Course total', '73.00%']);
        $overview()->assertSee('73.00%');
    }

    public function test_a_switched_off_gradebook_is_closed_to_students(): void
    {
        $this->course->update(['show_grades' => false]);

        $this->actingAs($this->student)->get(route('grades.mine', $this->course))->assertForbidden();
        $this->assertSame(route('activities.show', $this->quiz->activity_id), (new MarkReleased($this->quiz->fresh()))->toArray($this->student)['url']);
        $this->actingAs($this->teacher)->get(route('grades.course', $this->course))->assertOk();
    }
}
