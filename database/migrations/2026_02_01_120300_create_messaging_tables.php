<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('conversations', function (Blueprint $table) {
            $table->id();
            $table->string('type', 10); // private, self or group
            // "lowerid:higherid" or "self:id", so two people can never have two private conversations.
            $table->string('pair_key', 50)->nullable()->unique();
            $table->foreignId('group_id')->nullable()->unique()->constrained()->restrictOnDelete();
            $table->timestamp('last_message_at')->nullable()->index();
            $table->timestamps();
        });

        Schema::create('messages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('conversation_id')->constrained()->restrictOnDelete();
            $table->foreignId('sender_id')->index()->constrained('users')->restrictOnDelete();
            $table->text('body');
            $table->timestamps();

            $table->index(['conversation_id', 'id']);
        });

        Schema::create('conversation_members', function (Blueprint $table) {
            $table->id();
            $table->foreignId('conversation_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('last_read_id')->nullable()->index()->constrained('messages')->restrictOnDelete();
            // This person deleted the conversation: they no longer see messages up to this one.
            $table->foreignId('cleared_id')->nullable()->index()->constrained('messages')->restrictOnDelete();
            $table->boolean('is_starred')->default(false);
            $table->boolean('is_muted')->default(false);
            $table->timestamps();

            $table->unique(['conversation_id', 'user_id']);
        });

        // One message removed for one person. The others still see it.
        Schema::create('message_deletions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('message_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamps();

            $table->unique(['message_id', 'user_id']);
        });

        Schema::create('contacts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete(); // who asked
            $table->foreignId('contact_id')->index()->constrained('users')->restrictOnDelete();
            $table->timestamp('accepted_at')->nullable();
            $table->timestamps();

            $table->unique(['user_id', 'contact_id']);
        });

        Schema::create('blocked_users', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->foreignId('blocked_id')->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();

            $table->unique(['user_id', 'blocked_id']);
        });
    }

    public function down(): void
    {
        foreach (['blocked_users', 'contacts', 'message_deletions', 'conversation_members', 'messages', 'conversations'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
