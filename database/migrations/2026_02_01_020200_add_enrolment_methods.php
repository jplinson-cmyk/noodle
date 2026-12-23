<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('enrolment_methods', function (Blueprint $table) {
            $table->id();
            $table->foreignId('course_id')->constrained()->restrictOnDelete();
            $table->string('type', 10);
            $table->string('name', 150)->nullable();
            $table->boolean('enabled')->default(true);
            $table->unsignedInteger('position')->default(0);
            // Encrypted as a whole by the model, because it can hold a key or a password.
            $table->text('settings')->nullable();
            $table->timestamps();

            $table->index(['course_id', 'position']);
        });

        Schema::table('enrolments', function (Blueprint $table) {
            $table->string('status', 10)->default('active');
            $table->timestamp('starts_at')->nullable();
            $table->timestamp('ends_at')->nullable();
            $table->timestamp('last_accessed_at')->nullable();
            $table->string('method', 10)->default('manual');
            // Copied from the method when it is switched on or off, so asking who has access needs no join.
            $table->boolean('method_enabled')->default(true);
            $table->timestamp('expiry_warned_at')->nullable();
            $table->foreignId('method_id')->nullable()->index()->constrained('enrolment_methods')->restrictOnDelete();
            $table->foreignId('enrolled_by')->nullable()->index()->constrained('users')->restrictOnDelete();
        });

        Schema::table('activity_completions', function (Blueprint $table) {
            // Set when staff marked this done for the student.
            $table->foreignId('set_by')->nullable()->index()->constrained('users')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('activity_completions', function (Blueprint $table) {
            $table->dropForeign(['set_by']);
            $table->dropIndex(['set_by']);
            $table->dropColumn('set_by');
        });

        Schema::table('enrolments', function (Blueprint $table) {
            $table->dropForeign(['enrolled_by']);
            $table->dropIndex(['enrolled_by']);
            $table->dropColumn('enrolled_by');
            $table->dropForeign(['method_id']);
            $table->dropIndex(['method_id']);
            $table->dropColumn('method_id');
            $table->dropColumn(['status', 'starts_at', 'ends_at', 'last_accessed_at', 'method', 'method_enabled', 'expiry_warned_at']);
        });

        Schema::dropIfExists('enrolment_methods');
    }
};
