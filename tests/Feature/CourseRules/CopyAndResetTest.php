<?php

namespace Tests\Feature\CourseRules;

use App\Completion\Completion;
use App\Content\Outline;
use App\Courses\CopyCourse as Job;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Livewire\CourseTools\CopyCourse;
use App\Livewire\CourseTools\ResetCourse;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\CourseCopy;
use App\Models\Enrolment;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\Submission;
use App\Models\User;
use App\Notifications\Courses\CourseCopied;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;

class CopyAndResetTest extends CourseRulesTestCase
{
    public function test_a_copy_has_the_content_but_none_of_the_people_or_their_work(): void
    {
        Storage::fake('local');
        Notification::fake();
        $first = Activity::factory()->for($this->section)->page()->create(['course_id' => $this->course->id, 'title' => 'Read', 'completion_rule' => 'manual']);
        $essay = Activity::factory()->for($this->section)->assignment()->create([
            'course_id' => $this->course->id, 'title' => 'Essay',
            'availability' => $this->rules([['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete']]),
        ]);
        $this->course->update(['completion_criteria' => ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$first->id]]], 'self_enrolment' => true, 'enrolment_key' => 'open-sesame']);
        Submission::factory()->create(['activity_id' => $essay->id, 'user_id' => $this->student->id]);
        GradeBook::record(GradeBook::itemFor($essay), $this->student, 50, null, $this->teacher);
        Completion::record($first, $this->student, 'manual');
        $manager = User::factory()->manager()->create();

        Livewire::actingAs($manager)->test(CopyCourse::class, ['course' => $this->course])
            ->assertSet('code', $this->course->code.'-copy')
            ->set('code', $this->course->code)->call('copy')->assertHasErrors('code')
            ->set('code', 'NEW-1')->set('title', 'The new one')->set('starts_at', '2030-01-01T00:00')->set('ends_at', '2030-06-01T00:00')
            ->call('copy', true)->assertHasNoErrors()->assertRedirect(route('courses.show', CourseCopy::sole()->target_id));

        $copy = Course::where('code', 'NEW-1')->sole();
        $this->get(route('courses.copy', $this->course))->assertSee(['Complete', 'The new one', 'Student work is never copied.']);
        $this->assertSame([false, false, null], [$copy->is_published, $copy->self_enrolment, $copy->enrolment_key]);
        $this->assertSame('2030', $copy->ends_at->format('Y'));
        $this->assertSame([[$manager->id, CourseRole::Teacher]], $copy->enrolments()->get()->map(fn (Enrolment $e) => [$e->user_id, $e->role])->all());

        [$newFirst, $newEssay] = $copy->activities()->orderBy('position')->get()->all();
        $this->assertSame(['Read', 'Essay'], [$newFirst->title, $newEssay->title]);
        $this->assertSame($first->page->body, $newFirst->page->body);
        $this->assertSame($newFirst->id, $newEssay->availability['conditions'][0]['activity_id']);
        $this->assertSame([$newFirst->id], $copy->completion_criteria['activities']['ids']);
        $this->assertSame([1, 1, 1], [Submission::count(), Grade::count(), ActivityCompletion::count()]);

        $this->assertSame($copy->id, CourseCopy::sole()->target_id);
        $this->assertSame([], Storage::disk('local')->allFiles('course-copies'));
        Notification::assertSentTo($manager, CourseCopied::class);
        $this->assertTrue($manager->is(auth()->user()));
    }

    public function test_only_people_who_may_make_courses_copy_one(): void
    {
        foreach ([$this->teacher, $this->student] as $person) {
            $this->actingAs($person)->get(route('courses.copy', $this->course))->assertForbidden();
        }

        $this->actingAs(User::factory()->create())->get(route('courses.copy', $this->course))->assertNotFound();
    }

    public function test_a_copy_is_refused_when_the_right_was_lost_while_it_waited(): void
    {
        $manager = User::factory()->manager()->create();
        Queue::fake();
        Livewire::actingAs($manager)->test(CopyCourse::class, ['course' => $this->course])->call('copy')->assertRedirect(route('courses.show', $this->course));
        $manager->forceFill(['site_role' => 'member'])->save();

        $job = new Job(CourseCopy::sole());
        $this->assertThrows(fn () => $job->handle());
        $job->failed(null);

        $this->assertSame('failed', CourseCopy::sole()->status);
        $this->assertSame(1, Course::count());
    }

    public function test_a_reset_deletes_only_what_was_chosen_and_only_here(): void
    {
        $essay = Activity::factory()->for($this->section)->assignment()->create(['course_id' => $this->course->id, 'title' => 'Essay', 'completion_rule' => 'manual']);
        $elsewhere = Activity::factory()->assignment()->create(['completion_rule' => 'manual']);
        $elsewhere->course->enrolments()->create(['user_id' => $this->student->id, 'role' => CourseRole::Student]);

        foreach ([$essay, $elsewhere] as $activity) {
            Submission::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->student->id]);
            GradeBook::record(GradeBook::itemFor($activity), $this->student, 50, null, $this->teacher);
            Completion::record($activity, $this->student, 'manual');
        }

        $page = Livewire::actingAs($this->teacher)->test(ResetCourse::class, ['course' => $this->course])
            ->call('review')->assertHasErrors('nothing')
            ->set('types', ['assignment'])->set('grades', true)->set('completion', true)->set('roles', ['student'])->set('starts_at', '2031-02-03T00:00')
            ->call('review')->assertHasNoErrors()
            ->set('confirmation', 'wrong')->call('run')->assertHasErrors('confirmation');
        $this->assertSame(2, Submission::count());

        $page->set('confirmation', $this->course->code)->call('run')->assertHasNoErrors()->assertSee('OK')->assertDontSee('Nothing was changed here');

        $this->assertSame([$elsewhere->id], Submission::pluck('activity_id')->all());
        $this->assertSame([$elsewhere->id], ActivityCompletion::pluck('activity_id')->all());
        $this->assertSame(1, Grade::count());
        $this->assertNotNull($essay->fresh());
        $this->assertSame('2031', $this->course->refresh()->starts_at->format('Y'));
        $enrolments = $this->course->enrolments()->get()->keyBy('user_id');
        $this->assertNotNull($enrolments[$this->student->id]->ended_at);
        $this->assertNull($enrolments[$this->student->id]->completed_at);
        $this->assertNull($enrolments[$this->teacher->id]->ended_at);
        $this->assertDatabaseHas('audit_events', ['name' => 'course.reset', 'course_id' => $this->course->id]);
    }

    public function test_copy_and_view_waits_for_the_copy_and_then_opens_it(): void
    {
        Queue::fake();
        $page = Livewire::actingAs(User::factory()->manager()->create())->test(CopyCourse::class, ['course' => $this->course])
            ->call('copy', true)->assertNoRedirect()->assertSee('The new course opens here')
            ->call('arrive')->assertNoRedirect();

        $target = Course::factory()->create();
        CourseCopy::sole()->update(['status' => 'complete', 'target_id' => $target->id]);

        $page->call('arrive')->assertRedirect(route('courses.show', $target));
    }

    public function test_a_reset_deletes_manual_grade_items_and_categories_but_not_those_of_activities(): void
    {
        $essay = GradeBook::itemFor(Activity::factory()->for($this->section)->assignment()->create(['course_id' => $this->course->id]));
        $outer = GradeBook::saveCategory($this->course, ['name' => 'Outer']);
        $inner = GradeBook::saveCategory($this->course, ['name' => 'Inner', 'parent_id' => $outer->id]);
        GradeBook::updateItem($essay, ['category_id' => $inner->id]);
        $manual = GradeBook::addManualItem($this->course, ['title' => 'Attendance', 'category_id' => $inner->id]);

        Livewire::actingAs($this->teacher)->test(ResetCourse::class, ['course' => $this->course])
            ->set('grade_items', true)->set('confirmation', $this->course->code)->call('run')->assertHasNoErrors()->assertDontSee('Nothing was changed here');

        $this->assertSoftDeleted($manual);
        $this->assertSame([null], GradeCategory::where('course_id', $this->course->id)->pluck('parent_id')->all());
        $this->assertNull($essay->fresh()->category_id);
    }

    public function test_a_reset_refuses_teachers_as_a_role_dates_the_wrong_way_round_and_other_people(): void
    {
        $this->course->update(['ends_at' => '2030-01-01']);

        Livewire::actingAs($this->teacher)->test(ResetCourse::class, ['course' => $this->course])
            ->set('roles', ['teacher'])->call('review')->assertHasErrors('roles.0')
            ->set('roles', [])->set('starts_at', '2031-01-01T00:00')->call('review')->assertHasErrors('ends_at');

        foreach ([$this->student, User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create()] as $person) {
            $this->actingAs($person)->get(route('courses.reset', $this->course))->assertForbidden();
        }
    }

    public function test_every_tool_page_opens_for_a_manager(): void
    {
        Outline::begin($this->course, 0);
        $this->actingAs(User::factory()->manager()->create());

        foreach (['courses.completion', 'courses.completion.report', 'courses.import', 'courses.copy', 'courses.reset', 'courses.edit'] as $page) {
            $this->get(route($page, $this->course))->assertOk();
        }
    }
}
