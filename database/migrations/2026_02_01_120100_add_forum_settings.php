<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** The due and cut-off dates are the activity's own due_at and closes_at. */
    public function up(): void
    {
        Schema::table('forums', function (Blueprint $table) {
            $table->string('type', 20)->default('general');
            $table->unsignedInteger('max_attachment_kb')->default(10240);
            $table->unsignedSmallInteger('max_attachments')->default(9);
            $table->boolean('show_word_count')->default(false);
            $table->string('subscription_mode', 20)->default('optional');
            $table->string('read_tracking', 20)->default('optional');
            $table->unsignedSmallInteger('block_period_days')->default(0);
            $table->unsignedSmallInteger('block_threshold')->default(0);
            $table->unsignedSmallInteger('warn_threshold')->default(0);
            $table->unsignedSmallInteger('lock_after_days')->nullable();
            $table->string('rating_roles', 20)->default('none');
            $table->string('rating_aggregate', 20)->default('average');
            $table->unsignedSmallInteger('rating_max')->default(100);
            $table->timestamp('rating_from')->nullable();
            $table->timestamp('rating_to')->nullable();
            $table->unsignedSmallInteger('grade_max')->nullable();
            $table->unsignedSmallInteger('completion_discussions')->default(0);
            $table->unsignedSmallInteger('completion_replies')->default(0);
            $table->unsignedSmallInteger('completion_posts')->default(0);
        });
    }

    public function down(): void
    {
        Schema::table('forums', function (Blueprint $table) {
            $table->dropColumn([
                'type', 'max_attachment_kb', 'max_attachments', 'show_word_count', 'subscription_mode', 'read_tracking',
                'block_period_days', 'block_threshold', 'warn_threshold', 'lock_after_days', 'rating_roles', 'rating_aggregate',
                'rating_max', 'rating_from', 'rating_to', 'grade_max', 'completion_discussions', 'completion_replies', 'completion_posts',
            ]);
        });
    }
};
