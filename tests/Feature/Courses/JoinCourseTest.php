<?php

namespace Tests\Feature\Courses;

use App\Enums\CourseRole;
use App\Livewire\Courses\JoinCourse;
use App\Models\Course;
use App\Models\User;
use App\Notifications\Courses\AddedToCourse;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;

class JoinCourseTest extends CoursesTestCase
{
    private const WRONG = 'That key did not work. Check it with your teacher.';

    private function open(): Course
    {
        return $this->course(['self_enrolment' => true, 'enrolment_key' => 'ABCD2345']);
    }

    public function test_the_right_key_enrols_the_person_as_a_student_and_opens_the_course(): void
    {
        Notification::fake();
        $course = $this->open();
        $user = User::factory()->create();

        Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $course])
            ->set('key', ' abcd2345 ')->call('join')
            ->assertHasNoErrors()->assertRedirect(route('courses.show', $course));

        $this->assertDatabaseHas('enrolments', ['course_id' => $course->id, 'user_id' => $user->id, 'role' => 'student', 'ended_at' => null]);
        $this->assertDatabaseHas('audit_events', ['name' => 'enrolment.added', 'course_id' => $course->id, 'user_id' => $user->id]);
        // The teacher wrote no welcome message, so the standard one goes out.
        Notification::assertSentTo($user, AddedToCourse::class, fn (AddedToCourse $notice) => $notice->text === null);
    }

    public function test_joining_a_course_that_has_not_started_returns_to_the_list(): void
    {
        $course = $this->open();
        $course->update(['starts_at' => now()->addDay()]);

        Livewire::actingAs(User::factory()->create())->test(JoinCourse::class, ['course' => $course])
            ->set('key', 'ABCD2345')->call('join')->assertRedirect(route('courses.index'));
    }

    public function test_a_wrong_key_says_so(): void
    {
        $course = $this->open();

        Livewire::actingAs(User::factory()->create())->test(JoinCourse::class, ['course' => $course])
            ->set('key', 'WRONGKEY')->call('join')->assertHasErrors(['key'])->assertSee(self::WRONG);

        $this->assertDatabaseEmpty('enrolments');
    }

    public function test_someone_unenrolled_joins_again_as_a_student_but_someone_suspended_does_not(): void
    {
        $course = $this->open();
        $removed = $this->enrolled($course, CourseRole::Assistant, ended: true);
        $this->travel(3)->days();

        Livewire::actingAs($removed)->test(JoinCourse::class, ['course' => $course])
            ->set('key', 'ABCD2345')->call('join')->assertHasNoErrors()->assertRedirect(route('courses.show', $course));

        $enrolment = $course->enrolments()->where('user_id', $removed->id)->sole();
        $this->assertSame([null, CourseRole::Student, 'self'], [$enrolment->ended_at, $enrolment->role, $enrolment->method]);
        $this->assertTrue($enrolment->created_at->isToday());

        $enrolment->update(['status' => 'suspended']);
        Livewire::actingAs($removed->fresh())->test(JoinCourse::class, ['course' => $course])
            ->assertSee('Your enrolment in this course is suspended.')
            ->set('key', 'ABCD2345')->call('join')->assertHasErrors(['key']);
        $this->assertSame('suspended', $enrolment->fresh()->status);
    }

    public function test_the_course_page_shows_someone_from_outside_the_ways_in(): void
    {
        $course = $this->open();
        $this->actingAs(User::factory()->create())->get(route('courses.show', $course))->assertRedirect(route('courses.join', $course));

        $course->update(['self_enrolment' => false]);
        $this->get(route('courses.show', $course))->assertNotFound();
    }

    public function test_a_course_without_a_key_cannot_be_joined(): void
    {
        $course = $this->course(['self_enrolment' => true, 'enrolment_key' => null]);
        $user = User::factory()->create();

        Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $course])
            ->set('key', 'ANYTHING')->call('join')->assertHasErrors(['key'])
            ->set('key', '')->call('join')->assertHasErrors(['key'])
            ->set('key', '   ')->call('join')->assertHasErrors(['key']);

        $this->assertDatabaseEmpty('enrolments');
    }

    public function test_drafts_and_courses_closed_to_joining_do_not_exist_for_other_people(): void
    {
        $user = User::factory()->create();

        foreach ([['is_published' => false, 'self_enrolment' => true, 'enrolment_key' => 'ABCD2345'], ['self_enrolment' => false, 'enrolment_key' => 'ABCD2345']] as $state) {
            $this->actingAs($user)->get(route('courses.join', $this->course($state)))->assertNotFound();
        }
    }

    public function test_a_key_stops_working_the_moment_joining_is_turned_off(): void
    {
        $course = $this->open();
        $page = Livewire::actingAs(User::factory()->create())->test(JoinCourse::class, ['course' => $course])->set('key', 'ABCD2345');

        $course->update(['self_enrolment' => false]);

        $page->call('join')->assertNotFound();
        $this->assertDatabaseEmpty('enrolments');
    }

    public function test_tries_are_limited_to_five_a_minute_for_each_person_across_courses(): void
    {
        $user = User::factory()->create();
        [$first, $second] = [$this->open(), $this->open()];

        foreach (range(1, 5) as $try) {
            Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $first])->set('key', "WRONG{$try}")->call('join')->assertSee(self::WRONG);
        }

        Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $second])
            ->set('key', 'ABCD2345')->call('join')->assertHasErrors(['key'])->assertSee('Too many tries');
        $this->assertDatabaseEmpty('enrolments');

        Livewire::actingAs(User::factory()->create())->test(JoinCourse::class, ['course' => $second])
            ->set('key', 'ABCD2345')->call('join')->assertHasNoErrors();

        $this->travel(61)->seconds();
        Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $second])
            ->set('key', 'ABCD2345')->call('join')->assertHasNoErrors();
    }

    public function test_joining_again_or_as_a_teacher_changes_nothing(): void
    {
        $course = $this->open();

        foreach ([CourseRole::Teacher, CourseRole::Assistant, CourseRole::Student] as $role) {
            $user = $this->enrolled($course, $role);
            Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $course])->assertRedirect(route('courses.show', $course));
            $this->assertSame($role, $course->enrolments()->where('user_id', $user->id)->sole()->role);

            // Added by someone else while the join page was open.
            foreach (['ABCD2345', ''] as $key) {
                $user = User::factory()->create();
                $page = Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $course])->assertNoRedirect()->set('key', $key);
                $course->enrolments()->create(['user_id' => $user->id, 'role' => $role]);
                $this->actingAs($user->fresh()); // a new request loads the person again

                $page->call('join')->assertHasNoErrors()->assertRedirect(route('courses.show', $course));
                $this->assertSame($role, $course->enrolments()->where('user_id', $user->id)->sole()->role);
            }
        }
    }

    public function test_the_key_is_not_in_the_page_or_its_state(): void
    {
        $this->actingAs(User::factory()->create())->get(route('courses.join', $this->open()))->assertOk()->assertDontSee('ABCD2345');
    }
}
