<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('studytime_days', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->date('day'); // in the time zone of the site
            $table->unsignedSmallInteger('minutes');

            $table->unique(['user_id', 'course_id', 'day']);
            $table->index(['course_id', 'day']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('studytime_days');
    }
};
