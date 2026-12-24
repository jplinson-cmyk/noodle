<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('reminders_rules', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->string('kind', 12);
            // Only for work that is due. Empty there means the activity is gone, and then nothing is sent.
            $table->foreignId('activity_id')->nullable()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('days');
            $table->string('subject', 150);
            $table->text('body');
            $table->unsignedTinyInteger('max_times');
            $table->boolean('is_on')->default(false);
            // When the course was last opened to students. Before that nobody stayed away from it.
            $table->timestamp('open_since')->nullable();
            $table->timestamps();
        });

        Schema::create('reminders_sent', function (Blueprint $table) {
            $table->id();
            $table->foreignId('reminders_rule_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->timestamp('sent_at');
            $table->index(['reminders_rule_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('reminders_sent');
        Schema::dropIfExists('reminders_rules');
    }
};
