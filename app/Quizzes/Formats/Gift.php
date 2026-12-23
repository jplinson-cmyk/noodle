<?php

namespace App\Quizzes\Formats;

use Illuminate\Support\Str;
use InvalidArgumentException;

/**
 * GIFT text files. Questions are separated by blank lines: ::Name:: Text {=right ~wrong #feedback ####general feedback}
 */
class Gift implements QuestionFormat
{
    /** Characters written with a backslash, kept out of the way under characters nobody types. */
    private const HIDDEN = [
        '\\\\' => "\u{E000}", '\\~' => "\u{E001}", '\\=' => "\u{E002}", '\\#' => "\u{E003}",
        '\\{' => "\u{E004}", '\\}' => "\u{E005}", '\\:' => "\u{E006}", '\\n' => "\u{E007}",
    ];

    private const REAL = ["\u{E000}" => '\\', "\u{E001}" => '~', "\u{E002}" => '=', "\u{E003}" => '#',
        "\u{E004}" => '{', "\u{E005}" => '}', "\u{E006}" => ':', "\u{E007}" => "\n"];

    public static function read(string $text): array
    {
        $text = strtr(preg_replace(['/\R/u', '~^[ \t]*//.*$~m'], ["\n", ''], $text), self::HIDDEN);
        $questions = [];
        $category = null;

        foreach (preg_split('/\n[ \t]*\n\s*/', $text) as $block) {
            if (preg_match('/^\s*\$CATEGORY:[ \t]*(.+)$/m', $block, $found)) {
                $category = CategoryPath::read(self::show($found[1]));
                $block = str_replace($found[0], '', $block);
            }

            if (trim($block) === '') {
                continue;
            }

            try {
                $questions[] = [...self::question(trim($block)), 'category' => $category];
            } catch (InvalidArgumentException $e) {
                $questions[] = __(':start: :problem', ['start' => Str::limit(Str::squish(self::show($block)), 50), 'problem' => $e->getMessage()]);
            }
        }

        return $questions;
    }

    public static function write(iterable $questions): string
    {
        $lines = ['// '.__('Questions from Noodle')];
        $category = null;

        foreach ($questions as $question) {
            if (($question['category'] ?? null) !== $category) {
                $category = $question['category'];
                $lines[] = '$CATEGORY: '.CategoryPath::write($category);
            }

            $form = $question['form'];
            $answer = self::answer($question['type'], $form);
            $lines[] = $answer === null
                ? '// '.__('Left out, because GIFT has no such type: :name', ['name' => Str::squish($form['name'])])
                : '::'.self::hide($form['name']).'::[markdown]'.self::hide($form['text']).$answer;
        }

        return implode("\n\n", $lines)."\n";
    }

    /** @return array<string, mixed> */
    private static function question(string $block): array
    {
        $name = null;
        $html = false;

        if (preg_match('/^::(.*?)::\s*/s', $block, $found)) {
            $name = self::show($found[1]);
            $block = substr($block, strlen($found[0]));
        }

        if (preg_match('/^\[(html|moodle|plain|markdown)\]\s*/', $block, $found)) {
            $html = in_array($found[1], ['html', 'moodle'], true);
            $block = substr($block, strlen($found[0]));
        }

        $open = strpos($block, '{');
        $close = strrpos($block, '}');
        $clean = fn (string $text) => $html ? PlainText::fromHtml(self::show($text)) : self::show($text);
        $form = fn (string $text) => ['name' => $name ?: Str::limit(Str::squish($text), 80), 'text' => $text];

        if ($open === false) {
            return ['type' => 'description', 'form' => $form($clean($block))];
        }

        if ($close === false || $close < $open) {
            throw new InvalidArgumentException(__('the closing } is missing.'));
        }

        $after = trim(substr($block, $close + 1));
        $text = $clean(rtrim(substr($block, 0, $open)).($after === '' ? '' : ' _____ '.$after));
        [$answers, $general] = [...explode('####', trim(substr($block, $open + 1, $close - $open - 1)), 2), ''];
        [$type, $fields] = self::answers(trim($answers), $clean);

        return ['type' => $type, 'form' => [...$form($text), 'general_feedback' => $clean($general), ...$fields]];
    }

    /**
     * @param  callable(string): string  $clean
     * @return array{0: string, 1: array<string, mixed>}
     */
    private static function answers(string $code, callable $clean): array
    {
        if ($code === '') {
            return ['essay', []];
        }

        if (preg_match('/^(T|TRUE|F|FALSE)\s*(?:#(.*?))?(?:#(.*))?$/is', $code, $found)) {
            $right = strtoupper($found[1][0]) === 'T' ? 'true' : 'false';
            $wrong = $right === 'true' ? 'false' : 'true';

            return ['true_false', ['right' => $right, "feedback_{$wrong}" => $clean($found[2] ?? ''), "feedback_{$right}" => $clean($found[3] ?? '')]];
        }

        if ($code[0] === '#') {
            return ['numeric', ['answers' => array_map(self::number(...), self::parts(substr($code, 1), $clean))]];
        }

        $parts = self::parts($code, $clean);
        $signs = array_unique(array_column($parts, 'sign'));

        if ($signs === ['=']) {
            $isPair = fn (array $part) => str_contains($part['text'], '->');

            return array_filter($parts, $isPair) === $parts
                ? ['matching', ['pairs' => array_map(function (array $part) {
                    [$stem, $answer] = explode('->', $part['text'], 2);

                    return ['stem' => trim($stem), 'answer' => trim($answer)];
                }, $parts)]]
                : ['short_answer', ['answers' => array_map(fn (array $part) => ['text' => $part['text'], 'fraction' => $part['fraction'] ?? 100, 'feedback' => $part['feedback'], 'tolerance' => '0'], $parts)]];
        }

        $many = ! in_array('=', $signs, true);

        return [$many ? 'multiple_choice' : 'single_choice', ['choices' => array_map(fn (array $part) => [
            'text' => $part['text'], 'fraction' => $part['fraction'] ?? ($part['sign'] === '=' ? 100 : 0), 'feedback' => $part['feedback'],
        ], $parts)]];
    }

