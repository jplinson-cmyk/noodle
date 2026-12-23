<?php

namespace Tests\Feature\Gradebook;

use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Notifications\Grades\MarkReleased;
use App\Quizzes\AttemptGrader;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class GradeBookTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    public function test_total_matches_the_worked_example(): void
    {
        $this->mark($this->item(['weight' => 40]), 72);
        $this->mark($this->item(['weight' => 20, 'max_points' => 10]), 9);
        $this->item(['weight' => 40]);

        $total = GradeBook::total($this->course, $this->student, false);

        $this->assertSame('78.00%', GradeBook::percent($total['percent']));
        $this->assertSame('60.00%', GradeBook::percent($total['marked_share']));
    }

    public function test_nothing_marked_gives_no_total_rather_than_zero(): void
    {
        $this->item();

        $this->assertSame(['percent' => null, 'marked_share' => 0.0], GradeBook::total($this->course, $this->student, false));
        $this->assertSame('–', GradeBook::percent(null));
    }

    public function test_a_mark_of_zero_counts_and_weight_zero_does_not(): void
    {
        $this->mark($this->item(), 0);
        $this->mark($this->item(['weight' => 0]), 100);

        $total = GradeBook::total($this->course, $this->student, false);

        $this->assertEquals(0, $total['percent']);
        $this->assertEquals(100, $total['marked_share']);
    }

    public function test_students_totals_leave_out_items_that_are_not_released(): void
    {
        $this->mark($this->item(), 80);
        $this->mark($this->item(['is_visible' => false]), 20);

        $this->assertEquals(80, GradeBook::total($this->course, $this->student, true)['percent']);
        $this->assertEquals(50, GradeBook::total($this->course, $this->student, false)['percent']);
    }

    public function test_items_of_deleted_activities_leave_every_total(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment()->create();
        $this->mark($activity->gradeItem, 10);
        $this->mark($this->item(), 90);
        $activity->delete();

        $this->assertEquals(90, GradeBook::total($this->course, $this->student, false)['percent']);
        $this->assertEquals(90, GradeBook::total($this->course, $this->student, true)['percent']);
    }

    public function test_an_item_is_created_once_and_assignment_marks_start_hidden(): void
    {
        $assignment = Activity::factory()->for($this->course)->create(['type' => 'assignment']);
        $quiz = Activity::factory()->for($this->course)->create(['type' => 'quiz']);

        $this->assertTrue(GradeBook::itemFor($assignment)->is(GradeBook::itemFor($assignment)));
        $this->assertFalse(GradeBook::itemFor($assignment)->fresh()->is_visible);
        $this->assertTrue(GradeBook::itemFor($quiz)->fresh()->is_visible);
        $this->assertSame(2, $this->course->gradeItems()->count());
    }

    public function test_recording_twice_keeps_one_row_and_logs_old_and_new_values(): void
    {
        $item = $this->item();
        $this->mark($item, 40);
        $this->mark($item, 55.5);

        $this->assertSame(1, Grade::count());
        $event = AuditEvent::where('name', 'grade.changed')->latest('id')->first();
        $this->assertEquals(40, $event->data['old']['points']);
        $this->assertEquals(55.5, $event->data['new']['points']);
        $this->assertSame($this->course->id, $event->course_id);
    }

    public function test_recording_the_same_mark_again_logs_and_tells_nothing(): void
    {
        $item = $this->item();
        $this->mark($item, 40);
        $this->mark($item, 40);

        $this->assertSame(1, AuditEvent::where('name', 'grade.changed')->count());
        Notification::assertSentToTimes($this->student, MarkReleased::class, 1);
    }

    #[DataProvider('refusedPoints')]
    public function test_marks_outside_the_range_are_refused(float $points): void
    {
        $this->expectException(ValidationException::class);

        $this->mark($this->item(['max_points' => 20]), $points);
    }

    public static function refusedPoints(): array
    {
        return ['above the maximum' => [20.01], 'below zero' => [-0.01], 'not a number' => [NAN], 'infinite' => [INF]];
    }

    public function test_nobody_marks_themselves(): void
    {
        $this->expectException(AuthorizationException::class);

        GradeBook::record($this->item(), $this->student, 100, null, $this->student);
    }

    public function test_an_automatic_mark_never_replaces_a_typed_one(): void
    {
        $item = $this->item();
        GradeBook::record($item, $this->student, 30);
        $this->mark($item, 60);
        GradeBook::record($item, $this->student, 90);

        $grade = Grade::sole();
        $this->assertEquals(60, $grade->points);
        $this->assertTrue($grade->marker->is($this->teacher));
    }

    public function test_feedback_is_kept_unless_it_is_given(): void
    {
        $item = $this->item();
        GradeBook::record($item, $this->student, 50, 'Good start.', $this->teacher);
        $this->mark($item, 60);
        $this->assertSame('Good start.', Grade::sole()->feedback);

        GradeBook::record($item, $this->student, 60, '', $this->teacher);
        $this->assertNull(Grade::sole()->feedback);
    }

    public function test_clearing_a_typed_quiz_mark_brings_the_quiz_score_back(): void
    {
        $quiz = $this->attemptedQuiz(3, 4);
        $this->assertEquals(75, Grade::sole()->points);

        $this->mark($quiz->gradeItem, 10);
        $this->mark($quiz->gradeItem, null);

        $grade = Grade::sole();
        $this->assertEquals(75, $grade->points);
        $this->assertNull($grade->graded_by);
    }

    public function test_a_new_maximum_scales_automatic_quiz_marks_and_leaves_typed_ones(): void
    {
        $quiz = $this->attemptedQuiz(3, 4);
        $other = User::factory()->enrolledIn($this->course)->create();
        GradeBook::record($quiz->gradeItem, $other, 5, null, $this->teacher);

        GradeBook::updateItem($quiz->gradeItem, ['max_points' => 20]);

        $this->assertEquals(15, $this->student->grades()->sole()->points);
        $this->assertEquals(5, $other->grades()->sole()->points);
    }

    public function test_the_maximum_cannot_go_below_a_mark_already_given(): void
    {
        $item = $this->item();
        $this->mark($item, 60);
        GradeBook::updateItem($item, ['max_points' => 60]);

        try {
            GradeBook::updateItem($item, ['max_points' => 59]);
            $this->fail('The lower maximum was accepted.');
        } catch (ValidationException $e) {
            $this->assertArrayHasKey('max_points', $e->errors());
        }

        $this->assertEquals(60, $item->fresh()->max_points);
    }

    public function test_the_pass_mark_cannot_exceed_the_maximum(): void
    {
        $this->expectException(ValidationException::class);

        GradeBook::updateItem($this->item(['max_points' => 10]), ['pass_points' => 11]);
    }

    public function test_only_a_released_mark_at_the_pass_mark_completes_the_activity(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment()->create(['completion_rule' => CompletionRule::Passed]);
        $item = GradeBook::updateItem($activity->gradeItem, ['pass_points' => 50, 'is_visible' => false]);

        $this->mark($item, 50);
        $this->assertSame(0, ActivityCompletion::count(), 'A hidden mark must not show through the completion tick.');

        $item = GradeBook::updateItem($item, ['is_visible' => true]);
        $this->assertSame(1, ActivityCompletion::count());

        $this->mark($item, 49.99);
        $this->assertSame(0, ActivityCompletion::count());

        $item = GradeBook::updateItem($item, ['pass_points' => 40]);
        $this->assertSame(1, ActivityCompletion::count());

        GradeBook::updateItem($item, ['is_visible' => false]);
        $this->assertSame(0, ActivityCompletion::count());
    }

    public function test_rechecking_completion_reads_no_marks_unless_passing_completes_the_activity(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment()->create(['completion_rule' => CompletionRule::Submitted]);
        $this->mark($activity->gradeItem, 50);
        $item = $activity->gradeItem->load('activity');

        $this->expectsDatabaseQueryCount(0);
        GradeBook::recheckCompletion($item);
    }

    public function test_a_student_is_told_when_a_mark_is_released_and_not_before(): void
    {
        $item = $this->item(['is_visible' => false]);
        $unmarked = User::factory()->enrolledIn($this->course)->create();
        $this->mark($item, 88);
        Notification::assertNothingSent();

        GradeBook::updateItem($item, ['is_visible' => true]);

        Notification::assertSentToTimes($this->student, MarkReleased::class, 1);
        Notification::assertNotSentTo($unmarked, MarkReleased::class);
    }

    public function test_nobody_is_told_about_a_hidden_activity_or_after_leaving(): void
    {
        $hidden = Activity::factory()->for($this->course)->quiz()->hidden()->create();
        $this->mark($hidden->gradeItem, 50);

        $gone = User::factory()->suspended()->enrolledIn($this->course)->create();
        $left = User::factory()->create();
        $this->course->enrolments()->create(['user_id' => $left->id, 'role' => CourseRole::Student, 'ended_at' => now()]);
        $item = $this->item();
        GradeBook::record($item, $gone, 50, null, $this->teacher);
        GradeBook::record($item, $left, 50, null, $this->teacher);

        Notification::assertNothingSent();
    }

    public function test_the_notice_never_contains_the_mark_or_feedback(): void
    {
        $item = $this->item(['title' => 'Paper exam']);
        GradeBook::record($item, $this->student, 87.25, 'Secret feedback', $this->teacher);

        Notification::assertSentTo($this->student, MarkReleased::class, function (MarkReleased $notice, array $channels) {
            $text = json_encode($notice->toArray($this->student)).$notice->toMail($this->student)->render();
            $this->assertStringContainsString('Paper exam', $text);
            $this->assertStringNotContainsString('87.25', $text);
            $this->assertStringNotContainsString('Secret feedback', $text);

            return $channels === ['database', 'mail'];
        });
    }

    public function test_the_profile_switch_stops_the_email_only(): void
    {
        $this->student->update(['email_notifications' => false]);
        $this->mark($this->item(), 50);

        Notification::assertSentTo($this->student, MarkReleased::class, fn ($notice, array $channels) => $channels === ['database']);
    }

    public function test_give_zero_touches_only_active_students_without_a_mark(): void
    {
        $item = $this->item();
        $this->mark($item, 70);
        $unmarked = User::factory()->enrolledIn($this->course)->create();
        $left = User::factory()->create();
        $this->course->enrolments()->create(['user_id' => $left->id, 'role' => CourseRole::Student, 'ended_at' => now()]);

        $this->assertSame(1, GradeBook::fillZeros($item, $this->teacher));

        $this->assertEquals(70, $this->student->grades()->sole()->points);
        $this->assertSame('0.00', $unmarked->grades()->sole()->points);
        $this->assertSame(0, $left->grades()->count());
        $this->assertSame(0, $this->teacher->grades()->count());
    }

    private function item(array $with = []): GradeItem
    {
        return GradeItem::factory()->for($this->course)->create($with);
    }

    private function mark(GradeItem $item, ?float $points): Grade
    {
        return GradeBook::record($item, $this->student, $points, null, $this->teacher);
    }

    /** A graded attempt by the student: $right of $of one-point questions correct. */
    private function attemptedQuiz(int $right, int $of): Activity
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $attempt = QuizAttempt::factory()->submitted()->create(['activity_id' => $quiz->id, 'user_id' => $this->student->id]);

        foreach (range(1, $of) as $number) {
            QuizAnswer::factory()->create([
                'quiz_attempt_id' => $attempt->id,
                'question' => ['type' => 'numeric', 'prompt' => 'How many?', 'options' => null],
                'answer_key' => ['value' => 1, 'tolerance' => 0],
                'response' => ['text' => $number <= $right ? '1' : '2'],
                'max_points' => 1,
            ]);
        }

        AttemptGrader::grade($attempt);

        return $quiz;
    }
}
