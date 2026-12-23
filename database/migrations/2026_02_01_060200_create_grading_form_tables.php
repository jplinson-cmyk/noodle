<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Rubrics and marking guides. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('grading_forms', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained()->restrictOnDelete();
            $table->string('method', 12);
            $table->string('status', 8)->default('draft');
            $table->string('name', 200);
            $table->text('description')->nullable();
            $table->json('options')->nullable();
            $table->timestamps();

            $table->unique(['activity_id', 'method']);
        });

        Schema::create('grading_criteria', function (Blueprint $table) {
            $table->id();
            $table->foreignId('grading_form_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedInteger('position');
            $table->text('title');
            $table->text('student_text')->nullable();
            $table->text('marker_text')->nullable();
            $table->decimal('max_points', 8, 2)->nullable();
            $table->timestamps();
        });

        Schema::create('grading_levels', function (Blueprint $table) {
            $table->id();
            $table->foreignId('grading_criterion_id')->index()->constrained('grading_criteria')->restrictOnDelete();
            $table->decimal('points', 8, 2);
            $table->text('body');
        });

        Schema::create('grading_comments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('grading_form_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedInteger('position');
            $table->text('body');
        });

        Schema::create('grading_results', function (Blueprint $table) {
            $table->id();
            $table->foreignId('submission_id')->constrained()->restrictOnDelete();
            $table->foreignId('grading_criterion_id')->index()->constrained('grading_criteria')->restrictOnDelete();
            $table->foreignId('grading_level_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->decimal('points', 8, 2)->nullable();
            $table->text('comment')->nullable();
            $table->timestamps();

            $table->unique(['submission_id', 'grading_criterion_id']);
        });
    }

    public function down(): void
    {
        foreach (['grading_results', 'grading_comments', 'grading_levels', 'grading_criteria', 'grading_forms'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
