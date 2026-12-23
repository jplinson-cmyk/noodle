<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->string('site_role', 20)->default('member');
            $table->string('timezone', 64)->nullable();
            $table->boolean('email_notifications')->default(true);
            $table->timestamp('suspended_at')->nullable();
            $table->timestamp('erased_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropColumn(['site_role', 'timezone', 'email_notifications', 'suspended_at', 'erased_at']);
        });
    }
};
