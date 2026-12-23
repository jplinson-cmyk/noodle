<?php

namespace Tests\Feature\Assignments;

use App\Assignments\Submissions;
use App\Enums\CompletionRule;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Livewire\Assignments\AssignmentHome;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;

class StudentWorkTest extends AssignmentTestCase
{
    public function test_asg_2_a_draft_is_saved_and_stays_private(): void
    {
        $this->home()
            ->set('body', 'My secret draft')
            ->set('uploads', [UploadedFile::fake()->createWithContent('notes.txt', 'plain notes')])
            ->call('saveDraft')
            ->assertHasNoErrors()
            ->assertSee('notes.txt')
            ->assertSee('Draft (not submitted)');

        $draft = $this->work();
        $this->assertSame(SubmissionStatus::Draft, $draft->status);
        $this->assertSame('My secret draft', $draft->body);
        $this->assertSame(1, $draft->files()->where('collection', 'work')->count());

        $this->home()->assertSet('body', 'My secret draft');

        // Staff: the list says "Not submitted" and neither the page nor the file exists for them.
        foreach ([$this->teacher, $this->assistant, User::factory()->admin()->create()] as $staff) {
            $this->listing($staff)->assertSee('Not submitted')->assertDontSee('My secret draft')
                ->assertDontSee(route('assignments.mark', $draft));
            $this->actingAs($staff)->get(route('assignments.mark', $draft))->assertNotFound();
            $this->actingAs($staff)->get(route('files.show', $draft->files->first()))->assertNotFound();
        }
    }

    public function test_asg_3_submitting_records_the_server_time_completion_and_audit(): void
    {
        $this->activity->update(['completion_rule' => CompletionRule::Submitted]);

        $this->home()->set('body', 'Final answer')->call('submit')->assertHasNoErrors()->assertSee('Received')->assertSee('Final answer');

        $work = $this->work();
        $this->assertSame(SubmissionStatus::Submitted, $work->status);
        $this->assertTrue($work->submitted_at->equalTo(now()));
        $this->assertFalse($work->isLate());
        $this->assertTrue(ActivityCompletion::where('user_id', $this->student->id)->exists());
        $this->assertSame(1, AuditEvent::where('name', 'submission.submitted')->where('user_id', $this->student->id)->count());
    }

    public function test_asg_3_empty_work_is_refused(): void
    {
        $this->home()->set('body', "  \n ")->call('submit')->assertHasErrors('body');

        $this->assertNull($this->work());

        // A file alone is enough.
        $this->home()->set('uploads', [UploadedFile::fake()->create('essay.pdf', 10, 'application/pdf')])->call('submit')->assertHasNoErrors();
        $this->assertSame(SubmissionStatus::Submitted, $this->work()->status);
    }

    public function test_only_the_accepted_kinds_of_work_are_taken(): void
    {
        $this->activity->assignment->update(['accepts_text' => false]);
        $this->home()->set('body', 'text anyway')->call('submit')->assertHasErrors('uploads');

        $this->activity->assignment->update(['accepts_text' => true, 'accepts_files' => false]);
        $this->home()->set('body', 'text')
            ->set('uploads', [UploadedFile::fake()->createWithContent('a.txt', 'a')])
            ->call('submit')->assertHasErrors('uploads');

        $this->assertNull($this->work());
    }

    public function test_the_file_limit_counts_files_already_saved(): void
    {
        $this->activity->assignment->update(['max_files' => 2]);
        $file = fn (string $name) => UploadedFile::fake()->createWithContent($name, 'text');

        $this->home()->set('uploads', [$file('1.txt')])->call('saveDraft')->assertHasNoErrors()
            ->set('uploads', [$file('2.txt'), $file('3.txt')])->call('saveDraft')->assertHasErrors('uploads')
            ->call('discardUpload', 0)->call('saveDraft')->assertHasNoErrors();

        $this->assertSame(['1.txt', '3.txt'], $this->work()->files()->orderBy('id')->pluck('name')->all());
    }

    public function test_programs_and_pages_are_refused_as_files(): void
    {
        $this->home()->set('uploads', [UploadedFile::fake()->createWithContent('page.html', '<html><script>1</script></html>')])
            ->call('submit')->assertHasErrors('uploads.0');

        $this->assertNull($this->work());
    }

