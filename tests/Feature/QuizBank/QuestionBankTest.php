<?php

namespace Tests\Feature\QuizBank;

use App\Livewire\Quizzes\Authoring\BankCategories;
use App\Livewire\Quizzes\Authoring\QuestionBank;
use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuizSlot;
use App\Quizzes\Authoring\Bank;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class QuestionBankTest extends QuizBankTestCase
{
    public function test_who_can_open_the_bank(): void
    {
        foreach (['teacher' => 200, 'assistant' => 403, 'student' => 403] as $role => $status) {
            $person = $this->person($role);

            foreach (['courses.questions', 'courses.questions.categories', 'courses.questions.import', 'courses.questions.export'] as $route) {
                $this->actingAs($person)->get(route($route, $this->course))->assertStatus($status);
            }
        }

        $this->actingAs($this->teacher)->get(route('courses.show', $this->course))->assertSee('Question bank');
        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))->assertDontSee('Question bank');
    }

    public function test_the_table_filters_and_sorts(): void
    {
        $child = QuestionCategory::factory()->create(['course_id' => $this->course->id, 'parent_id' => $this->category->id]);
        $planet = $this->question(['name' => 'Alpha', 'text' => 'About planets']);
        $draft = $this->question(['name' => 'Beta'], 'draft');
        $essay = Question::factory()->essay()->for($child, 'category')->create();
        Bank::tag($essay, ['hard']);
        $foreign = Question::factory()->create();

        $ids = fn (Testable $page) => $page->viewData('questions')->getCollection()->pluck('id')->sort()->values()->all();
        $bank = $this->bank();

        $this->assertSame([$planet->id, $draft->id, $essay->id], $ids($bank));
        $this->assertSame([$planet->id, $draft->id], $ids($bank->set('subcategories', false)));
        $this->assertSame([$planet->id], $ids($bank->set('search', 'PLANETS')));
        $this->assertSame([$draft->id], $ids($bank->call('clearFilters')->set('state', 'draft')));
        $this->assertSame([$essay->id], $ids($bank->call('clearFilters')->set('subcategories', true)->set('tag', 'hard')));
        $this->assertSame([$essay->id], $ids($bank->call('clearFilters')->set('type', 'essay')));

        $names = fn (Testable $page) => $page->viewData('questions')->getCollection()->pluck('latestVersion.name')->all();
        $this->assertSame(['Alpha', 'Beta', 'Seasons'], $names($bank->call('clearFilters')->call('sortBy', 'name')));
        $this->assertSame(['Seasons', 'Beta', 'Alpha'], $names($bank->call('sortBy', 'name')));
        $bank->call('sortBy', 'answer_key')->assertNotFound();

        $this->actingAs($this->teacher)->get(route('courses.questions', ['course' => $this->course, 'category' => $foreign->category_id]))->assertOk()->assertDontSee($foreign->category->name);
    }

    public function test_filters_are_conditions_that_count_once_applied(): void
    {
        $easy = $this->question(['name' => 'Alpha']);
        Bank::tag($easy, ['easy']);
        $this->question(['name' => 'Beta']);

        $bank = $this->bank()->assertSet('conditions', ['search'])
            ->call('addCondition', 'tag')->set('draft.tag', 'easy')->assertSee('Beta')
            ->call('applyFilters')->assertHasNoErrors()->assertSet('tag', 'easy')->assertDontSee('Beta')->assertSee('Remove filter Tag')
            ->call('dropCondition', 'tag')->assertSet('tag', '')->assertSee('Beta')->assertDontSee('Remove filter Tag');

        $bank->set('draft', ['search' => ['an array']])->call('applyFilters')->assertHasErrors('draft.search');
        $this->bank()->call('addCondition', 'course')->assertNotFound();
        $this->bank()->call('dropCondition', 'course')->assertNotFound();

        // A link with filters opens with their conditions filled in.
        Livewire::withQueryParams(['tag' => 'easy'])->actingAs($this->teacher)->test(QuestionBank::class, ['course' => $this->course])
            ->assertSet('conditions', ['search', 'tag'])->assertSet('draft.tag', 'easy')->assertDontSee('Beta');
    }

    public function test_tags_in_use_in_this_course_are_offered(): void
    {
        Bank::tag($this->question(['name' => 'Alpha']), ['easy']);
        Bank::tag(Question::factory()->create(), ['elsewhere']);

        $this->assertSame(['easy'], Bank::tags($this->course)->all());
        $this->bank()->assertSee('Tags already in use')->assertDontSee('elsewhere');
        $this->actingAs($this->teacher)->get(route('courses.questions.create', ['course' => $this->course, 'type' => 'essay']))->assertOk()->assertSee('Tags already in use');
    }

    public function test_the_number_of_queries_does_not_grow_with_the_list(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $this->actingAs($this->teacher);
        $count = function (string $url): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->get($url)->assertOk();

            return count(DB::getQueryLog());
        };

        foreach ([route('courses.questions', $this->course), route('quizzes.questions', $quiz)] as $url) {
            Question::factory()->count(2)->inQuiz($quiz)->create(['created_by' => $this->teacher->id]);
            $count($url); // the first visit also fills caches
            $few = $count($url);
            Question::factory()->count(8)->inQuiz($quiz)->create(['created_by' => $this->person('teacher')->id]);
            $this->assertSame($few, $count($url), $url);
        }
    }

    public function test_status_duplicate_tags_and_history(): void
    {
        $question = $this->question();

        $this->bank()->call('changeStatus', $question->id, 'draft')
            ->call('duplicate', $question->id)->assertSee('Closest planet (copy)')
            ->call('editTags', $question->id)->set('tags', 'Space,  easy , ')->call('saveTags')->assertHasNoErrors()
            ->call('showHistory', $question->id)->assertSee('History of Closest planet')
            ->call('changeStatus', $question->id, 'gone')->assertNotFound();

        $this->assertSame('draft', $question->fresh()->status);
        $this->assertSame(['easy', 'space'], $question->tags()->pluck('tag')->all());
        $this->assertSame(2, Question::count());
        $this->assertSame(['a1'], Question::latest('id')->first()->latestVersion->answer_key['correct']);
    }

    public function test_deleted_questions_stay_in_the_quizzes_that_use_them(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $used = Question::factory()->inQuiz($quiz)->create();
        $other = $this->question();

        $this->bank()->assertSee('1 quiz')->set('selected', [(string) $used->id, (string) $other->id])->call('deleteSelected');

        $this->assertSoftDeleted($used);
        $this->assertSoftDeleted($other);
        $this->assertSame('Closest planet', $quiz->slots()->sole()->currentVersion()->name);
        $this->actingAs($this->teacher)->get(route('quizzes.questions', $quiz))->assertOk()->assertSee('Deleted from the bank');
    }

    public function test_questions_of_another_course_cannot_be_touched(): void
    {
        $foreign = Question::factory()->create();

        foreach ([['delete', $foreign->id], ['duplicate', $foreign->id], ['changeStatus', $foreign->id, 'draft'], ['editTags', $foreign->id], ['showHistory', $foreign->id]] as $call) {
            $this->bank()->call(...$call)->assertNotFound();
        }

        $this->bank()->set('selected', [(string) $foreign->id])->call('deleteSelected')->set('selected', [(string) $foreign->id])->set('target', $this->category->id)->call('moveSelected');
        $this->bank()->set('selected', [(string) $this->question()->id])->set('target', $foreign->category_id)->call('moveSelected')->assertNotFound();
        $this->bank()->set('category_id', $foreign->category_id)->assertNotFound();

        $this->assertNotSoftDeleted($foreign);
        $this->assertSame($foreign->category_id, $foreign->fresh()->category_id);
    }

    public function test_selected_questions_move_to_another_category(): void
    {
        $question = $this->question();
        $target = QuestionCategory::factory()->create(['course_id' => $this->course->id]);

        $this->bank()->set('selected', [(string) $question->id])->call('moveSelected')->assertHasErrors('target')
            ->set('target', $target->id)->call('moveSelected')->assertHasNoErrors();

        $this->assertSame($target->id, $question->fresh()->category_id);
    }

    public function test_categories_are_added_edited_moved_and_deleted(): void
    {
        $page = $this->categories()->set('name', 'Biology')->set('parent_id', $this->category->id)->call('save')->assertHasNoErrors()
            ->set('name', 'Cells')->set('parent_id', (string) QuestionCategory::where('name', 'Biology')->value('id'))->call('save')->assertHasNoErrors()
            ->set('name', '')->call('save')->assertHasErrors('name');

        $biology = QuestionCategory::where('name', 'Biology')->sole();
        $cells = QuestionCategory::where('name', 'Cells')->sole();
        $question = Question::factory()->for($biology, 'category')->create();
        $slot = QuizSlot::factory()->random($biology)->create();

        $page->call('edit', $biology->id)->assertSet('name', 'Biology')->set('parent_id', $cells->id)->call('save')->assertHasErrors('parent_id')
            ->set('parent_id', '')->set('name', 'Life')->call('save')->assertHasNoErrors();
        $this->assertSame(['Life', null], [$biology->refresh()->name, $biology->parent_id]);

        $page->call('move', $biology->id, -1);
        $this->assertSame($biology->id, Bank::tree($this->course)->first()->id);

        $page->call('askDelete', $biology->id)->call('delete')->assertHasErrors('target')
            ->set('target', $biology->id)->call('delete')->assertHasErrors('target')
            ->set('target', $cells->id)->call('delete')->assertHasNoErrors();
        $this->assertModelMissing($biology);
        $this->assertSame([$cells->id, $cells->id, null], [$question->fresh()->category_id, $slot->fresh()->random_category_id, $cells->fresh()->parent_id]);
    }

    public function test_editing_a_category_keeps_its_place(): void
    {
        $under = ['course_id' => $this->course->id, 'parent_id' => $this->category->id];
        $first = QuestionCategory::factory()->create([...$under, 'name' => 'First', 'position' => 1]);
        QuestionCategory::factory()->create([...$under, 'name' => 'Second', 'position' => 2]);

        // The browser sends the parent as text.
        $this->categories()->call('edit', $first->id)->set('parent_id', (string) $this->category->id)->set('name', 'First, renamed')->call('save')->assertHasNoErrors();

        $this->assertSame(['First, renamed', 1], [$first->refresh()->name, $first->position]);
    }

    public function test_a_phone_shows_every_fact_under_the_name(): void
    {
        $question = $this->question();
        $row = str($this->bank()->html())->after("wire:key=\"question-{$question->id}\"")->before('</tr>');

        // The columns a phone hides come back as lines of the question cell.
        $lines = $row->after('data-phone-facts')->before('</dl>');
        foreach (['Type', 'Version', 'Usage', 'Last used', 'Created by', 'Last changed', 'Not used', 'v1'] as $fact) {
            $this->assertStringContainsString($fact, $lines);
        }
    }

    public function test_categories_of_another_course_cannot_be_touched(): void
    {
        $foreign = QuestionCategory::factory()->create();

        foreach ([['edit', $foreign->id], ['askDelete', $foreign->id], ['move', $foreign->id, 1]] as $call) {
            $this->categories()->call(...$call)->assertNotFound();
        }

        $this->categories()->set('name', 'X')->set('parent_id', $foreign->id)->call('save')->assertHasErrors('parent_id');
    }

    /** @param  array<string, mixed>  $version */
    private function question(array $version = [], string $status = 'ready'): Question
    {
        $factory = Question::factory()->for($this->category, 'category')->state(['status' => $status]);

        return ($version ? $factory->version($version) : $factory)->create();
    }

    private function bank(): Testable
    {
        return Livewire::actingAs($this->teacher)->test(QuestionBank::class, ['course' => $this->course]);
    }

    private function categories(): Testable
    {
        return Livewire::actingAs($this->teacher)->test(BankCategories::class, ['course' => $this->course]);
    }
}
