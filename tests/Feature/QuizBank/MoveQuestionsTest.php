<?php

namespace Tests\Feature\QuizBank;

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** Moving version 1 quizzes into the question bank, on a database that already holds people's work. */
class MoveQuestionsTest extends TestCase
{
    private const MOVE = '2026_02_01_080200_move_quiz_questions_to_the_bank.php';

    protected function setUp(): void
    {
        parent::setUp();

        // Its own empty database, filled up to just before the move.
        config(['database.connections.old' => ['driver' => 'sqlite', 'database' => ':memory:', 'foreign_key_constraints' => true, 'prefix' => '']]);
        DB::setDefaultConnection('old');

        $before = array_filter(glob(database_path('migrations/*.php')), fn (string $file) => basename($file) < self::MOVE);
        Artisan::call('migrate', ['--database' => 'old', '--path' => array_values($before), '--realpath' => true, '--force' => true]);
    }

    public function test_old_questions_and_answers_arrive_unchanged(): void
    {
        $now = now()->toDateTimeString();
        $times = ['created_at' => $now, 'updated_at' => $now];
        $user = DB::table('users')->insertGetId(['name' => 'Pat', 'email' => 'pat@example.com', 'password' => 'x', ...$times]);
        $category = DB::table('categories')->insertGetId(['name' => 'Science', ...$times]);
        $course = DB::table('courses')->insertGetId(['category_id' => $category, 'title' => 'Astronomy', 'code' => 'A1', ...$times]);
        $section = DB::table('sections')->insertGetId(['course_id' => $course, 'title' => 'One', 'position' => 1, ...$times]);
        $quiz = DB::table('activities')->insertGetId(['course_id' => $course, 'section_id' => $section, 'type' => 'quiz', 'title' => 'Quiz', 'position' => 1, ...$times]);
        DB::table('quizzes')->insert(['activity_id' => $quiz, 'review_mode' => 'after_close', 'shuffle_questions' => true, 'shuffle_options' => true, ...$times]);

        $old = ['activity_id' => $quiz, 'type' => 'single_choice', 'prompt' => "Which   planet?\nPick one.", 'explanation' => 'Because.', 'points' => 2.5,
            'options' => '[{"id":"a1","text":"Mars"},{"id":"a2","text":"Venus"}]', 'answer_key' => '{"correct":["a1"]}', ...$times];
        DB::table('quiz_questions')->insert(['id' => 40, 'position' => 1, 'deleted_at' => $now, ...$old]);
        DB::table('quiz_questions')->insert(['id' => 41, 'position' => 2, 'deleted_at' => null, ...$old]);
        DB::table('quiz_questions')->insert(['id' => 42, 'position' => 3, 'deleted_at' => null, ...$old, 'type' => 'essay', 'options' => null, 'answer_key' => null]);

        $attempt = DB::table('quiz_attempts')->insertGetId(['activity_id' => $quiz, 'user_id' => $user, 'number' => 1, 'status' => 'graded', 'started_at' => $now, ...$times]);
        $answer = ['quiz_attempt_id' => $attempt, 'question' => '{"type":"single_choice","prompt":"Old words"}', 'max_points' => 2.5, 'points' => 1.5, 'response' => '{"selected":["a1"]}', ...$times];
        DB::table('quiz_answers')->insert(['quiz_question_id' => 40, 'position' => 2, ...$answer]);
        DB::table('quiz_answers')->insert(['quiz_question_id' => 41, 'position' => 1, ...$answer]);

        Artisan::call('migrate', ['--database' => 'old', '--path' => [database_path('migrations/'.self::MOVE)], '--realpath' => true, '--force' => true]);

        $this->assertSame([40, 41, 42], DB::table('questions')->orderBy('id')->pluck('id')->all());
        $this->assertNotNull(DB::table('questions')->where('id', 40)->value('deleted_at'));
        $this->assertSame('Default for Astronomy', DB::table('question_categories')->sole()->name);

        $version = DB::table('question_versions')->where('question_id', 41)->sole();
        $this->assertSame([1, 'Which planet? Pick one.', $old['prompt'], 'Because.', $old['answer_key']],
            [$version->number, $version->name, $version->text, $version->general_feedback, $version->answer_key]);
        $this->assertSame(json_decode($old['options'], true), json_decode($version->content, true)['options']);

        $slots = DB::table('quiz_slots')->orderBy('position')->get();
        $this->assertSame([41, 42], $slots->pluck('question_id')->all());
        $this->assertSame([1, 2], $slots->pluck('position')->all());
        $this->assertEquals(2.5, $slots[0]->mark);
        $this->assertEquals(1, DB::table('quiz_sections')->sole()->shuffle);

        $answers = DB::table('quiz_answers')->orderBy('question_id')->get();
        $this->assertSame([[40, null], [41, 1]], $answers->map(fn ($row) => [$row->question_id, $row->slot])->all());
        $this->assertSame([$answer['question'], $answer['response']], [$answers[1]->question, $answers[1]->response]);
        $this->assertEquals(1.5, $answers[1]->points);

        $review = json_decode(DB::table('quizzes')->sole()->review, true);
        $this->assertSame([false, true, false, true], [$review['during']['marks'], $review['open']['marks'], $review['open']['attempt'], $review['closed']['answer']]);
        $this->assertFalse(Schema::hasColumn('quizzes', 'review_mode'));
        $this->assertSame(3, DB::table('quiz_questions')->count(), 'The old rows stay as a copy.');
        $this->assertSame([], DB::select('pragma foreign_key_check'));
    }

    public function test_the_move_can_be_undone(): void
    {
        $path = [database_path('migrations/'.self::MOVE)];
        Artisan::call('migrate', ['--database' => 'old', '--path' => $path, '--realpath' => true, '--force' => true]);
        Artisan::call('migrate:rollback', ['--database' => 'old', '--path' => $path, '--realpath' => true, '--force' => true]);

        $this->assertTrue(Schema::hasColumn('quizzes', 'review_mode'));
        $this->assertTrue(Schema::hasColumn('quiz_answers', 'quiz_question_id'));
    }
}
