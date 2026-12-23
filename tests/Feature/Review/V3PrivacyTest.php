<?php

namespace Tests\Feature\Review;

use App\Accounts\NewAccount;
use App\Audit\Audit;
use App\Backups\Backups;
use App\Backups\SiteBackup;
use App\Enums\SiteRole;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Settings\Security;
use App\Lti\OAuth1;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Backup;
use App\Models\DataRequest;
use App\Models\Submission;
use App\Models\User;
use App\Modules\AdminCourses\ScheduledTasks;
use App\Notifications\Messages\ContactRequested;
use App\Notifications\People\CourseNote;
use App\Notifications\People\EnrolmentEnding;
use App\People\Accounts;
use App\Settings\Settings;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use RuntimeException;
use Tests\Feature\Activities\ActivitiesTestCase;
use TypeError;

/** What the logs keep, what stays behind of an erased person, and how much one person may ask of the server. */
class V3PrivacyTest extends ActivitiesTestCase
{
    /** @return list<string> */
    private function logged(User $person): array
    {
        return AuditEvent::where('subject_type', 'user')->where('subject_id', $person->id)->orderBy('id')->pluck('name')->all();
    }

    public function test_failed_sign_ins_are_in_the_log_with_their_address_and_never_with_what_was_typed(): void
    {
        $this->student->forceFill(['two_factor_secret' => encrypt('JBSWY3DPEHPK3PXP'), 'two_factor_recovery_codes' => encrypt('[]'), 'two_factor_confirmed_at' => now()])->save();
        $from = $this->withServerVariables(['REMOTE_ADDR' => '10.1.2.3']);

        $from->post('/login', ['email' => $this->student->email, 'password' => 'Typed-wrong-1']);
        $from->post('/login', ['email' => 'My-own-password-2', 'password' => 'x']); // no such person: the field may hold a password
        $this->assertSame(['user.login_failed'], $this->logged($this->student));

        $from->post('/login', ['email' => $this->student->email, 'password' => 'password']);
        $from->post('/two-factor-challenge', ['code' => '000000']);
        $this->assertGuest();
        $this->assertSame(['user.login_failed', 'user.two_step_failed'], $this->logged($this->student));

        $this->assertSame(['10.1.2.3'], AuditEvent::pluck('ip_address')->unique()->all());
        $this->assertStringNotContainsString('Typed-wrong-1', AuditEvent::all()->toJson());
        $this->assertStringNotContainsStringIgnoringCase('My-own-password-2', AuditEvent::all()->toJson());

        // Like sign-ins, they go when the site stops keeping them.
        $this->travel(Settings::get('audit_retention_days') + 1)->days();
        $this->artisan('model:prune', ['--model' => [AuditEvent::class]]);
        $this->assertSame([], $this->logged($this->student));
    }

