<?php

namespace Tests\Feature\Review;

use App\Accounts\DataRequests;
use App\Assignments\Submissions;
use App\Audit\Audit;
use App\Grades\GradeBook;
use App\Livewire\Admin\AuditLog;
use App\Livewire\Admin\People\DataRequests as DataRequestList;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Admin\UserList;
use App\Livewire\Assignments\SubmissionList;
use App\Livewire\Courses\Participants;
use App\Livewire\Grades\History;
use App\Livewire\Lesson\Reports as LessonReports;
use App\Livewire\Quizzes\Reports\Grades as QuizGrades;
use App\Livewire\Quizzes\Reports\QuizStatistics;
use App\Livewire\Reports\ActivityCompletionReport;
use App\Livewire\Reports\Logs;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Enrolment;
use App\Models\User;
use App\Notifications\Messages\ContactRequested;
use App\People\Accounts;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Livewire\Livewire;
use PDO;
use PDOException;
use PDOStatement;
use Tests\Feature\Activities\ActivitiesTestCase;

/** What stays behind in logs, failed jobs and backups, and who took what out of the site. */
class V5TracesTest extends ActivitiesTestCase
{
    public function test_an_error_of_postgresql_goes_to_the_log_without_the_row_it_refused(): void
    {
        config(['database.connections.refusing' => ['driver' => 'pgsql', 'host' => 'db', 'port' => 5432, 'database' => 'noodle', 'prefix' => '', 'mask_bindings_in_exception_messages' => true]]);
        $refused = new class extends PDOException
        {
            protected $code = '23505';

            protected $message = "SQLSTATE[23505]: Unique violation: 7 ERROR:  duplicate key value violates unique constraint \"users_email_unique\"\nDETAIL:  Key (email)=(ann@example.com) already exists.\nFailing row contains (7, Ann\n (Connection: x, \$2y\$12\$hash).\nCONTEXT:  unnamed portal parameter \$1 = 'ann@example.com'";
        };
        DB::connection('refusing')->setPdo(new class($refused) extends PDO
        {
            public function __construct(private readonly PDOException $refused) {}

            public function prepare(string $query, array $options = []): PDOStatement|false
            {
                throw $this->refused;
            }
        });

        try {
            DB::connection('refusing')->table('users')->insert(['email' => 'ann@example.com', 'password' => '$2y$12$hash']);
            $this->fail('The query worked.');
        } catch (UniqueConstraintViolationException $e) {
            $this->assertSame(['email'], $e->columns);
        }

        $path = storage_path('logs/'.Str::random().'.log');
        config(['logging.default' => 'test', 'logging.channels.test' => ['driver' => 'single', 'path' => $path]]);
        report($e);
        Log::forgetChannel('test');
        $log = file_get_contents($path);
        unlink($path);

        // The log, and the text of a failed job.
        foreach ([$log, (string) $e] as $text) {
            $this->assertStringContainsString('users_email_unique', $text);
            $this->assertStringContainsString('insert into "users" ("email", "password") values (?, ?)', $text);
            $this->assertStringNotContainsString('ann@example.com', $text);
            $this->assertStringNotContainsString('$2y$12$', $text);
        }
    }

    public function test_every_file_with_data_of_people_is_in_the_log_and_counts_for_one_limit(): void
    {
        $admin = User::factory()->admin()->create();
        $essay = Activity::factory()->for($this->course)->assignment(['offline_worksheet' => true])->create();
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $lesson = $this->activity('lesson');
        $enrolment = Enrolment::where('user_id', $this->student->id)->sole();
        $page = fn (string $component, array $with, ?User $as = null) => Livewire::actingAs($as ?? $this->teacher)->test($component, $with);
        $course = ['course' => $this->course];

        $buttons = [
            'participants.downloaded' => fn () => $page(Participants::class, $course)->set('selected', [$enrolment->id])->call('withSelected', 'csv'),
            'logs.downloaded' => fn () => $page(Logs::class, $course)->call('download', 'csv'),
            'activity_completion.downloaded' => fn () => $page(ActivityCompletionReport::class, $course)->call('download', 'csv'),
            'attempts.downloaded' => fn () => $page(QuizGrades::class, ['activity' => $quiz])->call('downloadTable', 'csv'),
            'quiz_statistics.downloaded' => fn () => $page(QuizStatistics::class, ['activity' => $quiz])->call('downloadTable', 'csv'),
            'lesson_report.downloaded' => fn () => $page(LessonReports::class, ['activity' => $lesson])->call('download'),
            'worksheet.downloaded' => fn () => $page(SubmissionList::class, ['activity' => $essay])->call('downloadWorksheet'),
            'users.downloaded' => fn () => $page(UserList::class, [], $admin)->set('selected', [$this->student->id])->call('download'),
        ];
        $addresses = [
            'course_completion.downloaded' => route('courses.completion.export', $this->course),
            'choice_responses.downloaded' => route('choices.export', $this->activity('choice', ['options' => [['text' => 'Yes']]])),
            'feedback_responses.downloaded' => route('feedback.export', $this->activity('feedback')),
            'database_entries.downloaded' => route('records.export', $this->activity('database')),
            'glossary_entries.downloaded' => route('glossary.export', $this->activity('glossary')),
        ];
        $logged = fn () => AuditEvent::where('name', 'like', '%.downloaded')->orderBy('id')->pluck('name')->all();

        array_map(fn (callable $click) => $click()->assertFileDownloaded(), $buttons);
        array_map(fn (string $address) => $this->actingAs($this->teacher)->get($address)->assertOk(), $addresses);
        $this->assertSame([...array_keys($buttons), ...array_keys($addresses)], $logged());
        $this->assertSame([$this->teacher->id, $admin->id], AuditEvent::where('name', 'like', '%.downloaded')->distinct()->orderBy('user_id')->pluck('user_id')->all());

        // Pages and buttons share one count. Too many files is a message on the page, and no file.
        $this->travel(2)->minutes();
        RateLimiter::for('download', fn () => Limit::perMinute(2)->by((string) auth()->id()));
        $this->actingAs($this->teacher)->get(route('grades.export', $this->course))->assertOk();
        $this->get($addresses['course_completion.downloaded'])->assertOk();
        $before = $logged();

        foreach (Arr::except($buttons, 'users.downloaded') as $click) {
            $click()->assertOk()->assertNoFileDownloaded()
                ->assertDispatched('toast-show', fn (string $event, array $toast) => str_contains($toast['slots']['text'], 'Wait a minute, then try again.'));
        }

        $this->get($addresses['choice_responses.downloaded'])->assertTooManyRequests()->assertSee('Wait a minute, then try again.');
        $this->assertSame($before, $logged());
        $buttons['users.downloaded']()->assertFileDownloaded(); // somebody else has a count of their own
    }

