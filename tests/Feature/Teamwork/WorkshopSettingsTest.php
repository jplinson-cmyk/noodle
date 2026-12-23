<?php

namespace Tests\Feature\Teamwork;

use App\Activities\ActivityTypes;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Content\Outline;
use App\Enums\WorkshopPhase;
use App\Enums\WorkshopStrategy;
use App\Files\FileStore;
use App\Livewire\Workshop\FormEditor;
use App\Models\Activity;
use App\Models\GradeItem;
use App\Models\User;
use App\Models\WorkshopCriterion;
use App\Workshop\Allocation;
use App\Workshop\Grading;
use App\Workshop\Submissions;
use App\Workshop\WorkshopType;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;

class WorkshopSettingsTest extends WorkshopTestCase
{
    public function test_a_teacher_creates_a_workshop_on_the_shared_form(): void
    {
        $section = $this->course->sections()->first() ?? $this->course->sections()->create(['title' => 'One', 'position' => 1]);
        $this->actingAs($this->teacher);

        $this->get(route('activities.create', [$this->course, $section, 'workshop']))->assertOk()
            ->assertSee('Grading strategy')->assertSee('Instructions for submission')->assertSee('Use examples');

        Livewire::test('content.create-activity', ['course' => $this->course, 'section' => $section, 'type' => 'workshop'])
            ->set('title', 'Peer review')->set('settings.submission_points', '60')->set('settings.assessment_points', '40')
            ->call('save')->assertHasNoErrors();

        $activity = Activity::where('type', 'workshop')->sole();
        $this->assertSame(WorkshopPhase::Setup, $activity->workshop->phase);
        $this->assertSame('60.00', $activity->gradeItem->max_points);
        $this->assertSame('40.00', $activity->workshop->assessmentItem->max_points);
        $this->assertSame('Peer review (assessment)', $activity->workshop->assessmentItem->title);
        $this->assertFalse($activity->gradeItem->is_visible);
        $this->assertFalse($activity->workshop->assessmentItem->is_visible);

        $this->get(route('activities.edit', $activity))->assertOk();
        $this->get(route('activities.show', $activity))->assertOk()->assertSee('Setup phase')->assertSee('Prepare the assessment form');
    }

    public function test_settings_survive_loading_and_saving_again(): void
    {
        $this->actingAs($this->teacher);
        $this->workshop(['strategy' => 'rubric', 'pass_points' => '40', 'max_files' => 3, 'late_submissions' => true, 'submit_from' => '2030-01-01T09:00', 'assess_from' => '2030-01-02T10:00', 'conclusion' => 'Well done']);
        $type = new WorkshopType;
        $before = $type->load($this->activity);

        $type->save($this->activity, $before);

        $this->assertEquals($before, $type->load($this->activity->fresh()));
        $this->assertSame('rubric', $before['strategy']);
        $this->assertSame('2030-01-02T10:00', $before['assess_from']);
        $this->assertSame('2030-01-01T09:00', $before['submit_from']);
        $this->assertSame(2, GradeItem::count());
    }

    public function test_impossible_settings_are_refused(): void
    {
        $this->actingAs($this->teacher);
        $this->workshop(values: ['due_at' => now()->addWeek()]);

        foreach ([
            'files_mode' => ['text_mode' => 'off', 'files_mode' => 'off'],
            'submit_from' => ['submit_from' => now()->addDays(8)->format('Y-m-d\TH:i')],
            'assess_from' => ['assess_from' => now()->addDay()->format('Y-m-d\TH:i')],
            'assess_until' => ['assess_from' => now()->addDays(9)->format('Y-m-d\TH:i'), 'assess_until' => now()->addDays(8)->format('Y-m-d\TH:i')],
        ] as $field => $settings) {
            $this->assertRefused($field, $settings);
        }

        $this->activity->update(['due_at' => null]);
        $this->assertRefused('auto_switch', ['auto_switch' => true]);
    }

    public function test_the_grading_strategy_is_fixed_once_the_form_was_used(): void
    {
        $this->workshop();
        $this->assess($this->submit($this->student), $this->classmate, [5, 5]);

        $this->assertRefused('strategy', ['strategy' => 'rubric']);
    }

    public function test_the_form_must_fit_a_strategy_chosen_later(): void
    {
        $this->actingAs($this->teacher);
        $this->workshop();
        $this->assertTrue(Grading::formReady($this->fresh()));
        $type = new WorkshopType;

        foreach (['rubric' => false, 'errors' => false, 'comments' => true] as $strategy => $ready) {
            $type->save($this->activity, ['strategy' => $strategy] + $type->load($this->activity));
            $this->assertSame($ready, Grading::formReady($this->fresh()), $strategy);
        }

        $type->save($this->activity, ['strategy' => 'errors'] + $type->load($this->activity));
        Livewire::test(FormEditor::class, ['activity' => $this->activity->fresh()])->call('save')->assertHasNoErrors();
        $this->assertTrue(Grading::formReady($this->fresh()));
        $this->assertFalse(Grading::formReady($this->workshop(criteria: false)));
    }

