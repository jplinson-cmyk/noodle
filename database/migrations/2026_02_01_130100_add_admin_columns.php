<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->boolean('must_change_password')->default(false);
            // Encrypted by Fortify.
            $table->text('two_factor_secret')->nullable();
            $table->text('two_factor_recovery_codes')->nullable();
            $table->timestamp('two_factor_confirmed_at')->nullable();
        });

        Schema::table('categories', function (Blueprint $table) {
            $table->boolean('visible')->default(true);
            $table->string('idnumber', 100)->nullable()->unique();
            $table->text('description')->nullable();
        });

        Schema::table('courses', function (Blueprint $table) {
            // Set while a course is unpublished only because its category is hidden, so showing the category brings it back.
            $table->boolean('hidden_by_category')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('courses', function (Blueprint $table) {
            $table->dropColumn('hidden_by_category');
        });
        Schema::table('categories', function (Blueprint $table) {
            $table->dropUnique(['idnumber']);
        });
        Schema::table('categories', function (Blueprint $table) {
            $table->dropColumn(['visible', 'idnumber', 'description']);
        });
        Schema::table('users', function (Blueprint $table) {
            $table->dropColumn(['must_change_password', 'two_factor_secret', 'two_factor_recovery_codes', 'two_factor_confirmed_at']);
        });
    }
};
