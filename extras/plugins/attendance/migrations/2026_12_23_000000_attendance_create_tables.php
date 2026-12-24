<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('attendance_sheets', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->decimal('points_present', 5, 2)->default(2);
            $table->decimal('points_late', 5, 2)->default(1);
            $table->decimal('points_absent', 5, 2)->default(0);
            $table->boolean('graded')->default(false);
            $table->timestamps();
        });

        Schema::create('attendance_sessions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained()->restrictOnDelete();
            $table->foreignId('group_id')->nullable()->index()->constrained()->restrictOnDelete(); // empty: for everyone
            $table->timestamp('starts_at');
            $table->unsignedSmallInteger('minutes');
            $table->string('note', 500)->nullable();
            $table->string('code', 6)->nullable();
            $table->timestamp('code_until')->nullable();
            $table->timestamp('taken_at')->nullable();
            $table->foreignId('taken_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamps();

            $table->index(['activity_id', 'starts_at']);
        });

        Schema::create('attendance_marks', function (Blueprint $table) {
            $table->id();
            $table->foreignId('attendance_session_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->string('status', 10);
            $table->string('note', 300)->nullable();
            $table->boolean('by_code')->default(false);
            $table->foreignId('marked_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamps();

            $table->unique(['attendance_session_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('attendance_marks');
        Schema::dropIfExists('attendance_sessions');
        Schema::dropIfExists('attendance_sheets');
    }
};
