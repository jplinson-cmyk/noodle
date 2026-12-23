<?php

namespace Tests\Feature\Content;

use App\Enums\CompletionRule;
use App\Livewire\Content\CoursePage;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Discussion;
use App\Models\Section;
use App\Models\Submission;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class CoursePageTest extends ContentTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        // On for everyone: the switch alone must never give a student or an assistant the editing controls.
        $this->withSession(['edit_mode' => true]);
    }

    public function test_a_guest_is_sent_to_sign_in(): void
    {
        $this->get(route('courses.show', $this->course))->assertRedirect(route('login'));
    }

    public function test_people_in_the_course_and_site_staff_can_open_it(): void
    {
        foreach (['admin', 'manager', 'teacher', 'assistant', 'student'] as $role) {
            $this->actingAs($this->person($role))->get(route('courses.show', $this->course))
                ->assertOk()->assertSee('Marine biology')->assertSee('Week one');
        }
    }

    public function test_people_outside_the_course_cannot_open_it(): void
    {
        foreach (['other', 'teacher elsewhere'] as $role) {
            $this->actingAs($this->person($role))->get(route('courses.show', $this->course))->assertNotFound();
        }

        $removed = $this->person('student');
        $removed->enrolments()->update(['ended_at' => now()]);
        $this->actingAs($removed->fresh())->get(route('courses.show', $this->course))->assertNotFound();
    }

    public function test_students_cannot_open_a_course_that_is_unpublished_or_not_started(): void
    {
        $student = $this->person('student');

        $this->course->update(['starts_at' => now()->addWeek()]);
        $this->actingAs($student)->get(route('courses.show', $this->course))->assertForbidden();

        $this->course->update(['starts_at' => null, 'is_published' => false]);
        $this->actingAs($student)->get(route('courses.show', $this->course))->assertNotFound();
        $this->actingAs($this->person('teacher'))->get(route('courses.show', $this->course))->assertOk()->assertSee('This course is hidden from students.');
    }

    public function test_students_get_no_hint_of_hidden_things_and_staff_see_them_labelled(): void
    {
        Activity::factory()->for($this->section)->create(['title' => 'Open reading']);
        Activity::factory()->for($this->section)->hidden()->create(['title' => 'Secret quiz']);
        $hidden = Section::factory()->for($this->course)->hidden()->create(['title' => 'Secret week']);
        Activity::factory()->for($hidden)->create(['title' => 'Inside secret week']);

        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))
            ->assertSee('Open reading')
            ->assertDontSee('Secret quiz')->assertDontSee('Secret week')->assertDontSee('Inside secret week');

        $this->actingAs($this->person('assistant'))->get(route('courses.show', $this->course))
            ->assertSee('Secret quiz')->assertSee('Secret week')->assertSee('Inside secret week')
            ->assertSee('Hidden');
    }

    public function test_an_activity_that_is_not_open_yet_shows_its_date_but_no_link_to_students(): void
    {
        $activity = Activity::factory()->for($this->section)->notYetOpen()->create(['title' => 'Later reading']);
        $url = route('activities.show', $activity).'"';

        $this->actingAs($this->person('student'))->get(route('courses.show', $this->course))
            ->assertSee('Later reading')->assertSee('Opens:')->assertDontSee($url, false);

        $this->actingAs($this->person('teacher'))->get(route('courses.show', $this->course))->assertSee($url, false);
    }

    public function test_only_people_who_can_edit_see_the_editing_controls(): void
    {
        Activity::factory()->for($this->section)->create();

        foreach (['student', 'assistant'] as $role) {
            $this->actingAs($this->person($role))->get(route('courses.show', $this->course))
                ->assertDontSee('Add section')->assertDontSee('Activity or resource')->assertDontSee('moveActivity', false);
        }

        $this->actingAs($this->person('teacher'))->get(route('courses.show', $this->course))
            ->assertSee('Add section')->assertSee('Activity or resource')->assertSee('moveActivity', false);

        $this->withSession(['edit_mode' => false])->get(route('courses.show', $this->course))
            ->assertDontSee('Add section')->assertDontSee('Activity or resource')->assertDontSee('moveActivity', false);
    }

    /** @return array<string, array{string, string}> */
    public static function forbiddenActions(): array
    {
        $cases = [];

        foreach (['student', 'assistant'] as $role) {
            foreach (['editSection', 'saveSection', 'toggleSection', 'moveSection', 'deleteSection', 'restoreSection',
                'toggleActivity', 'moveActivity', 'deleteActivity', 'restoreActivity'] as $action) {
                $cases["{$role} {$action}"] = [$role, $action];
            }
        }

        return $cases;
    }

    #[DataProvider('forbiddenActions')]
    public function test_students_and_assistants_cannot_call_editing_actions(string $role, string $action): void
    {
        $activity = Activity::factory()->for($this->section)->create(['title' => 'Reading']);
        $empty = Section::factory()->for($this->course)->create();

        if ($action === 'restoreActivity') {
            $activity->delete();
        }

        if ($action === 'restoreSection') {
            $empty->delete();
        }

        $id = str_contains($action, 'Activity') ? $activity->id : $empty->id;
        $before = [Section::withTrashed()->get()->toArray(), Activity::withTrashed()->get()->toArray()];

        Livewire::actingAs($this->person($role))->test(CoursePage::class, ['course' => $this->course])
            ->set('sectionTitle', 'Mine now')
            ->call($action, ...match ($action) {
                'saveSection' => [],
                'moveSection', 'moveActivity' => [$id, -1],
                default => [$id],
            })
            // A deleted activity is something they should not even know about.
            ->assertStatus($action === 'restoreActivity' ? 404 : 403);

        $this->assertEquals($before, [Section::withTrashed()->get()->toArray(), Activity::withTrashed()->get()->toArray()]);
    }

    public function test_a_teacher_loses_editing_as_soon_as_the_role_ends(): void
    {
        $teacher = $this->person('teacher');
        $page = Livewire::actingAs($teacher)->test(CoursePage::class, ['course' => $this->course]);

        $teacher->enrolments()->update(['ended_at' => now()]);
        $this->actingAs($teacher->fresh());

        $page->call('toggleSection', $this->section->id)->assertNotFound();
        $this->assertTrue($this->section->fresh()->is_visible);
    }

    public function test_an_open_page_stops_working_once_the_course_is_deleted(): void
    {
        foreach (['teacher' => ['toggleSection', $this->section->id], 'student' => ['$refresh']] as $role => $call) {
            $page = Livewire::actingAs($this->person($role))->test(CoursePage::class, ['course' => $this->course]);

            $this->course->delete();
            $page->call(...$call)->assertNotFound();
            $this->course->restore();
        }

        $this->assertTrue($this->section->fresh()->is_visible);
    }

    public function test_an_id_from_another_course_is_refused(): void
    {
        $foreign = Activity::factory()->create();
        $before = $foreign->section->fresh()->toArray();
        $this->actingAs($this->person('teacher'));

        foreach (['toggleActivity', 'moveActivity', 'deleteActivity', 'toggleSection', 'moveSection', 'deleteSection', 'editSection'] as $action) {
            Livewire::test(CoursePage::class, ['course' => $this->course])
                ->call($action, str_contains($action, 'Activity') ? $foreign->id : $foreign->section_id, ...(str_starts_with($action, 'move') ? [1] : []))
                ->assertNotFound();
        }

        $foreign->delete();
        Livewire::test(CoursePage::class, ['course' => $this->course])->call('restoreActivity', $foreign->id)->assertNotFound();
        $foreign->restore();

        $this->assertEquals($before, $foreign->section->fresh()->toArray());
        $this->assertTrue($foreign->fresh()->is_visible);
    }

    public function test_the_course_and_the_section_being_edited_cannot_be_swapped_by_the_browser(): void
    {
        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course]);

        foreach (['sectionId' => 999, 'keptId' => 999, 'course' => 999] as $property => $value) {
            try {
                $page->set($property, $value);
                $this->fail("{$property} is not locked.");
            } catch (CannotUpdateLockedPropertyException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_a_teacher_adds_and_edits_a_section(): void
    {
        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course])
            ->call('addSection')->assertSee('Section 2');
        $second = $this->course->sections()->get()->last();

        $page->call('editSection', $second->id)->assertSet('sectionTitle', '')
            ->set('sectionTitle', str_repeat('a', 201))->call('saveSection')->assertHasErrors('sectionTitle')
            ->set('sectionTitle', 'Week two')->set('sectionSummary', 'Reefs')
            ->call('saveSection')->assertHasNoErrors()
            ->call('saveSection'); // a double click

        $this->assertSame(['Week one', 'Week two'], $this->course->sections()->get()->pluck('title')->all());
        $this->assertSame('Reefs', $second->fresh()->summary);

        // An empty name brings the default one back.
        $page->call('editSection', $this->section->id)->assertSet('sectionTitle', 'Week one')
            ->set('sectionTitle', '')->call('saveSection')->assertHasNoErrors();
        $this->assertSame('Section 1', $this->section->fresh()->title);
    }

    public function test_sections_move_with_buttons_and_stop_at_the_ends(): void
    {
        $second = Section::factory()->for($this->course)->create(['title' => 'Week two']);
        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course]);

        $page->call('moveSection', $second->id, -1)->assertSee('Week two moved up.');
        $this->assertSame(['Week two', 'Week one'], $this->course->sections()->pluck('title')->all());

        $page->call('moveSection', $second->id, -1);
        $this->assertSame(['Week two', 'Week one'], $this->course->sections()->pluck('title')->all());
    }

    public function test_activities_move_within_and_between_sections(): void
    {
        [$a, $b] = Activity::factory()->count(2)->for($this->section)->create();
        $second = Section::factory()->for($this->course)->create();
        $c = Activity::factory()->for($second)->create();

        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course]);

        $page->call('moveActivity', $a->id, 1);
        $this->assertSame([$b->id, $a->id], $this->section->activities()->pluck('id')->all());

        $page->call('moveActivity', $a->id, 1);
        $this->assertSame([$b->id], $this->section->activities()->pluck('id')->all());
        $this->assertSame([$a->id, $c->id], $second->activities()->pluck('id')->all());

        $page->call('moveActivity', $c->id, 1);
        $this->assertSame([$a->id, $c->id], $second->activities()->pluck('id')->all());

        $page->call('moveActivity', $a->id, -1);
        $this->assertSame([$b->id, $a->id], $this->section->activities()->pluck('id')->all());
    }

    public function test_only_an_empty_section_can_be_deleted_and_it_can_come_back(): void
    {
        $activity = Activity::factory()->for($this->section)->create();
        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course]);

        $page->call('deleteSection', $this->section->id);
        $this->assertNotSoftDeleted($this->section);

        $activity->delete();
        $page->call('deleteSection', $this->section->id);
        $this->assertSoftDeleted($this->section);

        $page->call('restoreSection', $this->section->id);
        $this->assertNotSoftDeleted($this->section);
    }

    public function test_an_activity_without_work_can_be_deleted_and_restored(): void
    {
        $activity = Activity::factory()->for($this->section)->create(['title' => 'Old reading']);
        $second = Section::factory()->for($this->course)->create();
        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course]);

        $page->call('deleteActivity', $activity->id)->assertSee('Deleted items');
        $this->assertSoftDeleted($activity);
        $this->assertTrue(AuditEvent::where('name', 'activity.deleted')->exists());

        // Its own section is gone too, so it returns to the first live one.
        $page->call('deleteSection', $this->section->id)->call('restoreActivity', $activity->id);
        $this->assertSame($second->id, $activity->fresh()->section_id);
        $this->assertTrue(AuditEvent::where('name', 'activity.restored')->exists());
    }

    public function test_restoring_an_activity_brings_its_section_back_when_the_course_has_no_other(): void
    {
        $activity = Activity::factory()->for($this->section)->create();
        $activity->delete();
        $this->section->delete();

        Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course])
            ->call('restoreActivity', $activity->id);

        $this->assertNotSoftDeleted($activity);
        $this->assertNotSoftDeleted($this->section);
    }

    public function test_an_activity_holding_work_is_kept_and_can_be_hidden_instead(): void
    {
        $assignment = Activity::factory()->for($this->section)->assignment()->create(['title' => 'Field report']);
        Submission::factory()->submitted()->create(['activity_id' => $assignment->id]);
        $forum = Activity::factory()->for($this->section)->forum()->create();
        Discussion::factory()->create(['activity_id' => $forum->id]);

        $page = Livewire::actingAs($this->person('teacher'))->test(CoursePage::class, ['course' => $this->course]);

        $page->call('deleteActivity', $forum->id);
        $this->assertNotSoftDeleted($forum);

        $page->call('deleteActivity', $assignment->id)
            ->assertSee('Field report was not deleted')->assertSee('Hide it');
        $this->assertNotSoftDeleted($assignment);

        $page->call('toggleActivity', $assignment->id)->assertDontSee('Field report was not deleted');
        $this->assertFalse($assignment->fresh()->is_visible);
    }

    public function test_a_student_sees_progress_and_staff_do_not(): void
    {
        $student = $this->person('student');
        $done = Activity::factory()->for($this->section)->create(['completion_rule' => CompletionRule::Viewed]);
        Activity::factory()->for($this->section)->create(['completion_rule' => CompletionRule::Manual]);
        ActivityCompletion::factory()->create(['activity_id' => $done->id, 'user_id' => $student->id]);

        $this->actingAs($student)->get(route('courses.show', $this->course))
            ->assertSee('1 of 2 done')->assertSee('To do');
        $this->actingAs($this->person('teacher'))->get(route('courses.show', $this->course))
            ->assertDontSee('of 2 done')->assertDontSee('To do');
    }

    public function test_a_personal_extension_removes_the_closed_label(): void
    {
        $student = $this->person('student');
        $assignment = Activity::factory()->for($this->section)->assignment()->closed()->create();

        $this->actingAs($student)->get(route('courses.show', $this->course))->assertSee('Closed');

        Submission::factory()->create(['activity_id' => $assignment->id, 'user_id' => $student->id, 'extended_until' => now()->addDay()]);
        $this->get(route('courses.show', $this->course))->assertDontSee('Closed');
    }

    public function test_the_number_of_queries_does_not_grow_with_the_course(): void
    {
        $student = $this->person('student');
        $teacher = $this->person('teacher');

        $count = function ($user): int {
            $this->actingAs($user->fresh());
            DB::enableQueryLog();
            DB::flushQueryLog();
            $this->get(route('courses.show', $this->course))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        Activity::factory()->for($this->section)->assignment()->closed()->create();
        $count($student); // warms anything loaded once per process
        $count($teacher);
        $small = [$count($student), $count($teacher)];

        Section::factory()->count(3)->for($this->course)->create()->each(
            fn (Section $section) => Activity::factory()->count(4)->for($section)->assignment()->closed()->create()
        );

        $this->assertSame($small, [$count($student), $count($teacher)]);
    }

    public function test_creating_a_course_address_is_not_taken_for_a_course(): void
    {
        $this->actingAs($this->person('admin'))->get('/courses/create')->assertOk();
    }
}
