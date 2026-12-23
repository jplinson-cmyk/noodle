<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Other dates or attempts for one person or one group. Exactly one of user_id and group_id is set.
        Schema::create('assignment_overrides', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('assignments', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->foreignId('group_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->timestamp('opens_at')->nullable();
            $table->timestamp('due_at')->nullable();
            $table->timestamp('closes_at')->nullable();
            $table->unsignedSmallInteger('max_attempts')->nullable();
            $table->timestamps();

            $table->unique(['activity_id', 'user_id']);
            $table->unique(['activity_id', 'group_id']);
        });

        // The number shown instead of a name when submissions are anonymous.
        Schema::create('assignment_participants', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('assignments', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedInteger('number');

            $table->unique(['activity_id', 'user_id']);
            $table->unique(['activity_id', 'number']);
        });

        Schema::create('submission_comments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('submission_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->text('body');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('submission_comments');
        Schema::dropIfExists('assignment_participants');
        Schema::dropIfExists('assignment_overrides');
    }
};
