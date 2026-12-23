<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cohorts', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('code', 100)->nullable()->unique();
            $table->text('description')->nullable();
            $table->boolean('visible')->default(true);
            $table->timestamps();
        });

        Schema::create('cohort_members', function (Blueprint $table) {
            $table->id();
            $table->foreignId('cohort_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('added_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->timestamp('created_at')->nullable();

            $table->unique(['cohort_id', 'user_id']);
        });

        Schema::create('profile_fields', function (Blueprint $table) {
            $table->id();
            $table->string('shortname', 50)->unique();
            $table->string('name', 150);
            $table->string('type', 20); // text, textarea, checkbox, menu or date
            $table->json('options')->nullable();
            $table->boolean('required')->default(false);
            $table->boolean('locked')->default(false);
            $table->string('visibility', 20)->default('user'); // hidden, user or everyone
            $table->unsignedInteger('position')->default(0);
            $table->timestamps();
        });

        Schema::create('profile_values', function (Blueprint $table) {
            $table->id();
            $table->foreignId('profile_field_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->text('value');
            $table->timestamps();

            $table->unique(['profile_field_id', 'user_id']);
        });

        Schema::create('policies', function (Blueprint $table) {
            $table->id();
            $table->string('title', 150);
            $table->string('type', 20)->default('site'); // site, privacy or other
            $table->text('summary')->nullable();
            $table->longText('body');
            $table->boolean('optional')->default(false);
            $table->string('status', 20)->default('draft'); // draft, active or inactive
            $table->unsignedInteger('version')->default(1);
            $table->timestamps();
        });

        Schema::create('policy_agreements', function (Blueprint $table) {
            $table->id();
            $table->foreignId('policy_id')->constrained()->restrictOnDelete();
            $table->unsignedInteger('version');
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->timestamp('agreed_at');

            $table->unique(['policy_id', 'version', 'user_id']);
        });

        Schema::create('data_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('requested_by')->index()->constrained('users')->restrictOnDelete();
            $table->foreignId('handled_by')->nullable()->index()->constrained('users')->restrictOnDelete();
            $table->string('type', 20); // export or erase
            $table->string('status', 20)->default('pending'); // pending, processing, complete, rejected, failed or expired
            $table->text('note')->nullable();
            $table->string('path')->nullable(); // private disk
            $table->timestamp('completed_at')->nullable();
            $table->timestamps();

            $table->index(['status', 'created_at']);
        });
    }

    public function down(): void
    {
        foreach (['data_requests', 'policy_agreements', 'policies', 'profile_values', 'profile_fields', 'cohort_members', 'cohorts'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
