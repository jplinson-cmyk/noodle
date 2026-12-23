<?php

namespace Tests\Feature\Review;

use App\Accounts\Cohorts;
use App\Accounts\PeopleImport;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Livewire\Admin\People\Administrators;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Courses\Participants;
use App\Livewire\People\EnrolmentOptions;
use App\Livewire\Settings\Profile;
use App\Models\Cohort;
use App\Models\Course;
use App\Models\EnrolmentMethod;
use App\Models\User;
use App\People\EnrolmentMethods;
use App\Settings\Settings;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

/** Ways to get power, or take it from others, that nobody gave you. */
class V2PowerTest extends AccessTestCase
{
    private const NEW_TEACHER = 'new.teacher@example.com';

    protected function setUp(): void
    {
        parent::setUp();
        Notification::fake();
    }

    public function test_a_typed_but_unconfirmed_address_earns_no_site_role(): void
    {
        $thief = $this->takesTheAddressOfTheNewTeacher($this->people['other']);
        $admin = $this->people['admin'];

        Livewire::actingAs($admin)->test(Administrators::class)->set('email', self::NEW_TEACHER)->set('role', 'admin')->call('add')->assertHasErrors('account');
        Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $thief->fresh()])->set('role', 'manager')->call('changeRole')->assertHasErrors('account');
        $this->assertSame(SiteRole::Member, $thief->fresh()->site_role);

        // Taking a role away always works, and so does giving one once the address is confirmed.
        $thief->fresh()->markEmailAsVerified();
        Livewire::actingAs($admin)->test(Administrators::class)->set('email', self::NEW_TEACHER)->set('role', 'manager')->call('add')->assertHasNoErrors();
        $this->assertSame(SiteRole::Manager, $thief->fresh()->site_role);
        $thief->fresh()->forceFill(['email_verified_at' => null])->save();
        Livewire::actingAs($admin)->test(Administrators::class)->call('remove', $thief->id)->assertHasNoErrors();
        $this->assertSame(SiteRole::Member, $thief->fresh()->site_role);
    }

    public function test_a_typed_but_unconfirmed_address_earns_no_course_role(): void
    {
        $thief = $this->takesTheAddressOfTheNewTeacher($this->people['other']);
        $page = fn () => Livewire::actingAs($this->people['manager'])->test(Participants::class, ['course' => $this->course]);

        $page()->set('emails', self::NEW_TEACHER)->set('role', 'teacher')->call('add')->assertSet('result.unknown', [self::NEW_TEACHER]);
        $this->assertNull($thief->fresh()->enrolledRole($this->course));
        $page()->set('person', self::NEW_TEACHER)->assertViewHas('people', fn ($people) => $people->isEmpty())->call('pick', $thief->id)->assertNotFound();
        $this->assertNull($thief->fresh()->enrolledRole($this->course));

        // Somebody who was invited has never signed in, so nobody else can be behind the address.
        $invited = User::factory()->unverified()->create();
        $page()->set('emails', $invited->email)->set('role', 'teacher')->call('add')->assertSet('result.added', [$invited->email]);
    }

    public function test_a_student_with_an_unconfirmed_address_is_not_made_a_teacher(): void
    {
        $this->takesTheAddressOfTheNewTeacher($this->student);
        $enrolment = $this->enrolmentOf($this->student);

        Livewire::actingAs($this->people['manager'])->test(Participants::class, ['course' => $this->course])
            ->call('changeRole', $enrolment->id, 'teacher')->assertForbidden();

        $this->assertSame(CourseRole::Student, $enrolment->fresh()->role);
    }

    public function test_a_file_of_people_gives_an_unconfirmed_address_no_role_and_no_cohort(): void
    {
        $thief = $this->takesTheAddressOfTheNewTeacher($this->people['other']);
        $cohort = Cohort::factory()->create(['name' => 'Teachers']);
        $this->actingAs($this->people['admin']);

        foreach (["email,role\n".self::NEW_TEACHER.",manager\n", "email,cohort\n".self::NEW_TEACHER.",Teachers\n"] as $csv) {
            file_put_contents($path = tempnam(sys_get_temp_dir(), 'csv'), $csv);
            $row = (new PeopleImport($path, ',', 'both', $this->people['admin'], SiteRole::Member, null))->run(0, 10)[0];
            unlink($path);
            $this->assertSame('error', $row['action']);
        }

        // Not by hand either: a cohort can lead to a teacher role in every course that follows it.
        $this->assertSame(0, Cohorts::add($cohort, [$thief->id]));
        $this->assertSame(SiteRole::Member, $thief->fresh()->site_role);
        $this->assertSame(0, $cohort->members()->count());
    }

    public function test_a_backup_gives_an_unconfirmed_address_none_of_its_roles(): void
    {
        $old = Course::factory()->create();
        $teacher = User::factory()->enrolledIn($old, CourseRole::Teacher)->create(['email' => self::NEW_TEACHER]);
        Writer::write($old, $path = tempnam(sys_get_temp_dir(), 'zip'), people: true, files: false);
        $teacher->update(['email' => 'away@example.com']);
        $thief = $this->takesTheAddressOfTheNewTeacher($this->people['other']);

        $archive = Archive::open($path);
        [$copy] = Restorer::restore($archive, $this->people['admin'], ['title' => 'Copy', 'code' => 'COPY-1', 'category_id' => $old->category_id], true);
        $archive->close();
        unlink($path);

        $this->assertNull($thief->fresh()->enrolledRole($copy));
    }

    public function test_a_teacher_cannot_lock_the_other_teachers_out_through_their_enrolment_method(): void
    {
        $mate = $this->person(CourseRole::Teacher);
        $self = $this->method('self');
        // This teacher came in with the key, and a manager made them a teacher later.
        $this->enrolmentOf($this->people['teacher'])->update(['method' => 'self']);
        $self->update(['enabled' => true]);

        $this->methods()->call('flip', $this->method('manual')->id)->assertForbidden();
        $this->assertSame(CourseRole::Teacher, $mate->fresh()->roleIn($this->course));

        $this->enrolmentOf($mate)->update(['method' => 'self']);
        $this->enrolmentOf($this->people['teacher'])->update(['method' => 'manual']);
        $this->methods()->call('flip', $self->id)->assertForbidden();
        $this->methods()->call('open', $self->id)->set('enabled', false)->call('save')->assertForbidden();
        $this->assertSame(CourseRole::Teacher, $mate->fresh()->roleIn($this->course));

        // The rest of that method is still theirs, and a manager may do it all.
        $this->methods()->call('open', $self->id)->set(['allowNew' => true, 'key' => 'letmein1'])->call('save')->assertHasNoErrors();
        $this->methods('manager')->call('flip', $self->id)->assertHasNoErrors();
        $this->assertNull($mate->fresh()->roleIn($this->course));

        // Nor does switching self enrolment on in the course settings bring that teacher back.
        $this->actingAs($this->people['teacher']);
        $this->course->refresh()->update(['self_enrolment' => false]);
        $this->course->update(['self_enrolment' => true]);
        $this->assertNull($mate->fresh()->roleIn($this->course));
    }

    public function test_a_teacher_cannot_switch_change_or_delete_a_cohort_of_teachers(): void
    {
        [$cohort, $other] = Cohort::factory()->count(2)->create();
        [$mate, $late] = User::factory()->count(2)->create();
        Cohorts::add($cohort, [$mate->id]);
        $method = EnrolmentMethods::addCohort($this->course, 'Staff', ['cohort_id' => $cohort->id, 'role' => 'teacher', 'group_id' => null]);
        $role = fn (User $user) => $user->fresh()->roleIn($this->course);
        $this->assertSame(CourseRole::Teacher, $role($mate));

        $this->methods()->call('remove', $method->id)->assertForbidden();
        $this->methods()->call('flip', $method->id)->assertForbidden();
        $this->methods()->call('open', $method->id)->set(['cohortId' => $other->id, 'role' => 'student'])->call('save')->assertForbidden();
        $this->assertSame(CourseRole::Teacher, $role($mate));

        // A manager switched it off to take these teachers out: a teacher who stayed cannot bring them back, or add new ones.
        $this->methods('manager')->call('flip', $method->id)->assertHasNoErrors();
        Cohorts::add($cohort, [$late->id]);
        $this->methods()->call('flip', $method->id)->assertForbidden();
        $this->assertNull($role($mate));
        $this->assertNull($role($late));

        $this->methods()->assertDontSeeHtml("flip({$method->id})")->assertDontSeeHtml("remove({$method->id})")->assertSeeHtml('flip('.$this->method('guest')->id.')');
        $this->methods('manager')->assertSeeHtml("remove({$method->id})")->call('remove', $method->id)->assertHasNoErrors();
        $this->assertModelMissing($method);
    }

    public function test_an_emailed_reset_does_not_accept_the_password_that_has_to_go(): void
    {
        $this->student->forceFill(['must_change_password' => true])->save();
        $reset = fn (string $password) => $this->post(route('password.update'), [
            'token' => Password::createToken($this->student), 'email' => $this->student->email,
            'password' => $password, 'password_confirmation' => $password,
        ]);

        $reset('password')->assertSessionHasErrors('password');
        $this->assertTrue($this->student->fresh()->must_change_password);

        $reset('A-new-one-77')->assertSessionHasNoErrors();
        $this->assertFalse($this->student->fresh()->must_change_password);

        // Nobody asked for a new one now, so remembering the old one after all is fine.
        $reset('A-new-one-77')->assertSessionHasNoErrors();
    }

    public function test_two_step_codes_follow_the_same_limit_as_passwords(): void
    {
        Settings::set('lockout_attempts', 3);
        Settings::set('lockout_minutes', 30);
        $this->student->forceFill([
            'two_factor_secret' => encrypt('JBSWY3DPEHPK3PXP'), 'two_factor_recovery_codes' => encrypt(json_encode(['recovery-one'])), 'two_factor_confirmed_at' => now(),
        ])->save();
        $signIn = fn () => $this->post(route('login.store'), ['email' => $this->student->email, 'password' => 'password'])->assertRedirect(route('two-factor.login'));
        $try = fn (array $input) => $this->post(route('two-factor.login.store'), $input);

        foreach (range(1, 3) as $n) {
            $signIn();
            $try(['code' => '000000'])->assertSessionHasErrors('code');
        }

        $this->travel(29)->minutes();
        $try(['recovery_code' => 'recovery-one'])->assertTooManyRequests();
        $this->assertGuest();

        $this->travel(2)->minutes();
        $signIn();
        $try(['recovery_code' => 'recovery-one'])->assertSessionHasNoErrors();
        $this->assertAuthenticatedAs($this->student);
    }

    public function test_one_visitor_cannot_fill_the_site_with_accounts(): void
    {
        Settings::set('registration_open', true);
        $before = User::count();
        $register = function (int $n) {
            auth()->logout();

            return $this->post(route('register.store'), [
                'name' => 'Stranger', 'email' => "stranger{$n}@example.com", 'password' => 'Long-enough-77', 'password_confirmation' => 'Long-enough-77',
            ]);
        };

        foreach (range(1, 60) as $n) {
            $register($n)->assertSessionHasNoErrors();
        }

        $register(61)->assertSessionHasErrors('email');
        $this->assertSame($before + 60, User::count());

        $this->travel(61)->minutes();
        $register(61)->assertSessionHasNoErrors();
    }

    /** Signs in and puts an address that is not theirs on the account. */
    private function takesTheAddressOfTheNewTeacher(User $person): User
    {
        $this->post(route('login.store'), ['email' => $person->email, 'password' => 'password'])->assertRedirect();
        Livewire::actingAs($person->fresh())->test(Profile::class)
            ->set(['name' => 'New Teacher', 'email' => self::NEW_TEACHER, 'current_password' => 'password'])
            ->call('updateProfileInformation')->assertHasNoErrors();
        auth()->logout();

        return $person->refresh();
    }

    private function methods(string $as = 'teacher'): Testable
    {
        return Livewire::actingAs($this->people[$as]->fresh())->test(EnrolmentOptions::class, ['course' => $this->course->fresh()]);
    }

    private function method(string $type): EnrolmentMethod
    {
        return EnrolmentMethods::all($this->course)->firstWhere('type', $type);
    }
}
