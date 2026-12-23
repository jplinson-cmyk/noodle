<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('lesson_attempts', function (Blueprint $table) {
            // Staff trying the lesson out. Never counted, marked or reported.
            $table->boolean('is_preview')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('lesson_attempts', function (Blueprint $table) {
            $table->dropColumn('is_preview');
        });
    }
};
