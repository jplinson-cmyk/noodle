<?php

namespace Tests\Feature\Activities;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Feedback\FeedbackSent;
use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Groups\Groups;
use App\Livewire\Feedback\AnalysisPage;
use App\Livewire\Feedback\AnswerFeedback;
use App\Livewire\Feedback\EditQuestions;
use App\Livewire\Feedback\FeedbackHome;
use App\Livewire\Feedback\ResponseList;
use App\Livewire\Feedback\ShowResponse;
use App\Livewire\Feedback\Templates;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\FeedbackAnswer;
use App\Models\FeedbackItem;
use App\Models\FeedbackResponse;
use App\Models\FeedbackTemplate;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;

class FeedbackTest extends ActivitiesTestCase
{
    private const CHOICES = [['id' => 'a', 'text' => 'Too slow', 'value' => 1], ['id' => 'b', 'text' => 'Just right', 'value' => 3]];

    /** @param  array<string, mixed>  $settings */
    private function survey(array $settings = [], array $fields = []): Activity
    {
        return $this->activity('feedback', $settings, $fields);
    }

    /** @param  array<string, mixed>  $values */
    private function item(Activity $activity, string $type, array $values = []): FeedbackItem
    {
        return Questions::add($activity, ['type' => $type, 'prompt' => "A {$type} question", ...$values]);
    }

    private function rated(Activity $activity, bool $required = false): FeedbackItem
    {
        return $this->item($activity, 'rated', ['prompt' => 'How was the pace?', 'is_required' => $required, 'options' => ['style' => 'radio', 'choices' => self::CHOICES]]);
    }

    public function test_settings_are_saved_loaded_copied_and_locked_once_people_answered(): void
    {
        $type = ActivityTypes::get('feedback');
        $activity = $this->survey(['allows_many' => true, 'next_url' => 'https://example.com/next', 'completion_message' => 'Thanks']);
        $item = $this->rated($activity);

        $this->assertSame([
            'is_anonymous' => true, 'allows_many' => true, 'notifies_staff' => false, 'numbers_questions' => true,
            'shows_analysis' => false, 'completion_message' => 'Thanks', 'next_url' => 'https://example.com/next',
        ], $type->load($activity));

        Responses::send($activity, $this->student, [$item->id => 'b']);
        $copy = Activity::factory()->for($this->course)->create(['type' => 'feedback']);
        $type->duplicate($activity, $copy);
        $this->assertSame('How was the pace?', $copy->feedback->items->sole()->prompt);
        $this->assertSame(0, $copy->feedback->responses()->count());

        $this->expectException(ValidationException::class);
        $type->save($activity, ['is_anonymous' => false] + $type->load($activity));
    }

    public function test_the_settings_form_and_the_activity_page_open(): void
    {
        $activity = $this->survey();
        $this->rated($activity);

        $this->actingAs($this->teacher)->get(route('activities.create', [$this->course, $activity->section_id, 'feedback']))
            ->assertOk()->assertSee(['Record user names', 'Allow multiple submissions', 'Completion message']);
        $this->get(route('activities.show', $activity))->assertOk()->assertSee(['Edit questions', 'Analysis', 'Responses']);
        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()
            ->assertSee(['Answer the questions', 'Answers are anonymous'])->assertDontSee('Edit questions');
    }

