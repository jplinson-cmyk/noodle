<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Each quiz question becomes version 1 of a bank question with the same id, and a slot in its quiz.
 * The old quiz_questions table stays as a copy. Nothing reads it any more.
 */
return new class extends Migration
{
    private const WHAT = ['attempt', 'correct', 'marks', 'specific', 'general', 'answer', 'overall'];

    public function up(): void
    {
        $categories = [];

        $quizzes = DB::table('quizzes')
            ->join('activities', 'activities.id', '=', 'quizzes.activity_id')
            ->join('courses', 'courses.id', '=', 'activities.course_id')
            ->orderBy('quizzes.activity_id')
            ->get(['quizzes.*', 'activities.course_id', 'courses.title as course_title']);

        foreach ($quizzes as $quiz) {
            DB::table('quizzes')->where('activity_id', $quiz->activity_id)->update([
                'review' => json_encode($this->review($quiz->review_mode)),
                'shuffle_within' => $quiz->shuffle_options,
                'questions_per_page' => 0, // these quizzes were always one long page
            ]);

            $section = DB::table('quiz_sections')->insertGetId([
                'activity_id' => $quiz->activity_id, 'position' => 1, 'shuffle' => $quiz->shuffle_questions,
                'created_at' => now(), 'updated_at' => now(),
            ]);
            $number = 0;

            foreach (DB::table('quiz_questions')->where('activity_id', $quiz->activity_id)->orderBy('position')->orderBy('id')->get() as $old) {
                $categories[$quiz->course_id] ??= DB::table('question_categories')->insertGetId([
                    'course_id' => $quiz->course_id, 'name' => Str::limit('Default for '.$quiz->course_title, 190),
                    'created_at' => now(), 'updated_at' => now(),
                ]);

                $times = ['created_at' => $old->created_at, 'updated_at' => $old->updated_at];

                DB::table('questions')->insert([
                    'id' => $old->id, 'category_id' => $categories[$quiz->course_id], 'type' => $old->type,
                    'status' => 'ready', 'deleted_at' => $old->deleted_at, ...$times,
                ]);
                DB::table('question_versions')->insert([
                    'question_id' => $old->id, 'number' => 1, 'type' => $old->type,
                    'name' => Str::limit(Str::squish($old->prompt), 80), 'text' => $old->prompt,
                    'default_mark' => $old->points, 'general_feedback' => $old->explanation,
                    'content' => $old->options === null ? null : json_encode(['options' => json_decode($old->options, true), 'shuffle' => true]),
                    'answer_key' => $old->answer_key, ...$times,
                ]);

                if ($old->deleted_at === null) {
                    DB::table('quiz_slots')->insert([
                        'activity_id' => $quiz->activity_id, 'section_id' => $section, 'question_id' => $old->id,
                        'mark' => $old->points, 'page' => 1, 'position' => ++$number, ...$times,
                    ]);
                }

                DB::table('quiz_answers')->where('quiz_question_id', $old->id)
                    ->update(['question_id' => $old->id, 'slot' => $old->deleted_at === null ? $number : null]);
            }
        }

        if (DB::getDriverName() === 'pgsql') {
            // Ids were given by hand, so the counter has to catch up.
            DB::statement("select setval(pg_get_serial_sequence('questions', 'id'), greatest((select coalesce(max(id), 0) from questions), 1))");
        }

        Schema::table('quiz_answers', function (Blueprint $table) {
            $table->dropUnique(['quiz_attempt_id', 'quiz_question_id']);
            $table->dropIndex(['quiz_question_id']);
            $table->dropForeign(['quiz_question_id']);
        });
        Schema::table('quiz_answers', function (Blueprint $table) {
            $table->dropColumn('quiz_question_id');
        });
        Schema::table('quiz_answers', function (Blueprint $table) {
            $table->unsignedBigInteger('question_id')->nullable(false)->change();
            $table->unique(['quiz_attempt_id', 'question_id']);
        });
        Schema::table('quizzes', fn (Blueprint $table) => $table->dropColumn(['review_mode', 'shuffle_questions', 'shuffle_options']));
    }

    /** Questions written since then exist only in the bank, so this only restores the shape of the tables. */
    public function down(): void
    {
        Schema::table('quizzes', function (Blueprint $table) {
            $table->string('review_mode', 20)->default('after_submit');
            $table->boolean('shuffle_questions')->default(false);
            $table->boolean('shuffle_options')->default(false);
        });
        Schema::table('quiz_answers', function (Blueprint $table) {
            $table->dropUnique(['quiz_attempt_id', 'question_id']);
            $table->unsignedBigInteger('question_id')->nullable()->change();
            $table->foreignId('quiz_question_id')->nullable()->index()->constrained()->restrictOnDelete();
        });
        DB::table('quiz_answers')->whereIn('question_id', DB::table('quiz_questions')->select('id'))->update(['quiz_question_id' => DB::raw('question_id')]);
        Schema::table('quiz_answers', fn (Blueprint $table) => $table->unique(['quiz_attempt_id', 'quiz_question_id']));

        DB::table('quiz_slots')->delete();
        DB::table('quiz_sections')->delete();
    }

    /** @return array<string, array<string, bool>> */
    private function review(string $mode): array
    {
        $all = array_fill_keys(self::WHAT, true);
        $none = array_fill_keys(self::WHAT, false);
        $marks = [...$none, 'marks' => true];

        return match ($mode) {
            'score_only' => ['during' => $none, 'immediately' => $marks, 'open' => $marks, 'closed' => $marks],
            'after_close' => ['during' => $none, 'immediately' => $marks, 'open' => $marks, 'closed' => $all],
            default => ['during' => $none, 'immediately' => $all, 'open' => $all, 'closed' => $all],
        };
    }
};
