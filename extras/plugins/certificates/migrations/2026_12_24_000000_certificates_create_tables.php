<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('certificates', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->string('title', 200);
            $table->text('body');
            $table->string('signer_name', 100)->nullable();
            $table->string('signer_role', 100)->nullable();
            $table->string('design', 20)->default('frame');
            $table->string('orientation', 10)->default('landscape');
            $table->string('waits_for', 10)->default('access');
            $table->boolean('shows_grade')->default(false);
            $table->timestamps();
        });

        Schema::create('certificates_issued', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->string('code', 16)->unique();
            $table->string('student_name')->nullable();
            $table->string('course_title', 200);
            $table->string('grade_text', 50)->nullable();
            $table->timestamp('issued_at');
            $table->timestamp('withdrawn_at')->nullable();
            $table->foreignId('withdrawn_by')->nullable()->constrained('users')->restrictOnDelete();

            $table->unique(['activity_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('certificates_issued');
        Schema::dropIfExists('certificates');
    }
};
