<?php

namespace Tests\Feature\Teamwork;

use App\Enums\CourseRole;
use App\Enums\WorkshopPhase;
use App\Livewire\Workshop\Assess;
use App\Livewire\Workshop\SubmissionForm;
use App\Livewire\Workshop\SubmissionPage;
use App\Livewire\Workshop\WorkshopHome;
use App\Models\Activity;
use App\Models\Course;
use App\Models\WorkshopSubmission;
use App\Workshop\Allocation;
use App\Workshop\Phases;
use App\Workshop\Submissions;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;

class WorkshopFlowTest extends WorkshopTestCase
{
    public function test_a_workshop_from_setup_to_grades(): void
    {
        $this->workshop(['submission_instructions' => 'Write 500 words', 'conclusion' => 'Thank you all']);
        $home = fn ($user) => $this->actingAs($user)->get(route('activities.show', $this->activity))->assertOk();

        $home($this->student)->assertSee('being set up')->assertDontSee('Write 500 words')->assertDontSee('Switch to this phase');
        $home($this->teacher)->assertSee('Switch to this phase');

        Livewire::actingAs($this->teacher)->test(WorkshopHome::class, ['activity' => $this->activity])->assertSee('Switch to the next phase')
            ->call('changePhase', 'submission')->assertHasNoErrors()->assertSee('Submissions report');
        $this->fresh();
        $home($this->student)->assertSee('Write 500 words')->assertSee('Add submission');

        $this->get(route('workshops.submit', $this->activity))->assertOk();
        Livewire::actingAs($this->student)->test(SubmissionForm::class, ['activity' => $this->activity])
            ->set('title', 'On rivers')->set('body', 'Rivers flow')->set('uploads', [UploadedFile::fake()->createWithContent('notes.txt', 'notes')])
            ->call('save')->assertHasNoErrors()->assertRedirect(route('activities.show', $this->activity));
        $mine = WorkshopSubmission::sole();
        $this->assertSame('notes.txt', $mine->files->sole()->name);
        $theirs = $this->submit($this->classmate, 'On lakes');

        // Nobody reads the work of others before the assessment phase.
        Allocation::add($mine, $this->classmate);
        Allocation::add($theirs, $this->student);
        $this->actingAs($this->classmate)->get(route('workshops.assess', [$this->activity, $mine->id]))->assertNotFound();
        $this->get(route('files.show', $mine->files->sole()))->assertNotFound();

        $this->phase(WorkshopPhase::Assessment);
        $home($this->classmate)->assertSee('Assigned submissions to assess')->assertSee('On rivers');
        $this->get(route('workshops.assess', [$this->activity, $mine->id]))->assertOk()->assertSee('Clear structure');
        $this->get(route('files.show', $mine->files->sole()))->assertOk();

        [$first, $second] = $this->activity->workshop->criteria->modelKeys();
        Livewire::actingAs($this->classmate)->test(Assess::class, ['activity' => $this->activity, 'submissionId' => $mine->id])
            ->set("answers.$first.points", '11')->call('save')->assertHasErrors(["answers.$first.points", "answers.$second.points"])
            ->set("answers.$first.points", '8')->set("answers.$first.comment", 'Well ordered')->set("answers.$second.points", '6')->set('feedback', 'Nice read')
            ->call('save')->assertHasNoErrors()->assertRedirect(route('activities.show', $this->activity));
        $this->assertSame('70.00', $mine->assessments()->sole()->percent);

        // The writer sees nothing until the end.
        $this->actingAs($this->student)->get(route('workshops.submission', [$this->activity, $mine->id]))->assertOk()->assertDontSee('Well ordered');

        $this->phase(WorkshopPhase::Evaluation);
        $home($this->student)->assertDontSee('Your grades')->assertDontSee('Thank you all');
        Livewire::actingAs($this->teacher)->test(WorkshopHome::class, ['activity' => $this->activity])
            ->set('strictness', 5)->call('calculate')->assertHasNoErrors()->assertSee('Grades report')->assertSeeInOrder(['Ada First', '56', 'Ben Second']);
        $this->assertSame(5, $this->fresh()->strictness);

        Livewire::actingAs($this->teacher)->test(SubmissionPage::class, ['activity' => $this->activity, 'submissionId' => $mine->id])
            ->assertSee('Well ordered')->set('grade', '81')->call('saveGrade')->assertHasErrors('grade')
            ->set('grade', '60')->set('feedback', 'Strong work')->set('publish', true)->call('saveGrade')->assertHasNoErrors();

        $this->assertDatabaseMissing('grades', ['user_id' => $this->student->id]);
        $this->phase(WorkshopPhase::Closed);

        $home($this->student)->assertSeeInOrder(['Thank you all', 'Grade for submission', '60 of 80', 'Strong work', 'Grade for assessment', '0 of 20']);
        $this->get(route('workshops.submission', [$this->activity, $mine->id]))->assertSee('Well ordered')->assertSee('Nice read')->assertDontSee('Ben Second');
        $home($this->classmate)->assertSee('20 of 20')->assertSee('Published submissions')->assertSee('On rivers');
    }

