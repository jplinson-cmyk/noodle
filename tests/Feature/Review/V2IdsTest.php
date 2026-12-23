<?php

namespace Tests\Feature\Review;

use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Assignments\SubmissionList;
use App\Livewire\Feedback\AnalysisPage;
use App\Livewire\Feedback\ResponseList;
use App\Livewire\Feedback\ShowResponse;
use App\Livewire\Forums\Subscribers;
use App\Livewire\Grades\CourseGrades;
use App\Livewire\Grades\Summary;
use App\Livewire\Home\Blocks\Timeline;
use App\Livewire\Lesson\LessonHome;
use App\Livewire\Messages\Messenger;
use App\Livewire\Quizzes\Authoring\AttemptList;
use App\Livewire\Quizzes\Authoring\MarkAttempt;
use App\Livewire\Reports\ActivityCompletionReport;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\FeedbackResponse;
use App\Models\Group;
use App\Models\LessonAttempt;
use App\Models\QuizAttempt;
use App\Models\Submission;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Activities\ActivitiesTestCase;

/** Pages reached by typing a number, and what numbers, times and orders give away about people. */
class V2IdsTest extends ActivitiesTestCase
{
    private User $assistant;

    private User $mine;

    private User $theirs;

    private Group $red;

    private Group $blue;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->teacher->update(['name' => 'Tess Teacher']);
        $this->mine = $this->student;
        $this->mine->update(['name' => 'Mia Mine']);
        $this->theirs = $this->named('Theo Theirs');
        $this->assistant = $this->member(CourseRole::Assistant);
        [$this->blue, $this->red] = [Groups::create($this->course, ['name' => 'Blue']), Groups::create($this->course, ['name' => 'Red'])];
        Groups::add($this->red, [$this->assistant->id, $this->mine->id]);
        Groups::add($this->blue, [$this->theirs->id]);
    }

    public function test_the_old_attempts_page_and_the_marking_after_it_hold_separate_groups(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['group_mode' => 'separate']);
        [, $attempt] = array_map(fn (User $by) => QuizAttempt::factory()->submitted()->create(['activity_id' => $quiz->id, 'user_id' => $by->id]), [$this->theirs, $this->mine]);

        $this->open(AttemptList::class, ['activity' => $quiz])->assertSee('Mia Mine')->assertDontSee('Theo Theirs');
        $this->open(MarkAttempt::class, ['attempt' => $attempt])->assertViewHas('hasNext', false);

        $this->open(AttemptList::class, ['activity' => $quiz], $this->teacher)->assertSee(['Mia Mine', 'Theo Theirs']);
        $this->open(MarkAttempt::class, ['attempt' => $attempt], $this->teacher)->assertViewHas('hasNext', true);

        // The number of attempts on a lesson page tells about the other group too.
        $lesson = $this->activity('lesson', fields: ['group_mode' => 'separate']);
        foreach ([$this->mine, $this->theirs] as $by) {
            LessonAttempt::create(['activity_id' => $lesson->id, 'user_id' => $by->id, 'number' => 1, 'started_at' => now(), 'finished_at' => now()]);
        }
        $this->open(LessonHome::class, ['activity' => $lesson])->assertViewHas('attemptCount', 1);
        $this->open(LessonHome::class, ['activity' => $lesson], $this->teacher)->assertViewHas('attemptCount', 2);
    }

    public function test_the_timeline_counts_only_the_work_an_assistant_may_mark(): void
    {
        $quiz = fn (string $title) => Activity::factory()->for($this->course)->quiz()->create(['title' => $title, 'group_mode' => 'separate']);
        [$both, $other] = [$quiz('Both quiz'), $quiz('Other quiz')];
        $essay = Activity::factory()->for($this->course)->assignment(['team_submission' => true])->create(['title' => 'Team essay', 'group_mode' => 'separate']);

        foreach ([[$both, $this->mine], [$both, $this->theirs], [$other, $this->theirs]] as [$activity, $by]) {
            QuizAttempt::factory()->submitted()->create(['activity_id' => $activity->id, 'user_id' => $by->id]);
        }
        $work = fn (User $by, ?Group $team) => Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $by->id, 'group_id' => $team?->id]);
        $work($this->theirs, $this->blue);

        $this->open(Timeline::class)->assertSee(['Both quiz', '1 to mark'])->assertDontSee(['2 to mark', 'Other quiz', 'Team essay']);
        $this->open(Timeline::class, as: $this->teacher)->assertSee(['Both quiz', '2 to mark', 'Other quiz', 'Team essay']);

        $work($this->mine, $this->red);
        $this->open(Timeline::class)->assertSee('Team essay')->assertDontSee('2 to mark');
    }

    public function test_profiles_opened_by_number_show_nobody_the_participants_page_hides(): void
    {
        $picture = fn (User $of) => tap(FileStore::store($of, UploadedFile::fake()->image('me.png'), 'avatar', $of), fn ($file) => $of->forceFill(['avatar_file_id' => $file->id])->save());
        $face = route('files.show', $picture($this->theirs));
        $this->theirs->forceFill(['email' => 'theo@example.com', 'email_visibility' => 'hidden'])->save();
        $sees = fn (User $viewer, User $person) => $this->actingAs($viewer->fresh())->get(route('user.show', $person))->getStatusCode();

        $this->assertSame([200, 200], [$sees($this->mine, $this->theirs), $sees($this->assistant, $this->theirs)]);

        $this->course->update(['group_mode' => 'separate']);
        $this->assertSame([404, 404], [$sees($this->mine, $this->theirs), $sees($this->assistant, $this->theirs)], 'people in another group');
        $this->get($face)->assertNotFound();
        $this->get(route('user.posts', $this->theirs))->assertNotFound();
        $this->assertSame([200, 200, 200], [$sees($this->mine, $this->mine), $sees($this->assistant, $this->mine), $sees($this->mine, $this->assistant)], 'the own group');
        $this->assertSame([200, 200, 200], [$sees($this->mine, $this->teacher), $sees($this->theirs, $this->assistant), $sees($this->teacher, $this->theirs)], 'course staff');
        $this->get($face)->assertOk();

        // Together in another course as well: that one does not tell about this one, nor makes the assistant staff there.
        $open = Course::factory()->create(['title' => 'Open course']);
        Enrolment::factory()->for($this->theirs)->for($open)->create();
        Enrolment::factory()->for($this->assistant)->for($open)->create();
        $this->actingAs($this->assistant->fresh())->get(route('user.show', $this->theirs))->assertOk()
            ->assertSee('Open course')->assertDontSee('Marine biology')->assertDontSee('theo@example.com');
        $this->get(route('user.show', ['user' => $this->theirs->id, 'course' => $this->course->id]))->assertNotFound();
    }

    public function test_profiles_opened_by_number_follow_the_setting_that_hides_the_list_from_students(): void
    {
        Settings::set('students_see_participants', false);
        $sees = fn (User $viewer, User $person) => $this->actingAs($viewer->fresh())->get(route('user.show', $person))->getStatusCode();

        $this->assertSame(404, $sees($this->mine, $this->theirs));
        $this->assertSame([200, 200, 200], [$sees($this->mine, $this->mine), $sees($this->mine, $this->teacher), $sees($this->assistant, $this->theirs)]);
        $this->actingAs($this->mine->fresh())->get(route('user.show'))->assertSee('Marine biology');
    }

    public function test_the_address_of_an_anonymous_answer_does_not_tell_when_it_came_in(): void
    {
        $activity = $this->activity('feedback', fields: ['completion_rule' => 'submitted']);
        $item = Questions::add($activity, ['type' => 'short_text', 'prompt' => 'What went wrong?', 'options' => ['max_length' => 50]]);
        $sent = [];

        foreach (range(1, 6) as $n) {
            $sent[] = Responses::send($activity, $this->member(), [$item->id => "Answer {$n}"]);
        }
        $ids = FeedbackResponse::pluck('id')->map(strval(...))->all();
        $numbers = fn (Testable $page) => preg_match_all('~(?:responses/|response-)(\d+)~', $page->html(), $found) ? $found[1] : [];

        $listed = $numbers($this->open(ResponseList::class, ['activity' => $activity], $this->teacher)->assertSee('Answer 1'));
        $this->assertCount(12, $listed);
        $this->assertSame([], array_values(array_intersect($listed, $ids)));

        $page = $this->open(ShowResponse::class, ['activity' => $activity, 'response' => $sent[2]->number], $this->teacher)->assertSee('Answer 3');
        $this->assertSame([], array_values(array_intersect($numbers($page), $ids)));
        $this->get(route('feedback.response', [$activity, $sent[2]->id]))->assertNotFound();
        $this->get(route('feedback.response', [$activity, $sent[2]->number]))->assertOk()->assertSee('Answer 3');

        // The analysis lists the words in no order anybody could work out from the row numbers.
        $orders = array_map(fn () => $this->open(AnalysisPage::class, ['activity' => $activity], $this->teacher)->viewData('questions')[0]['texts'], range(1, 4));
        $this->assertGreaterThan(1, count(array_unique($orders, SORT_REGULAR)));
    }

    public function test_the_completion_report_keeps_its_times_while_names_are_hidden_for_marking(): void
    {
        $this->travelTo('2026-03-10 14:03:00');
        $essay = Activity::factory()->for($this->course)->assignment(['blind' => true])->create(['title' => 'Essay', 'completion_rule' => 'submitted']);
        $page = Activity::factory()->for($this->course)->page()->create(['title' => 'Read me', 'completion_rule' => 'viewed']);
        Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $this->mine->id]);
        Completion::record($essay, $this->mine, 'submitted');
        $this->travelTo('2026-03-11 09:30:00');
        Completion::record($page, $this->mine, 'viewed');
        $this->travelTo('2026-03-12 09:00:00');

        $report = fn () => $this->open(ActivityCompletionReport::class, ['course' => $this->course]);
        $file = fn () => base64_decode($report()->call('download', 'csv')->effects['download']['content']);

        // The list of work says when each nameless piece came in.
        $this->open(SubmissionList::class, ['activity' => $essay])->assertSee('14:03')->assertDontSee('Mia Mine');
        $report()->assertDontSee('14:03')->assertSee(['Mia Mine', 'Essay: Done.', '09:30']);
        $this->assertStringContainsString('Done', $file());
        $this->assertStringContainsString('09:30', $file());
        $this->assertStringNotContainsString('14:03', $file());

        $essay->assignment->update(['revealed_at' => now()]);
        $report()->assertSee('14:03');
        $this->assertStringContainsString('14:03', $file());
    }

    public function test_the_subscribers_of_a_forum_hold_separate_groups(): void
    {
        $forum = fn (string $mode) => Activity::factory()->for($this->course)->forum()->create(['group_mode' => $mode])->fresh();

        $this->open(Subscribers::class, ['activity' => $forum('none')])->assertSee(['Mia Mine', 'Theo Theirs']);
        $this->open(Subscribers::class, ['activity' => $forum('separate')])->assertSee('Mia Mine')->assertDontSee('Theo Theirs')
            ->set('search', 'Theo')->assertDontSee('Theo Theirs');

        $this->course->update(['group_mode' => 'separate']);
        $this->open(Subscribers::class, ['activity' => $forum('none')])->assertSee('Mia Mine')->assertDontSee('Theo Theirs');
        $this->open(Subscribers::class, ['activity' => $forum('separate')], $this->teacher)->assertSee(['Mia Mine', 'Theo Theirs']);
    }

    public function test_messages_find_nobody_in_a_group_the_participants_page_hides(): void
    {
        $this->open(Messenger::class, as: $this->mine)->set('search', 'Theo')->assertSee('Theo Theirs');
        $this->course->update(['group_mode' => 'separate']);

        foreach ([$this->mine, $this->assistant] as $viewer) {
            $this->open(Messenger::class, as: $viewer)->set('search', 'Theo')->assertDontSee('Theo Theirs');
            $this->open(Messenger::class, as: $viewer)->call('writeTo', $this->theirs->id)->assertNotFound();
            $this->open(Messenger::class, as: $viewer)->call('addContact', $this->theirs->id)->assertNotFound();
            $this->open(Messenger::class, as: $viewer)->set('search', 'Tess')->assertSee('Tess Teacher');
        }

        $this->open(Messenger::class)->set('search', 'Mia')->assertSee('Mia Mine');
        $this->open(Messenger::class, as: $this->teacher)->set('search', 'Theo')->assertSee('Theo Theirs');

        // Another course they share without groups is reason enough to know each other.
        $open = Course::factory()->create();
        Enrolment::factory()->for($this->theirs)->for($open)->create();
        Enrolment::factory()->for($this->mine)->for($open)->create();
        $this->open(Messenger::class, as: $this->mine)->set('search', 'Theo')->assertSee('Theo Theirs');
    }

    public function test_a_student_in_two_groups_does_not_open_the_work_of_the_other_group(): void
    {
        Groups::add($this->blue, [$this->mine->id]); // Mia is in Blue, the first by name, and in Red
        $essay = Activity::factory()->for($this->course)->assignment(['team_submission' => true])->create(['group_mode' => 'separate'])->refresh();
        $blue = Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $this->theirs->id, 'group_id' => $this->blue->id, 'body' => 'Blue secret plans']);

        $this->actingAs($this->assistant->fresh())->get(route('assignments.mark', $blue))->assertNotFound();
        $this->open(SubmissionList::class, ['activity' => $essay])->assertSee('Mia Mine')->assertDontSee('Blue');
        $this->get(route('assignments.download', $essay))->assertNotFound();

        // The work of the group they do share is there.
        $red = Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $this->mine->id, 'group_id' => $this->red->id, 'body' => 'Red plans']);
        $this->open(SubmissionList::class, ['activity' => $essay])->assertSee('Red')->assertDontSee('Blue');
        $this->get(route('assignments.download', $essay))->assertOk();
        $this->get(route('assignments.mark', $red))->assertOk();
    }

    public function test_the_order_and_the_averages_of_the_grader_report_leave_out_hidden_marks(): void
    {
        [$high, $low] = [$this->named('Abe High'), $this->named('Bea Low')];
        Groups::add($this->blue, [$high->id, $low->id]);
        $item = Activity::factory()->for($this->course)->assignment()->create(['group_mode' => 'separate'])->refresh()->gradeItem;

        foreach ([[$high, 90], [$low, 10], [$this->mine, 50]] as [$student, $points]) {
            GradeBook::record($item, $student, $points, null, $this->teacher);
        }
        $order = fn (User $as, int $clicks) => array_reduce(range(1, $clicks), fn (Testable $page) => $page->call('sortBy', (string) $item->id), $this->open(CourseGrades::class, ['course' => $this->course], $as))
            ->viewData('students')->pluck('name')->all();

        $this->assertSame(['Theo Theirs', 'Bea Low', 'Mia Mine', 'Abe High'], $order($this->teacher, 1));
        $this->assertSame(['Abe High', 'Bea Low', 'Theo Theirs', 'Mia Mine'], $order($this->assistant, 1));
        $this->assertSame(['Mia Mine', 'Abe High', 'Bea Low', 'Theo Theirs'], $order($this->assistant, 2));

        foreach ([[$this->assistant, [50.0, 50.0, 1]], [$this->teacher, [10.0, 90.0, 3]]] as [$as, $expected]) {
            foreach ([CourseGrades::class => 'averages', Summary::class => 'numbers'] as $page => $key) {
                $numbers = $this->open($page, ['course' => $this->course], $as)->viewData($key)[$item->id];
                $this->assertSame($expected, [(float) $numbers->lowest, (float) $numbers->highest, (int) $numbers->marks], $page);
            }
        }
    }

    private function named(string $name): User
    {
        return tap($this->member())->update(['name' => $name]);
    }

    /** @param  array<string, mixed>  $data */
    private function open(string $page, array $data = [], ?User $as = null): Testable
    {
        return Livewire::actingAs(($as ?? $this->assistant)->fresh())
            ->test($page, array_map(fn (mixed $value) => is_object($value) ? $value->fresh() : $value, $data));
    }
}
