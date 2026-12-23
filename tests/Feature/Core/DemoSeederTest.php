<?php

namespace Tests\Feature\Core;

use App\Enums\AttemptStatus;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\File as StoredFile;
use App\Models\Grade;
use App\Models\Post;
use App\Models\QuizAttempt;
use App\Models\Submission;
use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Database\Seeders\DemoSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Tests\TestCase;

class DemoSeederTest extends TestCase
{
    use RefreshDatabase;

    private string $storage;

    protected function setUp(): void
    {
        parent::setUp();

        // Its own storage folder, so a test run never replaces the real list of demo accounts.
        $this->storage = sys_get_temp_dir().'/noodle-demo-'.uniqid();
        File::makeDirectory($this->storage.'/app', recursive: true);
        $this->app->useStoragePath($this->storage);
        Storage::fake('local');
        Notification::fake();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->storage);

        parent::tearDown();
    }

    public function test_it_builds_two_courses_with_every_activity_type_and_work_in_each_state(): void
    {
        $this->seed(DatabaseSeeder::class);

        $this->assertSame(1, User::where('site_role', 'admin')->count());
        $this->assertCount(2, $courses = Course::all());

        foreach ($courses as $course) {
            $this->assertSame([], array_values(array_diff(['page', 'link', 'file', 'assignment', 'quiz', 'forum'], $course->activities->pluck('type')->all())));
            $this->assertSame(['assistant' => 1, 'student' => 5, 'teacher' => 1], $course->enrolments->countBy(fn ($e) => $e->role->value)->sortKeys()->all());
            $this->assertSame($course->code === 'WRI-101' ? 5 : 4, $course->gradeItems()->count()); // the workshop in one has two, the other has a team poster
        }

        foreach (SubmissionStatus::cases() as $status) {
            $this->assertTrue(Submission::where('status', $status)->exists(), $status->value);
        }

        foreach (AttemptStatus::cases() as $status) {
            $this->assertTrue(QuizAttempt::where('status', $status)->exists(), $status->value);
        }

        $this->assertSame(9, Post::count());
        $this->assertSame(1, Submission::get()->filter->isLate()->count());
        $this->assertSame(0, Submission::where('submitted_at', '>', now())->count());
        StoredFile::all()->each(fn (StoredFile $file) => Storage::disk($file->disk)->assertExists($file->path));
        $this->assertSame(['72.00', '9.00'], Grade::whereRelation('user', 'email', 'student1@noodle.test')->limit(2)->pluck('points')->all());
        $this->assertEqualsWithDelta(
            ['percent' => 78.0, 'marked_share' => 60.0],
            GradeBook::total($courses->first(), User::firstWhere('email', 'student1@noodle.test'), true),
            0.001,
        );
        $this->assertGreaterThanOrEqual(12, Activity::openTo(User::firstWhere('email', 'student5@noodle.test'))->count());
        Notification::assertNothingSent();
        // Work that goes through the real services is logged like anyone's.
        $this->assertSame([], AuditEvent::whereNotIn('name', ['grade.changed', 'submission.submitted', 'workshop.allocated', 'workshop.phase_changed'])->pluck('name')->all());
    }

    public function test_a_student_can_open_the_demo_resources(): void
    {
        $this->seed(DatabaseSeeder::class);
        $this->actingAs(User::firstWhere('email', 'student5@noodle.test'));
        $open = fn (string $type) => $this->get(route('activities.show', Activity::firstWhere('type', $type)))->assertOk();

        $open('folder')->assertSee('moon-record.txt')->assertSee('Planets');
        $open('book')->assertSee('Finding your way');
        $open('choice')->assertSee('Wednesday')->assertSee('Save my choice');
        $this->get(route('courses.show', Course::firstWhere('code', 'AST-101')))->assertOk()->assertSee('No telescope needed.');
    }

    public function test_passwords_are_random_and_only_in_the_file(): void
    {
        Artisan::call('db:seed', ['--class' => DemoSeeder::class]);
        $printed = Artisan::output();
        $lines = array_slice(File::lines($this->storage.'/app/demo-accounts.txt')->filter()->values()->all(), 1);

        $this->assertCount(User::count(), $lines);
        $passwords = [];

        foreach ($lines as $line) {
            [$email, $password] = array_slice(preg_split('/\s+/', $line), -2);
            $user = User::firstWhere('email', $email);

            $this->assertTrue(Hash::check($password, $user->password));
            $this->assertTrue($user->hasVerifiedEmail());
            $this->assertSame(16, strlen($password));
            $this->assertStringNotContainsString($password, $printed);
            $passwords[] = $password;
        }

        $this->assertCount(count($lines), array_unique($passwords));
    }

    public function test_it_refuses_to_run_in_production(): void
    {
        $this->app['env'] = 'production';

        try {
            $this->app->make(DatabaseSeeder::class)->setContainer($this->app)->run();
            $this->fail('It ran in production.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('live site', $e->getMessage());
        } finally {
            $this->app['env'] = 'testing';
        }

        $this->assertSame(0, User::count());
        $this->assertFileDoesNotExist($this->storage.'/app/demo-accounts.txt');
    }

    public function test_a_second_run_changes_nothing(): void
    {
        $this->seed(DemoSeeder::class);
        $accounts = File::get($this->storage.'/app/demo-accounts.txt');

        try {
            $this->seed(DemoSeeder::class);
            $this->fail('It ran twice.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('already here', $e->getMessage());
        }

        $this->assertSame(2, Course::count());
        $this->assertSame($accounts, File::get($this->storage.'/app/demo-accounts.txt'));
    }
}
