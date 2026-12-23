<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('files', function (Blueprint $table) {
            $table->id();
            $table->morphs('attachable');
            $table->string('collection', 30);
            $table->string('disk', 20);
            $table->string('path')->unique();
            $table->string('name');
            $table->string('mime', 127);
            $table->unsignedBigInteger('size');
            $table->foreignId('uploaded_by')->index()->constrained('users')->restrictOnDelete();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('files');
    }
};
