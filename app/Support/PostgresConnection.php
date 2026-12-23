<?php

namespace App\Support;

use Closure;
use Exception;
use Illuminate\Database\PostgresConnection as Connection;
use Illuminate\Database\QueryException;
use ReflectionProperty;

/** Keeps what people typed out of database errors, so it reaches no log, failed job or task report. */
final class PostgresConnection extends Connection
{
    protected function run($query, $bindings, Closure $callback)
    {
        try {
            return parent::run($query, $bindings, $callback);
        } catch (QueryException $e) {
            throw self::withoutValues($e);
        }
    }

    /**
     * PostgreSQL says what went wrong in its first line. DETAIL and CONTEXT come below it, in the server's language,
     * and repeat the whole row or key. The query itself, with question marks for the values, stays in the message.
     */
    public static function withoutValues(QueryException $e): QueryException
    {
        // No connection, no row: here the lines below say why.
        if (str_starts_with((string) $e->getCode(), '08')) {
            return $e;
        }

        $error = $e->getPrevious();
        $full = $error->getMessage();
        $first = (string) strtok($full, "\r\n");
        $message = new ReflectionProperty(Exception::class, 'message');

        $message->setValue($e, str_replace($full, $first, $e->getMessage()));
        $message->setValue($error, $first);

        return $e;
    }
}
