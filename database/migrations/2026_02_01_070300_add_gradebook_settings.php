<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('grade_categories', function (Blueprint $table) {
            $table->decimal('min_points', 8, 2)->default(0);
            $table->decimal('pass_points', 8, 2)->nullable();
            $table->boolean('is_visible')->default(true);
            $table->timestamp('hidden_until')->nullable();
            $table->boolean('locked')->default(false);
            $table->boolean('hides_partial_total')->default(false); // used on the course total only
        });

        Schema::table('grade_items', function (Blueprint $table) {
            $table->decimal('min_points', 8, 2)->default(0);
            $table->text('info')->nullable(); // a note for staff
        });

        Schema::table('grades', fn (Blueprint $table) => $table->timestamp('hidden_until')->nullable());
    }

    public function down(): void
    {
        Schema::table('grades', fn (Blueprint $table) => $table->dropColumn('hidden_until'));
        Schema::table('grade_items', fn (Blueprint $table) => $table->dropColumn(['min_points', 'info']));
        Schema::table('grade_categories', fn (Blueprint $table) => $table->dropColumn(['min_points', 'pass_points', 'is_visible', 'hidden_until', 'locked', 'hides_partial_total']));
    }
};
