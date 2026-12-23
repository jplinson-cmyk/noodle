<?php

namespace Tests\Feature\People;

use App\Accounts\Cohorts;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Courses\JoinCourse;
use App\Livewire\Courses\Participants;
use App\Livewire\People\EnrolmentOptions;
use App\Models\Cohort;
use App\Models\Course;
use App\Models\EnrolmentMethod;
use App\Models\User;
use App\Notifications\People\EnrolmentEnding;
use App\People\EnrolmentMethods;
use App\Settings\Settings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

class EnrolmentMethodsTest extends AccessTestCase
{
    private function page(string $as = 'teacher'): Testable
    {
        return Livewire::actingAs($this->people[$as])->test(EnrolmentOptions::class, ['course' => $this->course]);
    }

    private function method(string $type): EnrolmentMethod
    {
        return EnrolmentMethods::all($this->course)->firstWhere('type', $type);
    }

    /** @param  array<string, mixed>  $settings  form fields */
    private function selfEnrolment(array $settings = []): void
    {
        $this->page()->call('open', $this->method('self')->id)
            ->set(['enabled' => true, 'allowNew' => true, 'key' => 'letmein1', ...$settings])->call('save')->assertHasNoErrors();
        $this->course->refresh();
    }

    private function join(User $user, string $key = ''): Testable
    {
        return Livewire::actingAs($user)->test(JoinCourse::class, ['course' => $this->course->fresh()])->set('key', $key)->call('join');
    }

    public function test_a_learner_joins_with_the_key_and_the_settings_apply(): void
    {
        $this->freezeSecond();
        $this->selfEnrolment(['durationDays' => 30, 'maxPeople' => 1]);

        $this->join($this->people['other'], 'wrong')->assertHasErrors('key');
        $this->join($this->people['other'], ' LetMeIn1 ')->assertHasNoErrors()->assertRedirect(route('courses.show', $this->course));

        $row = $this->enrolmentOf($this->people['other']);
        $this->assertSame('self', $row->method);
        $this->assertTrue($row->ends_at->equalTo(now()->addDays(30)));

        $this->join(User::factory()->create(), 'letmein1')->assertHasErrors('key');
        $this->actingAs(User::factory()->create())->get(route('courses.join', $this->course))->assertSee('This course is full.');
    }

    public function test_the_join_window_opens_and_closes(): void
    {
        $this->selfEnrolment(['opens' => now()->addDay()->format('Y-m-d\TH:i'), 'closes' => now()->addDays(3)->format('Y-m-d\TH:i')]);

        $this->join($this->people['other'], 'letmein1')->assertHasErrors('key');
        $this->travel(2)->days();
        $this->join($this->people['other'], 'letmein1')->assertHasNoErrors();
        $this->travel(2)->days();
        $this->join(User::factory()->create(), 'letmein1')->assertHasErrors('key');
    }

    public function test_no_key_is_only_allowed_when_the_teacher_says_so(): void
    {
        $this->page()->call('open', $this->method('self')->id)->set(['allowNew' => true, 'key' => ''])->call('save')->assertHasErrors('key');

        $this->selfEnrolment(['key' => '', 'keyless' => true]);
        $this->join($this->people['other'])->assertHasNoErrors();
        $this->assertTrue($this->enrolmentOf($this->people['other'])->isCurrent());
    }

    public function test_the_key_of_a_group_puts_people_in_that_group(): void
    {
        $red = Groups::create($this->course, ['name' => 'Red', 'enrolment_key' => 'REDTEAM']);
        $this->selfEnrolment();
        $this->join($this->people['other'], 'redteam')->assertHasErrors('key');

        $this->page()->call('open', $this->method('self')->id)->set('key', 'redteam')->call('save')->assertHasErrors('key');

        $this->selfEnrolment(['groupKeys' => true]);
        $this->join($this->people['other'], 'redteam')->assertHasNoErrors();
        $this->assertSame([$this->people['other']->id], $red->members()->pluck('users.id')->all());
    }

    public function test_switching_a_method_off_keeps_people_but_gives_no_access(): void
    {
        $this->selfEnrolment();
        $this->join($this->people['other'], 'letmein1');
        $joined = $this->people['other'];

        $this->page()->call('flip', $this->method('self')->id);
        $this->assertNull($joined->fresh()->roleIn($this->course));
        $this->assertNull($this->enrolmentOf($joined)->ended_at);
        $this->actingAs(User::factory()->create())->get(route('courses.join', $this->course))->assertNotFound();

        $this->page()->call('flip', $this->method('self')->id);
        $this->assertSame(CourseRole::Student, $joined->fresh()->roleIn($this->course));

        // Everyone added by hand was untouched all along.
        $this->assertSame(CourseRole::Student, $this->student->fresh()->roleIn($this->course));
    }

    public function test_only_people_who_edit_the_course_change_methods_and_only_its_own(): void
    {
        $foreign = EnrolmentMethods::all(Course::factory()->create())->first();

        $this->page('assistant')->assertForbidden();
        $this->page()->call('flip', $foreign->id)->assertNotFound();
        $this->assertTrue($foreign->fresh()->enabled);
        $this->page()->call('remove', $this->method('manual')->id)->assertStatus(422);
    }

    public function test_methods_change_places(): void
    {
        $order = fn () => EnrolmentMethods::all($this->course)->pluck('type')->all();
        $this->assertSame(['manual', 'guest', 'self'], $order());

        $this->page()->call('move', $this->method('self')->id, -1);
        $this->assertSame(['manual', 'self', 'guest'], $order());
    }

