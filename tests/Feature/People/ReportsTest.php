<?php

namespace Tests\Feature\People;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Reports\ActivityCompletionReport;
use App\Livewire\Reports\ActivityReport;
use App\Livewire\Reports\Index;
use App\Livewire\Reports\LiveLogs;
use App\Livewire\Reports\Logs;
use App\Livewire\Reports\Participation;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Message;
use App\Models\Post;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

class ReportsTest extends AccessTestCase
{
    /** @param  class-string  $report */
    private function report(string $report, string $as = 'teacher'): Testable
    {
        return Livewire::actingAs($this->people[$as])->test($report, ['course' => $this->course->fresh()]);
    }

    private function views(User $user, Activity $activity, int $times = 1): void
    {
        for ($i = 0; $i < $times; $i++) {
            $this->actingAs($user);
            Audit::log('activity.viewed', $activity, $activity->course);
        }
    }

    public function test_the_list_offers_only_reports_the_person_may_open(): void
    {
        $this->report(Index::class)->assertSee('Live logs')->assertSee('Activity completion')->assertSee('Course participation');
        $this->report(Index::class, 'assistant')->assertDontSee('Live logs')->assertSee('Activity completion');
    }

    public function test_staff_set_and_clear_completion_and_it_shows_who_did(): void
    {
        $quiz = $this->activity('quiz', ['completion_rule' => 'submitted']);

        $page = $this->report(ActivityCompletionReport::class, 'assistant')->assertSee('Not done')->call('override', $quiz->id, $this->student->id);
        $page->assertSee('(set by staff)');
        $this->assertSame($this->people['assistant']->id, ActivityCompletion::sole()->set_by);

        $page->call('override', $quiz->id, $this->student->id);
        $this->assertSame(0, ActivityCompletion::count());
        $this->assertSame(2, AuditEvent::where('name', 'completion.changed')->count());
    }

    public function test_an_override_stays_inside_the_course_and_the_reach_of_the_viewer(): void
    {
        $page = $this->activity(attributes: ['completion_rule' => 'viewed']);
        $foreign = Activity::factory()->page()->create(['completion_rule' => 'viewed']);

        $this->report(ActivityCompletionReport::class)->call('override', $foreign->id, $this->student->id)->assertNotFound();
        $this->report(ActivityCompletionReport::class)->call('override', $page->id, $this->people['other']->id)->assertNotFound();
        $this->report(ActivityCompletionReport::class)->call('override', $page->id, $this->people['assistant']->id)->assertNotFound();

        $this->courseWith(['group_mode' => 'separate', 'group_mode_forced' => true]);
        $this->people['assistant'] = $this->people['assistant']->fresh();
        $this->report(ActivityCompletionReport::class, 'assistant')->assertDontSee($this->student->name)->call('override', $page->id, $this->student->id)->assertNotFound();
        $this->assertSame(0, ActivityCompletion::count());
    }

    public function test_a_mark_below_the_pass_mark_shows_as_not_passed(): void
    {
        $quiz = $this->activity('assignment', ['completion_rule' => 'passed']);
        $item = GradeBook::itemFor($quiz);
        $item->update(['max_points' => 10, 'pass_points' => 5]);
        GradeBook::record($item, $this->student, 3.0, marker: $this->people['teacher']);

        $this->report(ActivityCompletionReport::class)->assertSee('Did not pass');
    }

    public function test_the_completion_report_filters_and_downloads_every_page(): void
    {
        $this->student->update(['name' => 'Ana Lopez']);
        $ben = $this->person(CourseRole::Student);
        $ben->update(['name' => 'Ben Stone']);
        $page = $this->activity(attributes: ['completion_rule' => 'viewed', 'title' => 'Read me']);
        Completion::record($page, $ben, 'viewed');
        $red = Groups::create($this->course, ['name' => 'Red']);
        Groups::add($red, [$ben->id]);

        $this->report(ActivityCompletionReport::class)->set('first', 'A')->assertSee('Ana Lopez')->assertDontSee('Ben Stone');
        $this->report(ActivityCompletionReport::class)->set('group', (string) $red->id)->assertSee('Ben Stone')->assertDontSee('Ana Lopez');
        $this->report(ActivityCompletionReport::class)->set('section', '999999')->assertSee('No activities have completion conditions');

        $file = $this->report(ActivityCompletionReport::class)->call('download', 'csv')->assertFileDownloaded();
        $text = base64_decode($file->effects['download']['content']);
        $this->assertStringContainsString('Read me', $text);
        $this->assertStringContainsString('Ana Lopez', $text);
        $this->assertStringContainsString('Ben Stone', $text);

        $this->courseWith(['completion_enabled' => false]);
        $this->report(ActivityCompletionReport::class)->assertSee('Completion tracking is off');
    }

    public function test_the_reports_do_not_ask_more_questions_for_more_people(): void
    {
        $page = $this->activity(attributes: ['completion_rule' => 'viewed']);
        $count = function (string $report) use ($page): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $open = $this->report($report);
            $report === Participation::class && $open->set('activityId', $page->id);

            return count(DB::getQueryLog());
        };
        $reports = [ActivityCompletionReport::class, Participation::class, Logs::class, ActivityReport::class];

        $this->views($this->student, $page);
        $before = array_map($count, $reports);

        for ($i = 0; $i < 8; $i++) {
            $this->views($this->person(CourseRole::Student), $page);
        }

