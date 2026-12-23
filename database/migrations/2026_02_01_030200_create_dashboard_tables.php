<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // No rows means the standard dashboard. Rows appear the first time a person changes it.
        Schema::create('dashboard_blocks', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->string('type', 40);
            $table->string('region', 10); // main or side
            $table->unsignedInteger('position');
            $table->json('config')->nullable();
            $table->timestamps();

            $table->index(['user_id', 'region', 'position']);
        });

        Schema::create('course_user_flags', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->foreignId('course_id')->index()->constrained()->restrictOnDelete();
            $table->boolean('starred')->default(false);
            $table->boolean('hidden')->default(false);
            $table->timestamp('last_accessed_at')->nullable();
            $table->timestamps();

            $table->unique(['user_id', 'course_id']);
        });

        Schema::create('recent_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->foreignId('activity_id')->index()->constrained()->restrictOnDelete();
            $table->timestamp('visited_at');

            $table->unique(['user_id', 'activity_id']);
            $table->index(['user_id', 'visited_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('recent_items');
        Schema::dropIfExists('course_user_flags');
        Schema::dropIfExists('dashboard_blocks');
    }
};
