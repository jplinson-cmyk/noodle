<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('groups', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->string('name', 150);
            $table->string('id_number', 100)->nullable();
            $table->text('description')->nullable();
            $table->text('enrolment_key')->nullable();
            $table->boolean('messaging')->default(false);
            $table->string('visibility', 12)->default('all');
            $table->timestamps();

            $table->unique(['course_id', 'name']);
        });

        Schema::create('group_members', function (Blueprint $table) {
            $table->id();
            $table->foreignId('group_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamp('added_at');

            $table->unique(['group_id', 'user_id']);
        });

        Schema::create('groupings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->string('name', 150);
            $table->string('id_number', 100)->nullable();
            $table->text('description')->nullable();
            $table->timestamps();

            $table->unique(['course_id', 'name']);
        });

        Schema::create('grouping_groups', function (Blueprint $table) {
            $table->id();
            $table->foreignId('grouping_id')->constrained()->restrictOnDelete();
            $table->foreignId('group_id')->index()->constrained()->restrictOnDelete();

            $table->unique(['grouping_id', 'group_id']);
        });

        Schema::table('courses', function (Blueprint $table) {
            $table->string('group_mode', 10)->default('none');
            $table->boolean('group_mode_forced')->default(false);
            $table->foreignId('default_grouping_id')->nullable()->index()->constrained('groupings')->restrictOnDelete();
        });

        Schema::table('activities', function (Blueprint $table) {
            $table->string('group_mode', 10)->default('none');
            $table->foreignId('grouping_id')->nullable()->index()->constrained()->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('activities', function (Blueprint $table) {
            $table->dropForeign(['grouping_id']);
            $table->dropIndex(['grouping_id']);
            $table->dropColumn('grouping_id');
            $table->dropColumn('group_mode');
        });

        Schema::table('courses', function (Blueprint $table) {
            $table->dropForeign(['default_grouping_id']);
            $table->dropIndex(['default_grouping_id']);
            $table->dropColumn('default_grouping_id');
            $table->dropColumn(['group_mode', 'group_mode_forced']);
        });

        Schema::dropIfExists('grouping_groups');
        Schema::dropIfExists('groupings');
        Schema::dropIfExists('group_members');
        Schema::dropIfExists('groups');
    }
};
