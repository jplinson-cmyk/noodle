<?php

namespace Tests\Feature\Postgres;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** PostgreSQL makes no index for a foreign key by itself, so a new table can forget one without anybody noticing. */
class IndexTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_link_to_another_table_and_every_busy_search_has_an_index(): void
    {
        $searched = ['grades' => ['hidden_until'], 'lesson_attempts' => ['finished_at'], 'audit_events' => ['created_at']];
        $missing = [];

        foreach (Schema::getTableListing(schemaQualified: false) as $table) {
            $first = array_map(fn (array $index) => $index['columns'][0], Schema::getIndexes($table));
            $links = array_map(fn (array $key) => $key['columns'][0], Schema::getForeignKeys($table));

            foreach (array_diff([...$links, ...$searched[$table] ?? []], $first) as $column) {
                $missing[] = "$table.$column";
            }
        }

        $this->assertSame([], $missing);
    }
}
