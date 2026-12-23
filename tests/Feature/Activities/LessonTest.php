<?php

namespace Tests\Feature\Activities;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Lesson\Marking;
use App\Lesson\Navigator;
use App\Lesson\Pages;
use App\Livewire\Content\EditActivity;
use App\Livewire\Lesson\EditPages;
use App\Livewire\Lesson\LessonHome;
use App\Livewire\Lesson\MarkEssays;
use App\Livewire\Lesson\PageForm;
use App\Livewire\Lesson\PlayLesson;
use App\Livewire\Lesson\Reports;
use App\Livewire\Lesson\ShowAttempt;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\File;
use App\Models\Grade;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Models\LessonPage;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class LessonTest extends ActivitiesTestCase
{
    /**
     * Without "right" or "wrong" after an answer, so one press leads to the next page.
     *
     * @param  array<string, mixed>  $settings
     */
    private function lesson(array $settings = [], array $fields = []): Activity
    {
        return $this->activity('lesson', $settings + ['default_feedback' => false], $fields);
    }

    /** @param  list<array<string, mixed>>|null  $rows  merged into the rows a new page starts with */
    private function page(Activity $activity, string $type, string $title, ?array $rows = null, array $values = []): LessonPage
    {
        $page = Pages::add($activity->lesson, $activity->lesson->pages()->get()->last(), $values + [
            'type' => $type, 'title' => $title, 'body' => "Text of {$title}",
            'answers' => $rows === null ? Pages::blank($type) : array_map(fn (array $row) => $row + Pages::row(), $rows),
        ]);
        $activity->lesson->unsetRelation('pages');

        return $page;
    }

    /** Right is "r", wrong is "w". */
    private function choice(Activity $activity, string $title, array $right = [], array $wrong = []): LessonPage
    {
        return $this->page($activity, 'choice', $title, [
            $right + ['id' => 'r', 'text' => "Right {$title}", 'points' => 1, 'jump' => 'next'],
            $wrong + ['id' => 'w', 'text' => "Wrong {$title}", 'points' => 0, 'jump' => 'this'],
        ]);
    }

    private function play(Activity $activity, ?User $as = null): Testable
    {
        $this->actingAs($as ?? $this->student);
        Livewire::test(LessonHome::class, ['activity' => $activity->fresh()])->call('start')->assertRedirect(route('lesson.play', $activity));

        return Livewire::test(PlayLesson::class, ['activity' => $activity->fresh()]);
    }

    private function grade(Activity $activity, ?User $student = null): ?float
    {
        $points = Grade::whereRelation('gradeItem', 'activity_id', $activity->id)->where('user_id', ($student ?? $this->student)->id)->value('points');

        return $points === null ? null : (float) $points;
    }

    public function test_settings_round_trip_and_the_password_stays_on_the_server(): void
    {
        $type = ActivityTypes::get('lesson');
        $activity = $this->lesson(['requires_password' => true, 'password' => 'sesame', 'max_tries' => 3, 'max_points' => '50', 'pass_points' => '25', 'time_limit_minutes' => 30]);
        $loaded = $type->load($activity);
        $this->assertEquals([true, '', 3, '50', '25', 30], [$loaded['requires_password'], $loaded['password'], $loaded['max_tries'], $loaded['max_points'], $loaded['pass_points'], $loaded['time_limit_minutes']]);

        // Blank keeps the password; switching it off removes it.
        $type->save($activity, $loaded);
        $this->assertSame('sesame', $activity->fresh()->lesson->password);
        $type->save($activity, ['requires_password' => false] + $loaded);
        $this->assertNull($activity->fresh()->lesson->password);

        $this->actingAs($this->teacher)->get(route('activities.create', [$this->course, $activity->section_id, 'lesson']))
            ->assertOk()->assertSee(['Tries for each question', 'Practice lesson']);
        $this->get(route('activities.show', $activity))->assertOk()->assertSee(['Edit pages', 'Reports', 'This lesson has no pages yet']);
    }

    public function test_a_copy_has_its_own_pages_and_its_jumps_lead_to_them(): void
    {
        $activity = $this->lesson(['requires_password' => true, 'password' => 'sesame']);
        $end = $this->page($activity, 'content', 'The end');
        $start = $this->page($activity, 'content', 'Start', [['id' => 'a', 'text' => 'Go', 'jump' => (string) $end->id]]);
        Attempts::start($activity, $this->student);

        $copy = Activity::factory()->for($this->course)->create(['type' => 'lesson']);
        ActivityTypes::get('lesson')->duplicate($activity, $copy);

        $pages = $copy->fresh()->lesson->pages;
        $this->assertSame(['The end', 'Start'], $pages->pluck('title')->all());
        $this->assertSame((string) $pages[0]->id, $pages[1]->answers[0]['jump']);
        $this->assertNotSame($end->id, $pages[0]->id);
        $this->assertSame((string) $end->id, $start->fresh()->answers[0]['jump']);
        $this->assertSame('sesame', $copy->fresh()->lesson->password);
        $this->assertSame(0, $copy->fresh()->lesson->attempts()->count());
    }

    public function test_a_student_goes_through_a_lesson_and_gets_a_grade(): void
    {
        $activity = $this->lesson(['shows_progress' => true, 'shows_score' => true, 'max_points' => '10', 'allows_review' => true], ['completion_rule' => 'submitted']);
        $this->page($activity, 'content', 'Introduction', [['id' => 'go', 'text' => 'Begin', 'jump' => 'next']]);
        $this->choice($activity, 'one', right: ['feedback' => 'Well **done**']);
        $this->choice($activity, 'two', wrong: ['jump' => 'next']);

        $page = $this->play($activity)->assertSee(['Introduction', 'Begin', 'Lesson progress'])->assertDontSee('Right one')
            ->call('press', 'nope')->assertSee('Introduction')
            ->call('press', 'go')->assertSee(['Right one', 'Wrong one'])
            ->call('answer')->assertHasErrors('response')
            ->set('response', 'zzz')->call('answer')->assertHasErrors('response')
            ->set('response', 'r')->call('answer')->assertSeeHtml('<strong>done</strong>')->assertSee('Your answer')
            ->call('next')->assertSee(['Right two', 'You have earned 1 of 1 points so far.']);

        // The key never reaches the browser.
        $this->assertStringNotContainsString('jump', json_encode($page->snapshot).$page->html());
        $page->set('response', 'w')->call('answer')->assertSee(['You have reached the end of the lesson', 'You earned 1 of 2 points.', '50']);

        $attempt = LessonAttempt::sole();
        $this->assertSame('50.00', $attempt->percent);
        $this->assertSame(5.0, $this->grade($activity));
        $this->assertTrue(ActivityCompletion::where('user_id', $this->student->id)->exists());

        // Once only, and nothing more can be answered.
        $page->set('response', 'r')->call('answer');
        $this->assertSame('50.00', $attempt->fresh()->percent);
        $this->get(route('activities.show', $activity))->assertSee(['You have finished this lesson. It can be taken once.', 'Look back']);
        Livewire::test(LessonHome::class, ['activity' => $activity->fresh()])->call('start')->assertForbidden();
        $this->get(route('lesson.play', $activity))->assertRedirect(route('activities.show', $activity));
        $this->get(route('lesson.attempt', [$activity, $attempt->id]))->assertOk()->assertSee(['Wrong two', 'not right']);
    }

    /** @return array<string, array{0: string, 1: list<array<string, mixed>>, 2: mixed, 3: ?float}> */
    public static function answers(): array
    {
        $words = [['id' => 'a', 'text' => '*whale*', 'points' => 2], ['id' => 'b', 'text' => '*', 'points' => 0]];
        $numbers = [['id' => 'a', 'text' => '4.5:5.5', 'points' => 3], ['id' => 'b', 'text' => '7', 'points' => 1]];
        $pairs = [['id' => 'right', 'points' => 4], ['id' => 'wrong', 'points' => 0], ['id' => 'p', 'text' => 'Cat', 'match' => 'Meow'], ['id' => 'q', 'text' => 'Dog', 'match' => 'Bark']];

        return [
            'words match without capitals' => ['short_answer', $words, 'A Blue WHALE', 2.0],
            'other words' => ['short_answer', $words, 'shark', 0.0],
            'no words' => ['short_answer', $words, '  ', null],
            'a list instead of words' => ['short_answer', $words, ['whale'], null],
            'a number in the range' => ['numeric', $numbers, '5,2', 3.0],
            'a number at the edge' => ['numeric', $numbers, '5.5', 3.0],
            'the other number' => ['numeric', $numbers, '7.0', 1.0],
            'a wrong number' => ['numeric', $numbers, '6', 0.0],
            'not a number' => ['numeric', $numbers, 'five', 0.0],
            'right pairs' => ['matching', $pairs, ['p' => '1', 'q' => '0'], 4.0],
            'wrong pairs' => ['matching', $pairs, ['p' => '0', 'q' => '1'], 0.0],
            'half the pairs' => ['matching', $pairs, ['p' => '1'], null],
            'a pair out of range' => ['matching', $pairs, ['p' => '1', 'q' => '9'], null],
        ];
    }

    /** @param  list<array<string, mixed>>  $rows */
    #[DataProvider('answers')]
    public function test_marking(string $type, array $rows, mixed $given, ?float $points): void
    {
        $page = new LessonPage(['type' => $type, 'allows_several' => false, 'answers' => array_map(fn (array $row) => $row + Pages::row(), $rows)]);

        $this->assertSame($points, Marking::mark($page, $given, true)['points'] ?? null);
        if ($points !== null) {
            $this->assertSame($points > 0 ? 1.0 : 0.0, Marking::mark($page, $given, false)['points']);
        }
    }

    public function test_marking_a_question_with_several_right_answers(): void
    {
        $page = new LessonPage(['type' => 'choice', 'allows_several' => true, 'answers' => [
            ['points' => 2, 'text' => 'A', 'id' => 'a', 'jump' => 'end'] + Pages::row(),
            ['points' => 1, 'text' => 'B', 'id' => 'b'] + Pages::row(),
            ['points' => 0, 'text' => 'C', 'id' => 'c', 'feedback' => 'Not C', 'jump' => 'previous'] + Pages::row(),
        ]]);
        $mark = fn (array $ids) => Marking::mark($page, $ids, true);

        $this->assertSame([2.0, 'end'], [$mark(['b', 'a'])['points'], $mark(['b', 'a'])['jump']]);
        $this->assertSame([0.0, 'Something is still missing.'], [$mark(['a'])['points'], $mark(['a'])['feedback']]);
        $this->assertSame([0.0, 'Not C', 'previous'], [$mark(['a', 'b', 'c'])['points'], $mark(['a', 'b', 'c'])['feedback'], $mark(['c'])['jump']]);
        $this->assertNull($mark([]));

        // What the browser gets.
        $this->assertStringNotContainsString('points', json_encode(Marking::question($page, 1)));
    }

    public function test_every_question_type_can_be_answered_on_the_page(): void
    {
        $activity = $this->lesson(['default_feedback' => true]);
        $this->page($activity, 'true_false', 'TF', [['id' => 't', 'text' => 'True', 'points' => 1], ['id' => 'f', 'text' => 'False', 'jump' => 'this']]);
        $this->page($activity, 'short_answer', 'SA', [['id' => 'a', 'text' => 'cod', 'points' => 1]]);
        $this->page($activity, 'numeric', 'NU', [['id' => 'a', 'text' => '42', 'points' => 1]]);
        $this->page($activity, 'matching', 'MA', [['id' => 'right', 'points' => 1], ['id' => 'wrong'], ['id' => 'p', 'text' => 'Cat', 'match' => 'Meow'], ['id' => 'q', 'text' => 'Dog', 'match' => 'Bark']]);
        $this->page($activity, 'essay', 'ES', [['id' => 'e', 'points' => 6]]);

        $this->play($activity)->assertSee(['True', 'False'])
            ->set('response', 't')->call('answer')->assertSee('That is right.')->call('next')
            ->assertSee('Text of SA')->set('response', 'cod')->call('answer')->call('next')
            ->assertSee('Text of NU')->set('response', '42')->call('answer')->call('next')
            ->assertSeeInOrder(['Cat', 'Bark', 'Meow', 'Dog'])->call('answer')->assertHasErrors('response')
            ->set('response.p', '1')->set('response.q', '0')->call('answer')->assertSee(['That is right.', 'Cat = Meow'])->call('next')
            ->assertSee('Text of ES')->set('response', 'My essay')->call('answer')->assertSee('A teacher will read it.')
            ->call('next')->assertSee('Your score comes when a teacher has read your essay.');
        $this->assertNull(LessonAttempt::sole()->percent);
        $this->assertNull($this->grade($activity));

        // A teacher marks the essay: 4 + 3 of 10.
        $essay = LessonAnswer::whereNotNull('max_points')->whereNull('points')->sole();
        Livewire::actingAs($this->teacher)->test(MarkEssays::class, ['activity' => $activity])->assertSee(['My essay', $this->student->name])
            ->call('mark', $essay->id)->set('points', '7')->call('save')->assertHasErrors('points')
            ->set('points', '3')->set('feedback', 'More detail, please')->call('save')->assertHasNoErrors()->assertSee('No essays are waiting');
        $this->assertSame('70.00', LessonAttempt::sole()->percent);
        $this->assertSame(70.0, $this->grade($activity));

        // Comments and scores wait until the grade is released.
        $activity->lesson->update(['allows_review' => true]);
        $url = route('lesson.attempt', [$activity, LessonAttempt::sole()->id]);
        $this->actingAs($this->student)->get($url)->assertSee('More detail, please');
        GradeBook::itemFor($activity)->update(['is_visible' => false]);
        $this->get($url)->assertOk()->assertSee('Not released yet')->assertDontSee(['More detail, please', '3 of 6 points']);
        $this->get(route('activities.show', $activity))->assertSee('Not released yet');
    }

    public function test_tries_are_limited_and_can_be_offered_again(): void
    {
        $activity = $this->lesson(['max_tries' => 2, 'offers_retry' => true, 'default_feedback' => true]);
        $question = $this->choice($activity, 'one');
        $this->choice($activity, 'two');
        $tries = fn () => LessonAnswer::where('lesson_page_id', $question->id)->whereNotNull('max_points')->count();

        $page = $this->play($activity)->set('response', 'w')->call('answer')->assertSee(['That is not right.', 'Try this question again'])
            ->call('tryAgain')->assertSee('Right one')
            ->set('response', 'w')->call('answer')->assertSee('That is not right.')->assertDontSee('Try this question again')
            ->call('tryAgain')->assertSee('Right two')->assertDontSee('Right one');
        $this->assertSame(2, $tries());

        // Back on a question without tries left, only going on is possible.
        LessonAttempt::sole()->update(['lesson_page_id' => $question->id]);
        $page->call('next')->assertSee('You have used every try for this question.')->set('response', 'r')->call('answer');
        $this->assertSame(2, $tries());
        $page->call('skip')->assertSee('Right two');
    }

    public function test_an_old_tab_cannot_answer_another_question(): void
    {
        $activity = $this->lesson(['max_tries' => 0]);
        $this->choice($activity, 'one');
        $this->choice($activity, 'two');
        $old = $this->play($activity)->assertSee('Right one');
        Livewire::test(PlayLesson::class, ['activity' => $activity->fresh()])->set('response', 'r')->call('answer')->assertSee('Right two');

        $old->set('response', 'w')->call('answer')->assertSee('Right two');
        $this->assertSame(1, LessonAnswer::whereNotNull('max_points')->count());
    }

    public function test_the_navigator(): void
    {
        $activity = $this->lesson();
        $make = fn (string $type, string $jump = 'next') => $this->page($activity, $type, $type, [['id' => 'x', 'text' => 'x', 'points' => 1, 'jump' => $jump]]);
        $intro = $make('content');
        $make('cluster', 'unseen');
        [$q1, $q2] = [$make('essay'), $make('essay')];
        $make('end_of_cluster');
        [$branch, $q3] = [$make('content'), $make('essay')];
        $make('end_of_branch', (string) $intro->id);
        $last = $make('content');
        $pages = $activity->lesson->pages()->get();
        $go = fn (LessonPage $from, string $jump, array $seen = []) => (new Navigator($pages, $seen))->follow($from, $jump)?->id;

        $this->assertSame($intro->id, (new Navigator($pages, []))->first()->id);
        // Into the cluster, around in it, and out when every question was seen.
        $this->assertContains($go($intro, 'next'), [$q1->id, $q2->id]);
        $this->assertSame($q2->id, $go($intro, 'next', [$q1->id]));
        $this->assertSame($q2->id, $go($q1, 'unseen'));
        $this->assertSame($branch->id, $go($q1, 'unseen', [$q1->id, $q2->id]));
        $this->assertSame($branch->id, $go($q2, 'next'));
        // A branch goes back to its start.
        $this->assertSame($q3->id, $go($branch, 'unseen'));
        $this->assertSame($intro->id, $go($q3, 'next'));
        $this->assertSame($intro->id, $go($q3, 'unseen', [$q3->id]));
        // Plain jumps.
        $this->assertSame($q2->id, $go($branch, 'previous'));
        $this->assertSame($intro->id, $go($intro, 'previous'));
        $this->assertSame($last->id, $go($intro, (string) $last->id));
        $this->assertSame($q1->id, $go($q1, 'this'));
        $this->assertSame($q3->id, $go($branch, '999999'));
        $this->assertNull($go($last, 'next'));
        $this->assertNull($go($intro, 'end'));
    }

    public function test_signposts_in_a_circle_end_the_lesson(): void
    {
        $activity = $this->lesson();
        $one = $this->page($activity, 'end_of_branch', 'One');
        $two = $this->page($activity, 'end_of_branch', 'Two', [['id' => 'x', 'jump' => (string) $one->id]]);
        $one->update(['answers' => [['jump' => (string) $two->id] + Pages::row()]]);

        $this->assertNull((new Navigator($activity->lesson->pages()->get(), []))->first());
    }

    public function test_after_a_right_answer_other_questions_can_follow_at_random(): void
    {
        $activity = $this->lesson(['after_correct' => 'unanswered', 'pages_to_show' => 2]);
        foreach (['one', 'two', 'three'] as $title) {
            $this->choice($activity, $title);
        }

        $this->play($activity)->set('response', 'r')->call('answer')->set('response', 'r')->call('answer')->assertSee('You have reached the end of the lesson');
        $this->assertSame(2, LessonAnswer::whereNotNull('max_points')->distinct()->count('lesson_page_id'));
        $this->assertSame(100.0, $this->grade($activity));
    }

    public function test_too_few_answers_cost_points(): void
    {
        $activity = $this->lesson(['min_questions' => 4]);
        $this->choice($activity, 'one', right: ['jump' => 'end']);
        $this->choice($activity, 'two');

        $this->play($activity)->set('response', 'r')->call('answer');
        $this->assertSame(25.0, $this->grade($activity));
    }

    public function test_retakes_count_as_average_or_highest(): void
    {
        $activity = $this->lesson(['allows_retakes' => true]);
        $this->choice($activity, 'one', wrong: ['jump' => 'next']);

        $this->play($activity)->set('response', 'r')->call('answer');
        $this->play($activity)->set('response', 'w')->call('answer')->assertSee('Take the lesson again');
        $this->assertSame(50.0, $this->grade($activity));

        $type = ActivityTypes::get('lesson');
        $type->save($activity->fresh(), ['retake_grading' => 'highest', 'max_points' => '20'] + $type->load($activity->fresh()));
        $this->assertSame(20.0, $this->grade($activity));
        $type->save($activity->fresh(), ['max_points' => '40'] + $type->load($activity->fresh()));
        $this->assertSame(40.0, $this->grade($activity));
    }

    public function test_one_press_takes_the_lesson_again(): void
    {
        $activity = $this->lesson(['allows_retakes' => true, 'shows_progress' => true]);
        $this->choice($activity, 'one', wrong: ['jump' => 'next']);
        $this->choice($activity, 'two', wrong: ['jump' => 'next']);

        $page = $this->play($activity)->set('response', 'w')->call('answer');
        $this->assertSame(50.0, Attempts::progress(LessonAttempt::sole()));
        $page->set('response', 'w')->call('answer')->call('startAgain')->assertNoRedirect()->assertSee('Right one');
        $this->assertSame([2, 0.0], [LessonAttempt::count(), Attempts::progress(LessonAttempt::latest('id')->first())]);

        // The start page asks for the password each time.
        $page->set('response', 'w')->call('answer')->set('response', 'w')->call('answer');
        $activity->lesson->update(['password' => 'sesame']);
        $page->call('startAgain')->assertRedirect(route('activities.show', $activity));
        $this->assertSame(2, LessonAttempt::count());
    }

    public function test_a_practice_lesson_records_no_grade(): void
    {
        $activity = $this->lesson(['is_practice' => true]);
        $this->choice($activity, 'one');
        $this->play($activity)->set('response', 'r')->call('answer')->assertSee('Score: 100');

        $this->assertSame(0, Grade::count());
        $this->assertNull($activity->fresh()->gradeItem);
    }

    public function test_a_graded_lesson_made_practice_leaves_the_gradebook_until_it_counts_again(): void
    {
        $activity = $this->lesson(['allows_retakes' => true, 'retake_grading' => 'highest', 'max_points' => '40', 'pass_points' => '10']);
        $this->choice($activity, 'one', wrong: ['jump' => 'next']);
        $this->play($activity)->set('response', 'w')->call('answer');
        $this->assertSame(0.0, $this->grade($activity));
        $type = ActivityTypes::get('lesson');
        $save = fn (array $settings) => $type->save($activity->fresh(), $settings + $type->load($activity->fresh()));

        $activity->update(['completion_rule' => 'passed']);
        try {
            $save(['is_practice' => true]);
            $this->fail('Nobody could ever finish this.');
        } catch (ValidationException $e) {
            $this->assertSame(['completion_rule'], array_keys($e->errors()));
        }
        $activity->update(['completion_rule' => 'submitted']);
        $save(['is_practice' => true]);
        $this->assertSame([], GradeBook::items([$this->course->id])->get()->all());
        $this->play($activity)->set('response', 'r')->call('answer')->assertSee('Score: 100');
        $this->assertNull($this->grade($activity));

        $this->assertSame(['40', '10'], [$type->load($activity->fresh())['max_points'], $type->load($activity->fresh())['pass_points']]);
        $save(['is_practice' => false]);
        $this->assertSame(40.0, $this->grade($activity));
    }

    public function test_the_password_is_asked_and_guesses_are_limited(): void
    {
        $activity = $this->lesson(['requires_password' => true, 'password' => 'sesame']);
        $this->choice($activity, 'one');
        $home = Livewire::actingAs($this->student)->test(LessonHome::class, ['activity' => $activity])->assertSee('This lesson needs a password')
            ->call('start')->assertHasErrors('password');
        $this->assertStringNotContainsString('sesame', json_encode($home->snapshot).$home->html());
        $this->get(route('lesson.play', $activity))->assertRedirect(route('activities.show', $activity));
        $home->set('password', 'sesame')->call('start')->assertRedirect(route('lesson.play', $activity));

        $home = Livewire::actingAs($this->member())->test(LessonHome::class, ['activity' => $activity]);
        foreach (range(1, 5) as $n) {
            $home->set('password', "guess {$n}")->call('start')->assertHasErrors('password');
        }
        $home->set('password', 'sesame')->call('start')->assertSee('Too many tries');
        $this->assertSame(1, LessonAttempt::count());
    }

    public function test_time_runs_out(): void
    {
        $activity = $this->lesson(['time_limit_minutes' => 10], ['completion_rule' => 'submitted']);
        $this->choice($activity, 'one');
        $this->choice($activity, 'two');
        $page = $this->play($activity)->assertSee('Time left:')->set('response', 'r')->call('answer')->assertSee('Right two');

        $this->travel(11)->minutes();
        $page->set('response', 'r')->call('answer')->assertSee('Your time is over');
        $attempt = LessonAttempt::sole();
        $this->assertSame('100.00', $attempt->percent);
        $this->assertEquals($attempt->expires_at, $attempt->finished_at);
        $this->assertSame(1, LessonAnswer::whereNotNull('max_points')->count());

        // Nobody came back: the schedule finishes it.
        $other = $this->member();
        $this->play($activity, $other);
        $this->travel(11)->minutes();
        Attempts::finishAbandoned();
        $this->assertNotNull(LessonAttempt::where('user_id', $other->id)->sole()->finished_at);
        $this->assertSame(0.0, $this->grade($activity, $other));
    }

    public function test_a_lesson_that_closes_ends_open_attempts(): void
    {
        $activity = $this->lesson();
        $this->choice($activity, 'one');
        $page = $this->play($activity);
        $activity->update(['closes_at' => now()->subMinute()]);

        $page->set('response', 'r')->call('answer')->assertSee('You have reached the end of the lesson');
        $this->assertSame(0, LessonAnswer::whereNotNull('max_points')->count());
        Livewire::test(LessonHome::class, ['activity' => $activity->fresh()])->assertDontSee('Start the lesson');
    }

    public function test_coming_back_to_an_open_attempt(): void
    {
        $activity = $this->lesson();
        $this->page($activity, 'content', 'Introduction', [['id' => 'go', 'text' => 'Begin', 'jump' => 'next']]);
        $this->choice($activity, 'one');
        $this->play($activity)->call('press', 'go');

        $this->get(route('activities.show', $activity))->assertSee('Go on where you stopped?');
        $this->get(route('lesson.play', $activity))->assertOk()->assertSee('Right one');
        Livewire::test(LessonHome::class, ['activity' => $activity->fresh()])->call('restart')->assertRedirect(route('lesson.play', $activity));
        $this->get(route('lesson.play', $activity))->assertSee('Text of Introduction');
        $this->assertSame(1, LessonAttempt::count());
    }

    public function test_the_lesson_menu(): void
    {
        $activity = $this->lesson(['shows_menu' => true]);
        $this->page($activity, 'content', 'Introduction');
        $question = $this->choice($activity, 'one');
        $hidden = $this->page($activity, 'content', 'Secret page', values: ['in_menu' => false]);
        $more = $this->page($activity, 'content', 'More');

        $page = $this->play($activity)->assertSee(['Lesson menu', 'More'])->assertDontSee('Secret page');
        $page->call('open', $more->id)->assertSee('Text of More');
        foreach ([$question, $hidden] as $not) {
            Livewire::test(PlayLesson::class, ['activity' => $activity->fresh()])->call('open', $not->id)->assertNotFound();
        }

        $activity->lesson->update(['menu_min_percent' => 80]);
        Livewire::test(PlayLesson::class, ['activity' => $activity->fresh()])->assertDontSee('Lesson menu');
    }

    public function test_a_preview_by_staff_leaves_nothing_that_counts(): void
    {
        $activity = $this->lesson(['requires_password' => true, 'password' => 'sesame'], ['completion_rule' => 'submitted']);
        $this->choice($activity, 'one');
        $this->play($activity, $this->teacher)->assertSee(['Preview', 'Right one'])->set('response', 'r')->call('answer')->assertSee('You have reached the end of the lesson');
        $this->play($activity, $this->teacher)->assertSee('Right one');

        $this->assertSame([1, 0, 0], [LessonAttempt::count(), Grade::count(), ActivityCompletion::count()]);
        $this->assertSame([], ActivityTypes::get('lesson')->submitters($activity));
        $this->get(route('lesson.attempt', [$activity, LessonAttempt::sole()->id]))->assertNotFound();
    }

    public function test_reports_and_deleting_an_attempt(): void
    {
        $activity = $this->lesson([], ['completion_rule' => 'submitted']);
        $this->choice($activity, 'one', wrong: ['jump' => 'next']);
        $other = $this->member();
        $this->play($activity)->set('response', 'r')->call('answer');
        $this->play($activity, $other)->set('response', 'w')->call('answer');
        $attempt = LessonAttempt::where('user_id', $this->student->id)->sole();

        $this->actingAs($this->teacher)->get(route('lesson.reports', $activity))->assertOk()->assertSee([$this->student->name, $other->name, 'Average score']);
        Livewire::test(Reports::class, ['activity' => $activity])->set('report', 'questions')->assertSee(['2 tries', 'Right one', 'Wrong one']);
        $this->get(route('lesson.attempt', [$activity, $attempt->id]))->assertOk()->assertSee('Right one');

        Livewire::actingAs($this->member(CourseRole::Assistant))->test(Reports::class, ['activity' => $activity])->assertOk()->call('delete', $attempt->id)->assertForbidden();
        Livewire::actingAs($this->teacher)->test(Reports::class, ['activity' => $activity])->call('delete', $attempt->id);
        $this->assertModelMissing($attempt);
        $this->assertNull($this->grade($activity));
        $this->assertFalse(ActivityCompletion::where('user_id', $this->student->id)->exists());
        $this->assertDatabaseHas('audit_events', ['name' => 'lesson.attempt_deleted']);
    }

    public function test_reports_can_be_taken_out_as_csv(): void
    {
        $activity = $this->lesson(fields: ['title' => 'Reefs']);
        $this->choice($activity, 'one', wrong: ['jump' => 'next']);
        $formula = User::factory()->enrolledIn($this->course)->create(['name' => '=1+1']);
        $this->play($activity)->set('response', 'r')->call('answer');
        $this->play($activity, $formula)->set('response', 'w')->call('answer');
        $file = fn (User $user, string $report) => base64_decode(Livewire::actingAs($user->fresh())->test(Reports::class, ['activity' => $activity->fresh()])
            ->set('report', $report)->call('download')->assertFileDownloaded("reefs-{$report}.csv")->effects['download']['content']);

        $rows = array_map(fn (string $line) => str_getcsv($line, escape: ''), explode("\n", trim($file($this->teacher, 'attempts'))));
        $this->assertCount(3, $rows);
        $this->assertEqualsCanonicalizing([["'=1+1", '1', '0'], [$this->student->name, '1', '100']], array_map(fn (array $row) => [$row[0], $row[2], $row[6]], array_slice($rows, 1)));
        $this->assertStringContainsString('one,2,1,"Right one (1)', $file($this->teacher, 'questions'));

        // An assistant with groups of their own gets only those students.
        $assistant = $this->member(CourseRole::Assistant);
        $activity->update(['group_mode' => 'separate']);
        Groups::add(Groups::create($this->course, ['name' => 'Red']), [$assistant->id, $this->student->id]);
        $content = $file($assistant, 'attempts');
        $this->assertStringContainsString($this->student->email, $content);
        $this->assertStringNotContainsString($formula->email, $content);
    }

    public function test_the_end_of_a_lesson_leads_to_the_next_activity(): void
    {
        $next = Activity::factory()->for($this->course)->page()->create(['title' => 'Tides']);
        $foreign = Activity::factory()->for(Course::factory())->page()->create(['title' => 'Elsewhere']);
        $activity = $this->lesson(['next_activity_id' => (string) $next->id, 'allows_retakes' => true]);
        $this->choice($activity, 'one');
        $type = ActivityTypes::get('lesson');
        $this->assertSame($next->id, $type->load($activity)['next_activity_id']);
        $this->actingAs($this->teacher)->get(route('activities.edit', $activity))->assertOk()->assertSee(['Next activity', 'Tides'])->assertDontSee('Elsewhere');

        $this->play($activity)->assertDontSee('Go on to')->set('response', 'r')->call('answer')->assertSee('Go on to Tides')->assertSee(route('activities.show', $next));
        $next->update(['is_visible' => false]);
        $this->play($activity)->set('response', 'r')->call('answer')->assertSee('You have reached the end of the lesson')->assertDontSee('Tides');

        foreach ([$foreign, $activity] as $wrong) {
            try {
                $type->save($activity->fresh(), ['next_activity_id' => (string) $wrong->id] + $type->load($activity));
                $this->fail('Only another activity of this course.');
            } catch (ValidationException $e) {
                $this->assertSame(['settings.next_activity_id'], array_keys($e->errors()));
            }
        }

        foreach ([[$this->course, $next->id], [Course::factory()->create(), null]] as [$course, $expected]) {
            $copy = Activity::factory()->for($course)->create(['type' => 'lesson']);
            $type->duplicate($activity->fresh(), $copy);
            $this->assertSame($expected, $copy->fresh()->lesson->next_activity_id);
        }

        $next->delete();
        $this->assertSame('', $type->load($activity->fresh())['next_activity_id']);
    }

    public function test_a_file_stays_at_hand_on_every_page(): void
    {
        Storage::fake('local');
        $activity = $this->lesson();
        $this->choice($activity, 'one');
        $this->choice($activity, 'two');
        $form = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $activity->fresh()]);
        $form()->set('settings.media', UploadedFile::fake()->create('virus.exe', 10))->call('save')->assertHasErrors('settings.media');
        $form()->set('settings.media', UploadedFile::fake()->image('map.png'))->call('save')->assertHasNoErrors();
        $file = File::sole();

        $page = $this->play($activity)->assertSee('Media: map.png')->assertSeeHtml('src="'.route('files.show', $file).'"')
            ->set('response', 'r')->call('answer')->assertSee(['Right two', 'Media: map.png']);
        $page->set('response', 'r')->call('answer')->assertDontSee('map.png');
        $this->get(route('files.show', $file))->assertOk();

        $copy = Activity::factory()->for($this->course)->create(['type' => 'lesson']);
        ActivityTypes::get('lesson')->duplicate($activity->fresh(), $copy);
        $this->assertSame('map.png', $copy->files()->sole()->name);

        $form()->assertSee('Now: map.png.')->set('settings.media', UploadedFile::fake()->createWithContent('notes.txt', 'Notes'))->call('save')->assertHasNoErrors();
        $this->assertSame(['notes.txt'], $activity->files()->pluck('name')->all());
        $form()->set('settings.removes_media', true)->call('save')->assertHasNoErrors();
        $this->assertSame([0, 1], [$activity->files()->count(), $copy->files()->count()]);
        Storage::disk('local')->assertMissing($file->path);
    }

    public function test_only_the_right_people_reach_attempts(): void
    {
        $activity = $this->lesson();
        $this->choice($activity, 'one');
        $this->play($activity)->set('response', 'r')->call('answer');
        $attempt = LessonAttempt::sole();

        $this->get(route('lesson.attempt', [$activity, $attempt->id]))->assertForbidden();
        $activity->lesson->update(['allows_review' => true]);
        $this->get(route('lesson.attempt', [$activity, $attempt->id]))->assertOk();
        $this->actingAs($this->member())->get(route('lesson.attempt', [$activity, $attempt->id]))->assertNotFound();
        $other = $this->lesson();
        $this->actingAs($this->teacher)->get(route('lesson.attempt', [$other, $attempt->id]))->assertNotFound();

        $outsider = User::factory()->create();
        foreach (['lesson.pages', 'lesson.pages.create', 'lesson.reports', 'lesson.essays'] as $route) {
            $this->actingAs($this->student)->get(route($route, $activity))->assertForbidden();
            $this->actingAs($outsider)->get(route($route, $activity))->assertNotFound();
        }
        $this->actingAs($this->member(CourseRole::Assistant))->get(route('lesson.pages', $activity))->assertForbidden();
        $this->get(route('lesson.reports', $activity))->assertOk();
        $page = Activity::factory()->for($this->course)->page()->create();
        $this->actingAs($this->teacher)->get(route('lesson.reports', $page))->assertNotFound();
    }

    public function test_a_teacher_builds_the_pages(): void
    {
        $activity = $this->lesson();
        $this->actingAs($this->teacher);
        foreach (array_keys(Pages::types()) as $type) {
            $this->get(route('lesson.pages.create', [$activity, 'type' => $type]))->assertOk();
        }
        $this->get(route('lesson.pages.create', [$activity, 'type' => 'nope']))->assertNotFound();

        $form = fn (string $type, ?int $after = null) => Livewire::withQueryParams(array_filter(['type' => $type, 'after' => $after]))->test(PageForm::class, ['activity' => $activity->fresh()]);
        $form('content')->call('save')->assertHasErrors('title')
            ->set('title', 'Welcome')->set('answers.0.jump', '424242')->call('save')->assertHasErrors('answers.0.jump')
            ->set('answers.0.jump', 'next')->call('save')->assertHasNoErrors();
        $welcome = LessonPage::sole();

        $page = $form('choice', $welcome->id)->set('title', 'Pick')->set('body', 'Which one?')->set('answers.0.points', '0')->call('save')
            ->assertHasErrors(['answers.0.text', 'answers.1.text', 'answers']);
        // The third answer stays empty, so it is dropped.
        $page->call('addRow')->call('removeRow', $page->get('answers')[3]['id'])->assertCount('answers', 3)->set('answers.0.points', '2')
            ->set('answers.0.text', 'Yes')->set('answers.1.text', 'No')->set('answers.1.jump', (string) $welcome->id)->call('save')->assertHasNoErrors();
        $pick = LessonPage::where('type', 'choice')->sole();
        $this->assertCount(2, $pick->answers);
        $this->assertSame([2.0, (string) $welcome->id], [(float) $pick->answers[0]['points'], $pick->answers[1]['jump']]);

        $form('numeric', $welcome->id)->set('title', 'Count')->set('body', 'How many?')->set('answers.0.text', '9:3')->call('save')->assertHasErrors('answers.0.text')
            ->set('answers.0.text', '3:9')->call('save')->assertHasNoErrors();
        $form('matching', $pick->id)->set('title', 'Match')->set('body', 'Match them')->call('save')->assertHasErrors('answers.2.text');
        $form('end_of_branch', $pick->id)->assertSet('answers.0.jump', (string) $welcome->id)->call('save')->assertHasNoErrors();

        $this->assertSame(['Welcome', 'Count', 'Pick', 'End of branch'], $activity->lesson->pages()->pluck('title')->all());
        Livewire::test(PageForm::class, ['activity' => $activity->fresh(), 'page' => (string) $pick->id])->assertSet('title', 'Pick')->set('title', 'Choose')->call('save')->assertHasNoErrors();

        $list = Livewire::test(EditPages::class, ['activity' => $activity])->assertSee(['Choose', 'leads to: Welcome'])->assertDontSee('Which one?')
            ->set('expanded', true)->assertSee('Which one?')
            ->call('move', $pick->id, -1)->call('duplicate', $welcome->id)->call('delete', LessonPage::where('title', 'Count')->sole()->id);
        $this->assertSame(['Welcome', 'Welcome (copy)', 'Choose', 'End of branch'], $activity->lesson->pages()->pluck('title')->all());

        $foreign = $this->page($this->activity('lesson', course: Course::factory()->create()), 'content', 'Foreign');
        $list->call('delete', $foreign->id)->assertNotFound();
        $this->get(route('lesson.pages.edit', [$activity, $foreign->id]))->assertNotFound();
    }

    public function test_reset_clears_attempts_but_keeps_pages(): void
    {
        $activity = $this->lesson();
        $this->choice($activity, 'one');
        $this->play($activity)->set('response', 'r')->call('answer');
        $this->assertSame([$this->student->id], ActivityTypes::get('lesson')->submitters($activity));

        ActivityTypes::get('lesson')->reset($activity);
        $this->assertSame([0, 0, 1], [LessonAttempt::count(), LessonAnswer::count(), $activity->lesson->pages()->count()]);
    }

    public function test_a_deleted_page_does_not_strand_a_student(): void
    {
        $activity = $this->lesson();
        $this->page($activity, 'content', 'Introduction', [['id' => 'go', 'text' => 'Begin', 'jump' => 'next']]);
        $question = $this->choice($activity, 'one');
        $page = $this->play($activity)->call('press', 'go');
        $question->delete();

        $page->set('response', 'r')->call('answer')->assertSee('Text of Introduction')->call('press', 'go')->assertSee('You have reached the end of the lesson');
        Livewire::actingAs($this->teacher)->test(ShowAttempt::class, ['activity' => $activity, 'attempt' => (string) LessonAttempt::sole()->id])->assertOk();
    }
}
