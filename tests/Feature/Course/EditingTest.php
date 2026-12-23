<?php

namespace Tests\Feature\Course;

use App\Activities\ActivityTypes;
use App\Content\Outline;
use App\Content\SubsectionType;
use App\Livewire\Content\CourseIndex;
use App\Livewire\Content\CoursePage;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Discussion;
use App\Models\Section;
use App\Support\Preferences;
use Illuminate\Support\Str;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Content\ContentTestCase;

class EditingTest extends ContentTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->withSession(['edit_mode' => true]);
    }

    private function page(string $role = 'teacher'): Testable
    {
        return Livewire::actingAs($this->person($role))->test(CoursePage::class, ['course' => $this->course]);
    }

    /** @return list<string> */
    private function titles(Section $section): array
    {
        return $section->activities()->pluck('title')->all();
    }

    private function subsection(Section $in, string $title = 'Extra practice'): Activity
    {
        $activity = Activity::factory()->for($in)->create(['type' => SubsectionType::KEY, 'title' => $title]);
        (new SubsectionType)->save($activity, []);

        return $activity->refresh();
    }

    public function test_a_new_course_has_general_and_numbered_sections_that_follow_their_place(): void
    {
        $this->section->delete();
        Outline::begin($this->course, 3);
        $names = fn () => $this->course->sections()->get()->pluck('title')->all();
        $this->assertSame(['General', 'Section 1', 'Section 2', 'Section 3'], $names());

        [$general, $first, $second] = $this->course->sections()->get()->all();
        $second->update(['title' => 'Reefs']);
        $page = $this->page();

        $page->call('sortSection', $second->id, 0);
        $this->assertSame(['General', 'Reefs', 'Section 2', 'Section 3'], $names());

        // General never moves, is never hidden and never goes away.
        $page->call('sortSection', $general->id, 2)->call('moveSection', $general->id, 1)->call('deleteSection', $general->id);
        $this->page()->call('toggleSection', $general->id)->assertForbidden();
        $this->page()->call('duplicateSection', $general->id)->assertForbidden();
        $this->assertSame(0, $general->fresh()->position);
        $this->assertNotSoftDeleted($general);

        // The gap a deleted section leaves is closed.
        $page->call('deleteSection', $first->id);
        $this->assertSame([0, 1, 2], $this->course->sections()->pluck('position')->all());

        $page->call('addSection', 1);
        $this->assertSame(['General', 'Section 1', 'Reefs', 'Section 3'], $names());
    }

    public function test_an_activity_is_dropped_into_another_section_at_a_place(): void
    {
        foreach (['A', 'B', 'C'] as $title) {
            Activity::factory()->for($this->section)->create(['title' => $title]);
        }
        $second = Section::factory()->for($this->course)->create();
        Activity::factory()->for($second)->create(['title' => 'X']);
        Activity::factory()->for($second)->create(['title' => 'Y']);
        $a = Activity::firstWhere('title', 'A');

        $page = $this->page()->call('sortActivity', $a->id, 2, $this->section->id);
        $this->assertSame(['B', 'C', 'A'], $this->titles($this->section));

        $page->call('sortActivity', $a->id, 1, $second->id);
        $this->assertSame(['B', 'C'], $this->titles($this->section));
        $this->assertSame(['X', 'A', 'Y'], $this->titles($second));
    }

    public function test_nothing_can_be_moved_into_another_course(): void
    {
        $activity = Activity::factory()->for($this->section)->create();
        $foreign = Section::factory()->create();

        $this->page()->call('sortActivity', $activity->id, 0, $foreign->id)->assertNotFound();
        $this->page()->call('openMove', 'activity', $activity->id)->call('moveActivitiesTo', $foreign->id)->assertNotFound();
        $this->page()->call('addSubsection', $foreign->id)->assertNotFound();
        $this->page()->call('sortActivity', Activity::factory()->for($foreign)->create()->id, 0, $this->section->id)->assertNotFound();

        $this->assertSame($this->section->id, $activity->fresh()->section_id);
        $this->assertSame(1, $foreign->activities()->count());
    }

    public function test_a_subsection_holds_activities_but_no_other_subsection(): void
    {
        $reading = Activity::factory()->for($this->section)->create(['title' => 'Reading']);
        $page = $this->page()->call('addSubsection', $this->section->id)->assertSee('New subsection');
        $outer = Activity::firstWhere('type', SubsectionType::KEY);
        $inner = $outer->subsection;

        $page->call('sortActivity', $reading->id, 0, $inner->id);
        $this->assertSame(['Reading'], $this->titles($inner));

        $second = $this->subsection($this->section);
        $page->call('sortActivity', $second->id, 0, $inner->id);
        $this->assertSame($this->section->id, $second->fresh()->section_id);

        // It is listed under its section, never as a section of the course.
        $this->assertSame(['Week one'], $this->course->sections()->get()->pluck('title')->all());

        // With something in it, it is kept.
        $page->call('deleteActivity', $outer->id)->assertSee('New subsection was not deleted');
        $this->assertNotSoftDeleted($outer);

        $student = $this->person('student');
        $this->actingAs($student)->get(route('courses.show', $this->course))->assertSee('Reading');
        $outer->update(['is_visible' => false]);
        $this->get(route('courses.show', $this->course))->assertDontSee('Reading')->assertDontSee('New subsection');
        $this->get(route('activities.show', $reading))->assertNotFound();
    }

    public function test_nobody_is_told_a_subsection_moved_into_another_when_it_did_not(): void
    {
        $reading = Activity::factory()->for($this->section)->create(['title' => 'Reading']);
        [$first, $second] = [$this->subsection($this->section, 'First box'), $this->subsection($this->section, 'Second box')];

        // The dialog offers places inside a subsection for other activities only.
        $this->page()->call('openMove', 'activity', $reading->id)->assertSee('To the top of First box');
        $page = $this->page()->call('openMove', 'activity', $second->id)->assertSee('After First box')->assertDontSee('To the top of First box');
        $page->call('moveActivitiesTo', $first->subsection->id)->assertStatus(422);

        $this->page()->call('sortActivity', $second->id, 0, $first->subsection->id)
            ->assertDispatched('toast-show', fn (string $name, array $toast) => str_contains($toast['slots']['text'], 'cannot go inside'));
        $this->assertSame($this->section->id, $second->fresh()->section_id);
    }

    public function test_the_inside_of_a_subsection_is_not_a_section_to_delete_or_copy(): void
    {
        $inner = $this->subsection($this->section)->subsection;

        foreach (['deleteSection' => [], 'duplicateSection' => [], 'toggleSection' => [], 'highlightSection' => [], 'editSection' => [], 'moveSection' => [1], 'addSubsection' => []] as $action => $more) {
            $this->page()->call($action, $inner->id, ...$more)->assertNotFound();
        }

        $this->assertNotSoftDeleted($inner);
    }

    public function test_a_copy_has_the_content_but_not_the_work(): void
    {
        $original = Activity::factory()->for($this->section)->page(['body' => 'About tides'])->create(['title' => 'Tides', 'completion_rule' => 'viewed']);
        Activity::factory()->for($this->section)->create(['title' => 'Last']);
        ActivityCompletion::factory()->create(['activity_id' => $original->id]);

        $this->page()->call('duplicateActivity', $original->id)->assertHasNoErrors();

        $copy = $this->section->activities()->get()->get(1);
        $this->assertNotSame($original->id, $copy->id);
        $this->assertSame('About tides', $copy->page->body);
        $copy->page->update(['body' => 'Changed']);
        $this->assertSame('About tides', $original->page->fresh()->body);
        $this->assertSame(0, $copy->completions()->count());
        $this->assertSame(3, $this->section->activities()->count());
    }

    public function test_a_section_is_copied_with_everything_in_it(): void
    {
        Activity::factory()->for($this->section)->page(['body' => 'About tides'])->create(['title' => 'Tides']);
        $inside = $this->subsection($this->section);
        Activity::factory()->for($inside->subsection)->page(['body' => 'Deep water'])->create(['title' => 'Currents']);
        Section::factory()->for($this->course)->create(['title' => 'Week two']);

        $this->page()->call('duplicateSection', $this->section->id);

        $this->assertSame(['Week one', 'Week one', 'Week two'], $this->course->sections()->get()->pluck('title')->all());
        $copy = $this->course->sections()->get()->get(1);
        $this->assertSame(['Tides', 'Extra practice'], $this->titles($copy));
        $copied = $copy->activities()->firstWhere('type', SubsectionType::KEY)->subsection;
        $this->assertNotSame($inside->subsection->id, $copied->id);
        $this->assertSame('Deep water', $copied->activities()->sole()->page->body);
    }

    public function test_names_can_be_changed_on_the_page(): void
    {
        $activity = Activity::factory()->for($this->section)->create(['title' => 'Old']);

        $page = $this->page()->call('renameActivity', $activity->id, '  New  ')->call('renameSection', $this->section->id, 'Tides');
        $this->assertSame('New', $activity->fresh()->title);
        $this->assertSame('Tides', $this->section->fresh()->title);

        $page->call('renameActivity', $activity->id, ' ')->call('renameSection', $this->section->id, '');
        $this->assertSame('New', $activity->fresh()->title);
        $this->assertSame('Section 1', $this->section->fresh()->title);

        foreach (['student', 'assistant'] as $role) {
            $this->page($role)->call('renameActivity', $activity->id, 'Mine')->assertForbidden();
            $this->page($role)->call('renameSection', $this->section->id, 'Mine')->assertForbidden();
        }
    }

    public function test_only_one_section_is_highlighted(): void
    {
        $second = Section::factory()->for($this->course)->create();
        $page = $this->page()->call('highlightSection', $this->section->id)->call('highlightSection', $second->id)->assertSee('Highlighted');

        $this->assertFalse($this->section->fresh()->is_highlighted);
        $this->assertTrue($second->fresh()->is_highlighted);

        $page->call('highlightSection', $second->id);
        $this->assertFalse($second->fresh()->is_highlighted);
    }

    public function test_indent_and_group_mode_stay_within_bounds(): void
    {
        $activity = Activity::factory()->forum()->for($this->section)->create();
        $page = $this->page()->call('indentActivity', $activity->id, -1);
        $this->assertSame(0, $activity->fresh()->indent);

        foreach (range(1, 7) as $press) {
            $page->call('indentActivity', $activity->id, 1);
        }
        $this->assertSame(5, $activity->fresh()->indent);

        $page->call('groupActivity', $activity->id, 'separate')->assertSee('Separate groups');
        $this->assertSame('separate', $activity->fresh()->group_mode);
        $this->page()->call('groupActivity', $activity->id, 'secret')->assertStatus(422);

        $this->course->forceFill(['group_mode_forced' => true])->save();
        $this->page()->call('groupActivity', $activity->id, 'none')->assertStatus(422);
    }

    public function test_a_group_mode_is_offered_only_where_it_does_something(): void
    {
        $this->assertSame(
            ['book', 'file', 'folder', 'glossary', 'label', 'link', 'lti', 'page', 'subsection'],
            collect(ActivityTypes::all())->reject->usesGroups()->keys()->sort()->values()->all(),
        );
    }

    public function test_many_things_are_changed_at_once(): void
    {
        [$a, $b, $c] = Activity::factory()->count(3)->for($this->section)->sequence(['title' => 'A'], ['title' => 'B'], ['title' => 'C'])->create()->all();
        $second = Section::factory()->for($this->course)->create();
        $page = $this->page()->call('toggleBulk')->set('picked', ["activity-{$a->id}", "activity-{$b->id}"]);

        $page->call('bulkShow', false);
        $this->assertSame([false, false, true], [$a->fresh()->is_visible, $b->fresh()->is_visible, $c->fresh()->is_visible]);

        $page->call('openMove', 'activity')->call('moveActivitiesTo', $second->id);
        $this->assertSame(['A', 'B'], $this->titles($second));
        $this->assertSame(['C'], $this->titles($this->section));

        $page->set('picked', ["activity-{$c->id}"])->call('openMove', 'activity')->call('moveActivitiesTo', $second->id, $a->id);
        $this->assertSame(['A', 'C', 'B'], $this->titles($second));

        $page->set('picked', ["activity-{$a->id}"])->call('bulkDelete');
        $this->assertSoftDeleted($a);

        $page->set('picked', ["section-{$this->section->id}", "section-{$second->id}"])->call('bulkDelete');
        $this->assertSoftDeleted($this->section);
        $this->assertNotSoftDeleted($second);

        // Things typed into the browser by hand, and things from elsewhere.
        $foreign = Activity::factory()->create();
        $this->page()->set('picked', ["activity-{$foreign->id}"])->call('bulkDelete')->assertNotFound();
        $this->page()->set('picked', ['nonsense', 'activity-1 or 1=1'])->call('bulkDelete')->assertOk();
        $this->page('student')->set('picked', ["activity-{$b->id}"])->call('bulkDelete')->assertForbidden();
        $this->assertNotSoftDeleted($foreign);
        $this->assertNotSoftDeleted($b);
    }

    public function test_sections_are_moved_from_the_dialog(): void
    {
        $second = Section::factory()->for($this->course)->create(['title' => 'Week two']);
        Section::factory()->for($this->course)->create(['title' => 'Week three']);
        $order = fn () => $this->course->sections()->get()->pluck('title')->all();

        $this->page()->call('openMove', 'section', $this->section->id)->assertSee('After Week two')->call('moveSectionsAfter', $second->id);
        $this->assertSame(['Week two', 'Week one', 'Week three'], $order());

        // Nothing was opened for moving, so there is nothing to move.
        $this->page()->call('moveSectionsAfter', $second->id)->assertStatus(422);
        $this->page('assistant')->call('openMove', 'section', $second->id)->assertForbidden();
    }

    public function test_closed_sections_and_starred_types_are_remembered_for_one_person(): void
    {
        $teacher = $this->person('teacher');
        $page = Livewire::actingAs($teacher)->test(CoursePage::class, ['course' => $this->course]);

        $page->call('rememberCollapsed', [$this->section->id, Section::factory()->create()->id, 'x']);
        $this->assertSame([$this->section->id], Preferences::get($teacher->fresh(), "course.{$this->course->id}.collapsed"));

        $page->call('starType', 'page');
        $this->assertSame(['page'], Preferences::get($teacher->fresh(), 'chooser.starred'));
        $page->call('starType', 'page');
        $this->assertSame([], Preferences::get($teacher->fresh(), 'chooser.starred'));
        $page->call('starType', 'nonsense')->assertNotFound();
    }

    public function test_a_changed_name_is_saved_when_the_field_loses_focus(): void
    {
        Activity::factory()->for($this->section)->create(['title' => 'Reading']);

        $this->page()->assertSeeHtml('x-on:blur="close(true)"')->assertSeeHtml('x-on:keydown.escape.stop="close(false)');
    }

    public function test_the_index_has_the_same_menus_as_the_page(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create(['title' => 'Reading']);
        $index = fn (string $role) => Livewire::actingAs($this->person($role))->test(CourseIndex::class, ['course' => $this->course]);
        $see = fn (string $url) => $this->actingAs($this->person('teacher'))->get($url)->assertOk()->getContent();
        $nav = fn (string $html) => Str::betweenFirst($html, 'aria-label="Course index"', '</nav>');

        foreach (['student', 'assistant'] as $role) {
            $index($role)->set('menuFor', "activity-{$activity->id}")->assertDontSee('Options for')->assertDontSeeHtml('duplicateActivity');
        }

        // A menu is sent when its button is pressed.
        $index('teacher')->assertSee('Options for section Week one')->assertSee('Options for Reading')->assertDontSeeHtml('duplicateActivity')
            ->set('menuFor', "activity-{$activity->id}")->assertSeeHtml('duplicateActivity')->assertDontSeeHtml('duplicateSection')
            ->set('menuFor', "section-{$this->section->id}")->assertSeeHtml('duplicateSection')->assertDontSeeHtml('duplicateActivity')
            ->assertDontSeeHtml('editSection'); // not on the course page here, so its dialogs are missing

        $this->assertStringContainsString('open-chooser', $nav($see(route('courses.show', $this->course))));
        $this->assertStringNotContainsString('open-chooser', $nav($see(route('activities.show', $activity))));

        $index('teacher')->call('openMove', 'activity', $activity->id)->assertDispatchedTo(CoursePage::class, 'open-move', kind: 'activity', id: $activity->id)
            ->call('editSection', $this->section->id)->assertDispatchedTo(CoursePage::class, 'edit-section', id: $this->section->id);
        $this->page()->dispatch('open-move', kind: 'activity', id: $activity->id)->assertSee('To the top of Week one');
        $this->page()->dispatch('edit-section', id: $this->section->id)->assertSet('sectionTitle', 'Week one');
        $this->page('assistant')->dispatch('open-move', kind: 'activity', id: $activity->id)->assertForbidden();
    }

    public function test_deleting_from_the_index_says_what_happened(): void
    {
        $quiz = Activity::factory()->for($this->section)->quiz()->hidden()->create(['title' => 'Reef quiz']);
        $kept = Activity::factory()->for($this->section)->forum()->create(['title' => 'Talk']);
        Discussion::factory()->create(['activity_id' => $kept->id]);
        $index = fn (?Activity $here = null) => Livewire::actingAs($this->person('teacher'))->test(CourseIndex::class, ['course' => $this->course, 'activity' => $here]);

        $index()->call('deleteActivity', $kept->id)->assertSee('Talk was not deleted');

        // The page of a deleted activity cannot stay open.
        $index($kept)->call('deleteActivity', $quiz->id)->assertNoRedirect();
        $quiz->restore();
        $index($quiz)->call('deleteActivity', $quiz->id)->assertRedirect(route('courses.show', $this->course));
    }

    public function test_a_whole_section_can_be_picked_for_bulk_actions(): void
    {
        [$a, $b] = Activity::factory()->count(2)->for($this->section)->create()->all();

        $this->page()->assertDontSee('Select all in section')->call('toggleBulk')->assertSee('Select all in section')
            ->assertSeeHtml("activity-{$a->id}")->set('picked', ["activity-{$a->id}", "activity-{$b->id}"])->call('bulkShow', false);
        $this->assertFalse($a->fresh()->is_visible || $b->fresh()->is_visible);
    }

    public function test_the_chooser_has_activities_and_resources_apart(): void
    {
        $this->page()->assertSeeInOrder(['Add an activity or resource', 'All', 'Activities', 'Resources', 'Starred', 'Assessment']);
    }

    public function test_the_course_index_follows_the_same_rules(): void
    {
        $activity = Activity::factory()->for($this->section)->create(['title' => 'Reading']);
        $index = fn (string $role) => Livewire::actingAs($this->person($role))->test(CourseIndex::class, ['course' => $this->course]);

        foreach (['student', 'assistant'] as $role) {
            $index($role)->assertDontSee('sortActivity', false)->call('sortActivity', $activity->id, 0, $this->section->id)->assertForbidden();
            $index($role)->call('deleteActivity', $activity->id)->assertForbidden();
        }

        $second = Section::factory()->for($this->course)->create();
        $index('teacher')->assertSee('sortActivity', false)->call('sortActivity', $activity->id, 0, $second->id)->assertOk();
        $this->assertSame($second->id, $activity->fresh()->section_id);
    }
}
