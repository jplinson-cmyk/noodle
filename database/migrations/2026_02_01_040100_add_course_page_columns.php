<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('activities', function (Blueprint $table) {
            $table->unsignedTinyInteger('indent')->default(0);
            $table->boolean('show_description')->default(false);
            $table->timestamp('expected_completion_at')->nullable();
        });

        Schema::table('sections', function (Blueprint $table) {
            $table->boolean('is_highlighted')->default(false);
            // Set when the section is the inside of a "subsection" activity.
            $table->foreignId('parent_activity_id')->nullable()->unique()->constrained('activities')->restrictOnDelete();
        });

        // Position 0 is the General section, so existing sections move down to start at 1.
        foreach (DB::table('courses')->pluck('id') as $course) {
            $sections = DB::table('sections')->where('course_id', $course)->orderBy('position')->orderBy('id')->get(['id', 'deleted_at']);

            foreach ($sections->whereNull('deleted_at')->values() as $index => $section) {
                DB::table('sections')->where('id', $section->id)->update(['position' => $index + 1]);
            }

            DB::table('sections')->insert(['course_id' => $course, 'title' => '', 'position' => 0, 'created_at' => now(), 'updated_at' => now()]);
        }
    }

    public function down(): void
    {
        Schema::table('sections', function (Blueprint $table) {
            $table->dropForeign(['parent_activity_id']);
            $table->dropUnique(['parent_activity_id']);
            $table->dropColumn(['parent_activity_id', 'is_highlighted']);
        });

        Schema::table('activities', function (Blueprint $table) {
            $table->dropColumn(['indent', 'show_description', 'expected_completion_at']);
        });
    }
};