    public function test_one_can_change_or_take_back_work_until_the_deadline(): void
    {
        $this->workshop(['files_mode' => 'required', 'max_files' => 1], ['due_at' => now()->addDay(), 'completion_rule' => 'submitted']);
        $this->phase(WorkshopPhase::Submission);
        $file = fn (string $name) => UploadedFile::fake()->createWithContent($name, 'text');
        $form = fn () => Livewire::actingAs($this->student)->test(SubmissionForm::class, ['activity' => $this->activity->fresh()]);

        $form()->set('title', 'One')->call('save')->assertHasErrors('uploads');
        $form()->set('title', 'One')->set('uploads', [$file('a.txt'), $file('b.txt')])->call('save')->assertHasErrors('uploads');
        $form()->set('title', 'One')->set('uploads', [$file('a.txt')])->call('save')->assertHasNoErrors();
        $this->assertDatabaseHas('activity_completions', ['user_id' => $this->student->id]);

        $old = WorkshopSubmission::sole()->files->sole();
        $form()->assertSet('title', 'One')->call('removeFile', $old->id)->call('save')->assertHasErrors('uploads')
            ->set('uploads', [$file('b.txt')])->call('save')->assertHasNoErrors();
        $this->assertSame(['b.txt'], WorkshopSubmission::sole()->files->pluck('name')->all());
        $this->assertModelMissing($old);

        $form()->call('deleteSubmission')->assertRedirect();
        $this->assertSame(0, WorkshopSubmission::count());
        $this->assertDatabaseCount('activity_completions', 0);

        $this->submit($this->student);
        $open = $form();
        $again = $form();
        $this->travel(2)->days();
        $open->call('save')->assertForbidden();
        $again->call('deleteSubmission')->assertForbidden();
        Livewire::actingAs($this->classmate)->test(SubmissionForm::class, ['activity' => $this->activity])->assertForbidden();
    }

    public function test_late_work_is_only_for_those_who_sent_nothing(): void
    {
        $this->workshop(['late_submissions' => true], ['due_at' => now()->addDay()]);
        $this->phase(WorkshopPhase::Submission);
        $this->submit($this->student);
        $this->travel(2)->days();
        $this->phase(WorkshopPhase::Assessment);

        $this->actingAs($this->student)->get(route('workshops.submit', $this->activity))->assertForbidden();
        Livewire::actingAs($this->classmate)->test(SubmissionForm::class, ['activity' => $this->activity])
            ->set('title', 'Afterthought')->set('body', 'Sorry')->call('save')->assertHasNoErrors();
        $this->actingAs($this->teacher)->get(route('activities.show', $this->activity))->assertSeeInOrder(['Afterthought', 'Late']);
    }

    public function test_examples_come_first_when_they_must(): void
    {
        $this->workshop(['examples_mode' => 'before_submission']);
        $this->actingAs($this->teacher)->get(route('workshops.example', [$this->activity, 'new']))->assertOk()->assertSee('Add example submission');
        Livewire::test(SubmissionForm::class, ['activity' => $this->activity, 'exampleKey' => 'new'])
            ->set('title', 'Model essay')->set('body', 'An example')->call('save')->assertHasNoErrors();
        $example = WorkshopSubmission::sole();
        $this->assertTrue($example->isExample());

        [$first, $second] = $this->activity->workshop->criteria->modelKeys();
        $try = fn ($user, $points) => Livewire::actingAs($user)->test(Assess::class, ['activity' => $this->activity->fresh(), 'submissionId' => $example->id])
            ->set("answers.$first.points", $points)->set("answers.$second.points", $points)->set("answers.$first.comment", "Points $points")->call('save')->assertHasNoErrors();
        $try($this->teacher, '9');

        $this->phase(WorkshopPhase::Submission);
        $this->actingAs($this->student)->get(route('workshops.submit', $this->activity))->assertForbidden();
        $this->get(route('workshops.assess', [$this->activity, $example->id]))->assertOk()->assertDontSee('Points 9')->assertDontSee('Reference assessment');

        $try($this->student, '4')->assertSee('Points 9')->assertSee('Reference assessment');
        $this->get(route('workshops.submit', $this->activity))->assertOk();
        $this->get(route('activities.show', $this->activity))->assertOk()->assertSee('Compare');

        // Practice never becomes a grade.
        $this->phase(WorkshopPhase::Closed);
        $this->assertDatabaseCount('grades', 0);
        $this->assertSame([1, 0], $example->assessments()->pluck('weight')->all());
    }

