<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('wordgames_games', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('game', 10)->default('guess');
            $table->unsignedTinyInteger('words_per_round')->default(5);
            $table->unsignedSmallInteger('max_rounds')->default(0); // 0 is no limit
            $table->boolean('is_practice')->default(false);
            $table->timestamps();
        });

        Schema::create('wordgames_words', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->index()->constrained()->restrictOnDelete();
            $table->string('word', 30);
            $table->string('clue', 300);
            $table->unsignedInteger('position');
        });

        // One round of one student. The words are copied into it, so a teacher can change the list at any time.
        Schema::create('wordgames_plays', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->json('state');
            $table->decimal('score', 5, 2)->nullable();
            $table->timestamp('started_at');
            $table->timestamp('finished_at')->nullable();
            $table->timestamps();

            $table->index(['activity_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('wordgames_plays');
        Schema::dropIfExists('wordgames_words');
        Schema::dropIfExists('wordgames_games');
    }
};