    public function test_every_question_type_can_be_added_and_edited(): void
    {
        $activity = $this->survey();
        $page = Livewire::actingAs($this->teacher)->test(EditQuestions::class, ['activity' => $activity])
            ->call('add', 'page_break')->assertSee('Add a question before the page break.');

        $page->call('add', 'choice')->set('prompt', 'Pick some')->set('style', 'checkbox')->call('save')
            ->assertHasErrors(['choices.0.text', 'choices.1.text'])
            ->call('removeChoice', $page->get('choices')[2]['id'])
            ->set('choices.0.text', 'Red')->set('choices.1.text', 'Red')->call('save')->assertHasErrors('choices.0.text')
            ->set('choices.1.text', 'Blue')->call('save')->assertHasNoErrors();
        $page->call('add', 'rated')->set('prompt', 'Rate it')->set('style', 'checkbox')->call('save')->assertHasErrors('style');
        $page->call('add', 'numeric')->set('prompt', 'How old?')->set('min', '10')->set('max', '5')->call('save')->assertHasErrors('max')
            ->set('max', '99')->set('required', true)->call('save')->assertHasNoErrors();
        $page->call('add', 'short_text')->set('prompt', 'One word')->set('maxLength', '20')->call('save')->assertHasNoErrors();
        $page->call('add', 'long_text')->set('prompt', 'Tell us more')->set('label', 'more')->call('save')->assertHasNoErrors();
        $page->call('add', 'page_break')->call('add', 'page_break')->assertSee('Add a question before the page break.');
        $page->call('add', 'label')->call('save')->assertHasErrors('prompt')->set('prompt', 'Nearly done')->call('save')->assertHasNoErrors();
        $page->call('add', 'information')->set('shows', 'course')->call('save')->assertHasNoErrors();
        $page->call('add', 'nonsense')->assertNotFound();

        $items = $activity->feedback->items()->get();
        $this->assertSame(['choice', 'numeric', 'short_text', 'long_text', 'page_break', 'label', 'information'], $items->pluck('type')->all());
        $this->assertSame(['min' => 10, 'max' => 99], array_map(intval(...), $items[1]->options));
        $this->assertTrue($items[1]->is_required);

        Livewire::test(EditQuestions::class, ['activity' => $activity])->assertSee(['Pick some', 'Nearly done', $this->course->title])
            ->call('edit', $items[1]->id)->assertSet('min', '10')->set('prompt', 'Your age?')->call('save')->assertHasNoErrors()
            ->call('move', $items[1]->id, -1)
            ->call('delete', $items[2]->id);
        $this->assertSame(['Your age?', 'Pick some', 'Tell us more', '', 'Nearly done', ''], $activity->feedback->items()->pluck('prompt')->all());
    }

    public function test_a_student_answers_over_several_pages(): void
    {
        $activity = $this->survey(['is_anonymous' => false, 'completion_message' => 'Many **thanks**', 'shows_analysis' => true], ['completion_rule' => 'submitted']);
        $rated = $this->rated($activity, required: true);
        $this->item($activity, 'page_break');
        $number = $this->item($activity, 'numeric', ['options' => ['min' => 1, 'max' => 10]]);
        $several = $this->item($activity, 'choice', ['options' => ['style' => 'checkbox', 'choices' => self::CHOICES]]);
        $blank = $this->item($activity, 'long_text');

        $this->actingAs($this->student)->get(route('feedback.answer', $activity))->assertOk()
            ->assertSee(['How was the pace?', 'Just right', 'Your name is recorded'])->assertDontSee('A numeric question');

        $page = Livewire::test(AnswerFeedback::class, ['activity' => $activity])
            ->call('nextPage')->assertHasErrors("answers.{$rated->id}")->assertSet('page', 0)
            ->set("answers.{$rated->id}", 'nope')->call('nextPage')->assertHasErrors("answers.{$rated->id}")
            ->set("answers.{$rated->id}", 'b')->call('nextPage')->assertHasNoErrors()->assertSet('page', 1)
            ->set("answers.{$number->id}", '11')->call('send')->assertHasErrors("answers.{$number->id}")->assertSee('That is over the limit of 10.')
            ->set("answers.{$number->id}", '7')->set("answers.{$several->id}", ['a', 'b'])
            ->call('previousPage')->assertSet('page', 0)->call('nextPage')
            ->call('send')->assertHasNoErrors()->assertSet('finished', true)->assertSeeHtml('<strong>thanks</strong>');

        $response = FeedbackResponse::sole();
        $this->assertSame($this->student->id, $response->user_id);
        $values = $response->answers->pluck('value', 'feedback_item_id');
        $this->assertSame([['b'], 7, ['a', 'b'], null], [$values[$rated->id], $values[$number->id], $values[$several->id], $values[$blank->id]]);
        $this->assertTrue(ActivityCompletion::where('user_id', $this->student->id)->exists());

        // Once only.
        $page->call('send')->assertHasErrors();
        $this->get(route('feedback.answer', $activity))->assertRedirect(route('activities.show', $activity));
        Livewire::test(FeedbackHome::class, ['activity' => $activity])->assertSee('You have answered these questions.')->assertDontSee('Answer the questions');
        $this->assertSame(1, FeedbackResponse::count());
    }

