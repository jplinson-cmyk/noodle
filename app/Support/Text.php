<?php

namespace App\Support;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/** Text from outside, made fit for PostgreSQL: it refuses broken letters and silently drops everything after a zero byte. */
final class Text
{
    public static function clean(string $text): string
    {
        return str_replace("\0", '', mb_scrub($text, 'UTF-8'));
    }

    /** What an uploaded text file says. One saved by an older program is not UTF-8. */
    public static function ofFile(string $bytes): string
    {
        $text = str_starts_with($bytes, "\u{FEFF}") ? substr($bytes, 3) : $bytes;

        return self::clean(mb_check_encoding($text, 'UTF-8') ? $text : mb_convert_encoding($text, 'UTF-8', 'Windows-1252'));
    }

    /**
     * Like whereLike(), but %, _ and \ in the text stand for themselves. Databases differ on the usual escape sign, so it names its own.
     *
     * @param  Builder<covariant Model>  $query
     * @param  literal-string  $column
     * @return Builder<covariant Model>
     */
    public static function contains(Builder $query, string $column, string $text): Builder
    {
        $like = DB::getDriverName() === 'pgsql' ? 'ILIKE' : 'LIKE';

        return $query->whereRaw("{$column} {$like} ? ESCAPE '!'", ['%'.preg_replace('/[!%_]/', '!$0', $text).'%']);
    }
}
