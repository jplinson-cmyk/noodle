<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('scales', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->nullable()->index()->constrained()->restrictOnDelete(); // null = every course
            $table->string('name', 150);
            $table->json('words'); // lowest first; a grade is the 1-based place in this list
            $table->text('description')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('grade_letters', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->nullable()->index()->constrained()->restrictOnDelete(); // null = every course
            $table->string('letter', 20);
            $table->decimal('lower_percent', 5, 2);
            $table->timestamps();
        });

        // The row without a parent is the course total itself.
        Schema::create('grade_categories', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->foreignId('parent_id')->nullable()->index()->constrained('grade_categories')->restrictOnDelete();
            $table->string('name', 200)->nullable();
            $table->string('aggregation', 20)->default('natural');
            $table->boolean('exclude_empty')->default(true);
            $table->unsignedSmallInteger('drop_lowest')->default(0);
            $table->unsignedSmallInteger('keep_highest')->default(0);
            $table->decimal('max_points', 8, 2)->default(100);
            $table->decimal('weight', 8, 2)->nullable();
            $table->boolean('extra_credit')->default(false);
            $table->string('display', 20)->nullable();
            $table->unsignedTinyInteger('decimals')->nullable();
            $table->unsignedInteger('position')->default(0);
            $table->timestamps();

            $table->index(['course_id', 'position']);
        });

        Schema::table('grade_items', function (Blueprint $table) {
            $table->decimal('weight', 8, 2)->nullable()->default(null)->change(); // null = worked out from the maximum
        });

        Schema::table('grade_items', function (Blueprint $table) {
            $table->foreignId('category_id')->nullable()->index()->constrained('grade_categories')->restrictOnDelete();
            $table->foreignId('scale_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->string('type', 8)->default('value');
            $table->boolean('extra_credit')->default(false);
            $table->boolean('locked')->default(false);
            $table->timestamp('lock_after')->nullable();
            $table->timestamp('hidden_until')->nullable();
            $table->string('display', 20)->nullable();
            $table->unsignedTinyInteger('decimals')->nullable();
            $table->string('id_number', 100)->nullable();
        });

        Schema::table('grades', function (Blueprint $table) {
            $table->decimal('activity_points', 8, 2)->nullable(); // the activity's own mark, kept while overridden
            $table->boolean('overridden')->default(false);
            $table->boolean('is_filler')->default(false); // a mark given in bulk to an empty cell
            $table->boolean('excluded')->default(false);
            $table->boolean('is_hidden')->default(false);
            $table->boolean('locked')->default(false);
        });

        // Courses that already have marks keep the totals they had.
        DB::table('grade_items')->distinct()->orderBy('course_id')->pluck('course_id')->each(
            fn ($id) => DB::table('grade_categories')->insert([
                'course_id' => $id, 'aggregation' => 'weighted_mean', 'created_at' => now(), 'updated_at' => now(),
            ])
        );

        $quizItems = DB::table('grade_items')->select('id')
            ->whereIn('activity_id', DB::table('activities')->select('id')->where('type', 'quiz'));
        DB::table('grades')->whereNotNull('graded_by')->whereIn('grade_item_id', $quizItems)->update(['overridden' => true]);
        DB::table('grades')->where('overridden', false)->update(['activity_points' => DB::raw('points')]);
    }

    public function down(): void
    {
        Schema::table('grades', fn (Blueprint $table) => $table->dropColumn(['activity_points', 'overridden', 'is_filler', 'excluded', 'is_hidden', 'locked']));
        Schema::table('grade_items', function (Blueprint $table) {
            // SQLite keeps no column that an index still names.
            $table->dropForeign(['category_id']);
            $table->dropForeign(['scale_id']);
            $table->dropIndex(['category_id']);
            $table->dropIndex(['scale_id']);
            $table->dropColumn(['category_id', 'scale_id', 'type', 'extra_credit', 'locked', 'lock_after', 'hidden_until', 'display', 'decimals', 'id_number']);
        });
        Schema::dropIfExists('grade_categories');
        Schema::dropIfExists('grade_letters');
        Schema::dropIfExists('scales');
    }
};
