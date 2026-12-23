<?php

namespace Tests\Feature\Core;

use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Post;
use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\Section;
use App\Models\Submission;
use App\Models\User;
use Closure;
use Illuminate\Database\QueryException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ConstraintsTest extends TestCase
{
    use RefreshDatabase;

    public function test_an_activity_cannot_sit_in_another_courses_section(): void
    {
        $activity = Activity::factory()->create();
        $foreign = Section::factory()->create();

        $this->expectException(QueryException::class);
        $activity->update(['section_id' => $foreign->id]);
    }

    public function test_a_submission_cannot_be_made_against_a_quiz(): void
    {
        $quiz = Activity::factory()->quiz()->create();

        $this->expectException(QueryException::class);
        Submission::factory()->create(['activity_id' => $quiz->id]);
    }

    public function test_an_attempt_cannot_be_made_against_an_assignment(): void
    {
        $assignment = Activity::factory()->assignment()->create();

        $this->expectException(QueryException::class);
        QuizAttempt::factory()->create(['activity_id' => $assignment->id]);
    }

    /** @return array<string, array{Closure}> */
    public static function duplicates(): array
    {
        $copy = fn (string $model, array $keys) => [function () use ($model, $keys) {
            $first = $model::factory()->create();

            return fn () => $model::factory()->create($first->only($keys));
        }];

        return [
            'course code' => $copy(Course::class, ['code']),
            'enrolment' => $copy(Enrolment::class, ['course_id', 'user_id']),
            'submission number' => $copy(Submission::class, ['activity_id', 'user_id', 'number']),
            'attempt number' => $copy(QuizAttempt::class, ['activity_id', 'user_id', 'number']),
            'answer to one question' => $copy(QuizAnswer::class, ['quiz_attempt_id', 'question_id']),
            'grade' => $copy(Grade::class, ['grade_item_id', 'user_id']),
            'completion' => $copy(ActivityCompletion::class, ['activity_id', 'user_id']),
            'grade item for one activity' => [function () {
                $activity = Activity::factory()->quiz()->create();

                return fn () => GradeItem::factory()->create(['activity_id' => $activity->id]);
            }],
            'email in another case' => [function () {
                User::factory()->create(['email' => 'pat@example.com']);

                return fn () => User::factory()->create(['email' => ' Pat@Example.com']);
            }],
        ];
    }

    #[DataProvider('duplicates')]
    public function test_duplicates_are_refused(Closure $arrange): void
    {
        $duplicate = $arrange();

        $this->expectException(UniqueConstraintViolationException::class);
        $duplicate();
    }

    public function test_a_deleted_courses_code_stays_reserved(): void
    {
        $course = Course::factory()->create();
        $course->delete();

        $this->expectException(UniqueConstraintViolationException::class);
        Course::factory()->create(['code' => $course->code]);
    }

    public function test_every_parent_with_records_refuses_a_hard_delete(): void
    {
        $answer = QuizAnswer::factory()->create();
        $attempt = $answer->attempt;
        $submission = Submission::factory()->create();
        $reply = Post::factory()->create();
        Post::factory()->create(['discussion_id' => $reply->discussion_id, 'parent_id' => $reply->id]);
        $grade = Grade::factory()->create();
        $enrolment = Enrolment::factory()->create();

        $parents = [
            $attempt->user, $attempt->activity->course->category, $attempt->activity->course, $attempt->activity->section,
            $attempt->activity, $attempt->activity->quiz, $answer->bankQuestion, $answer->bankQuestion->category, $attempt,
            $submission->user, $submission->activity, $submission->activity->assignment,
            $reply->user, $reply, $reply->discussion, $reply->discussion->activity->forum,
            $grade->user, $grade->gradeItem,
            $enrolment->user, $enrolment->course,
        ];

        foreach ($parents as $parent) {
            try {
                // A savepoint, so a refusal does not poison the test's own transaction.
                DB::transaction(fn () => $parent->forceDelete());
                $this->fail($parent::class.' was deleted');
            } catch (QueryException) {
                $this->assertDatabaseHas($parent, [$parent->getKeyName() => $parent->getKey()]);
            }
        }
    }

    public function test_every_foreign_key_restricts_deletes_and_has_an_index(): void
    {
        $checked = 0;

        foreach (Schema::getTableListing(schemaQualified: false) as $table) {
            $firstColumns = array_map(fn (array $index) => $index['columns'][0], Schema::getIndexes($table));

            foreach (Schema::getForeignKeys($table) as $key) {
                $name = $table.'.'.implode('+', $key['columns']);
                $this->assertSame('restrict', $key['on_delete'], $name);
                $this->assertContains($key['columns'][0], $firstColumns, $name.' has no index');
                $checked++;
            }
        }

        $this->assertGreaterThan(30, $checked);
    }

    public function test_an_answer_keeps_its_snapshot_when_the_question_is_edited_and_deleted(): void
    {
        $answer = QuizAnswer::factory()->create();
        $before = $answer->fresh()->only('question', 'answer_key', 'max_points');

        $question = $answer->bankQuestion;
        $question->latestVersion->update([
            'type' => 'essay', 'text' => 'Changed', 'content' => null, 'answer_key' => null, 'default_mark' => 9,
        ]);
        $question->delete();

        $this->assertSame($before, $answer->fresh()->only('question', 'answer_key', 'max_points'));
        $this->assertSame('Mercury orbits nearest to the Sun.', $before['answer_key']['explanation']);
        $this->assertTrue($answer->fresh()->bankQuestion->trashed());
        $this->assertSame(0, Question::count());
    }
}
