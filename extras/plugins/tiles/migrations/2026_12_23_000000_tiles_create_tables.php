<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('tiles_courses', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->unique()->constrained()->restrictOnDelete();
            $table->boolean('is_on')->default(false);
            $table->timestamps();
        });

        // Only sections with an icon or a colour that somebody chose.
        Schema::create('tiles_sections', function (Blueprint $table) {
            $table->id();
            $table->foreignId('section_id')->unique()->constrained()->restrictOnDelete();
            $table->string('icon', 40)->nullable();
            $table->string('colour', 20)->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('tiles_sections');
        Schema::dropIfExists('tiles_courses');
    }
};
