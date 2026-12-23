<?php

namespace Tests\Feature\QuizBank;

use App\Livewire\Quizzes\Authoring\EditQuestion;
use App\Livewire\Quizzes\Authoring\PreviewQuestion;
use App\Models\Activity;
use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\Authoring\Bank;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class EditQuestionTest extends QuizBankTestCase
{
    #[DataProvider('forms')]
    public function test_a_teacher_writes_every_type_of_question(string $type, array $fields): void
    {
        $this->editor(['type' => $type])->set('form', $this->form($type, $fields))->set('tags', 'Week 1, planets, week 1')->call('save')->assertHasNoErrors()
            ->assertRedirect(route('courses.questions', ['course' => $this->course, 'category' => $this->category->id]));

        $question = Question::sole();
        $this->assertSame([$type, 'ready', $this->teacher->id], [$question->type->value, $question->status, $question->created_by]);
        $this->assertSame(['planets', 'week 1'], $question->tags->pluck('tag')->all());

        // The page opens again, and one more save adds a version instead of a question.
        $this->actingAs($this->teacher)->get(route('courses.questions.edit', [$this->course, $question]))->assertOk()->assertSee("A {$type}");
        $this->edit($question)->call('save', true)->assertHasNoErrors()->assertSee('Question saved.')->assertNoRedirect();
        $this->assertSame([2, 1], $question->versions()->pluck('number')->all());
        $this->assertSame(1, Question::count());
    }

    public function test_one_or_several_answers_is_a_setting(): void
    {
        $question = $this->make(...array_slice(self::forms()['single choice'], 0, 2));

        $this->edit($question)->set('form.multiple', true)->set('form.choices.1.fraction', '0')->call('save')->assertHasNoErrors();

        $this->assertSame('multiple_choice', $question->fresh()->type->value);
        $this->assertSame('single_choice', $question->versions()->get()->last()->type->value);
    }

    public function test_a_new_question_from_a_quiz_goes_into_that_quiz(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        Question::factory()->inQuiz($quiz, ['page' => 1])->create();
        Question::factory()->inQuiz($quiz, ['page' => 2])->create();

        $save = fn (string $state) => $this->editor(['type' => 'description', 'quiz' => $quiz->id, 'page' => 1])
            ->set('form.name', 'Intro')->set('form.text', 'Read this')->set('state', $state)->call('save')->assertHasNoErrors()->assertRedirect(route('quizzes.questions', $quiz));

        $save('draft');
        $this->assertSame(2, $quiz->slots()->count());

        $save('ready');
        $slot = $quiz->slots()->get()[1];
        $this->assertSame(['Intro', 1, '0.00'], [$slot->question->latestVersion->name, $slot->page, $slot->mark]);
    }

    public function test_editing_never_changes_attempts_already_started(): void
    {
        $question = Question::factory()->for($this->category, 'category')->create();
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $attempt = QuizAttempt::factory()->create(['activity_id' => $quiz->id]);
        $answer = QuizAnswer::factory()->create(['quiz_attempt_id' => $attempt->id, 'question_id' => $question->id]);
        $before = [$answer->question, $answer->answer_key];

        $this->edit($question)->set('form.text', 'New wording')->call('save', true)->assertSee('Attempts already started keep the old version.');

        $this->assertSame($before, [$answer->fresh()->question, $answer->fresh()->answer_key]);
        $this->assertSame('New wording', $question->fresh()->latestVersion->text);
    }

    public function test_mistakes_are_shown_at_the_field(): void
    {
        $this->editor(['type' => 'single_choice'])->call('save')->assertHasErrors(['form.name', 'form.text'])
            ->set('form.name', 'N')->set('form.text', 'T')->call('save')->assertHasErrors('form.choices')
            ->set('form.default_mark', '0')->call('save')->assertHasErrors('form.default_mark')
            ->set('form.choices.0.fraction', '37')->call('save')->assertHasErrors('form.choices.0.fraction')
            ->set('form.numbering', 'roman')->call('save')->assertHasErrors('form.numbering')
            ->set('form.secret', 'x')->call('save')->assertHasErrors('form');

        $this->editor(['type' => 'numeric'])->set('form.name', 'N')->set('form.text', 'T')->set('form.answers.0.text', 'three')->call('save')->assertHasErrors('form.answers.0.text');
        $this->editor(['type' => 'matching'])->set('form.name', 'N')->set('form.text', 'T')->set('form.pairs.0.stem', 'Dog')->call('save')->assertHasErrors('form.pairs.0.answer');
        $this->assertSame(0, Question::count());
    }

    public function test_more_rows_and_the_numbers_of_a_formula(): void
    {
        $editor = $this->editor(['type' => 'calculated'])->call('addRows', 'answers')->assertCount('form.answers', 4)->call('addRows', 'hints', 1)->assertCount('form.hints', 1);

        $editor->set('form.text', 'A {width} by {height} field')->set('form.answers.0.text', '{width} * {height}')->call('findWildcards');
        $this->assertSame(['width', 'height'], array_column($editor->get('form.wildcards'), 'name'));

        $this->editor(['type' => 'essay'])->call('findWildcards')->assertNotFound();
        $this->editor(['type' => 'essay'])->call('addRows', 'secrets')->assertNotFound();
    }

    public function test_only_editing_staff_of_this_course_get_in(): void
    {
        $question = Question::factory()->for($this->category, 'category')->create();
        $foreign = Question::factory()->create();
        $create = route('courses.questions.create', ['course' => $this->course, 'type' => 'essay']);

        foreach (['assistant' => 403, 'student' => 403] as $role => $status) {
            $person = $this->person($role);
            $this->actingAs($person)->get($create)->assertStatus($status);
            $this->actingAs($person)->get(route('courses.questions.edit', [$this->course, $question]))->assertStatus($status);
            $this->actingAs($person)->get(route('courses.questions.preview', [$this->course, $question]))->assertStatus($status);
        }

        $this->actingAs($this->teacher)->get($create)->assertOk();
        $this->get(route('courses.questions.create', ['course' => $this->course, 'type' => 'magic']))->assertNotFound();
        $this->get(route('courses.questions.edit', [$this->course, $foreign]))->assertNotFound();
        $this->get(route('courses.questions.preview', [$this->course, $foreign]))->assertNotFound();
        $this->get(route('courses.questions.create', ['course' => $this->course, 'type' => 'essay', 'category' => $foreign->category_id]))->assertNotFound();
        $this->get(route('courses.questions.create', ['course' => $this->course, 'type' => 'essay', 'quiz' => Activity::factory()->quiz()->create()->id]))->assertNotFound();

        $this->edit($question)->set('category_id', $foreign->category_id)->call('save')->assertNotFound();
    }

    #[DataProvider('forms')]
    public function test_staff_can_try_a_question_out(string $type, array $fields): void
    {
        $question = $this->make($type, $fields);
        $preview = Livewire::actingAs($this->teacher)->test(PreviewQuestion::class, ['course' => $this->course, 'question' => $question->id])->assertSee('Submit and finish');
        $this->assertStringNotContainsString('answer_key', json_encode($preview->snapshot));

        if (in_array($type, ['essay', 'description'], true)) {
            $preview->call('finish')->assertHasNoErrors();
        } else {
            $preview->set('mark', '4')->call('fillIn')->call('finish')->assertHasNoErrors()->assertSee('Mark 4 out of 4')
                ->call('restart')->call('finish')->assertSee('Mark 0 out of 4');
        }

        $this->assertSame(0, QuizAttempt::count());
    }

    public function test_a_preview_follows_the_chosen_behaviour(): void
    {
        $question = $this->make('matching', ['penalty' => '50', 'hints' => [['text' => 'Look again', 'clear' => true, 'count' => true]]] + self::forms()['matching'][1]);
        $preview = Livewire::actingAs($this->teacher)->test(PreviewQuestion::class, ['course' => $this->course, 'question' => $question->id])->set('mark', '4');
        $right = $preview->assertDontSeeHtml('wire:click="check"')->call('fillIn')->get('answer');
        $preview->call('check')->assertNotFound();

        $wrong = array_replace($right, [array_key_first($right) => end($right)]);

        $start = fn (string $behaviour) => Livewire::actingAs($this->teacher)->test(PreviewQuestion::class, ['course' => $this->course, 'question' => $question->id])
            ->set('mark', '4')->set('behaviour', $behaviour)->assertSet('finished', false);

        $start('immediate')->call('check')->assertHasErrors('answer')
            ->call('fillIn')->call('check')->assertHasNoErrors()->assertSee('Mark 4 out of 4');

        // Half of the mark is lost for the first, wrong try.
        $page = $start('interactive')->set('answer', $wrong)->call('check')->assertSee('Look again')->assertSee('Tries left: 1')->assertDontSee('Mark 4');
        $page->call('check')->assertNotFound();
        $page = $start('interactive')->set('answer', $wrong)->call('check')->call('tryAgain')->assertDontSee('Look again');
        $this->assertCount(count($wrong) - 1, array_filter($page->get('answer')));
        $page->call('fillIn')->call('check')->assertSee('Mark 2 out of 4');

        $start('adaptive')->call('fillIn')->call('check')->assertSet('finished', false)->assertSee('Last check:')->call('finish')->assertSee('Mark 4 out of 4');
        $this->assertSame(0, QuizAttempt::count());
    }

    public function test_an_older_version_can_be_previewed(): void
    {
        $question = $this->make('essay', ['text' => 'First wording']);
        Bank::save($question, $this->category, $this->teacher, ['type' => 'essay', 'name' => 'New', 'text' => 'Second wording']);

        $this->actingAs($this->teacher);
        $this->get(route('courses.questions.preview', [$this->course, $question]))->assertSee('Second wording');
        $this->get(route('courses.questions.preview', ['course' => $this->course, 'question' => $question, 'version' => 1]))->assertSee('First wording');
        $this->get(route('courses.questions.preview', ['course' => $this->course, 'question' => $question, 'version' => 9]))->assertNotFound();
    }

    /** @param  array<string, mixed>  $query */
    private function editor(array $query): Testable
    {
        return Livewire::actingAs($this->teacher)->withQueryParams($query)->test(EditQuestion::class, ['course' => $this->course]);
    }

    private function edit(Question $question): Testable
    {
        return Livewire::actingAs($this->teacher)->test(EditQuestion::class, ['course' => $this->course, 'question' => $question->id]);
    }
}
