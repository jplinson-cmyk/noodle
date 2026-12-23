<?php

namespace Tests\Feature\CourseRules;

use App\Livewire\Courses\CreateCourse;
use App\Livewire\Courses\EditCourse;
use App\Models\Activity;
use App\Models\Category;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Grouping;
use App\Models\User;
use App\Notifications\Courses\AddedToCourse;
use App\Settings\Settings;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;

class CourseSettingsFormTest extends CourseRulesTestCase
{
    public function test_every_setting_is_saved_and_shown_again(): void
    {
        $activity = $this->activity();
        $grouping = Grouping::factory()->for($this->course)->create();
        $values = [
            'form.id_number' => 'SIS-9', 'form.format' => 'weekly', 'form.layout' => 'one', 'form.activity_id' => (string) $activity->id,
            'form.show_grades' => false, 'form.show_dates' => false, 'form.show_completion_conditions' => false,
            'form.max_upload_mb' => '5', 'form.completion_enabled' => false,
            'form.group_mode' => 'separate', 'form.group_mode_forced' => true, 'form.default_grouping_id' => (string) $grouping->id,
        ];

        Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course])
            ->set($values)->call('save')->assertHasNoErrors()->assertRedirect(route('courses.show', $this->course));

        $this->assertSame([
            'id_number' => 'SIS-9', 'format' => 'weekly', 'format_options' => ['layout' => 'one', 'activity_id' => $activity->id],
            'show_grades' => false, 'show_dates' => false, 'show_completion_conditions' => false, 'max_upload_mb' => 5,
            'completion_enabled' => false, 'group_mode' => 'separate', 'group_mode_forced' => true, 'default_grouping_id' => $grouping->id,
        ], $this->course->refresh()->only([
            'id_number', 'format', 'format_options', 'show_grades', 'show_dates', 'show_completion_conditions', 'max_upload_mb',
            'completion_enabled', 'group_mode', 'group_mode_forced', 'default_grouping_id',
        ]));

        $page = Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course]);
        foreach ($values as $field => $value) {
            $page->assertSet($field, $value, strict: false);
        }
    }

    public function test_things_of_another_course_and_unknown_choices_are_refused(): void
    {
        Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course])
            ->set('form.activity_id', (string) Activity::factory()->create()->id)
            ->set('form.default_grouping_id', (string) Grouping::factory()->create()->id)
            ->set('form.format', 'social')->set('form.group_mode', 'secret')->set('form.max_upload_mb', '9999')
            ->call('save')->assertHasErrors(['form.activity_id', 'form.default_grouping_id', 'form.format', 'form.group_mode', 'form.max_upload_mb']);
    }

    public function test_a_new_course_starts_with_what_the_admin_chose(): void
    {
        $category = Category::factory()->create();
        foreach (['category' => $category->id, 'published' => true, 'show_grades' => false, 'completion' => false, 'end_after_days' => 30] as $key => $value) {
            Settings::set("course_default_{$key}", $value);
        }

        Livewire::actingAs(User::factory()->manager()->create())->test(CreateCourse::class)
            ->assertSet('form.category_id', (string) $category->id)
            ->set('form.title', 'New')->set('form.code', 'N-1')->set('form.sections', 2)
            ->call('save')->assertHasNoErrors();

        $course = Course::where('code', 'N-1')->sole();
        $this->assertSame([true, false, false], [$course->is_published, $course->show_grades, $course->completion_enabled]);
        $this->assertSame(30, (int) $course->starts_at->diffInDays($course->ends_at));
        $this->assertCount(3, $course->sections);
    }

    public function test_showing_a_course_in_the_form_tells_waiting_students(): void
    {
        Notification::fake();
        $this->course->update(['is_published' => false]);

        Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course])
            ->set('form.is_published', true)->call('save', false)->assertHasNoErrors()->assertRedirect(route('courses.index'));

        Notification::assertSentTo($this->student, AddedToCourse::class);
    }

    public function test_a_single_activity_course_needs_an_activity_once_there_is_one(): void
    {
        $page = fn () => Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course->fresh()])->set('form.format', 'single');

        $page()->call('save')->assertHasNoErrors();

        $activity = $this->activity();
        $page()->call('save')->assertHasErrors('form.activity_id')->assertSee('Choose the activity this course opens.')
            ->set('form.activity_id', (string) $activity->id)->call('save')->assertHasNoErrors();

        $this->actingAs($this->teacher)->get(route('courses.show', $this->course))->assertRedirect(route('activities.show', $activity));
    }

    public function test_an_upload_limit_above_a_lowered_site_limit_does_not_block_the_form(): void
    {
        $this->course->update(['max_upload_mb' => 10]);
        Settings::set('max_upload_mb', 5);

        Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course])
            ->assertSet('form.max_upload_mb', '')->call('save')->assertHasNoErrors();
    }

    public function test_turning_tracking_on_checks_students_again(): void
    {
        $this->course->update(['completion_criteria' => ['match' => 'all', 'date' => now()->subDay()->toIso8601ZuluString()], 'completion_enabled' => false]);
        $finished = fn () => Enrolment::where('user_id', $this->student->id)->sole()->completed_at;
        $this->assertNull($finished());

        Livewire::actingAs($this->teacher)->test(EditCourse::class, ['course' => $this->course])
            ->set('form.completion_enabled', true)->call('save')->assertHasNoErrors();

        $this->assertNotNull($finished());
    }

    public function test_students_do_not_reach_the_marks_page_when_the_course_hides_it(): void
    {
        $this->actingAs($this->student)->get(route('courses.show', $this->course))->assertOk();
        $this->course->update(['show_grades' => false]);

        $this->assertFalse($this->student->can('viewOwnGradebook', $this->course->fresh()));
    }
}
