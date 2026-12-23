<?php

namespace Tests\Feature\Postgres;

use App\Activities\ActivityTypes;
use App\Assignments\Submissions;
use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Enums\SubmissionStatus;
use App\Forums\Discussions;
use App\Forums\Ratings;
use App\Grades\GradeBook;
use App\Grades\ImportGrades;
use App\Groups\Groups;
use App\Lesson\Attempts as LessonAttempts;
use App\Lesson\Pages;
use App\Livewire\Admin\UserCreate;
use App\Messages\Conversations;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Choice;
use App\Models\ChoiceAnswer;
use App\Models\Conversation;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Group;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Models\Message;
use App\Models\Post;
use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\Submission;
use App\Models\User;
use App\Models\WikiPage;
use App\People\Accounts;
use App\Quizzes\Attempts;
use App\Quizzes\Authoring\RemarkQuestion;
use App\Quizzes\Reports\MarkAnswer;
use App\Resources\Answers;
use App\Wiki\WikiPages;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Queue;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\TestWith;

/** What two people do at the same moment must end as if one came after the other. */
class SameMomentTest extends SameMomentTestCase
{
    private Course $course;

    private User $teacher;

    private User $assistant;

    private User $student;

    private User $classmate;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->course = Course::factory()->create();
        $this->teacher = $this->member(CourseRole::Teacher);
        $this->assistant = $this->member(CourseRole::Assistant);
        $this->student = $this->member();
        $this->classmate = $this->member();
    }

    private function member(CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    private function again(User $user): User
    {
        return User::findOrFail($user->id);
    }

    /** @param  array<string, mixed>  $settings */
    private function activity(string $type, array $settings = []): Activity
    {
        $activity = Activity::factory()->for($this->course)->create(['type' => $type]);
        $kind = ActivityTypes::get($type);
        $kind->save($activity, $settings + $kind->defaults());

        return $activity->fresh();
    }

    private function points(Activity $activity, ?User $student = null): ?float
    {
        $points = Grade::whereRelation('gradeItem', 'activity_id', $activity->id)->where('user_id', ($student ?? $this->student)->id)->value('points');

        return $points === null ? null : (float) $points;
    }

    private function quiz(int $essays = 1): Activity
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        Question::factory()->count($essays)->essay()->inQuiz($quiz)->create();

        return $quiz->fresh();
    }

    public function test_two_people_marking_two_answers_of_one_attempt_finish_it_together(): void
    {
        $quiz = $this->quiz(2);
        $attempt = Attempts::start($quiz, $this->student);
        $attempt->answers->each(fn (QuizAnswer $answer) => Attempts::save($answer, ['text' => 'Because']));
        Attempts::submit($attempt);
        [$one, $two] = $attempt->answers()->pluck('id')->all();
        $max = (string) (float) $attempt->answers()->first()->max_points;

        $this->during(
            fn () => app(MarkAnswer::class)(QuizAnswer::findOrFail($one), $max, null, $this->teacher),
            'select * from "quiz_answers" where "quiz_answers"."quiz_attempt_id"',
            fn () => app(MarkAnswer::class)(QuizAnswer::findOrFail($two), $max, null, $this->again($this->assistant)),
        );

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertEquals(100, $this->points($quiz));
    }

    public function test_two_people_marking_two_essays_of_one_lesson_finish_it_together(): void
    {
        $lesson = $this->activity('lesson', ['custom_scoring' => true]);
        foreach (['First', 'Second'] as $title) {
            Pages::add($lesson->lesson, $lesson->lesson->pages()->get()->last(), ['type' => 'essay', 'title' => $title, 'body' => 'Why?', 'answers' => Pages::blank('essay')]);
        }
        $lesson = $lesson->fresh();
        $attempt = LessonAttempts::start($lesson, $this->student);
        foreach ($lesson->lesson->pages as $page) {
            LessonAttempts::look($attempt);
            LessonAttempts::answer($attempt, $page->id, 'Because');
        }
        $this->assertNotNull($attempt->fresh()->finished_at);
        [$one, $two] = LessonAnswer::whereNotNull('max_points')->orderBy('id')->pluck('id')->all();

        $this->during(
            fn () => LessonAttempts::markEssay(LessonAnswer::findOrFail($one), $this->teacher, 1, null),
            'select * from "lesson_answers" where "lesson_answers"."lesson_attempt_id"',
            fn () => LessonAttempts::markEssay(LessonAnswer::findOrFail($two), $this->again($this->teacher), 1, null),
        );

        $this->assertEquals(100, $attempt->fresh()->percent);
        $this->assertEquals(100, $this->points($lesson));
    }

    #[TestWith([1])]
    #[TestWith([2])]
    public function test_marking_two_attempts_of_one_quiz_at_once_counts_both(int $reading): void
    {
        $quiz = $this->quiz(1);
        $quiz->quiz->update(['max_attempts' => 2, 'grading_method' => 'average']);
        $quiz = $quiz->fresh();
        [$one, $two] = array_map(function () use ($quiz) {
            $attempt = Attempts::start($quiz, $this->student);
            Attempts::save($attempt->answers->first(), ['text' => 'Because']);
            Attempts::submit($attempt);

            return $attempt->answers()->value('id');
        }, [1, 2]);
        $max = (string) (float) QuizAnswer::findOrFail($one)->max_points;

        $this->during(
            fn () => app(MarkAnswer::class)(QuizAnswer::findOrFail($one), $max, null, $this->teacher),
            '"answers_sum_max_points"',
            fn () => app(MarkAnswer::class)(QuizAnswer::findOrFail($two), '0', null, $this->again($this->assistant)),
            $reading,
        );

        $this->assertEquals(50, $this->points($quiz));
    }

    #[TestWith([1])]
    #[TestWith([2])]
    public function test_marking_two_attempts_of_one_lesson_at_once_counts_both(int $reading): void
    {
        $lesson = $this->activity('lesson', ['custom_scoring' => true, 'allows_retakes' => true, 'retake_grading' => 'average']);
        Pages::add($lesson->lesson, $lesson->lesson->pages()->get()->last(), ['type' => 'essay', 'title' => 'First', 'body' => 'Why?', 'answers' => Pages::blank('essay')]);
        $lesson = $lesson->fresh();
        foreach ([1, 2] as $try) {
            $attempt = LessonAttempts::start($lesson, $this->student);
            foreach ($lesson->lesson->pages as $page) {
                LessonAttempts::look($attempt);
                LessonAttempts::answer($attempt, $page->id, 'Because');
            }
        }
        [$one, $two] = LessonAnswer::whereNotNull('max_points')->orderBy('id')->pluck('id')->all();

        $this->during(
            fn () => LessonAttempts::markEssay(LessonAnswer::findOrFail($one), $this->teacher, 1, null),
            'and "finished_at" is not null order by "number"',
            fn () => LessonAttempts::markEssay(LessonAnswer::findOrFail($two), $this->again($this->teacher), 0, null),
            $reading,
        );

        $this->assertEquals(50, $this->points($lesson));
    }

    public function test_two_ratings_at_once_both_count(): void
    {
        $forum = Activity::factory()->for($this->course)->forum(['rating_roles' => 'staff'])->create();
        $post = Discussions::start($forum, $this->student, 'Topic', 'x')->openingPost;
        GradeBook::itemFor($forum);

        $this->during(
            fn () => Ratings::rate(Post::findOrFail($post->id), $this->teacher, 40),
            'select "rating" from "post_ratings"',
            fn () => Ratings::rate(Post::findOrFail($post->id), $this->again($this->assistant), 80),
        );

        $this->assertEquals(60, $this->points($forum));
    }

    public function test_two_group_members_who_agree_at_once_both_count(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment(['team_submission' => true, 'team_all_submit' => true])->create();
        $team = Group::factory()->for($this->course)->create();
        Groups::add($team, [$this->student->id, $this->classmate->id]);
        $draft = Submissions::saveDraft($activity->fresh(), $this->again($this->student), 'Our text');

        $this->during(
            fn () => Submissions::submit(Submission::findOrFail($draft->id), $this->student),
            'from "group_members"',
            fn () => Submissions::submit(Submission::findOrFail($draft->id), $this->again($this->classmate)),
        );

        $this->assertSame(SubmissionStatus::Submitted, $draft->fresh()->status);
    }

    public function test_a_message_that_arrives_while_a_later_one_is_read_stays_unread(): void
    {
        $group = Group::factory()->for($this->course)->create(['messaging' => true]);
        Groups::add($group, [$this->student->id, $this->classmate->id, $this->teacher->id]);
        Conversations::listFor($this->again($this->student));
        $id = Conversation::where('group_id', $group->id)->value('id');
        Conversations::send(Conversation::findOrFail($id), $this->teacher, 'Hello');

        $seen = [];

        $this->during(
            fn () => Conversations::send(Conversation::findOrFail($id), $this->teacher, 'First'),
            'insert into "messages"',
            function () use ($id, &$seen) {
                Conversations::send(Conversation::findOrFail($id), $this->again($this->classmate), 'Second');
                $seen = Message::pluck('body')->all();
                Conversations::markRead(Conversation::findOrFail($id), $this->again($this->student));
            },
        );

        $this->assertSame(3 - count($seen), Conversations::unread($this->again($this->student))[$id] ?? 0);
    }

    #[TestWith(['"finished_at" is null'])]
    #[TestWith(['max("number")'])]
    #[TestWith(['insert into "lesson_attempts"'])]
    public function test_starting_a_lesson_twice_gives_one_attempt(string $after): void
    {
        $lesson = $this->activity('lesson');
        Pages::add($lesson->lesson, null, ['type' => 'content', 'title' => 'Start', 'body' => 'x', 'answers' => Pages::blank('content')]);

        $this->during(
            fn () => LessonAttempts::start($lesson->fresh(), $this->student),
            $after,
            fn () => LessonAttempts::start(Activity::findOrFail($lesson->id), $this->again($this->student)),
        );

        $this->assertSame(1, LessonAttempt::count());
    }

    #[TestWith(['"status" = ?'])]
    #[TestWith(['order by "number" asc'])]
    #[TestWith(['insert into "quiz_attempts"'])]
    #[TestWith(['insert into "quiz_answers"'])]
    public function test_starting_a_quiz_twice_gives_one_attempt(string $after): void
    {
        $quiz = $this->quiz();
        $ids = [];

        $this->during(
            function () use ($quiz, &$ids) {
                $ids[] = Attempts::start($quiz, $this->student)->id;
            },
            $after,
            function () use ($quiz, &$ids) {
                $ids[] = Attempts::start(Activity::findOrFail($quiz->id), $this->again($this->student))->id;
            },
        );

        $this->assertSame([1, 1], [QuizAttempt::count(), count(array_unique($ids))]);
        $this->assertSame(1, QuizAnswer::count());
    }

    public function test_submitting_while_the_time_runs_out_ends_the_attempt_once(): void
    {
        $quiz = $this->quiz();
        $attempt = Attempts::start($quiz, $this->student);
        Attempts::save($attempt->answers()->first(), ['text' => 'Because']);
        QuizAttempt::query()->update(['expires_at' => now()->subSecond()]);

        $this->assertTrue($this->during(
            fn () => Attempts::submit(QuizAttempt::findOrFail($attempt->id)),
            'update "quiz_attempts"',
            fn () => Attempts::expireOverdue(),
        ) || AuditEvent::where('name', 'attempt.submitted')->count() === 1);

        $this->assertSame(1, AuditEvent::where('name', 'like', 'attempt.%')->where('name', '!=', 'attempt.started')->count());
        $this->assertSame(AttemptStatus::Submitted, $attempt->fresh()->status);
    }

    public function test_an_answer_saved_while_the_attempt_is_submitted_is_marked_or_refused(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        Question::factory()->inQuiz($quiz)->create();
        $attempt = Attempts::start($quiz->fresh(), $this->student);

        $this->assertTrue($this->during(
            fn () => Attempts::save($attempt->answers()->first(), ['selected' => ['a1']]),
            'update "quiz_answers"',
            fn () => Attempts::submit(QuizAttempt::findOrFail($attempt->id)),
        ));

        $this->assertEquals(100, $this->points($quiz));
    }

    public function test_the_last_place_of_a_choice_goes_to_one_person(): void
    {
        $choice = Activity::factory()->for($this->course)->create(['type' => 'choice']);
        $option = Choice::factory()->offering(['Coast' => 1])->create(['activity_id' => $choice->id, 'limit_answers' => true])->options()->sole();
        $refused = 0;

        $this->assertTrue($this->during(
            fn () => Answers::save($choice->fresh(), $this->student, [$option->id]),
            'answers_count',
            function () use ($choice, $option, &$refused) {
                try {
                    Answers::save(Activity::findOrFail($choice->id), $this->again($this->classmate), [$option->id]);
                } catch (ValidationException) {
                    $refused++;
                }
            },
        ));

        $this->assertSame([1, 1], [ChoiceAnswer::count(), $refused]);
    }

    #[TestWith(['select * from "grades"', false])]
    #[TestWith(['insert into "grades"', true])]
    #[TestWith(['from "grades" where "grades"."id"', true])]
    public function test_two_markers_saving_one_mark_leave_the_last_one_and_both_in_the_history(string $after, bool $waits): void
    {
        $item = GradeBook::itemFor(Activity::factory()->for($this->course)->assignment()->create());

        $this->assertSame($waits, $this->during(
            fn () => GradeBook::record($item->fresh(), $this->student, 50, null, $this->teacher),
            $after,
            fn () => GradeBook::record($item->newQuery()->findOrFail($item->id), $this->again($this->student), 60, null, $this->again($this->assistant)),
        ));

        $this->assertEquals([$waits ? 60 : 50], Grade::pluck('points')->map(floatval(...))->all());
        $this->assertSame(2, AuditEvent::where('name', 'grade.changed')->count());
    }

    public function test_a_mark_typed_while_zeros_are_filled_in_is_kept(): void
    {
        $item = GradeBook::addManualItem($this->course, ['title' => 'Oral', 'max_points' => 100]);
        GradeBook::flag($item, $this->student, ['excluded' => true]);

        $this->during(
            fn () => GradeBook::fillZeros($item, $this->teacher),
            'not exists (select * from "grades"',
            fn () => GradeBook::record(GradeItem::findOrFail($item->id), $this->again($this->student), 60, null, $this->again($this->assistant)),
        );

        $this->assertEquals([60, 0], Grade::orderByDesc('points')->pluck('points')->map(floatval(...))->all());
    }

    public function test_two_first_versions_of_a_wiki_page_leave_one_page(): void
    {
        $wiki = $this->activity('wiki');
        $refused = false;

        $this->during(
            function () use ($wiki, &$refused) {
                try {
                    WikiPages::write($wiki, 'all', 'Home', 'Mine', $this->student, 0);
                } catch (ValidationException) {
                    $refused = true;
                }
            },
            'for update',
            fn () => WikiPages::write(Activity::findOrFail($wiki->id), 'all', 'home', 'Theirs', $this->again($this->classmate), 0),
        );

        $this->assertTrue($refused);
        $this->assertSame('Theirs', WikiPage::sole()->current->body);
    }

    public function test_two_administrators_adding_the_same_person_make_one_account(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        $this->during(
            fn () => Livewire::test(UserCreate::class)->set('name', 'Ann')->set('email', 'ann@example.test')->call('save')->assertHasErrors('email'),
            '"aggregate" from "users"',
            fn () => Accounts::invite('Ann', 'ann@example.test', SiteRole::Member),
        );

        $this->assertSame(1, User::where('email', 'ann@example.test')->count());
    }

    public function test_two_queue_workers_take_different_jobs_without_waiting(): void
    {
        config(['queue.connections.other' => ['connection' => 'second'] + config('queue.connections.database')]);
        $queue = Queue::connection('database');
        $queue->pushRaw('one');
        $queue->pushRaw('two');
        $taken = [];

        $this->assertFalse($this->during(
            function () use ($queue, &$taken) {
                $taken[] = $queue->pop()?->getRawBody();
            },
            'SKIP LOCKED',
            function () use (&$taken) {
                $taken[] = Queue::connection('other')->pop()?->getRawBody();
            },
        ));

        $this->assertEqualsCanonicalizing(['one', 'two'], $taken);
    }

    public function test_two_administrators_suspending_each_other_leave_one(): void
    {
        [$one, $two] = User::factory()->count(2)->admin()->create()->all();
        $refused = 0;

        $this->assertTrue($this->during(
            fn () => Accounts::suspend($two),
            'for update',
            function () use ($one, &$refused) {
                try {
                    Accounts::suspend($this->again($one));
                } catch (ValidationException) {
                    $refused++;
                }
            },
        ));

        $this->assertSame(1, $refused);
    }

    public function test_marking_in_the_gradebook_and_on_the_work_at_once_does_not_deadlock(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment()->create();
        $item = GradeBook::itemFor($activity);
        $work = Submission::factory()->submitted()->create(['activity_id' => $activity->id, 'user_id' => $this->student->id])->id;
        GradeBook::flag($item, $this->student, ['excluded' => true]);
        [$marker, $student] = [$this->assistant->id, $this->student->id];

        $this->assertSame([], $this->cross(
            fn () => GradeBook::record($item, $this->student, 50, null, $this->teacher),
            'from "grades" where "grades"."id"',
            static fn () => Submissions::mark(Submission::findOrFail($work), User::findOrFail($marker), 60, null),
            'update "submissions"',
        ));

        $this->assertSame(SubmissionStatus::Marked, Submission::findOrFail($work)->status);
        $this->assertContains((float) Grade::where('user_id', $student)->sole()->points, [50.0, 60.0]);
    }

    public function test_marking_an_answer_while_its_question_is_marked_again_does_not_deadlock(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $question = Question::factory()->inQuiz($quiz)->create();
        $attempt = Attempts::start($quiz->fresh(), $this->student);
        Attempts::submit($attempt);
        $question->versions()->first()->update(['answer_key' => ['correct' => ['a2']]]);
        [$answer, $marker] = [$attempt->answers()->sole()->id, $this->assistant->id];

        $this->assertSame([], $this->cross(
            fn () => app(RemarkQuestion::class)($question->fresh(), $quiz->fresh()),
            'update "quiz_answers"',
            static fn () => app(MarkAnswer::class)(QuizAnswer::findOrFail($answer), '1', null, User::findOrFail($marker)),
            'from "quiz_attempts" where "quiz_attempts"."id" = ? limit 1 for update',
        ));

        $this->assertEquals([1, $marker], array_values(QuizAnswer::findOrFail($answer)->only('points', 'marked_by')));
    }

    public function test_closing_a_gradebook_category_while_someone_marks_in_it_does_not_deadlock(): void
    {
        $category = GradeBook::saveCategory($this->course, ['name' => 'Tests']);
        $item = GradeBook::addManualItem($this->course, ['title' => 'Oral', 'max_points' => 100, 'category_id' => $category->id])->id;
        [$marker, $student] = [$this->assistant->id, $this->student->id];

        $this->assertSame([], $this->cross(
            fn () => GradeBook::saveCategory($this->course, ['is_visible' => false], $category),
            'update "courses"',
            static fn () => GradeBook::record(GradeItem::findOrFail($item), User::findOrFail($student), 60, null, User::findOrFail($marker)),
            'insert into "grades"',
        ));

        $this->assertFalse(GradeItem::findOrFail($item)->is_visible);
        $this->assertEquals(60, Grade::sole()->points);
    }

    public function test_two_imports_in_another_order_do_not_deadlock(): void
    {
        $item = GradeBook::addManualItem($this->course, ['title' => 'Oral', 'max_points' => 100]);
        $rows = [[$this->student->email, '50'], [$this->classmate->email, '60']];
        [$course, $marker, $map] = [$this->course->id, $this->assistant->id, ['email', "item-{$item->id}"]];

        $this->assertSame([], $this->cross(
            fn () => ImportGrades::run($this->course, $this->teacher, $rows, $map),
            'insert into "grades"',
            static fn () => ImportGrades::run(Course::findOrFail($course), User::findOrFail($marker), array_reverse($rows), $map),
            'insert into "grades"',
        ));

        $this->assertSame(2, Grade::whereNotNull('points')->count());
    }

    public function test_marking_work_during_an_import_does_not_deadlock(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment()->create();
        $item = GradeBook::itemFor($activity)->id;
        $work = Submission::factory()->submitted()->create(['activity_id' => $activity->id, 'user_id' => $this->student->id]);
        [$course, $marker, $rows] = [$this->course->id, $this->assistant->id, [[$this->student->email, '50']]];

        $this->assertSame([], $this->cross(
            fn () => Submissions::mark($work, $this->teacher, 60, null),
            'update "submissions"',
            static fn () => ImportGrades::run(Course::findOrFail($course), User::findOrFail($marker), $rows, ['email', "item-{$item}"]),
            'order by "id" asc for update',
        ));

        $this->assertContains((float) Grade::sole()->points, [50.0, 60.0]);
    }

    public function test_changing_a_quiz_maximum_during_an_import_does_not_deadlock(): void
    {
        $quiz = $this->quiz();
        // Only this student has a row for the import to lock. For the classmate it has to add one.
        Attempts::submit(Attempts::start($quiz, $this->student));
        app(MarkAnswer::class)(QuizAnswer::sole(), '1', null, $this->teacher);
        $item = GradeBook::itemFor($quiz);
        $rows = [[$this->student->email, '50'], [$this->classmate->email, '60']];
        [$course, $marker, $map] = [$this->course->id, $this->assistant->id, ['email', "item-{$item->id}"]];

        $this->assertSame([], $this->cross(
            fn () => GradeBook::updateItem($item, ['max_points' => 200]),
            'from "grade_items" where "grade_items"."id" = ? and "grade_items"."deleted_at" is null limit 1 for update',
            static fn () => ImportGrades::run(Course::findOrFail($course), User::findOrFail($marker), $rows, $map),
            'from "grades" where "grades"."id"',
        ));

        $this->assertEquals([50, 60], Grade::orderBy('points')->pluck('points')->map(floatval(...))->all());
    }
}
