<?php

namespace Tests\Feature\Social;

use App\Enums\CourseRole;
use App\Forums\Digests;
use App\Forums\Discussions;
use App\Forums\Ratings;
use App\Forums\Subscriptions;
use App\Forums\Tracking;
use App\Groups\Groups;
use App\Livewire\Content\EditActivity;
use App\Livewire\Forums\Board;
use App\Livewire\Forums\DiscussionThread;
use App\Livewire\Forums\GradeForum;
use App\Livewire\Forums\SearchForum;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Grade;
use App\Models\Group;
use App\Models\Grouping;
use App\Models\Scale;
use App\Models\User;
use App\Notifications\Forums\ForumDigest;
use App\Support\Preferences;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\TestCase;

/** What is read, what stays hidden, what moves, and how many queries it takes. */
class ForumReviewTest extends TestCase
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

    private function board(User $as, Activity $forum): Testable
    {
        return Livewire::actingAs($as)->test(Board::class, ['activity' => $forum->fresh()]);
    }

    /** The number of queries of a second visit, because the first one also reads what a person keeps. */
    private function queries(callable $visit): int
    {
        $visit();
        DB::flushQueryLog();
        DB::enableQueryLog();
        $visit();
        DB::disableQueryLog();

        return count(DB::getQueryLog());
    }

    public function test_only_the_posts_on_the_page_shown_are_marked_as_read(): void
    {
        $forum = $this->forum();
        $discussion = Discussions::start($forum, $this->other, 'Long', 'Opening');
        foreach (range(1, 30) as $n) {
            Discussions::reply($discussion, $this->other, "Reply number {$n}.");
        }
        $unread = fn (User $user) => (int) Tracking::unread($forum, $user->fresh())->sum();
        $this->assertSame(31, $unread($this->student));

        $page = $this->thread($this->student, $discussion)->assertSee('Reply number 25.')->assertDontSee('Reply number 26.');
        $this->assertSame(5, $unread($this->student));

        // The marks stay while the page is open, and are gone the next time.
        $page->assertCount('unread', 26)->call('star', true)->assertCount('unread', 26)->call('gotoPage', 2)->assertCount('unread', 31);
        $this->assertSame(0, $unread($this->student));
        $this->thread($this->student, $discussion)->assertSet('unread', []);

        // Newest first: the first page says nothing about the older posts.
        Preferences::set($this->teacher, 'forum_displaymode', 'flat-newest');
        $this->thread($this->teacher, $discussion)->assertSee('Reply number 30.');
        $this->assertSame(5, $unread($this->teacher));

        // Writing is not reading.
        $writer = $this->member();
        Discussions::reply($discussion, $writer, 'Hello');
        $this->assertSame(31, $unread($writer));
    }

    public function test_marking_as_read_takes_what_this_person_may_see_and_old_marks_are_cleared(): void
    {
        $forum = $this->forum();
        $first = Discussions::start($forum, $this->other, 'One', 'x');
        Discussions::reply($first, $this->other, 'y');
        Discussions::start($forum, $this->other, 'Two', 'x');

        $this->board($this->student, $forum)->call('markRead', $first->id);
        $this->assertSame(1, (int) Tracking::unread($forum, $this->student)->sum());
        $this->board($this->student, $forum)->call('markAllRead');
        $this->assertSame(0, (int) Tracking::unread($forum, $this->student)->sum());
        $this->assertSame(3, DB::table('post_reads')->count());

        $this->travel(15)->days();
        Tracking::prune();
        $this->assertSame(0, DB::table('post_reads')->count());
        $this->assertSame(0, (int) Tracking::unread($forum, $this->student)->sum());
    }

    public function test_a_q_and_a_forum_does_not_give_away_who_answered(): void
    {
        $forum = $this->forum(['type' => 'qanda']);
        $question = Discussions::start($forum, $this->teacher, 'Why is the sky blue?', 'Explain');
        Discussions::reply($question, $this->other, 'Scattered light');

        // One unread: the question itself.
        $this->assertSame(1, (int) Tracking::unread($forum, $this->student)->sum());
        $this->board($this->student, $forum)->assertSee(['no replies', '1 unread'])->assertDontSee([$this->other->name, '1 reply']);
        $this->board($this->teacher, $forum)->assertSee([$this->other->name, '1 reply']);

        $mine = Discussions::reply($question, $this->student, 'Because of the sea');
        $this->board($this->student, $forum)->assertSee('1 reply')->assertDontSee($this->other->name);

        // A teacher can still answer in private meanwhile, and that student reads it.
        Discussions::reply($question, $this->teacher, 'Look at page 4', $mine, ['private' => true]);
        $this->thread($this->student, $question)->assertSee('Look at page 4')->assertDontSee('Scattered light');

        // Answers that were hidden on that visit are new once they show.
        $this->travel(31)->minutes();
        $this->assertSame(1, (int) Tracking::unread($forum, $this->student)->sum());
        $this->board($this->student, $forum)->assertSee('2 replies');
        $this->thread($this->student, $question)->assertSee('Scattered light');
    }

    public function test_only_a_standard_forum_becomes_an_announcements_board(): void
    {
        foreach (['single', 'eachuser', 'qanda', 'blog'] as $type) {
            $forum = $this->forum(['type' => $type, 'students_can_start' => false]);
            $discussion = Discussions::start($forum, $this->teacher, 'Topic', 'x');

            $this->assertTrue($this->student->can('reply', $discussion), $type);
            $this->assertFalse($this->student->can('create', [Discussion::class, $forum]), $type);
            $this->assertTrue(Subscriptions::canChoose($forum), $type);
        }

        $board = $this->forum(['students_can_start' => false]);
        $this->assertFalse($this->student->can('reply', Discussions::start($board, $this->teacher, 'News', 'x')));
        $this->assertFalse(Subscriptions::canChoose($board));
    }

    public function test_the_discussion_of_a_single_forum_cannot_be_moved_or_removed(): void
    {
        $forum = $this->forum(['type' => 'single']);
        $target = $this->forum();
        $discussion = Discussions::start($forum, $this->teacher, 'Topic', 'x');

        $this->thread($this->teacher, $discussion)->assertDontSee(['Delete discussion', 'Move this discussion'])->call('removeDiscussion')->assertForbidden();
        $this->thread($this->teacher, $discussion)->call('move', $target->id)->assertForbidden();
        $this->board($this->teacher, $forum)->call('removeDiscussion', $discussion->id)->assertForbidden();
        $this->board($this->teacher, $forum)->call('move', $discussion->id, $target->id)->assertForbidden();

        $this->assertNotSoftDeleted($discussion);
        $this->assertSame($forum->id, $discussion->fresh()->activity_id);
    }

    public function test_a_move_keeps_the_rules_of_the_other_forum(): void
    {
        $forum = $this->forum(activity: ['group_mode' => 'separate']);
        $group = Group::factory()->for($this->course)->create();
        $grouped = Discussions::start($forum, $this->student, 'For the group', 'x', ['group_id' => $group->id]);

        $each = $this->forum(['type' => 'eachuser']);
        Discussions::start($each, $this->student, 'Mine already', 'x');
        $this->board($this->teacher, $forum)->call('move', $grouped->id, $each->id)->assertHasErrors('forum')->assertSee('already has a discussion there');

        // A group that the other forum does not work with would hide the discussion from its own group.
        $elsewhere = $this->forum(activity: ['group_mode' => 'separate', 'grouping_id' => Grouping::factory()->for($this->course)->create()->id]);
        $this->thread($this->teacher, $grouped)->call('move', $elsewhere->id)->assertHasErrors('forum');
        $this->assertSame([$forum->id, $group->id], [$grouped->fresh()->activity_id, $grouped->fresh()->group_id]);

        // Without groups it is for everyone, so everyone can answer.
        $open = $this->forum();
        $this->board($this->teacher, $forum)->call('move', $grouped->id, $open->id)->assertHasNoErrors();
        $this->assertNull($grouped->fresh()->group_id);
        $this->assertTrue($this->other->can('reply', $grouped->fresh()));
    }

    public function test_moving_and_removing_a_discussion_change_who_has_finished_and_the_rated_mark(): void
    {
        $forum = $this->forum(['rating_roles' => 'staff'], ['completion_rule' => 'submitted']);
        $target = $this->forum(activity: ['completion_rule' => 'submitted']);
        $done = fn (Activity $activity) => ActivityCompletion::where('activity_id', $activity->id)->orderBy('user_id')->pluck('user_id')->all();
        $points = fn () => Grade::where('user_id', $this->student->id)->value('points');

        $first = Discussions::start($forum, $this->student, 'First', 'x');
        Discussions::reply($first, $this->other, 'y');
        $second = Discussions::start($forum, $this->student, 'Second', 'x');
        Ratings::rate($first->openingPost, $this->teacher, 40);
        Ratings::rate($second->openingPost, $this->teacher, 80);
        $this->assertSame([$this->student->id, $this->other->id], $done($forum));
        $this->assertEquals(60, $points());

        Discussions::remove($first);
        $this->assertSame([$this->student->id], $done($forum));
        $this->assertEquals(80, $points());

        Discussions::move($second, $target);
        $this->assertSame([[], [$this->student->id]], [$done($forum), $done($target)]);
        $this->assertNull($points());
    }

    public function test_a_thread_with_groups_and_ratings_runs_no_query_for_each_post(): void
    {
        $grouping = Grouping::factory()->for($this->course)->create();
        $group = Group::factory()->for($this->course)->create();
        $grouping->groups()->attach($group);
        Groups::add($group, [$this->student->id, $this->other->id]);
        $forum = $this->forum(['rating_roles' => 'all'], ['group_mode' => 'separate', 'grouping_id' => $grouping->id]);
        $discussion = Discussions::start($forum, $this->student, 'Topic', 'x', ['group_id' => $group->id]);
        Discussions::reply($discussion, $this->other, 'One');
        $visit = fn () => $this->thread($this->student->fresh(), $discussion);

        $few = $this->queries($visit);
        foreach (range(1, 8) as $n) {
            Discussions::reply($discussion, $n % 2 ? $this->student : $this->other, "More {$n}");
        }

        $this->assertSame($few, $this->queries($visit));
    }

    public function test_the_buttons_of_a_post_say_what_the_policy_says(): void
    {
        foreach (['staff', 'all'] as $raters) {
            $forum = $this->forum(['rating_roles' => $raters]);
            $discussion = Discussions::start($forum, $this->student, 'Topic', 'x');
            $old = Discussions::reply($discussion, $this->student, 'Old');
            $this->travel(40)->minutes();
            Discussions::reply($discussion, $this->student, 'Recent');
            Discussions::reply($discussion, $this->teacher, 'For you', $old, ['private' => true]);
            Discussions::removePost(Discussions::reply($discussion, $this->other, 'Rude'));

            foreach ([false, true] as $locked) {
                Discussions::lock($discussion, $locked);

                foreach ([$this->student, $this->other, $this->teacher] as $person) {
                    $page = $this->thread($person, $discussion);
                    $this->assertGreaterThanOrEqual(3, count($page->viewData('posts')));

                    foreach ($page->viewData('posts') as $post) {
                        $allowed = array_values(array_filter(['update', 'delete', 'reply', 'rate'], fn (string $ability) => $person->can($ability, $post->fresh())));
                        $this->assertSame($allowed, $page->viewData('buttons')[$post->id], "{$post->body}, {$raters}");
                    }
                }
            }
        }
    }

    public function test_searching_a_q_and_a_forum_runs_no_query_for_each_match(): void
    {
        $forum = $this->forum(['type' => 'qanda']);
        $ask = fn (int $n) => Discussions::reply(Discussions::start($forum, $this->teacher, "Question {$n}", 'About light'), $this->other, 'Scattered light');
        $visit = fn () => Livewire::actingAs($this->student->fresh())->test(SearchForum::class, ['activity' => $forum])->set('words', 'light');
        $ask(1);

        $few = $this->queries($visit);
        array_map($ask, range(2, 7));

        $this->assertSame($few, $this->queries($visit));
        $visit()->assertSee('7 messages found')->assertDontSee('Scattered');
    }

    public function test_the_daily_summary_runs_no_query_for_each_post_and_keeps_hidden_posts_out(): void
    {
        Notification::fake();
        $forum = $this->forum(['subscription_mode' => 'auto']);
        $questions = $this->forum(['type' => 'qanda', 'subscription_mode' => 'auto']);
        $left = $this->forum(['subscription_mode' => 'auto']);
        Subscriptions::chooseForum($left, $this->student, false);
        Preferences::set($this->student, 'forum_digest', 'full');
        $write = function (int $posts) use ($forum, $questions, $left): void {
            foreach (range(1, $posts) as $n) {
                Discussions::reply(Discussions::start($forum, $this->other, "Topic {$n}", 'x'), $this->teacher, 'y');
                Discussions::reply(Discussions::start($questions, $this->teacher, "Question {$n}", 'x'), $this->other, 'Not for you yet');
                Discussions::start($left, $this->other, 'Not followed', 'x');
            }
            $this->travel(1)->hours();
        };
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Digests::send();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $write(1);
        $count();
        $write(1);
        $few = $count();
        $write(5);
        $this->assertSame($few, $count());

        Notification::assertSentTo($this->student, ForumDigest::class, fn (ForumDigest $digest) => $digest->posts->count() === 15
            && $digest->posts->doesntContain('body', 'Not for you yet') && $digest->posts->doesntContain(fn ($post) => $post->discussion->title === 'Not followed'));
    }

    public function test_the_course_page_can_ask_for_all_its_forums_at_once(): void
    {
        $plain = $this->forum();
        $questions = $this->forum(['type' => 'qanda']);
        $quiet = $this->forum();
        $untracked = $this->forum(['read_tracking' => 'off']);
        foreach ([$plain, $questions, $untracked] as $forum) {
            Discussions::reply(Discussions::start($forum, $this->teacher, 'Topic', 'x'), $this->other, 'y');
        }
        $forums = Activity::whereKey([$plain->id, $questions->id, $quiet->id, $untracked->id])->with(['forum', 'course'])->get();

        $this->assertEquals([$plain->id => 2, $questions->id => 1], Tracking::unreadIn($forums, $this->student->fresh())->all());
        $this->assertSame([], Tracking::unreadIn($forums->whereIn('id', [$untracked->id]), $this->student)->all());
    }

    public function test_whole_forum_grading_with_a_scale(): void
    {
        $scale = Scale::create(['course_id' => $this->course->id, 'name' => 'Effort', 'words' => ['Weak', 'Good', 'Great']]);
        $foreign = Scale::create(['course_id' => Course::factory()->create()->id, 'name' => 'Not here', 'words' => ['No', 'Yes']]);
        $forum = $this->forum();
        $edit = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $forum->fresh()]);

        $edit()->set('settings.grade_type', 'scale')->assertSee('Effort')->assertDontSee('Not here')
            ->call('save')->assertHasErrors('settings.scale_id')
            ->set('settings.scale_id', (string) $foreign->id)->call('save')->assertHasErrors('settings.scale_id')
            ->set('settings.scale_id', (string) $scale->id)->call('save')->assertHasNoErrors();
        $this->assertSame('scale', $forum->fresh()->forum->gradeType());

        $page = Livewire::test(GradeForum::class, ['activity' => $forum->fresh()])->assertSee(['Weak', 'Great'])->assertDontSee('Mark out of');
        $page->set("marks.{$this->student->id}.points", '4')->call('save', $this->student->id)->assertHasErrors("marks.{$this->student->id}.points")
            ->set("marks.{$this->student->id}.points", '3')->call('save', $this->student->id)->assertHasNoErrors();
        $grade = Grade::where('user_id', $this->student->id)->sole();
        $this->assertSame('Great', $grade->gradeItem->scale->words[(int) $grade->points - 1]);

        // The word given would mean something else on another scale, so the type stays.
        $edit()->assertSet('settings.grade_type', 'scale')->set('settings.grade_type', 'none')->call('save')->assertHasErrors('settings.grade_type');
    }

    public function test_whole_forum_grading_with_points_can_have_a_pass_mark(): void
    {
        $forum = $this->forum();
        $edit = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $forum->fresh()]);

        $edit()->assertSet('settings.grade_type', 'none')->set('settings.grade_type', 'value')->call('save')->assertHasErrors('settings.grade_max')
            ->set('settings.grade_max', '20')->set('settings.pass_points', '21')->call('save')->assertHasErrors('settings.pass_points')
            ->set('settings.pass_points', '12.5')->call('save')->assertHasNoErrors();
        $this->assertEquals([20, 12.5], array_map(floatval(...), array_values($forum->fresh()->gradeItem->only('max_points', 'pass_points'))));

        $edit()->assertSet('settings.pass_points', '12.5')->set('settings.rating_roles', 'staff')->call('save')->assertHasErrors('settings.grade_type')
            ->set('settings.grade_type', 'none')->set('settings.rating_roles', 'none')->call('save')->assertHasNoErrors();
        $this->actingAs($this->teacher)->get(route('forums.grade', $forum))->assertNotFound();
    }

    public function test_what_people_had_read_before_is_kept_when_marks_move_to_posts(): void
    {
        $discussion = Discussions::start($this->forum(), $this->teacher, 'Topic', 'x');
        $seen = Discussions::reply($discussion, $this->other, 'seen');
        $own = Discussions::reply($discussion, $this->student, 'own');
        Discussions::reply($discussion, $this->other, 'new');
        $migration = require database_path('migrations/2026_02_01_120400_track_reading_by_post.php');

        $migration->down();
        DB::table('discussion_reads')->insert(['discussion_id' => $discussion->id, 'user_id' => $this->student->id, 'last_post_id' => $own->id, 'created_at' => now(), 'updated_at' => now()]);
        $migration->up();

        $this->assertEqualsCanonicalizing([$discussion->openingPost->id, $seen->id], DB::table('post_reads')->where('user_id', $this->student->id)->pluck('post_id')->all());
        $this->assertSame(1, (int) Tracking::unread($discussion->activity, $this->student)->sum());

        $migration->down();
        $this->assertSame($seen->id, (int) DB::table('discussion_reads')->sole()->last_post_id);
        $migration->up();
    }
}
