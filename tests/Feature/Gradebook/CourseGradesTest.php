<?php

namespace Tests\Feature\Gradebook;

use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Livewire\Grades\CourseGrades;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Support\EditMode;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class CourseGradesTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $assistant;

    private User $student;

    private GradeItem $item;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        EditMode::put(true); // Marks are typed in edit mode.
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(['name' => 'Tess Teacher']);
        $this->assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create(['name' => 'Amina Student']);
        $this->item = GradeItem::factory()->for($this->course)->create(['title' => 'Paper exam']);
    }

    #[DataProvider('access')]
    public function test_who_can_open_the_gradebook(string $who, int $status): void
    {
        $user = match ($who) {
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'teacher' => $this->teacher,
            'assistant' => $this->assistant,
            'student' => $this->student,
            'former teacher' => Enrolment::factory()->for($this->course)->teacher()->ended()->create()->user,
            'teacher of another course' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create(),
        };

        $this->actingAs($user)->get(route('grades.course', $this->course))->assertStatus($status);
    }

    public static function access(): array
    {
        return [
            ['admin', 200], ['manager', 200], ['teacher', 200], ['assistant', 200],
            ['student', 403], ['former teacher', 404], ['teacher of another course', 404],
        ];
    }

    public function test_signed_out_visitors_are_sent_to_sign_in(): void
    {
        $this->get(route('grades.course', $this->course))->assertRedirect(route('login'));
    }

    public function test_the_table_has_a_row_per_active_student_and_a_column_per_item(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz']);
        $deleted = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Deleted quiz']);
        $deleted->delete();
        $left = Enrolment::factory()->for($this->course)->ended()->create();
        GradeBook::updateItem($quiz->gradeItem, ['is_visible' => false]);
        GradeBook::record($this->item, $this->student, 64.5, null, $this->teacher);

        $this->grid()
            ->assertSee(['Amina Student', 'Paper exam', 'Week one quiz', 'Not released', 'By Tess Teacher', '64.50%', '50.00% marked'])
            ->assertDontSee(['Deleted quiz', $left->user->email]);

        $left->update(['ended_at' => null]);
        $this->grid()->assertSee($left->user->email);
    }

    public function test_teachers_and_assistants_type_marks_into_cells(): void
    {
        $this->grid()->call('saveMark', $this->item->id, $this->student->id, ' 72.5 ')
            ->assertSet('status', 'Saved 72.5: Amina Student, Paper exam.');
        $this->assertEquals(72.5, Grade::sole()->points);
        $this->assertSame($this->teacher->id, Grade::sole()->graded_by);

        $this->grid($this->assistant)->call('saveMark', $this->item->id, $this->student->id, '0');
        $this->assertSame('0.00', Grade::sole()->points);
        $this->assertSame($this->assistant->id, Grade::sole()->graded_by);

        $this->grid()->call('saveMark', $this->item->id, $this->student->id, '')
            ->assertSet('status', 'Mark cleared: Amina Student, Paper exam.');
        $this->assertNull(Grade::sole()->points);
    }

    #[DataProvider('badMarks')]
    public function test_a_refused_mark_says_so_in_its_cell_and_keeps_the_old_one(string $value): void
    {
        GradeBook::record($this->item, $this->student, 40, null, $this->teacher);
        $second = User::factory()->enrolledIn($this->course)->create();

        $grid = $this->grid()->call('saveMark', $this->item->id, $this->student->id, $value)
            ->assertSee('Enter a mark from 0 to 100, with up to 2 decimals.')
            ->assertSeeHtml('aria-describedby="error-'.$this->item->id.'-'.$this->student->id.'"');
        $this->assertEquals(40, $this->student->grades()->sole()->points);

        // Saving the next cell must not hide the message.
        $grid->call('saveMark', $this->item->id, $second->id, '10')->assertSee('Enter a mark from 0 to 100');
        $grid->call('saveMark', $this->item->id, $this->student->id, '41')->assertDontSee('Enter a mark from 0 to 100');
    }

    public static function badMarks(): array
    {
        return [['100.01'], ['-1'], ['1.234'], ['ten'], ['1e1'], ['INF'], ['7,5']];
    }

    public function test_ids_from_another_course_are_not_found(): void
    {
        $foreignItem = GradeItem::factory()->create();
        $foreignStudent = User::factory()->enrolledIn($foreignItem->course)->create();
        $left = Enrolment::factory()->for($this->course)->ended()->create()->user;

        foreach ([
            ['saveMark', $foreignItem->id, $this->student->id, '5'],
            ['saveMark', $this->item->id, $foreignStudent->id, '5'],
            ['saveMark', $this->item->id, $left->id, '5'],
            ['saveMark', $this->item->id, $this->teacher->id, '5'],
            ['openMark', $foreignItem->id, $foreignStudent->id],
            ['fillZeros', $foreignItem->id],
            ['editItem', $foreignItem->id],
            ['setReleased', $foreignItem->id, false],
            ['deleteItem', $foreignItem->id],
        ] as $call) {
            $this->assertRefused(fn () => $this->grid()->call(...$call), $call[0]);
        }

        $this->assertSame(0, Grade::count());
        $this->assertTrue($foreignItem->fresh()->is_visible);
        $this->assertNotSoftDeleted($foreignItem);
    }

    public function test_students_and_outsiders_cannot_call_any_action(): void
    {
        foreach ([$this->student, User::factory()->create()] as $user) {
            foreach ([
                ['saveMark', $this->item->id, $this->student->id, '100'],
                ['openMark', $this->item->id, $this->student->id],
                ['fillZeros', $this->item->id],
                ['newItem'],
                ['editItem', $this->item->id],
                ['saveItem'],
                ['setReleased', $this->item->id, false],
                ['deleteItem', $this->item->id],
            ] as $call) {
                $grid = $this->grid(); // Opened by the teacher, then replayed by someone else.
                $this->actingAs($user->fresh());
                $this->assertRefused(fn () => $grid->call(...$call), $call[0]);
            }
        }

        $this->assertSame(0, Grade::count());
        $this->assertTrue($this->item->fresh()->is_visible);
    }

    public function test_nobody_marks_themselves_from_the_table(): void
    {
        $manager = User::factory()->manager()->enrolledIn($this->course)->create();

        $this->assertRefused(fn () => $this->grid($manager)->call('saveMark', $this->item->id, $manager->id, '100'));
        $this->grid($manager)->assertSee('You cannot mark yourself')->call('fillZeros', $this->item->id);

        $this->assertSame(0, $manager->grades()->count());
        $this->assertSame(1, $this->student->grades()->count());
    }

    public function test_assistants_cannot_change_release_or_delete_items(): void
    {
        foreach ([['newItem'], ['editItem', $this->item->id], ['saveItem'], ['setReleased', $this->item->id, false], ['deleteItem', $this->item->id]] as $call) {
            $this->grid($this->assistant)->call(...$call)->assertForbidden();
        }

        $this->grid($this->assistant)->assertDontSee(['Add grade item', 'Edit grade item', 'Hide marks from students']);
        $this->assertSame(1, GradeItem::count());
    }

    public function test_a_teacher_adds_edits_and_deletes_a_manual_item(): void
    {
        $this->grid()->call('newItem')
            ->set(['title' => 'Oral test', 'max_points' => '20', 'pass_points' => '', 'weight' => '2.5', 'is_visible' => false])
            ->call('saveItem')->assertHasNoErrors();

        $oral = GradeItem::where('title', 'Oral test')->sole();
        $this->assertSame([20.0, 2.5, null, false], [(float) $oral->max_points, (float) $oral->weight, $oral->pass_points, $oral->is_visible]);
        $this->assertSame($this->course->id, $oral->course_id);
        $this->assertGreaterThan($this->item->position, $oral->position);

        $this->grid()->call('editItem', $oral->id)->assertSet('max_points', '20')
            ->set(['title' => 'Speaking test', 'pass_points' => '10'])->call('saveItem')->assertHasNoErrors();
        $this->assertSame('Speaking test', $oral->fresh()->title);
        $this->assertEquals(10, $oral->fresh()->pass_points);

        $this->grid()->call('deleteItem', $oral->id)->assertDontSee('Speaking test');
        $this->assertSoftDeleted($oral);
    }

    public function test_item_settings_are_checked(): void
    {
        GradeBook::record($this->item, $this->student, 60, null, $this->teacher);

        $this->grid()->call('newItem')
            ->set(['title' => ' ', 'max_points' => '0', 'pass_points' => '-1', 'weight' => '-1'])->call('saveItem')
            ->assertHasErrors(['title', 'max_points', 'pass_points', 'weight']);
        $this->grid()->call('newItem')
            ->set(['title' => 'Test', 'max_points' => '10', 'pass_points' => '11'])->call('saveItem')
            ->assertHasErrors('pass_points');
        $this->grid()->call('editItem', $this->item->id)->set('max_points', '59')->call('saveItem')
            ->assertHasErrors('max_points');

        $this->assertSame(1, GradeItem::count());
        $this->assertEquals(100, $this->item->fresh()->max_points);
    }

    public function test_the_item_of_an_activity_keeps_the_activity_title_and_cannot_be_deleted(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz']);

        $this->grid()->call('editItem', $quiz->gradeItem->id)
            ->set(['title' => 'Renamed', 'weight' => '3'])->call('saveItem')->assertHasNoErrors();
        $this->assertSame('Week one quiz', $quiz->gradeItem->fresh()->displayTitle());
        $this->assertEquals(3, $quiz->gradeItem->fresh()->weight);

        $this->assertRefused(fn () => $this->grid()->call('deleteItem', $quiz->gradeItem->id));
        $this->assertNotSoftDeleted($quiz->gradeItem);
    }

    public function test_a_teacher_hides_and_releases_marks(): void
    {
        $this->grid()->call('setReleased', $this->item->id, false)->assertSee('Not released');
        $this->assertFalse($this->item->fresh()->is_visible);

        $this->grid()->call('setReleased', $this->item->id, true)->assertDontSee('Not released');
        $this->assertTrue($this->item->fresh()->is_visible);
    }

    public function test_give_zero_updates_the_table(): void
    {
        $this->grid()->call('fillZeros', $this->item->id)->assertDispatched('marks-changed')->assertSee('0.00%');

        $this->assertSame('0.00', Grade::sole()->points);
        $this->assertSame($this->teacher->id, Grade::sole()->graded_by);
    }

    public function test_details_show_who_set_the_mark_and_save_feedback(): void
    {
        GradeBook::record($this->item, $this->student, 40, 'First note', $this->teacher);

        $this->grid($this->assistant)->call('openMark', $this->item->id, $this->student->id)
            ->assertSet('points', '40')->assertSet('feedback', 'First note')
            ->assertSee('Mark set by Tess Teacher')
            ->set(['points' => '101'])->call('saveDetails')->assertHasErrors('points')
            ->set(['points' => '45', 'feedback' => 'Better'])->call('saveDetails')->assertHasNoErrors();

        $this->assertEquals(45, Grade::sole()->points);
        $this->assertSame('Better', Grade::sole()->feedback);
        $this->assertSame($this->assistant->id, Grade::sole()->graded_by);
    }

    public function test_feedback_in_the_details_leaves_the_activity_in_charge_and_a_grade_can_be_hidden_until_a_date(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create()->gradeItem;
        GradeBook::record($quiz, $this->student, 50);

        $this->grid()->call('openMark', $quiz->id, $this->student->id)
            ->set(['feedback' => 'Nice work', 'hide_grade' => true, 'hide_until' => '2099-01-02T10:00'])->call('saveDetails')->assertHasNoErrors()
            ->assertDontSee('Overridden')
            ->call('openMark', $quiz->id, $this->student->id)->assertSet('hide_until', '2099-01-02T10:00');
        GradeBook::record($quiz, $this->student, 65);

        $grade = $quiz->grades()->sole();
        $this->assertSame(['65.00', 'Nice work', true], [$grade->points, $grade->feedback, $grade->is_hidden]);
    }

    public function test_totals_have_an_average_over_everyone_not_only_this_page(): void
    {
        $homework = GradeBook::saveCategory($this->course, ['name' => 'Homework']);
        GradeBook::move($this->item, $homework->id);
        $second = User::factory()->enrolledIn($this->course)->create();
        User::factory()->enrolledIn($this->course)->create(); // Without a mark, so not in any average.
        GradeBook::record($this->item, $this->student, 40, null, $this->teacher);
        GradeBook::record($this->item, $second, 70, null, $this->teacher);

        $averages = $this->grid()->set('search', 'Amina')
            ->assertSeeInOrder(['Overall average', '55.00', '(2)', '55.00', '(2)', '55.00', '(2)', '55.00%'])->viewData('totalAverages');
        $this->assertSame([2, 2], [$averages[0]['marks'], $averages[$homework->id]['marks']]);
    }

    public function test_columns_stay_collapsed_for_this_person_until_they_are_opened(): void
    {
        $homework = GradeBook::saveCategory($this->course, ['name' => 'Homework']);
        GradeBook::move($this->item, $homework->id);
        $keys = fn ($grid) => array_keys($grid->viewData('columns'));
        $this->assertSame([$item = 'item-'.$this->item->id, 'total-'.$homework->id, 'total-0'], $keys($this->grid()));

        $grid = $this->grid()->call('collapse', $item, true)->call('collapse', 'total-0', true)->assertSee('Collapsed columns:');
        $this->assertSame(['total-'.$homework->id], $keys($grid));
        $this->assertSame(['total-'.$homework->id], $keys($this->grid()));
        $this->assertCount(3, $keys($this->grid($this->assistant)));

        $this->grid()->call('collapse', 'total-'.$homework->id, true)->assertOk(); // Nothing left but the names.
        $grid = $this->grid()->call('collapse', $item, false)->call('collapse', 'total-0', false)->call('collapse', 'total-'.$homework->id, false)->assertDontSee('Collapsed columns:');
        $this->assertCount(3, $keys($grid));
        $this->assertRefused(fn () => $this->grid()->call('collapse', "x' or 1", true));
    }

    public function test_the_table_sorts_by_first_and_last_name(): void
    {
        foreach (['Zoe Adams', 'Ben van Dyk', 'Cher'] as $name) {
            User::factory()->enrolledIn($this->course)->create(['name' => $name]);
        }

        $names = fn ($grid) => $grid->viewData('students')->pluck('name')->all();
        $this->assertSame(['Amina Student', 'Ben van Dyk', 'Cher', 'Zoe Adams'], $names($this->grid()));
        $grid = $this->grid()->call('sortBy', 'last');
        $this->assertSame(['Zoe Adams', 'Cher', 'Ben van Dyk', 'Amina Student'], $names($grid));
        $this->assertSame(['Amina Student', 'Ben van Dyk', 'Cher', 'Zoe Adams'], $names($grid->call('sortBy', 'last')));
    }

    public function test_the_open_cell_cannot_be_swapped_from_the_browser(): void
    {
        $grid = $this->grid()->call('openMark', $this->item->id, $this->student->id);

        $this->expectException(CannotUpdateLockedPropertyException::class);
        $grid->set('markStudentId', $this->teacher->id);
    }

    public function test_use_quiz_score_replaces_a_typed_mark(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $attempt = QuizAttempt::factory()->graded()->create(['activity_id' => $quiz->id, 'user_id' => $this->student->id]);
        QuizAnswer::factory()->create(['quiz_attempt_id' => $attempt->id, 'max_points' => 4, 'points' => 3]);
        GradeBook::record($quiz->gradeItem, $this->student, 10, null, $this->teacher);

        $this->grid()->call('openMark', $quiz->gradeItem->id, $this->student->id)
            ->assertSee('Use quiz score')->call('useQuizScore')->assertDispatched('marks-changed')->assertSee('Automatic');

        $this->assertEquals(75, Grade::sole()->points);
        $this->assertNull(Grade::sole()->graded_by);

        // Only quizzes have a score to go back to.
        $grid = $this->grid()->call('openMark', $this->item->id, $this->student->id);
        $this->assertRefused(fn () => $grid->call('useQuizScore'));
    }

    public function test_the_table_is_paged_and_its_queries_do_not_grow_with_the_class_or_its_items(): void
    {
        Activity::factory()->for($this->course)->quiz()->create();
        $count = function (): int {
            DB::enableQueryLog();
            DB::flushQueryLog();
            $this->actingAs($this->teacher->fresh())->get(route('grades.course', $this->course))->assertOk();

            return count(DB::getQueryLog());
        };

        $few = $count();
        User::factory()->count(30)->enrolledIn($this->course)->create()
            ->each(fn (User $student) => GradeBook::record($this->item, $student, 50, null, $this->teacher));

        $this->assertLessThanOrEqual($few + 2, $many = $count());
        $this->assertCount(25, $this->grid()->viewData('students'));

        GradeItem::factory()->count(5)->for($this->course)->create();
        Activity::factory()->count(5)->for($this->course)->quiz()->create();

        $this->assertSame($many, $count());
        $this->assertCount(12, $this->grid()->viewData('items'));
    }

    private function grid(?User $as = null)
    {
        return Livewire::actingAs(($as ?? $this->teacher)->fresh())->test(CourseGrades::class, ['course' => $this->course]);
    }

    /** 403, 404 or not found while looking the record up: never a success. */
    private function assertRefused(callable $call, string $what = ''): void
    {
        try {
            $status = (fn () => $this->lastState->getResponse()->status())->call($call());
        } catch (ModelNotFoundException) {
            $status = 404;
        }

        $this->assertContains($status, [403, 404], $what);
    }
}
