<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** The dates stay on activities: opens_at = allow submissions from, due_at = due, closes_at = cut-off. */
return new class extends Migration
{
    private const ASSIGNMENT_COLUMNS = [
        'remind_at', 'word_limit', 'max_file_mb', 'file_types', 'require_submit', 'require_statement', 'max_attempts', 'reopen',
        'notify_graders', 'notify_late', 'notify_students', 'blind', 'revealed_at', 'workflow', 'allocation', 'hide_grader',
        'feedback_comments', 'feedback_files', 'offline_worksheet', 'grading_method',
        'team_submission', 'team_require_group', 'team_all_submit',
    ];

    public function up(): void
    {
        Schema::table('assignments', function (Blueprint $table) {
            $table->timestamp('remind_at')->nullable();
            $table->unsignedInteger('word_limit')->nullable();
            $table->unsignedSmallInteger('max_file_mb')->nullable();
            $table->string('file_types')->nullable();
            $table->boolean('require_submit')->default(true);
            $table->boolean('require_statement')->default(false);
            $table->unsignedSmallInteger('max_attempts')->nullable();
            $table->string('reopen', 12)->default('manual');
            $table->boolean('notify_graders')->default(false);
            $table->boolean('notify_late')->default(false);
            $table->boolean('notify_students')->default(true);
            $table->boolean('blind')->default(false);
            $table->timestamp('revealed_at')->nullable();
            $table->boolean('workflow')->default(false);
            $table->boolean('allocation')->default(false);
            $table->boolean('hide_grader')->default(false);
            $table->boolean('feedback_comments')->default(true);
            $table->boolean('feedback_files')->default(true);
            $table->boolean('offline_worksheet')->default(false);
            $table->string('grading_method', 12)->default('simple');
            $table->boolean('team_submission')->default(false);
            $table->boolean('team_require_group')->default(false);
            $table->boolean('team_all_submit')->default(false);
        });

        Schema::table('submissions', function (Blueprint $table) {
            $table->boolean('locked')->default(false);
            $table->string('workflow_state', 20)->default('not_marked');
            $table->foreignId('marker_id')->nullable()->index()->constrained('users')->restrictOnDelete();
            // Set on shared group work; user_id is then the member who started it.
            $table->foreignId('group_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->json('confirmed_by')->nullable();
            // A mark that waits for the marking workflow or for names to be revealed. Afterwards it lives in grades only.
            $table->decimal('held_points', 8, 2)->nullable();
            $table->text('held_feedback')->nullable();
            $table->foreignId('held_by')->nullable()->index()->constrained('users')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('submissions', function (Blueprint $table) {
            foreach (['marker_id', 'group_id', 'held_by'] as $column) {
                $table->dropForeign([$column]);
                $table->dropIndex([$column]);
            }

            $table->dropColumn(['locked', 'workflow_state', 'marker_id', 'group_id', 'confirmed_by', 'held_points', 'held_feedback', 'held_by']);
        });

        Schema::table('assignments', fn (Blueprint $table) => $table->dropColumn(self::ASSIGNMENT_COLUMNS));
    }
};
