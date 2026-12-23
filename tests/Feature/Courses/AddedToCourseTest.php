<?php

namespace Tests\Feature\Courses;

use App\Enums\CourseRole;
use App\Models\User;
use App\Notifications\Courses\AddedToCourse;
use Illuminate\Contracts\Queue\ShouldQueue;

class AddedToCourseTest extends CoursesTestCase
{
    public function test_the_email_switch_stops_email_but_not_the_notice_on_the_site(): void
    {
        $user = User::factory()->create();
        $notice = new AddedToCourse($this->course());

        $user->forceFill(['email_notifications' => true]);
        $this->assertSame(['database', 'mail'], $notice->via($user));

        $user->forceFill(['email_notifications' => false]);
        $this->assertSame(['database'], $notice->via($user));
    }

    public function test_it_is_queued_and_never_reaches_someone_suspended(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['suspended_at' => now()])->save();

        $user->notify($notice = new AddedToCourse($this->course()));

        $this->assertInstanceOf(ShouldQueue::class, $notice);
        $this->assertCount(0, $user->notifications);
    }

    public function test_it_links_to_the_course_or_to_the_list_when_the_course_has_not_started(): void
    {
        $open = $this->course(['title' => 'Marine Biology']);
        $future = $this->course(['starts_at' => now()->addWeek()]);
        $student = $this->enrolled($open, CourseRole::Student);
        $future->enrolments()->create(['user_id' => $student->id, 'role' => CourseRole::Student]);

        $this->assertSame(route('courses.show', $open), (new AddedToCourse($open))->toArray($student)['url']);
        $this->assertSame(route('courses.index'), (new AddedToCourse($future))->toArray($student)['url']);

        $mail = (new AddedToCourse($open))->toMail($student);
        $this->assertStringContainsString('Marine Biology', $mail->subject);
        $this->assertSame(route('courses.show', $open), $mail->actionUrl);
    }
}