    public function test_a_backup_brings_everything_back(): void
    {
        $this->workshop(['strategy' => 'rubric', 'examples_mode' => 'voluntary']);
        foreach ($this->activity->workshop->criteria as $criterion) {
            $criterion->levels()->createMany([['definition' => 'Poor', 'points' => 0], ['definition' => 'Good', 'points' => 4]]);
        }
        $submission = $this->submit($this->student, 'Kept essay');
        FileStore::store($submission, UploadedFile::fake()->createWithContent('essay.txt', 'text'), 'work', $this->student);
        Allocation::add($submission, $this->classmate);
        $criteria = $this->fresh()->criteria()->with('levels')->get();
        Grading::assess($submission->fresh(), $this->classmate, $criteria->mapWithKeys(fn (WorkshopCriterion $criterion) => [
            $criterion->id => ['points' => 4.0, 'level' => $criterion->levels[1]->id, 'comment' => null],
        ])->all(), 'Good work');
        $this->phase(WorkshopPhase::Closed);

        $path = tempnam(sys_get_temp_dir(), 'workshop');
        Writer::write($this->course, $path, people: true, files: true);
        $archive = Archive::open($path);
        [$course] = Restorer::restore($archive, User::factory()->admin()->create(), ['title' => 'Copy', 'code' => 'COPY-1', 'category_id' => $this->course->category_id], true);
        $archive->close();
        unlink($path);

        $copy = Activity::where('course_id', $course->id)->where('type', 'workshop')->sole()->workshop;
        $this->assertSame(WorkshopPhase::Closed, $copy->phase);
        $this->assertSame($course->id, $copy->assessmentItem->course_id);
        $this->assertNotSame($this->fresh()->assessment_item_id, $copy->assessment_item_id);
        $this->assertTrue(Grading::formReady($copy));
        $work = $copy->submissions()->with('files', 'assessments.scores')->sole();
        $this->assertSame(['Kept essay', $this->student->id], [$work->title, $work->user_id]);
        $this->assertSame(['essay.txt'], $work->files->pluck('name')->all());
        $this->assertSame($copy->criteria->pluck('levels.1.id')->all(), $work->assessments->sole()->scores->pluck('workshop_level_id')->all());
        $this->assertSame('100.00', $work->assessments->sole()->percent);
    }

    public function test_the_second_grade_item_follows_the_activity(): void
    {
        $item = $this->workshop()->assessmentItem;

        $this->activity->update(['title' => 'New name']);
        $this->assertSame('New name (assessment)', $item->fresh()->title);

        $this->activity->delete();
        $this->assertSoftDeleted($item);

        $this->activity->restore();
        $this->assertNotSoftDeleted($item);
    }

    public function test_no_grade_for_assessing_means_no_second_item(): void
    {
        $workshop = $this->workshop(['assessment_points' => '0']);
        $this->assertNull($workshop->assessment_item_id);

        $type = new WorkshopType;
        $type->save($this->activity, ['assessment_points' => '20'] + $type->load($this->activity));
        $this->assertNotNull($this->fresh()->assessmentItem);

        $type->save($this->activity, ['assessment_points' => '0'] + $type->load($this->activity));
        $this->assertNull($this->fresh()->assessmentItem);
    }

    public function test_a_teacher_writes_the_form_for_every_strategy(): void
    {
        $this->actingAs($this->teacher);

        foreach (WorkshopStrategy::cases() as $strategy) {
            $workshop = $this->workshop(['strategy' => $strategy->value], criteria: false);
            $this->get(route('workshops.form', $this->activity))->assertOk()->assertSee($strategy->label());

            $editor = Livewire::test(FormEditor::class, ['activity' => $this->activity])
                ->set('rows.0.description', 'First')->set('rows.0.weight', 2)
                ->set('rows.1.description', 'Second')->call('moveRow', 1, -1)
                ->set('rows.0.levels.0.definition', 'Poor')->set('rows.0.levels.1.definition', 'Good')
                ->call('removeLevel', 0, 3)->call('removeLevel', 0, 2)
                ->set('rows.1.levels.0.definition', 'Poor')->set('rows.1.levels.1.definition', 'Good')
                ->call('removeLevel', 1, 3)->call('removeLevel', 1, 2);

            if ($strategy === WorkshopStrategy::Errors) {
                $editor->assertSet('errorGrades', [1 => 67, 2 => 33, 3 => 0])->set('errorGrades.1', 80);
            }

            $editor->call('save')->assertHasNoErrors();

            $this->assertSame(['Second', 'First'], $workshop->criteria()->pluck('description')->all());
            $this->assertCount($strategy === WorkshopStrategy::Rubric ? 2 : 0, $workshop->criteria()->first()->levels);
            $this->assertEquals($strategy === WorkshopStrategy::Errors ? [1 => 80, 2 => 33, 3 => 0] : null, $workshop->fresh()->error_grades);
        }
    }

