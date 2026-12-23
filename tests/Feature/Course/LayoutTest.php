<?php

namespace Tests\Feature\Course;

use App\Completion\Completion;
use App\Content\Contents;
use App\Content\SubsectionType;
use App\Enums\CompletionRule;
use App\Livewire\Content\CourseIndex;
use App\Livewire\Content\CoursePage;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Section;
use App\Models\User;
use App\Settings\Settings;
use App\Support\Preferences;
use Livewire\Livewire;
use Tests\Feature\Content\ContentTestCase;

class LayoutTest extends ContentTestCase
{
    /** Opens in ten years, so nobody is let in. @return array<string, mixed> */
    private function shut(bool $shown = true): array
    {
        return ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [
            ['type' => 'date', 'direction' => 'from', 'at' => now()->addYears(10)->toIso8601String(), 'show' => $shown],
        ]];
    }

    /** @return list<string|null> */
    private function neighbours(Activity $activity, User $user): array
    {
        return array_map(fn (?Activity $other) => $other?->title, Contents::neighbours($activity->fresh(), $user));
    }

    public function test_weekly_sections_are_named_by_their_dates_and_this_week_stands_out(): void
    {
        $this->travelTo('2027-03-10 12:00:00');
        $this->course->update(['format' => 'weekly', 'starts_at' => '2027-03-01 00:00:00']);
        $this->section->update(['title' => '']);
        Section::factory()->for($this->course)->create(['title' => '']);
        Section::factory()->for($this->course)->create(['title' => '']);
        [$first, $second, $third] = $this->course->sections()->get()->all();

        $this->assertSame([false, true, false], [$first->isCurrent(), $second->isCurrent(), $third->isCurrent()]);
        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))
            ->assertSee($first->title)->assertSee($second->title)->assertSee('This week');
        $this->assertStringContainsString('8', $second->title);
        $this->assertNotSame($first->title, $second->title);
    }

    public function test_one_section_is_shown_alone_with_ways_to_the_others(): void
    {
        Activity::factory()->for($this->section)->create(['title' => 'Reading']);
        $second = Section::factory()->for($this->course)->create(['title' => 'Week two']);
        Activity::factory()->for($second)->create(['title' => 'Diving']);
        $hidden = Section::factory()->for($this->course)->hidden()->create(['title' => 'Secret week']);
        $url = fn (Section $section) => route('courses.show', [$this->course, 'section' => $section->id]);

        // The course index in the drawer lists everything, so look at the page component alone.
        $page = fn (Section $section) => Livewire::actingAs($this->person('student'))->withQueryParams(['section' => $section->id])
            ->test(CoursePage::class, ['course' => $this->course]);

        $page($this->section)->assertSee('Reading')->assertDontSee('Diving')
            ->assertSee('Next section:')->assertSee($url($second), false)->assertDontSee('Previous section:')->assertDontSee('Secret week');
        $page($second)->assertSee('Diving')->assertDontSee('Reading')->assertSee('Previous section:')->assertDontSee('Next section:');

        $this->get($url($hidden))->assertNotFound();
        $this->get($url(Section::factory()->create()))->assertNotFound();
    }

    public function test_a_section_shown_alone_keeps_the_general_section_above_it(): void
    {
        $general = Section::factory()->for($this->course)->create(['title' => '', 'position' => 0]);
        $page = fn (Section $section) => Livewire::actingAs($this->person('student'))->withQueryParams(['section' => $section->id])
            ->test(CoursePage::class, ['course' => $this->course]);

        // Nothing in it, so nothing is shown.
        $page($this->section)->assertDontSeeHtml('id="section-'.$general->id.'"');

        $general->update(['summary' => 'Read this first']);
        $page($this->section)->assertSeeInOrder(['Read this first', 'Week one']);
        $this->get(route('courses.show', [$this->course, 'section' => $this->section->id]))->assertSeeInOrder(['<h1', 'Week one', '</h1>', 'Read this first'], false);
        $page($general)->assertSee('Read this first')->assertDontSeeHtml('id="section-'.$this->section->id.'"');
    }

    public function test_the_one_section_layout_lists_sections_with_a_count(): void
    {
        $this->course->update(['format_options' => ['layout' => 'one']]);
        Activity::factory()->count(2)->for($this->section)->create(['title' => 'Reading', 'completion_rule' => 'manual']);

        Livewire::actingAs($this->person('student'))->test(CoursePage::class, ['course' => $this->course])
            ->assertSee('Week one')->assertSee('2 activities')->assertSee('0 of 2 done')->assertDontSee('Reading');
    }

    public function test_a_single_activity_course_opens_its_activity(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create();
        $this->course->update(['format' => 'single', 'format_options' => ['activity_id' => $activity->id]]);

        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))->assertRedirect(route('activities.show', $activity));

        $activity->update(['is_visible' => false]);
        $this->get(route('courses.show', $this->course))->assertOk();

        $this->actingAs($this->person('teacher'))->withSession(['edit_mode' => true])->get(route('courses.show', $this->course))->assertOk();
    }

    public function test_a_restricted_activity_says_why_or_is_not_there_at_all(): void
    {
        $told = Activity::factory()->for($this->section)->page(['body' => 'Not yet'])->create(['title' => 'Told', 'intro' => 'Private hint', 'show_description' => true, 'availability' => $this->shut()]);
        $kept = Activity::factory()->for($this->section)->page()->create(['title' => 'Kept quiet', 'availability' => $this->shut(shown: false)]);

        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))
            ->assertSee('Told')->assertSee('Not available unless:')->assertDontSee(route('activities.show', $told).'"', false)
            ->assertDontSee('Private hint')->assertDontSee('Kept quiet');
        $this->get(route('activities.show', $told))->assertForbidden()->assertDontSee('Not yet');
        $this->get(route('activities.show', $kept))->assertNotFound();

        $this->actingAs($this->person('teacher'))->get(route('courses.show', $this->course))
            ->assertSee('Kept quiet')->assertSee('Restricted')->assertSee(route('activities.show', $told).'"', false);
    }

    public function test_a_restricted_section_keeps_everything_in_it_closed(): void
    {
        $this->section->forceFill(['availability' => $this->shut()])->save();
        $activity = Activity::factory()->for($this->section)->page()->create(['title' => 'Inside']);

        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))
            ->assertSee('Week one')->assertSee('Not available unless:')->assertDontSee('Inside');
        $this->assertContains($this->get(route('activities.show', $activity))->status(), [403, 404]);
    }

    public function test_previous_and_next_skip_what_cannot_be_opened(): void
    {
        $make = fn (string $title, array $more = [], ?Section $in = null) => Activity::factory()->for($in ?? $this->section)->page()->create(['title' => $title, ...$more]);
        $first = $make('First');
        $make('Hidden', ['is_visible' => false]);
        $make('Later', ['opens_at' => now()->addDay()]);
        $make('Restricted', ['availability' => $this->shut()]);
        $subsection = Activity::factory()->for($this->section)->create(['type' => SubsectionType::KEY, 'title' => 'More']);
        (new SubsectionType)->save($subsection, []);
        $inside = $make('Inside', [], $subsection->fresh()->subsection);
        $last = $make('Last', [], Section::factory()->for($this->course)->create());

        $student = $this->person('student');
        $this->assertSame([null, 'Inside'], $this->neighbours($first, $student));
        $this->assertSame(['First', 'Last'], $this->neighbours($inside, $student));
        $this->assertSame(['Inside', null], $this->neighbours($last, $student));
        $this->assertSame([null, 'Hidden'], $this->neighbours($first, $this->person('teacher')));

        $this->actingAs($student)->get(route('activities.show', $inside))->assertOk()
            ->assertSee('Previous')->assertSee(route('activities.show', $first), false)->assertSee(route('activities.show', $last), false);

        // A subsection has no page of its own.
        $this->get(route('activities.show', $subsection))->assertRedirect(route('courses.show', $this->course).'#activity-'.$subsection->id);
    }

    public function test_a_student_ticks_on_the_course_page_and_nobody_else_can(): void
    {
        $activity = Activity::factory()->for($this->section)->create(['completion_rule' => 'manual']);
        $viewed = Activity::factory()->for($this->section)->create(['completion_rule' => 'viewed']);
        $open = fn (string $role) => Livewire::actingAs($this->person($role))->test(CoursePage::class, ['course' => $this->course]);

        $open('student')->assertSee('Mark as done')->call('tick', $activity->id)->assertSee('as not done')->assertSee('1 of 2 done')
            ->call('tick', $activity->id)->assertSee('0 of 2 done');
        $this->assertSame(0, ActivityCompletion::count());

        $open('student')->call('tick', $viewed->id)->assertForbidden();
        $open('teacher')->assertDontSee('Mark as done')->call('tick', $activity->id)->assertForbidden();
        $open('student')->call('tick', Activity::factory()->create(['completion_rule' => 'manual'])->id)->assertNotFound();
        $this->assertSame(0, ActivityCompletion::count());
    }

    public function test_course_settings_turn_completion_and_dates_off(): void
    {
        Activity::factory()->for($this->section)->create(['completion_rule' => 'manual', 'due_at' => now()->addDay()]);
        $student = $this->person('student');
        $this->actingAs($student)->get(route('courses.show', $this->course))->assertSee('Mark as done')->assertSee('Due:');

        $this->course->update(['completion_enabled' => false, 'show_dates' => false]);
        $this->get(route('courses.show', $this->course))->assertDontSee('Mark as done')->assertDontSee('of 1 done')->assertDontSee('Due:');
    }

    public function test_site_settings_reach_the_course_pages(): void
    {
        $first = Activity::factory()->for($this->section)->page()->create(['title' => 'First', 'completion_rule' => 'manual']);
        Activity::factory()->for($this->section)->page()->create(['title' => 'Second']);
        $student = $this->person('student');
        $see = fn () => $this->actingAs($student)->get(route('activities.show', $first))->assertOk();

        $see()->assertSee('rel="next"', false)->assertSee('Mark as done');
        Settings::set('linear_navigation', false);
        Settings::set('completion_enabled', false);
        $see()->assertDontSee('rel="next"', false)->assertDontSee('Mark as done');
        Completion::record($first, $student, 'manual');
        $this->assertSame(0, ActivityCompletion::count());

        // A type that is turned off is not offered, and what was made with it stays.
        Settings::set('disabled_activity_types', ['page', SubsectionType::KEY]);
        $this->actingAs($this->person('teacher'))->withSession(['edit_mode' => true]);
        $create = fn (string $type) => $this->get(route('activities.create', [$this->course, $this->section, $type]));
        $create('page')->assertNotFound();
        $create('link')->assertOk();
        $this->get(route('activities.edit', $first))->assertOk();
        Livewire::test(CoursePage::class, ['course' => $this->course])->assertSee('First')->assertDontSee('Star Page')->assertSee('Star URL')
            ->call('addSubsection', $this->section->id)->assertNotFound();
    }

    public function test_a_description_is_on_the_course_page_only_when_asked(): void
    {
        $activity = Activity::factory()->for($this->section)->create(['intro' => 'Bring **goggles**']);

        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))->assertDontSee('goggles');
        $activity->update(['show_description' => true]);
        $this->get(route('courses.show', $this->course))->assertSee('<strong>goggles</strong>', false);
    }

    public function test_the_index_shows_what_is_done_and_where_you_are(): void
    {
        $done = Activity::factory()->for($this->section)->page()->create(['title' => 'Tides', 'completion_rule' => CompletionRule::Manual]);
        Activity::factory()->for($this->section)->page()->hidden()->create(['title' => 'Secret']);
        $later = Activity::factory()->for($this->section)->page()->notYetOpen()->create(['title' => 'Later']);
        $student = $this->person('student');
        ActivityCompletion::factory()->create(['activity_id' => $done->id, 'user_id' => $student->id]);

        Livewire::actingAs($student)->test(CourseIndex::class, ['course' => $this->course, 'activity' => $done])
            ->assertSee('Week one')->assertSee('Done:')->assertSeeHtml('aria-current="page"')
            ->assertDontSee('Secret')->assertSee('Later')->assertDontSee(route('activities.show', $later).'"', false);

        $this->actingAs($this->person('other'));
        Livewire::test(CourseIndex::class, ['course' => $this->course])->assertDontSee('Week one')->assertDontSee('Tides')
            ->call('$refresh')->assertNotFound();
    }

    public function test_the_index_still_marks_the_section_after_something_changes(): void
    {
        Livewire::actingAs($this->person('teacher'))->withQueryParams(['section' => $this->section->id])
            ->test(CourseIndex::class, ['course' => $this->course])->assertSeeHtml('aria-current="page"')
            ->dispatch('outline-changed')->assertSeeHtml('aria-current="page"');
    }

    public function test_the_page_and_the_index_share_the_closed_sections(): void
    {
        $student = $this->person('student');
        $subsection = Activity::factory()->for($this->section)->create(['type' => SubsectionType::KEY, 'title' => 'More']);
        (new SubsectionType)->save($subsection, []);
        $inner = $subsection->fresh()->subsection;

        Livewire::actingAs($student)->test(CourseIndex::class, ['course' => $this->course])
            ->call('rememberCollapsed', [$this->section->id, $inner->id, Section::factory()->create()->id]);
        $this->assertSame([$this->section->id, $inner->id], Preferences::get($student->fresh(), "course.{$this->course->id}.collapsed"));

        $html = $this->actingAs($student->fresh())->get(route('courses.show', $this->course))->getContent();
        foreach (["section-{$this->section->id}-content", "subsection-{$subsection->id}", "index-{$this->section->id}", "index-{$inner->id}"] as $id) {
            $this->assertMatchesRegularExpression('/id="'.$id.'"[^>]*display: none/', $html, "{$id} is not closed.");
        }
    }

    public function test_the_form_can_go_back_to_the_course_and_saves_the_shared_settings(): void
    {
        $subsection = Activity::factory()->for($this->section)->create(['type' => SubsectionType::KEY, 'title' => 'More']);
        (new SubsectionType)->save($subsection, []);
        $inner = $subsection->fresh()->subsection;

        Livewire::actingAs($this->person('teacher'))->test(CreateActivity::class, ['course' => $this->course, 'section' => $inner, 'type' => 'page'])
            ->assertSee('Week one / More')
            ->set('title', 'Tides')->set('settings.body', 'Text')->set('intro', 'Bring goggles')->set('show_description', true)
            ->set('group_mode', 'visible')->set('completion_rule', 'manual')->set('expected_completion_at', '2027-01-10T09:00')
            ->call('save', true)->assertHasNoErrors()
            ->assertRedirect(route('courses.show', $this->course).'#activity-'.Activity::firstWhere('title', 'Tides')->id);

        $activity = Activity::firstWhere('title', 'Tides');
        $this->assertSame($inner->id, $activity->section_id);
        $this->assertTrue($activity->show_description);
        $this->assertSame('visible', $activity->group_mode);
        $this->assertSame('2027-01-10 09:00', $activity->expected_completion_at->setTimezone(config('app.display_timezone', 'UTC'))->format('Y-m-d H:i'));

        // A subsection cannot be put inside another one from the form either.
        $other = Activity::factory()->for($this->section)->create(['type' => SubsectionType::KEY, 'title' => 'Other']);
        (new SubsectionType)->save($other, []);
        Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $other])
            ->set('section_id', $inner->id)->call('save')->assertHasErrors('section_id');
    }

    public function test_the_form_warns_that_changing_the_rule_counts_again(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'manual']);
        $form = fn () => Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity->fresh()]);

        $form()->assertDontSee('worked out again');
        ActivityCompletion::factory()->create(['activity_id' => $activity->id]);
        $form()->assertSee('1 student has finished this.');
    }
}