    public function test_a_student_removes_a_file_from_their_own_draft_only(): void
    {
        $this->home()->set('uploads', [UploadedFile::fake()->createWithContent('mine.txt', 'x')])->call('saveDraft');
        $file = $this->work()->files->first();

        // The file belongs to someone else's draft: not found, and it stays.
        $this->home($this->classmate)->call('removeFile', $file->id)->assertNotFound();
        $this->assertModelExists($file);

        $this->home()->call('removeFile', $file->id);
        $this->assertModelMissing($file);

        $sent = $this->sent($this->classmate);
        $kept = $sent->files()->create(['collection' => 'work', 'disk' => 'local', 'path' => 'files/x', 'name' => 'x.txt', 'mime' => 'text/plain', 'size' => 1, 'uploaded_by' => $this->classmate->id]);
        $this->home($this->classmate)->call('removeFile', $kept->id)->assertForbidden();
        $this->assertModelExists($kept);
    }

    public function test_asg_4_late_work_is_labelled_until_closing_and_refused_after(): void
    {
        $this->activity->update(['due_at' => now()->addDay(), 'closes_at' => now()->addDays(2)]);
        $page = $this->home();

        $this->travelTo($this->activity->closes_at);
        $page->set('body', 'too late')->call('submit')->assertForbidden();
        $this->assertNull($this->work());

        $this->travelTo($this->activity->due_at->addHour());
        $this->home()->set('body', 'a bit late')->call('submit')->assertHasNoErrors()->assertSee('Late');
        $this->assertTrue($this->work()->isLate());
    }

    public function test_an_extension_lets_one_student_in_after_closing(): void
    {
        $this->activity->update(['due_at' => now()->subDays(2), 'closes_at' => now()->subDay()]);
        Submissions::extend($this->activity, $this->student, now()->addDay());

        $this->home()->set('body', 'thanks')->call('submit')->assertHasNoErrors();
        $this->assertFalse($this->work()->isLate());

        $this->home($this->classmate)->set('body', 'me too')->call('submit')->assertForbidden();
        $this->home($this->classmate)->call('saveDraft')->assertForbidden();
        $this->assertNull($this->work($this->classmate));
    }

    public function test_asg_5_a_newer_version_replaces_the_last_and_both_are_kept(): void
    {
        $first = $this->sent();

        $this->home()->call('startAgain')->assertSet('body', $first->body)
            ->set('body', 'Better answer')->call('sendAgain')->assertHasNoErrors();

        $this->assertSame(2, $this->work()->number);
        $this->assertSame('Better answer', $this->work()->body);
        $this->assertNotSame('Better answer', $first->fresh()->body);

        // Only the latest one waits to be marked.
        $this->assertSame([$this->work()->id], Submissions::toMark($this->activity)->pluck('id')->all());
    }

    public function test_asg_5_work_cannot_change_once_marked_or_closed(): void
    {
        $sent = $this->sent();
        $open = $this->home()->call('startAgain')->set('body', 'changed');

        // Before release the page reads exactly the same, but the work can no longer change.
        $before = strip_tags($this->home()->assertSee('Send a newer version')->html());
        Submissions::mark($sent, $this->teacher, 50, null);
        $this->assertSame($before, strip_tags($this->home()->html()));
        $open->call('sendAgain')->assertHasErrors('submission')->assertSet('body', 'changed');
        $this->home()->call('startAgain')->assertHasErrors('submission')->assertSet('sendingAgain', false);
        $this->home()->set('body', 'x')->call('submit')->assertForbidden();
        $this->home()->set('body', 'x')->call('saveDraft')->assertForbidden();

        GradeBook::updateItem($this->activity->gradeItem, ['is_visible' => true]);
        $this->home()->assertDontSee('Send a newer version')->call('startAgain')->assertHasErrors('submission');

        $this->sent($this->classmate);
        $open = $this->home($this->classmate)->call('startAgain')->set('body', 'x');
        $this->activity->update(['due_at' => now()->subDays(2), 'closes_at' => now()->subDay()]);
        $open->call('sendAgain')->assertForbidden();
        $this->home($this->classmate)->assertDontSee('Send a newer version')->call('startAgain')->assertForbidden();

        $this->assertSame(2, Submission::count());
    }

    public function test_a_newer_version_takes_the_ticked_files_along(): void
    {
        $this->home()->set('uploads', [UploadedFile::fake()->createWithContent('one.txt', '1'), UploadedFile::fake()->createWithContent('two.txt', '2')])
            ->call('submit')->assertHasNoErrors();
        $first = $this->work();
        [$one, $two] = $first->files()->orderBy('id')->get()->all();
        $foreign = $this->sent($this->classmate)->files()->create($two->only('disk', 'mime', 'size', 'uploaded_by') + ['collection' => 'work', 'name' => 'theirs.txt', 'path' => 'files/theirs']);

        $this->home()->call('startAgain')->assertSet('keep', [$one->id, $two->id])->assertSee('Files you sent before')
            ->set('keep', [(string) $two->id, (string) $foreign->id])
            ->set('uploads', [UploadedFile::fake()->createWithContent('three.txt', '3')])
            ->call('sendAgain')->assertHasNoErrors();

        $this->assertSame(2, $this->work()->number);
        $this->assertSame(['two.txt', 'three.txt'], $this->work()->files()->orderBy('id')->pluck('name')->all());
        $this->assertSame(2, $first->files()->count());
        $this->assertNotSame($two->path, $this->work()->files()->orderBy('id')->first()->path);
    }

