<?php

namespace Tests\Feature\Postgres;

use Closure;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\RefreshDatabaseState;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Laravel\SerializableClosure\SerializableClosure;
use Tests\TestCase;
use Throwable;

/** Two people at the same moment, on two real connections. SQLite lets one writer in at a time, so it cannot show this. */
abstract class SameMomentTestCase extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        if (getenv('DB_CONNECTION') !== 'pgsql') {
            $this->markTestSkipped('SQLite lets one writer in at a time.');
        }

        parent::setUp();

        config(['database.connections.second' => config('database.connections.pgsql')]);
    }

    /** Nothing is rolled back here, because the second connection has to see it. The tables are emptied instead. */
    public function beginDatabaseTransaction(): void
    {
        $this->beforeApplicationDestroyed(function () {
            DB::purge('second');
            DB::rollBack(0);
            $tables = DB::table('pg_tables')->where('schemaname', 'public')->where('tablename', '!=', 'migrations')->pluck('tablename')->all();

            // Round by round, because a table can only be emptied after the ones that point to it. Much faster than truncate.
            for ($round = 0; $tables && $round < 20; $round++) {
                $tables = array_filter($tables, fn (string $table) => rescue(fn () => DB::table($table)->delete() < 0, true, false));
            }

            RefreshDatabaseState::$migrated = $tables === [];
            DB::disconnect();
        });
    }

    /**
     * $second comes in while $first is just past its first (or $nth) query that contains $after.
     * When a lock makes $second wait, it runs right after $first. Returns whether it had to wait.
     */
    protected function during(Closure $first, string $after, Closure $second, int $nth = 1): bool
    {
        $waited = null;

        DB::listen(function (QueryExecuted $query) use ($after, $second, &$waited, &$nth) {
            if ($waited !== null || ! str_contains($query->sql, $after) || --$nth > 0) {
                return;
            }

            $waited = false;
            DB::setDefaultConnection('second');

            try {
                DB::statement("set lock_timeout = '300ms'");
                $second();
            } catch (QueryException $e) {
                $waited = $e->getCode() === '55P03' ?: throw $e;
            } finally {
                DB::setDefaultConnection('pgsql');
            }
        });

        $first();
        $this->assertNotNull($waited, "No query contained: {$after}");
        $waited && $second();

        return $waited;
    }

    /**
     * Runs $there in a second process, and both stop after their first lock until the other has one too.
     *
     * @return list<string> what went wrong on each side
     */
    protected function cross(Closure $here, string $hereAfter, Closure $there, string $thereAfter): array
    {
        $child = Process::path(base_path())->timeout(90)->env([
            'LARAVEL_INVOKABLE_CLOSURE' => base64_encode(serialize(new SerializableClosure(static function () use ($there, $thereAfter) {
                self::stop(2, $thereAfter);
                DB::select('select pg_advisory_lock(3)');
                echo 'RESULT['.self::outcome($there).']';
            }))),
        ])->start([PHP_BINARY, 'artisan', 'invoke-serialized-closure']);

        $this->assertTrue(self::wait(3, 60), 'The second process did not start: '.$child->latestOutput().$child->latestErrorOutput());
        self::stop(1, $hereAfter);
        $mine = self::outcome($here);
        DB::select('select pg_advisory_unlock_all()');
        $output = $child->wait()->output();
        $this->assertSame(1, preg_match('/RESULT\[(.*?)\]/s', $output, $found), $output);

        return array_values(array_filter([$mine, $found[1]]));
    }

    private static function stop(int $me, string $after): void
    {
        $stopped = false;

        DB::listen(static function (QueryExecuted $query) use ($me, $after, &$stopped) {
            if (! $stopped && str_contains($query->sql, $after)) {
                $stopped = true;
                DB::select('select pg_advisory_lock(?)', [$me]);
                self::wait(3 - $me, 4);
            }
        });
    }

    private static function wait(int $lock, int $seconds): bool
    {
        for ($end = microtime(true) + $seconds; microtime(true) < $end; usleep(50_000)) {
            if (DB::select("select 1 from pg_locks where locktype = 'advisory' and granted and objid = ? and database = (select oid from pg_database where datname = current_database())", [$lock])) {
                return true;
            }
        }

        return false;
    }

    private static function outcome(Closure $do): string
    {
        try {
            $do();

            return '';
        } catch (Throwable $e) {
            return class_basename($e).': '.str_replace(['[', ']'], '', strtok($e->getMessage(), "\n"));
        }
    }
}