    public function test_an_anonymous_answer_cannot_be_traced(): void
    {
        Notification::fake();
        $this->travelTo('2026-12-01 14:35:10');
        $activity = $this->survey(['notifies_staff' => true]);
        $item = $this->rated($activity);
        $this->item($activity, 'information', ['options' => ['shows' => 'date']]);
        Responses::send($activity, $this->student, [$item->id => 'a']);

        $response = FeedbackResponse::sole();
        $this->assertNull($response->user_id);
        $this->assertSame('2026-12-01 00:00:00', $response->submitted_at->toDateTimeString());
        $this->assertSame('2026-12-01', FeedbackAnswer::where('feedback_item_id', '!=', $item->id)->sole()->value);

        foreach ([ResponseList::class => [], ShowResponse::class => ['response' => $response->number], AnalysisPage::class => []] as $page => $with) {
            Livewire::actingAs($this->teacher)->test($page, ['activity' => $activity, ...$with])->assertOk()->assertDontSee($this->student->name);
        }
        Livewire::test(ResponseList::class, ['activity' => $activity])->assertSee('Anonymous entry (1)')->assertDontSee("Anonymous entry ({$response->number})")
            ->set('waiting', true)->assertDontSee('Not answered yet');

        Notification::assertSentTo($this->teacher, FeedbackSent::class, fn (FeedbackSent $sent) => ! str_contains(json_encode($sent->toArray($this->teacher)), $this->student->name)
            && $sent->author === null);
        Notification::assertNotSentTo($this->student, FeedbackSent::class);
    }

    public function test_a_menu_left_blank_is_no_answer_but_a_zero_is(): void
    {
        $activity = $this->survey();
        $menu = $this->item($activity, 'rated', ['options' => ['style' => 'dropdown', 'choices' => self::CHOICES]]);
        $text = $this->item($activity, 'short_text');
        Livewire::actingAs($this->student)->test(AnswerFeedback::class, ['activity' => $activity])
            ->set("answers.{$menu->id}", '')->set("answers.{$text->id}", '0')->call('send')->assertHasNoErrors();

        $this->assertSame([$menu->id => null, $text->id => '0'], FeedbackAnswer::pluck('value', 'feedback_item_id')->sortKeys()->all());
    }

    public function test_a_form_opened_under_another_promise_is_not_sent(): void
    {
        $activity = $this->survey();
        $item = $this->rated($activity);
        $page = Livewire::actingAs($this->student)->test(AnswerFeedback::class, ['activity' => $activity])->set("answers.{$item->id}", 'a');

        $activity->feedback->update(['is_anonymous' => false]);

        $page->call('send')->assertHasErrors('answers')->assertSee('Your name is recorded');
        $this->assertSame(0, FeedbackResponse::count());
        $page->call('send')->assertHasNoErrors();
        $this->assertSame($this->student->id, FeedbackResponse::sole()->user_id);
    }

    public function test_multiple_submissions_when_allowed(): void
    {
        $activity = $this->survey(['allows_many' => true]);
        $item = $this->rated($activity);
        Responses::send($activity, $this->student, [$item->id => 'a']);

        Livewire::actingAs($this->student)->test(AnswerFeedback::class, ['activity' => $activity])
            ->set("answers.{$item->id}", 'b')->call('send')->assertHasNoErrors();
        $this->assertSame(2, FeedbackResponse::count());
    }

    public function test_the_analysis_counts_and_averages(): void
    {
        $activity = $this->survey(['is_anonymous' => false]);
        $rated = $this->rated($activity);
        $text = $this->item($activity, 'short_text', ['options' => ['max_length' => 50]]);
        foreach (['a' => 'Slow down', 'b' => null] as $choice => $words) {
            Responses::send($activity, $this->member(), [$rated->id => $choice, $text->id => $words]);
        }
        Responses::send($activity, $this->student, [$rated->id => 'b', $text->id => '=1+1']);

        Livewire::actingAs($this->teacher)->test(AnalysisPage::class, ['activity' => $activity])
            ->assertSee(['3 answers', 'average 2.33', '2 (67%)', '1 (33%)', '2 answers', 'Slow down']);

        // Students only when it is switched on, and only after they answer.
        Livewire::actingAs($this->student)->test(AnalysisPage::class, ['activity' => $activity])->assertForbidden();
        $activity->feedback->update(['shows_analysis' => true]);
        $this->get(route('feedback.analysis', $activity))->assertOk()->assertDontSee('Export to CSV');
        Livewire::actingAs($this->member())->test(AnalysisPage::class, ['activity' => $activity])->assertForbidden();

        $csv = $this->actingAs($this->teacher)->get(route('feedback.export', $activity))->assertOk()->streamedContent();
        $this->assertStringContainsString("'=1+1", $csv);
        $this->assertStringContainsString($this->student->name, $csv);
        $this->actingAs($this->student)->get(route('feedback.export', $activity))->assertForbidden();
    }

