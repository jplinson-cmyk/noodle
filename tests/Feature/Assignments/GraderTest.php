<?php

namespace Tests\Feature\Assignments;

use App\Assignments\Submissions;
use App\Assignments\WorkflowState;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Models\Grade;
use App\Models\Scale;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Http\UploadedFile;

/** The full-screen grader, the marking workflow and marks held back from the gradebook. */
class GraderTest extends AssignmentTestCase
{
    public function test_a_student_without_work_can_be_graded_and_their_draft_stays_secret(): void
    {
        Submissions::saveDraft($this->activity, $this->student, 'My secret draft');

        $this->actingAs($this->teacher)->get(route('assignments.grader', [$this->activity, $this->student->id]))->assertOk()
            ->assertSee(['Ada First', 'No submission', '1 of 2'])->assertDontSee('My secret draft');

        $this->grader($this->student)->set('points', '0')->set('feedback', 'Nothing came in')->call('save')->assertHasNoErrors();
        $this->grader($this->classmate)->set('points', '5')->call('save')->assertHasNoErrors();

        $this->assertEquals(0, Grade::where('user_id', $this->student->id)->value('points'));
        $this->assertSame(['My secret draft', SubmissionStatus::Draft], [$this->work()->body, $this->work()->status]);
        $this->listing()->assertSee('Not submitted')->assertSee('0 / 100');
    }

    public function test_the_arrows_follow_the_list_and_the_filter(): void
    {
        $third = User::factory()->enrolledIn($this->course)->create(['name' => 'Cleo Third']);
        $this->sent();
        $this->sent($third);
        $url = fn (User $student, array $query = []) => e(route('assignments.grader', [$this->activity, $student->id] + $query));

        $this->grader($this->classmate)->assertSee('2 of 3')->assertSeeHtml($url($this->student))->assertSeeHtml($url($third));
        $this->grader($this->student)->set('show', 'to_mark')->assertSee('1 of 2')->assertSeeHtml($url($third, ['show' => 'to_mark']))
            ->assertDontSeeHtml($url($this->classmate, ['show' => 'to_mark']));
    }

    public function test_students_and_people_from_elsewhere_cannot_open_the_grader(): void
    {
        $url = route('assignments.grader', [$this->activity, $this->classmate->id]);
        $stranger = User::factory()->create();

        $this->actingAs($this->student)->get($url)->assertForbidden();
        $this->actingAs($stranger)->get($url)->assertNotFound();
        $this->actingAs($this->teacher)->get(route('assignments.grader', [$this->activity, $stranger->id]))->assertNotFound();
        $this->get(route('assignments.grader', [$this->activity, 'nobody']))->assertNotFound();
    }

    public function test_an_assistant_reaches_only_their_own_groups_when_groups_are_separate(): void
    {
        $this->activity->update(['group_mode' => 'separate']);
        $this->group($this->student, $this->assistant);
        $this->group($this->classmate);
        $mine = $this->sent();
        $other = $this->sent($this->classmate);

        $this->listing($this->assistant)->assertSee('Ada First')->assertDontSee('Ben Second')->call('editExtension', $this->classmate->id)->assertNotFound();
        $this->actingAs($this->assistant->fresh())->get(route('assignments.mark', $mine))->assertOk();
        $this->get(route('assignments.mark', $other))->assertNotFound();
        $this->get(route('assignments.grader', [$this->activity, $this->classmate->id]))->assertNotFound();
        $this->listing()->assertSee(['Ada First', 'Ben Second']);
    }

    public function test_a_scale_offers_its_words_and_refuses_anything_else(): void
    {
        $scale = Scale::create(['name' => 'Short', 'words' => ['Not yet', 'Good', 'Great']]);
        GradeBook::updateItem($this->activity->gradeItem, ['type' => 'scale', 'scale_id' => $scale->id, 'is_visible' => true]);
        $sent = $this->sent();

        $this->marking($sent)->assertSee(['Not yet', 'Great'])->set('points', '4')->call('save')->assertHasErrors('points')
            ->set('points', '1.5')->call('save')->assertHasErrors('points')->set('points', '0')->call('save')->assertHasErrors('points')
            ->set('points', '2')->call('save')->assertHasNoErrors();

        $this->home()->assertSee('Good')->assertDontSee('2 / 3');
        $this->listing()->assertSee('Good');
    }

    public function test_without_a_grade_only_feedback_is_given(): void
    {
        GradeBook::updateItem($this->activity->gradeItem, ['type' => 'none', 'is_visible' => true]);
        $sent = $this->sent();

        $this->marking($sent)->assertDontSee('Grade out of')->set('feedback', 'Nice work')->call('save')->assertHasNoErrors();

        $this->assertSame(SubmissionStatus::Marked, $sent->fresh()->status);
        $this->home()->assertSee('Nice work');
    }

    public function test_a_grade_changed_or_locked_in_the_gradebook_cannot_be_changed_here(): void
    {
        $sent = $this->sent();
        $item = $this->activity->gradeItem;
        Submissions::mark($sent, $this->teacher, 40, null);
        GradeBook::record($item, $this->student, 90, null, $this->teacher, 'gradebook');

        $this->marking($sent)->assertSee('changed in the gradebook')->set('points', '10')->call('save');
        $this->assertEquals(90, Grade::sole()->points);

        GradeBook::lock($item);
        $other = $this->sent($this->classmate);
        $this->marking($other)->set('points', '10')->call('save');
        $this->assertSame(0, Grade::where('user_id', $this->classmate->id)->whereNotNull('points')->count());
    }

