<?php

namespace App\Support;

use Illuminate\Support\HtmlString;
use Illuminate\Support\Str;

final class Markdown
{
    /** Raw HTML and unsafe links are removed, so the result is safe to print. */
    public static function render(?string $text): HtmlString
    {
        $text = (string) $text;
        // "strip" removes only the tags, so what is between them would show as text. Code samples (first three parts) keep theirs.
        $text = preg_replace('/(?:(?<!`)(`++).*?(?<!`)\1(?!`)|~{3,}.*?~{3,}|^(?: {4}|\t)[^\n]*)(*SKIP)(*FAIL)|<(script|style)\b[^>]*>.*?<\/\2\s*>/ims', '', $text) ?? $text;

        return new HtmlString(Str::markdown($text, [
            'html_input' => 'strip',
            'allow_unsafe_links' => false,
            'max_nesting_level' => 50,
        ]));
    }
}
