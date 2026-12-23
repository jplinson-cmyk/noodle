<?php

namespace Tests\Feature\Assignments;

use App\Assignments\Submissions;
use App\Enums\CompletionRule;
use App\Enums\SubmissionStatus;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Grade;
use App\Models\Group;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Http\UploadedFile;

/** Students submit in groups. */
class TeamWorkTest extends AssignmentTestCase
{
    private Group $team;

    private User $outsider;

    protected function setUp(): void
    {
        parent::setUp();

        $this->activity->assignment->update(['team_submission' => true]);
        $this->activity->update(['completion_rule' => CompletionRule::Submitted]);
        $this->team = $this->group($this->student, $this->classmate);
        $this->outsider = User::factory()->enrolledIn($this->course)->create(['name' => 'Cleo Third']);
        $this->group($this->outsider);
    }

    public function test_members_share_one_draft_and_one_submission(): void
    {
        $this->home()->set('body', 'Our text')->set('uploads', [UploadedFile::fake()->createWithContent('ours.txt', 'x')])->call('saveDraft')->assertHasNoErrors();
        $this->home($this->classmate)->assertSee('Our text')->assertSee($this->team->name)->call('submit')->assertHasNoErrors()->assertSee('Submitted for grading');

        $work = Submission::sole();
        $this->assertSame([$this->team->id, SubmissionStatus::Submitted], [$work->group_id, $work->status]);
        $this->assertEqualsCanonicalizing([$this->student->id, $this->classmate->id], ActivityCompletion::pluck('user_id')->all());

        $this->home($this->outsider)->assertDontSee('Our text')->assertSee('Not submitted');
        $this->actingAs($this->classmate)->get(route('files.show', $work->files->first()))->assertOk();
        $this->actingAs($this->outsider)->get(route('files.show', $work->files->first()))->assertNotFound();
    }

    public function test_every_member_has_to_submit_when_asked(): void
    {
        $this->activity->assignment->update(['team_all_submit' => true]);

        $this->home()->set('body', 'Our text')->call('submit')->assertHasNoErrors()->assertSee('Ben Second')->assertSee('still have to submit');
        $this->assertSame(SubmissionStatus::Draft, Submission::sole()->status);

        // Changing the text asks everybody again.
        $this->home($this->classmate)->set('body', 'Changed')->call('saveDraft');
        $this->home($this->classmate)->call('submit');
        $this->assertSame(SubmissionStatus::Draft, Submission::sole()->status);

        $this->home()->call('submit');
        $this->assertSame([SubmissionStatus::Submitted, 'Changed'], [Submission::sole()->status, Submission::sole()->body]);
    }

    public function test_each_member_keeps_their_own_feedback_on_an_earlier_attempt(): void
    {
        $this->activity->gradeItem->update(['is_visible' => true]);
        $first = $this->sent(values: ['group_id' => $this->team->id]);
        Submissions::mark($first, $this->teacher, 40, 'For all of you');
        Submissions::mark($first->fresh(), $this->teacher, 45, 'For Ben alone', only: $this->classmate);
        $this->travel(1)->hours();
        Submissions::submit($second = Submissions::reopen($first->fresh(), 'Again'));
        $this->travel(1)->hours();
        Submissions::mark($second->fresh(), $this->teacher, 90, 'Much better');

        $this->home()->assertSeeInOrder(['Much better', 'Previous attempts', '40.00', 'For all of you'])->assertDontSee('For Ben alone');
        $this->home($this->classmate)->assertSeeInOrder(['Much better', 'Previous attempts', '45.00', 'For Ben alone'])->assertDontSee('For all of you');
        $this->assertStringNotContainsString('For ', AuditEvent::all()->toJson());

        // What an older version keeps is no mark that waits, so showing the names later does not bring it back.
        $this->activity->assignment->update(['blind' => true]);
        Submissions::revealNames($this->activity->fresh(), $this->teacher);
        $this->assertSame(['Much better'], Grade::pluck('feedback')->unique()->all());
        $this->assertEquals([90, 90], Grade::pluck('points')->all());
    }

