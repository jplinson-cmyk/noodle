<?php

namespace Tests\Feature\Assignments;

use App\Assignments\Submissions;
use App\Enums\CompletionRule;
use App\Enums\SubmissionStatus;
use App\Files\FileStore;
use App\Livewire\Assignments\SubmissionComments;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AssignmentOverride;
use App\Models\Submission;
use App\People\RoleSwitch;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;

/** The settings that decide what a student may hand in, and when. */
class SubmissionRulesTest extends AssignmentTestCase
{
    public function test_the_buttons_follow_the_state_of_the_work(): void
    {
        $this->home()->assertSee('Add submission')->assertDontSee('Edit submission')
            ->call('startEditing')->assertSee('Save changes')->set('body', 'My text')->call('saveDraft')
            ->assertSee(['Edit submission', 'Remove submission', 'Submit assignment'])->assertDontSee('Add submission');

        $this->home()->call('startEditing')->set('body', 'Other text')->call('cancelEditing')->assertSet('editing', false);
        $this->assertSame('My text', $this->work()->body);

        $this->home()->call('submit')->assertHasNoErrors()->assertSee('Submitted for grading')->assertDontSee(['Edit submission', 'Add submission']);
        $this->assertSame('My text', $this->work()->body);
    }

    public function test_removing_a_draft_empties_it_but_keeps_an_extension(): void
    {
        Submissions::extend($this->activity, $this->student, now()->addMonth());
        $this->home()->set('body', 'text')->set('uploads', [UploadedFile::fake()->createWithContent('a.txt', 'a')])->call('saveDraft')
            ->call('removeWork')->assertHasNoErrors()->assertSee('Add submission');

        $this->assertTrue($this->work()->fresh('files')->isEmpty());
        $this->assertNotNull($this->work()->extended_until);

        $this->sent($this->classmate);
        $this->home($this->classmate)->call('removeWork')->assertForbidden();
    }

    public function test_without_the_submit_step_saving_sends_and_sent_work_can_be_edited(): void
    {
        $this->activity->update(['completion_rule' => CompletionRule::Submitted]);
        $this->activity->assignment->update(['require_submit' => false]);

        $this->home()->set('body', 'First')->call('saveDraft')->assertHasNoErrors()->assertSee('Submitted for grading')->assertSee('Edit submission');
        $this->assertSame(SubmissionStatus::Submitted, $this->work()->status);
        $this->assertSame(1, ActivityCompletion::count());

        $this->home()->call('startEditing')->assertSet('body', 'First')->set('body', 'Second')->call('saveDraft')->assertHasNoErrors();
        $this->assertSame([1, 'Second'], [Submission::count(), $this->work()->body]);

        $this->home()->set('body', '  ')->call('saveDraft')->assertHasErrors('body');

        // A hidden mark stops changes, and the page does not say there is one.
        $before = strip_tags($this->home()->html());
        Submissions::mark($this->work(), $this->teacher, 40, null);
        $this->assertSame($before, strip_tags($this->home()->html()));
        $this->home()->call('startEditing')->assertHasErrors('submission');
        $this->home()->set('body', 'Third')->call('saveDraft')->assertHasErrors('submission');
        $this->home()->call('removeWork')->assertHasErrors('submission');
        $this->assertSame('Second', $this->work()->body);
    }

    public function test_removing_sent_work_takes_the_completion_back(): void
    {
        $this->activity->update(['completion_rule' => CompletionRule::Submitted]);
        $this->activity->assignment->update(['require_submit' => false]);

        $this->home()->set('body', 'First')->call('saveDraft')->call('removeWork')->assertHasNoErrors();

        $this->assertSame(0, ActivityCompletion::count());
        $this->assertSame(SubmissionStatus::Draft, $this->work()->status);
    }

    public function test_the_statement_must_be_accepted(): void
    {
        $this->activity->assignment->update(['require_statement' => true]);

        $this->home()->set('body', 'text')->call('submit')->assertHasErrors('statement')
            ->set('statement', true)->call('submit')->assertHasNoErrors();
        $this->assertSame(SubmissionStatus::Submitted, $this->work()->status);

        $this->home()->call('startAgain')->set('body', 'newer')->call('sendAgain')->assertHasErrors('statement');
    }