    /**
     * Cuts "=%50%text#feedback ~other" into its answers.
     *
     * @param  callable(string): string  $clean
     * @return list<array{sign: string, fraction: float|null, text: string, feedback: string}>
     */
    private static function parts(string $code, callable $clean): array
    {
        $parts = [];

        foreach (preg_split('/(?=[~=])/', trim($code), flags: PREG_SPLIT_NO_EMPTY) as $part) {
            preg_match('/^([~=]?)\s*(?:%(-?\d+(?:\.\d+)?)%)?([^#]*)(?:#(.*))?$/s', trim($part), $found);

            $parts[] = [
                'sign' => $found[1] ?: '=',
                'fraction' => ($found[2] ?? '') === '' ? null : (float) $found[2],
                'text' => $clean(trim($found[3] ?? '')),
                'feedback' => $clean(trim($found[4] ?? '')),
            ];
        }

        return $parts;
    }

    /**
     * 3.14, 3.14:0.01 or 3.1..3.2
     *
     * @param  array{sign: string, fraction: float|null, text: string, feedback: string}  $part
     * @return array<string, mixed>
     */
    private static function number(array $part): array
    {
        [$value, $tolerance] = [...explode(':', $part['text']), '0'];

        if (preg_match('/^(\S+?)\s*\.\.\s*(\S+)$/', $part['text'], $range) && is_numeric($range[1]) && is_numeric($range[2])) {
            [$value, $tolerance] = [($range[1] + $range[2]) / 2, abs($range[2] - $range[1]) / 2];
        }

        if (! is_numeric(trim((string) $value)) || ! is_numeric(trim((string) $tolerance))) {
            throw new InvalidArgumentException(__('":text" is not a number.', ['text' => $part['text']]));
        }

        return ['text' => trim((string) $value), 'tolerance' => trim((string) $tolerance), 'fraction' => $part['fraction'] ?? 100, 'feedback' => $part['feedback']];
    }

    /** @param  array<string, mixed>  $form */
    private static function answer(string $type, array $form): ?string
    {
        $row = fn (string $sign, array $row, ?string $text = null) => "\n\t{$sign}"
            .($sign === '=' && (float) $row['fraction'] === 100.0 || ($sign === '~' && (float) $row['fraction'] === 0.0) ? '' : "%{$row['fraction']}%")
            .($text ?? self::hide($row['text'])).(filled($row['feedback']) ? '#'.self::hide($row['feedback']) : '');
        $rows = fn (string $list) => array_filter($form[$list], fn (array $one) => filled($one['text'] ?? $one['answer']));

        $answer = match ($type) {
            'description' => null,
            'essay' => '',
            'true_false' => ($form['right'] === 'true' ? 'TRUE' : 'FALSE')
                .'#'.self::hide($form[$form['right'] === 'true' ? 'feedback_false' : 'feedback_true'])
                .'#'.self::hide($form["feedback_{$form['right']}"]),
            'single_choice' => implode('', array_map(fn (array $one) => $row((float) $one['fraction'] === 100.0 ? '=' : '~', $one), $rows('choices'))),
            'multiple_choice' => implode('', array_map(fn (array $one) => $row('~', $one), $rows('choices'))),
            'short_answer' => implode('', array_map(fn (array $one) => $row('=', $one), $rows('answers'))),
            'numeric' => '#'.implode('', array_map(fn (array $one) => $row('=', $one, "{$one['text']}:{$one['tolerance']}"), $rows('answers'))),
            'matching' => implode('', array_map(fn (array $one) => "\n\t=".self::hide($one['stem']).' -> '.self::hide($one['answer']), $rows('pairs'))),
            default => false,
        };

        return match ($answer) {
            false => null,
            null => '',
            default => ' {'.$answer.(filled($form['general_feedback']) ? "\n\t####".self::hide($form['general_feedback']) : '').'}',
        };
    }

    private static function show(string $text): string
    {
        return trim(strtr($text, self::REAL));
    }

    private static function hide(string $text): string
    {
        return strtr(trim(str_replace("\r", '', $text)), ['\\' => '\\\\', '~' => '\\~', '=' => '\\=', '#' => '\\#', '{' => '\\{', '}' => '\\}', ':' => '\\:', "\n" => '\\n']);
    }
}