    public function test_people_without_exactly_one_group_are_told(): void
    {
        $loner = User::factory()->enrolledIn($this->course)->create();
        $this->home($loner)->set('body', 'alone')->call('saveDraft')->assertHasNoErrors();

        $this->activity->assignment->update(['team_require_group' => true]);
        $this->home($loner)->assertSee('You are not in a group')->set('body', 'alone')->call('saveDraft')->assertHasErrors('submission');

        $this->group($this->student);
        $this->home()->assertSee('more than one group')->set('body', 'x')->call('submit')->assertHasErrors('submission');
    }

    public function test_the_mark_goes_to_the_whole_group_or_to_one_member(): void
    {
        $this->home()->set('body', 'Our text')->call('submit');
        $work = Submission::sole();

        $this->marking($work)->assertSee($this->team->name)->set('points', '70')->call('save')->assertHasNoErrors();
        $this->assertEquals([70, 70], Grade::whereNotNull('points')->pluck('points')->map(fn ($points) => (float) $points)->all());

        $this->grader($this->classmate)->set('points', '50')->set('wholeGroup', false)->call('save')->assertHasNoErrors();
        $this->assertEquals(50, Grade::where('user_id', $this->classmate->id)->value('points'));
        $this->assertEquals(70, Grade::where('user_id', $this->student->id)->value('points'));
        $this->assertSame(0, Grade::where('user_id', $this->outsider->id)->whereNotNull('points')->count());
    }

    public function test_the_list_shows_every_member_and_counts_the_group_once(): void
    {
        $this->home()->set('body', 'Our text')->call('submit');

        $this->listing()->set('show', 'to_mark')->assertSee(['Ada First', 'Ben Second', $this->team->name])->assertDontSee('Cleo Third');
        $this->home($this->teacher)->assertSeeInOrder(['Groups that submitted', '1', 'Needs grading', '1']);

        // Reverting both members reverts the one submission once.
        $this->listing()->set('selected', [(string) $this->student->id, (string) $this->classmate->id])->set('bulk', 'draft')->call('applyToSelected')->assertHasNoErrors();
        $this->assertSame(SubmissionStatus::Draft, Submission::sole()->status);
    }

    public function test_a_marker_in_the_group_does_not_mark_it(): void
    {
        $manager = User::factory()->manager()->enrolledIn($this->course)->create();
        Groups::add($this->team, [$manager->id]);
        $this->home()->set('body', 'Our text')->call('submit');

        $this->actingAs($manager->fresh())->get(route('assignments.mark', Submission::sole()))->assertForbidden();
    }

    public function test_a_newer_version_belongs_to_the_group_too(): void
    {
        $this->home()->set('body', 'One')->call('submit');
        $this->home($this->classmate)->call('startAgain')->set('body', 'Two')->call('sendAgain')->assertHasNoErrors();

        $this->assertSame(2, Submissions::current($this->activity->fresh(), $this->student->fresh())->number);
        $this->assertSame(1, Submissions::toMark($this->activity)->count());
    }

    public function test_an_extension_counts_for_every_member_of_the_group(): void
    {
        $this->activity->update(['due_at' => now()->subDay(), 'closes_at' => now()->subHour()]);
        Submissions::extend($this->activity, $this->student, now()->addDay());
        $url = route('activities.show', $this->activity);

        foreach ([$this->student, $this->classmate] as $member) {
            $this->actingAs($member->fresh())->get($url)->assertOk()->assertSee('Extension due date')->assertSee('Add submission')->assertDontSee('This is closed');
            $this->assertSame(1, Activity::openTo($member->fresh())->count());
        }

        $this->actingAs($this->outsider->fresh())->get($url)->assertOk()->assertSee('This is closed')->assertDontSee('Add submission');
        $this->assertSame(0, Activity::openTo($this->outsider->fresh())->count());
    }

    public function test_a_group_that_cannot_change_is_reported_for_every_member(): void
    {
        $this->home()->set('body', 'Our text')->call('submit');
        Submissions::reopen(Submission::sole(), 'Try again');

        $this->listing()->set('selected', [(string) $this->student->id, (string) $this->classmate->id])->set('bulk', 'draft')->call('applyToSelected')
            ->assertDispatched('toast-show', fn (string $event, array $data) => str_contains($data['slots']['text'], 'Changed 0 of 2'));
    }
}