    public function test_a_teacher_reads_and_deletes_one_response(): void
    {
        $activity = $this->survey(['is_anonymous' => false], ['completion_rule' => 'submitted']);
        $item = $this->rated($activity);
        $waiting = $this->member();
        $response = Responses::send($activity, $this->student, [$item->id => 'b']);

        $this->actingAs($this->teacher)->get(route('feedback.response', [$activity, $response->number]))->assertOk()->assertSee([$this->student->name, 'Just right']);
        Livewire::test(ResponseList::class, ['activity' => $activity])->assertSee($this->student->name)
            ->set('waiting', true)->assertSee($waiting->name)->assertDontSee($this->student->name);

        $assistant = $this->member(CourseRole::Assistant);
        Livewire::actingAs($assistant)->test(ShowResponse::class, ['activity' => $activity, 'response' => $response->number])->assertOk()
            ->call('delete')->assertForbidden();
        Livewire::actingAs($this->teacher)->test(ShowResponse::class, ['activity' => $activity, 'response' => $response->number])
            ->call('delete')->assertRedirect(route('feedback.responses', $activity));

        $this->assertSame([0, 0, 0], [FeedbackResponse::count(), FeedbackAnswer::count(), ActivityCompletion::count()]);
        $this->assertFalse(Responses::hasAnswered($activity, $this->student));
    }

    public function test_with_separate_groups_an_assistant_reads_named_answers_of_the_group_and_no_anonymous_ones(): void
    {
        $assistant = $this->member(CourseRole::Assistant);
        $group = Groups::create($this->course, ['name' => 'Red']);
        Groups::add($group, [$assistant->id, $this->student->id]);

        foreach ([[true, 0, 2], [false, 1, 2]] as [$anonymous, $forAssistant, $forTeacher]) {
            $activity = $this->survey(['is_anonymous' => $anonymous], ['group_mode' => 'separate']);
            $item = $this->rated($activity);
            Responses::send($activity, $this->student, [$item->id => 'a']);
            Responses::send($activity, $this->member(), [$item->id => 'b']);

            foreach ([[$assistant, $forAssistant], [$this->teacher, $forTeacher]] as [$user, $count]) {
                Livewire::actingAs($user->fresh())->test(FeedbackHome::class, ['activity' => $activity->fresh()])->assertViewHas('responses', $count);
                Livewire::test(AnalysisPage::class, ['activity' => $activity->fresh()])->assertViewHas('count', $count);
                $list = Livewire::test(ResponseList::class, ['activity' => $activity->fresh()])->assertViewHas('rows', fn ($rows) => $rows->total() === $count);
                $count === 0 ? $list->assertSee('only teachers can read anonymous answers') : $list->assertDontSee('only teachers can read');
            }
        }
    }

    public function test_a_teacher_trying_out_the_student_role_leaves_no_answer(): void
    {
        $activity = $this->survey();
        $item = $this->rated($activity);
        $page = Livewire::actingAs($this->teacher)->test(AnswerFeedback::class, ['activity' => $activity])->set("answers.{$item->id}", 'a');
        session(["role_switch.{$this->course->id}" => 'student']);

        Livewire::test(AnswerFeedback::class, ['activity' => $activity])->assertRedirect(route('activities.show', $activity));
        $page->call('send')->assertForbidden();
        $this->assertSame(0, FeedbackResponse::count());
    }

    public function test_what_people_answered_is_not_lost_without_a_warning(): void
    {
        $activity = $this->survey();
        $item = $this->rated($activity);
        $page = fn () => Livewire::actingAs($this->teacher)->test(EditQuestions::class, ['activity' => $activity->fresh()])->call('edit', $item->id);
        Livewire::actingAs($this->teacher)->test(Templates::class, ['activity' => $activity])->set('title', 'Mid-term')->call('save')->assertDontSee('People have already answered');
        $page()->call('addChoice')->call('removeChoice', 'a')->assertHasNoErrors()->assertCount('choices', 2);

        Responses::send($activity, $this->student, [$item->id => 'a']);
        $page()->call('addChoice')->call('removeChoice', 'a')->assertHasErrors('choices')->assertCount('choices', 3)
            ->call('removeChoice', 'b')->assertHasNoErrors()->assertCount('choices', 2);
        Livewire::test(Templates::class, ['activity' => $activity])->assertSee('People have already answered. Replace every question?');
        Livewire::test(EditQuestions::class, ['activity' => $activity])->assertSee(['People have already answered.', 'It also disappears from the analysis.']);
    }

