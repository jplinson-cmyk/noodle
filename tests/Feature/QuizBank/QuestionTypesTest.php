<?php

namespace Tests\Feature\QuizBank;

use App\Enums\QuestionType;
use App\Quizzes\AnswerMarker;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Authoring\ClozeText;
use App\Quizzes\Authoring\Formula;
use App\Quizzes\Authoring\QuestionFields;
use App\Quizzes\Responses;
use App\Quizzes\ReviewOptions;
use InvalidArgumentException;
use PHPUnit\Framework\Attributes\DataProvider;

class QuestionTypesTest extends QuizBankTestCase
{
    #[DataProvider('forms')]
    public function test_the_editor_shows_again_what_was_saved(string $type, array $fields): void
    {
        $version = $this->make($type, $fields)->latestVersion;
        $loaded = QuestionFields::load($version);

        $this->assertSame($type, $version->type->value);

        foreach ($fields as $field => $value) {
            $this->assertEquals($value, $loaded[$field], $field);
        }

        // Saving it again unchanged gives the same question.
        $this->assertEquals([$version->content, $version->answer_key], array_values(array_intersect_key(
            QuestionFields::toVersion(QuestionType::from($type), $loaded), ['content' => 1, 'answer_key' => 1])));
    }

    #[DataProvider('forms')]
    public function test_the_right_answer_earns_everything_and_an_empty_one_nothing(string $type, array $fields): void
    {
        ['question' => $question, 'answer_key' => $key] = AttemptQuestions::snapshot($this->make($type, $fields)->latestVersion, true);
        $response = AnswerMarker::rightResponse($question, $key);

        // Through the browser and back, as a student would send it.
        $response = Responses::fromInput($question, Responses::toInput($question, $response));
        $this->assertSame(in_array($type, ['essay', 'description'], true) ? 0.0 : 1.0, AnswerMarker::fraction($question, $key, $response));
        $this->assertSame(0.0, AnswerMarker::fraction($question, $key, null));
    }

    #[DataProvider('forms')]
    public function test_a_question_can_be_shown_and_reviewed(string $type, array $fields): void
    {
        ['question' => $question, 'answer_key' => $key] = AttemptQuestions::snapshot($this->make($type, [...$fields, 'general_feedback' => 'GENERAL'])->latestVersion);
        $this->withViewErrors([]);

        $this->assertNotSame('', $this->blade("@include('livewire.quizzes.question.input', ['model' => 'answer', 'uid' => 'x'])", ['question' => $question])->__toString());

        $review = fn (array $show) => (string) $this->blade("@include('livewire.quizzes.question.review')", [
            'question' => $question, 'key' => $key, 'response' => AnswerMarker::rightResponse($question, $key), 'show' => $show,
        ]);
        $nothing = $review(array_fill_keys(ReviewOptions::WHAT, false));
        $this->assertStringNotContainsString('GENERAL', $nothing);
        $this->assertStringNotContainsString('Right answer', $nothing);
        $this->assertStringNotContainsString('The right answer is', $nothing);

        if ($type !== 'description') {
            $this->assertStringContainsString('GENERAL', $review(array_fill_keys(ReviewOptions::WHAT, true)));
        }
    }

    #[DataProvider('shares')]
    public function test_part_of_the_answer_earns_part_of_the_mark(string $type, array $fields, array $response, float $share): void
    {
        $version = $this->make($type, $fields)->latestVersion;
        ['question' => $question, 'answer_key' => $key] = AttemptQuestions::snapshot($version);

        if ($type === 'matching') {
            // Ids come from the words, so the test can write words.
            $ids = fn (string $list) => array_column($question[$list], 'id', 'text');
            $response = ['pairs' => collect($response)->mapWithKeys(fn ($answer, $stem) => [$ids('stems')[$stem] => $ids('options')[$answer]])->all()];
        }

        $this->assertEqualsWithDelta($share, AnswerMarker::fraction($question, $key, $response), 0.0001);
    }

    public static function shares(): array
    {
        $forms = self::forms();

        return [
            'single, half right choice' => [...$forms['single choice'], ['selected' => ['bb']], 0.5],
            'multiple, one of two' => [...$forms['multiple choice'], ['selected' => ['aa']], 0.5],
            'multiple, right and wrong' => [...$forms['multiple choice'], ['selected' => ['aa', 'cc']], 0.0],
            'multiple, never below zero' => [...$forms['multiple choice'], ['selected' => ['cc']], 0.0],
            'short, first match wins' => [...$forms['short answer'], ['text' => 'Paris'], 1.0],
            'short, wildcard' => [...$forms['short answer'], ['text' => 'Parma'], 0.5],
            'short, wrong capitals' => [...$forms['short answer'], ['text' => 'paris'], 0.0],
            'numerical, other unit' => [...$forms['numerical'], ['text' => '1', 'unit' => 'm'], 1.0],
            'numerical, no unit costs a tenth' => [...$forms['numerical'], ['text' => '100', 'unit' => ''], 0.9],
            'numerical, too far off' => [...$forms['numerical'], ['text' => '102', 'unit' => 'cm'], 0.0],
            'matching, half' => [...$forms['matching'], ['Dog' => 'Barks', 'Cat' => 'Neighs'], 0.5],
            'embedded, only the double gap' => [...$forms['embedded answers'], ['gaps' => ['2' => '3.15']], 0.4],
            'embedded, half of a gap' => [...$forms['embedded answers'], ['gaps' => ['1' => 'lyon']], 0.1],
        ];
    }

