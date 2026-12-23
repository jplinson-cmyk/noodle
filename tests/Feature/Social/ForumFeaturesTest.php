<?php

namespace Tests\Feature\Social;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Forums\ForumType;
use App\Forums\Subscriptions;
use App\Forums\Tracking;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Forums\Board;
use App\Livewire\Forums\CreateDiscussion;
use App\Livewire\Forums\DiscussionThread;
use App\Livewire\Forums\GradeForum;
use App\Livewire\Forums\ReplyForm;
use App\Livewire\Forums\SearchForum;
use App\Livewire\Forums\Subscribers;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Grade;
use App\Models\Group;
use App\Models\Post;
use App\Models\User;
use App\Notifications\Forums\PostPublished;
use App\Support\Preferences;
use Database\Seeders\DemoSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ForumFeaturesTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    private User $other;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->student = $this->member();
        $this->other = $this->member();
        $this->teacher = $this->member(CourseRole::Teacher);
    }

    private function member(CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     */
    private function forum(array $settings = [], array $activity = []): Activity
    {
        return Activity::factory()->for($this->course)->forum($settings)->create($activity);
    }

    private function thread(User $as, Discussion $discussion): Testable
    {
        return Livewire::actingAs($as)->test(DiscussionThread::class, ['discussion' => $discussion->fresh()]);
    }

    // Kinds of forum

    public function test_a_single_discussion_is_made_from_the_settings_and_shown_on_the_forum_page(): void
    {
        $this->actingAs($this->teacher);
        $activity = $this->forum(activity: ['title' => 'Week 1 talk', 'intro' => 'Tell us about you']);
        ActivityTypes::get('forum')->save($activity, ['type' => 'single']);

        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()->assertSee(['Tell us about you', 'Reply'])->assertDontSee('Add discussion topic');
        $this->get(route('forums.create', $activity))->assertForbidden();
        $this->thread($this->student, Discussion::sole())->set('reply', 'I am new')->call('postReply')->assertHasNoErrors();

        // Saving again renames it and adds no second one.
        $this->actingAs($this->teacher);
        $activity->update(['title' => 'Week 2 talk']);
        ActivityTypes::get('forum')->save($activity->fresh(), ['type' => 'single']);
        $this->assertSame('Week 2 talk', Discussion::sole()->title);
        $this->assertSame(2, Post::count());

        // Removing or moving it from inside the forum page is refused.
        Livewire::test(DiscussionThread::class, ['discussion' => Discussion::sole(), 'embedded' => true])->call('removeDiscussion')->assertForbidden();
    }

    public function test_each_person_starts_one_discussion(): void
    {
        $forum = $this->forum(['type' => 'eachuser']);
        Discussions::start($forum, $this->student, 'Mine', 'Hello');

        Livewire::actingAs($this->student)->test(CreateDiscussion::class, ['activity' => $forum])->assertForbidden();
        Livewire::test(Board::class, ['activity' => $forum])->assertSee('You have already started your discussion here.')->assertDontSee('Add discussion topic');
        Livewire::actingAs($this->other)->test(CreateDiscussion::class, ['activity' => $forum])->assertOk();
    }

    public function test_answers_in_a_q_and_a_forum_stay_hidden_until_the_student_has_answered(): void
    {
        $forum = $this->forum(['type' => 'qanda']);
        $question = Discussions::start($forum, $this->teacher, 'Why is the sky blue?', 'Explain');
        $answer = Discussions::reply($question, $this->other, 'Scattered light');

        $this->actingAs($this->student)->get(route('forums.create', $forum))->assertForbidden();
        $page = $this->thread($this->student, $question)->assertSee('Post your answer to see')->assertDontSee('Scattered light');
        $page->call('startReply', $answer->id)->assertNotFound();
        $this->get(route('forums.reply', ['discussion' => $question, 'post' => $answer->id]))->assertNotFound();
        Livewire::test(SearchForum::class, ['activity' => $forum])->set('words', 'Scattered')->assertSee('No messages found');

        $this->thread($this->student, $question)->set('reply', 'Because of the sea')->call('postReply')
            ->assertSee('Because of the sea')->assertDontSee('Scattered light');
        $this->travel(31)->minutes();
        $this->thread($this->student, $question)->assertSee('Scattered light');
        $this->thread($this->teacher, $question)->assertSee('Scattered light');
    }

    public function test_a_blog_forum_shows_whole_posts(): void
    {
        $forum = $this->forum(['type' => 'blog']);
        Discussions::start($forum, $this->student, 'My trip', 'It **rained** all day');

        Livewire::actingAs($this->other)->test(Board::class, ['activity' => $forum])->assertSeeHtml('<strong>rained</strong>')->assertSee('Discuss this topic');
    }

    /** @param  array<string, mixed>  $settings */
    #[DataProvider('badSettings')]
    public function test_settings_that_cannot_work_together_are_refused(array $settings): void
    {
        $this->expectException(ValidationException::class);
        ActivityTypes::get('forum')->save($this->forum(), $settings);
    }

    /** @return array<string, list<array<string, mixed>>> */
    public static function badSettings(): array
    {
        return [
            'warning after the limit' => [['block_period_days' => 1, 'block_threshold' => 2, 'warn_threshold' => 2]],
            'rating and grading' => [['rating_roles' => 'staff', 'grade_max' => 10]],
            'rating ends before it starts' => [['rating_from' => '2026-05-02T10:00', 'rating_to' => '2026-05-01T10:00']],
        ];
    }

    public function test_every_setting_can_be_changed_on_the_edit_page(): void
    {
        $forum = $this->forum();

        $this->actingAs($this->teacher)->get(route('activities.edit', $forum))->assertOk()
            ->assertSee(['Forum type', 'Maximum attachment size', 'Subscription mode', 'Post threshold for blocking', 'Whole forum grading', 'Aggregate type']);
        foreach (['forums.subscribers'] as $route) {
            $this->get(route($route, $forum))->assertOk();
        }
        $this->get(route('forums.grade', $forum))->assertNotFound();
    }

    // Board

    public function test_the_board_shows_stars_pins_locks_unread_counts_and_sorts(): void
    {
        $forum = $this->forum();
        foreach (['Alpha', 'Bravo', 'Charlie'] as $title) {
            $this->travel(1)->minutes();
            $$title = Discussions::start($forum, $this->other, $title, 'Text');
        }
        $this->travel(1)->minutes();
        Discussions::reply($Alpha, $this->teacher, 'One');
        Discussions::reply($Alpha, $this->teacher, 'For your eyes only', $Alpha->openingPost, ['private' => true]);

        $board = Livewire::actingAs($this->student)->test(Board::class, ['activity' => $forum])->assertSeeInOrder(['Alpha', 'Charlie', 'Bravo']);
        $board->assertSee('2 unread')->call('star', $Bravo->id, true)->assertSeeInOrder(['Bravo', 'Alpha', 'Charlie']);
        Discussions::pin($Charlie, true);
        $board->call('$refresh')->assertSeeInOrder(['Charlie', 'Bravo', 'Alpha']);
        $board->call('sortBy', 'title')->call('sortBy', 'title')->assertSet('direction', 'desc')->call('sortBy', 'password')->assertNotFound();

        // A star is personal.
        $this->assertFalse($Bravo->stars()->whereKey($this->other->id)->exists());

        $board = Livewire::test(Board::class, ['activity' => $forum])->call('markRead', $Alpha->id)->assertDontSee('2 unread')->assertSee('1 unread');
        $board->call('markAllRead')->assertDontSee('1 unread');
    }

    public function test_the_board_does_not_run_more_queries_for_more_rows(): void
    {
        $forum = $this->forum();
        $count = function () use ($forum): int {
            $this->actingAs($this->student->fresh());
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::test(Board::class, ['activity' => $forum->fresh()]);

            return count(DB::getQueryLog());
        };
        Discussions::start($forum, $this->other, 'One', 'x');
        $count();
        $few = $count();

        foreach (range(1, 6) as $n) {
            Discussions::reply(Discussions::start($forum, $this->member(), "Topic {$n}", 'x'), $this->teacher, 'y');
        }

        $this->assertSame($few, $count());
    }

    public function test_board_actions_take_only_their_own_discussions_and_staff_actions_only_staff(): void
    {
        $forum = $this->forum();
        $mine = Discussions::start($forum, $this->student, 'Here', 'x');
        $elsewhere = Discussions::start(Activity::factory()->forum()->create(), User::factory()->create(), 'Another course', 'x');
        $board = fn (User $as) => Livewire::actingAs($as)->test(Board::class, ['activity' => $forum]);

        foreach (['star' => [true], 'follow' => [true], 'markRead' => [], 'pin' => [true], 'lock' => [true], 'removeDiscussion' => [], 'move' => [$forum->id]] as $action => $rest) {
            $board($this->teacher)->call($action, $elsewhere->id, ...$rest)->assertNotFound();
        }
        foreach (['pin' => [true], 'lock' => [true], 'removeDiscussion' => [], 'move' => [$forum->id]] as $action => $rest) {
            $board($this->student)->call($action, $mine->id, ...$rest)->assertForbidden();
        }

        $this->assertSame(0, DB::table('discussion_stars')->count());
        $this->assertFalse($elsewhere->fresh()->is_pinned || $elsewhere->fresh()->is_locked);
    }

    public function test_a_discussion_moves_only_inside_its_course(): void
    {
        $forum = $this->forum();
        $target = $this->forum();
        $foreign = Activity::factory()->forum()->create();
        $discussion = Discussions::start($forum, $this->student, 'Lost', 'x');

        Livewire::actingAs($this->teacher)->test(Board::class, ['activity' => $forum])->call('move', $discussion->id, $foreign->id)->assertNotFound();
        $this->thread($this->teacher, $discussion)->call('move', $foreign->id)->assertNotFound();
        Livewire::test(Board::class, ['activity' => $forum])->call('move', $discussion->id, $target->id)->assertOk();
        $this->assertSame($target->id, $discussion->fresh()->activity_id);
    }

    // Thread

    public function test_replies_are_shown_in_the_order_each_person_chose(): void
    {
        $forum = $this->forum();
        $discussion = Discussions::start($forum, $this->student, 'Topic', 'Opening');
        $first = Discussions::reply($discussion, $this->other, 'First reply');
        Discussions::reply($discussion, $this->other, 'Second reply');
        Discussions::reply($discussion, $this->student, 'Answer to the first', $first);

        $page = $this->thread($this->student, $discussion)->assertSeeInOrder(['Opening', 'First reply', 'Answer to the first', 'Second reply'])
            ->set('mode', 'flat-oldest')->assertSeeInOrder(['First reply', 'Second reply', 'Answer to the first'])
            ->set('mode', 'flat-newest')->assertSeeInOrder(['Opening', 'Answer to the first', 'Second reply', 'First reply'])
            ->set('mode', 'threaded')->assertSeeHtml('<summary');
        $page->set('mode', 'sideways')->assertHasErrors('mode');

        $this->assertSame('threaded', Preferences::get($this->student->fresh(), 'forum_displaymode'));
        $this->thread($this->other, $discussion)->assertSet('mode', 'nested');
    }

    public function test_a_link_to_a_post_opens_the_page_it_is_on(): void
    {
        $discussion = Discussions::start($this->forum(), $this->student, 'Long', 'Opening');
        foreach (range(1, 30) as $n) {
            $last = Discussions::reply($discussion, $this->student, "Reply number {$n}.");
        }

        $this->actingAs($this->other)->get(route('forums.discussion', ['discussion' => $discussion, 'post' => $last->id]))
            ->assertOk()->assertSee('Reply number 30.')->assertDontSee('Reply number 1.');
    }

    public function test_a_private_reply_and_its_file_are_for_one_student_and_staff(): void
    {
        Storage::fake('local');
        $discussion = Discussions::start($this->forum(), $this->student, 'Topic', 'Opening');
        $opening = $discussion->openingPost;

        // A student cannot make one.
        $this->thread($this->other, $discussion)->call('startReply', $opening->id)->set('reply', 'Psst')->set('privately', true)->call('postReply');
        $this->assertNull(Post::where('body', 'Psst')->sole()->private_to_user_id);

        Livewire::actingAs($this->teacher)->withQueryParams(['post' => $opening->id])->test(ReplyForm::class, ['discussion' => $discussion])
            ->set('body', 'Your mark needs a word')->set('privately', true)
            ->set('uploads', [UploadedFile::fake()->createWithContent('notes.txt', 'Private notes')])->call('save')->assertHasNoErrors();
        $private = Post::where('body', 'Your mark needs a word')->sole();
        $file = $private->files()->sole();

        foreach ([$this->student, $this->teacher, $this->member(CourseRole::Assistant)] as $reader) {
            $this->thread($reader, $discussion)->assertSee(['Your mark needs a word', 'Private reply']);
            $this->actingAs($reader)->get(route('files.show', $file))->assertOk();
        }

        $this->thread($this->other, $discussion)->assertDontSee('Your mark needs a word')->call('startReply', $private->id)->assertNotFound();
        $this->actingAs($this->other)->get(route('files.show', $file))->assertNotFound();
        Livewire::test(SearchForum::class, ['activity' => $discussion->activity])->set('words', 'mark needs')->assertSee('No messages found');
        $this->assertSame(0, $this->other->notifications()->count());

        // Nobody continues a private reply.
        $this->thread($this->student, $discussion)->call('startReply', $private->id)->assertForbidden();
    }

    public function test_attachments_keep_to_the_limits_of_the_forum(): void
    {
        Storage::fake('local');
        $forum = $this->forum(['max_attachments' => 1, 'max_attachment_kb' => 10]);
        $file = fn (string $name, int $kb = 1) => UploadedFile::fake()->createWithContent($name, str_repeat('a', $kb * 1024));

        $form = Livewire::actingAs($this->student)->test(CreateDiscussion::class, ['activity' => $forum])->set('title', 'T')->set('body', 'B');
        $form->set('uploads', [$file('a.txt'), $file('b.txt')])->call('save')->assertHasErrors('uploads');
        $form->call('discardUpload', 1)->call('discardUpload', 0)->assertSet('uploads', [])->set('uploads', [$file('a.txt', 11)])->call('save')->assertHasErrors('uploads.0');
        $form->call('discardUpload', 0)->set('uploads', [$file('page.html')])->call('save')->assertHasErrors('uploads.0');
        $form->call('discardUpload', 0)->set('uploads', [$file('a.txt')])->call('save')->assertHasNoErrors();

        $post = Post::sole();
        $page = $this->thread($this->student, $post->discussion)->assertSee('a.txt')->call('edit', $post->id);
        $page->set('uploads', [$file('c.txt')])->call('saveEdit')->assertHasErrors('uploads');
        $page->call('removeFile', $post->files()->sole()->id)->call('saveEdit')->assertHasNoErrors();
        $this->assertSame('c.txt', $post->files()->sole()->name);
    }

    public function test_a_discussion_locks_itself_after_a_quiet_time_until_staff_unlock_it(): void
    {
        $discussion = Discussions::start($this->forum(['lock_after_days' => 7]), $this->student, 'Topic', 'Opening');
        $this->travel(8)->days();

        $this->thread($this->student, $discussion)->assertSee('This discussion is locked.')->set('reply', 'x')->call('postReply')->assertForbidden();
        $this->thread($this->teacher, $discussion)->call('lock', false);
        $this->thread($this->student, $discussion)->set('reply', 'Back again')->call('postReply')->assertHasNoErrors();
    }

    public function test_a_discussion_outside_its_display_dates_is_only_for_staff_and_its_author(): void
    {
        $forum = $this->forum();
        Livewire::actingAs($this->teacher)->test(CreateDiscussion::class, ['activity' => $forum])
            ->set('title', 'Next week')->set('body', 'Soon')->set('displayFrom', now()->addWeek()->format('Y-m-d\TH:i'))->call('save')->assertHasNoErrors();
        $discussion = Discussion::sole();

        $this->actingAs($this->student)->get(route('forums.discussion', $discussion))->assertNotFound();
        Livewire::test(Board::class, ['activity' => $forum])->assertDontSee('Next week');
        $this->assertSame(0, Tracking::unread($forum, $this->student)->sum());
        Livewire::actingAs($this->teacher)->test(Board::class, ['activity' => $forum])->assertSee(['Next week', 'Hidden from students now']);

        // A student cannot set staff fields.
        Livewire::actingAs($this->student)->test(CreateDiscussion::class, ['activity' => $forum])->set('title', 'Mine')->set('body', 'x')
            ->set('pinned', true)->set('displayFrom', now()->addWeek()->format('Y-m-d\TH:i'))->call('save');
        $mine = Discussion::where('title', 'Mine')->sole();
        $this->assertFalse($mine->is_pinned);
        $this->assertNull($mine->display_from);
    }

    public function test_separate_groups_keep_their_discussions_apart(): void
    {
        $forum = $this->forum(activity: ['group_mode' => 'separate']);
        [$red, $blue] = [Group::factory()->for($this->course)->create(), Group::factory()->for($this->course)->create()];
        Groups::add($red, [$this->student->id]);
        Groups::add($blue, [$this->other->id]);

        Livewire::actingAs($this->student->fresh())->test(CreateDiscussion::class, ['activity' => $forum])
            ->set('title', 'Red plans')->set('body', 'x')->set('group', (string) $blue->id)->call('save')->assertHasErrors('group')
            ->set('group', '')->call('save')->assertHasErrors('group')
            ->set('group', (string) $red->id)->call('save')->assertHasNoErrors();
        $plans = Discussion::sole();

        $this->actingAs($this->other->fresh())->get(route('forums.discussion', $plans))->assertNotFound();
        Livewire::test(Board::class, ['activity' => $forum])->assertDontSee('Red plans')->call('star', $plans->id, true)->assertNotFound();
        $this->assertSame(0, $this->other->notifications()->count());
        Livewire::actingAs($this->teacher)->test(Board::class, ['activity' => $forum])->assertSee('Red plans');

        // Someone in no group reads but does not start.
        $this->actingAs($this->member())->get(route('forums.create', $forum))->assertForbidden();
    }

    public function test_the_post_limit_warns_and_then_stops_students_only(): void
    {
        $forum = $this->forum(['block_period_days' => 1, 'block_threshold' => 3, 'warn_threshold' => 2]);
        $discussion = Discussions::start($forum, $this->student, 'Topic', 'One');
        Discussions::reply($discussion, $this->student, 'Two');

        $this->actingAs($this->student)->get(route('forums.create', $forum))->assertSee('You have made 2 of the 3 posts');
        $page = $this->thread($this->student, $discussion)->call('startReply', $discussion->openingPost->id)->set('reply', 'Three')->call('postReply')->assertHasNoErrors();
        $page->call('startReply', $discussion->openingPost->id)->set('reply', 'Four')->call('postReply')->assertHasErrors('body')->assertSee('You have reached the limit');
        $this->assertSame(3, Post::count());

        $this->travel(2)->days();
        $this->thread($this->student, $discussion)->set('reply', 'Four')->call('postReply')->assertHasNoErrors();
    }

    // Subscriptions

    public function test_subscriptions_decide_who_is_told(): void
    {
        $auto = $this->forum(['subscription_mode' => 'auto']);
        Subscriptions::chooseForum($auto, $this->other, false);
        $discussion = Discussions::start($auto, $this->student, 'Topic', 'x');
        $this->assertSame(1, $this->teacher->notifications()->count());
        $this->assertSame(0, $this->other->notifications()->count());

        // One discussion can be followed in a forum that is not.
        Livewire::actingAs($this->other)->test(DiscussionThread::class, ['discussion' => $discussion])->assertSet('subscribed', false)->set('subscribed', true);
        Discussions::reply($discussion, $this->teacher, 'Answer');
        $this->assertSame(1, $this->other->notifications()->count());

        $forced = $this->forum(['subscription_mode' => 'forced']);
        Livewire::test(Board::class, ['activity' => $forced])->set('subscribed', false)->assertForbidden();
        $off = $this->forum(['subscription_mode' => 'disabled']);
        Livewire::test(Board::class, ['activity' => $off])->set('subscribed', true)->assertForbidden();
    }

    public function test_the_subscribe_switch_follows_when_a_reply_subscribes_its_author(): void
    {
        $discussion = Discussions::start($this->forum(), $this->teacher, 'Topic', 'x');

        Livewire::actingAs($this->student)->test(DiscussionThread::class, ['discussion' => $discussion])->assertSet('subscribed', false)
            ->set('reply', 'Me too')->call('postReply')->assertHasNoErrors()->assertSet('subscribed', true);
    }

    public function test_every_forum_page_has_the_same_top(): void
    {
        $forum = $this->forum([], ['title' => 'Night talk']);
        $discussion = Discussions::start($forum, $this->teacher, 'Clear skies', 'x');
        $pages = [route('forums.create', $forum), route('forums.discussion', $discussion), route('forums.reply', $discussion), route('forums.search', $forum)];

        foreach ($pages as $page) {
            $this->actingAs($this->teacher)->get($page)->assertOk()
                ->assertSeeInOrder(['aria-label="Breadcrumb"', e($this->course->code), e($forum->section->title), 'Night talk', '<h1', 'Night talk', route('activities.edit', $forum), '<h2'], false);
            $this->actingAs($this->student)->get($page)->assertOk()->assertDontSee(route('activities.edit', $forum));
        }
    }

    public function test_a_demo_discussion_starts_before_its_last_post(): void
    {
        $forum = $this->forum();
        $people = [$this->teacher, $this->student];

        (function () use ($forum, $people) {
            [$this->teacher, $student] = $people;
            $this->students = collect([$student]);
            $this->discussion($forum, ['Topic', 'x', [[0, 'Answer']]]);
        })->call(new DemoSeeder);

        $discussion = $forum->discussions()->firstOrFail();
        $this->assertTrue($discussion->created_at->lt($discussion->last_post_at));
        $this->assertTrue($discussion->created_at->equalTo($discussion->openingPost->created_at));
    }

    public function test_teachers_manage_subscribers_of_their_own_course_only(): void
    {
        $forum = $this->forum();
        $stranger = User::factory()->create();

        Livewire::actingAs($this->teacher)->test(Subscribers::class, ['activity' => $forum])->assertSee($this->student->name)->assertDontSee($stranger->name)
            ->call('choose', $this->student->id, true);
        $this->assertTrue(Subscriptions::toForum($forum, $this->student));
        Livewire::test(Subscribers::class, ['activity' => $forum])->call('choose', $stranger->id, true)->assertNotFound();
        Livewire::actingAs($this->student)->test(Subscribers::class, ['activity' => $forum])->assertForbidden();
        $this->actingAs($stranger)->get(route('forums.subscribers', $forum))->assertNotFound();
    }

    public function test_the_email_waits_for_the_edit_window_and_is_checked_again_before_it_goes(): void
    {
        $forum = $this->forum();
        $discussion = Discussions::start($forum, $this->student, 'Topic', 'x');
        $post = Discussions::reply($discussion, $this->other, 'Oops');
        $notice = new PostPublished($post);

        $this->assertTrue($notice->withDelay($this->student, 'mail')->isFuture());
        $this->assertTrue($notice->shouldSend($this->student, 'mail'));
        Discussions::removePost($post);
        $this->assertFalse((new PostPublished($post->fresh() ?? Post::withTrashed()->find($post->id)))->shouldSend($this->student, 'mail'));
    }

    // Marks

    public function test_ratings_make_the_mark_of_the_author(): void
    {
        $forum = $this->forum();
        ActivityTypes::get('forum')->save($forum, ['rating_roles' => 'staff', 'rating_max' => 10]);
        $discussion = Discussions::start($forum, $this->student, 'Topic', 'x');
        [$first, $second] = [$discussion->openingPost, Discussions::reply($discussion, $this->student, 'More')];

        $page = $this->thread($this->teacher, $discussion)->call('rate', $first->id, '8')->call('rate', $second->id, '5')->assertSee('Average of ratings: 8 / 10 (1)');
        $grade = fn () => Grade::where('user_id', $this->student->id)->where('grade_item_id', GradeBook::itemFor($forum)->id)->value('points');
        $this->assertSame(6.5, (float) $grade());
        $page->call('rate', $second->id, '')->assertOk();
        $this->assertSame(8.0, (float) $grade());

        $page->call('rate', $first->id, '11')->assertStatus(422);
        $own = Discussions::reply($discussion, $this->teacher, 'Mine');
        $this->thread($this->teacher, $discussion)->call('rate', $own->id, '10')->assertForbidden();

        // Other students see no ratings and give none.
        $this->thread($this->other, $discussion)->assertDontSee('Average of ratings')->call('rate', $first->id, '1')->assertForbidden();
    }

    public function test_whole_forum_grading(): void
    {
        $forum = $this->forum();
        ActivityTypes::get('forum')->save($forum, ['grade_max' => 20]);
        Discussions::start($forum, $this->student, 'Topic', 'My long essay');

        $page = Livewire::actingAs($this->teacher)->test(GradeForum::class, ['activity' => $forum])->assertSee(['My long essay', '1 message', 'No messages']);
        $page->set("marks.{$this->student->id}.points", '21')->call('save', $this->student->id)->assertHasErrors("marks.{$this->student->id}.points");
        $page->set("marks.{$this->student->id}.points", '15')->set("marks.{$this->student->id}.feedback", 'Clear')->call('save', $this->student->id)->assertHasNoErrors();
        $grade = Grade::where('user_id', $this->student->id)->sole();
        $this->assertSame([15.0, 'Clear'], [(float) $grade->points, $grade->feedback]);

        $page->call('save', User::factory()->create()->id)->assertNotFound();
        Livewire::actingAs($this->student)->test(GradeForum::class, ['activity' => $forum])->assertForbidden();
    }

    // Other

    public function test_finishing_by_posting_can_ask_for_several_posts(): void
    {
        $forum = $this->forum(['completion_discussions' => 1, 'completion_replies' => 1], ['completion_rule' => 'submitted']);
        $done = fn () => ActivityCompletion::where('user_id', $this->student->id)->where('activity_id', $forum->id)->exists();

        $discussion = Discussions::start($forum, $this->student, 'Topic', 'x');
        $this->assertFalse($done());
        $reply = Discussions::reply($discussion, $this->student, 'y');
        $this->assertTrue($done());
        $this->assertSame([$this->student->id], (new ForumType)->submitters($forum));
        Discussions::removePost($reply);
        $this->assertFalse($done());
    }

    public function test_search_finds_and_marks_words_safely(): void
    {
        $forum = $this->forum();
        $discussion = Discussions::start($forum, $this->student, 'Volcano trip', 'Bring <b>boots</b> & a map_2');
        Discussions::reply($discussion, $this->other, 'Boots are heavy');

        $this->actingAs($this->other)->get(route('forums.search', ['activity' => $forum, 'search' => 'boots']))->assertOk()
            ->assertSee('2 messages found')->assertSeeHtml('<mark>Boots</mark> are heavy')->assertDontSeeHtml('<b>boots</b>');
        Livewire::test(SearchForum::class, ['activity' => $forum])->set('words', 'volcano map')->assertSee('1 message found')
            ->set('words', '<script>')->assertSee('No messages found');
        $this->actingAs(User::factory()->create())->get(route('forums.search', $forum))->assertNotFound();
    }

    public function test_resetting_and_copying_a_forum(): void
    {
        $forum = $this->forum(['block_period_days' => 2, 'subscription_mode' => 'auto']);
        Discussions::start($forum, $this->student, 'Old', 'x');
        $copy = Activity::factory()->for($this->course)->create(['type' => 'forum']);
        $type = new ForumType;

        $type->duplicate($forum, $copy);
        $this->assertSame([2, 'auto'], [$copy->fresh()->forum->block_period_days, $copy->fresh()->forum->subscription_mode]);
        $this->assertSame(0, $copy->discussions()->count());

        $type->reset($forum);
        $this->assertSame(0, $forum->discussions()->count());
        $this->assertSame(1, Post::count());
    }
}
