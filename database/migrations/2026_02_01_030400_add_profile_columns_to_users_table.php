<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const COLUMNS = [
        'country', 'city', 'description', 'interests', 'web_page', 'phone', 'email_visibility', 'avatar_file_id',
        'avatar_description', 'calendar_token', 'first_login_at', 'last_login_at', 'last_access_at',
    ];

    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->string('country', 2)->nullable();
            $table->string('city', 120)->nullable();
            $table->text('description')->nullable();
            $table->json('interests')->nullable();
            $table->string('web_page', 255)->nullable();
            $table->string('phone', 30)->nullable();
            $table->string('email_visibility', 10)->default('course'); // hidden, course or everyone
            // Kept here so a list of people needs no extra query. No foreign key: files already point at users.
            $table->unsignedBigInteger('avatar_file_id')->nullable();
            $table->string('avatar_description', 200)->nullable();
            $table->string('calendar_token', 64)->nullable();
            $table->timestamp('first_login_at')->nullable();
            $table->timestamp('last_login_at')->nullable();
            $table->timestamp('last_access_at')->nullable();

            $table->unique('calendar_token');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique(['calendar_token']);
        });
        Schema::table('users', function (Blueprint $table) {
            $table->dropColumn(self::COLUMNS);
        });
    }
};
