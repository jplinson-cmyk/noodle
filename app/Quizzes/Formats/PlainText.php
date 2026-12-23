<?php

namespace App\Quizzes\Formats;

/** Question files often hold HTML. Noodle keeps Markdown. */
class PlainText
{
    // shortcut: tables, pictures and lists inside lists lose their layout. Use a real converter if teachers miss them.
    public static function fromHtml(string $html): string
    {
        $text = preg_replace(
            ['/\s+/u', '/<(br|\/p|\/div|\/h[1-6]|\/tr)\b[^>]*>/i', '/<li\b[^>]*>/i', '/<\/?(strong|b)>/i', '/<\/?(em|i)>/i'],
            [' ', "\n\n", "\n- ", '**', '_'],
            $html,
        );
        $text = html_entity_decode(strip_tags($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');

        return trim(preg_replace(['/[ \x{00A0}]*\n[ \x{00A0}]*/u', '/\n{3,}/'], ["\n", "\n\n"], $text));
    }
}
