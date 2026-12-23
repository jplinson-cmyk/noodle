<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('grade_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->foreignId('activity_id')->nullable()->unique()->constrained()->restrictOnDelete();
            $table->string('title', 200)->nullable();
            $table->decimal('max_points', 8, 2)->default(100);
            $table->decimal('pass_points', 8, 2)->nullable();
            $table->decimal('weight', 8, 2)->default(1);
            $table->unsignedInteger('position');
            $table->boolean('is_visible')->default(true);
            $table->timestamps();
            $table->softDeletes();

            $table->index(['course_id', 'position']);
        });

        Schema::create('grades', function (Blueprint $table) {
            $table->id();
            $table->foreignId('grade_item_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->decimal('points', 8, 2)->nullable();
            $table->text('feedback')->nullable();
            $table->foreignId('graded_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();

            $table->unique(['grade_item_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('grades');
        Schema::dropIfExists('grade_items');
    }
};
