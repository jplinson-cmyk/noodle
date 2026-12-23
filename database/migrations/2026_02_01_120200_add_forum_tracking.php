<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('discussions', function (Blueprint $table) {
            // Set when staff reopen a discussion that locked itself, so the quiet time starts again.
            $table->timestamp('unlocked_at')->nullable();
            $table->timestamp('display_from')->nullable();
            $table->timestamp('display_until')->nullable();
            // Null is for everyone. The delete of a group is refused while discussions belong to it, so they never become public.
            $table->foreignId('group_id')->nullable()->index()->constrained()->restrictOnDelete();
        });

        Schema::table('posts', function (Blueprint $table) {
            $table->string('subject')->nullable();
            $table->unsignedInteger('word_count')->nullable();
            $table->foreignId('private_to_user_id')->nullable()->index()->constrained('users')->restrictOnDelete();
            // Set when someone other than the author changed the text, so the change is never hidden.
            $table->foreignId('edited_by')->nullable()->index()->constrained('users')->restrictOnDelete();
        });

        Schema::create('discussion_stars', function (Blueprint $table) {
            $table->id();
            $table->foreignId('discussion_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamps();

            $table->unique(['discussion_id', 'user_id']);
        });

        // A row is a person's own choice. Without one, the forum's subscription mode decides.
        Schema::create('forum_subscriptions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('forums', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->boolean('is_subscribed');
            $table->timestamps();

            $table->unique(['activity_id', 'user_id']);
        });

        // The same for one discussion. Without a row, the forum choice decides.
        Schema::create('discussion_subscriptions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('discussion_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->boolean('is_subscribed');
            $table->timestamps();

            $table->unique(['discussion_id', 'user_id']);
        });

        // Posts after last_post_id are unread, so one row per person and discussion is enough.
        Schema::create('discussion_reads', function (Blueprint $table) {
            $table->id();
            $table->foreignId('discussion_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('last_post_id')->index()->constrained('posts')->restrictOnDelete();
            $table->timestamps();

            $table->unique(['discussion_id', 'user_id']);
        });

        Schema::create('post_ratings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('post_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('rating');
            $table->timestamps();

            $table->unique(['post_id', 'user_id']);
        });
    }

    public function down(): void
    {
        foreach (['post_ratings', 'discussion_reads', 'discussion_subscriptions', 'forum_subscriptions', 'discussion_stars'] as $table) {
            Schema::dropIfExists($table);
        }

        Schema::table('posts', function (Blueprint $table) {
            $table->dropForeign(['private_to_user_id']);
            $table->dropForeign(['edited_by']);
            $table->dropIndex(['private_to_user_id']);
            $table->dropIndex(['edited_by']);
            $table->dropColumn(['subject', 'word_count', 'private_to_user_id', 'edited_by']);
        });

        Schema::table('discussions', function (Blueprint $table) {
            $table->dropForeign(['group_id']);
            $table->dropIndex(['group_id']);
            $table->dropColumn(['unlocked_at', 'display_from', 'display_until', 'group_id']);
        });
    }
};
