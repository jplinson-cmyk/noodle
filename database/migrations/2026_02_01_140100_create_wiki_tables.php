<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('wikis', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('mode', 20)->default('collaborative');
            $table->string('first_page', 200);
            $table->timestamps();
        });

        Schema::create('wiki_pages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('wikis', 'activity_id')->restrictOnDelete();
            $table->foreignId('group_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->nullable()->index()->constrained()->restrictOnDelete();
            // "all", "g12" or "u34". Nullable columns cannot keep titles unique inside one wiki.
            $table->string('space', 30);
            $table->string('title', 200);
            $table->string('title_key', 240);
            $table->foreignId('locked_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->timestamp('locked_at')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->unique(['activity_id', 'space', 'title_key']);
        });

        Schema::create('wiki_versions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('wiki_page_id')->constrained()->restrictOnDelete();
            $table->unsignedInteger('number');
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->longText('body');
            $table->timestamps();

            $table->unique(['wiki_page_id', 'number']);
        });

        Schema::create('wiki_comments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('wiki_page_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->text('body');
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('wiki_comments');
        Schema::dropIfExists('wiki_versions');
        Schema::dropIfExists('wiki_pages');
        Schema::dropIfExists('wikis');
    }
};
