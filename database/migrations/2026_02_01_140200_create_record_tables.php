<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('record_sets', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('needs_approval')->default(false);
            $table->boolean('edit_approved')->default(false);
            $table->boolean('allows_comments')->default(false);
            $table->unsignedSmallInteger('entries_to_complete')->default(0);
            $table->unsignedSmallInteger('entries_to_view')->default(0);
            $table->unsignedSmallInteger('max_entries')->default(0);
            $table->timestamp('read_only_from')->nullable();
            $table->timestamp('read_only_until')->nullable();
            // A field id, "added", "changed" or "author".
            $table->string('sort_by', 20)->default('added');
            $table->boolean('sort_descending')->default(false);
            $table->text('list_template')->nullable();
            $table->text('single_template')->nullable();
            $table->timestamps();
        });

        Schema::create('record_fields', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('record_sets', 'activity_id')->restrictOnDelete();
            $table->string('type', 20);
            $table->string('name', 100);
            $table->string('description')->nullable();
            $table->boolean('is_required')->default(false);
            $table->json('choices')->nullable();
            $table->unsignedInteger('position');
            $table->timestamps();
            $table->softDeletes();

            $table->index(['activity_id', 'position']);
        });

        Schema::create('records', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('record_sets', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('group_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->boolean('is_approved')->default(false);
            $table->timestamps();
            $table->softDeletes();

            $table->index(['activity_id', 'is_approved', 'created_at']);
        });

        Schema::create('record_values', function (Blueprint $table) {
            $table->id();
            $table->foreignId('record_id')->constrained()->restrictOnDelete();
            $table->foreignId('record_field_id')->index()->constrained()->restrictOnDelete();
            $table->text('value');
            $table->timestamps();

            $table->unique(['record_id', 'record_field_id']);
        });

        Schema::create('record_comments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('record_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->text('body');
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('record_comments');
        Schema::dropIfExists('record_values');
        Schema::dropIfExists('records');
        Schema::dropIfExists('record_fields');
        Schema::dropIfExists('record_sets');
    }
};
