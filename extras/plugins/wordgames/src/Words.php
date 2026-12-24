<?php

namespace Addons\Wordgames;

use App\Models\GlossaryEntry;
use App\Support\Markdown;
use App\Support\Text;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Normalizer;

/** The teacher's list: one word with its clue on each line, with an equals sign between them. */
final class Words
{
    public const int MAX = 200;

    public const int LONGEST = 30;

    public const int LONGEST_CLUE = 300;

    /**
     * @return list<array{word: string, clue: string}>
     *
     * @throws ValidationException that names the line
     */
    public static function parse(string $text): array
    {
        $words = $lines = $clues = [];

        foreach (preg_split('/\R/u', Text::clean($text)) as $index => $line) {
            if (trim($line) === '') {
                continue;
            }

            [$word, $clue] = array_map(Str::squish(...), explode('=', $line, 2) + [1 => '']);
            $word = Normalizer::normalize($word);
            $key = self::key($word);
            $clueKey = mb_strtolower($clue);
            $at = ['line' => $index + 1];

            $problem = match (true) {
                $word === '' || $clue === '' => __('Line :line: write a word, an equals sign and a clue.', $at),
                count(self::letters($word)) < 2 => __('Line :line: a word needs at least 2 letters.', $at),
                mb_strlen($word) > self::LONGEST => __('Line :line: a word can have :max letters at most.', $at + ['max' => self::LONGEST]),
                mb_strlen($clue) > self::LONGEST_CLUE => __('Line :line: a clue can have :max letters at most.', $at + ['max' => self::LONGEST_CLUE]),
                isset($lines[$key]) => __('Line :line: this word is on line :other too.', $at + ['other' => $lines[$key]]),
                isset($clues[$clueKey]) => __('Line :line: this clue is on line :other too.', $at + ['other' => $clues[$clueKey]]),
                count($words) === self::MAX => __('A list can have :max words at most.', ['max' => self::MAX]),
                default => null,
            };

            if ($problem !== null) {
                throw ValidationException::withMessages(['settings.words' => $problem]);
            }

            $lines[$key] = $clues[$clueKey] = $index + 1;
            $words[] = ['word' => $word, 'clue' => $clue];
        }

        return $words;
    }

    /**
     * The letters and numbers of a word in small letters, without the spaces and signs between them. A letter with its
     * accents is one letter, in every script.
     *
     * @return list<string>
     */
    public static function letters(string $word): array
    {
        return array_map(mb_strtolower(...), array_values(array_filter(self::signs($word), self::isLetter(...))));
    }

    /** @return list<string> every sign that is seen as one */
    public static function signs(string $word): array
    {
        preg_match_all('/\X/u', (string) Normalizer::normalize($word), $signs);

        return $signs[0];
    }

    public static function isLetter(string $sign): bool
    {
        return preg_match('/^[\p{L}\p{N}]/u', $sign) === 1;
    }

    /** Two words with the same key are the same word in a game. */
    public static function key(string $word): string
    {
        return implode('', self::letters($word));
    }

    /**
     * The list with the entries of a glossary added to it: approved ones of one word, that are not in the list yet.
     *
     * @return array{string, int} the new list and how many were added
     */
    public static function fromGlossary(string $list, int $activityId): array
    {
        $lines = array_filter(preg_split('/\R/u', Text::clean($list)), fn (string $line) => trim($line) !== '');
        $known = array_flip(array_map(fn (string $line) => self::key(Str::before($line, '=')), $lines));
        $added = 0;

        foreach (GlossaryEntry::where('activity_id', $activityId)->where('is_approved', true)->orderBy('sort_key')->orderBy('id')->lazy(200) as $entry) {
            $word = trim($entry->concept);
            $clue = Str::limit(Str::squish(html_entity_decode(strip_tags((string) Markdown::render($entry->definition)), ENT_QUOTES)), self::LONGEST_CLUE, '');

            if (count($lines) >= self::MAX) {
                break;
            }

            if ($clue === '' || mb_strlen($word) > self::LONGEST || preg_match('/[\s=]/u', $word) || count(self::letters($word)) < 2 || isset($known[self::key($word)])) {
                continue;
            }

            $known[self::key($word)] = true;
            $lines[] = "{$word} = {$clue}";
            $added++;
        }

        return [implode("\n", $lines), $added];
    }
}
