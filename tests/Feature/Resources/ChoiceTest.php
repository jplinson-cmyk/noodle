<?php

namespace Tests\Feature\Resources;

use App\Activities\ActivityTypes;
use App\Content\Outline;
use App\Groups\Groups;
use App\Livewire\Resources\ChoiceResponses;
use App\Livewire\Resources\ChoiceView;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Choice;
use App\Models\ChoiceAnswer;
use App\Models\ChoiceOption;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use App\Resources\Answers;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class ChoiceTest extends ResourcesTestCase
{
    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     * @param  array<string, int>  $options  text => limit
     */
    private function choice(array $settings = [], array $activity = [], array $options = ['Coast' => 0, 'Forest' => 0, 'City' => 0]): Activity
    {
        $activity = $this->activity('choice', ['title' => 'Where shall we go?', ...$activity]);
        Choice::factory()->offering($options)->create(['activity_id' => $activity->id] + $settings);

        return $activity->fresh();
    }

    private function option(Activity $activity, string $text): string
    {
        return (string) $activity->choice->options()->where('text', $text)->sole()->id;
    }

    private function answer(Activity $activity, string $option, ?User $user = null): User
    {
        $user ??= $this->person('student');
        Answers::save($activity, $user, [(int) $this->option($activity, $option)]);

        return $user;
    }

    private function open(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as)->test(ChoiceView::class, ['activity' => $activity]);
    }

    public function test_a_teacher_writes_the_options(): void
    {
        $form = $this->add('choice');
        $form->call('save')->assertHasErrors('settings.options');
        $this->assertSame(0, Activity::count());

        $form->set('settings.options.0.text', 'Coast')->set('settings.options.2.text', 'Forest')
            ->set('settings.limit_answers', true)->set('settings.options.2.max_answers', '2')
            ->set('settings.publish', 'always')->set('settings.show_names', '1')->call('save')->assertHasNoErrors();

        $choice = Activity::sole()->choice;
        $this->assertSame([['Coast', 0], ['Forest', 2]], $choice->options->map(fn ($option) => [$option->text, $option->max_answers])->all());
        $this->assertTrue($choice->show_names && $choice->limit_answers);
        $this->assertFalse($choice->multiple);

        $this->add('choice')->set('settings.options.0.text', 'x')->set('settings.publish', 'nonsense')->set('settings.options.0.max_answers', -1)
            ->call('save')->assertHasErrors(['settings.publish', 'settings.options.0.max_answers']);
    }

    public function test_editing_keeps_answers_and_refuses_to_drop_a_chosen_option(): void
    {
        $activity = $this->choice();
        $coast = $this->option($activity, 'Coast');
        $foreign = $this->choice(options: ['Elsewhere' => 0])->choice->options()->sole();
        $this->answer($activity, 'Coast');

        $this->edit($activity)->assertSet('settings.options.0.text', 'Coast')->set('settings.options.0.text', '')->call('save')->assertHasErrors('settings.options');

        $this->edit($activity)->set('settings.options.0.text', 'Seaside')->set('settings.options.1.text', '')
            ->set('settings.options.3', ['id' => $foreign->id, 'text' => 'Taken over', 'max_answers' => 0])->call('save')->assertHasNoErrors();

        $this->assertSame(['Seaside', 'City', 'Taken over'], $activity->choice->options()->pluck('text')->all());
        $this->assertSame($coast, $this->option($activity, 'Seaside'));
        $this->assertSame(1, ChoiceAnswer::count());
        $this->assertSame('Elsewhere', $foreign->fresh()->text);
    }

    public function test_a_student_answers_once(): void
    {
        $activity = $this->choice(activity: ['completion_rule' => 'submitted']);
        $student = $this->person('student');

        $this->open($activity, $student)->assertSee('Coast')->call('savePick')->assertHasErrors('picked')
            ->set('picked', $this->option($activity, 'Coast'))->call('savePick')->assertHasNoErrors()
            ->assertJs('$wire.$parent?.$refresh()')->assertSee('Your selection: Coast')->assertDontSee('Save my choice')
            ->set('picked', $this->option($activity, 'City'))->call('savePick')->assertHasErrors('picked')
            ->call('removePick')->assertForbidden();

        $this->assertSame('Coast', ChoiceAnswer::sole()->option->text);
        $this->assertSame($student->id, ActivityCompletion::sole()->user_id);
        $this->actingAs($student)->get(route('activities.show', $activity))->assertOk()->assertSee('Your selection: Coast');
    }

    public function test_a_choice_can_be_changed_and_removed_when_allowed(): void
    {
        $activity = $this->choice(['allow_update' => true], ['completion_rule' => 'submitted']);
        $view = $this->open($activity, $this->person('student'));

        $view->set('picked', $this->option($activity, 'Coast'))->call('savePick')
            ->set('picked', $this->option($activity, 'City'))->call('savePick')->assertHasNoErrors()->assertSee('Remove my choice');
        $this->assertSame('City', ChoiceAnswer::sole()->option->text);

        $view->call('removePick')->assertSet('picked', '')->assertDontSee('Remove my choice');
        $this->assertSame([0, 0], [ChoiceAnswer::count(), ActivityCompletion::count()]);
    }

    public function test_several_options_only_when_allowed_and_only_from_this_choice(): void
    {
        $one = $this->choice();
        $many = $this->choice(['multiple' => true]);
        $student = $this->person('student');

        $this->open($one, $student)->set('picked', [$this->option($one, 'Coast'), $this->option($one, 'City')])->call('savePick')->assertHasErrors('picked')
            ->set('picked', $this->option($many, 'Coast'))->call('savePick')->assertHasErrors('picked')
            ->set('picked', ['x', [1]])->call('savePick')->assertHasErrors('picked');
        $this->assertSame(0, ChoiceAnswer::count());

        $this->open($many, $student)->set('picked', [$this->option($many, 'Coast'), $this->option($many, 'City')])->call('savePick')->assertHasNoErrors()->assertSee('Coast, City');
        $this->assertSame(2, ChoiceAnswer::count());
    }

    public function test_a_full_option_cannot_be_taken_but_stays_with_those_who_have_it(): void
    {
        $activity = $this->choice(['limit_answers' => true, 'allow_update' => true], options: ['Coast' => 1, 'City' => 0]);
        $first = $this->answer($activity, 'Coast');

        $second = $this->open($activity, $this->person('student'))->assertSee('Coast (full)')
            ->set('picked', $this->option($activity, 'Coast'))->call('savePick')->assertHasErrors('picked')
            ->set('picked', $this->option($activity, 'City'))->call('savePick')->assertHasNoErrors()
            ->set('picked', $this->option($activity, 'Coast'))->call('savePick')->assertHasErrors('picked');
        $this->assertSame(1, $activity->choice->answers()->where('choice_option_id', $this->option($activity, 'City'))->count(), 'the old pick stays');

        $this->open($activity, $first)->assertDontSee('Coast (full)')->call('savePick')->assertHasNoErrors();

        $activity->choice->update(['limit_answers' => false]);
        $second->call('savePick')->assertHasNoErrors();
    }

    public function test_a_limit_counts_for_each_group_on_its_own(): void
    {
        $activity = $this->choice(['limit_answers' => true], ['group_mode' => 'visible'], ['Coast' => 1, 'City' => 0]);
        [$red, $blue] = [Group::factory()->create(['course_id' => $this->course->id]), Group::factory()->create(['course_id' => $this->course->id])];
        [$first, $second, $third, $both, $none] = array_map(fn () => $this->person('student'), range(1, 5));
        Groups::add($red, [$first->id, $second->id, $both->id]);
        Groups::add($blue, [$third->id, $both->id]);
        $this->answer($activity, 'Coast', $first);

        foreach ([$second, $both, $none] as $student) {
            $this->open($activity, $student->fresh())->assertSee('Coast (full)')->set('picked', $this->option($activity, 'Coast'))->call('savePick')->assertHasErrors('picked');
        }

        $this->open($activity, $third->fresh())->assertDontSee('Coast (full)')->set('picked', $this->option($activity, 'Coast'))->call('savePick')->assertHasNoErrors();
        $this->assertEqualsCanonicalizing([$first->id, $third->id], ChoiceAnswer::pluck('user_id')->all());

        Livewire::actingAs($this->person('teacher'))->test(ChoiceResponses::class, ['activity' => $activity])
            ->assertDontSee('2 of 1')->set('group', (string) $red->id)->assertSee('1 of 1');
    }

    public function test_nobody_answers_a_closed_choice_or_for_the_wrong_role(): void
    {
        $closed = $this->choice(activity: ['closes_at' => now()->subDay()]);
        $open = $this->choice();

        $this->open($closed, $this->person('student'))->assertDontSee('Save my choice')->assertSee('You did not answer.')
            ->set('picked', $this->option($closed, 'Coast'))->call('savePick')->assertForbidden();

        foreach (['teacher', 'assistant', 'admin'] as $role) {
            $this->open($open, $this->person($role))->assertDontSee('Save my choice')->set('picked', $this->option($open, 'Coast'))->call('savePick')->assertForbidden();
        }

        $student = $this->person('student');
        $view = $this->open($open, $student);
        $open->update(['is_visible' => false]);
        $view->call('savePick')->assertNotFound();

        $this->assertSame(0, ChoiceAnswer::count());
    }

    public function test_results_follow_the_publish_setting(): void
    {
        $activity = $this->choice();
        $answered = $this->answer($activity, 'Coast');
        $waiting = $this->person('student');

        foreach (['never' => [false, false], 'answered' => [true, false], 'closed' => [false, false], 'always' => [true, true]] as $publish => [$forAnswered, $forWaiting]) {
            $activity->choice->update(['publish' => $publish]);

            foreach ([[$answered, $forAnswered], [$waiting, $forWaiting]] as [$student, $sees]) {
                $view = $this->open($activity->fresh(), $student);
                $sees ? $view->assertSee('One person has answered.') : $view->assertDontSee('One person has answered.');
            }
        }

        $activity->choice->update(['publish' => 'closed']);
        $activity->update(['closes_at' => now()->subMinute()]);
        $this->open($activity->fresh(), $waiting)->assertSee('One person has answered.')->assertSee('100%');
    }

    public function test_names_reach_students_only_when_published(): void
    {
        $activity = $this->choice(['publish' => 'always', 'show_unanswered' => true]);
        $picker = $this->answer($activity, 'Coast');
        $viewer = $this->person('student');
        $page = fn () => $this->open($activity->fresh(), $viewer);

        $page()->assertSee('Not answered yet')->assertDontSee($picker->name);
        $this->assertStringNotContainsString($picker->name, json_encode($page()->snapshot));

        $activity->choice->update(['show_names' => true]);
        $page()->assertSee($picker->name)->assertSee($viewer->name);
    }

    public function test_separate_groups_see_only_their_own_results(): void
    {
        $activity = $this->choice(['publish' => 'always', 'show_names' => true, 'show_unanswered' => true], ['group_mode' => 'separate']);
        [$red, $blue] = [Group::factory()->create(['course_id' => $this->course->id]), Group::factory()->create(['course_id' => $this->course->id])];
        $mine = $this->answer($activity, 'Coast');
        $theirs = $this->answer($activity, 'City');
        $quiet = $this->person('student');
        Groups::add($red, [$mine->id]);
        Groups::add($blue, [$theirs->id, $quiet->id]);

        $this->open($activity, $mine->fresh())->assertSee('One person has answered.')->assertDontSee($theirs->name)->assertDontSee($quiet->name);

        $assistant = $this->person('assistant');
        $this->actingAs($assistant)->get(route('choices.responses', $activity))->assertOk()->assertDontSee($theirs->name)->assertDontSee($mine->name);
        $this->get(route('choices.export', [$activity, 'group' => $blue->id]))->assertNotFound();
        $this->actingAs($this->person('teacher'))->get(route('choices.responses', $activity))->assertSee($theirs->name)->assertSee($mine->name);
        $this->assertStringNotContainsString($mine->email, $this->get(route('choices.export', [$activity, 'group' => $blue->id]))->streamedContent());
    }

    public function test_people_who_left_are_counted_only_when_included(): void
    {
        $activity = $this->choice(['publish' => 'always']);
        $gone = $this->answer($activity, 'Coast');
        $gone->enrolments()->update(['ended_at' => now()]);
        $viewer = $this->person('student');

        $this->open($activity, $viewer)->assertSee('Nobody has answered yet.');
        $activity->choice->update(['include_inactive' => true]);
        $this->open($activity->fresh(), $viewer)->assertSee('One person has answered.');
    }

    public function test_only_staff_reach_the_responses(): void
    {
        $activity = $this->choice();
        $student = $this->answer($activity, 'Coast');
        $page = Activity::factory()->for($this->section)->page()->create();

        foreach (['admin' => 200, 'teacher' => 200, 'assistant' => 200, 'student' => 403, 'other' => 404, 'teacher elsewhere' => 404] as $role => $status) {
            $this->actingAs($this->person($role));
            $this->get(route('choices.responses', $activity))->assertStatus($status);
            $this->get(route('choices.export', $activity))->assertStatus($status);
        }

        $this->actingAs($this->person('teacher'));
        $this->get(route('choices.responses', $activity))->assertSee($student->name)->assertSee('Not answered yet');
        $this->get(route('activities.show', $activity))->assertSee(route('choices.responses', $activity));
        $this->get(route('choices.responses', $page))->assertNotFound();
        $this->get(route('choices.export', $page))->assertNotFound();
    }

    public function test_teachers_delete_responses_of_this_choice_only(): void
    {
        $activity = $this->choice(activity: ['completion_rule' => 'submitted']);
        $other = $this->choice();
        $student = $this->answer($activity, 'Coast');
        $kept = $this->answer($activity, 'Coast');
        $this->answer($other, 'Coast');
        $ids = [ChoiceAnswer::firstWhere('user_id', $student->id)->id, ChoiceAnswer::firstWhere('activity_id', $other->id)->id, [1]];

        Livewire::actingAs($this->person('assistant'))->test(ChoiceResponses::class, ['activity' => $activity])
            ->assertDontSee('Delete selected')->set('selected', $ids)->call('deleteSelected')->assertForbidden();
        $this->assertSame(3, ChoiceAnswer::count());

        Livewire::actingAs($this->person('teacher'))->test(ChoiceResponses::class, ['activity' => $activity])
            ->set('selected', $ids)->call('deleteSelected')->assertHasNoErrors()->assertSet('selected', []);

        $this->assertSame([$kept->id], $activity->choice->answers()->pluck('user_id')->all());
        $this->assertSame(1, $other->choice->answers()->count());
        $this->assertSame([$kept->id], ActivityCompletion::pluck('user_id')->all());
    }

    public function test_teachers_move_responses_to_another_option(): void
    {
        $activity = $this->choice(['multiple' => true, 'limit_answers' => true], options: ['Coast' => 0, 'City' => 2, 'Forest' => 1]);
        $other = $this->choice();
        [$both, $moved, $kept] = [$this->person('student'), $this->answer($activity, 'Coast'), $this->answer($activity, 'Coast')];
        Answers::save($activity, $both, [(int) $this->option($activity, 'Coast'), (int) $this->option($activity, 'City')]);
        $this->answer($other, 'Coast', $moved);
        $ids = ChoiceAnswer::whereIn('user_id', [$both->id, $moved->id])->pluck('id')->all();
        $picks = fn (User $user) => $activity->choice->answers()->where('user_id', $user->id)->with('option')->get()->pluck('option.text')->all();

        $page = fn (string $role) => Livewire::actingAs($this->person($role))->test(ChoiceResponses::class, ['activity' => $activity])->set('selected', $ids);

        $page('assistant')->set('moveTo', $this->option($activity, 'City'))->call('moveSelected')->assertForbidden();
        $page('teacher')->set('moveTo', $this->option($other, 'City'))->call('moveSelected')->assertNotFound();
        $page('teacher')->call('moveSelected')->assertHasErrors('moveTo')
            ->set('moveTo', $this->option($activity, 'Forest'))->call('moveSelected')->assertHasErrors('moveTo');
        $this->assertSame([['Coast'], ['Coast']], [$picks($moved), $picks($kept)], 'nobody is moved when not everyone fits');

        $page('teacher')->set('moveTo', $this->option($activity, 'City'))->call('moveSelected')->assertHasNoErrors()->assertSet('selected', []);
        $this->assertSame([['City'], ['City'], ['Coast']], [$picks($both), $picks($moved), $picks($kept)]);
        $this->assertSame('Coast', $other->choice->answers()->sole()->option->text);
    }

    public function test_the_download_is_safe_for_spreadsheets(): void
    {
        $activity = $this->choice(options: ['=1+1' => 0]);
        $student = User::factory()->create(['name' => '@SUM(A1)', 'email' => 'mia@example.test']);
        Enrolment::factory()->for($this->course)->for($student)->create();
        $this->answer($activity, '=1+1', $student);

        $csv = $this->actingAs($this->person('teacher'))->get(route('choices.export', $activity))->assertDownload('where-shall-we-go-responses.csv')->streamedContent();

        $this->assertStringContainsString("'@SUM(A1),mia@example.test,'=1+1,", $csv);
    }

    public function test_a_copy_has_the_options_but_no_answers_and_a_reset_clears_them(): void
    {
        $activity = $this->choice(['multiple' => true, 'show_names' => true], options: ['Coast' => 3, 'City' => 0]);
        $this->answer($activity, 'Coast');

        $copy = Outline::duplicate($activity);
        $this->assertSame([['Coast', 3], ['City', 0]], $copy->choice->options->map(fn (ChoiceOption $option) => [$option->text, $option->max_answers])->all());
        $this->assertTrue($copy->choice->multiple && $copy->choice->show_names);
        $this->assertSame(0, $copy->choice->answers()->count());

        $this->assertTrue(Outline::hasWork($activity));
        $this->assertFalse(Outline::hasWork($copy));
        ActivityTypes::get('choice')->reset($activity);
        $this->assertFalse(Outline::hasWork($activity));
    }
}
