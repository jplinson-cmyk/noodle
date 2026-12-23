<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('pages', function (Blueprint $table) {
            $table->boolean('show_title')->default(true);
            $table->boolean('show_description')->default(true);
            $table->boolean('show_modified')->default(true);
        });

        Schema::table('links', function (Blueprint $table) {
            $table->string('display', 10)->default('auto');
        });

        Schema::table('files', function (Blueprint $table) {
            $table->string('folder')->nullable();
        });

        Schema::create('file_resources', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('display', 10)->default('auto');
            $table->boolean('show_size')->default(false);
            $table->boolean('show_type')->default(false);
            $table->boolean('show_date')->default(false);
            $table->timestamps();
        });

        Schema::create('folders', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('inline')->default(false);
            $table->boolean('show_expanded')->default(true);
            $table->boolean('show_download')->default(true);
            $table->timestamps();
        });

        Schema::create('books', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('numbering', 10)->default('numbers');
            $table->boolean('custom_titles')->default(false);
            $table->timestamps();
        });

        // A flat list: a subchapter belongs to the nearest chapter above it.
        Schema::create('book_chapters', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('books', 'activity_id')->restrictOnDelete();
            $table->string('title');
            $table->longText('body');
            $table->unsignedInteger('position');
            $table->boolean('is_subchapter')->default(false);
            $table->boolean('is_hidden')->default(false);
            $table->timestamps();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('choices', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('layout', 10)->default('vertical');
            $table->boolean('allow_update')->default(false);
            $table->boolean('multiple')->default(false);
            $table->boolean('limit_answers')->default(false);
            $table->string('publish', 10)->default('never');
            $table->boolean('show_names')->default(false);
            $table->boolean('show_unanswered')->default(false);
            $table->boolean('include_inactive')->default(false);
            $table->timestamps();
        });

        Schema::create('choice_options', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('choices', 'activity_id')->restrictOnDelete();
            $table->string('text', 500);
            $table->unsignedInteger('max_answers')->default(0);
            $table->unsignedInteger('position');
            $table->timestamps();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('choice_answers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('choices', 'activity_id')->restrictOnDelete();
            $table->foreignId('choice_option_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamps();

            $table->unique(['choice_option_id', 'user_id']);
            $table->index(['activity_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('choice_answers');
        Schema::dropIfExists('choice_options');
        Schema::dropIfExists('choices');
        Schema::dropIfExists('book_chapters');
        Schema::dropIfExists('books');
        Schema::dropIfExists('folders');
        Schema::dropIfExists('file_resources');

        Schema::table('files', fn (Blueprint $table) => $table->dropColumn('folder'));
        Schema::table('links', fn (Blueprint $table) => $table->dropColumn('display'));
        Schema::table('pages', fn (Blueprint $table) => $table->dropColumn(['show_title', 'show_description', 'show_modified']));
    }
};