    public function test_guests_need_the_site_the_course_and_the_password(): void
    {
        $guest = $this->people['other'];
        $open = fn () => $this->actingAs($guest->fresh())->get(route('courses.show', $this->course));

        $this->page()->call('open', $this->method('guest')->id)->set(['enabled' => true, 'password' => 'visit'])->call('save')->assertHasNoErrors();
        $open()->assertNotFound();

        Settings::set('allow_guest_access', true);
        $open()->assertRedirect(route('courses.join', $this->course));

        $enter = fn (string $password) => Livewire::actingAs($guest)->test(JoinCourse::class, ['course' => $this->course->fresh()])->set('password', $password)->call('visit');
        $enter('nope')->assertHasErrors('password');
        $enter('visit')->assertRedirect(route('courses.show', $this->course));
        $open()->assertOk();

        // Reading is all a guest does, and nobody sees them in the list.
        $this->assertTrue($guest->cannot('participate', $this->activity('assignment')));
        $this->get(route('courses.participants', $this->course))->assertForbidden();
        $this->assertSame(0, $this->course->enrolments()->where('user_id', $guest->id)->count());

        // A new password asks again.
        $this->page()->call('open', $this->method('guest')->id)->set('password', 'changed')->call('save');
        $open()->assertRedirect(route('courses.join', $this->course));
    }

    public function test_endings_are_announced_once(): void
    {
        Notification::fake();
        $this->selfEnrolment(['durationDays' => 10, 'notify' => 'both', 'notifyDays' => 3]);
        $this->join($this->people['other'], 'letmein1');

        EnrolmentMethods::warnAboutEndings();
        Notification::assertSentTimes(EnrolmentEnding::class, 0);

        $this->travel(8)->days();
        EnrolmentMethods::warnAboutEndings();
        EnrolmentMethods::warnAboutEndings();

        Notification::assertSentToTimes($this->people['other'], EnrolmentEnding::class, 1);
        Notification::assertSentToTimes($this->people['teacher'], EnrolmentEnding::class, 1);
        Notification::assertNotSentTo($this->student, EnrolmentEnding::class);
    }

    public function test_a_cohort_brings_people_in_and_takes_them_out(): void
    {
        $cohort = Cohort::factory()->create();
        $hidden = Cohort::factory()->create(['visible' => false]);
        $people = User::factory()->count(2)->create();
        Cohorts::add($cohort, [...$people->modelKeys(), $this->student->id]);
        $red = Groups::create($this->course, ['name' => 'Red']);

        $this->page()->call('addCohort')->set('cohortId', $hidden->id)->call('save')->assertHasErrors('cohortId');
        $this->page()->call('addCohort')->set(['cohortId' => $cohort->id, 'role' => 'teacher'])->call('save')->assertHasErrors('role');
        $this->page()->call('addCohort')->set(['cohortId' => $cohort->id, 'groupId' => $red->id])->call('save')->assertHasNoErrors();

        $this->assertSame(2, $red->members()->count());
        $this->assertSame('manual', $this->enrolmentOf($this->student)->method);

        Cohorts::remove($cohort, [$people[0]->id]);
        EnrolmentMethods::syncCohorts();
        $this->assertSame('suspended', $this->enrolmentOf($people[0])->status);
        $this->assertTrue($this->enrolmentOf($people[1])->isCurrent());

        Cohorts::add($cohort, [$people[0]->id]);
        EnrolmentMethods::syncCohorts();
        $this->assertTrue($this->enrolmentOf($people[0])->isCurrent());

        Livewire::actingAs($this->people['teacher'])->test(Participants::class, ['course' => $this->course])
            ->call('end', $this->enrolmentOf($people[0])->id)->assertStatus(422);

        $this->page()->call('remove', $this->method('cohort')->id);
        $this->assertSame(0, $this->course->enrolments()->whereNull('ended_at')->where('method', 'cohort')->count());
        $this->assertTrue($this->enrolmentOf($this->student)->isCurrent());
    }

    public function test_keys_and_passwords_are_not_stored_in_plain_text(): void
    {
        $this->page()->call('open', $this->method('guest')->id)->set('password', 'visit-me')->call('save');

        $this->assertStringNotContainsString('visit-me', DB::table('enrolment_methods')->pluck('settings')->join(' '));
        $this->assertStringNotContainsString('visit-me', DB::table('audit_events')->pluck('data')->join(' '));
    }

    public function test_a_course_key_is_asked_for_also_when_people_could_join_without_one(): void
    {
        $this->selfEnrolment(['key' => 'letmein1', 'keyless' => true]);

        $this->actingAs($this->people['other'])->get(route('courses.join', $this->course))
            ->assertSee('Your teacher gives you this.')->assertDontSee('No enrolment key needed.');
        $this->join($this->people['other'])->assertHasErrors(['key' => 'required']);
        $this->join($this->people['other'], 'letmein1')->assertHasNoErrors();
    }

    public function test_the_join_page_tells_people_why_their_enrolment_is_closed(): void
    {
        $this->selfEnrolment(['durationDays' => 30]);
        $this->join($this->people['other'], 'letmein1')->assertHasNoErrors();
        $open = fn () => $this->actingAs($this->people['other']->fresh())->get(route('courses.join', $this->course))->assertOk()->assertDontSee('Enrol me');

        $this->travel(31)->days();
        $open()->assertSee('Your enrolment in this course ended on');

        $this->enrolmentOf($this->people['other'])->update(['ends_at' => null, 'status' => 'suspended']);
        $open()->assertSee('Your enrolment in this course is suspended.');

        $this->enrolmentOf($this->people['other'])->update(['starts_at' => now()->addDay(), 'status' => 'active']);
        $open()->assertSee('Your enrolment in this course starts on');

        // The key does not lengthen the time a teacher gave.
        $this->join($this->people['other']->fresh(), 'letmein1')->assertHasErrors('key');
    }
}
