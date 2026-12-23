<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('badges', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->nullable()->index()->constrained()->restrictOnDelete(); // null = a site badge
            $table->string('name', 200);
            $table->text('description');
            $table->string('status', 10)->default('draft'); // draft, active or inactive
            $table->json('criteria')->nullable();
            $table->string('message_subject', 200)->nullable();
            $table->text('message_body')->nullable();
            $table->foreignId('created_by')->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();
        });

        Schema::create('badge_awards', function (Blueprint $table) {
            $table->id();
            $table->foreignId('badge_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('awarded_by')->nullable()->index()->constrained('users')->restrictOnDelete(); // null = automatic
            $table->timestamp('awarded_at');
            $table->boolean('is_public')->default(true);
            $table->string('hash', 40)->unique();
            $table->timestamps();

            $table->unique(['badge_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('badge_awards');
        Schema::dropIfExists('badges');
    }
};
