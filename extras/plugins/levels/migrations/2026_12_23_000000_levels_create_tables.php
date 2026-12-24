<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('levels_courses', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->unique()->constrained()->restrictOnDelete();
            $table->boolean('is_on')->default(false);
            $table->unsignedSmallInteger('points_activity')->default(20);
            $table->unsignedSmallInteger('points_post')->default(5);
            $table->unsignedSmallInteger('posts_per_day')->default(3);
            $table->unsignedSmallInteger('points_course')->default(100);
            $table->unsignedSmallInteger('points_second_level')->default(100);
            $table->boolean('ranking')->default(false);
            $table->timestamps();
        });

        // Only activities that give another number than the rest.
        Schema::create('levels_activities', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('points');
        });

        // A row means: this student wants to be in the ranking.
        Schema::create('levels_shown', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->unique(['course_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('levels_shown');
        Schema::dropIfExists('levels_activities');
        Schema::dropIfExists('levels_courses');
    }
};
