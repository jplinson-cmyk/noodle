<?php

namespace App\Support;

/** Cells that no spreadsheet runs as a formula, and the way back. */
final class Csv
{
    /** A quote in front of every place where a formula could begin makes it text. */
    public static function cell(string $text, string $separator = ','): string
    {
        return preg_replace(self::start($separator), "'", $text);
    }

    /** The cell as it was before cell() put its quotes in. */
    public static function plain(string $cell, string $separator = ','): string
    {
        return preg_replace(self::start($separator, "'"), '', $cell);
    }

    /**
     * The start of a cell, and inside it each sign that ends a cell elsewhere: Excel separates with the sign of its region,
     * whatever the file uses. The file's own comma is safe, because PHP puts such a cell between double quotes.
     */
    private static function start(string $separator, string $quote = ''): string
    {
        $ends = $separator === ',' ? ';' : ',;';

        return "/(?:^|(?<=[{$ends}\\t\\r\\n])){$quote}(?='*+[ \"\\x0B\\f]*+[=+\\-@])/";
    }
}
