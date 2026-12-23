<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Tasks that run every few minutes look for a handful of grades and attempts, and the site log shows its newest page.
 * Without these each of them reads its whole table.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('grades', fn (Blueprint $table) => $table->index('hidden_until'));
        Schema::table('lesson_attempts', fn (Blueprint $table) => $table->index('finished_at'));
        Schema::table('audit_events', fn (Blueprint $table) => $table->index(['created_at', 'id']));
    }

    public function down(): void
    {
        Schema::table('grades', fn (Blueprint $table) => $table->dropIndex(['hidden_until']));
        Schema::table('lesson_attempts', fn (Blueprint $table) => $table->dropIndex(['finished_at']));
        Schema::table('audit_events', fn (Blueprint $table) => $table->dropIndex(['created_at', 'id']));
    }
};
