<?php

namespace Tests\Feature\QuizBank;

use App\Livewire\Quizzes\Authoring\ExportQuestions;
use App\Livewire\Quizzes\Authoring\ImportQuestions;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuestionVersion;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\QuestionFields;
use App\Quizzes\Authoring\Transfer;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;

class TransferTest extends QuizBankTestCase
{
    public function test_aiken_files_are_read(): void
    {
        $result = $this->import('aiken', "What is 2 + 2?\nA. 3\nB. 4\nANSWER: B\n\nWhich one flies?\nA) Dog\nB) Bird\nANSWER: C\n", allOrNothing: false);

        $this->assertSame(['What is 2 + 2?'], $result['names']);
        $this->assertSame(['Line 9: choice C does not exist.'], $result['problems']);
        $version = Question::sole()->latestVersion;
        $right = $version->answer_key['correct'][0];
        $this->assertSame('4', array_column($version->content['options'], 'text', 'id')[$right]);
    }

    public function test_gift_files_are_read(): void
    {
        $result = $this->import('gift', <<<'GIFT'
            // A comment with { brackets }
            $CATEGORY: $course$/top/Space

            ::Planet:: Which is a planet? {=Mars#Yes ~The Sun#A star ~%50%Pluto####It was demoted.}

            ::Two:: Tick two {~%50%a ~%50%b ~%-100%c}

            Water is wet {T#Touch it#Right}

            Capital of France? {=Paris =%50%Lyon#Close}

            Pi? {#3.14:0.01}

            Between one and two {#1..2}

            Match {=Dog -> Barks =Cat -> Meows =Cow -> Moos}

            Explain gravity. {}

            Two plus two {=4 ~5} is less than five.

            An escaped \{brace\} and 2\=2 {F}

            Just some text to read.
            GIFT);

        $this->assertSame([], $result['problems']);
        $this->assertCount(11, $result['names']);

        $all = Question::with('latestVersion', 'category')->orderBy('id')->get();
        $this->assertSame(['Space'], $all->pluck('category.name')->unique()->all());
        $this->assertSame(['single_choice', 'multiple_choice', 'true_false', 'short_answer', 'numeric', 'numeric', 'matching', 'essay', 'single_choice', 'true_false', 'description'],
            $all->map(fn (Question $question) => $question->type->value)->all());

        $this->assertSame('It was demoted.', $all[0]->latestVersion->general_feedback);
        $this->assertSame(['true' => 'Right', 'false' => 'Touch it'], $all[2]->latestVersion->answer_key['feedback']);
        $this->assertEquals([1.5, 0.5], [$all[5]->latestVersion->answer_key['answers'][0]['value'], $all[5]->latestVersion->answer_key['answers'][0]['tolerance']]);
        $this->assertSame('Two plus two _____ is less than five.', $all[8]->latestVersion->text);
        $this->assertSame('An escaped {brace} and 2=2', $all[9]->latestVersion->text);
    }

    public function test_moodle_xml_files_are_read(): void
    {
        $result = $this->import('xml', <<<'XML'
            <?xml version="1.0" encoding="UTF-8"?>
            <quiz>
              <question type="category"><category><text>$course$/top/Biology/Cells//Tissue</text></category></question>
              <question type="multichoice">
                <name><text>Cells</text></name>
                <questiontext format="html"><text><![CDATA[<p>Pick <strong>one</strong> &amp; go<script>alert(1)</script></p>]]></text></questiontext>
                <generalfeedback format="html"><text>Done</text></generalfeedback>
                <defaultgrade>2.0000000</defaultgrade><penalty>0.3333333</penalty><single>true</single><shuffleanswers>1</shuffleanswers><answernumbering>ABCD</answernumbering>
                <answer fraction="100" format="html"><text><![CDATA[<p>Right</p>]]></text><feedback format="html"><text>Yes</text></feedback></answer>
                <answer fraction="33.333" format="html"><text>Almost</text><feedback format="html"><text></text></feedback></answer>
                <hint format="html"><text>Think</text><clearwrong/></hint>
                <tags><tag><text>Exam</text></tag></tags>
              </question>
              <question type="cloze"><name><text>Gap</text></name><questiontext format="html"><text>{1:SA:=Paris} {2:NM:=4} {:MC:=a~b}</text></questiontext></question>
            </quiz>
            XML);

        $this->assertSame([[], ['Cells', 'Gap']], [$result['problems'], $result['names']]);
        $this->assertEquals(4, QuestionVersion::firstWhere('name', 'Gap')->default_mark); // the sum of its gaps

        $question = Question::with('latestVersion', 'category.parent', 'tags')->orderBy('id')->first();
        $form = QuestionFields::load($question->latestVersion);
        $this->assertSame(['Cells/Tissue', 'Biology'], [$question->category->name, $question->category->parent->name]);
        $this->assertSame('Pick **one** & goalert(1)', $form['text']);
        $this->assertSame(['2', '33.33333', true, 'ABCD'], [$form['default_mark'], $form['penalty'], $form['shuffle'], $form['numbering']]);
        $this->assertSame([['Right', '100'], ['Almost', '33.33333']], array_map(fn ($choice) => [$choice['text'], $choice['fraction']], $form['choices']));
        $this->assertSame([['text' => 'Think', 'clear' => true, 'count' => false]], $form['hints']);
        $this->assertSame(['exam'], $question->tags->pluck('tag')->all());
    }

    public function test_dangerous_and_broken_files_are_refused(): void
    {
        $bomb = '<!DOCTYPE quiz [<!ENTITY a "aaaa"><!ENTITY f SYSTEM "file:///etc/passwd">]><quiz><question type="essay"><name><text>&f;</text></name></question></quiz>';

        $this->assertSame(['This file has a document type, which is not allowed.'], $this->import('xml', $bomb)['problems']);
        $this->assertSame(['This is not a file with questions in Moodle XML.'], $this->import('xml', '<quiz><question')['problems']);
        $this->assertSame(['This is not a file with questions in Moodle XML.'], $this->import('xml', '<html></html>')['problems']);
        $this->assertSame(['No questions were found in this file.'], $this->import('gift', "// nothing\n")['problems']);
        $this->assertSame(0, Question::count());
    }

    public function test_errors_stop_the_import_or_leave_one_question_out(): void
    {
        $file = "Good {T}\n\nOdd grade {~%37%a ~%63%b}\n\nBroken {=a";

        $stopped = $this->import('gift', $file);
        $this->assertSame([[], 2], [$stopped['names'], count($stopped['problems'])]);
        $this->assertSame(0, Question::count());

        $this->assertSame(['Good'], $this->import('gift', $file, allOrNothing: false)['names']);
        $this->assertSame(['Good', 'Odd'], $this->import('gift', "Good {T}\n\nOdd {~%51%a ~%49%b}", nearest: true)['names']);
    }

    public function test_what_goes_out_as_xml_comes_back_the_same(): void
    {
        $child = QuestionCategory::factory()->create(['course_id' => $this->course->id, 'parent_id' => $this->category->id, 'name' => 'Plants / fungi']);

        foreach (self::forms() as [$type, $fields]) {
            Bank::tag($this->make($type, [...$fields, 'hints' => in_array($type, ['essay', 'description'], true) ? [] : [['text' => 'Hint', 'clear' => true, 'count' => false]]], $child), ['one']);
        }

        $file = Transfer::export('xml', $this->course, $this->category, true, true);
        $this->assertSame([count(self::forms()) - 1, 1], [$file['count'], $file['left_out']]); // calculated has no counterpart

        $before = $this->contents();
        $last = Question::max('id');
        $result = $this->import('xml', $file['text']);

        $this->assertSame([], $result['problems']);
        $this->assertEquals($before, $this->contents($last));
        $this->assertSame([$child->id], Question::where('id', '>', $last)->distinct()->pluck('category_id')->all());
    }

    public function test_what_goes_out_as_gift_comes_back_the_same(): void
    {
        $tricky = 'Is 2=2, or a:b ~ {c} \\ #d?'."\n\n".'Second paragraph';

        foreach (['single choice', 'multiple choice', 'true or false', 'matching', 'short answer'] as $name) {
            [$type, $fields] = self::forms()[$name];
            $this->make($type, [...$fields, 'text' => $tricky, 'general_feedback' => 'End = done']);
        }

        $file = Transfer::export('gift', $this->course, $this->category, true, false);
        $last = Question::max('id');
        $this->assertSame([], $this->import('gift', $file['text'])['problems']);

        $new = Question::with('latestVersion')->where('id', '>', $last)->get();
        $this->assertSame([$tricky], $new->pluck('latestVersion.text')->unique()->all());
        $this->assertSame(['End = done'], $new->pluck('latestVersion.general_feedback')->unique()->all());

        $texts = fn (int $from, int $to) => Question::with('latestVersion')->whereBetween('id', [$from, $to])->orderBy('id')->get()
            ->map(fn (Question $question) => collect(QuestionFields::load($question->latestVersion)['choices'] ?? [])->map(fn ($choice) => [$choice['text'], $choice['fraction'], $choice['feedback']])->all())->all();
        $this->assertSame($texts(1, $last), $texts($last + 1, 2 * $last));
    }

    public function test_the_pages_import_and_export_files(): void
    {
        Livewire::actingAs($this->teacher)->test(ImportQuestions::class, ['course' => $this->course])
            ->call('import')->assertHasErrors('file')
            ->set('file', UploadedFile::fake()->createWithContent('questions.txt', "Water is wet {T}\n"))
            ->call('import')->assertHasNoErrors()->assertSee('1 question imported.')->assertSee('Water is wet')
            ->call('again')->set('category_id', QuestionCategory::factory()->create()->id)
            ->set('file', UploadedFile::fake()->createWithContent('questions.txt', "Water is wet {T}\n"))->call('import')->assertNotFound();
        $this->assertSame(1, Question::count());

        $page = Livewire::actingAs($this->teacher)->test(ExportQuestions::class, ['course' => $this->course])
            ->set('format', 'gift')->call('export')->assertFileDownloaded();
        $this->assertStringContainsString('Water is wet', base64_decode($page->effects['download']['content']));

        Livewire::actingAs($this->teacher)->test(ExportQuestions::class, ['course' => $this->course])
            ->set('format', 'aiken')->call('export')->assertNoFileDownloaded()->assertSee('No questions to export here.')
            ->set('category_id', QuestionCategory::factory()->create()->id)->call('export')->assertNotFound();
    }

    /** @return array{names: list<string>, problems: list<string>} */
    private function import(string $format, string $text, bool $nearest = false, bool $allOrNothing = true): array
    {
        return Transfer::import($format, $text, $this->category, $this->teacher, true, $nearest, $allOrNothing);
    }

    /** @return list<array<string, mixed>> what matters of each question, without random ids */
    private function contents(int $after = 0): array
    {
        return Question::with('latestVersion', 'tags')->where('id', '>', $after)->where('type', '!=', 'calculated')->orderBy('id')->get()->map(function (Question $question) {
            $form = QuestionFields::load($question->latestVersion);
            $form['choices'] = array_map(fn (array $choice) => ['id' => ''] + $choice, $form['choices'] ?? []);

            return ['type' => $question->type->value, 'tags' => $question->tags->pluck('tag')->all(), ...$form];
        })->all();
    }
}