    public function test_a_rubric_needs_different_levels(): void
    {
        $this->workshop(['strategy' => 'rubric'], criteria: false);

        Livewire::actingAs($this->teacher)->test(FormEditor::class, ['activity' => $this->activity])
            ->set('rows.0.description', 'Only')
            ->set('rows.0.levels', [['definition' => 'A', 'points' => '1'], ['definition' => 'B', 'points' => '1.0']])
            ->call('save')->assertHasErrors('rows.0.levels');

        $this->assertSame(0, WorkshopCriterion::count());
    }

    public function test_the_form_locks_when_someone_has_used_it(): void
    {
        $this->workshop();
        $editor = Livewire::actingAs($this->teacher)->test(FormEditor::class, ['activity' => $this->activity])->set('rows.0.description', 'Changed');
        $this->assess($this->submit($this->student), $this->classmate, [5, 5]);

        $editor->call('save')->assertHasErrors('rows');

        $this->assertDatabaseMissing('workshop_criteria', ['description' => 'Changed']);
    }

    public function test_a_copy_takes_the_form_and_examples_but_no_work(): void
    {
        $this->workshop(['examples_mode' => 'voluntary']);
        $example = Submissions::saveExample($this->activity, $this->teacher, null, ['title' => 'Model essay', 'body' => 'Hello'], [], []);
        FileStore::store($example, UploadedFile::fake()->createWithContent('model.txt', 'text'), 'work', $this->teacher);
        $this->assess($example, $this->teacher, [8, 6], allocate: false);
        $this->assess($example, $this->student, [1, 1], allocate: false);
        $this->submit($this->student);
        $this->phase(WorkshopPhase::Submission);

        $copy = Outline::duplicate($this->activity)->workshop;

        $this->assertSame(WorkshopPhase::Setup, $copy->phase);
        $this->assertSame(['Clear structure', 'Good sources'], $copy->criteria->pluck('description')->all());
        $this->assertSame(0, $copy->submissions()->count());
        $copied = $copy->examples()->with('files', 'assessments.scores')->sole();
        $this->assertCount(1, $copied->files);
        $this->assertCount(1, $copied->assessments);
        $this->assertSame($copy->criteria->modelKeys(), $copied->assessments[0]->scores->pluck('workshop_criterion_id')->all());
        $this->assertNotSame($this->fresh()->assessment_item_id, $copy->assessment_item_id);
    }

    public function test_reset_removes_peoples_work_and_keeps_the_form_and_examples(): void
    {
        $this->workshop(['examples_mode' => 'voluntary']);
        $example = Submissions::saveExample($this->activity, $this->teacher, null, ['title' => 'Model essay', 'body' => 'Hello'], [], []);
        $this->assess($example, $this->teacher, [8, 6], allocate: false);
        $this->assess($example, $this->student, [1, 1], allocate: false);
        $this->assess($this->submit($this->student), $this->classmate, [5, 5]);
        $this->phase(WorkshopPhase::Closed);

        ActivityTypes::get('workshop')->reset($this->activity->fresh());

        $workshop = $this->fresh();
        $this->assertSame(WorkshopPhase::Setup, $workshop->phase);
        $this->assertSame(0, $workshop->submissions()->count());
        $this->assertSame([$this->teacher->id], $example->assessments()->pluck('user_id')->all());
        $this->assertTrue(Grading::formInUse($workshop));
        $this->assertFalse($this->activity->gradeItem->is_visible);
    }

    public function test_only_teachers_reach_the_form(): void
    {
        $this->workshop();

        $this->actingAs($this->student)->get(route('workshops.form', $this->activity))->assertForbidden();
        $this->actingAs(User::factory()->create())->get(route('workshops.form', $this->activity))->assertNotFound();
    }

    /** @param  array<string, mixed>  $settings */
    private function assertRefused(string $field, array $settings): void
    {
        $type = new WorkshopType;
        $this->actingAs($this->teacher);

        try {
            $type->save($this->activity->fresh(), $settings + $type->load($this->activity->fresh()));
            $this->fail("$field was accepted.");
        } catch (ValidationException $e) {
            $this->assertSame(["settings.$field"], array_keys($e->errors()));
        }
    }
}