        foreach (array_map($count, $reports) as $i => $after) {
            $this->assertLessThanOrEqual($before[$i] + 2, $after, $reports[$i]);
        }
    }

    public function test_participation_lists_people_who_did_nothing_and_writes_to_them(): void
    {
        $idle = $this->person(CourseRole::Student);
        $activity = $this->activity('assignment');
        $this->views($this->student, $activity, 3);
        Submission::factory()->submitted()->for($activity)->for($this->student)->create();

        $page = $this->report(Participation::class)->set('activityId', $activity->id)
            ->assertSee('Yes (3)')->assertSee($idle->name)->assertDontSee($this->people['assistant']->name);
        $page->set('action', 'posts')->assertSee('Yes (1)');

        $page->call('selectIdle')->assertSet('selected', [$idle->id])->set('message', 'Please start')->call('sendMessage')->assertHasNoErrors();
        $this->assertTrue(Message::sole()->conversation->members->contains($idle));

        $page->set('selected', [$this->people['other']->id])->set('message', 'Hello')->call('sendMessage')->assertHasErrors('message');

        $this->travel(5)->days();
        $this->report(Participation::class)->set(['activityId' => $activity->id, 'period' => '2'])->assertDontSee('Yes (');
    }

    public function test_the_activity_report_counts_views_and_people(): void
    {
        $page = $this->activity(attributes: ['title' => 'Read me']);
        $this->views($this->student, $page, 2);
        $this->views($this->people['assistant'], $page);

        $this->report(ActivityReport::class)->assertSee('Read me')->assertSee('3 views by 2 people');
    }

    public function test_logs_are_filtered_and_stay_inside_the_course(): void
    {
        $page = $this->activity(attributes: ['title' => 'Read me']);
        $this->views($this->student, $page);
        Audit::log('group.member_added', null, $this->course, ['name' => 'Red']);
        Audit::log('group.updated', null, $this->course, ['name' => 'Blue']);
        Audit::log('group.deleted', null, Course::factory()->create(), ['name' => 'Elsewhere']);

        $names = fn (array $filters) => array_column($this->report(Logs::class)->set($filters)->viewData('rows'), 'event');

        $this->assertCount(3, $names([]));
        $this->assertSame(['Activity viewed'], $names(['action' => 'view']));
        $this->assertSame(['Group member added'], $names(['action' => 'create']));
        $this->assertSame(['Group updated'], $names(['action' => 'update']));
        $this->assertSame([], $names(['action' => 'delete']));
        $this->assertSame(['Activity viewed'], $names(['activityId' => (string) $page->id]));
        $this->assertSame([], $names(['person' => (string) $this->people['teacher']->id]));
        $this->assertSame([], $names(['day' => now()->subWeek()->format('Y-m-d')]));
        $this->report(Logs::class)->assertSee('Read me')->assertDontSee('Elsewhere');

        $text = base64_decode($this->report(Logs::class)->call('download', 'csv')->effects['download']['content']);
        $this->assertStringContainsString(',-,', $text);
        $this->assertStringNotContainsString("'-", $text);
        $this->assertStringContainsString('Read me', $text);
        $this->assertStringNotContainsString('Elsewhere', $text);
    }

    public function test_the_log_keeps_the_names_of_anonymous_work_hidden(): void
    {
        $this->student->update(['name' => 'Ana Lopez']);
        $assignment = $this->activity('assignment', settings: ['blind' => true]);
        $work = Submission::factory()->submitted()->for($assignment)->for($this->student)->create();
        $this->actingAs($this->student);
        Audit::log('submission.submitted', $work, $this->course);

        $rows = $this->report(Logs::class)->viewData('rows');
        $this->assertSame(['Name hidden', 'Name hidden'], [$rows[0]['who'], $rows[0]['affected']]);

        $assignment->assignment->update(['revealed_at' => now()]);
        $rows = $this->report(Logs::class)->viewData('rows');
        $this->assertSame(['Ana Lopez', 'Ana Lopez'], [$rows[0]['who'], $rows[0]['affected']]);
    }

    public function test_live_logs_can_pause(): void
    {
        $this->views($this->student, $this->activity());

        $this->report(LiveLogs::class)->assertSee('Activity viewed')->assertSeeHtml('wire:poll.30s')
            ->toggle('paused')->assertDontSeeHtml('wire:poll.30s');
    }

    public function test_logs_are_filtered_by_activity_level_and_origin(): void
    {
        $essay = $this->activity('assignment', ['title' => 'Essay']);
        $forum = $this->activity('forum', ['title' => 'Chat']);
        $this->views($this->student, $essay);
        Audit::log('submission.submitted', Submission::factory()->submitted()->for($essay)->for($this->student)->create(), $this->course);
        $this->actingAs($this->people['teacher']);
        GradeBook::record(GradeBook::itemFor($essay), $this->student, 50.0, marker: $this->people['teacher']);
        $post = Post::factory()->for(Discussion::factory()->for($forum))->for($this->student)->create();
        Audit::log('post.removed', $post, $this->course);
        Audit::log('group.updated', null, $this->course);
        Auth::logout();
        Audit::log('course.restored', $this->course, $this->course);

        $names = fn (array $filters) => array_column($this->report(Logs::class)->set($filters)->viewData('rows'), 'event');

        $this->assertEqualsCanonicalizing(['Activity viewed', 'Submission submitted', 'Grade changed'], $names(['activityId' => (string) $essay->id]));
        $this->assertSame(['Post removed'], $names(['activityId' => (string) $forum->id]));
        $this->assertEqualsCanonicalizing(['Activity viewed', 'Submission submitted'], $names(['level' => 'participating']));
        $this->assertEqualsCanonicalizing(['Grade changed', 'Post removed', 'Course restored'], $names(['level' => 'teaching']));
        $this->assertSame(['Group updated'], $names(['level' => 'other']));
        $this->assertSame(['Course restored'], $names(['origin' => 'cli']));
        $this->assertCount(5, $names(['origin' => 'web']));
        $this->assertCount(6, $names(['origin' => 'nonsense', 'level' => 'nonsense']));
    }
}
