<?php

namespace App\Glossary;

use App\Models\Activity;
use App\Models\Course;
use App\Models\GlossaryEntry;
use App\Models\User;
use App\Support\Markdown;
use Illuminate\Support\HtmlString;
use Illuminate\Support\Str;

/** Links glossary words where they appear in the text of a course: the first time in each text. */
final class AutoLink
{
    public static function render(?string $text, Course $course, User $user, ?int $except = null): HtmlString
    {
        $plain = Markdown::render($text);
        $html = (string) $plain;
        $flat = Str::lower(Str::squish($html));
        // Only words that are really there go into the pattern.
        $terms = array_values(array_filter(self::terms($course, $user), fn (array $term) => $term['id'] !== $except && str_contains($flat, Str::lower($term['name']))));

        if ($terms === []) {
            return $plain;
        }

        $words = array_map(function (array $term, int $index): string {
            $word = str_replace(' ', '\s+', preg_quote($term['name'], '~'));

            return "(*MARK:{$index})"
                .($term['whole'] ? '(?<![\p{L}\p{N}])' : '')
                .($term['exact'] ? $word : "(?i:{$word})")
                .($term['whole'] ? '(?![\p{L}\p{N}])' : '');
        }, $terms, array_keys($terms));
        $pattern = '~&#?\w+;(*SKIP)(*FAIL)|'.implode('|', $words).'~u';
        $done = [];

        // Only text between tags, never in code, a heading or another link.
        $linked = preg_replace_callback('~<(pre|code|a|h[1-6])\b.*?</\1>|<[^>]*>|[^<]+~s', function (array $part) use ($pattern, $terms, &$done) {
            return $part[0][0] === '<' ? $part[0] : preg_replace_callback($pattern, function (array $found) use ($terms, &$done) {
                $term = $terms[(int) $found['MARK']];

                if (isset($done[$term['id']])) {
                    return $found[0];
                }

                $done[$term['id']] = true;

                return '<a href="'.e(route('glossary.entry', [$term['activity'], $term['id']])).'" class="decoration-dotted">'.$found[0].'</a>';
            }, $part[0]) ?? $part[0];
        }, $html);

        return new HtmlString($linked ?? $html);
    }

    /**
     * Longest first, so "black hole" wins from "hole".
     * shortcut: reads every linked word of the course once a page, cache them when a course has tens of thousands.
     *
     * @return list<array{id: int, activity: int, name: string, exact: bool, whole: bool}>
     */
    private static function terms(Course $course, User $user): array
    {
        return once(function () use ($course, $user) {
            $glossaries = Activity::where('course_id', $course->id)->where('type', 'glossary')->visibleTo($user)->get()
                ->filter(fn (Activity $activity) => $user->can('view', $activity->setRelation('course', $course)));

            $entries = GlossaryEntry::whereIn('activity_id', $glossaries->modelKeys())->where('is_linked', true)->where('is_approved', true)->orderBy('glossary_entries.id');
            $columns = ['glossary_entries.id', 'activity_id', 'is_case_sensitive', 'is_whole_word'];

            // Plain rows without the definitions, because there can be thousands.
            return $entries->clone()->toBase()->get([...$columns, 'concept as name'])
                ->concat($entries->join('glossary_aliases', 'glossary_entry_id', '=', 'glossary_entries.id')->toBase()->get([...$columns, 'glossary_aliases.name']))
                ->map(fn (object $row) => [
                    'id' => (int) $row->id, 'activity' => (int) $row->activity_id,
                    // Written the way Markdown writes text.
                    'name' => htmlspecialchars(Str::squish($row->name), ENT_COMPAT),
                    'exact' => (bool) $row->is_case_sensitive, 'whole' => (bool) $row->is_whole_word,
                ])
                ->sortByDesc(fn (array $term) => Str::length($term['name']))->values()->all();
        });
    }
}