    public function test_word_limit_file_types_and_file_size_are_checked_on_the_server(): void
    {
        $this->activity->assignment->update(['word_limit' => 3, 'file_types' => 'pdf, docx', 'max_file_mb' => 1]);

        $this->home()->set('body', 'one two three four')->call('saveDraft')->assertHasErrors('body')
            ->set('body', "one\ntwo  three")->call('saveDraft')->assertHasNoErrors();
        $this->home()->set('uploads', [UploadedFile::fake()->createWithContent('a.txt', 'a')])->call('saveDraft')->assertHasErrors('uploads.0');
        $this->home()->set('uploads', [UploadedFile::fake()->create('big.pdf', 1500, 'application/pdf')])->call('saveDraft')->assertHasErrors('uploads.0');
        $this->home()->set('uploads', [UploadedFile::fake()->create('ok.pdf', 900, 'application/pdf')])->call('saveDraft')->assertHasNoErrors();
    }

    public function test_locked_work_cannot_change(): void
    {
        $this->home()->set('body', 'draft')->call('saveDraft');
        Submissions::lock($this->activity, $this->student, true);

        $this->home()->assertSee('has locked your work')->assertDontSee('Edit submission');
        $this->home()->set('body', 'new')->call('saveDraft')->assertForbidden();
        $this->home()->call('submit')->assertForbidden();

        Submissions::lock($this->activity, $this->student, false);
        $this->home()->call('submit')->assertHasNoErrors();
        Submissions::lock($this->activity, $this->student, true);
        $this->home()->assertDontSee('Send a newer version')->call('startAgain')->assertHasErrors('submission');
    }

    public function test_the_maximum_number_of_attempts_holds_everywhere(): void
    {
        $this->activity->assignment->update(['max_attempts' => 2]);
        $first = $this->sent();

        $this->home()->assertSee('1 of 2')->call('startAgain')->set('body', 'second')->call('sendAgain')->assertHasNoErrors()
            ->assertSee('2 of 2')->assertDontSee('Send a newer version');
        $this->home()->call('startAgain')->set('body', 'third')->call('sendAgain')->assertHasErrors('submission');
        $this->marking($this->work())->assertSee('No attempts are left')->set('note', 'Again')->call('returnWork')->assertHasErrors('submission');
        $this->assertSame(2, Submission::count());
        $this->assertSame($first->id, Submission::where('number', 1)->value('id'));

        // An override gives this student one more.
        AssignmentOverride::create(['activity_id' => $this->activity->id, 'user_id' => $this->student->id, 'max_attempts' => 3]);
        $this->home()->assertSee('2 of 3')->call('startAgain')->set('body', 'third')->call('sendAgain')->assertHasNoErrors();
    }

    public function test_another_attempt_starts_by_itself_until_the_student_passes(): void
    {
        $this->activity->assignment->update(['reopen' => 'until_pass', 'max_attempts' => 2]);
        $this->activity->gradeItem->update(['pass_points' => 50, 'is_visible' => true]);

        Submissions::mark($this->sent(), $this->teacher, 40, null);
        Submissions::mark($this->sent($this->classmate), $this->teacher, 60, null);

        $this->assertSame([2, SubmissionStatus::Draft], [$this->work()->number, $this->work()->status]);
        $this->assertSame(1, $this->work($this->classmate)->number);
        $this->home()->assertSee('Returned for another try')->set('body', 'better')->call('submit')->assertHasNoErrors();

        // No attempts are left after the second.
        Submissions::mark($this->work(), $this->teacher, 45, null);
        $this->assertSame(2, $this->work()->number);
    }

    public function test_an_override_moves_the_dates_of_one_student_or_one_group(): void
    {
        $this->activity->update(['due_at' => now()->subDay(), 'closes_at' => now()->subHour()]);
        AssignmentOverride::create(['activity_id' => $this->activity->id, 'user_id' => $this->student->id, 'due_at' => now()->addDay(), 'closes_at' => now()->addDays(2)]);

        $this->home()->set('body', 'in time')->call('submit')->assertHasNoErrors()->assertDontSee('Late');
        $this->home($this->classmate)->set('body', 'too late')->call('submit')->assertForbidden();

        AssignmentOverride::create(['activity_id' => $this->activity->id, 'group_id' => $this->group($this->classmate)->id, 'closes_at' => now()->addDay()]);
        $this->home($this->classmate)->set('body', 'late')->call('submit')->assertHasNoErrors()->assertSee('Late');
    }

