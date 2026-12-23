<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('lessons', function (Blueprint $table) {
            // Offered at the end of the lesson.
            $table->foreignId('next_activity_id')->nullable()->index()->constrained('activities')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('lessons', function (Blueprint $table) {
            $table->dropForeign(['next_activity_id']);
            $table->dropIndex(['next_activity_id']);
            $table->dropColumn('next_activity_id');
        });
    }
};
