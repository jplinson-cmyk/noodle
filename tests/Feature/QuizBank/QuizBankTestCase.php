<?php

namespace Tests\Feature\QuizBank;

use App\Enums\QuestionType;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\User;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\QuestionFields;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

abstract class QuizBankTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected QuestionCategory $category;

    protected User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->category = QuestionCategory::defaultFor($this->course);
        $this->teacher = $this->person('teacher');
    }

    protected function person(string $role): User
    {
        return Enrolment::factory()->create(['course_id' => $this->course->id, 'role' => $role])->user;
    }

    /** Fields of a good question of each type, on top of the blank form. */
    public static function forms(): array
    {
        $row = fn (string $text, string $fraction = '100', string $feedback = '', string $tolerance = '0') => compact('text', 'fraction', 'feedback', 'tolerance');
        $choice = fn (string $id, string $text, string $fraction, string $feedback = '') => compact('id', 'text', 'fraction', 'feedback');

        return [
            'single choice' => ['single_choice', ['choices' => [$choice('aa', 'Mercury', '100', 'Yes'), $choice('bb', 'Venus', '50', 'Close'), $choice('cc', 'Mars', '0')], 'numbering' => '123']],
            'multiple choice' => ['multiple_choice', ['choices' => [$choice('aa', 'Mars', '50'), $choice('bb', 'Venus', '50'), $choice('cc', 'Moon', '-50', 'A moon')], 'show_count' => true]],
            'true or false' => ['true_false', ['right' => 'false', 'feedback_true' => 'No', 'feedback_false' => 'Right']],
            'short answer' => ['short_answer', ['answers' => [$row('Paris'), $row('Par*', '50', 'Nearly')], 'case_sensitive' => true]],
            'numerical' => ['numeric', ['answers' => [$row('100', '100', '', '1')], 'unit_mode' => 'required', 'unit_input' => 'select', 'units' => [['name' => 'cm', 'multiplier' => '1'], ['name' => 'm', 'multiplier' => '0.01']]]],
            'essay' => ['essay', ['format' => 'plain', 'lines' => '15', 'template' => 'Start here', 'grader_info' => 'Look for the tilt']],
            'essay with files' => ['essay', ['format' => 'editor_files', 'attachments' => '-1', 'attachments_required' => '2', 'file_types' => 'pdf, docx', 'max_file_mb' => '5']],
            'essay of files only' => ['essay', ['format' => 'none', 'attachments' => '1']],
            'matching' => ['matching', ['pairs' => [['stem' => 'Dog', 'answer' => 'Barks'], ['stem' => 'Cat', 'answer' => 'Meows'], ['stem' => '', 'answer' => 'Neighs']]]],
            'description' => ['description', []],
            'select missing words' => ['gap_select', ['text' => 'The [[1]] chases the [[3]].', 'words' => [['text' => 'dog', 'group' => '1'], ['text' => 'cow', 'group' => '1'], ['text' => 'cat', 'group' => '1']]]],
            'embedded answers' => ['cloze', ['text' => 'Capital: {1:SHORTANSWER:=Paris#Yes~%50%Lyon}. Pi: {2:NUMERICAL:=3.14:0.01}. Pick {1:MULTICHOICE:wrong~=right}. Tick {1:MULTIRESPONSE:=a~=b~c}.']],
            'calculated' => ['calculated', ['text' => 'What is {a} + {b}?', 'answers' => [$row('{a} + {b}', '100', '', '0.01')], 'wildcards' => [['name' => 'a', 'min' => '1', 'max' => '9', 'decimals' => '1'], ['name' => 'b', 'min' => '5', 'max' => '5', 'decimals' => '0']]]],
            'ordering' => ['ordering', ['items' => [['text' => 'First'], ['text' => 'Second'], ['text' => 'Third']]]],
        ];
    }

    /** @return array<string, mixed> every field of the editor */
    protected function form(string $type, array $fields): array
    {
        return [...QuestionFields::blank(QuestionType::from($type)), 'name' => "A {$type}", 'text' => 'Question text', ...$fields];
    }

    protected function make(string $type, array $fields, ?QuestionCategory $category = null): Question
    {
        return Bank::save(null, $category ?? $this->category, $this->teacher, QuestionFields::toVersion(QuestionType::from($type), $this->form($type, $fields)));
    }
}
