<?php

namespace Tests\Feature\People;

use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Livewire\People\SwitchRole;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\User;
use App\People\EnrolmentMethods;
use App\People\RoleSwitch;
use App\Settings\Settings;
use Illuminate\Support\Facades\Gate;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

class RoleSwitchTest extends AccessTestCase
{
    private function switchTo(string $role, string $as = 'teacher'): User
    {
        Livewire::actingAs($this->people[$as])->test(SwitchRole::class, ['course' => $this->course])
            ->call('start', $role)->assertRedirect(route('courses.show', $this->course));

        return $this->people[$as];
    }

    public function test_a_teacher_and_a_manager_act_as_a_student_until_they_return(): void
    {
        foreach (['teacher', 'manager', 'admin'] as $who) {
            $user = $this->switchTo('student', $who);

            $this->assertTrue($user->learnsIn($this->course));
            $this->assertFalse($user->canTeach($this->course));
            $this->assertFalse($user->canMark($this->course));
            // A page that is closed to the role still has the way back.
            $this->actingAs($user)->get(route('courses.edit', $this->course))->assertForbidden()
                ->assertSee('You cannot open this page')->assertSee('Viewing as Student.')->assertSee('Return to my normal role');
            $this->get(route('activities.show', 999999))->assertNotFound()->assertSee('Page not found');
            $this->get(route('courses.show', $this->course))->assertOk();
            $this->get(route('courses.switch-role', $this->course))->assertOk()->assertSee('Return to my normal role');

            $this->post(route('courses.switch-role.reset', $this->course))->assertRedirect();
            $this->assertTrue($user->canTeach($this->course));
        }
    }

    public function test_the_role_stays_inside_one_course(): void
    {
        $second = Course::factory()->create();
        $teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->enrolledIn($second, CourseRole::Teacher)->create();
        $this->people['teacher'] = $teacher;
        $this->switchTo('student');

        $this->assertTrue($teacher->canTeach($second));
        $this->assertFalse($teacher->canTeach($this->course));
    }

    public function test_switching_never_gives_more_rights(): void
    {
        foreach (['assistant', 'student', 'other', 'teacher elsewhere'] as $who) {
            $this->actingAs($this->people[$who]);
            session(["role_switch.{$this->course->id}" => 'assistant']);

            $this->assertNull(RoleSwitch::current($this->people[$who], $this->course));
            $this->assertFalse($this->people[$who]->canTeach($this->course));
        }

        $this->assertFalse($this->people['student']->canMark($this->course));

        // A made-up role in the session counts for nothing.
        $this->actingAs($this->people['teacher']);
        session(["role_switch.{$this->course->id}" => 'teacher']);
        $this->assertNull(RoleSwitch::current($this->people['teacher'], $this->course));
        Livewire::test(SwitchRole::class, ['course' => $this->course])->call('start', 'admin')->assertStatus(422);
    }

    public function test_a_demoted_teacher_loses_the_preview_too(): void
    {
        $teacher = $this->switchTo('assistant');
        $this->enrolmentOf($teacher)->update(['role' => CourseRole::Student]);

        $this->assertNull(RoleSwitch::current($teacher->fresh(), $this->course));
        $this->assertFalse($teacher->fresh()->canMark($this->course));
    }

    public function test_nothing_is_saved_while_trying_out_a_role(): void
    {
        $teacher = $this->switchTo('student');
        $assignment = $this->activity('assignment');
        $manual = $this->activity(attributes: ['completion_rule' => 'manual']);
        $viewed = $this->activity(attributes: ['completion_rule' => 'viewed']);

        $this->assertTrue(Gate::denies('participate', $assignment));
        $this->assertTrue(Gate::denies('complete', $manual));

        Completion::record($viewed, $teacher, 'viewed');
        $this->assertSame(0, ActivityCompletion::count());

        // The students themselves are not affected by it.
        Completion::record($viewed, $this->student, 'viewed');
        $this->assertSame(1, ActivityCompletion::count());
    }

    public function test_an_assistant_preview_marks_but_does_not_edit(): void
    {
        $user = $this->switchTo('assistant');

        $this->assertTrue($user->canMark($this->course));
        $this->assertTrue(Gate::denies('update', $this->course));
        $this->assertTrue(Gate::denies('viewLogs', $this->course));
    }

    public function test_the_strip_says_who_you_are_and_leads_back(): void
    {
        $strip = fn () => (string) $this->view('livewire.people.role-strip', ['course' => $this->course->fresh()]);

        $this->actingAs($this->people['teacher']);
        $this->assertSame('', trim($strip()));

        RoleSwitch::start($this->course, 'student');
        $this->assertStringContainsString('Viewing as Student.', $strip());
        $this->assertStringContainsString(route('courses.switch-role.reset', $this->course), $strip());

        Settings::set('allow_guest_access', true);
        EnrolmentMethods::enable(EnrolmentMethods::all($this->course)->firstWhere('type', 'guest'), true);
        $this->courseWith(['self_enrolment' => true, 'enrolment_key' => 'KEY12345']);
        $this->actingAs($this->people['other']->fresh());
        $this->assertStringContainsString('You are reading this course as a guest.', $strip());
        $this->assertStringContainsString(route('courses.join', $this->course), $strip());

        $this->actingAs($this->student->fresh());
        $this->assertSame('', trim($strip()));
    }
}
