<?php

namespace App\Personal;

use Illuminate\Support\Str;

final class Tags
{
    /** @return list<string> from words typed with commas between them */
    public static function parse(?string $text): array
    {
        return collect(explode(',', (string) $text))
            ->map(fn (string $tag) => Str::limit(Str::squish($tag), 50, ''))
            ->filter()
            ->unique(fn (string $tag) => Str::lower($tag))
            ->values()
            ->all();
    }
}
