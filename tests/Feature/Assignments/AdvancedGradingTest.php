<?php

namespace Tests\Feature\Assignments;

use App\Assignments\AdvancedGrading;
use App\Livewire\Assignments\GradingFormEditor;
use App\Models\Activity;
use App\Models\Grade;
use App\Models\GradingCriterion;
use App\Models\GradingForm;
use App\Models\GradingResult;
use App\Models\User;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

/** Rubrics and marking guides. */
class AdvancedGradingTest extends AssignmentTestCase
{
    public function test_a_teacher_writes_a_rubric_and_a_marker_uses_it(): void
    {
        $this->editor()->set('method', 'rubric')->assertHasNoErrors()
            ->set('name', 'Essay rubric')
            ->set('criteria.0.title', 'Argument')->set('criteria.0.levels.0.body', 'Unclear')->set('criteria.0.levels.1.body', 'Fair')->set('criteria.0.levels.2.body', 'Strong')
            ->call('duplicateCriterion', 0)->set('criteria.1.title', 'Style')
            ->call('removeLevel', 1, 0)
            ->call('save')->assertHasNoErrors();

        $form = AdvancedGrading::activeForm($this->activity->fresh());
        [$argument, $style] = $form->criteria->all();
        $this->assertSame(['Argument', 'Style', 3, 2], [$argument->title, $style->title, $argument->levels->count(), $style->levels->count()]);

        // Argument 0 to 2 and Style 1 to 2: 2 + 1 of 4, where 1 is the lowest possible.
        $sent = $this->sent();
        $this->marking($sent)->assertSee(['Argument', 'Strong'])->assertDontSee('Grade out of 100')
            ->set("picks.{$argument->id}.level", (string) $argument->levels[2]->id)->call('save')->assertHasErrors("picks.{$style->id}")
            ->set("picks.{$style->id}.level", (string) $argument->levels[0]->id)->call('save')->assertHasErrors("picks.{$style->id}")
            ->set("picks.{$style->id}.level", (string) $style->levels[0]->id)->set("picks.{$style->id}.comment", 'Shorter sentences')
            ->call('save')->assertHasNoErrors();

        $this->assertEquals(66.67, Grade::sole()->points);
        $this->marking($sent)->assertSet("picks.{$argument->id}.level", (string) $argument->levels[2]->id)->assertSet("picks.{$style->id}.comment", 'Shorter sentences');
    }

    public function test_the_student_sees_the_rubric_before_and_the_picks_only_after_release(): void
    {
        [$argument] = $this->rubric()->criteria->all();
        $sent = $this->sent();
        $this->marking($sent)->set("picks.{$argument->id}.level", (string) $argument->levels[1]->id)->set("picks.{$argument->id}.comment", 'Secret remark')->call('save')->assertHasNoErrors();

        $hidden = $this->home()->assertSee(['Argument', 'Good'])->assertDontSee('Secret remark');
        $this->assertStringNotContainsString('Chosen', strip_tags($hidden->html()));

        $this->activity->gradeItem->update(['is_visible' => true]);
        $this->home()->assertSee('Chosen')->assertDontSee('Secret remark'); // comments are shown only when the teacher says so
        GradingForm::sole()->update(['options' => ['comments' => true, 'show_comments' => true] + GradingForm::OPTIONS]);
        $this->home()->assertSee(['Secret remark', 'Chosen']);
        $this->home($this->classmate)->assertDontSee('Secret remark');

        // The teacher can keep the rubric to the markers until then.
        GradingForm::sole()->update(['options' => ['preview' => false] + GradingForm::OPTIONS]);
        $this->home($this->classmate)->assertDontSee('Argument');
    }

    public function test_a_marking_guide_adds_the_scores_up(): void
    {
        $form = $this->guide();
        [$facts, $form2] = $form->criteria->all();
        $sent = $this->sent();

        $this->marking($sent)->assertSee('Only for markers')
            ->set("picks.{$facts->id}.points", '21')->set("picks.{$form2->id}.points", '5')->call('save')->assertHasErrors("picks.{$facts->id}")
            ->set("picks.{$facts->id}.points", '15')->call('save')->assertHasNoErrors();

        $this->activity->gradeItem->update(['is_visible' => true]);
        $this->home()->assertSee(['Check your facts', '15 / 20'])->assertDontSee('Only for markers');

        // 15 of 20 and 5 of 20, on a scale to 100.
        $this->assertEquals(50, Grade::sole()->points);
        $this->assertEqualsCanonicalizing([15.0, 5.0], GradingResult::pluck('points')->map(fn ($points) => (float) $points)->all());
    }

