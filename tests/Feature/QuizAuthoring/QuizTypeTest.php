<?php

namespace Tests\Feature\QuizAuthoring;

use App\Activities\ActivityTypes;
use App\Content\Outline;
use App\Livewire\Content\CoursePage;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\GradeItem;
use App\Models\QuizOverride;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Authoring\QuizContents;
use App\Quizzes\QuizType;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Process;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class QuizTypeTest extends QuizAuthoringTestCase
{
    public function test_the_type_is_registered(): void
    {
        $this->assertInstanceOf(QuizType::class, ActivityTypes::get('quiz'));
        $this->assertTrue(ActivityTypes::get('quiz')->graded());
    }

    public function test_a_teacher_creates_a_quiz_and_it_starts_hidden(): void
    {
        $this->create()
            ->set('title', 'Week 1 quiz')
            ->set('settings.max_attempts', '')
            ->set('settings.time_limit', '2')
            ->set('settings.time_limit_unit', 'hours')
            ->set('settings.grading_method', 'latest')
            ->set('settings.shuffle_within', true)
            ->set('settings.password', 'open sesame')
            ->set('settings.delay_first', '1')
            ->set('settings.delay_first_unit', 'days')
            ->set('settings.review.during.marks', true)
            ->set('settings.review.open.attempt', false)
            ->set('settings.max_points', '20')
            ->call('save')
            ->assertHasNoErrors();

        $quiz = Activity::where('title', 'Week 1 quiz')->sole();

        $this->assertTrue($quiz->is_visible); // as the teacher chose, also before it has questions
        $this->assertNull($quiz->quiz->max_attempts);
        $this->assertSame(120, (int) $quiz->quiz->time_limit_minutes);
        $this->assertTrue(Hash::check('open sesame', $quiz->quiz->password));
        $this->assertSame(86400, (int) $quiz->quiz->delay_first_seconds);
        $this->assertTrue($quiz->quiz->review['during']['marks']);
        $this->assertSame(['attempt' => false, 'correct' => false, 'marks' => true, 'specific' => false, 'general' => false, 'answer' => false, 'overall' => true], $quiz->quiz->review['open']);
        $this->assertSame('latest', $quiz->quiz->grading_method->value);
        $this->assertTrue($quiz->quiz->shuffle_within);
        $this->assertSame('20.00', GradeItem::where('activity_id', $quiz->id)->sole()->max_points);
    }

    public function test_wrong_settings_are_refused(): void
    {
        $this->create()
            ->set('title', 'Quiz')
            ->set('settings.max_attempts', '0')
            ->set('settings.time_limit', '-5')
            ->set('settings.grading_method', 'best')
            ->set('settings.behaviour', 'magic')
            ->set('settings.navigation', 'sideways')
            ->set('settings.time_expiry_action', 'explode')
            ->set('settings.review', ['always' => ['attempt' => true]])
            ->set('settings.pass_points', '7')
            ->set('settings.max_points', '0')
            ->call('save')
            ->assertHasErrors(['settings.max_attempts', 'settings.time_limit', 'settings.grading_method', 'settings.behaviour', 'settings.navigation', 'settings.time_expiry_action',
                'settings.review', 'settings.max_points', 'settings.pass_points']);
    }

    public function test_a_wait_too_long_to_store_is_refused(): void
    {
        $edit = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->quiz->fresh()]);

        foreach (['delay_first', 'delay_later', 'grace', 'time_limit'] as $field) {
            $edit()->set('settings.time_expiry_action', 'grace')->set("settings.{$field}", '25000')->set("settings.{$field}_unit", 'days')
                ->call('save')->assertHasErrors("settings.{$field}");
        }

        $edit()->set('settings.delay_first', '365')->set('settings.delay_first_unit', 'days')->call('save')->assertHasNoErrors();
        $this->assertSame(365 * 86400, (int) $this->quiz->quiz->fresh()->delay_first_seconds);
    }

    public function test_the_password_stays_until_it_is_replaced_or_removed(): void
    {
        $this->quiz->quiz->update(['password' => 'first']);
        $edit = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->quiz->fresh()]);

        $edit()->assertSet('settings.password', '')->assertSee('A password is set.')->assertDontSee($this->quiz->quiz->fresh()->password)
            ->call('save')->assertHasNoErrors();
        $this->assertTrue(Hash::check('first', $this->quiz->quiz->fresh()->password));

        $edit()->set('settings.password', 'second')->call('save')->assertHasNoErrors();
        $this->assertTrue(Hash::check('second', $this->quiz->quiz->fresh()->password));

        $edit()->set('settings.remove_password', true)->call('save')->assertHasNoErrors();
        $this->assertNull($this->quiz->quiz->fresh()->password);
    }

    public function test_overall_feedback_takes_boundaries_in_percent_or_marks(): void
    {
        $edit = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->quiz->fresh()]);

        $edit()->set('settings.max_points', '20')
            ->set('settings.band_texts', ['Excellent', 'Good', 'Try again'])
            ->set('settings.band_bounds', ['90%', '10'])
            ->call('save')->assertHasNoErrors();

        $this->assertSame([['90.00', 'Excellent'], ['50.00', 'Good'], ['0.00', 'Try again']],
            $this->quiz->quiz->fresh()->feedbackBands->map(fn ($band) => [$band->min_percent, $band->text])->all());

        $edit()->assertSet('settings.band_bounds', ['90%', '50%'])
            ->set('settings.band_bounds', ['50%', '90%'])->call('save')->assertHasErrors('settings.band_bounds.1')
            ->set('settings.band_bounds', ['50%'])->call('save')->assertHasErrors('settings.band_bounds.1');
    }

    public function test_every_setting_survives_opening_and_saving_the_form(): void
    {
        $this->quiz->quiz->update([
            'time_limit_minutes' => 90, 'time_expiry_action' => 'grace', 'grace_seconds' => 7200, 'max_attempts' => 12, 'grading_method' => 'average',
            'questions_per_page' => 3, 'navigation' => 'sequential', 'shuffle_within' => true, 'behaviour' => 'interactive', 'builds_on_last' => true,
            'show_user_picture' => 'small', 'decimals_grade' => 1, 'decimals_marks' => 3, 'delay_first_seconds' => 3600, 'delay_later_seconds' => 172800,
        ]);
        $columns = fn () => collect($this->quiz->quiz->fresh()->getAttributes())->except('updated_at', 'review')->all();
        $before = $columns();

        Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->quiz->fresh()])
            ->assertSet('settings.time_limit', '90')->assertSet('settings.grace_unit', 'hours')->assertSet('settings.delay_later', '2')
            ->call('save')->assertHasNoErrors();

        $this->assertEquals($before, $columns());
    }

    public function test_a_copy_has_the_same_questions_and_a_reset_removes_only_attempts(): void
    {
        $question = $this->question(mark: 3);
        $this->quiz->quiz->update(['password' => 'first']);
        $this->quiz->quiz->feedbackBands()->create(['min_percent' => 0, 'text' => 'Well done']);
        $this->attempt([$question->id => ['selected' => ['a1']]]);
        QuizOverride::factory()->create(['activity_id' => $this->quiz->id, 'user_id' => $this->student->id]);

        $copy = Outline::duplicate($this->quiz->fresh());
        $this->assertSame([[$question->id, '3.00']], $copy->slots()->get()->map(fn ($slot) => [$slot->question_id, $slot->mark])->all());
        $this->assertSame('Well done', $copy->quiz->feedbackBands()->value('text'));
        $this->assertTrue(Hash::check('first', $copy->quiz->fresh()->password));
        $this->assertSame(0, $copy->attempts()->count());

        (new QuizType)->reset($this->quiz->fresh());
        $this->assertSame([0, 0, 1], [$this->quiz->attempts()->count(), $this->quiz->quiz->overrides()->count(), $this->quiz->slots()->count()]);
    }

    public function test_a_copy_in_another_course_takes_its_questions_along(): void
    {
        $question = $this->question();
        QuizContents::addRandom($this->quiz, $question->category, true, [], 1);
        $elsewhere = Activity::factory()->quiz()->create();

        QuizContents::copy($this->quiz->fresh(), $elsewhere);

        [$fixed, $random] = $elsewhere->slots()->get()->all();
        $this->assertNotSame($question->id, $fixed->question_id);
        $this->assertSame($elsewhere->course_id, $fixed->question->category->course_id);
        $this->assertSame('Closest planet', $fixed->question->latestVersion->name);
        $this->assertSame($elsewhere->course_id, $random->randomCategory->course_id);
    }

    public function test_a_quiz_with_no_questions_can_be_shown_but_not_taken(): void
    {
        $this->quiz->forceFill(['is_visible' => false])->save();

        Livewire::actingAs($this->teacher)->test(CoursePage::class, ['course' => $this->course])
            ->call('toggleActivity', $this->quiz->id)->assertHasNoErrors();
        $this->assertTrue($this->quiz->fresh()->is_visible);

        $this->actingAs($this->student)->get(route('activities.show', $this->quiz))->assertOk()
            ->assertSee('This quiz is not ready yet.')->assertDontSee('Attempt quiz');
        $this->actingAs($this->teacher)->get(route('activities.show', $this->quiz))->assertSee('This quiz has no questions yet.');
    }

    /**
     * Other tests cannot prove this: they start through the console, which loads every module early.
     * In real use each click is a new web request, so rules of modules must be there before any module is asked for.
     */
    public function test_rules_of_modules_are_active_from_the_start_of_every_web_request(): void
    {
        $result = Process::path(base_path())->run([PHP_BINARY, '-r', <<<'PHP'
            require 'vendor/autoload.php';
            $app = require 'bootstrap/app.php';
            $app->make(Illuminate\Contracts\Http\Kernel::class)->bootstrap();
            echo App\Models\User::getEventDispatcher()->hasListeners('eloquent.updating: '.App\Models\User::class) ? 'active' : 'missing';
            PHP]);

        $this->assertSame('active', $result->output(), 'ModuleServiceProvider must load the modules at boot.');
    }

    public function test_changing_which_attempt_counts_works_out_scores_again(): void
    {
        $question = $this->question();
        AttemptGrader::grade($this->attempt([$question->id => ['selected' => ['a1']]]));
        AttemptGrader::grade($this->attempt([$question->id => ['selected' => ['a2']]]));
        $this->assertSame('100.00', $this->gradeOf($this->student)->points);

        Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->quiz])
            ->set('settings.grading_method', 'latest')
            ->call('save')
            ->assertHasNoErrors();

        $this->assertSame('0.00', $this->gradeOf($this->student)->points);
    }

    public function test_a_new_completion_rule_counts_attempts_already_finished(): void
    {
        $other = $this->person('student');
        $question = $this->question();
        $this->attempt([$question->id => null], 'graded');
        $this->attempt([$question->id => null], 'in_progress', $other);

        Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->quiz])
            ->set('completion_rule', 'submitted')
            ->call('save')
            ->assertHasNoErrors();

        $this->assertSame([$this->student->id], $this->quiz->completions()->pluck('user_id')->all());
    }

    public function test_only_teachers_get_the_link_to_the_questions(): void
    {
        $labels = fn () => array_column((new QuizType)->staffLinks($this->quiz), 'label');

        $this->actingAs($this->teacher);
        $this->assertSame(['Questions', 'Results', 'Overrides'], $labels());

        $this->actingAs($this->person('assistant'));
        $this->assertSame(['Results'], $labels());
    }

    private function create(): Testable
    {
        return Livewire::actingAs($this->teacher)->test(CreateActivity::class, [
            'course' => $this->course,
            'section' => $this->quiz->section,
            'type' => 'quiz',
        ]);
    }
}
