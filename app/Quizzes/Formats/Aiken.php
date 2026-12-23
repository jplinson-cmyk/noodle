<?php

namespace App\Quizzes\Formats;

use Illuminate\Support\Str;

/** Plain multiple choice: a question on one line or more, choices "A. text" or "A) text", then "ANSWER: B". */
class Aiken implements QuestionFormat
{
    public static function read(string $text): array
    {
        $questions = [];
        $prompt = [];
        $choices = [];

        foreach (preg_split('/\R/u', $text) as $number => $line) {
            $line = trim($line);

            if (preg_match('/^ANSWER:\s*([A-Z])\s*$/', $line, $found)) {
                $questions[] = match (true) {
                    $prompt === [] => __('Line :line: there is no question before this answer.', ['line' => $number + 1]),
                    ! isset($choices[$found[1]]) => __('Line :line: choice :letter does not exist.', ['line' => $number + 1, 'letter' => $found[1]]),
                    default => ['type' => 'single_choice', 'form' => [
                        'name' => Str::limit($prompt[0], 80),
                        'text' => implode("\n", $prompt),
                        'choices' => array_map(fn (string $letter, string $choice) => [
                            'text' => $choice, 'fraction' => $letter === $found[1] ? 100 : 0, 'feedback' => '',
                        ], array_keys($choices), $choices),
                    ]],
                };
                $prompt = $choices = [];
            } elseif (preg_match('/^([A-Z])[.)]\s+(.+)$/u', $line, $found) && $prompt !== []) {
                $choices[$found[1]] = $found[2];
            } elseif ($line !== '') {
                if ($choices !== []) {
                    $questions[] = __('Line :line: the question before it has no ANSWER line.', ['line' => $number + 1]);
                    $prompt = $choices = [];
                }

                $prompt[] = $line;
            }
        }

        if ($prompt !== []) {
            $questions[] = __('The last question has no ANSWER line.');
        }

        return $questions;
    }

    /** Only single choice fits this format. Everything else is left out. */
    public static function write(iterable $questions): string
    {
        $blocks = [];

        foreach ($questions as $question) {
            if ($question['type'] !== 'single_choice') {
                continue;
            }

            $lines = [Str::squish($question['form']['text'])];
            $right = 'A';

            foreach (array_slice($question['form']['choices'], 0, 26) as $index => $choice) {
                $letter = chr(65 + $index);
                $lines[] = "{$letter}. ".Str::squish($choice['text']);
                $right = (float) $choice['fraction'] >= 100 ? $letter : $right;
            }

            $blocks[] = implode("\n", [...$lines, "ANSWER: {$right}"]);
        }

        return implode("\n\n", $blocks)."\n";
    }
}
