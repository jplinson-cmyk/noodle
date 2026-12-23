<?php

namespace Tests\Feature\PeopleForum;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Forums\Thread;
use App\Livewire\Forums\Board;
use App\Livewire\Forums\CreateDiscussion;
use App\Livewire\Forums\DiscussionThread;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Post;
use App\Models\User;
use App\Notifications\Forums\AnnouncementPosted;
use App\Notifications\Forums\PostPublished;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Livewire;
use Tests\TestCase;

class ForumTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private Activity $forum;

    private User $student;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->forum = $this->forum();
        $this->student = $this->member();
        $this->teacher = $this->member(CourseRole::Teacher);
    }

    /** @param  array<string, mixed>  $activity */
    private function forum(array $activity = [], bool $studentsCanStart = true): Activity
    {
        return Activity::factory()->for($this->course)->forum(['students_can_start' => $studentsCanStart])->create($activity);
    }

    private function member(CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    private function discussion(User $author, ?Activity $forum = null): Discussion
    {
        return Discussions::start($forum ?? $this->forum, $author, 'First topic', 'Opening words');
    }

    public function test_the_forum_type_saves_and_loads_its_setting(): void
    {
        $type = ActivityTypes::get('forum');
        $activity = Activity::factory()->for($this->course)->create(['type' => 'forum']);

        $type->save($activity, $type->defaults());
        $this->assertEquals($type->defaults(), $type->load($activity->fresh()));

        $type->save($activity, ['students_can_start' => false]);
        $this->assertEquals(['students_can_start' => false] + $type->defaults(), $type->load($activity->fresh()));
        $this->assertSame(['none', 'manual', 'viewed', 'submitted'], $type->completionRules());
        $this->assertFalse($type->graded());
    }

    public function test_the_board_shows_on_the_activity_page_and_its_setting_on_the_edit_page(): void
    {
        $this->discussion($this->student);

        $this->actingAs($this->student)->get(route('activities.show', $this->forum))->assertOk()
            ->assertSee(['First topic', 'Add discussion topic']);
        $this->get(route('activities.edit', $this->forum))->assertForbidden();
        $this->actingAs($this->teacher)->get(route('activities.edit', $this->forum))->assertOk()
            ->assertSee('Students can start discussions');
    }

    public function test_a_student_starts_a_discussion(): void
    {
        $this->forum->update(['completion_rule' => 'submitted']);
        $this->actingAs($this->student)->get(route('forums.create', $this->forum))->assertOk()->assertSee('Add discussion topic');

        $page = Livewire::test(CreateDiscussion::class, ['activity' => $this->forum])
            ->call('save')->assertHasErrors(['title', 'body'])
            ->set('title', 'Help with task 1')->set('body', 'How do I **begin**?')
            ->call('save')->assertHasNoErrors();

        $discussion = Discussion::sole();
        $page->assertRedirect(route('forums.discussion', $discussion));
        $this->assertSame($this->student->id, $discussion->user_id);
        $this->assertNull($discussion->posts()->sole()->parent_id);
        $this->assertTrue(ActivityCompletion::where('user_id', $this->student->id)->where('activity_id', $this->forum->id)->exists());

        // Saving the same form again adds nothing.
        $page->call('save');
        $this->assertSame(1, Discussion::count());

        $this->get(route('forums.discussion', $discussion))->assertOk()->assertSeeHtml('<strong>begin</strong>');
        Livewire::test(Board::class, ['activity' => $this->forum])->assertSee(['Help with task 1', 'no replies']);
    }

    public function test_staff_posts_do_not_count_as_completion(): void
    {
        $this->forum->update(['completion_rule' => 'submitted']);
        $this->discussion($this->teacher);

        $this->assertSame(0, ActivityCompletion::count());
    }

    public function test_only_staff_start_discussions_on_an_announcements_board(): void
    {
        $board = $this->forum(studentsCanStart: false);

        $this->actingAs($this->student)->get(route('forums.create', $board))->assertForbidden();
        Livewire::test(CreateDiscussion::class, ['activity' => $board])->assertForbidden();
        Livewire::test(Board::class, ['activity' => $board])->assertOk()->assertDontSee('Add an announcement');

        $assistant = $this->member(CourseRole::Assistant);
        foreach ([$this->teacher, $assistant] as $staff) {
            Livewire::actingAs($staff)->test(Board::class, ['activity' => $board])->assertSee('Add an announcement');
            Livewire::test(CreateDiscussion::class, ['activity' => $board])
                ->set('title', 'Exam room')->set('body', 'Room 4')->call('save')->assertHasNoErrors();
        }

        $this->assertSame(2, Discussion::count());
    }

    public function test_turning_a_forum_into_a_board_stops_a_form_that_is_already_open(): void
    {
        $form = Livewire::actingAs($this->student)->test(CreateDiscussion::class, ['activity' => $this->forum])
            ->set('title', 'Late')->set('body', 'Too late');

        $this->forum->forum->update(['students_can_start' => false]);

        $form->call('save')->assertForbidden();
        $this->assertSame(0, Discussion::count());
    }

    public function test_an_announcement_is_told_to_everyone_enrolled_who_may_see_it(): void
    {
        $board = $this->forum(studentsCanStart: false);
        $noEmail = $this->member();
        $noEmail->update(['email_notifications' => false]);
        $suspended = $this->member();
        $suspended->forceFill(['suspended_at' => now()])->save();
        $left = $this->member();
        $left->enrolments()->update(['ended_at' => now()]);
        $outsider = User::factory()->create();

        $discussion = $this->discussion($this->teacher, $board);

        $opening = $discussion->posts()->sole()->id;
        foreach ([$this->student, $noEmail] as $told) {
            $notice = $told->notifications()->sole();
            $this->assertSame('forum.announcement', $notice->type);
            $this->assertSame(route('forums.discussion', ['discussion' => $discussion, 'post' => $opening])."#post-{$opening}", $notice->data['url']);
            $this->assertStringNotContainsString('Opening words', json_encode($notice->data));
        }
        foreach ([$this->teacher, $suspended, $left, $outsider] as $notTold) {
            $this->assertSame(0, $notTold->notifications()->count());
        }

        $notification = new AnnouncementPosted($discussion);
        $this->assertSame(['database', 'mail'], $notification->via($this->student));
        $this->assertSame(['database'], $notification->via($noEmail->fresh()));
        $this->assertStringContainsString('Opening words', (string) $notification->toMail($this->student)->render());
    }

    public function test_students_hear_nothing_about_a_hidden_board(): void
    {
        $this->discussion($this->teacher, $this->forum(['is_visible' => false], studentsCanStart: false));
        $this->discussion($this->teacher, $this->forum(['opens_at' => now()->addDay()], studentsCanStart: false));

        $this->assertSame(0, $this->student->notifications()->count());
    }

    public function test_an_ordinary_discussion_tells_no_one(): void
    {
        Notification::fake();
        $this->discussion($this->student);

        Notification::assertNothingSent();
    }

    public function test_a_reply_tells_the_others_who_posted(): void
    {
        $discussion = $this->discussion($this->student);
        $other = $this->member();
        $quiet = $this->member();
        $left = $this->member();
        Discussions::reply($discussion, $other, 'Me too');
        Discussions::reply($discussion, $left, 'Bye');
        $left->enrolments()->update(['ended_at' => now()]);
        DB::table('notifications')->delete();

        Livewire::actingAs($this->teacher)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->set('reply', 'Try page 3')->call('postReply')->assertHasNoErrors()->assertSet('reply', '')->assertSee('Try page 3')
            ->call('postReply')->assertHasErrors('reply');

        $post = Post::where('body', 'Try page 3')->sole();
        $this->assertSame($discussion->posts()->whereNull('parent_id')->value('id'), $post->parent_id);
        foreach ([$this->student, $other] as $told) {
            $notice = $told->notifications()->sole();
            $this->assertSame('forum.post', $notice->type);
            $this->assertStringEndsWith("#post-{$post->id}", $notice->data['url']);
            $this->assertStringNotContainsString('Try page 3', json_encode($notice->data));
        }
        foreach ([$quiet, $left, $this->teacher] as $notTold) {
            $this->assertSame(0, $notTold->notifications()->count());
        }
        $this->assertSame(['database', 'mail'], (new PostPublished($post))->via($this->student));
    }

    public function test_replies_are_oldest_first_and_paged(): void
    {
        $discussion = $this->discussion($this->student);
        foreach (range(1, Thread::PER_PAGE) as $n) {
            Discussions::reply($discussion, $this->student, "Reply number {$n}.");
        }

        Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->assertSeeInOrder(['Opening words', 'Reply number 1.', 'Reply number 2.'])
            ->assertSee('Reply number 25.')
            ->set('reply', 'Newest')->call('postReply')
            // The opening post heads every page.
            ->assertSeeInOrder(['Opening words', 'Newest'])->assertDontSee('Reply number 25.');
    }

    public function test_a_thread_does_not_run_more_queries_for_more_posts(): void
    {
        $discussion = $this->discussion($this->student);
        Discussions::reply($discussion, $this->member(), 'One');
        $this->actingAs($this->teacher);
        $count = function () use ($discussion): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::test(DiscussionThread::class, ['discussion' => $discussion->fresh()]);

            return count(DB::getQueryLog());
        };

        // The first visit also reads what the person keeps for the whole request.
        $count();
        $this->teacher->unsetRelation('enrolments');
        $few = $count();
        foreach (range(1, 10) as $n) {
            Discussions::reply($discussion, $this->member(), "More {$n}");
        }
        // The visit that shows new posts also saves that they were read, all in one go.
        $count();
        $this->teacher->unsetRelation('enrolments');

        $this->assertSame($few, $count());
    }

    public function test_authors_edit_their_own_words_for_a_short_time_and_staff_always(): void
    {
        $discussion = $this->discussion($this->student);
        $post = $discussion->posts()->sole();

        Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('edit', $post->id)->assertSet('editBody', 'Opening words')
            ->set('editBody', 'Better words')->call('saveEdit')->assertHasNoErrors()
            ->assertSee(['Better words', 'Edited']);
        $this->assertNotNull($post->fresh()->edited_at);

        Livewire::actingAs($this->member())->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('edit', $post->id)->assertForbidden();
        $this->assertSame('Better words', $post->fresh()->body);

        // Staff may, and the page says who did.
        Livewire::actingAs($this->teacher)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('edit', $post->id)->set('editBody', 'Tidied words')->call('saveEdit')->assertHasNoErrors()
            ->assertSee(['Tidied words', "Edited by {$this->teacher->name}"]);

        // An author has 30 minutes.
        $this->travel(31)->minutes();
        Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('edit', $post->id)->assertForbidden();
    }

    public function test_the_post_being_edited_cannot_be_swapped_from_the_browser(): void
    {
        $this->expectException(CannotUpdateLockedPropertyException::class);

        Livewire::actingAs($this->student)
            ->test(DiscussionThread::class, ['discussion' => $this->discussion($this->student)])
            ->set('editing', 1);
    }

    public function test_a_post_from_another_discussion_is_not_found(): void
    {
        $mine = $this->discussion($this->student);
        $elsewhere = $this->discussion($this->student)->posts()->sole();

        foreach (['edit', 'removePost'] as $action) {
            Livewire::actingAs($this->teacher)->test(DiscussionThread::class, ['discussion' => $mine])
                ->call($action, $elsewhere->id)->assertNotFound();
        }
        $this->assertNotSoftDeleted($elsewhere);
    }

    public function test_a_removed_post_leaves_a_placeholder_and_its_text_is_gone(): void
    {
        $discussion = $this->discussion($this->student);
        $post = Discussions::reply($discussion, $this->member(), 'Something rude');

        Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('removePost', $post->id)->assertForbidden();
        $this->assertNotSoftDeleted($post);

        Livewire::actingAs($this->member(CourseRole::Assistant))->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('removePost', $post->id)->assertOk();
        $this->assertSoftDeleted($post);
        $this->assertSame($post->id, AuditEvent::where('name', 'post.removed')->sole()->subject_id);

        $this->actingAs($this->student)->get(route('forums.discussion', $discussion))
            ->assertOk()->assertSee('This message was removed.')->assertDontSee('Something rude');
        Livewire::test(DiscussionThread::class, ['discussion' => $discussion])->call('edit', $post->id)->assertNotFound();
    }

    public function test_the_opening_post_goes_only_with_its_discussion(): void
    {
        $discussion = $this->discussion($this->student);
        $opening = $discussion->posts()->sole();

        foreach ([$this->student, $this->teacher] as $person) {
            Livewire::actingAs($person)->test(DiscussionThread::class, ['discussion' => $discussion])
                ->call('removePost', $opening->id)->assertForbidden();
        }

        Livewire::actingAs($this->teacher)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('removeDiscussion')->assertRedirect(route('activities.show', $this->forum));
        $this->assertSoftDeleted($discussion);
        $this->assertTrue(AuditEvent::where('name', 'post.removed')->sole()->data['whole_discussion']);
        $this->actingAs($this->student)->get(route('forums.discussion', $discussion))->assertNotFound();
    }

    public function test_a_page_left_open_on_a_removed_discussion_stops_working(): void
    {
        $discussion = $this->discussion($this->student);
        $open = Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])->set('reply', 'Still here?');

        Discussions::remove($discussion);

        $open->call('postReply')->assertNotFound();
        $this->assertSame(1, Post::count());
    }

    public function test_students_cannot_moderate(): void
    {
        $discussion = $this->discussion($this->student);

        foreach (['pin' => [true], 'lock' => [true], 'removeDiscussion' => []] as $action => $input) {
            Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])
                ->assertDontSee(['Pin this', 'Lock this'])
                ->call($action, ...$input)->assertForbidden();
        }

        $discussion->refresh();
        $this->assertFalse($discussion->is_pinned || $discussion->is_locked || $discussion->trashed());
    }

    public function test_a_locked_discussion_takes_no_student_posts_or_edits(): void
    {
        $discussion = $this->discussion($this->student);
        $reply = Discussions::reply($discussion, $this->student, 'My reply');
        Livewire::actingAs($this->teacher)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->call('lock', true)->assertSee('Unlock');

        $page = fn () => Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion->fresh()]);
        $page()->assertSee('This discussion is locked.')->assertDontSee('startReply');
        $page()->set('reply', 'Sneaky')->call('postReply')->assertForbidden();
        $page()->call('edit', $reply->id)->assertForbidden();
        $page()->call('removePost', $reply->id)->assertForbidden();
        $this->assertSame(2, Post::count());

        Livewire::actingAs($this->teacher)->test(DiscussionThread::class, ['discussion' => $discussion->fresh()])
            ->set('reply', 'Closing note')->call('postReply')->assertHasNoErrors()
            ->call('lock', false)->assertSee('Lock');
        $page()->set('reply', 'Thanks')->call('postReply')->assertHasNoErrors();
    }

    public function test_pinned_discussions_come_first(): void
    {
        $old = Discussion::factory()->for($this->forum)->create(['title' => 'Old but pinned', 'last_post_at' => now()->subYear()]);
        Discussion::factory()->for($this->forum)->create(['title' => 'Fresh one']);
        $board = fn () => Livewire::actingAs($this->teacher)->test(Board::class, ['activity' => $this->forum]);

        $board()->assertSeeInOrder(['Fresh one', 'Old but pinned']);
        Livewire::test(DiscussionThread::class, ['discussion' => $old])->call('pin', true);
        $board()->assertSeeInOrder(['Old but pinned', 'Fresh one']);
    }

    public function test_a_closed_forum_can_be_read_but_not_written(): void
    {
        $discussion = $this->discussion($this->student);
        $post = $discussion->posts()->sole();
        $this->forum->update(['closes_at' => now()->subMinute()]);

        $this->actingAs($this->student)->get(route('forums.discussion', $discussion))
            ->assertOk()->assertSee('You can read this discussion but not reply.');
        $this->get(route('forums.create', $this->forum))->assertForbidden();
        Livewire::test(DiscussionThread::class, ['discussion' => $discussion])->set('reply', 'x')->call('postReply')->assertForbidden();
        Livewire::test(DiscussionThread::class, ['discussion' => $discussion])->call('edit', $post->id)->assertForbidden();
    }

    public function test_people_who_may_not_see_the_forum_get_nothing(): void
    {
        $discussion = $this->discussion($this->student);
        $outsider = User::factory()->create();
        $urls = [route('forums.discussion', $discussion), route('forums.create', $this->forum)];

        foreach ($urls as $url) {
            $this->get($url)->assertRedirect(route('login'));
        }
        foreach ($urls as $url) {
            $this->actingAs($outsider)->get($url)->assertNotFound();
        }
        Livewire::test(Board::class, ['activity' => $this->forum])->assertNotFound();
        Livewire::test(DiscussionThread::class, ['discussion' => $discussion])->assertNotFound();

        $this->forum->update(['is_visible' => false]);
        foreach ($urls as $url) {
            $this->actingAs($this->student)->get($url)->assertNotFound();
            $this->actingAs($this->teacher)->get($url)->assertOk();
        }
    }

    public function test_the_create_page_is_only_for_forums(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create();

        $this->actingAs($this->teacher)->get(route('forums.create', $page))->assertNotFound();
    }

    public function test_scripts_never_run_and_emails_never_show(): void
    {
        $discussion = Discussions::start($this->forum, $this->student, '<script>alert(1)</script>', '<script>alert(2)</script> [x](javascript:alert(3))');

        $this->actingAs($this->teacher)->get(route('forums.discussion', $discussion))->assertOk()
            ->assertDontSee('<script>alert(', false)
            ->assertDontSee('javascript:alert', false)
            ->assertDontSee($this->student->email)
            ->assertSee($this->student->name);
    }
}
