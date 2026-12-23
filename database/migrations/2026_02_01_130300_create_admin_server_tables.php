<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('backups', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->foreignId('created_by')->nullable()->index()->constrained('users')->restrictOnDelete(); // null = automatic
            $table->string('path')->nullable(); // private disk
            $table->unsignedBigInteger('size')->nullable();
            $table->string('status', 20)->default('queued'); // queued, done or failed
            $table->json('options')->nullable();
            $table->text('error')->nullable();
            $table->timestamp('created_at')->nullable();
            $table->timestamp('finished_at')->nullable();

            $table->index(['course_id', 'created_at']);
        });

        Schema::create('scheduled_runs', function (Blueprint $table) {
            $table->id();
            $table->string('task', 150);
            $table->timestamp('started_at');
            $table->timestamp('finished_at')->nullable();
            $table->boolean('ok')->nullable();
            $table->text('output')->nullable();

            $table->index(['task', 'started_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('scheduled_runs');
        Schema::dropIfExists('backups');
    }
};
