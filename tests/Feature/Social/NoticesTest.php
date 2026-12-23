<?php

namespace Tests\Feature\Social;

use App\Enums\CourseRole;
use App\Forums\Digests;
use App\Forums\Discussions;
use App\Forums\Subscriptions;
use App\Livewire\Forums\ForumPreferences;
use App\Livewire\Notifications\Bell;
use App\Livewire\Notifications\NotificationCentre;
use App\Livewire\Notifications\NotificationPreferences;
use App\Models\Activity;
use App\Models\Course;
use App\Models\User;
use App\Notifications\Forums\ForumDigest;
use App\Notifications\Registry;
use App\Support\Preferences;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\DatabaseNotification;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Livewire\Livewire;
use Tests\TestCase;

class NoticesTest extends TestCase
{
    use RefreshDatabase;

    private function notice(User $user, string $title): DatabaseNotification
    {
        return $user->notifications()->create(['id' => Str::uuid(), 'type' => 'x', 'data' => ['title' => $title, 'url' => route('dashboard')]]);
    }

    public function test_the_bell_opens_a_short_list(): void
    {
        $user = User::factory()->create();
        Livewire::actingAs($user)->test(Bell::class)->call('show')->assertSee('You have no notifications');

        foreach (range(1, 11) as $n) {
            $this->travel(1)->seconds();
            $this->notice($user, "Notice {$n}.");
        }

        Livewire::test(Bell::class)->assertSee('11 unread')->assertDontSee('Notice 11.')
            ->call('show')->assertSee(['Notice 11.', 'See all'])->assertDontSee('Notice 1.')
            ->call('markAllRead')->assertDispatched('notifications-read')->assertDontSee('unread');

        $theirs = $this->notice(User::factory()->create(), 'Private');
        Livewire::test(Bell::class)->call('open', $theirs->id)->assertNotFound();
    }

    public function test_the_page_filters_marks_and_removes_only_own_notices(): void
    {
        $user = User::factory()->create();
        [$old, $new] = [$this->notice($user, 'Old one'), $this->notice($user, 'New one')];
        $theirs = $this->notice(User::factory()->create(), 'Private');

        Livewire::actingAs($user)->test(NotificationCentre::class)->call('markRead', $old->id)
            ->set('filter', 'unread')->assertSee('New one')->assertDontSee('Old one')
            ->call('removeNotification', $new->id)->assertSee('Nothing unread');
        $this->assertEquals([$old->id], $user->notifications()->pluck('id')->all());

        foreach (['markRead', 'removeNotification'] as $action) {
            Livewire::test(NotificationCentre::class)->call($action, $theirs->id)->assertNotFound();
        }
        $this->assertNull($theirs->fresh()->read_at);
    }

    public function test_every_choice_is_kept_and_obeyed(): void
    {
        $course = Course::factory()->create();
        $student = User::factory()->enrolledIn($course)->create();
        $teacher = User::factory()->enrolledIn($course, CourseRole::Teacher)->create();
        $forum = Activity::factory()->for($course)->forum(['students_can_start' => false])->create();
        $told = fn () => tap($student->notifications()->count(), fn () => $student->notifications()->delete());

        Discussions::start($forum, $teacher, 'One', 'x');
        $this->assertSame(1, $told());

        $this->actingAs($student)->get(route('preferences.notifications'))->assertOk()->assertSee(['Course announcements', 'Personal messages']);
        $page = Livewire::test(NotificationPreferences::class)->assertDontSee('Work handed in by students')->set('chosen.forum_announcement.web', false);
        Livewire::actingAs($teacher)->test(NotificationPreferences::class)->assertSee('Work handed in by students');
        $this->actingAs($student);
        $this->assertFalse(Registry::chosen($student->fresh(), 'forum.announcement', 'web'));
        $this->assertTrue(Registry::chosen($student->fresh(), 'forum.announcement', 'mail'));
        Discussions::start($forum, $teacher, 'Two', 'x');
        $this->assertSame(0, $told());

        $page->set('chosen.forum_announcement.web', true)->set('disabled', true);
        Discussions::start($forum, $teacher, 'Three', 'x');
        $this->assertSame(0, $told());

        $page->set('disabled', false)->set('email', false);
        Discussions::start($forum, $teacher, 'Four', 'x');
        $this->assertSame(1, $told());
        $this->assertFalse($student->fresh()->email_notifications);
    }

    public function test_a_kind_or_channel_that_does_not_exist_is_refused(): void
    {
        $this->actingAs(User::factory()->create());

        foreach (['chosen.made_up.web', 'chosen.forum_post.pigeon', 'chosen.message_received.web'] as $path) {
            Livewire::test(NotificationPreferences::class)->set($path, true)->assertNotFound();
        }
    }

    public function test_every_notice_in_the_app_can_be_chosen(): void
    {
        $keys = [];
        foreach (File::allFiles(app_path()) as $file) {
            if (preg_match("/function databaseType\(.*?return ('[^']+'|self::TYPE);/s", $file->getContents(), $found)) {
                $class = 'App\\'.str_replace(['/', '.php'], ['\\', ''], strtr($file->getRelativePathname(), '\\', '/'));
                $keys[] = $found[1] === 'self::TYPE' ? $class::TYPE : trim($found[1], "'");
            }
        }

        $this->assertNotEmpty($keys);
        // A new kind needs a row in App\Notifications\Registry, or a 'notification_types' key in the register.php of its module.
        $this->assertSame([], array_values(array_diff($keys, array_keys(Registry::types()))));
    }

    public function test_the_daily_digest_replaces_single_emails(): void
    {
        $course = Course::factory()->create();
        [$reader, $writer, $outsider] = [User::factory()->enrolledIn($course)->create(), User::factory()->enrolledIn($course)->create(), User::factory()->create()];
        $forum = Activity::factory()->for($course)->forum()->create();
        foreach ([$reader, $outsider] as $person) {
            Livewire::actingAs($person)->test(ForumPreferences::class)->set('digest', 'full')->call('save')->assertHasNoErrors();
        }
        Subscriptions::chooseForum($forum, $reader, true);

        Notification::fake();
        Discussions::start($forum, $writer, 'Topic', 'Fresh words');
        $this->assertSame(0, Digests::send());
        $this->travel(1)->hours();
        $this->assertSame(1, Digests::send());
        Notification::assertSentToTimes($reader, ForumDigest::class, 1);
        $this->travel(1)->days();
        $this->assertSame(0, Digests::send());
    }

    public function test_forum_preferences_are_checked(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user)->get(route('preferences.forum'))->assertOk();

        Livewire::test(ForumPreferences::class)->set('digest', 'hourly')->call('save')->assertHasErrors('digest')
            ->set('digest', 'subjects')->set('subscribe', false)->set('track', false)->call('save')->assertHasNoErrors();
        $this->assertSame(['subjects', false, false], array_map(fn (string $key) => Preferences::get($user->fresh(), $key), ['forum_digest', 'forum_auto_subscribe', 'forum_track_read']));
    }
}
