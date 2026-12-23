<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** One "read up to here" mark cannot say which page of a long discussion someone has seen, so each post gets its own. */
    public function up(): void
    {
        Schema::create('post_reads', function (Blueprint $table) {
            $table->id();
            $table->foreignId('post_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamps();

            $table->unique(['post_id', 'user_id']);
        });

        // Older posts are never unread, so they need no row.
        DB::table('post_reads')->insertUsing(['post_id', 'user_id', 'created_at', 'updated_at'], DB::table('discussion_reads')
            ->join('posts', 'posts.discussion_id', '=', 'discussion_reads.discussion_id')
            ->whereColumn('posts.id', '<=', 'discussion_reads.last_post_id')
            ->whereColumn('posts.user_id', '!=', 'discussion_reads.user_id')
            ->where('posts.created_at', '>=', now()->subDays(14))
            ->select('posts.id', 'discussion_reads.user_id', 'discussion_reads.updated_at as seen_at', 'discussion_reads.updated_at'));

        Schema::drop('discussion_reads');
    }

    public function down(): void
    {
        Schema::create('discussion_reads', function (Blueprint $table) {
            $table->id();
            $table->foreignId('discussion_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('last_post_id')->index()->constrained('posts')->restrictOnDelete();
            $table->timestamps();

            $table->unique(['discussion_id', 'user_id']);
        });

        DB::table('discussion_reads')->insertUsing(['discussion_id', 'user_id', 'last_post_id'], DB::table('post_reads')
            ->join('posts', 'posts.id', '=', 'post_reads.post_id')
            ->groupBy('posts.discussion_id', 'post_reads.user_id')
            ->selectRaw('posts.discussion_id, post_reads.user_id, max(posts.id) as last_post_id'));

        Schema::drop('post_reads');
    }
};
