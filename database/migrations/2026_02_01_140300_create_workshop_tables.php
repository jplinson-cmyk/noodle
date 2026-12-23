<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('workshops', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('phase', 20)->default('setup');
            $table->string('strategy', 20)->default('accumulative');
            // The submission grade is the activity's own grade item. The grade for assessing needs a second one.
            $table->foreignId('assessment_item_id')->nullable()->index()->constrained('grade_items')->restrictOnDelete();
            $table->decimal('assessment_points', 8, 2)->default(20);
            $table->longText('submission_instructions')->nullable();
            $table->longText('assessment_instructions')->nullable();
            $table->longText('conclusion')->nullable();
            $table->string('text_mode', 20)->default('optional');
            $table->string('files_mode', 20)->default('optional');
            $table->unsignedSmallInteger('max_files')->default(1);
            $table->boolean('late_submissions')->default(false);
            $table->boolean('self_assessment')->default(false);
            $table->string('feedback_mode', 20)->default('optional');
            $table->string('examples_mode', 20)->default('off');
            // The submission deadline is activities.due_at, so calendars and reminders already know it.
            $table->timestamp('assess_from')->nullable();
            $table->timestamp('assess_until')->nullable();
            $table->boolean('auto_switch')->default(false);
            $table->unsignedSmallInteger('strictness')->default(3);
            $table->json('error_grades')->nullable();
            $table->json('scheduled_allocation')->nullable();
            $table->timestamps();

            $table->index(['phase', 'auto_switch']);
        });

        Schema::create('workshop_criteria', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('workshops', 'activity_id')->restrictOnDelete();
            $table->text('description');
            $table->decimal('max_points', 8, 2)->default(10);
            $table->unsignedSmallInteger('weight')->default(1);
            $table->string('no_label', 50)->nullable();
            $table->string('yes_label', 50)->nullable();
            $table->unsignedInteger('position');
            $table->timestamps();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('workshop_levels', function (Blueprint $table) {
            $table->id();
            $table->foreignId('workshop_criterion_id')->index()->constrained('workshop_criteria')->restrictOnDelete();
            $table->text('definition');
            $table->decimal('points', 8, 2);
            $table->timestamps();
        });

        Schema::create('workshop_submissions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('workshops', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            // 0 is a person's own work. Examples made by staff count up from 1.
            $table->unsignedSmallInteger('example_number')->default(0);
            $table->string('title', 200);
            $table->longText('body')->nullable();
            $table->timestamp('submitted_at');
            $table->decimal('percent', 8, 2)->nullable();
            $table->decimal('override_percent', 8, 2)->nullable();
            $table->foreignId('overridden_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->text('feedback')->nullable();
            $table->boolean('is_published')->default(false);
            $table->timestamps();

            $table->unique(['activity_id', 'user_id', 'example_number']);
        });

        Schema::create('workshop_assessments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('workshop_submission_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('weight')->default(1);
            $table->decimal('percent', 8, 2)->nullable();
            $table->text('feedback')->nullable();
            $table->timestamp('assessed_at')->nullable();
            // How good the assessing itself was.
            $table->decimal('quality_percent', 8, 2)->nullable();
            $table->decimal('quality_override', 8, 2)->nullable();
            $table->foreignId('overridden_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->text('reviewer_feedback')->nullable();
            $table->timestamps();

            $table->unique(['workshop_submission_id', 'user_id']);
        });

        Schema::create('workshop_scores', function (Blueprint $table) {
            $table->id();
            $table->foreignId('workshop_assessment_id')->constrained()->restrictOnDelete();
            $table->foreignId('workshop_criterion_id')->index()->constrained('workshop_criteria')->restrictOnDelete();
            $table->foreignId('workshop_level_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->decimal('points', 8, 2)->nullable();
            $table->text('comment')->nullable();
            $table->timestamps();

            $table->unique(['workshop_assessment_id', 'workshop_criterion_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('workshop_scores');
        Schema::dropIfExists('workshop_assessments');
        Schema::dropIfExists('workshop_submissions');
        Schema::dropIfExists('workshop_levels');
        Schema::dropIfExists('workshop_criteria');
        Schema::dropIfExists('workshops');
    }
};