    public function test_a_new_password_or_address_is_in_the_log_without_its_value(): void
    {
        Livewire::actingAs($this->student)->test(Security::class)
            ->set('current_password', 'password')->set('password', 'Brand-new-77!')->set('password_confirmation', 'Brand-new-77!')
            ->call('updatePassword')->assertHasNoErrors();
        $this->assertSame(['user.password_changed'], $this->logged($this->student));
        $this->assertSame($this->student->id, AuditEvent::where('name', 'user.password_changed')->sole()->user_id);

        $admin = User::factory()->admin()->create();
        Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $this->student->fresh()])
            ->set('email', 'moved@example.com')->call('save')->assertHasNoErrors();
        $this->assertSame($admin->id, AuditEvent::where('name', 'user.email_changed')->sole()->user_id);

        auth()->logout();
        $token = Password::createToken($this->teacher);
        $this->post('/reset-password', ['token' => $token, 'email' => $this->teacher->email, 'password' => 'Brand-new-88!', 'password_confirmation' => 'Brand-new-88!'])->assertSessionHasNoErrors();
        $this->assertSame(['user.password_reset'], $this->logged($this->teacher));

        $log = AuditEvent::all()->toJson();
        $this->assertStringNotContainsString('Brand-new', $log);
        $this->assertStringNotContainsString('moved@example.com', $log);
    }

    public function test_an_error_does_not_take_typed_text_or_passwords_to_the_log(): void
    {
        try {
            DB::table('no_such_table')->where('note', 'My private words')->get();
            $this->fail('The query worked.');
        } catch (QueryException $e) {
            $this->assertStringContainsString('no_such_table', $e->getMessage());
            $this->assertStringNotContainsString('My private words', $e->getMessage());
        }

        // PHP writes the first 15 letters of every text given to a function into the error, unless it is marked.
        ini_set('zend.exception_ignore_args', '0');
        User::saving(fn () => throw new RuntimeException('The disk is full.'));

        foreach ([
            fn () => NewAccount::create('Ann', 'ann@example.com', SiteRole::Member, 'Hunter2-pass'),
            fn () => Accounts::acceptInvitation($this->student, 'Hunter2-pass'),
            fn () => OAuth1::signature('POST', 'https://tool.example', ['a' => []], 'Hunter2-pass'),
            fn () => OAuth1::signed('POST', 'https://tool.example', ['a' => []], 'key', 'Hunter2-pass'),
        ] as $number => $fails) {
            try {
                $fails();
                $this->fail("Number {$number} worked.");
            } catch (RuntimeException|TypeError $e) {
                $this->assertStringNotContainsString('Hunter2', $e->getTraceAsString(), "Number {$number}");
            }
        }
    }

    public function test_no_name_or_address_stays_behind_after_an_account_is_erased(): void
    {
        $this->student->update(['name' => 'Ana Reef']);
        $other = $this->member();
        $enrolment = tap($this->student->enrolments()->sole())->update(['ends_at' => now()->addDay()]);
        $this->withServerVariables(['REMOTE_ADDR' => '10.1.2.3']);

        foreach ([$this->student, $other] as $person) {
            $this->post('/login', ['email' => $person->email, 'password' => 'wrong']);
            $this->post('/login', ['email' => $person->email, 'password' => 'password'])->assertSessionHasNoErrors();
            $this->post('/logout');
        }

        $this->teacher->notify(new ContactRequested($this->student));
        $this->teacher->notify(new CourseNote($this->course, $this->student, 'Hello'));
        $this->teacher->notify(new EnrolmentEnding($enrolment->fresh()));
        $this->teacher->notify(new CourseNote($this->course, $other, 'Stays'));
        $this->assertSame(4, $this->teacher->notifications()->count());

        Accounts::erase($this->student->fresh());

        $this->assertSame(['Stays'], $this->teacher->notifications()->get()->pluck('data.body')->all());
        $addresses = fn (User $of) => AuditEvent::whereIn('name', AuditEvent::SIGN_INS)->where('subject_id', $of->id)->pluck('ip_address')->all();
        $this->assertSame([null, null], $addresses($this->student));
        $this->assertSame(['10.1.2.3', '10.1.2.3'], $addresses($other));
    }

    public function test_taking_personal_data_out_of_the_site_is_in_the_log(): void
    {
        Storage::fake('local');
        $admin = User::factory()->admin()->create();
        $essay = Activity::factory()->for($this->course)->assignment()->create();
        Submission::factory()->submitted()->for($essay)->for($this->student)->create();
        Storage::disk('local')->put('exports/a.zip', 'x');
        $copy = DataRequest::create(['user_id' => $this->student->id, 'type' => 'export', 'requested_by' => $this->student->id, 'status' => 'complete', 'path' => 'exports/a.zip', 'completed_at' => now()]);

        $this->actingAs($this->teacher)->get(route('grades.export', $this->course))->assertOk();
        $this->get(route('assignments.download', $essay))->assertOk();
        $this->actingAs($this->student)->get(route('account.data.download', $copy))->assertOk();
        $this->actingAs($admin)->get(route('admin.audit.export'))->assertOk();
        // Refused, so nothing left the site.
        $this->actingAs($this->student)->get(route('grades.export', $this->course))->assertForbidden();

        $this->assertSame([
            ['grades.downloaded', $this->teacher->id], ['submissions.downloaded', $this->teacher->id],
            ['data_request.downloaded', $this->student->id], ['logs.downloaded', $admin->id],
        ], AuditEvent::where('name', 'like', '%.downloaded')->orderBy('id')->get()->map(fn (AuditEvent $event) => [$event->name, $event->user_id])->all());
    }

    public function test_one_person_cannot_ask_for_large_files_without_end(): void
    {
        $other = $this->member();

        for ($n = 1; $n <= 30; $n++) {
            $this->actingAs($this->student)->get(route('user.files.download'))->assertOk();
        }

        $this->get(route('user.files.download'))->assertTooManyRequests();
        $this->get(route('dashboard'))->assertOk();
        $this->post(route('markdown.preview'), ['text' => 'a'])->assertOk();
        $this->actingAs($other)->get(route('user.files.download'))->assertOk();

        foreach (['folders.download', 'assignments.download', 'grades.export', 'admin.audit.export'] as $name) {
            $this->assertContains('throttle:download', app('router')->getRoutes()->getByName($name)->gatherMiddleware(), $name);
        }
    }

    public function test_looking_at_a_course_does_not_make_a_new_backup_every_night(): void
    {
        Queue::fake();
        Settings::set('backup_auto', true);
        Backups::nightly();
        $made = Backup::count();
        $this->travel(1)->days();

        foreach (['course.viewed', 'activity.viewed', 'grades.downloaded', 'backup.downloaded'] as $name) {
            Audit::log($name, $this->course, $this->course);
        }
        Backups::nightly();
        $this->assertSame($made, Backup::count());

        Audit::log('course.updated', $this->course, $this->course);
        Backups::nightly();
        $this->assertSame($made + 1, Backup::count());
    }

    public function test_jobs_that_failed_long_ago_are_deleted_with_the_names_in_them(): void
    {
        foreach (['old' => 31, 'new' => 29] as $uuid => $days) {
            DB::table('failed_jobs')->insert(['uuid' => $uuid, 'connection' => 'database', 'queue' => 'default', 'payload' => '{}', 'exception' => 'No such mailbox: ann@example.com', 'failed_at' => now()->subDays($days)]);
        }

        $command = ScheduledTasks::all()['old-failed-jobs']->command;
        $this->artisan(trim(str($command)->after('artisan')->trim('\'" ')->value()))->assertSuccessful();

        $this->assertSame(['new'], DB::table('failed_jobs')->pluck('uuid')->all());
    }

    public function test_the_backup_of_the_site_holds_nobodys_open_session(): void
    {
        $root = sys_get_temp_dir().'/noodle-v3-'.uniqid();
        File::ensureDirectoryExists("{$root}/site/dev");
        File::put("{$root}/site/dev/how-to-restore.txt", 'x');
        $this->app->setBasePath("{$root}/site");
        config(['app.backup_folder' => "{$root}/kept"]);
        Process::fake(function ($process) {
            File::put($process->command[array_search('-f', $process->command, true) + 1], 'dump');

            return Process::result();
        });

        try {
            SiteBackup::make();
        } finally {
            File::deleteDirectory($root);
        }

        Process::assertRan(fn ($process) => in_array('--exclude-table-data=sessions', $process->command, true)
            && in_array('--exclude-table-data=password_reset_tokens', $process->command, true));
    }
}
