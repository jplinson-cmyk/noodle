<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('lti_tools', function (Blueprint $table) {
            // How an LTI 1.3 tool proves who it is when it sends grades.
            $table->text('public_key')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('lti_tools', function (Blueprint $table) {
            $table->dropColumn('public_key');
        });
    }
};