    public function test_templates_stay_in_their_course_unless_shared_with_all(): void
    {
        $activity = $this->survey();
        $this->rated($activity);
        $elsewhere = Course::factory()->create();
        $foreign = FeedbackTemplate::create(['course_id' => $elsewhere->id, 'user_id' => $this->teacher->id, 'title' => 'Foreign', 'items' => []]);

        $page = Livewire::actingAs($this->teacher)->test(Templates::class, ['activity' => $activity])
            ->assertDontSee('Foreign')
            ->set('title', 'Mid-term')->call('save')->assertHasNoErrors()->assertSee('Mid-term');
        $page->call('useTemplate', $foreign->id, false)->assertNotFound();
        Livewire::test(Templates::class, ['activity' => $activity])->call('delete', $foreign->id)->assertNotFound();
        Livewire::test(Templates::class, ['activity' => $activity])->set('title', 'All')->set('everywhere', true)->call('save')->assertForbidden();

        $template = FeedbackTemplate::where('title', 'Mid-term')->sole();
        Livewire::test(Templates::class, ['activity' => $activity])->call('useTemplate', $template->id, false);
        $this->assertSame(2, $activity->feedback->items()->count());
        Livewire::test(Templates::class, ['activity' => $activity])->call('useTemplate', $template->id, true);
        $this->assertSame('How was the pace?', $activity->feedback->items()->sole()->prompt);

        Livewire::actingAs(User::factory()->admin()->create())->test(Templates::class, ['activity' => $activity])
            ->set('title', 'For all')->set('everywhere', true)->call('save')->assertHasNoErrors();
        $shared = FeedbackTemplate::whereNull('course_id')->sole();
        Livewire::actingAs($this->teacher)->test(Templates::class, ['activity' => $activity])->assertSee('For all')->call('delete', $shared->id)->assertForbidden();
    }

    public function test_ids_from_another_survey_are_not_found(): void
    {
        $activity = $this->survey();
        $other = $this->activity('feedback', course: Course::factory()->create());
        $item = $this->rated($other);
        $response = Responses::send($other, $this->student, [$item->id => 'a']);

        foreach ([['edit', $item->id], ['delete', $item->id], ['move', $item->id, 1]] as $call) {
            Livewire::actingAs($this->teacher)->test(EditQuestions::class, ['activity' => $activity])->call(...$call)->assertNotFound();
        }
        $this->get(route('feedback.response', [$activity, $response->number]))->assertNotFound();
    }

    public function test_who_may_open_what(): void
    {
        $activity = $this->survey();
        $this->rated($activity);
        $staffOnly = ['feedback.questions', 'feedback.templates', 'feedback.responses', 'feedback.export', 'feedback.analysis'];

        foreach ($staffOnly as $route) {
            $this->actingAs($this->student)->get(route($route, $activity))->assertForbidden();
            $this->actingAs(User::factory()->create())->get(route($route, $activity))->assertNotFound();
        }
        $assistant = $this->member(CourseRole::Assistant);
        $this->actingAs($assistant)->get(route('feedback.questions', $activity))->assertForbidden();
        $this->get(route('feedback.responses', $activity))->assertOk();

        // Staff see a preview and cannot send it.
        Livewire::actingAs($this->teacher)->test(AnswerFeedback::class, ['activity' => $activity])->assertSee('Close preview')
            ->call('send')->assertForbidden();

        $open = Livewire::actingAs($this->student)->test(AnswerFeedback::class, ['activity' => $activity]);
        $activity->update(['closes_at' => now()->subMinute()]);
        $open->call('send')->assertForbidden();
        $this->get(route('feedback.answer', $activity))->assertRedirect(route('activities.show', $activity));

        $activity->update(['is_visible' => false]);
        $this->get(route('feedback.answer', $activity))->assertNotFound();

        $page = Activity::factory()->for($this->course)->page()->create();
        $this->actingAs($this->teacher)->get(route('feedback.questions', $page))->assertNotFound();
    }

    public function test_reset_clears_every_answer(): void
    {
        $activity = $this->survey();
        $item = $this->rated($activity);
        Responses::send($activity, $this->student, [$item->id => 'a']);
        $this->assertSame([$this->student->id], ActivityTypes::get('feedback')->submitters($activity));

        ActivityTypes::get('feedback')->reset($activity);

        $this->assertSame(0, FeedbackResponse::count() + FeedbackAnswer::count() + DB::table('feedback_respondents')->count());
        $this->assertSame(1, $activity->feedback->items()->count());
    }

    public function test_the_response_list_runs_no_query_per_row(): void
    {
        $activity = $this->survey(['is_anonymous' => false]);
        $item = $this->rated($activity);
        $this->actingAs($this->teacher);
        $count = function () use ($activity): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::test(ResponseList::class, ['activity' => $activity->fresh()]);

            return count(DB::getQueryLog());
        };

        Responses::send($activity, $this->member(), [$item->id => 'a']);
        $few = $count();
        foreach (range(1, 8) as $n) {
            Responses::send($activity, $this->member(), [$item->id => 'b']);
        }

        $this->assertLessThanOrEqual($few, $count());
    }
}