    public function test_with_the_workflow_a_student_sees_the_mark_only_once_it_is_released(): void
    {
        $this->workflow();
        $sent = $this->sent();

        $this->marking($sent)->set('points', '64')->set('feedback', 'Held words')->set('state', 'in_review')->call('save')
            ->assertHasNoErrors()->assertSee('Hidden from the student');

        $this->assertSame(0, Grade::whereNotNull('points')->count());
        $this->assertSame(0, $this->student->notifications()->count());
        $page = $this->home()->assertSee('Not graded');
        foreach (['Held words', '64', 'in_review'] as $secret) {
            $this->assertStringNotContainsString($secret, strip_tags($page->html()).json_encode($page->snapshot['data']));
        }

        $this->marking($sent)->assertSet('points', '64')->assertSet('state', 'in_review')->set('state', 'released')->call('save')->assertHasNoErrors();
        $this->assertEquals(64, Grade::sole()->points);
        $this->assertSame(1, $this->student->notifications()->count());
        $this->home()->assertSee(['Held words', '64']);

        // Taking it back hides it again.
        $this->marking($sent)->set('state', 'in_marking')->call('save')->assertHasNoErrors();
        $this->assertNull(Grade::sole()->points);
        $this->assertEquals(64, $sent->fresh()->held_points);
        $this->home()->assertDontSee('Held words')->assertSee('Not graded');
    }

    public function test_an_assistant_cannot_release_or_touch_what_is_in_review(): void
    {
        $this->workflow();
        $sent = $this->sent();

        $this->marking($sent, $this->assistant)->set('points', '30')->set('state', 'released')->call('save')->assertHasErrors('state')
            ->set('state', 'marking_completed')->call('save')->assertHasNoErrors();
        $this->listing($this->assistant)->set('selected', [(string) $this->student->id])->set('bulk', 'state:released')->call('applyToSelected')->assertForbidden();

        Submissions::setState($sent->fresh(), WorkflowState::InReview, $this->teacher);
        $this->marking($sent, $this->assistant)->assertSee('Only a teacher can change it')->set('points', '99')->call('save');
        $this->assertEquals(30, $sent->fresh()->held_points);
        $this->listing($this->assistant)->call('change', (string) $this->student->id, 'state:not_marked');
        $this->assertSame(WorkflowState::InReview, $sent->fresh()->workflow_state);
    }

    public function test_changing_only_the_state_does_not_mark_the_work(): void
    {
        $this->workflow();
        $sent = $this->sent();

        $this->marking($sent)->set('state', 'in_marking')->call('save')->assertHasNoErrors();

        $this->assertSame([SubmissionStatus::Submitted, WorkflowState::InMarking], [$sent->fresh()->status, $sent->fresh()->workflow_state]);
    }

    public function test_states_and_markers_are_set_for_many_students_at_once(): void
    {
        $this->workflow(['allocation' => true]);
        Submissions::mark($this->sent(), $this->teacher, 55, null);
        $everyone = [(string) $this->student->id, (string) $this->classmate->id];

        $this->listing()->set('selected', $everyone)->set('bulk', 'marker:'.$this->assistant->id)->call('applyToSelected')->assertHasNoErrors()
            ->assertSee($this->assistant->name)
            ->set('selected', $everyone)->set('bulk', 'state:released')->call('applyToSelected')->assertHasNoErrors();

        $this->assertSame([$this->assistant->id], Submission::distinct()->pluck('marker_id')->all());
        $this->assertEquals(55, Grade::whereNotNull('points')->sole()->points);

        // The marker finds their work, others do not have any.
        $this->sent($third = User::factory()->enrolledIn($this->course)->create(['name' => 'Cleo Third']), ['marker_id' => $this->assistant->id]);
        $this->listing($this->assistant)->set('show', 'mine')->assertSee('Cleo Third')->assertDontSee('Ada First');
        $this->listing()->set('show', 'mine')->assertDontSee('Cleo Third');

        $this->listing($this->assistant)->set('selected', $everyone)->set('bulk', 'marker:0')->call('applyToSelected')->assertForbidden();
        $this->listing()->set('selected', $everyone)->set('bulk', 'marker:'.$third->id)->call('applyToSelected')->assertNotFound();
    }

    public function test_the_release_button_is_not_part_of_the_workflow(): void
    {
        $this->workflow();

        $this->listing()->assertDontSee('Release marks')->call('release')->assertForbidden();
    }

    public function test_feedback_files_stay_inside_the_groups_a_marker_may_see(): void
    {
        $this->activity->update(['group_mode' => 'separate']);
        $this->group($this->student, $this->assistant);
        $this->group($this->classmate);

        foreach ([$this->student, $this->classmate] as $one) {
            Submissions::mark($this->sent($one), $this->teacher, 50, null, [UploadedFile::fake()->createWithContent('notes.txt', 'x')]);
        }

        $file = fn (User $of) => route('files.show', $this->work($of)->files->sole());
        $this->actingAs($this->assistant->fresh())->get($file($this->student))->assertOk();
        $this->get($file($this->classmate))->assertNotFound();
        $this->actingAs($this->teacher->fresh())->get($file($this->classmate))->assertOk();
    }

    public function test_the_text_is_there_when_the_grader_is_opened_by_student(): void
    {
        $this->sent(values: ['body' => 'My whole essay']);

        $this->grader($this->student)->assertSee('My whole essay');
    }

    private function workflow(array $settings = []): void
    {
        $this->activity->assignment->update($settings + ['workflow' => true]);
        $this->activity->gradeItem->update(['is_visible' => true]);
    }
}
