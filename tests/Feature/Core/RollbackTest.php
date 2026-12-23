<?php

namespace Tests\Feature\Core;

use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class RollbackTest extends TestCase
{
    use DatabaseMigrations;

    public function test_every_migration_can_be_undone_and_run_again(): void
    {
        $tables = Schema::getTableListing();

        $this->artisan('migrate:rollback')->assertSuccessful();
        $this->assertCount(1, Schema::getTableListing(), 'only the migrations table is left');

        $this->artisan('migrate')->assertSuccessful();
        $this->assertSame($tables, Schema::getTableListing());
    }
}