    public function test_used_parts_stay_and_unused_parts_can_go(): void
    {
        $form = $this->rubric();
        $argument = $form->criteria->first();
        $this->marking($this->sent())->set("picks.{$argument->id}.level", (string) $argument->levels[1]->id)->call('save');

        $this->editor()->assertSee('Work has been graded with this')->call('removeLevel', 0, 1)->call('save')->assertHasErrors('criteria');
        $this->assertSame(3, $argument->levels()->count());
        $this->editor()->call('removeLevel', 0, 2)->set('criteria.0.title', 'New name')->call('save')->assertHasNoErrors();
        $this->assertSame(['New name', 2], [$argument->fresh()->title, $argument->levels()->count()]);
        $this->editor()->call('addCriterion')->call('removeCriterion', 0)->set('criteria.0.title', 'Other')
            ->set('criteria.0.levels', [['id' => null, 'points' => '0', 'body' => 'a'], ['id' => null, 'points' => '1', 'body' => 'b']])->call('save')->assertHasErrors('criteria');
    }

    public function test_bad_forms_and_ids_from_another_assignment_are_refused(): void
    {
        $this->rubric();
        $other = Activity::factory()->for($this->course)->assignment()->create();
        $foreign = AdvancedGrading::save($other, 'rubric', $this->rubricData());

        $this->editor()->set('criteria.0.id', $foreign->criteria->first()->id)->call('save')->assertNotFound();
        $this->editor()->set('criteria.0.levels.0.id', $foreign->criteria->first()->levels->first()->id)->call('save')->assertNotFound();
        $this->editor()->set('criteria.0.levels.1.points', '0')->call('save')->assertHasErrors('criteria.0.levels');
        $this->editor()->set('criteria.0.title', '')->set('criteria.0.levels.0.points', '-1')->call('save')->assertHasErrors(['criteria.0.title', 'criteria.0.levels.0.points']);
        $this->editor()->set('method', 'magic')->assertHasErrors('method');
        $this->assertSame('Argument', GradingCriterion::find($foreign->criteria->first()->id)->title);
    }

    public function test_a_draft_form_is_not_used_and_only_teachers_write_forms(): void
    {
        $this->rubric();
        $this->editor()->call('save', false)->assertHasNoErrors();
        $this->marking($this->sent())->assertSee('Grade out of 100')->assertDontSee('Argument');
        $this->home()->assertDontSee('Argument');

        $url = route('assignments.grading-form', $this->activity);
        $this->actingAs($this->assistant)->get($url)->assertForbidden();
        $this->actingAs($this->student)->get($url)->assertForbidden();
        $this->actingAs(User::factory()->create())->get($url)->assertNotFound();
    }

    public function test_quick_grading_and_the_worksheet_stay_out_of_the_way_of_a_rubric(): void
    {
        $this->rubric();
        $this->activity->assignment->update(['offline_worksheet' => true]);

        $this->listing()->set('quick', true)->assertDontSee('Save all quick grading changes')->call('saveQuick')->assertForbidden();
        $this->listing()->call('importWorksheet')->assertNotFound();
    }

    private function editor(): Testable
    {
        return Livewire::actingAs($this->teacher)->test(GradingFormEditor::class, ['activity' => $this->activity->fresh()]);
    }

    private function rubric(): GradingForm
    {
        $this->activity->assignment->update(['grading_method' => 'rubric']);

        return AdvancedGrading::save($this->activity, 'rubric', $this->rubricData())->load('criteria.levels');
    }

    /** @return array<string, mixed> */
    private function rubricData(): array
    {
        return [
            'name' => 'Rubric', 'description' => null, 'status' => 'ready', 'options' => GradingForm::OPTIONS, 'comments' => [],
            'criteria' => [['title' => 'Argument', 'levels' => [['points' => 0, 'body' => 'Weak'], ['points' => 1, 'body' => 'Good'], ['points' => 2, 'body' => 'Great']]]],
        ];
    }

    private function guide(): GradingForm
    {
        $this->activity->assignment->update(['grading_method' => 'guide']);

        return AdvancedGrading::save($this->activity, 'guide', [
            'name' => 'Guide', 'description' => null, 'status' => 'ready', 'options' => GradingForm::OPTIONS, 'comments' => ['Well done'],
            'criteria' => [
                ['title' => 'Facts', 'student_text' => 'Check your facts', 'marker_text' => 'Only for markers', 'max_points' => 20],
                ['title' => 'Form', 'max_points' => 20],
            ],
        ])->load('criteria');
    }
}
