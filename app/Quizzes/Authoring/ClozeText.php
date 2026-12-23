<?php

namespace App\Quizzes\Authoring;

use InvalidArgumentException;

/**
 * Reads the questions inside an "embedded answers" text: {1:SHORTANSWER:=Paris#Yes~%50%Lyon~Rome}
 * The number is the weight. = marks a right answer, %50% one worth half, # starts its feedback, ~ separates answers.
 * A backslash before } ~ # = or % makes it an ordinary character.
 */
class ClozeText
{
    /** Long and short names, to the kind of field and how it behaves. */
    private const TYPES = [
        'SHORTANSWER' => 'text', 'SA' => 'text', 'MW' => 'text',
        'SHORTANSWER_C' => 'text case', 'SAC' => 'text case', 'MWC' => 'text case',
        'NUMERICAL' => 'number', 'NM' => 'number',
        'MULTICHOICE' => 'select', 'MC' => 'select', 'MULTICHOICE_S' => 'select shuffle', 'MCS' => 'select shuffle',
        'MULTICHOICE_V' => 'radio', 'MCV' => 'radio', 'MULTICHOICE_VS' => 'radio shuffle', 'MCVS' => 'radio shuffle',
        'MULTICHOICE_H' => 'radio inline', 'MCH' => 'radio inline', 'MULTICHOICE_HS' => 'radio inline shuffle', 'MCHS' => 'radio inline shuffle',
        'MULTIRESPONSE' => 'checks', 'MR' => 'checks', 'MULTIRESPONSE_S' => 'checks shuffle', 'MRS' => 'checks shuffle',
        'MULTIRESPONSE_H' => 'checks inline', 'MRH' => 'checks inline', 'MULTIRESPONSE_HS' => 'checks inline shuffle', 'MRHS' => 'checks inline shuffle',
    ];

    /**
     * @return array{content: array{prompt: string, gaps: list<array<string, mixed>>}, answer_key: array{gaps: array<string, array<string, mixed>>}}
     *
     * @throws InvalidArgumentException naming the gap that cannot be read
     */
    public static function parse(string $text): array
    {
        $gaps = $keys = [];

        $prompt = preg_replace_callback('/\{(\d*):([A-Za-z_]+):((?:\\\\.|[^\\\\}])*)\}/su', function (array $match) use (&$gaps, &$keys) {
            $id = (string) (count($gaps) + 1);
            [$gaps[], $keys[$id]] = self::gap($id, $match[1], strtoupper($match[2]), $match[3]);

            return "[[{$id}]]";
        }, $text);

        if ($gaps === []) {
            throw new InvalidArgumentException(__('Write at least one gap, such as {1:SHORTANSWER:=Paris}.'));
        }

        return ['content' => ['prompt' => $prompt, 'gaps' => $gaps], 'answer_key' => ['gaps' => $keys]];
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} what the student sees, and the key */
    private static function gap(string $id, string $weight, string $name, string $code): array
    {
        $ways = explode(' ', self::TYPES[$name] ?? throw new InvalidArgumentException(
            __('Gap :number has an unknown type: :type.', ['number' => $id, 'type' => $name])));
        $kind = array_shift($ways);
        $answers = self::answers($id, $code);

        if (max(array_column($answers, 'fraction')) <= 0) {
            throw new InvalidArgumentException(__('Gap :number has no right answer. Put = before it.', ['number' => $id]));
        }

        $key = ['weight' => max(1, (int) $weight)];

        if ($kind === 'text') {
            return [['id' => $id, 'kind' => $kind], [...$key, 'type' => 'short_answer', 'answers' => $answers, 'case_sensitive' => in_array('case', $ways, true)]];
        }

        if ($kind === 'number') {
            return [['id' => $id, 'kind' => $kind], [...$key, 'type' => 'numeric', 'answers' => array_map(function (array $answer) use ($id) {
                [$value, $tolerance] = [...array_map(trim(...), explode(':', $answer['text'])), '0'];

                if ($value !== '*' && (! is_numeric($value) || ! is_numeric($tolerance))) {
                    throw new InvalidArgumentException(__('Gap :number needs a number, such as {1:NUMERICAL:=3.14:0.01}.', ['number' => $id]));
                }

                return ['value' => (float) $value, 'tolerance' => $value === '*' ? PHP_FLOAT_MAX : abs((float) $tolerance),
                    'fraction' => $answer['fraction'], 'feedback' => $answer['feedback']];
            }, $answers)]];
        }

        $options = $fractions = $feedback = $correct = [];

        foreach ($answers as $index => $answer) {
            $option = 'o'.($index + 1);
            $options[] = ['id' => $option, 'text' => $answer['text']];
            $fractions[$option] = $answer['fraction'];

            if ($answer['feedback'] !== '') {
                $feedback[$option] = $answer['feedback'];
            }

            if ($answer['fraction'] > 0) {
                $correct[] = $option;
            }
        }

        // Several boxes: the right ones share the mark, so ticking some of them earns some of it.
        if ($kind === 'checks' && array_filter($fractions, fn ($fraction) => $fraction === 100.0)) {
            $fractions = array_map(fn ($fraction) => $fraction === 100.0 ? 100 / count($correct) : ($fraction === 0.0 ? -100 / count($correct) : $fraction), $fractions);
        }

        return [
            ['id' => $id, 'kind' => $kind, 'options' => $options, ...array_fill_keys(array_intersect($ways, ['inline', 'shuffle']), true)],
            [...$key, 'type' => $kind === 'checks' ? 'multiple_choice' : 'single_choice', 'correct' => $correct, 'fractions' => $fractions, 'feedback' => $feedback],
        ];
    }

    /** @return list<array{text: string, fraction: float, feedback: string}> */
    private static function answers(string $id, string $code): array
    {
        $plain = fn (string $text) => trim(preg_replace('/\\\\(.)/su', '$1', $text));
        $answers = [];

        foreach (preg_split('/(?<!\\\\)~/u', $code) as $part) {
            preg_match('/^\s*(=|%(-?\d+(?:\.\d+)?)%)?(.*?)(?:(?<!\\\\)#(.*))?$/su', $part, $found);

            $answer = [
                'text' => $plain($found[3]),
                'fraction' => match (true) {
                    ($found[1] ?? '') === '=' => 100.0,
                    ($found[2] ?? '') !== '' => (float) $found[2],
                    default => 0.0,
                },
                'feedback' => $plain($found[4] ?? ''),
            ];

            if ($answer['text'] === '') {
                throw new InvalidArgumentException(__('Gap :number has an empty answer.', ['number' => $id]));
            }

            $answers[] = $answer;
        }

        return $answers;
    }
}