    #[DataProvider('mistakes')]
    public function test_a_question_that_cannot_be_answered_is_refused(string $type, array $fields, string $message): void
    {
        $this->expectExceptionMessage($message);
        $this->make($type, $fields);
    }

    public static function mistakes(): array
    {
        $choice = fn (string $id, string $fraction) => ['id' => $id, 'text' => "Choice {$id}", 'fraction' => $fraction, 'feedback' => ''];
        $answer = ['text' => 'x', 'fraction' => '50', 'feedback' => '', 'tolerance' => '0'];

        return [
            'one choice' => ['single_choice', ['choices' => [$choice('a', '100')]], 'Write at least two choices.'],
            'no full choice' => ['single_choice', ['choices' => [$choice('a', '50'), $choice('b', '0')]], 'One choice must be worth 100%.'],
            'does not add up' => ['multiple_choice', ['choices' => [$choice('a', '50'), $choice('b', '25')]], 'must add up to 100%'],
            'no full answer' => ['short_answer', ['answers' => [$answer]], 'One answer must be worth 100%.'],
            'too few pairs' => ['matching', ['pairs' => [['stem' => 'Dog', 'answer' => 'Barks']]], 'Write at least two items'],
            'missing word' => ['gap_select', ['text' => 'The [[4]].', 'words' => [['text' => 'dog', 'group' => '1']]], 'word 4 is empty'],
            'no gap' => ['cloze', ['text' => 'Nothing here'], 'Write at least one gap'],
            'gap without a right answer' => ['cloze', ['text' => '{1:SA:Paris}'], 'has no right answer'],
            'unknown gap' => ['cloze', ['text' => '{1:MAGIC:=Paris}'], 'unknown type'],
            'no text and no files' => ['essay', ['format' => 'none'], 'allow at least one'],
            'more files needed than allowed' => ['essay', ['attachments' => '1', 'attachments_required' => '2'], 'cannot require more files'],
            'two items' => ['ordering', ['items' => [['text' => 'a'], ['text' => 'b']]], 'Write at least three items.'],
            'wildcard without numbers' => ['calculated', ['text' => '{a}', 'answers' => [[...$answer, 'text' => '{a}', 'fraction' => '100']]], 'Set the numbers for {a}.'],
            'no number between the limits' => ['calculated', ['answers' => [[...$answer, 'text' => '{a}', 'fraction' => '100']],
                'wildcards' => [['name' => 'a', 'min' => '0.5', 'max' => '0.9', 'decimals' => '0']]], 'No number with 0 decimal places'],
            'unknown function' => ['calculated', ['answers' => [[...$answer, 'text' => 'system(1)', 'fraction' => '100']]], 'something unknown'],
        ];
    }

    public function test_gaps_and_keys_never_give_the_answer_away(): void
    {
        foreach (['select missing words', 'embedded answers', 'matching', 'ordering', 'single choice', 'calculated'] as $name) {
            [$type, $fields] = self::forms()[$name];
            $shown = json_encode(AttemptQuestions::snapshot($this->make($type, $fields)->latestVersion)['question']);

            foreach (['fraction', 'feedback', 'correct', 'SHORTANSWER', '%50%', 'pairs', '"order"', 'answers', 'values'] as $secret) {
                $this->assertStringNotContainsString($secret, $shown, $name);
            }
        }
    }

    public function test_the_words_of_a_gap_are_mixed_whatever_the_quiz_says(): void
    {
        $words = array_map(fn (int $n) => ['text' => "word{$n}", 'group' => '1'], range(1, 12));
        $version = $this->make('gap_select', ['text' => 'The [[1]] sat on the [[2]].', 'words' => $words, 'shuffle' => false])->latestVersion;

        // In writing order the place of a word is the number of its gap. Twelve words land in that order once in 479 million tries.
        foreach (AttemptQuestions::snapshot($version)['question']['gaps'] as $gap) {
            $this->assertNotSame(array_column($words, 'text'), array_column($gap['options'], 'text'));
            $this->assertEqualsCanonicalizing(array_column($words, 'text'), array_column($gap['options'], 'text'));
        }
    }

    public function test_embedded_answers_allow_escaped_characters(): void
    {
        $parsed = ClozeText::parse('Write {1:MC:=\} or \~#a \# sign~no}');

        $this->assertSame('Write [[1]]', $parsed['content']['prompt']);
        $this->assertSame(['} or ~', 'no'], array_column($parsed['content']['gaps'][0]['options'], 'text'));
        $this->assertSame(['o1' => 'a # sign'], $parsed['answer_key']['gaps']['1']['feedback']);
    }

    public function test_the_limits_of_a_changing_number_can_be_drawn(): void
    {
        // 1.1 * 100 is 110.00000000000001 in floats.
        $version = $this->make('calculated', ['text' => '{a}', 'answers' => [['text' => '{a}', 'fraction' => '100', 'feedback' => '', 'tolerance' => '0']],
            'wildcards' => [['name' => 'a', 'min' => '1.1', 'max' => '1.1', 'decimals' => '2']]])->latestVersion;

        $this->assertSame('1.1', AttemptQuestions::snapshot($version)['question']['prompt']);
    }

    public function test_formulas_calculate_and_run_nothing_else(): void
    {
        $this->assertSame(14.0, Formula::evaluate('2 + 3 * {x}', ['x' => 4]));
        $this->assertEqualsWithDelta(-6.0, Formula::evaluate('-(2^3) + sqrt(4)', []), 0.0001);

        foreach (['1/0', 'phpinfo()', '`ls`', '{missing}', '2 +'] as $formula) {
            try {
                Formula::evaluate($formula, []);
                $this->fail("{$formula} was accepted.");
            } catch (InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
    }
}
