<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('courses', function (Blueprint $table) {
            $table->string('id_number', 100)->nullable();
            $table->string('format', 20)->default('sections'); // sections, weekly or single
            $table->json('format_options')->nullable(); // layout: all|one, activity_id: for the single format
            $table->boolean('show_grades')->default(true);
            $table->boolean('show_dates')->default(true);
            $table->boolean('show_completion_conditions')->default(true);
            $table->boolean('completion_enabled')->default(true);
            $table->unsignedInteger('max_upload_mb')->nullable(); // null = the site limit
            $table->json('completion_criteria')->nullable(); // null = every tracked activity
        });

        Schema::table('activities', fn (Blueprint $table) => $table->json('availability')->nullable());
        Schema::table('sections', fn (Blueprint $table) => $table->json('availability')->nullable());

        Schema::table('enrolments', function (Blueprint $table) {
            // The student said "I am done with this course", for courses that ask them to.
            $table->timestamp('self_completed_at')->nullable();
            // The activities that were tracked when the course was finished: later ones do not undo it.
            $table->json('completed_activity_ids')->nullable();
        });

        Schema::create('course_copies', function (Blueprint $table) {
            $table->id();
            $table->foreignId('source_id')->index()->constrained('courses')->restrictOnDelete();
            $table->foreignId('target_id')->nullable()->index()->constrained('courses')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->string('status', 20)->default('queued'); // queued, running, complete or failed
            $table->json('settings');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('course_copies');

        Schema::table('enrolments', fn (Blueprint $table) => $table->dropColumn(['self_completed_at', 'completed_activity_ids']));
        Schema::table('sections', fn (Blueprint $table) => $table->dropColumn('availability'));
        Schema::table('activities', fn (Blueprint $table) => $table->dropColumn('availability'));
        Schema::table('courses', fn (Blueprint $table) => $table->dropColumn([
            'id_number', 'format', 'format_options', 'show_grades', 'show_dates', 'show_completion_conditions',
            'completion_enabled', 'max_upload_mb', 'completion_criteria',
        ]));
    }
};
