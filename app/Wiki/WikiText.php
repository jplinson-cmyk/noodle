<?php

namespace App\Wiki;

use App\Models\Activity;
use App\Support\Markdown;
use Illuminate\Support\HtmlString;
use Illuminate\Support\Str;

/** Wiki text is Markdown with links to other pages: [[Page name]] or [[Page name|words to show]]. */
final class WikiText
{
    private const LINK = '/\[\[([^\[\]|\n]{1,'.WikiPages::TITLE_LENGTH.'})(?:\|([^\[\]\n]{1,200}))?\]\]/u';

    public static function render(string $body, Activity $activity, string $space): HtmlString
    {
        $written = WikiPages::in($activity, $space)->whereIn('title_key', array_map(strval(...), array_keys(self::links($body))))->pluck('title_key')->flip();

        // Only the text between tags, never inside code or another link.
        $plain = (string) Markdown::render($body);
        $parts = preg_split('~(<(pre|code|a)\b.*?</\2>|<[^>]*>)~s', $plain, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_OFFSET_CAPTURE);

        if ($parts === false) {
            return new HtmlString($plain); // too complex to look for links in
        }

        $html = '';
        $end = 0;

        foreach ($parts as [$part, $at]) {
            if ($at < $end) {
                continue; // the tag name captured a second time
            }

            $end = $at + strlen($part);
            $html .= str_starts_with($part, '<') ? $part : preg_replace_callback(self::LINK, function (array $link) use ($activity, $space, $written) {
                $title = Str::squish(html_entity_decode($link[1], ENT_QUOTES | ENT_HTML5));

                return $title === '' ? $link[0] : trim(view('livewire.wiki.link', [
                    'url' => WikiPages::url($activity, $space, $title),
                    'label' => html_entity_decode($link[2] ?? $link[1], ENT_QUOTES | ENT_HTML5),
                    'written' => $written->has(WikiPages::key($title)),
                ])->render());
            }, $part);
        }

        return new HtmlString($html);
    }

    /** @return array<string, string> the pages this text links to: title key => title */
    public static function links(string $body): array
    {
        preg_match_all(self::LINK, preg_replace('/(`+).*?\1/s', '', $body) ?? $body, $found);

        return collect($found[1])->map(fn (string $title) => Str::squish($title))->filter()
            ->keyBy(fn (string $title) => WikiPages::key($title))->all();
    }
}
