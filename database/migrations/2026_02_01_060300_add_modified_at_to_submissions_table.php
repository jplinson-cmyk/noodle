<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // When the writer last changed the work. updated_at also moves when staff mark or lock it, and students must not see that.
        Schema::table('submissions', fn (Blueprint $table) => $table->timestamp('modified_at')->nullable());

        DB::table('submissions')->update(['modified_at' => DB::raw('submitted_at')]);
    }

    public function down(): void
    {
        Schema::table('submissions', fn (Blueprint $table) => $table->dropColumn('modified_at'));
    }
};
