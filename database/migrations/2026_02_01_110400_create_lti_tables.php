<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('lti_tools', function (Blueprint $table) {
            $table->id();
            // Null = set up by an administrator for every course.
            $table->foreignId('course_id')->nullable()->index()->constrained()->restrictOnDelete();
            $table->string('name', 200);
            $table->text('description')->nullable();
            $table->string('url', 2048);
            $table->string('version', 10)->default('1.3');
            $table->string('consumer_key', 200)->nullable();
            $table->text('secret')->nullable();
            $table->string('client_id', 40)->unique();
            $table->string('login_url', 2048)->nullable();
            $table->json('redirect_urls')->nullable();
            $table->text('custom_params')->nullable();
            $table->string('container', 20)->default('embed');
            $table->boolean('shares_name')->default(false);
            $table->boolean('shares_email')->default(false);
            $table->boolean('accepts_grades')->default(false);
            $table->boolean('is_enabled')->default(true);
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('lti_activities', function (Blueprint $table) {
            $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
            $table->foreignId('lti_tool_id')->index()->constrained()->restrictOnDelete();
            $table->string('url', 2048)->nullable();
            $table->text('custom_params')->nullable();
            $table->string('container', 20)->default('default');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('lti_activities');
        Schema::dropIfExists('lti_tools');
    }
};
