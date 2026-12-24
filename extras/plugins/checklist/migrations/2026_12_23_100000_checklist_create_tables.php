<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('checklist_lists', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('who_ticks', 10)->default('student');
            $table->timestamps();
        });

        Schema::create('checklist_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->index()->constrained()->restrictOnDelete();
            $table->string('text', 500);
            $table->string('kind', 10)->default('must');
            $table->timestamp('due_at')->nullable();
            $table->foreignId('linked_activity_id')->nullable()->index()->constrained('activities')->restrictOnDelete();
            $table->unsignedInteger('position')->default(0);
        });

        Schema::create('checklist_ticks', function (Blueprint $table) {
            $table->id();
            $table->foreignId('checklist_item_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamp('by_student')->nullable();
            $table->timestamp('by_teacher')->nullable();
            $table->foreignId('teacher_id')->nullable()->constrained('users')->restrictOnDelete();

            $table->unique(['checklist_item_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('checklist_ticks');
        Schema::dropIfExists('checklist_items');
        Schema::dropIfExists('checklist_lists');
    }
};
