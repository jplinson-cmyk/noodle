<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('appointments_books', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->unsignedTinyInteger('max_bookings')->default(1);
            $table->unsignedSmallInteger('cancel_hours')->default(24);
            $table->boolean('shows_names')->default(false);
            $table->timestamps();
        });

        Schema::create('appointments_slots', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained()->restrictOnDelete();
            $table->foreignId('host_id')->constrained('users')->restrictOnDelete();
            $table->timestamp('starts_at');
            $table->unsignedSmallInteger('minutes');
            $table->unsignedTinyInteger('places')->default(1);
            $table->string('place', 300)->nullable();
            $table->string('note', 500)->nullable();
            $table->timestamps();

            $table->index(['activity_id', 'starts_at']);
            $table->index(['host_id', 'starts_at']);
        });

        Schema::create('appointments_bookings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('appointments_slot_id')->constrained()->restrictOnDelete();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->string('note', 500)->nullable();
            $table->boolean('attended')->nullable();
            $table->timestamp('reminded_at')->nullable();
            $table->timestamps();

            $table->unique(['appointments_slot_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('appointments_bookings');
        Schema::dropIfExists('appointments_slots');
        Schema::dropIfExists('appointments_books');
    }
};
