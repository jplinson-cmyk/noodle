<?php

namespace Tests\Feature\Activities;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class TablesTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_foreign_key_restricts_deletes_and_has_an_index(): void
    {
        $tables = array_filter(
            Schema::getTableListing(schemaQualified: false),
            fn (string $table) => preg_match('/^(feedback|glossar|lesson|lti_)/', $table) === 1,
        );
        $this->assertCount(18, $tables);

        foreach ($tables as $table) {
            $first = array_map(fn (array $index) => $index['columns'][0], Schema::getIndexes($table));

            foreach (Schema::getForeignKeys($table) as $key) {
                $this->assertSame('restrict', $key['on_delete'], $table.'.'.$key['columns'][0]);
                $this->assertContains($key['columns'][0], $first, $table.'.'.$key['columns'][0].' has no index');
            }
        }
    }
}
