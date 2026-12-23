<?php

namespace Tests\Feature\Courses;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Livewire\Courses\Participants;
use App\Models\Course;
use App\Models\User;
use App\Notifications\Courses\AddedToCourse;
use App\Settings\Settings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class ParticipantsTest extends CoursesTestCase
{
    private function page(User $as, Course $course): Testable
    {
        return Livewire::actingAs($as)->test(Participants::class, ['course' => $course]);
    }

    private function roleOf(Course $course, User $user): ?CourseRole
    {
        return $course->enrolments()->where('user_id', $user->id)->whereNull('ended_at')->first()?->role;
    }

    public function test_staff_see_everything_and_classmates_only_names(): void
    {
        $course = $this->course();
        $student = $this->enrolled($course, CourseRole::Student);

        foreach ([$this->enrolled($course, CourseRole::Teacher), $this->enrolled($course, CourseRole::Assistant), $this->siteUser(SiteRole::Manager), $this->siteUser(SiteRole::Admin)] as $person) {
            $this->actingAs($person)->get(route('courses.participants', $course))->assertOk()->assertSee($student->email);
        }

        $classmate = $this->enrolled($course, CourseRole::Student);
        $this->actingAs($student)->get(route('courses.participants', $course))->assertOk()
            ->assertSee($classmate->name)->assertDontSee($classmate->email)->assertDontSee('With selected users');

        Settings::set('students_see_participants', false);
        $this->actingAs($student->fresh())->get(route('courses.participants', $course))->assertForbidden();

        foreach ([$this->enrolled($course, CourseRole::Teacher, ended: true), $this->enrolled($this->course(), CourseRole::Teacher), User::factory()->create()] as $person) {
            $response = $this->actingAs($person)->get(route('courses.participants', $course));
            $this->assertContains($response->status(), [403, 404]);
            $response->assertDontSee($course->title);
        }
    }

    public function test_a_teacher_adds_several_people_and_sees_what_happened_to_each_address(): void
    {
        Notification::fake();
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $already = $this->enrolled($course, CourseRole::Student);
        $new = User::factory()->create(['email' => 'new@example.com']);
        $second = User::factory()->create(['email' => 'second@example.com']);
        $suspended = User::factory()->create(['email' => 'gone@example.com']);
        $suspended->forceFill(['suspended_at' => now()])->save();

        $this->page($teacher, $course)
            ->set('emails', "New@Example.com, second@example.com;new@example.com\nnobody@example.com not-an-email gone@example.com {$already->email}")
            ->call('add')
            ->assertHasNoErrors()
            ->assertSet('result', [
                'added' => ['new@example.com', 'second@example.com'],
                'already' => [$already->email],
                'unknown' => ['nobody@example.com', 'not-an-email', 'gone@example.com'],
            ])
            ->assertSet('emails', "nobody@example.com\nnot-an-email\ngone@example.com");

        $this->assertSame(CourseRole::Student, $this->roleOf($course, $new));
        $this->assertSame(CourseRole::Student, $this->roleOf($course, $second));
        $this->assertNull($this->roleOf($course, $suspended));
        Notification::assertSentTo([$new, $second], AddedToCourse::class);
        Notification::assertNotSentTo([$already, $suspended], AddedToCourse::class);
        $this->assertSame(2, DB::table('audit_events')->where('name', 'enrolment.added')->count());
    }

    public function test_a_teacher_adds_assistants_but_never_teachers(): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $user = User::factory()->create();

        $this->page($teacher, $course)->set('role', 'teacher')->set('emails', $user->email)->call('add')->assertForbidden();
        $this->assertNull($this->roleOf($course, $user));

        $this->page($teacher, $course)->set('role', 'assistant')->set('emails', $user->email)->call('add')->assertHasNoErrors();
        $this->assertSame(CourseRole::Assistant, $this->roleOf($course, $user));
    }

    public function test_managers_add_teachers(): void
    {
        $course = $this->course(['is_published' => false]);

        foreach ([SiteRole::Admin, SiteRole::Manager] as $role) {
            $user = User::factory()->create();
            $this->page($this->siteUser($role), $course)->set('role', 'teacher')->set('emails', $user->email)->call('add')->assertHasNoErrors();
            $this->assertSame(CourseRole::Teacher, $this->roleOf($course, $user));
            // Teachers can see a draft, so they are told straight away.
            $this->assertCount(1, $user->notifications);
        }
    }

    public function test_a_student_added_to_a_draft_is_not_told_yet(): void
    {
        $course = $this->course(['is_published' => false]);
        $user = User::factory()->create();

        $this->page($this->enrolled($course, CourseRole::Teacher), $course)->set('emails', $user->email)->call('add')->assertHasNoErrors();

        $this->assertSame(CourseRole::Student, $this->roleOf($course, $user));
        $this->assertCount(0, $user->notifications);
    }

    public function test_the_form_is_validated(): void
    {
        $course = $this->course();
        $page = $this->page($this->enrolled($course, CourseRole::Teacher), $course);

        $page->call('add')->assertHasErrors(['emails' => 'required']);
        $page->set('emails', 'a@example.com')->set('role', 'owner')->call('add')->assertHasErrors('role');
        $page->set('role', 'student')->set('emails', implode(' ', array_map(fn ($i) => "a{$i}@example.com", range(1, 201))))->call('add')->assertHasErrors('emails');
    }

    public function test_an_assistant_can_look_but_not_change_anything(): void
    {
        $course = $this->course();
        $assistant = $this->enrolled($course, CourseRole::Assistant);
        $student = $this->enrolled($course, CourseRole::Student);
        $enrolment = $course->enrolments()->where('user_id', $student->id)->sole();
        $user = User::factory()->create();

        $page = $this->page($assistant, $course)->assertSee($student->name)->assertDontSee('Add people')->assertDontSee('Remove');
        $page->set('emails', $user->email)->call('add')->assertForbidden();
        $this->page($assistant, $course)->call('changeRole', $enrolment->id, 'assistant')->assertForbidden();
        $this->page($assistant, $course)->call('end', $enrolment->id)->assertForbidden();

        $this->assertNull($this->roleOf($course, $user));
        $this->assertSame(CourseRole::Student, $this->roleOf($course, $student));
    }

    public function test_a_teacher_switches_students_and_assistants_only(): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $colleague = $this->enrolled($course, CourseRole::Teacher);
        $student = $this->enrolled($course, CourseRole::Student);
        $id = fn (User $user): int => $course->enrolments()->where('user_id', $user->id)->sole()->id;

        $this->page($teacher, $course)->call('changeRole', $id($student), 'assistant')->assertOk();
        $this->assertSame(CourseRole::Assistant, $this->roleOf($course, $student));
        $this->assertDatabaseHas('audit_events', ['name' => 'enrolment.role_changed', 'course_id' => $course->id, 'user_id' => $teacher->id]);

        $this->page($teacher, $course)->call('changeRole', $id($student), 'teacher')->assertForbidden();
        $this->page($teacher, $course)->call('changeRole', $id($colleague), 'student')->assertForbidden();
        $this->page($teacher, $course)->call('end', $id($colleague))->assertForbidden();
        $this->page($teacher, $course)->call('changeRole', $id($student), 'owner')->assertStatus(422);

        $this->assertSame(CourseRole::Assistant, $this->roleOf($course, $student));
        $this->assertSame(CourseRole::Teacher, $this->roleOf($course, $colleague));

        $this->page($this->siteUser(SiteRole::Manager), $course)->call('changeRole', $id($colleague), 'student')->assertOk();
        $this->assertSame(CourseRole::Student, $this->roleOf($course, $colleague));
    }

    public function test_removing_a_student_ends_access_and_adding_them_again_uses_the_same_record(): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $student = $this->enrolled($course, CourseRole::Student);
        $enrolment = $course->enrolments()->where('user_id', $student->id)->sole();
        $this->assertTrue($student->can('view', $course));

        $page = $this->page($teacher, $course)->assertSee($student->email)->call('end', $enrolment->id)->assertOk()->assertDontSee($student->email);

        $this->assertNotNull($enrolment->refresh()->ended_at);
        $this->assertFalse($student->fresh()->can('view', $course));
        $this->assertDatabaseHas('audit_events', ['name' => 'enrolment.ended', 'course_id' => $course->id]);

        $page->set('emails', $student->email)->call('add')->assertHasNoErrors();

        $this->assertNull($enrolment->refresh()->ended_at);
        $this->assertTrue($student->fresh()->can('view', $course));
        $this->assertSame(1, $course->enrolments()->where('user_id', $student->id)->count());
    }

    public function test_an_enrolment_from_another_course_is_not_found(): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $other = $this->course();
        $student = $this->enrolled($other, CourseRole::Student);
        $id = $other->enrolments()->sole()->id;

        $this->page($teacher, $course)->call('changeRole', $id, 'assistant')->assertNotFound();
        $this->page($teacher, $course)->call('end', $id)->assertNotFound();

        $this->assertSame(CourseRole::Student, $this->roleOf($other, $student));
    }

    public function test_the_course_in_the_page_state_cannot_be_swapped(): void
    {
        $course = $this->course();

        $this->expectException(CannotUpdateLockedPropertyException::class);
        $this->page($this->enrolled($course, CourseRole::Teacher), $course)->set('course', $this->course()->id);
    }

    public function test_the_list_can_be_searched_and_filtered(): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $this->enrolled($course, CourseRole::Student)->update(['name' => 'Ana Reyes', 'email' => 'ana@example.com']);
        $this->enrolled($course, CourseRole::Assistant)->update(['name' => 'Ben Cruz', 'email' => 'ben@example.com']);

        $page = $this->page($teacher, $course);
        $page->set('search', 'reyes')->assertSee('ana@example.com')->assertDontSee('ben@example.com');
        $page->set('search', 'BEN@')->assertSee('Ben Cruz')->assertDontSee('Ana Reyes');
        $page->set('search', '')->set('show', 'assistant')->assertSee('Ben Cruz')->assertDontSee('Ana Reyes');
    }

    /** @return array<string, array{CourseRole}> */
    public static function staff(): array
    {
        return ['teacher' => [CourseRole::Teacher], 'assistant' => [CourseRole::Assistant]];
    }

    #[DataProvider('staff')]
    public function test_the_number_of_queries_does_not_grow_with_the_list(CourseRole $role): void
    {
        $course = $this->course();
        $viewer = $this->enrolled($course, $role);
        $count = function (int $more) use ($course, $viewer): int {
            for ($i = 0; $i < $more; $i++) {
                $this->enrolled($course, CourseRole::Student);
            }
            $this->actingAs($viewer->fresh());
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->get(route('courses.participants', $course))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $count(1); // the first request also loads the site settings
        $this->assertSame($count(2), $count(8));
    }
}