    public function test_assessing_keeps_to_its_dates(): void
    {
        $this->workshop();
        $submission = $this->submit($this->student);
        Allocation::add($submission, $this->classmate);
        $this->phase(WorkshopPhase::Assessment);
        $open = fn () => $this->actingAs($this->classmate)->get(route('workshops.assess', [$this->activity, $submission->id]));

        $this->activity->workshop->update(['assess_from' => now()->addDay(), 'assess_until' => now()->addDays(3)]);
        $open()->assertOk()->assertSee('Text of My essay')->assertSee('Assessing has not started yet.')->assertDontSee('Save and close');
        $this->refusesToSave($submission);
        $this->travel(2)->days();
        $open()->assertOk()->assertSee('Save and close');
        $this->travel(2)->days();
        $open()->assertOk()->assertSee('The deadline for assessing has passed.')->assertDontSee('Save and close');
        $this->refusesToSave($submission);

        // The writer was never asked to assess this.
        $this->activity->workshop->update(['assess_until' => null]);
        $this->actingAs($this->student)->get(route('workshops.assess', [$this->activity, $submission->id]))->assertNotFound();
    }

    public function test_untried_examples_are_named_as_the_reason(): void
    {
        $this->workshop(['examples_mode' => 'before_assessment']);
        $example = Submissions::saveExample($this->activity, $this->teacher, null, ['title' => 'Model', 'body' => 'x'], [], []);
        $this->assess($example, $this->teacher, [8, 6], allocate: false);
        $submission = $this->submit($this->student);
        Allocation::add($submission, $this->classmate);
        $this->phase(WorkshopPhase::Assessment);

        $this->actingAs($this->classmate)->get(route('workshops.assess', [$this->activity, $submission->id]))
            ->assertOk()->assertSee('Assess the example work first.')->assertDontSee('Save and close');
    }

    public function test_handing_in_can_start_later_than_the_phase(): void
    {
        $this->workshop(['submit_from' => now()->addDay()->format('Y-m-d\TH:i')]);
        $this->phase(WorkshopPhase::Submission);

        $this->actingAs($this->student)->get(route('activities.show', $this->activity))->assertOk()->assertSee('Open for submissions from')->assertDontSee('Add submission');
        $this->get(route('workshops.submit', $this->activity))->assertForbidden();
        $this->travel(2)->days();
        $this->get(route('workshops.submit', $this->activity))->assertOk();
        $this->get(route('activities.show', $this->activity))->assertSee('Add submission');
    }

    public function test_assessing_does_not_start_without_a_form_that_fits(): void
    {
        $workshop = $this->workshop(['auto_switch' => true], ['due_at' => now()->addDay()]);
        $workshop->update(['strategy' => 'rubric']);
        $submission = $this->submit($this->student);
        Allocation::add($submission, $this->classmate);
        $this->phase(WorkshopPhase::Submission);
        $home = fn () => Livewire::actingAs($this->teacher)->test(WorkshopHome::class, ['activity' => $this->activity->fresh()]);

        $home()->assertSee('does not fit the grading strategy')->call('changePhase', 'assessment')->assertHasErrors('phase')->assertSee('finish the assessment form first');
        $this->travel(2)->days();
        Phases::runDue();
        $this->assertSame(WorkshopPhase::Submission, $this->fresh()->phase);

        // Someone who comes in anyway cannot save an assessment that means nothing.
        $workshop->refresh()->update(['phase' => WorkshopPhase::Assessment]);
        $this->fresh();
        $this->actingAs($this->classmate)->get(route('workshops.assess', [$this->activity, $submission->id]))->assertOk()->assertSee('The assessment form is not ready yet.');
        $this->refusesToSave($submission);

        $workshop->update(['phase' => WorkshopPhase::Submission]);
        $workshop->criteria()->get()->each(fn ($criterion) => $criterion->levels()->createMany([['definition' => 'Poor', 'points' => 0], ['definition' => 'Good', 'points' => 1]]));
        $home();
        $this->assertSame(WorkshopPhase::Assessment, $this->fresh()->phase);
    }

