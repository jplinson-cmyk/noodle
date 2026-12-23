<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('sections', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->string('title', 200);
            $table->text('summary')->nullable();
            $table->unsignedInteger('position');
            $table->boolean('is_visible')->default(true);
            $table->timestamps();
            $table->softDeletes();

            $table->index(['course_id', 'position']);
            $table->unique(['id', 'course_id']);
        });

        Schema::create('activities', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->unsignedBigInteger('section_id');
            $table->string('type', 40);
            $table->string('title', 200);
            $table->text('intro')->nullable();
            $table->unsignedInteger('position');
            $table->boolean('is_visible')->default(true);
            $table->timestamp('opens_at')->nullable();
            $table->timestamp('due_at')->nullable();
            $table->timestamp('closes_at')->nullable();
            $table->string('completion_rule', 20)->default('none');
            $table->timestamps();
            $table->softDeletes();

            // Two columns, so a tampered section_id cannot move an activity into another course.
            $table->foreign(['section_id', 'course_id'])->references(['id', 'course_id'])->on('sections')->restrictOnDelete();
            $table->index(['section_id', 'position']);
            $table->index(['course_id', 'due_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('activities');
        Schema::dropIfExists('sections');
    }
};
