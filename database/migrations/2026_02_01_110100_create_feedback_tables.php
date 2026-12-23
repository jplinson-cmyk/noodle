<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('feedbacks', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('is_anonymous')->default(true);
            $table->boolean('allows_many')->default(false);
            $table->boolean('notifies_staff')->default(false);
            $table->boolean('numbers_questions')->default(true);
            $table->boolean('shows_analysis')->default(false);
            $table->text('completion_message')->nullable();
            $table->string('next_url', 2048)->nullable();
            $table->timestamps();
        });

        Schema::create('feedback_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('feedbacks', 'activity_id')->restrictOnDelete();
            $table->string('type', 20);
            $table->text('prompt');
            $table->string('label', 50)->nullable();
            $table->boolean('is_required')->default(false);
            $table->json('options')->nullable();
            $table->unsignedInteger('position');
            $table->timestamps();
            $table->softDeletes();

            $table->index(['activity_id', 'position']);
        });

        // submitted_at holds only the day when the survey is anonymous, so times cannot show who wrote what.
        Schema::create('feedback_responses', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('feedbacks', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->unsignedInteger('number');
            $table->timestamp('submitted_at');

            $table->unique(['activity_id', 'number']);
        });

        Schema::create('feedback_answers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('feedback_response_id')->constrained()->restrictOnDelete();
            $table->foreignId('feedback_item_id')->index()->constrained()->restrictOnDelete();
            $table->json('value')->nullable();

            $table->unique(['feedback_response_id', 'feedback_item_id']);
        });

        // Who has answered, never linked to what they answered.
        Schema::create('feedback_respondents', function (Blueprint $table) {
            $table->foreignId('activity_id')->constrained('feedbacks', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();

            $table->primary(['activity_id', 'user_id']);
        });

        Schema::create('feedback_templates', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->string('title', 200);
            $table->json('items');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('feedback_templates');
        Schema::dropIfExists('feedback_respondents');
        Schema::dropIfExists('feedback_answers');
        Schema::dropIfExists('feedback_responses');
        Schema::dropIfExists('feedback_items');
        Schema::dropIfExists('feedbacks');
    }
};
