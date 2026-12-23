<?php

namespace Tests\Feature\QuizAuthoring;

use App\Quizzes\AnswerMarker;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class AnswerMarkerTest extends TestCase
{
    #[DataProvider('answers')]
    public function test_it_marks_an_answer(?float $expected, string $type, ?array $key, ?array $response): void
    {
        $this->assertSame($expected, AnswerMarker::mark(['type' => $type, 'options' => []], $key, 2.5, $response));
    }

    public static function answers(): array
    {
        $one = ['correct' => ['a1'], 'explanation' => 'Why'];
        $two = ['correct' => ['a1', 'a2']];
        $text = ['accepted' => ['Paris', 'City of Light']];
        $pi = ['value' => 3.14, 'tolerance' => 0.01];

        return [
            'single right' => [2.5, 'single_choice', $one, ['selected' => ['a1']]],
            'single wrong' => [0.0, 'single_choice', $one, ['selected' => ['a2']]],
            'single right and wrong together' => [0.0, 'single_choice', $one, ['selected' => ['a1', 'a2']]],
            'multiple exact, any order' => [2.5, 'multiple_choice', $two, ['selected' => ['a2', 'a1']]],
            'multiple repeated option' => [2.5, 'multiple_choice', $two, ['selected' => ['a1', 'a2', 'a1']]],
            'multiple only some' => [0.0, 'multiple_choice', $two, ['selected' => ['a1']]],
            'multiple one too many' => [0.0, 'multiple_choice', $two, ['selected' => ['a1', 'a2', 'a3']]],
            'multiple, junk instead of ids' => [0.0, 'multiple_choice', $two, ['selected' => [['a1'], 7]]],
            'text ignores case and spaces' => [2.5, 'short_answer', $text, ['text' => "  city  OF\tlight "]],
            'text accented capitals' => [2.5, 'short_answer', ['accepted' => ['Élan']], ['text' => 'élan']],
            'text wrong' => [0.0, 'short_answer', $text, ['text' => 'Lyon']],
            'number exact' => [2.5, 'numeric', $pi, ['text' => '3.14']],
            'number at the upper edge' => [2.5, 'numeric', $pi, ['text' => '3.15']],
            'number at the lower edge' => [2.5, 'numeric', $pi, ['text' => ' 3.13 ']],
            'number outside' => [0.0, 'numeric', $pi, ['text' => '3.151']],
            'number zero is an answer' => [2.5, 'numeric', ['value' => 0, 'tolerance' => 0], ['text' => '0']],
            'number with no tolerance' => [0.0, 'numeric', ['value' => 5, 'tolerance' => 0], ['text' => '5.0001']],
            'number, not a number' => [0.0, 'numeric', $pi, ['text' => 'three']],
            'number, infinite' => [0.0, 'numeric', $pi, ['text' => '1e999']],
            'essay needs a person' => [null, 'essay', ['explanation' => null], ['text' => 'Because of the tilt.']],
            'essay left blank' => [0.0, 'essay', null, ['text' => "  \n"]],
            'unanswered' => [0.0, 'essay', null, null],
            'unanswered choice' => [0.0, 'single_choice', $one, ['selected' => []]],
            'a missing key needs a person' => [null, 'single_choice', null, ['selected' => ['a1']]],
        ];
    }
}
