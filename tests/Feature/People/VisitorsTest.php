<?php

namespace Tests\Feature\People;

use App\Activities\ActivityTypes;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Livewire\Reports\ActivityCompletionReport;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\User;
use App\People\EnrolmentMethods;
use App\People\RoleSwitch;
use App\Settings\Settings;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

/** What a guest, and a teacher trying out a role, find inside the course. */
class VisitorsTest extends AccessTestCase
{
    private function openToGuests(): User
    {
        Settings::set('allow_guest_access', true);
        EnrolmentMethods::enable(EnrolmentMethods::all($this->course)->firstWhere('type', 'guest'), true);

        return $this->people['other']->fresh();
    }

    public function test_a_teacher_trying_out_a_role_does_not_see_hidden_activities(): void
    {
        $this->activity(attributes: ['title' => 'Read me first']);
        $hidden = $this->activity(attributes: ['title' => 'Answers for staff', 'is_visible' => false]);

        foreach (['teacher', 'manager'] as $who) {
            $this->actingAs($this->people[$who]);

            foreach (['student', 'guest'] as $role) {
                RoleSwitch::start($this->course, $role);
                $this->get(route('courses.show', $this->course))->assertOk()->assertSee('Read me first')->assertDontSee('Answers for staff');
                $this->get(route('activities.show', $hidden))->assertNotFound();
            }

            RoleSwitch::start($this->course, 'assistant');
            $this->get(route('courses.show', $this->course))->assertSee('Answers for staff');

            RoleSwitch::stop($this->course);
            $this->get(route('courses.show', $this->course))->assertSee('Answers for staff');
        }
    }

    public function test_a_guest_reads_what_students_see_and_takes_part_in_nothing(): void
    {
        $guest = $this->openToGuests();
        $hidden = $this->activity(attributes: ['title' => 'Answers for staff', 'is_visible' => false]);
        $locked = $this->activity(attributes: ['title' => 'Later', 'opens_at' => now()->addDay()]);
        $activities = [];

        foreach (['page', 'assignment', 'quiz', 'forum'] as $type) {
            $activities[] = $this->activity($type, ['title' => "The {$type}"]);
        }

        foreach (['choice', 'glossary', 'wiki', 'feedback', 'lesson', 'database', 'workshop', 'book', 'folder'] as $type) {
            $activities[] = $activity = Activity::factory()->for($this->course)->create(['type' => $type, 'title' => "The {$type}"]);
            ActivityTypes::get($type)->save($activity, ($type === 'choice' ? ['options' => [['text' => 'Yes']]] : []) + ActivityTypes::get($type)->defaults());
        }

        $page = $this->actingAs($guest)->get(route('courses.show', $this->course))->assertOk()->assertDontSee('Answers for staff');

        foreach ($activities as $activity) {
            $page->assertSee($activity->title);
            $this->get(route('activities.show', $activity))->assertOk();

            foreach (['participate', 'attempt', 'complete', 'update'] as $ability) {
                $this->assertTrue($guest->cannot($ability, $activity), "{$ability} {$activity->type}");
            }
        }

        $this->get(route('activities.show', $hidden))->assertNotFound();
        $this->get(route('activities.show', $locked))->assertForbidden();
        $this->assertSame(0, ActivityCompletion::count());

        // Without guest access the same person is outside again.
        Settings::set('allow_guest_access', false);
        $this->get(route('activities.show', $activities[0]))->assertNotFound();
    }

    public function test_the_course_page_says_who_you_are_viewing_as(): void
    {
        $page = fn (User $user) => $this->actingAs($user)->get(route('courses.show', $this->course))->assertOk();

        $page($this->people['teacher'])->assertDontSee('Return to my normal role');
        RoleSwitch::start($this->course, 'student');
        $page($this->people['teacher'])->assertSee('Viewing as Student.')->assertSee('Return to my normal role');
        $page($this->openToGuests())->assertSee('You are reading this course as a guest.');
    }

    public function test_students_find_the_class_list_in_the_course_tabs(): void
    {
        $page = fn () => $this->actingAs($this->student->fresh())->get(route('courses.show', $this->course))->assertOk();

        $page()->assertSee(route('courses.participants', $this->course));
        Settings::set('students_see_participants', false);
        $page()->assertDontSee(route('courses.participants', $this->course));
    }

    public function test_completion_set_by_staff_survives_a_recheck_until_staff_clear_it(): void
    {
        $quiz = $this->activity('quiz', ['completion_rule' => 'submitted']);
        $report = Livewire::actingAs($this->people['teacher'])->test(ActivityCompletionReport::class, ['course' => $this->course])
            ->call('override', $quiz->id, $this->student->id);

        $quiz->update(['completion_rule' => CompletionRule::Graded]);
        Completion::recheck($quiz->fresh());
        Completion::forget($quiz->fresh(), $this->student);
        $this->assertSame($this->people['teacher']->id, ActivityCompletion::sole()->set_by);

        $report->call('override', $quiz->id, $this->student->id);
        $this->assertSame(0, ActivityCompletion::count());
    }
}