    public function test_an_assignment_without_submissions_shows_no_buttons(): void
    {
        $this->activity->assignment->update(['accepts_text' => false, 'accepts_files' => false]);

        $this->home()->assertSee('Nothing to hand in here')->assertDontSee('Add submission')->set('body', 'x')->call('submit')->assertHasErrors('uploads');
        $this->assertNull($this->work());
    }

    public function test_a_teacher_trying_the_student_role_leaves_no_work_behind(): void
    {
        $this->actingAs($this->teacher);
        RoleSwitch::start($this->course, 'student');

        $this->home($this->teacher)->set('body', 'x')->call('submit')->assertForbidden();
        $this->assertSame(0, Submission::count());
    }

    public function test_comments_are_shared_by_the_writer_and_the_markers_only(): void
    {
        $sent = $this->sent();
        $comments = fn ($as) => Livewire::actingAs($as->fresh())->test(SubmissionComments::class, ['submission' => $sent->fresh()]);

        $comments($this->student)->set('comment', 'Is <b>this</b> fine?')->call('add')->assertHasNoErrors()->assertSee('Comments (1)');
        $comments($this->teacher)->assertSee('Ada First')->assertSeeHtml('Is &lt;b&gt;this&lt;/b&gt; fine?')->set('comment', '')->call('add')->assertHasErrors('comment')
            ->set('comment', 'Yes')->call('add');
        $comments($this->student)->assertSee([$this->teacher->name, 'Yes']);
        $comments($this->classmate)->assertNotFound();

        $this->activity->assignment->update(['hide_grader' => true]);
        $comments($this->student)->assertDontSee($this->teacher->name)->assertSee('Marker');

        $this->course->update(['ends_at' => now()->subMinute()]);
        $comments($this->student)->set('comment', 'Late')->call('add')->assertForbidden();
    }

    public function test_additional_files_are_shown_to_students(): void
    {
        $this->actingAs($this->teacher);
        $file = FileStore::store($this->activity, UploadedFile::fake()->createWithContent('template.txt', 'x'), 'content', $this->teacher);

        $this->home()->assertSee('template.txt');
        $this->actingAs($this->student)->get(route('files.show', $file))->assertOk();
    }

    public function test_an_earlier_start_for_one_student_opens_the_page_for_them_alone(): void
    {
        $this->activity->update(['opens_at' => now()->addWeek(), 'due_at' => now()->addWeeks(2)]);
        AssignmentOverride::create(['activity_id' => $this->activity->id, 'user_id' => $this->student->id, 'opens_at' => now()->subDay()]);
        $url = route('activities.show', $this->activity);

        $this->actingAs($this->student->fresh())->get($url)->assertOk()->assertSee('Add submission');
        $this->actingAs($this->classmate->fresh())->get($url)->assertOk()->assertSee('You can hand in work from')->assertDontSee('Add submission');

        $this->assertSame([1, 0], [Activity::openTo($this->student->fresh())->count(), Activity::openTo($this->classmate->fresh())->count()]);
    }

    public function test_last_modified_follows_the_writer_and_never_the_marker(): void
    {
        $row = fn () => preg_match('~Last modified</dt>.*?datetime="([^"]+)"~s', $this->home()->html(), $found) ? $found[1] : null;
        $this->assertNull($row());

        $this->home()->set('body', 'One')->set('uploads', [UploadedFile::fake()->createWithContent('a.txt', 'a')])->call('saveDraft')->assertHasNoErrors();
        $this->assertSame(now()->toIso8601String(), $first = $row());

        $this->travel(1)->hours();
        $this->home()->call('submit')->assertHasNoErrors();
        Submissions::mark($this->work(), $this->teacher, 40, 'Hidden');
        Submissions::lock($this->activity, $this->student, true);
        $this->assertSame($first, $row());

        Submissions::lock($this->activity, $this->student, false);
        $this->home($this->classmate)->set('body', 'x')->set('uploads', [UploadedFile::fake()->createWithContent('b.txt', 'b')])->call('saveDraft');
        $draft = $this->work($this->classmate);
        $this->travel(1)->hours();
        $this->home($this->classmate)->call('removeFile', $draft->files->sole()->id)->assertHasNoErrors();
        $this->assertTrue($draft->fresh()->modified_at->equalTo(now()));
        $this->assertSame(0, $draft->files()->count());
    }
}
