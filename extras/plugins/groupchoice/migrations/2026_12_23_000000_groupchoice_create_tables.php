<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('groupchoice_choices', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->boolean('may_change')->default(true);
            $table->string('shows', 10)->default('counts');
            $table->timestamps();
        });

        Schema::create('groupchoice_options', function (Blueprint $table) {
            $table->id();
            $table->foreignId('activity_id')->constrained()->restrictOnDelete();
            $table->foreignId('group_id')->index()->constrained()->restrictOnDelete();
            $table->unsignedSmallInteger('places')->nullable();

            $table->unique(['activity_id', 'group_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('groupchoice_options');
        Schema::dropIfExists('groupchoice_choices');
    }
};
