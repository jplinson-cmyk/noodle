<?php

namespace Tests\Feature\Assignments;

use App\Activities\ActivityTypes;
use App\Assignments\AdvancedGrading;
use App\Enums\CompletionRule;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Livewire\Content\CreateActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AssignmentOverride;
use App\Models\GradingForm;
use App\Models\Scale;
use App\Models\Submission;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class AssignmentTypeTest extends AssignmentTestCase
{
    public function test_asg_1_settings_are_saved_and_loaded_and_new_marks_start_hidden(): void
    {
        $activity = Activity::factory()->for($this->course)->create(['type' => 'assignment']);
        $type = ActivityTypes::get('assignment');
        $settings = ['max_files' => 2, 'max_points' => '40', 'pass_points' => '20.5', 'word_limit' => 300, 'file_types' => 'pdf, docx',
            'max_file_mb' => 3, 'require_statement' => true, 'reopen' => 'until_pass', 'max_attempts' => 4, 'notify_late' => true,
            'remind_at' => '2027-03-01T09:00', 'hide_grader' => true, 'grading_method' => 'rubric'] + $type->defaults();
        $type->save($activity, ['file_types' => '.PDF docx,pdf'] + $settings);

        $this->assertEquals($settings, $type->load($activity->fresh()));
        $this->assertFalse($activity->fresh()->assignment->accepts_text);
        $this->assertFalse($activity->fresh()->gradeItem->is_visible);

        $type->save($activity->fresh(), ['pass_points' => '', 'accepts_text' => true] + $settings);
        $this->assertNull($activity->fresh()->gradeItem->pass_points);
        $this->assertTrue($type->load($activity->fresh())['accepts_text']);
    }

    public function test_asg_1_defaults_are_valid(): void
    {
        $this->assertTrue($this->settingsPass([]));
        $this->assertSame('100', ActivityTypes::get('assignment')->defaults()['max_points']);
    }

    #[DataProvider('badSettings')]
    public function test_asg_1_bad_settings_are_refused(array $settings): void
    {
        $this->assertFalse($this->settingsPass($settings));
    }

    public static function badSettings(): array
    {
        return [
            'unknown grade type' => [['grade_type' => 'video']],
            'scale without a scale' => [['grade_type' => 'scale']],
            'more than 20 files' => [['max_files' => 21]],
            'file types with other signs' => [['file_types' => 'pdf; rm -rf /']],
            'no files' => [['max_files' => 0]],
            'maximum of zero' => [['max_points' => '0']],
            'three decimals' => [['max_points' => '10.125']],
            'pass mark above maximum' => [['max_points' => '10', 'pass_points' => '11']],
        ];
    }

    public function test_the_maximum_cannot_go_below_a_mark_already_given(): void
    {
        GradeBook::record($this->activity->gradeItem, $this->student, 80, null, $this->teacher);

        try {
            $type = ActivityTypes::get('assignment');
            $type->save($this->activity, ['max_points' => '70'] + $type->defaults());
            $this->fail('The maximum was lowered.');
        } catch (ValidationException $e) {
            $this->assertArrayHasKey('settings.max_points', $e->errors());
        }

        $this->assertEquals(100, $this->activity->gradeItem->fresh()->max_points);
    }

    public function test_changing_the_rule_to_submitted_counts_work_already_sent(): void
    {
        $this->sent();
        $this->activity->update(['completion_rule' => CompletionRule::Submitted]);

        $type = ActivityTypes::get('assignment');
        $type->save($this->activity->fresh(), $type->defaults());

        $this->assertSame([$this->student->id], ActivityCompletion::pluck('user_id')->all());
    }

    public function test_the_type_works_inside_the_shared_activity_screens(): void
    {
        $this->actingAs($this->student)->get(route('activities.show', $this->activity))->assertOk()->assertSee('Submission status')->assertDontSee('See submissions');
        $this->actingAs($this->student)->get(route('activities.edit', $this->activity))->assertForbidden();

        $this->actingAs($this->teacher)->get(route('activities.show', $this->activity))->assertOk()->assertSee('See submissions')->assertSee('Grading summary')->assertDontSee('Submission status');
        $this->get(route('activities.edit', $this->activity))->assertOk()->assertSee('Submission types');
        $this->get(route('activities.create', [$this->course, $this->activity->section, 'assignment']))->assertOk()->assertSee('Maximum grade');
    }

    public function test_a_teacher_adds_an_assignment_with_the_shared_form(): void
    {
        $scale = Scale::create(['name' => 'Short', 'words' => ['No', 'Yes']]);

        Livewire::actingAs($this->teacher)->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->activity->section, 'type' => 'assignment'])
            ->set('title', 'Lab report')->set('settings.accepts_text', true)->set('settings.word_limit', '500')
            ->set('settings.extra_files', [UploadedFile::fake()->createWithContent('brief.txt', 'x')])
            ->set('settings.grade_type', 'scale')->call('save')->assertHasErrors('settings.scale_id')
            ->set('settings.scale_id', (string) $scale->id)->call('save')->assertHasNoErrors();

        $activity = Activity::where('title', 'Lab report')->sole();
        $this->assertSame([true, true, 500], [$activity->assignment->accepts_text, $activity->assignment->accepts_files, $activity->assignment->word_limit]);
        $this->assertSame(['scale', $scale->id, false], [$activity->gradeItem->type, $activity->gradeItem->scale_id, $activity->gradeItem->is_visible]);
        $this->assertSame('brief.txt', $activity->files()->where('collection', 'content')->sole()->name);

        // A file from another activity cannot be removed here.
        $file = $activity->files()->sole();
        $type = ActivityTypes::get('assignment');
        $type->save($this->activity, ['remove_files' => [$file->id]] + $type->defaults());
        $this->assertModelExists($file);
        $type->save($activity, ['remove_files' => [$file->id]] + $type->load($activity));
        $this->assertModelMissing($file);
    }

    public function test_group_work_and_the_workflow_are_fixed_once_there_is_work(): void
    {
        $type = ActivityTypes::get('assignment');
        $settings = $type->load($this->activity);
        $type->save($this->activity, ['workflow' => true, 'allocation' => true] + $settings);
        $this->assertTrue($this->activity->gradeItem->fresh()->is_visible); // the state of each mark decides now
        $this->sent();

        foreach (['workflow' => false, 'team_submission' => true, 'blind' => true] as $field => $value) {
            try {
                $type->save($this->activity->fresh(), [$field => $value] + $type->load($this->activity->fresh()));
                $this->fail("$field was changed.");
            } catch (ValidationException $e) {
                $this->assertArrayHasKey("settings.$field", $e->errors());
            }
        }
    }

    public function test_turning_the_workflow_on_never_shows_hidden_marks(): void
    {
        GradeBook::record($this->activity->gradeItem, $this->student, 80, null, $this->teacher);
        $type = ActivityTypes::get('assignment');

        $this->expectException(ValidationException::class);
        $type->save($this->activity->fresh(), ['workflow' => true] + $type->load($this->activity->fresh()));
    }

    public function test_a_copy_takes_the_settings_and_the_rubric_but_no_work(): void
    {
        $this->activity->assignment->update(['word_limit' => 200, 'grading_method' => 'rubric']);
        AdvancedGrading::save($this->activity, 'rubric', [
            'name' => 'Rubric', 'description' => null, 'status' => 'ready', 'options' => ['preview' => false], 'comments' => [],
            'criteria' => [['title' => 'Argument', 'levels' => [['points' => 0, 'body' => 'Weak'], ['points' => 4, 'body' => 'Good']]]],
        ]);
        $this->sent();
        AssignmentOverride::create(['activity_id' => $this->activity->id, 'user_id' => $this->student->id, 'max_attempts' => 2]);

        $copy = Activity::factory()->for($this->course)->create(['type' => 'assignment']);
        ActivityTypes::get('assignment')->duplicate($this->activity->fresh(), $copy);

        $copy = $copy->fresh();
        $form = AdvancedGrading::activeForm($copy);
        $this->assertSame([200, 'rubric', 'Argument', 2], [$copy->assignment->word_limit, $copy->assignment->grading_method, $form->criteria->sole()->title, $form->criteria->sole()->levels->count()]);
        $this->assertSame([0, 0], [Submission::where('activity_id', $copy->id)->count(), $copy->assignment->overrides()->count()]);
        $this->assertSame(2, GradingForm::count());
    }

    public function test_a_reset_removes_the_work_and_keeps_the_settings(): void
    {
        $sent = $this->sent();
        $file = FileStore::store($sent, UploadedFile::fake()->createWithContent('a.txt', 'a'), 'work', $this->student);

        ActivityTypes::get('assignment')->reset($this->activity);

        $this->assertSame(0, Submission::count());
        $this->assertModelMissing($file);
        $this->assertNotNull($this->activity->fresh()->assignment);
    }

    private function settingsPass(array $settings): bool
    {
        $type = ActivityTypes::get('assignment');

        return Validator::make(
            ['settings' => $settings + $type->defaults()],
            collect($type->rules())->mapWithKeys(fn ($rules, $key) => ["settings.{$key}" => $rules])->all(),
        )->passes();
    }
}
