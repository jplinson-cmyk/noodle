<?php

namespace Tests\Feature\AdminCourses;

use App\Livewire\Admin\Server\OutgoingMail;
use App\Livewire\Admin\Server\TaskList;
use App\Models\Course;
use App\Models\ScheduledRun;
use App\Models\User;
use App\Modules\AdminCourses\RunTask;
use App\Modules\AdminCourses\ScheduledTasks;
use App\Settings\Settings;
use Illuminate\Console\Events\ScheduledTaskFailed;
use Illuminate\Console\Events\ScheduledTaskStarting;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Livewire\Livewire;
use RuntimeException;
use Tests\TestCase;

class ServerTest extends TestCase
{
    use RefreshDatabase;

    public function test_maintenance_mode_closes_the_site_to_everyone_but_administrators(): void
    {
        $admin = User::factory()->admin()->create();
        $student = User::factory()->enrolledIn(Course::factory()->create(['is_published' => true]))->create();
        $this->actingAs($student)->get(route('dashboard'))->assertOk();

        Settings::set('maintenance_mode', true);
        Settings::set('maintenance_message', 'Back at **noon**. <script>alert(1)</script>');

        foreach ([route('dashboard'), route('home'), route('courses.index')] as $url) {
            $this->actingAs($student)->get($url)->assertStatus(503)
                ->assertSee('<strong>noon</strong>', false)->assertDontSee('<script>alert(1)', false)->assertSee('Log out');
        }

        $this->actingAs(User::factory()->manager()->create())->get(route('dashboard'))->assertStatus(503);
        $this->actingAs($student)->getJson(route('dashboard'))->assertStatus(503);
        $this->actingAs($admin)->get(route('dashboard'))->assertOk();
        $this->actingAs($admin)->get(route('admin.courses'))->assertOk();

        auth()->logout();
        $this->get(route('home'))->assertStatus(503)->assertSee(route('login'), false);
        $this->get(route('login'))->assertOk();
        $this->post(route('login.store'), ['email' => $admin->email, 'password' => 'password']);
        $this->assertAuthenticatedAs($admin);
        $this->actingAs($student)->post(route('logout'))->assertRedirect();
    }

    public function test_an_announced_start_warns_first_and_closes_later(): void
    {
        $student = User::factory()->create();
        Settings::set('maintenance_announce_at', now()->addHour()->toIso8601String());
        $this->assertStringNotContainsString('Maintenance', (string) $this->view('livewire.admin.server.notice'), 'The mode is off, so the site will not close.');
        Settings::set('maintenance_mode', true);

        $this->actingAs($student)->get(route('dashboard'))->assertOk();
        $this->assertStringContainsString('Maintenance is planned for', (string) $this->view('livewire.admin.server.notice'));

        $this->travel(2)->hours();
        $this->get(route('dashboard'))->assertStatus(503);
        $this->assertStringNotContainsString('Maintenance', (string) $this->view('livewire.admin.server.notice'));
        $this->actingAs(User::factory()->admin()->create());
        $this->assertStringContainsString('Maintenance mode is on', (string) $this->view('livewire.admin.server.notice'));
    }

    public function test_the_test_email_goes_to_the_administrator_with_the_sender_from_the_settings(): void
    {
        config(['mail.from.address' => 'site@example.com', 'mail.mailers.smtp.password' => 'top-secret-1']);
        Settings::set('mail_from_name', 'Oak School');
        Settings::set('mail_reply_to', 'office@example.com');
        $admin = User::factory()->admin()->create();

        $page = Livewire::actingAs($admin)->test(OutgoingMail::class)->assertDontSee('top-secret-1')
            ->call('sendTest')->assertSee('Sent to');

        $message = Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
        $this->assertSame($admin->email, $message->getTo()[0]->getAddress());
        $this->assertSame(['site@example.com', 'Oak School'], [$message->getFrom()[0]->getAddress(), $message->getFrom()[0]->getName()]);
        $this->assertSame('office@example.com', $message->getReplyTo()[0]->getAddress());

        foreach (range(1, 5) as $ignored) {
            $page->call('sendTest');
        }

        $page->assertSee('Wait a minute');
        $this->assertCount(5, Mail::mailer()->getSymfonyTransport()->messages());

        Mail::shouldReceive('raw')->andThrow(new RuntimeException('Connection refused'));
        $this->travel(2)->minutes();
        $page->call('sendTest')->assertSee('It could not be sent: Connection refused');
    }

    public function test_tasks_are_listed_run_and_recorded(): void
    {
        $admin = User::factory()->admin()->create();
        $page = Livewire::actingAs($admin)->test(TaskList::class)
            ->assertSee(['Course backups', 'Every day at 02:00 UTC', 'Never', 'No task has run'])
            ->assertViewHas('tasks', fn ($tasks) => $tasks->every(fn (array $task) => preg_match('/^[A-Z][a-z ]+$/', $task['label']) === 1));

        Queue::fake();
        $page->call('run', 'rm -rf /')->assertNotFound();
        Livewire::test(TaskList::class)->call('run', 'course-backups')->assertOk();
        Queue::assertPushed(RunTask::class, fn (RunTask $job) => $job->task === 'course-backups');

        (new RunTask('course-backups'))->handle();
        $run = ScheduledRun::sole();
        $this->assertSame(['course-backups', true], [$run->task, $run->ok]);
        $this->assertNotNull($run->finished_at);

        $task = ScheduledTasks::all()['old-task-runs'];
        event(new ScheduledTaskStarting($task));
        event(new ScheduledTaskFailed($task, new RuntimeException('Disk full'), 0.1));
        Livewire::test(TaskList::class)->assertSee(['Done', 'Failed', 'Disk full'])->assertDontSee('No task has run');

        $this->travel(8)->days();
        $this->artisan('model:prune', ['--model' => [ScheduledRun::class]]);
        $this->assertSame(0, ScheduledRun::count());
    }
}
