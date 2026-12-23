<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('glossaries', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('approves_by_default')->default(true);
            $table->boolean('always_editable')->default(true);
            $table->boolean('allows_duplicates')->default(false);
            $table->boolean('allows_comments')->default(false);
            $table->boolean('auto_links')->default(false);
            $table->string('display_format', 20)->default('dictionary');
            $table->unsignedSmallInteger('per_page')->default(10);
            $table->boolean('shows_alphabet')->default(true);
            $table->boolean('shows_all')->default(true);
            $table->boolean('shows_special')->default(true);
            $table->boolean('allows_print')->default(true);
            $table->timestamps();
        });

        Schema::create('glossary_categories', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('glossaries', 'activity_id')->restrictOnDelete();
            $table->string('name', 150);
            $table->timestamps();

            $table->unique(['activity_id', 'name']);
        });

        Schema::create('glossary_entries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('glossaries', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->string('concept', 200);
            $table->string('sort_key', 200);
            $table->longText('definition');
            $table->boolean('is_approved')->default(false);
            $table->boolean('is_linked')->default(false);
            $table->boolean('is_case_sensitive')->default(false);
            $table->boolean('is_whole_word')->default(false);
            $table->timestamps();
            $table->softDeletes();

            $table->index(['activity_id', 'is_approved', 'sort_key']);
        });

        Schema::create('glossary_aliases', function (Blueprint $table) {
            $table->id();
            $table->foreignId('glossary_entry_id')->constrained()->restrictOnDelete();
            $table->string('name', 200);

            $table->unique(['glossary_entry_id', 'name']);
        });

        Schema::create('glossary_category_entry', function (Blueprint $table) {
            $table->foreignId('glossary_category_id')->constrained()->restrictOnDelete();
            $table->foreignId('glossary_entry_id')->index()->constrained()->restrictOnDelete();

            $table->primary(['glossary_category_id', 'glossary_entry_id']);
        });

        Schema::create('glossary_comments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('glossary_entry_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->text('body');
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('glossary_comments');
        Schema::dropIfExists('glossary_category_entry');
        Schema::dropIfExists('glossary_aliases');
        Schema::dropIfExists('glossary_entries');
        Schema::dropIfExists('glossary_categories');
        Schema::dropIfExists('glossaries');
    }
};
