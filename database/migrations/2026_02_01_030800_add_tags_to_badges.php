<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('badges', fn (Blueprint $table) => $table->json('tags')->nullable()); // list of words
    }

    public function down(): void
    {
        Schema::table('badges', fn (Blueprint $table) => $table->dropColumn('tags'));
    }
};
