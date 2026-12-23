<?php

namespace Tests\Feature\Assignments;

use App\Assignments\DueReminders;
use App\Assignments\Submissions;
use App\Models\Submission;
use App\Models\User;
use App\Notifications\Assignments\AssignmentDue;

class DueRemindersTest extends AssignmentTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->activity->update(['due_at' => now()->addHours(20)]);
    }

    public function test_not_5_students_with_unsent_work_are_told_once_per_deadline(): void
    {
        $this->sent($this->classmate);
        Submission::factory()->create(['activity_id' => $this->activity->id, 'user_id' => $this->student->id]);

        DueReminders::send();
        DueReminders::send();

        $this->assertSame(1, $this->student->notifications()->count());
        $this->assertSame('assignment.due', $this->student->notifications()->first()->type);
        $this->assertSame(0, $this->classmate->notifications()->count());
        $this->assertSame(0, $this->teacher->notifications()->count());

        // NOT-10: moving the due date allows one new reminder.
        $this->activity->update(['due_at' => now()->addHours(22)]);
        DueReminders::send();
        DueReminders::send();
        $this->assertSame(2, $this->student->notifications()->count());
    }

    public function test_an_extension_moves_the_reminder(): void
    {
        Submissions::extend($this->activity, $this->student, now()->addDays(3));

        DueReminders::send();
        $this->assertSame(0, $this->student->notifications()->count());
        $this->assertSame(1, $this->classmate->notifications()->count());

        $this->travel(60)->hours();
        DueReminders::send();
        $this->assertSame(1, $this->student->notifications()->count());
        $this->assertSame(1, $this->classmate->notifications()->count());
    }

    public function test_not_11_nobody_is_told_about_hidden_work_or_when_suspended(): void
    {
        $this->classmate->forceFill(['suspended_at' => now()])->save();
        DueReminders::send();
        $this->assertSame(0, $this->classmate->notifications()->count());

        $this->student->notifications()->delete();
        $this->activity->update(['is_visible' => false]);
        DueReminders::send();
        $this->assertSame(0, $this->student->notifications()->count());

        $this->activity->update(['is_visible' => true]);
        $this->course->update(['is_published' => false]);
        DueReminders::send();
        $this->assertSame(0, $this->student->notifications()->count());
    }

    public function test_not_8_the_email_switch_stops_email_only(): void
    {
        $notice = fn (User $user) => new AssignmentDue($this->activity, $user, $this->activity->due_at);

        $this->student->email_notifications = false;
        $this->assertSame(['database'], $notice($this->student)->via($this->student));
        $this->assertSame(['database', 'mail'], $notice($this->classmate)->via($this->classmate));
        $this->assertStringContainsString(route('activities.show', $this->activity), $notice($this->classmate)->toMail($this->classmate)->render());
    }

    public function test_the_reminder_is_scheduled(): void
    {
        $this->artisan('schedule:list')->expectsOutputToContain('assignment-due-reminders')->assertSuccessful();
    }
}