    public function test_a_log_in_without_an_account_is_in_the_log_about_nobody(): void
    {
        $this->withServerVariables(['REMOTE_ADDR' => '10.1.2.3'])->post('/login', ['email' => 'My-own-password-2', 'password' => 'Typed-wrong-1']);

        $event = AuditEvent::sole();
        $this->assertSame(['user.login_failed', null, null, null, '10.1.2.3'], [$event->name, $event->user_id, $event->subject_id, $event->data, $event->ip_address]);
        $this->assertDoesNotMatchRegularExpression('/own-password|Typed/i', $event->toJson());
    }

    public function test_the_log_of_a_person_has_the_failed_log_ins_on_their_account(): void
    {
        $this->student->update(['name' => 'Ana Reef']);
        $this->post('/login', ['email' => $this->student->email, 'password' => 'wrong']);
        $this->post('/login', ['email' => $this->teacher->email, 'password' => 'wrong']);
        $this->actingAs($this->student);
        Audit::log('course.viewed', $this->course, $this->course);

        $events = Livewire::actingAs(User::factory()->admin()->create())->test(AuditLog::class)->set('person', 'reef')->viewData('events');
        $this->assertSame(['course.viewed', 'user.login_failed'], $events->pluck('name')->sort()->values()->all());
        $this->assertSame([$this->student->id], $events->where('name', 'user.login_failed')->pluck('subject_id')->all());
    }

    public function test_the_text_of_feedback_does_not_go_to_the_log(): void
    {
        $item = Activity::factory()->for($this->course)->assignment()->create()->gradeItem;
        $this->actingAs($this->teacher);
        GradeBook::record($item, $this->student, 40, 'Talk to your doctor', $this->teacher);
        GradeBook::record($item, $this->student, 45, null, $this->teacher);

        $this->assertStringNotContainsString('doctor', AuditEvent::all()->toJson());
        $rows = Livewire::test(History::class, ['course' => $this->course])->assertSeeInOrder(['40.00', '45.00', '40.00', 'Feedback changed']);
        $this->assertSame(1, substr_count($rows->html(), 'Feedback changed'));
    }

    public function test_the_text_of_feedback_on_a_held_mark_does_not_go_to_the_log(): void
    {
        $activity = Activity::factory()->for($this->course)->assignment()->create();
        $activity->assignment->update(['workflow' => true]);
        $this->actingAs($this->teacher);
        $work = Submissions::currentOrNew($activity->fresh(), $this->student);
        Submissions::mark($work, $this->teacher, 40, 'Talk to your doctor');

        $this->assertSame('Talk to your doctor', $work->fresh()->held_feedback);
        $event = AuditEvent::where('name', 'submission.marked')->sole();
        $this->assertStringNotContainsString('doctor', $event->toJson());
        $this->assertStringContainsString('feedback_changed', $event->toJson());
    }

    public function test_failed_jobs_about_an_erased_person_go_with_them(): void
    {
        $this->student->update(['email' => 'ann@example.com']);
        $other = $this->member();
        $payload = fn (User $to, User $about) => json_encode(['data' => ['command' => serialize(new SendQueuedNotifications($to, new ContactRequested($about), ['mail']))]]);

        foreach ([
            'to them' => [$payload($this->student, $other), ''],
            'about them' => [$payload($other, $this->student), ''],
            'on a line of its own' => [json_encode(['data' => ['command' => "Write to\nann@example.com"]]), ''],
            'their address' => ['{}', 'No such mailbox: <Ann@example.com>.'],
            'somebody else' => [$payload($other, $this->teacher), 'No such mailbox: joann@example.com, ann@example.com.au'],
            'no job' => ['not json', ''],
        ] as $uuid => [$job, $error]) {
            DB::table('failed_jobs')->insert(['uuid' => $uuid, 'connection' => 'database', 'queue' => 'default', 'payload' => $job, 'exception' => $error]);
        }

        Accounts::erase($this->student->fresh());
        $this->assertSame(['somebody else', 'no job'], DB::table('failed_jobs')->orderBy('id')->pluck('uuid')->all());
    }

    public function test_whoever_erases_a_person_reads_that_backups_still_hold_them(): void
    {
        $admin = User::factory()->admin()->create();
        $note = ['Course backups and site backups made before this', route('admin.backups')];
        $this->actingAs($admin);

        Livewire::test(UserList::class)->assertSee($note);
        Livewire::test(UserEdit::class, ['user' => $this->student])->assertSee($note);
        Livewire::test(DataRequestList::class)->assertDontSee($note);
        DataRequests::open($this->student, 'erase', $admin, null);
        Livewire::test(DataRequestList::class)->assertSee($note);
        $this->get(route('admin.backups'))->assertOk();
    }
}
