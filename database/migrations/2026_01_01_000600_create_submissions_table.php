<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('submissions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained('assignments', 'activity_id')->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('number')->default(1);
            $table->string('status', 20);
            $table->longText('body')->nullable();
            $table->timestamp('submitted_at')->nullable();
            $table->timestamp('extended_until')->nullable();
            $table->timestamps();

            $table->unique(['activity_id', 'user_id', 'number']);
            $table->index(['activity_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('submissions');
    }
};
