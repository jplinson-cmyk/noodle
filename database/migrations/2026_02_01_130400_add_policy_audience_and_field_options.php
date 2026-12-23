<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('policies', function (Blueprint $table) {
            $table->string('audience', 20)->default('signed_in'); // everyone or signed_in
        });

        Schema::table('profile_fields', function (Blueprint $table) {
            $table->text('default_value')->nullable();
            $table->boolean('unique_values')->default(false);
            $table->boolean('on_signup')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('policies', fn (Blueprint $table) => $table->dropColumn('audience'));
        Schema::table('profile_fields', fn (Blueprint $table) => $table->dropColumn(['default_value', 'unique_values', 'on_signup']));
    }
};
