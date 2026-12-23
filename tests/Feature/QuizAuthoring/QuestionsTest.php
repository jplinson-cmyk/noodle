<?php

namespace Tests\Feature\QuizAuthoring;

use App\Livewire\Quizzes\Authoring\Questions;
use App\Livewire\Quizzes\Taking\PreviewQuiz;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Enrolment;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuizAttempt;
use App\Models\QuizSlot;
use App\Quizzes\AttemptGrader;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\QuizContents;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class QuestionsTest extends QuizAuthoringTestCase
{
    #[DataProvider('access')]
    public function test_who_can_open_the_editor(string $role, int $status): void
    {
        $this->actingAs($this->person($role))->get(route('quizzes.questions', $this->quiz))->assertStatus($status);
    }

    public static function access(): array
    {
        return [['admin', 200], ['manager', 200], ['teacher', 200], ['assistant', 403], ['student', 403], ['other', 404]];
    }

    public function test_signed_out_visitors_are_sent_to_sign_in(): void
    {
        $this->get(route('quizzes.questions', $this->quiz))->assertRedirect(route('login'));
    }

    public function test_a_hidden_quiz_is_not_found_for_a_student(): void
    {
        $this->quiz->forceFill(['is_visible' => false])->save();

        $this->actingAs($this->student)->get(route('quizzes.questions', $this->quiz))->assertNotFound();
    }

    public function test_a_teacher_of_another_course_is_refused(): void
    {
        $stranger = Enrolment::factory()->teacher()->create()->user;

        $this->actingAs($stranger)->get(route('quizzes.questions', $this->quiz))->assertNotFound();
    }

    public function test_an_activity_of_another_type_is_not_found(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create();

        $this->actingAs($this->teacher)->get(route('quizzes.questions', $page))->assertNotFound();
    }

    public function test_every_action_checks_permission_again(): void
    {
        $slot = $this->slot($this->question());
        $section = $this->quiz->quiz->sections()->value('id');
        $actions = [
            ['saveMaxPoints'], ['repaginate'], ['saveMark', $slot->id, '3'], ['useVersion', $slot->id, '1'], ['move', $slot->id, 1], ['sortSlot', $slot->id, 0, 1],
            ['changeBreak', $slot->id], ['delete', $slot->id], ['deleteSelected'], ['addHeading', 1], ['renameSection', $section, 'X'], ['shuffleSection', $section, true],
            ['removeSection', $section], ['openDialog', 'bank'], ['addPicked'], ['addRandom'], ['remark', $slot->id],
        ];

        foreach ($actions as $call) {
            $editor = $this->editor();

            $this->setRole('student');
            $editor->call(...$call)->assertForbidden();
            $this->setRole('teacher');
        }

        $this->assertModelExists($slot);
    }

    public function test_slots_and_sections_of_another_quiz_cannot_be_touched(): void
    {
        $other = Activity::factory()->for($this->course)->quiz()->create();
        $slot = $this->slot(Question::factory()->inQuiz($other)->create());
        $section = $other->quiz->sections()->value('id');

        foreach ([['delete', $slot->id], ['remark', $slot->id], ['move', $slot->id, 1], ['saveMark', $slot->id, '5'], ['useVersion', $slot->id, ''], ['sortSlot', $slot->id, 0, 1],
            ['changeBreak', $slot->id], ['renameSection', $section, 'X'], ['shuffleSection', $section, true], ['removeSection', $section]] as $call) {
            $this->editor()->call(...$call)->assertNotFound();
        }

        $this->question();
        $this->editor()->set('selected', [(string) $slot->id])->call('deleteSelected');
        $this->assertModelExists($slot);
    }

    public function test_the_activity_and_dialog_state_are_locked(): void
    {
        foreach (['activity', 'dialog', 'page'] as $property) {
            try {
                $this->editor()->set($property, 1);
                $this->fail("$property is not locked.");
            } catch (CannotUpdateLockedPropertyException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_the_page_lists_questions_with_marks_and_totals(): void
    {
        $this->question(mark: 2.5);
        $this->question('description');
        $this->question('essay');

        $this->editor()
            ->assertSee('Closest planet')->assertSee('Read this')->assertSee('Seasons')
            ->assertSee('Questions: 3')->assertSee('Total of marks: 3.50')->assertSee(route('quizzes.preview', $this->quiz));
    }

    public function test_an_empty_quiz_invites_the_teacher_to_add_questions(): void
    {
        $this->editor()->assertSee('No questions yet')->assertSee('from question bank')->assertDontSee('Repaginate</button>', false);
    }

    public function test_marks_and_the_maximum_grade_are_edited_in_place(): void
    {
        $slot = $this->slot($this->question());

        $this->editor()
            ->call('saveMark', $slot->id, '2.5')->assertHasNoErrors()->assertSee('Total of marks: 2.50')
            ->call('saveMark', $slot->id, '-1')->assertHasErrors("mark.{$slot->id}")
            ->set('max_points', '40')->call('saveMaxPoints')->assertHasNoErrors()
            ->set('max_points', '0')->call('saveMaxPoints')->assertHasErrors('max_points');

        $this->assertSame('2.50', $slot->fresh()->mark);
        $this->assertSame('40.00', $this->quiz->gradeItem()->first()->max_points);
    }

    public function test_questions_can_be_reordered_across_pages(): void
    {
        [$a, $b, $c] = [$this->slot($this->question()), $this->slot($this->question()), $this->slot($this->question())];
        QuizContents::repaginate($this->quiz, 2);
        $this->assertSame([[$a->id, 1], [$b->id, 1], [$c->id, 2]], $this->order());

        // First onto the page before, then past the neighbour.
        $editor = $this->editor()->call('move', $c->id, -1)->assertSee('Question is now number 3 of 3, on page 1.');
        $this->assertSame([[$a->id, 1], [$b->id, 1], [$c->id, 1]], $this->order());

        $editor->call('move', $c->id, -1);
        $this->assertSame([[$a->id, 1], [$c->id, 1], [$b->id, 1]], $this->order());

        $editor->call('move', $a->id, -1); // already first
        $editor->call('sortSlot', $a->id, 2, 1); // dragged to the end
        $this->assertSame([[$c->id, 1], [$b->id, 1], [$a->id, 1]], $this->order());
    }

    public function test_page_breaks_and_repaginate(): void
    {
        [$a, $b, $c] = [$this->slot($this->question()), $this->slot($this->question()), $this->slot($this->question())];
        QuizContents::repaginate($this->quiz, 0);

        $editor = $this->editor()->call('changeBreak', $b->id);
        $this->assertSame([[$a->id, 1], [$b->id, 2], [$c->id, 2]], $this->order());

        $editor->call('changeBreak', $b->id);
        $this->assertSame([[$a->id, 1], [$b->id, 1], [$c->id, 1]], $this->order());

        $editor->set('per_page', '1')->call('repaginate')->assertHasNoErrors();
        $this->assertSame([[$a->id, 1], [$b->id, 2], [$c->id, 3]], $this->order());
        $this->assertSame(1, $this->quiz->quiz->fresh()->questions_per_page);

        $editor->set('per_page', '51')->call('repaginate')->assertHasErrors('per_page');

        // A section starts on a new page, so the count starts again there.
        $d = $this->slot($this->question());
        $this->editor()->call('addHeading', 2)->set('per_page', '2')->call('repaginate')->assertHasNoErrors();
        $this->assertSame([[$a->id, 1], [$b->id, 2], [$c->id, 2], [$d->id, 3]], $this->order());
    }

    public function test_sections_get_headings_and_shuffle(): void
    {
        [$a, $b] = [$this->slot($this->question()), $this->slot($this->question())];
        QuizContents::repaginate($this->quiz, 1);

        $editor = $this->editor()->call('addHeading', 1)->assertSee('A section already starts at this question.')->call('addHeading', 2);
        $section = $b->refresh()->section;
        $this->assertNotSame($a->refresh()->section_id, $section->id);

        $editor->call('renameSection', $section->id, 'Part two')->call('shuffleSection', $section->id, true)
            ->call('renameSection', $section->id, str_repeat('x', 201))->assertHasErrors("heading.{$section->id}");
        $this->assertSame(['Part two', true], [$section->refresh()->heading, $section->shuffle]);

        $this->assertSame([null, 'Part two'], array_column(AttemptQuestions::draw($this->quiz), 'heading'));

        $editor->call('removeSection', $section->id);
        $this->assertModelMissing($section);
        $this->assertSame($a->section_id, $b->refresh()->section_id);
        $this->assertSame([[$a->id, 1], [$b->id, 2]], $this->order());
    }

    public function test_questions_are_added_from_the_bank_of_this_course_only(): void
    {
        $category = QuestionCategory::defaultFor($this->course);
        $ready = Question::factory()->for($category, 'category')->create();
        $draft = Question::factory()->for($category, 'category')->draft()->create();
        $foreign = Question::factory()->create();

        $this->editor()->call('openDialog', 'bank')
            ->assertViewHas('bank', fn ($bank) => $bank->modelKeys() === [$ready->id])
            ->call('addPicked')->assertHasErrors('picked')
            ->set('picked', [(string) $ready->id, (string) $draft->id, (string) $foreign->id])
            ->call('addPicked')->assertHasNoErrors()->assertSee('1 question added.');

        $this->assertSame([$ready->id], $this->quiz->slots()->pluck('question_id')->all());

        // The same question twice in one quiz would be asked twice.
        $this->editor()->call('openDialog', 'bank')->set('picked', [(string) $ready->id])->call('addPicked');
        $this->assertSame(1, $this->quiz->slots()->count());

        $foreignCategory = $foreign->category_id;
        $this->editor()->call('openDialog', 'random')->set('category_id', $foreignCategory)->assertNotFound();
    }

    public function test_random_questions_warn_when_the_category_is_too_small(): void
    {
        $category = QuestionCategory::defaultFor($this->course);
        Question::factory()->count(2)->for($category, 'category')->create();

        $editor = $this->editor()->call('openDialog', 'random')->set('category_id', $category->id)
            ->assertSee('2 ready questions are left to draw.')
            ->set('count', 3)->call('addRandom')->assertHasErrors('count')
            ->set('count', 2)->call('addRandom')->assertHasNoErrors()
            ->assertSee("Random ({$category->name})")
            ->assertDontSee('Students cannot start an attempt');

        $rows = AttemptQuestions::draw($this->quiz->fresh());
        $this->assertCount(2, array_unique(array_column($rows, 'question_id')));

        // Nothing is left to draw, and a question that goes back to draft afterwards still warns.
        $editor->call('openDialog', 'random')->call('addRandom')->assertHasErrors('count');
        Question::query()->first()->update(['status' => 'draft']);
        $this->editor()->assertSee('Students cannot start an attempt');
    }

    public function test_a_random_question_can_be_changed_later(): void
    {
        $category = QuestionCategory::defaultFor($this->course);
        $other = QuestionCategory::factory()->create(['course_id' => $this->course->id]);
        $tagged = Question::factory()->for($other, 'category')->create();
        Bank::tag($tagged, ['hard']);
        QuizContents::addRandom($this->quiz, $category, true, [], 1);
        $slot = $this->quiz->slots()->sole();

        $editor = $this->editor()->call('editRandom', $slot->id)
            ->assertSet('category_id', $category->id)->assertSee('Edit random question')
            ->set('category_id', $other->id)->set('subcategories', false)->set('tags', ['hard'])
            ->call('addRandom')->assertHasNoErrors()->assertSee('Random question changed.');

        $slot = $this->quiz->slots()->sole();
        $this->assertSame([$other->id, false, ['hard']], [$slot->random_category_id, $slot->random_subcategories, $slot->random_tags]);

        // The next random question is a new one again.
        $editor->call('openDialog', 'random')->call('addRandom')->assertHasNoErrors();
        $this->assertSame(2, $this->quiz->slots()->count());

        $this->editor()->call('editRandom', $this->slot($this->question())->id)->assertNotFound();
        $this->editor()->call('editRandom', $slot->id)->set('category_id', QuestionCategory::factory()->create()->id)->assertNotFound();
    }

    public function test_a_slot_can_stay_on_an_older_version(): void
    {
        $question = $this->question();
        $question->versions()->create(['number' => 2, 'type' => 'single_choice', 'name' => 'Second', 'text' => 'Second wording',
            'content' => $question->latestVersion->content, 'answer_key' => ['correct' => ['a1']]]);
        $slot = $this->slot($question);
        $prompt = fn () => AttemptQuestions::draw($this->quiz->fresh())[0]['question']['prompt'];

        $this->assertSame('Second wording', $prompt());

        $this->editor()->call('useVersion', $slot->id, '1')->call('useVersion', $slot->id, '7')->assertNotFound();
        $this->assertSame('Which planet is closest to the Sun?', $prompt());

        $this->editor()->call('useVersion', $slot->id, '');
        $this->assertSame('Second wording', $prompt());
    }

    public function test_removing_keeps_the_question_in_the_bank_and_in_attempts(): void
    {
        $question = $this->question();
        $this->question();
        $attempt = $this->attempt([$question->id => ['selected' => ['a1']]]);

        $this->editor()->call('delete', $this->slot($question)->id)->assertSee('It is still in the question bank.');

        $this->assertNotSoftDeleted($question);
        $this->assertSame(1, $this->quiz->slots()->count());
        $this->assertSame('Which planet is closest to the Sun?', $attempt->answers()->first()->question['prompt']);
    }

    public function test_all_questions_can_be_removed_at_once(): void
    {
        $slots = [$this->slot($this->question()), $this->slot($this->question())];
        $ids = array_map(fn (QuizSlot $slot) => (string) $slot->id, $slots);

        $this->editor()->set('selected', $ids)->call('deleteSelected');
        $this->assertSame(0, $this->quiz->slots()->count());
    }

    public function test_the_preview_shows_every_question_and_records_nothing(): void
    {
        foreach (['', 'multipleChoice', 'trueFalse', 'shortAnswer', 'numeric', 'essay', 'matching', 'description'] as $state) {
            $this->question($state);
        }

        QuizContents::repaginate($this->quiz, 0);

        Livewire::actingAs($this->teacher)->test(PreviewQuiz::class, ['activity' => $this->quiz->fresh()])
            ->assertSee('Which planet is closest to the Sun?')
            ->assertSee('Choose all that apply.')
            ->assertSee('Explain why the seasons change.')
            ->assertSee('Read the text before you go on.')
            ->assertDontSee('Mercury orbits nearest to the Sun.')
            ->call('fillIn')->call('finish')->assertHasNoErrors()
            ->assertSee('Mercury orbits nearest to the Sun.')->assertDontSee('Incorrect')->assertDontSee('Partially correct');

        $this->assertSame(0, QuizAttempt::count());
    }

    public function test_question_text_cannot_run_scripts(): void
    {
        $this->question(version: [
            'name' => '<script>alert(1)</script>',
            'text' => 'Hi <script>alert(1)</script>',
            'content' => ['options' => [['id' => 'a1', 'text' => '<img src=x onerror=alert(2)>'], ['id' => 'a2', 'text' => 'B']]],
        ]);

        $this->editor()->assertDontSeeHtml('<script>alert(1)')->assertDontSeeHtml('<img src=x');
        Livewire::actingAs($this->teacher)->test(PreviewQuiz::class, ['activity' => $this->quiz->fresh()])
            ->assertDontSeeHtml('<script>alert(1)')->assertDontSeeHtml('<img src=x');
    }

    public function test_remarking_applies_the_new_key_to_finished_and_open_attempts_of_this_quiz(): void
    {
        $question = $this->question();
        $wrong = $this->attempt([$question->id => ['selected' => ['a2']]]);
        AttemptGrader::grade($wrong);
        $open = $this->attempt([$question->id => ['selected' => ['a2']]], 'in_progress', $this->person('student'));
        $this->assertSame('0.00', $this->gradeOf($this->student)->points);

        $question->latestVersion->update(['answer_key' => ['correct' => ['a2']]]);
        $this->editor()->call('remark', $this->slot($question)->id)->assertSee('Updated the right answer in 2 attempts.');

        $this->assertSame('100.00', $this->gradeOf($this->student)->points);
        $this->assertSame(['a2'], $open->answers()->first()->answer_key['correct']);
        $this->assertSame('in_progress', $open->fresh()->status->value);
        $this->assertNull($open->answers()->first()->points);
        $this->assertSame(1, AuditEvent::where('name', 'question.remarked')->count());
    }

    public function test_remarking_uses_the_version_the_slot_is_fixed_to(): void
    {
        $question = $this->question();
        $first = $question->latestVersion;
        $question->versions()->create([...$first->only('type', 'name', 'text', 'content'), 'number' => 2, 'answer_key' => ['correct' => ['a2']]]);
        $attempt = $this->attempt([$question->id => ['selected' => ['a1']]]);
        $slot = $this->slot($question);
        $slot->update(['version' => 1]);

        $this->editor()->call('remark', $slot->id)->assertSee('Updated the right answer in 1 attempt.');
        $this->assertSame(['a1'], $attempt->answers()->first()->answer_key['correct']);

        $slot->update(['version' => null]);
        $this->editor()->call('remark', $slot->id);
        $this->assertSame(['a2'], $attempt->answers()->first()->answer_key['correct']);
    }

    public function test_remarking_skips_marks_by_a_person_and_attempts_that_never_showed_the_option(): void
    {
        $question = $this->question();
        $byHand = $this->attempt([$question->id => ['selected' => ['a2']]]);
        $byHand->answers()->first()->update(['points' => 0.25, 'marked_by' => $this->teacher->id]);
        $old = $this->attempt([$question->id => ['selected' => ['a1']]], student: $this->person('student'));
        AttemptGrader::grade($old);

        $version = $question->latestVersion;
        $version->update(['content' => ['options' => [...$version->content['options'], ['id' => 'a9', 'text' => 'Vulcan']]], 'answer_key' => ['correct' => ['a9']]]);
        $this->editor()->call('remark', $this->slot($question)->id)
            ->assertSee('Skipped 1 marked by a person.')
            ->assertSee('Skipped 1 that showed other choices.');

        $this->assertSame('0.25000', $byHand->answers()->first()->points);
        $this->assertSame('1.00000', $old->answers()->first()->points);
        $this->assertSame(['a1'], $old->answers()->first()->answer_key['correct']);
    }

    public function test_an_essay_cannot_be_remarked(): void
    {
        $this->editor()->call('remark', $this->slot($this->question('essay'))->id)->assertNotFound();
    }

    private function slot(Question $question): QuizSlot
    {
        return QuizSlot::where('question_id', $question->id)->sole();
    }

    /** @return list<array{0: int, 1: int}> slot id and page, in order */
    private function order(): array
    {
        return $this->quiz->slots()->get()->map(fn (QuizSlot $slot) => [$slot->id, $slot->page])->all();
    }

    private function setRole(string $role): void
    {
        Enrolment::where('user_id', $this->teacher->id)->update(['role' => $role]);
        $this->teacher->unsetRelation('enrolments');
    }

    private function editor(): Testable
    {
        return Livewire::actingAs($this->teacher)->test(Questions::class, ['activity' => $this->quiz->fresh()]);
    }
}
