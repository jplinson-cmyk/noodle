<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    // SQLite copies the table for this. Inside a transaction it could not lift the foreign key checks first.
    public $withinTransaction = false;

    public function up(): void
    {
        Schema::table('quiz_answers', fn (Blueprint $table) => $table->decimal('points', 12, 5)->nullable()->change());
    }

    public function down(): void
    {
        Schema::table('quiz_answers', fn (Blueprint $table) => $table->decimal('points', 8, 2)->nullable()->change());
    }
};
