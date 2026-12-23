<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('question_categories', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('parent_id')->nullable()->index()->constrained('question_categories')->restrictOnDelete();
            $table->string('name', 200);
            $table->text('info')->nullable();
            $table->string('id_number', 100)->nullable();
            $table->unsignedInteger('position')->default(0);
            $table->timestamps();
        });

        Schema::create('questions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('category_id')->index()->constrained('question_categories')->restrictOnDelete();
            $table->string('type', 30);
            $table->string('status', 20)->default('ready');
            $table->string('id_number', 100)->nullable();
            $table->foreignId('created_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('question_versions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('question_id')->constrained()->restrictOnDelete();
            $table->unsignedInteger('number');
            $table->string('type', 30);
            $table->string('name');
            $table->longText('text');
            $table->decimal('default_mark', 8, 2)->default(1);
            $table->text('general_feedback')->nullable();
            $table->json('content')->nullable(); // safe to show while answering
            $table->json('answer_key')->nullable(); // never leaves the server before review
            $table->foreignId('created_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();

            $table->unique(['question_id', 'number']);
        });

        Schema::create('question_tags', function (Blueprint $table) {
            $table->id();
            $table->foreignId('question_id')->constrained()->restrictOnDelete();
            $table->string('tag', 60)->index();

            $table->unique(['question_id', 'tag']);
        });

        Schema::create('quiz_sections', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('quizzes', 'activity_id')->restrictOnDelete();
            $table->string('heading', 200)->nullable();
            $table->unsignedInteger('position');
            $table->boolean('shuffle')->default(false);
            $table->timestamps();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('quiz_slots', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('quizzes', 'activity_id')->restrictOnDelete();
            $table->foreignId('section_id')->index()->constrained('quiz_sections')->restrictOnDelete();
            $table->foreignId('question_id')->nullable()->index()->constrained()->restrictOnDelete(); // null = random
            $table->unsignedInteger('version')->nullable(); // null = always the latest
            $table->decimal('mark', 8, 2)->default(1);
            $table->unsignedSmallInteger('page')->default(1);
            $table->unsignedInteger('position');
            $table->foreignId('random_category_id')->nullable()->index()->constrained('question_categories')->restrictOnDelete();
            $table->boolean('random_subcategories')->default(true);
            $table->json('random_tags')->nullable();
            $table->timestamps();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('quiz_overrides', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('quizzes', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->foreignId('group_id')->nullable()->index()->constrained('groups')->restrictOnDelete();
            $table->timestamp('opens_at')->nullable();
            $table->timestamp('due_at')->nullable();
            $table->timestamp('closes_at')->nullable();
            $table->unsignedSmallInteger('time_limit_minutes')->nullable(); // 0 = no limit
            $table->unsignedSmallInteger('max_attempts')->nullable(); // 0 = unlimited
            $table->string('password')->nullable();
            $table->timestamps();

            $table->unique(['activity_id', 'user_id']);
            $table->unique(['activity_id', 'group_id']);
        });

        Schema::create('quiz_feedback_bands', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->index()->constrained('quizzes', 'activity_id')->restrictOnDelete();
            $table->decimal('min_percent', 5, 2);
            $table->text('text');
            $table->timestamps();
        });

        Schema::table('quizzes', function (Blueprint $table) {
            $table->string('time_expiry_action', 20)->default('submit'); // submit, grace, abandon
            $table->unsignedInteger('grace_seconds')->nullable();
            $table->string('navigation', 20)->default('free'); // free, sequential
            $table->unsignedSmallInteger('questions_per_page')->default(1); // 0 = all on one page
            $table->string('behaviour', 30)->default('deferred');
            $table->boolean('shuffle_within')->default(false);
            $table->boolean('builds_on_last')->default(false);
            $table->unsignedInteger('delay_first_seconds')->nullable();
            $table->unsignedInteger('delay_later_seconds')->nullable();
            $table->string('password')->nullable();
            $table->unsignedTinyInteger('decimals_grade')->default(2);
            $table->unsignedTinyInteger('decimals_marks')->nullable(); // null = same as grades
            $table->string('show_user_picture', 10)->default('none'); // none, small, large
            $table->json('review')->nullable();
        });

        Schema::table('quiz_attempts', function (Blueprint $table) {
            $table->unsignedSmallInteger('current_page')->default(1);
            $table->string('behaviour', 30)->default('deferred'); // fixed when the attempt starts
        });

        Schema::table('quiz_answers', function (Blueprint $table) {
            $table->foreignId('question_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->unsignedInteger('slot')->nullable(); // place in the quiz, the same for everyone; position is what this student saw
            $table->unsignedSmallInteger('page')->default(1);
            $table->string('heading', 200)->nullable(); // set on the first question of a section
            $table->boolean('flagged')->default(false);
            $table->json('tries')->nullable();
            $table->string('state', 20)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('quiz_answers', function (Blueprint $table) {
            $table->dropForeign(['question_id']);
            $table->dropIndex(['question_id']);
        });
        Schema::table('quiz_answers', fn (Blueprint $table) => $table->dropColumn(['question_id', 'slot', 'page', 'heading', 'flagged', 'tries', 'state']));
        Schema::table('quiz_attempts', fn (Blueprint $table) => $table->dropColumn(['current_page', 'behaviour']));
        Schema::table('quizzes', fn (Blueprint $table) => $table->dropColumn([
            'time_expiry_action', 'grace_seconds', 'navigation', 'questions_per_page', 'behaviour', 'shuffle_within', 'builds_on_last',
            'delay_first_seconds', 'delay_later_seconds', 'password', 'decimals_grade', 'decimals_marks', 'show_user_picture', 'review',
        ]));

        foreach (['quiz_feedback_bands', 'quiz_overrides', 'quiz_slots', 'quiz_sections', 'question_tags', 'question_versions', 'questions', 'question_categories'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
