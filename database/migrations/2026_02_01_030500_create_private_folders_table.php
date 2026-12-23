<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // The files themselves are rows in files, owned by the person, collection "private".
        Schema::create('private_folders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->index()->constrained()->restrictOnDelete();
            $table->foreignId('parent_id')->nullable()->index()->constrained('private_folders')->restrictOnDelete();
            $table->string('name', 100);
            $table->timestamps();
        });

        Schema::create('private_folder_files', function (Blueprint $table) {
            $table->foreignId('file_id')->primary()->constrained()->restrictOnDelete();
            $table->foreignId('folder_id')->index()->constrained('private_folders')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('private_folder_files');
        Schema::dropIfExists('private_folders');
    }
};
