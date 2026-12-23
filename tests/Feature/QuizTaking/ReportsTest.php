<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Quizzes\Reports\Grades;
use App\Livewire\Quizzes\Reports\ManualGrading;
use App\Livewire\Quizzes\Reports\QuizStatistics;
use App\Livewire\Quizzes\Reports\Responses;
use App\Models\Activity;
use App\Models\Grade;
use App\Models\Group;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Attempts;
use App\Quizzes\Reports\Statistics;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class ReportsTest extends QuizTakingTestCase
{
    private const PAGES = ['quizzes.reports', 'quizzes.reports.responses', 'quizzes.reports.statistics', 'quizzes.reports.manual'];

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->teacher = $this->member(CourseRole::Teacher);
        $this->student->update(['name' => 'Ada Lovelace']);
    }

    /** @return array<string, array{0: string, 1: int}> */
    public static function people(): array
    {
        return [
            'teacher' => ['teacher', 200], 'assistant' => ['assistant', 200], 'admin' => ['admin', 200],
            'student' => ['student', 403], 'outsider' => ['outsider', 404],
        ];
    }

    #[DataProvider('people')]
    public function test_only_staff_open_the_results(string $who, int $status): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $this->finished($quiz);
        $this->actingAs($this->person($who));

        foreach (self::PAGES as $page) {
            $this->get(route($page, $quiz))->assertStatus($status);
        }
    }

    public function test_the_results_of_another_kind_of_activity_do_not_exist(): void
    {
        $page = Activity::factory()->for($this->course)->create();

        foreach ([...self::PAGES, 'quizzes.overrides'] as $name) {
            $this->actingAs($this->teacher)->get(route($name, $page))->assertNotFound();
        }
    }

    public function test_grades_lists_attempts_with_a_mark_for_each_question_and_averages(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $waiting = $this->finished($quiz);
        $blank = $this->start($quiz, $grace = $this->student('Grace Hopper'));
        Attempts::submit($blank);
        $half = $this->start($quiz, $this->student('Alan Turing'));
        Attempts::save($this->answer($half, 'single_choice'), ['selected' => ['a1']]);
        Attempts::submit($half);

        $this->report(Grades::class, $quiz)
            ->assertSeeInOrder(['Name', 'Email address', 'State', 'Started on', 'Completed on', 'Time taken', 'Grade/100.00', 'Q. 1', '/1.00', 'Q. 5'])
            ->assertSeeInOrder(['Ada Lovelace', 'Finished', 'Not yet graded', 'Requires grading', 'Alan Turing', '20.00', 'Grace Hopper', '0.00', 'Overall average', '2 marked attempts', '10.00', '0.50'])
            ->assertSee(route('quizzes.review', $waiting).'#question-'.$this->answer($waiting, 'essay')->id, false)
            ->assertSee($grace->email)
            ->set('columns', ['grade'])->assertDontSee($grace->email)->assertDontSee('Q. 1');
    }

    public function test_a_chart_counts_the_marked_attempts_in_each_grade_range(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $this->finished($quiz); // the essay waits, so it has no grade yet
        Attempts::submit($this->start($quiz, $this->student('Grace Hopper')));
        $half = $this->start($quiz, $this->student('Alan Turing'));
        array_map(fn (string $type, array $response) => Attempts::save($this->answer($half, $type), $response), ['single_choice', 'numeric'], [['selected' => ['a1']], ['text' => '98765.43']]);
        Attempts::submit($half);
        $best = $this->finished($quiz, $this->student('Mary Jackson'));
        $this->answer($best, 'essay')->update(['points' => 1, 'marked_by' => $this->teacher->id]);
        AttemptGrader::grade($best);

        $report = $this->report(Grades::class, $quiz)
            ->assertViewHas('average', fn (array $average) => $average['ranges'] === [1, 0, 0, 0, 1, 0, 0, 0, 0, 1])
            ->assertSeeInOrder(['Marked attempts by grade', '0.00 to 10.00', '40.00 to 50.00', '90.00 to 100.00']);
        $report->set('state', 'in_progress')->assertDontSee('Marked attempts by grade');
    }

    public function test_grades_can_be_filtered_by_person_and_state(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10, 'time_expiry_action' => 'abandon']);
        $this->student('Never Came');
        $this->start($quiz, $this->student('Left Early'));
        $this->travel(11)->minutes();
        Attempts::expireOverdue();
        $this->finished($quiz);
        $this->start($quiz, $this->student('Still Busy'));
        $former = $this->student('Gone Now');
        $this->finished($quiz, $former);
        $former->enrolments()->update(['ended_at' => now()]);

        $report = $this->report(Grades::class, $quiz)->assertSee('Left Early')->assertSee('Still Busy')->assertDontSee('Never Came')->assertDontSee('Gone Now');
        $report->set('who', 'all')->assertSee('Gone Now')->assertDontSee('Never Came');
        $report->set('who', 'without')->assertSee('Never Came')->assertDontSee('Ada Lovelace');
        $report->set('who', 'either')->assertSee('Never Came')->assertSee('Ada Lovelace');
        $report->set('who', 'with')->set('state', 'finished')->assertSee('Ada Lovelace')->assertDontSee('Still Busy')->assertDontSee('Left Early');
        $report->set('state', 'in_progress')->assertSee('Still Busy')->assertDontSee('Ada Lovelace');
        $report->set('state', 'abandoned')->assertSee('Left Early')->assertSee('Never submitted')->assertDontSee('Ada Lovelace');
        $report->set('state', '')->set('last', 'B')->assertSee('Still Busy')->assertDontSee('Ada Lovelace');
    }

    public function test_grades_sort_and_download(): void
    {
        $this->student->update(['name' => '=HYPERLINK("x")']);
        $quiz = $this->quiz(activity: ['title' => 'Week one']);
        $this->finished($quiz);
        Attempts::submit($this->start($quiz, $this->student('Zed')));

        $report = $this->report(Grades::class, $quiz);
        $report->call('sortBy', 'grade')->assertSeeInOrder(['Zed', '=HYPERLINK']);
        $report->call('sortBy', 'grade')->assertSeeInOrder(['=HYPERLINK', 'Zed']);
        $report->call('sortBy', 'password')->assertStatus(422);

        $report = $this->report(Grades::class, $quiz)->call('downloadTable', 'csv')->assertFileDownloaded('week-one-grades.csv');
        $file = base64_decode($report->effects['download']['content']);
        $this->assertStringContainsString("\"'=HYPERLINK(\"\"x\"\")\"", $file);
        $this->assertStringContainsString(',100,1,1,1,1', $file);
    }

    public function test_sorting_by_grade_tells_partly_right_attempts_apart(): void
    {
        $quiz = $this->quiz();

        foreach (['Ada Best' => ['single_choice' => ['selected' => ['a1']], 'multiple_choice' => ['selected' => ['a1', 'a2']]], 'Zed Less' => ['single_choice' => ['selected' => ['a1']]]] as $name => $answers) {
            $attempt = $this->start($quiz, $this->student($name));
            array_map(fn (string $type, array $response) => Attempts::save($this->answer($attempt, $type), $response), array_keys($answers), $answers);
            Attempts::submit($attempt);
        }

        $this->report(Grades::class, $quiz)->call('sortBy', 'grade')->assertSeeInOrder(['Zed Less', 'Ada Best']);
    }

    /** @return array<string, array{0: string, 1: list<int>}> */
    public static function countedAttempts(): array
    {
        // The first attempt is half right, the second all right, the third blank, the fourth still runs.
        return ['highest' => ['highest', [2]], 'first' => ['first', [1]], 'latest' => ['latest', [3]], 'average' => ['average', [1, 2, 3, 4]]];
    }

    /** @param  list<int>  $numbers */
    #[DataProvider('countedAttempts')]
    public function test_a_report_can_show_only_the_attempt_that_counts(string $method, array $numbers): void
    {
        $quiz = $this->quiz(['max_attempts' => null, 'grading_method' => $method]);
        $half = $this->start($quiz);
        Attempts::save($this->answer($half, 'single_choice'), ['selected' => ['a1']]);
        Attempts::save($this->answer($half, 'multiple_choice'), ['selected' => ['a1', 'a2']]);
        Attempts::submit($half);
        $this->finished($quiz);
        Attempts::submit($this->start($quiz));
        $this->start($quiz);
        $this->student('Never Came');
        $label = 'Only the attempt that counts';

        foreach ([Grades::class, Responses::class] as $report) {
            $page = $this->report($report, $quiz)->assertViewHas('attempts', fn ($attempts) => $attempts->count() === 4)->set('counted', true)
                ->assertViewHas('attempts', fn ($attempts) => $attempts->pluck('number')->sort()->values()->all() === $numbers)
                ->set('who', 'either')->assertSee('Never Came');
            $method === 'average' ? $page->assertDontSee($label) : $page->assertSee($label);
        }
    }

    public function test_everything_can_be_regraded_at_once(): void
    {
        $quiz = $this->quiz();
        $attempts = [$this->finished($quiz), $this->finished($quiz, $this->student('Grace Hopper'))];
        $quiz->slots()->first()->question->latestVersion->update(['answer_key' => ['correct' => ['a3']]]);
        $report = $this->report(Grades::class, $quiz);

        $report->call('regrade', false, true)->assertSee('2 marks would change.');
        $this->assertEquals(1, $this->answer($attempts[0], 'single_choice')->points);

        $report->call('regrade', true, true)->assertSee('2 marks changed.');
        $this->assertEquals([0, 0], array_map(fn (QuizAttempt $attempt) => (float) $this->answer($attempt, 'single_choice')->points, $attempts));

        $this->report(Grades::class, $quiz, $this->member(CourseRole::Assistant))->assertDontSee('Regrade all')->call('regrade', true, true)->assertForbidden();
    }

    public function test_regrading_everything_stays_inside_the_chosen_group(): void
    {
        $quiz = $this->quiz([], ['group_mode' => 'visible']);
        $this->finished($quiz);
        $grace = $this->finished($quiz, $member = $this->student('Grace Hopper'));
        $group = Group::factory()->for($this->course)->create();
        Groups::add($group, [$member->id]);
        $quiz->slots()->first()->question->latestVersion->update(['answer_key' => ['correct' => ['a3']]]);

        $this->report(Grades::class, $quiz)->set('group', (string) $group->id)->call('regrade', true, true)->assertSee('1 mark changed.');
        $this->assertEquals(0, $this->answer($grace, 'single_choice')->points);
    }

    public function test_a_regrade_uses_the_corrected_key_and_leaves_marks_given_by_a_person(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $attempt = $this->finished($quiz);
        $this->answer($attempt, 'essay')->update(['points' => 1, 'marked_by' => $this->teacher->id]);
        $this->answer($attempt, 'multiple_choice')->update(['points' => 0.25, 'marked_by' => $this->teacher->id]);
        $open = $this->start($quiz, $this->student('Still Busy'));

        // The right planet was wrong, and a question gets more weight.
        $quiz->slots()->first()->question->versions()->create(['number' => 2, ...$quiz->slots()->first()->question->latestVersion->only('type', 'name', 'text', 'content'), 'answer_key' => ['correct' => ['a3']]]);
        $quiz->slots()->get()->last()->update(['mark' => 10]); // the essay: marked by a person, so its maximum stays

        $report = $this->report(Grades::class, $quiz->fresh())->set('selected', [$attempt->id, $open->id]);

        $report->call('regrade')->assertSee('Dry run')->assertSee('1 mark would change.')->assertSeeInOrder(['Old mark', '1.00', '0.00']);
        $this->assertEquals(1, $this->answer($attempt, 'single_choice')->points);

        $report->call('regrade', true)->assertSee('1 mark changed.');
        $this->assertEquals(0, $this->answer($attempt, 'single_choice')->points);
        $this->assertEquals(0.25, $this->answer($attempt, 'multiple_choice')->points);
        $this->assertEquals(1, $this->answer($attempt, 'essay')->max_points);
        $this->assertEquals(65, Grade::sole()->points); // 0 + 0.25 + 1 + 1 + 1 of 5
        $this->assertSame(AttemptStatus::InProgress, $open->fresh()->status);
    }

    public function test_a_regrade_skips_a_question_that_now_offers_other_choices(): void
    {
        $quiz = $this->quiz();
        $attempt = $this->finished($quiz);
        $quiz->slots()->first()->question->latestVersion->update([
            'content' => ['options' => [['id' => 'b1', 'text' => 'Other'], ['id' => 'b2', 'text' => 'Choices']]], 'answer_key' => ['correct' => ['b1']],
        ]);

        $this->report(Grades::class, $quiz)->set('selected', [$attempt->id])->call('regrade', true)->assertSee('No mark changed.');
        $this->assertEquals(1, $this->answer($attempt, 'single_choice')->points);
    }

    public function test_deleting_attempts_takes_the_grade_along(): void
    {
        $quiz = $this->quiz(['max_attempts' => null], ['completion_rule' => 'submitted']);
        $best = $this->finished($quiz);
        $worst = $this->start($quiz);
        Attempts::submit($worst);
        $elsewhere = $this->finished($this->quiz());
        $this->assertEquals(100, $this->gradeIn($quiz));

        $report = $this->report(Grades::class, $quiz)->set('selected', [$best->id, $elsewhere->id])->call('deleteSelected');
        $this->assertModelMissing($best);
        $this->assertModelExists($elsewhere);
        $this->assertEquals(0, $this->gradeIn($quiz));
        $this->assertSame(1, $quiz->completions()->count());

        $report->set('selected', [$worst->id])->call('deleteSelected');
        $this->assertNull($this->gradeIn($quiz));
        $this->assertSame(0, $quiz->completions()->count());
    }

    public function test_an_assistant_sees_results_but_cannot_regrade_or_delete(): void
    {
        $quiz = $this->quiz();
        $attempt = $this->finished($quiz);
        $assistant = $this->member(CourseRole::Assistant);

        $this->report(Grades::class, $quiz, $assistant)->assertDontSee('Delete selected attempts')
            ->set('selected', [$attempt->id])->call('regrade', true)->assertForbidden();
        $this->report(Grades::class, $quiz, $assistant)->set('selected', [$attempt->id])->call('deleteSelected')->assertForbidden();
        $this->assertModelExists($attempt);
    }

    public function test_with_separate_groups_an_assistant_only_sees_their_own(): void
    {
        $quiz = $this->quiz([], ['group_mode' => 'separate'], essay: true);
        $this->finished($quiz);
        $this->finished($quiz, $grace = $this->student('Grace Hopper'));
        $assistant = $this->member(CourseRole::Assistant);
        $group = Group::factory()->for($this->course)->create();
        Groups::add($group, [$grace->id, $assistant->id]);

        foreach ([Grades::class, Responses::class] as $report) {
            $this->report($report, $quiz, $assistant->fresh())->assertSee('Grace Hopper')->assertDontSee('Ada Lovelace');
        }

        $this->report(ManualGrading::class, $quiz, $assistant->fresh())->call('open', 5)->assertSee('Grace Hopper')->assertDontSee('Ada Lovelace');
        $this->report(QuizStatistics::class, $quiz, $assistant->fresh())->assertViewHas('counts', ['first' => 0, 'all' => 0]);
    }

    public function test_responses_show_what_was_answered_and_on_request_the_key(): void
    {
        $quiz = $this->quiz();
        $this->finished($quiz);

        $this->report(Responses::class, $quiz)
            ->assertSee('Response 1')->assertSee('Mercury')->assertSee('Venus; Mars')->assertSee('accepted-secret')
            ->assertDontSee('ACCEPTED-SECRET')->assertDontSee('Which planet is closest to the Sun?')
            ->set('showRight', true)->assertSee('Right answer 3')->assertSee('ACCEPTED-SECRET')
            ->set('showText', true)->assertSee('Which planet is closest to the Sun?')
            ->set('showResponse', false)->assertDontSee('accepted-secret')
            ->call('downloadTable', 'xlsx')->assertFileDownloaded();
    }

    public function test_manual_grading_goes_through_one_question_at_a_time(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $students = [$this->student, $this->student('Grace Hopper'), $this->student('Alan Turing')];
        $attempts = array_map(fn (User $student) => $this->finished($quiz, $student), $students);
        [$first, $second, $third] = array_map(fn (QuizAttempt $attempt) => $this->answer($attempt, 'essay'), $attempts);

        $page = $this->report(ManualGrading::class, $quiz)
            ->assertSee('Seasons')->assertSee('Grade 3 attempts')->assertDontSee('Capital of France')
            ->call('open', 5)
            ->assertSee('Because the axis is tilted.')->assertSee('Attempt 1 by Ada Lovelace')->assertSee('Mark out of 1.00');

        $page->set("marks.{$first->id}.points", '7')->call('save')->assertHasErrors("marks.{$first->id}.points");
        $page->set("marks.{$first->id}.points", '1')->set("marks.{$first->id}.comment", 'Well put.')
            ->set("marks.{$second->id}.points", '0')->call('save')->assertHasNoErrors()
            ->assertDontSee('Ada Lovelace')->assertSee('Alan Turing');

        $this->assertSame([1.0, 'Well put.', $this->teacher->id], [(float) $first->fresh()->points, $first->fresh()->feedback, $first->fresh()->marked_by]);
        $this->assertSame([AttemptStatus::Graded, AttemptStatus::Submitted], [$attempts[1]->fresh()->status, $attempts[2]->fresh()->status]);

        // The last one done: back to the list of questions.
        $page->set("marks.{$third->id}.points", '0.5')->call('save')->assertSet('slot', null)->assertDontSee('Grade 1 attempt')->assertSee('Change marks');
        $this->assertNull($third->fresh()->feedback);
    }

    public function test_two_markers_do_not_overwrite_each_other_unseen(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $essay = $this->answer($this->finished($quiz), 'essay');
        $page = $this->report(ManualGrading::class, $quiz)->call('open', 5);
        $essay->update(['points' => 0.75, 'marked_by' => $this->member(CourseRole::Teacher)->id]);

        $page->set("marks.{$essay->id}.points", '0.25')->call('save')->assertHasErrors("marks.{$essay->id}.points");
        $this->assertEquals(0.75, $essay->fresh()->points);

        $page->call('save')->assertHasNoErrors();
        $this->assertEquals(0.25, $essay->fresh()->points);
    }

    public function test_an_abandoned_attempt_cannot_be_marked(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10, 'time_expiry_action' => 'abandon'], [], essay: true);
        $attempt = $this->start($quiz);
        $this->travel(11)->minutes();
        Attempts::expireOverdue();
        $this->assertSame(AttemptStatus::Abandoned, $attempt->fresh()->status);

        $this->actingAs($this->teacher)->get(route('quizzes.mark', $attempt))->assertForbidden();
        $this->get(route('quizzes.review', $attempt))->assertOk();
        $this->report(ManualGrading::class, $quiz)->assertDontSee('Grade 1 attempt');
    }

    public function test_a_marker_cannot_reach_answers_outside_the_quiz(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $this->finished($quiz);
        $elsewhere = $this->answer($this->finished($this->quiz([], [], essay: true)), 'essay');

        $this->report(ManualGrading::class, $quiz)->call('open', 5)
            ->set("marks.{$elsewhere->id}", ['points' => '1', 'comment' => ''])->call('save');

        $this->assertNull($elsewhere->fresh()->points);
        $this->report(ManualGrading::class, $quiz)->call('open', 99)->assertNotFound();
    }

    public function test_statistics_follow_the_chosen_attempts(): void
    {
        $quiz = $this->quiz(['max_attempts' => null]);
        Attempts::submit($this->start($quiz));
        $this->finished($quiz);
        Attempts::submit($this->start($quiz, $this->student('Grace Hopper')));

        $this->report(QuizStatistics::class, $quiz)
            ->assertViewHas('counts', ['first' => 2, 'all' => 3])
            ->assertViewHas('averages', fn (array $averages) => $averages['first'] === 0.0 && abs($averages['all'] - 100 / 3) < 0.001 && $averages['highest'] === 50.0 && $averages['last'] === 50.0)
            ->assertViewHas('rows', fn ($rows) => $rows[0]['facility'] === 50.0 && $rows[0]['attempts'] === 2 && $rows[0]['intended'] === 25.0 && abs($rows[0]['guess'] - 100 / 3) < 0.001 && $rows[2]['guess'] === null)
            ->assertSeeInOrder(['How easy each question was', 'Q. 1', '50%'])
            ->assertSee('Coefficient of internal consistency')->assertSee('Discrimination index')->assertSee('Very good')
            ->set('from', 'first')
            ->assertViewHas('rows', fn ($rows) => $rows[0]['facility'] === 0.0)
            ->call('downloadTable', 'csv')->assertFileDownloaded();
    }

    public function test_statistics_without_attempts_and_a_quiz_without_questions(): void
    {
        $this->report(QuizStatistics::class, $this->quiz())->assertSee('No statistics yet');
        $empty = Activity::factory()->for($this->course)->quiz()->create()->fresh();

        foreach ([Grades::class, Responses::class, QuizStatistics::class, ManualGrading::class] as $report) {
            $this->report($report, $empty)->assertOk();
        }
    }

    public function test_statistics_do_not_send_every_attempt_to_the_database_by_number(): void
    {
        $quiz = $this->quiz(['max_attempts' => null]);
        $most = 0;
        DB::listen(function ($query) use (&$most) {
            $most = max($most, count($query->bindings));
        });
        $measure = function () use ($quiz, &$most): int {
            $most = 0;
            $this->report(QuizStatistics::class, $quiz)->set('from', 'all');

            return $most;
        };

        $this->finished($quiz);
        $before = $measure();
        $this->travel(5)->minutes();
        // More attempts than the longest query has parameters, however many that is.
        foreach (range(1, $before + 1) as $ignored) {
            Attempts::submit($this->start($quiz));
        }

        $this->assertSame($before, $measure());
    }

    public function test_the_average_row_has_as_many_cells_as_the_headings(): void
    {
        $quiz = $this->quiz();
        $this->finished($quiz);

        $table = $this->report(Grades::class, $quiz)->html();
        preg_match('/<thead.*?<\/thead>/s', $table, $head);
        preg_match('/<tr[^>]*wire:key="average".*?<\/tr>/s', $table, $average);

        // The name cell of the average stretches over the six columns from name to time taken.
        $this->assertSame(preg_match_all('/<th\b/', $head[0]), preg_match_all('/<t[dh]\b/', $average[0]) + 5);
    }

    public function test_the_formulas(): void
    {
        $values = [2.0, 4.0, 4.0, 4.0, 5.0, 5.0, 7.0, 9.0];
        $this->assertSame([5.0, 4.5], [Statistics::mean($values), Statistics::median($values)]);
        $this->assertEqualsWithDelta(2.13809, Statistics::deviation($values), 0.00001);
        // The values a spreadsheet gives for SKEW() and KURT().
        $this->assertEqualsWithDelta(0.81849, Statistics::skewness($values), 0.00001);
        $this->assertEqualsWithDelta(0.94063, Statistics::kurtosis($values), 0.00001);
        $this->assertNull(Statistics::mean([]));
        $this->assertNull(Statistics::skewness([1.0, 1.0, 1.0]));

        // Two questions that agree completely.
        $same = Statistics::reliability(['a' => [0.0, 1.0, 1.0], 'b' => [0.0, 1.0, 1.0]], [0.0, 2.0, 2.0]);
        $this->assertEqualsWithDelta(100, $same['consistency'], 0.0001);
        $this->assertEqualsWithDelta(0, $same['error_ratio'], 0.01);

        $questions = Statistics::questions(['a' => [0.0, 1.0, 1.0], 'b' => [1.0, 0.0, 0.0]], ['a' => 1.0, 'b' => 3.0]);
        $this->assertEqualsWithDelta(66.6667, $questions['a']['facility'], 0.001);
        $this->assertEqualsWithDelta(-100, $questions['a']['discrimination'], 0.0001);
        $this->assertSame(75.0, $questions['b']['intended']);
    }

    private function student(string $name): User
    {
        return User::factory()->enrolledIn($this->course, CourseRole::Student)->create(['name' => $name]);
    }

    private function gradeIn(Activity $quiz): ?float
    {
        $points = $quiz->gradeItem->grades()->where('user_id', $this->student->id)->value('points');

        return $points === null ? null : (float) $points;
    }

    private function report(string $component, Activity $quiz, ?User $person = null): Testable
    {
        return Livewire::actingAs($person ?? $this->teacher)->test($component, ['activity' => $quiz->fresh()]);
    }
}
