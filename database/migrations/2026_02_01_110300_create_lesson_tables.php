<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('lessons', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('shows_progress')->default(false);
            $table->boolean('shows_score')->default(false);
            $table->boolean('shows_menu')->default(false);
            $table->unsignedSmallInteger('menu_min_percent')->default(0);
            $table->boolean('default_feedback')->default(false);
            $table->unsignedSmallInteger('time_limit_minutes')->nullable();
            $table->text('password')->nullable();
            $table->boolean('allows_review')->default(false);
            $table->boolean('offers_retry')->default(false);
            $table->unsignedSmallInteger('max_tries')->default(1);
            $table->string('after_correct', 20)->default('normal');
            $table->unsignedSmallInteger('pages_to_show')->default(0);
            $table->boolean('is_practice')->default(false);
            $table->boolean('custom_scoring')->default(true);
            $table->boolean('allows_retakes')->default(false);
            $table->string('retake_grading', 20)->default('mean');
            $table->unsignedSmallInteger('min_questions')->default(0);
            $table->timestamps();
        });

        Schema::create('lesson_pages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('lessons', 'activity_id')->restrictOnDelete();
            $table->string('type', 20);
            $table->string('title', 200);
            $table->longText('body')->nullable();
            $table->boolean('in_menu')->default(true);
            $table->boolean('allows_several')->default(false);
            $table->json('answers');
            $table->unsignedInteger('position');
            $table->timestamps();
            $table->softDeletes();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('lesson_attempts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('lessons', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('number');
            $table->foreignId('lesson_page_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->timestamp('started_at');
            $table->timestamp('expires_at')->nullable();
            $table->timestamp('finished_at')->nullable();
            $table->decimal('percent', 8, 2)->nullable();
            $table->timestamps();

            $table->unique(['activity_id', 'user_id', 'number']);
        });

        // One row for every page seen, and one more for each try at a question.
        Schema::create('lesson_answers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('lesson_attempt_id')->constrained()->restrictOnDelete();
            $table->foreignId('lesson_page_id')->index()->constrained()->restrictOnDelete();
            $table->json('response')->nullable();
            $table->boolean('is_correct')->nullable();
            $table->decimal('points', 8, 2)->nullable();
            $table->decimal('max_points', 8, 2)->nullable();
            $table->text('feedback')->nullable();
            $table->foreignId('marked_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();

            $table->index(['lesson_attempt_id', 'lesson_page_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('lesson_answers');
        Schema::dropIfExists('lesson_attempts');
        Schema::dropIfExists('lesson_pages');
        Schema::dropIfExists('lessons');
    }
};