    private function refusesToSave(WorkshopSubmission $submission): void
    {
        Livewire::actingAs($this->classmate)->test(Assess::class, ['activity' => $this->activity->fresh(), 'submissionId' => $submission->id])
            ->call('save')->assertForbidden();
        $this->assertNull($submission->assessments()->sole()->assessed_at);
    }

    public function test_the_next_phase_starts_by_itself_once(): void
    {
        $workshop = $this->workshop(['auto_switch' => true], ['due_at' => now()->addDay()]);
        $this->phase(WorkshopPhase::Submission);
        $workshop->fresh()->update(['scheduled_allocation' => ['enabled' => true, 'count' => 1] + Allocation::defaults()]);
        $this->submit($this->student);
        $this->submit($this->classmate);

        Phases::runDue();
        $this->assertSame(WorkshopPhase::Submission, $workshop->fresh()->phase);

        $this->travel(2)->days();
        Phases::runDue();
        $this->assertSame(WorkshopPhase::Assessment, $workshop->fresh()->phase);
        $this->assertDatabaseCount('workshop_assessments', 2);

        $this->phase(WorkshopPhase::Submission);
        Phases::runDue();
        $this->assertSame(WorkshopPhase::Submission, $workshop->fresh()->phase);
    }

    public function test_reopening_hides_the_grades_again(): void
    {
        $this->workshop();
        $this->assess($this->submit($this->student), $this->classmate, [5, 5]);
        $this->phase(WorkshopPhase::Closed);
        $this->assertTrue($this->activity->fresh()->gradeItem->is_visible);

        $this->phase(WorkshopPhase::Evaluation);

        $this->assertFalse($this->activity->fresh()->gradeItem->is_visible);
        $this->assertFalse($this->fresh()->assessmentItem->is_visible);
        $this->actingAs($this->student)->get(route('activities.show', $this->activity))->assertDontSee('40 of 80');
    }

    public function test_students_cannot_use_staff_actions(): void
    {
        $this->workshop(['examples_mode' => 'voluntary']);
        $submission = $this->submit($this->student);
        $this->phase(WorkshopPhase::Evaluation);
        $this->actingAs($this->classmate);

        Livewire::test(WorkshopHome::class, ['activity' => $this->activity])->call('changePhase', 'closed')->assertForbidden();
        Livewire::test(WorkshopHome::class, ['activity' => $this->activity])->call('calculate')->assertForbidden();
        $this->get(route('workshops.submission', [$this->activity, $submission->id]))->assertNotFound();
        $this->get(route('workshops.assess', [$this->activity, $submission->id]))->assertNotFound();
        $this->get(route('workshops.allocations', $this->activity))->assertForbidden();
        $this->get(route('workshops.example', [$this->activity, 'new']))->assertForbidden();

        // The writer may read their own work, but not grade it.
        Livewire::actingAs($this->student)->test(SubmissionPage::class, ['activity' => $this->activity, 'submissionId' => $submission->id])
            ->set('grade', '80')->call('saveGrade')->assertForbidden();
        $this->assertSame(WorkshopPhase::Evaluation, $this->fresh()->phase);
    }

    public function test_ids_from_another_workshop_are_not_found(): void
    {
        $this->workshop();
        $elsewhere = $this->activity;
        $submission = $this->submit($this->student);
        $example = Submissions::saveExample($elsewhere, $this->teacher, null, ['title' => 'Model', 'body' => 'x'], [], []);
        $this->workshop();
        $this->phase(WorkshopPhase::Evaluation);
        $this->actingAs($this->teacher);

        $this->get(route('workshops.submission', [$this->activity, $submission->id]))->assertNotFound();
        $this->get(route('workshops.assess', [$this->activity, $submission->id]))->assertNotFound();
        $this->get(route('workshops.example', [$this->activity, $example->id]))->assertNotFound();
        $this->get(route('workshops.form', Activity::factory()->for(Course::factory())->create()))->assertNotFound();
    }

    public function test_an_assistant_runs_the_workshop_but_does_not_change_its_form(): void
    {
        $assistant = $this->member('Ann Assistant', CourseRole::Assistant);
        $this->workshop(['examples_mode' => 'voluntary']);
        $this->submit($this->student);
        $this->actingAs($assistant);

        Livewire::test(WorkshopHome::class, ['activity' => $this->activity])->call('changePhase', 'assessment')->assertOk();
        $this->get(route('workshops.allocations', $this->activity))->assertOk();
        $this->get(route('workshops.form', $this->activity))->assertForbidden();
        $this->get(route('workshops.example', [$this->activity, 'new']))->assertForbidden();
    }
}
