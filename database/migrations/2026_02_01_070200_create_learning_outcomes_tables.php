<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('outcomes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('scale_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->string('name', 200);
            $table->string('short_name', 60);
            $table->text('description')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('activity_outcome', function (Blueprint $table) {
            $table->id();
            $table->foreignId('outcome_id')->constrained()->restrictOnDelete();
            $table->foreignId('activity_id')->index()->constrained()->restrictOnDelete();

            $table->unique(['outcome_id', 'activity_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('activity_outcome');
        Schema::dropIfExists('outcomes');
    }
};
