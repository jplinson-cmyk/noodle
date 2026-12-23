<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('pages', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->longText('body');
            $table->timestamps();
        });

        Schema::create('links', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('url', 2048);
            $table->timestamps();
        });

        Schema::create('assignments', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('accepts_text')->default(true);
            $table->boolean('accepts_files')->default(true);
            $table->unsignedSmallInteger('max_files')->default(5);
            $table->timestamps();
        });

        Schema::create('quizzes', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('time_limit_minutes')->nullable();
            $table->unsignedSmallInteger('max_attempts')->nullable()->default(1);
            $table->string('grading_method', 20)->default('highest');
            $table->string('review_mode', 20)->default('after_submit');
            $table->boolean('shuffle_questions')->default(false);
            $table->boolean('shuffle_options')->default(false);
            $table->timestamps();
        });

        Schema::create('forums', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('students_can_start')->default(true);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('forums');
        Schema::dropIfExists('quizzes');
        Schema::dropIfExists('assignments');
        Schema::dropIfExists('links');
        Schema::dropIfExists('pages');
    }
};
