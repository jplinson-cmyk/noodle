<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('calendar_subscriptions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('course_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->string('type', 10); // the type given to its events
            $table->string('name', 200);
            $table->string('url', 2048)->nullable(); // null = came from a file, never refreshed
            $table->unsignedInteger('interval_minutes')->default(0); // 0 = never
            $table->timestamp('last_synced_at')->nullable();
            $table->timestamps();
        });

        Schema::create('calendar_events', function (Blueprint $table) {
            $table->id();
            $table->string('type', 10); // user, course or site
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete(); // who made it, and for type user the only reader
            $table->foreignId('course_id')->nullable()->constrained()->restrictOnDelete();
            $table->string('title', 200);
            $table->text('description')->nullable();
            $table->string('location', 200)->nullable();
            $table->timestamp('starts_at');
            $table->timestamp('ends_at')->nullable();
            $table->string('series', 36)->nullable()->index(); // shared by the events of one weekly repeat
            $table->foreignId('subscription_id')->nullable()->constrained('calendar_subscriptions')->restrictOnDelete();
            $table->string('uid')->nullable();
            $table->timestamps();

            $table->index(['type', 'starts_at']);
            $table->index(['course_id', 'starts_at']);
            $table->index(['subscription_id', 'uid']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('calendar_events');
        Schema::dropIfExists('calendar_subscriptions');
    }
};