    public function test_asg_3_a_newer_version_cannot_be_empty(): void
    {
        $this->home()->set('uploads', [UploadedFile::fake()->createWithContent('essay.txt', 'x')])->call('submit')->assertHasNoErrors();

        $this->home()->call('startAgain')->set('keep', [])->call('sendAgain')->assertHasErrors('body');
        $this->home()->call('sendAgain')->assertForbidden();

        $this->assertSame(1, Submission::count());
        $this->assertSame(SubmissionStatus::Submitted, $this->work()->status);
    }

    public function test_x_11_submitting_twice_makes_one_submission(): void
    {
        $draft = Submissions::saveDraft($this->activity, $this->student, 'once');

        $this->assertTrue(Submissions::submit($draft));
        $this->assertFalse(Submissions::submit($draft));
        $this->assertSame(1, Submission::count());
        $this->assertSame(1, AuditEvent::where('name', 'submission.submitted')->count());
    }

    public function test_asg_8_marks_and_feedback_stay_hidden_until_release(): void
    {
        $sent = $this->sent();
        Submissions::mark($sent, $this->teacher, 73, 'Hidden words', [UploadedFile::fake()->createWithContent('comments.txt', 'c')]);
        $file = $sent->files()->where('collection', 'feedback')->first();

        // The whole payload, not only the visible text.
        $page = $this->home()->assertSee('Submitted for grading')->assertSee('Not graded');
        foreach (['Hidden words', 'comments.txt', '73'] as $secret) {
            $this->assertStringNotContainsString($secret, preg_replace('/"(checksum|id)":"[^"]*"|wire:\w+="[^"]*"/', '', json_encode($page->snapshot['data']).strip_tags($page->html())));
        }
        $this->actingAs($this->student)->get(route('files.show', $file))->assertNotFound();

        GradeBook::updateItem($this->activity->gradeItem, ['is_visible' => true]);

        $this->home()->assertSee('Graded')->assertDontSee('Not graded')->assertSee('73')->assertSee('Hidden words')->assertSee('comments.txt');
        $this->actingAs($this->student->fresh())->get(route('files.show', $file))->assertOk();
        $this->actingAs($this->classmate)->get(route('files.show', $file))->assertNotFound();
        $this->home($this->classmate)->assertDontSee('Hidden words');
    }

    public function test_people_who_are_not_students_cannot_hand_in_work(): void
    {
        foreach ([$this->teacher, $this->assistant, User::factory()->admin()->create(), User::factory()->manager()->create()] as $person) {
            $this->home($person)->assertDontSee('Submission status')->set('body', 'x')->call('submit')->assertForbidden();
            $this->home($person)->call('saveDraft')->assertForbidden();
        }

        $this->assertSame(0, Submission::count());
    }

    public function test_outsiders_and_students_of_hidden_work_cannot_open_it_and_early_students_only_read(): void
    {
        $this->home(User::factory()->create())->assertNotFound();

        $this->activity->update(['opens_at' => now()->addDay()]);
        $this->home()->assertOk()->assertSee('You can hand in work from')->assertDontSee('Add submission');
        $this->home()->set('body', 'Too early')->call('saveDraft')->assertForbidden();

        $this->activity->update(['opens_at' => null, 'is_visible' => false]);
        $this->home()->assertNotFound();
    }

    public function test_the_activity_in_the_page_cannot_be_swapped(): void
    {
        $this->expectExceptionMessage('Cannot update locked property: [activity]');

        $this->home()->set('activity', $this->assignment()->id);
    }

    public function test_the_browser_cannot_start_a_newer_version_by_itself(): void
    {
        $this->expectExceptionMessage('Cannot update locked property: [sendingAgain]');

        $this->home()->set('sendingAgain', true);
    }

    public function test_x_8_scripts_in_work_never_reach_the_page(): void
    {
        $this->sent(values: ['body' => 'Hi <script>alert(1)</script> [x](javascript:alert(2))']);

        $this->home()->assertDontSeeHtml('<script>alert(1)')->assertDontSeeHtml('href="javascript');
        $this->marking($this->work())->assertDontSeeHtml('<script>alert(1)')->assertDontSeeHtml('href="javascript');
    }

    public function test_the_component_opens_only_assignments(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create();

        Livewire::actingAs($this->student)->test(AssignmentHome::class, ['activity' => $page])->assertNotFound();
    }
}
