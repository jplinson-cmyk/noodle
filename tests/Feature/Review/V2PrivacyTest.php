<?php

namespace Tests\Feature\Review;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Forums\Discussions;
use App\Forums\Ratings;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Lesson\Pages;
use App\Livewire\Feedback\ResponseList;
use App\Livewire\Forums\DiscussionThread;
use App\Livewire\Grades\MyGrades;
use App\Livewire\Grades\OutcomeList;
use App\Livewire\Grades\UserReport;
use App\Livewire\Home\Blocks\Timeline;
use App\Livewire\Lesson\PlayLesson;
use App\Livewire\Messages\Messenger;
use App\Livewire\Profile\BadgeList;
use App\Livewire\Quizzes\Authoring\AttemptList;
use App\Livewire\Quizzes\Authoring\MarkAttempt;
use App\Livewire\Quizzes\Taking\QuizHome;
use App\Livewire\Reports\ActivityCompletionReport;
use App\Livewire\Reports\Logs;
use App\Messages\Conversations;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Badge;
use App\Models\Conversation;
use App\Models\Group;
use App\Models\Outcome;
use App\Models\QuizAttempt;
use App\Models\Submission;
use App\Models\User;
use App\People\Accounts;
use App\Settings\Settings;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Activities\ActivitiesTestCase;

/** Who learns what about whom: groups, blind marking, anonymous answers, hidden marks and hidden activities. */
class V2PrivacyTest extends ActivitiesTestCase
{
    private User $other;

    private User $assistant;

    protected function setUp(): void
    {
        parent::setUp();

        $this->student->update(['name' => 'Ana Reef']);
        $this->other = tap($this->member())->update(['name' => 'Ben Stone']);
        $this->assistant = $this->member(CourseRole::Assistant);
    }

    /** @param  array<string, mixed>  $data */
    private function open(User $as, string $page, array $data = []): Testable
    {
        return Livewire::actingAs($as->fresh())->test($page, array_map(fn (mixed $value) => is_object($value) ? $value->fresh() : $value, $data));
    }

    /** @param  list<User>  $people */
    private function group(string $name, array $people): Group
    {
        return tap(Groups::create($this->course, ['name' => $name]), fn (Group $group) => Groups::add($group, array_column($people, 'id')));
    }

    private function text(Testable $download): string
    {
        return base64_decode($download->effects['download']['content']);
    }

    /** @return array<string, mixed> restricted to a group, and with the eye closed not even listed */
    private function onlyFor(Group $group): array
    {
        return ['availability' => ['must' => true, 'match' => 'all', 'show' => false, 'conditions' => [['type' => 'group', 'group_id' => $group->id, 'show' => false]]]];
    }

    public function test_an_assistant_sees_and_marks_only_the_attempts_of_the_own_groups(): void
    {
        $this->group('Red', [$this->assistant, $this->student]);
        $this->group('Blue', [$this->other]);
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['group_mode' => 'separate']);
        QuizAttempt::factory()->submitted()->for($quiz)->for($this->other)->create();
        $own = QuizAttempt::factory()->submitted()->for($quiz)->for($this->student)->create();

        $this->open($this->assistant, AttemptList::class, ['activity' => $quiz])->assertSee('Ana Reef')->assertDontSee('Ben Stone');
        $this->open($this->assistant, MarkAttempt::class, ['attempt' => $own])->assertViewHas('hasNext', false);
        $this->open($this->assistant, Timeline::class)->assertSee('1 to mark');
        $this->open($this->assistant, QuizHome::class, ['activity' => $quiz])->assertViewHas('attemptCount', 1);

        $this->open($this->teacher, AttemptList::class, ['activity' => $quiz])->assertSee(['Ana Reef', 'Ben Stone']);
        $this->open($this->teacher, Timeline::class)->assertSee('2 to mark');
    }

    public function test_the_log_of_one_person_or_group_does_not_undo_blind_marking(): void
    {
        $red = $this->group('Red', [$this->student]);
        $blind = Activity::factory()->for($this->course)->assignment(['blind' => true])->create(['title' => 'Blind essay']);
        $open = Activity::factory()->for($this->course)->assignment()->create(['title' => 'Open essay']);
        $this->actingAs($this->student);

        foreach ([$blind, $open] as $activity) {
            Audit::log('submission.submitted', Submission::factory()->submitted()->for($activity)->for($this->student)->create(), $this->course);
        }
        $this->actingAs($this->student)->withServerVariables(['REMOTE_ADDR' => '10.1.2.3']);
        Audit::log('course.viewed', null, $this->course);

        $rows = fn (array $filters) => $this->open($this->teacher, Logs::class, ['course' => $this->course])->set($filters)->viewData('rows');
        $contexts = fn (array $filters) => array_column($rows($filters), 'context');

        foreach ([['person' => (string) $this->student->id], ['group' => (string) $red->id]] as $filter) {
            $this->assertEqualsCanonicalizing(['Open essay', 'Marine biology'], $contexts($filter));
        }
        $file = $this->open($this->teacher, Logs::class, ['course' => $this->course])->set('person', (string) $this->student->id)->call('download', 'csv');
        $this->assertStringNotContainsString('Blind essay', $this->text($file));

        // Without a person the event is there, and nothing in its row says whose it is.
        $hidden = collect($rows([]))->firstWhere('context', 'Blind essay');
        $this->assertSame(['Name hidden', 'Name hidden', ''], [$hidden['who'], $hidden['affected'], $hidden['ip']]);

        $blind->delete();
        $this->assertNotContains('Blind essay', $contexts(['person' => (string) $this->student->id]));
        $this->assertSame('Name hidden', collect($rows([]))->firstWhere('context', 'Blind essay')['who']);
        $blind->restore();

        $blind->assignment->update(['revealed_at' => now()]);
        $this->assertContains('Blind essay', $contexts(['person' => (string) $this->student->id]));
    }

    public function test_the_completion_report_gives_no_time_that_leads_to_nameless_work(): void
    {
        $this->travelTo('2026-03-10 10:14:00');
        $essay = Activity::factory()->for($this->course)->assignment(['blind' => true])->create(['title' => 'Essay', 'completion_rule' => 'submitted']);
        $survey = $this->activity('feedback', fields: ['title' => 'Survey', 'completion_rule' => 'submitted']);
        Completion::record($essay, $this->student, 'submitted');
        Completion::record($survey, $this->student, 'submitted');
        $this->travelTo('2026-03-12 09:00:00');

        $report = fn () => $this->open($this->assistant, ActivityCompletionReport::class, ['course' => $this->course]);
        $report()->assertSee(['Ana Reef, Essay: Done', 'Ana Reef, Survey: Done'])->assertDontSee('10:14')->assertDontSee('10 Mar 2026');
        $this->assertStringNotContainsString('10 Mar 2026', $this->text($report()->call('download', 'csv')));

        $essay->assignment->update(['revealed_at' => now()]);
        $survey->feedback->update(['is_anonymous' => false]);
        $this->assertSame(2, substr_count($this->text($report()->call('download', 'csv')), '10:14'));
    }

    public function test_an_anonymous_answer_does_not_show_its_place_in_line_or_its_day(): void
    {
        $this->travelTo('2026-03-10 10:14:00');
        $survey = $this->activity('feedback');
        $item = Questions::add($survey, ['type' => 'short_text', 'prompt' => 'What went wrong?', 'options' => ['max_length' => 50]]);
        $response = Responses::send($survey, $this->student, [$item->id => 'Too fast']);
        $response->update(['number' => 4711]);

        $this->open($this->teacher, ResponseList::class, ['activity' => $survey])->assertSee('Too fast')
            ->assertSeeHtml(route('feedback.response', [$survey, 4711]))
            ->assertDontSeeHtml(route('feedback.response', [$survey, $response->id]).'"')
            ->assertDontSeeHtml("response-{$response->id}\"")
            ->assertDontSee('March 10, 2026');
        $this->actingAs($this->teacher)->get("/activities/{$survey->id}/feedback/responses/{$response->id}")->assertNotFound();
        $this->get("/activities/{$survey->id}/feedback/responses/4711")->assertOk()->assertSee('Too fast')->assertDontSee('March 10, 2026');
        $this->assertStringNotContainsString('2026-03-10', $this->get(route('feedback.export', $survey))->assertOk()->streamedContent());
    }

    public function test_students_do_not_open_the_profiles_the_course_hides_from_them(): void
    {
        $sees = fn (User $person) => $this->actingAs($this->student->fresh())->get(route('user.show', $person))->getStatusCode();
        $this->assertSame(200, $sees($this->other));

        Settings::set('students_see_participants', false);
        $this->assertSame([404, 200, 200], [$sees($this->other), $sees($this->teacher), $sees($this->student)]);
        Settings::set('students_see_participants', true);

        $this->group('Red', [$this->student]);
        $blue = $this->group('Blue', [$this->other]);
        $this->course->update(['group_mode' => 'separate']);
        $this->assertSame([404, 200, 200], [$sees($this->other), $sees($this->teacher), $sees($this->student)]);

        // A chat they already have does not lead to a page that is not there.
        $conversation = Conversations::between($this->student, $this->other);
        Conversations::send($conversation, $this->other, 'Hello');
        $this->open($this->student, Messenger::class, ['conversation' => $conversation])->assertSee('Hello')->assertDontSee('View profile');

        Groups::add($blue, [$this->student->id]);
        $this->assertSame(200, $sees($this->other));
    }

    public function test_the_ratings_of_a_post_stay_hidden_from_the_author_as_long_as_the_mark(): void
    {
        $forum = Activity::factory()->for($this->course)->forum(['rating_roles' => 'staff', 'rating_max' => 10])->create();
        $discussion = Discussions::start($forum, $this->student, 'Topic', 'Text');
        Ratings::rate($discussion->openingPost, $this->teacher, 7);
        $item = GradeBook::itemFor($forum);
        $grade = $item->grades()->where('user_id', $this->student->id)->sole();
        $thread = fn (User $as) => $this->open($as, DiscussionThread::class, ['discussion' => $discussion]);

        $thread($this->student)->assertSee('Average of ratings: 7');

        $item->update(['is_visible' => false]);
        $thread($this->student)->assertDontSee('Average of ratings');
        $thread($this->teacher)->assertSee('Average of ratings: 7');

        $item->update(['is_visible' => true]);
        $grade->forceFill(['is_hidden' => true])->save();
        $thread($this->student)->assertDontSee('Average of ratings');

        $grade->forceFill(['is_hidden' => false])->save();
        $thread($this->student)->assertSee('Average of ratings: 7');
    }

    public function test_an_activity_a_student_must_not_know_about_is_not_in_the_grades_or_a_badge(): void
    {
        $red = $this->group('Red', [$this->other]);
        $secret = Activity::factory()->for($this->course)->assignment()->create(['title' => 'Resit for Ben', ...$this->onlyFor($red)]);
        Badge::factory()->create(['course_id' => $this->course->id, 'status' => 'active', 'criteria' => ['activities' => [$secret->id]]]);
        Outcome::create(['course_id' => $this->course->id, 'name' => 'Diving', 'short_name' => 'D1'])->activities()->attach($secret);
        $item = GradeBook::itemFor($secret);
        $this->actingAs($this->student->fresh())->get(route('courses.show', $this->course))->assertDontSee('Resit for Ben');
        $sees = fn (User $as) => array_map(fn (string $page) => str_contains($this->open($as, $page, ['course' => $page === BadgeList::class ? (string) $this->course->id : $this->course])->html(), 'Resit for Ben'), [MyGrades::class, BadgeList::class, OutcomeList::class]);

        $this->assertSame([false, false, false], $sees($this->student));
        $this->assertSame([true, true, true], $sees($this->other));

        $report = fn (User $of) => $this->open($this->teacher, UserReport::class, ['course' => $this->course, 'student' => (string) $of->id])->assertSee('Resit for Ben')->set('as_student', true);
        $report($this->student)->assertDontSee('Resit for Ben');
        $report($this->other)->assertSee('Resit for Ben');

        // A mark they already have stays theirs to read.
        GradeBook::record($item, $this->student, 40.0, null, $this->teacher);
        $this->open($this->student, MyGrades::class, ['course' => $this->course])->assertSee('Resit for Ben');
    }

    /** @return array<string, array{array<string, mixed>}> */
    public static function away(): array
    {
        return ['suspended' => [['status' => 'suspended']], 'expired' => [['ends_at' => '2020-01-01 00:00:00']]];
    }

    /** @param  array<string, mixed>  $values */
    #[DataProvider('away')]
    public function test_a_group_chat_is_closed_to_someone_who_is_not_in_the_course_now(array $values): void
    {
        $group = tap($this->group('Red', [$this->student, $this->other]))->update(['messaging' => true, 'name' => 'Red team']);
        $this->open($this->student, Messenger::class, ['drawer' => true])->assertSee('Red team');
        $conversation = Conversation::where('group_id', $group->id)->sole();
        $this->student->enrolments()->sole()->forceFill($values)->save();
        Conversations::send($conversation, $this->other->fresh(), 'About Ana');

        $this->assertSame(0, Conversations::unreadCount($this->student->fresh()));
        $this->actingAs($this->student->fresh())->get(route('messages.conversation', $conversation))->assertNotFound();
        $this->open($this->student, Messenger::class, ['drawer' => true])->assertDontSee(['Red team', 'About Ana']);
        $this->actingAs($this->other->fresh())->get(route('messages.conversation', $conversation))->assertOk();

        $this->student->enrolments()->sole()->forceFill(['status' => 'active', 'ends_at' => null])->save();
        $this->actingAs($this->student->fresh())->get(route('messages.conversation', $conversation))->assertOk()->assertSee('About Ana');
    }

    public function test_a_completion_set_by_staff_keeps_no_name_after_the_account_is_erased(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create(['completion_rule' => 'viewed']);
        $this->open($this->teacher, ActivityCompletionReport::class, ['course' => $this->course])->call('override', $page->id, $this->student->id)->assertOk();
        $row = AuditEvent::where('name', 'completion.changed')->sole();
        $this->assertStringNotContainsString('Ana Reef', json_encode($row->data));

        // Rows written before this rule still hold the name.
        AuditEvent::where('id', $row->id)->toBase()->update(['data' => json_encode(['student' => 'Ana Reef', 'done' => true])]);
        $log = fn () => $this->open($this->teacher, Logs::class, ['course' => $this->course])->html();
        $this->assertStringContainsString('Ana Reef', $log());

        Accounts::erase($this->student->fresh());
        $this->assertStringNotContainsString('Ana Reef', json_encode(AuditEvent::all()->toArray()));
        $this->assertStringNotContainsString('Ana Reef', $log());
    }

    public function test_the_log_still_says_whose_completion_staff_set(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create(['completion_rule' => 'viewed']);
        $this->open($this->teacher, ActivityCompletionReport::class, ['course' => $this->course])->call('override', $page->id, $this->student->id);

        $row = $this->open($this->teacher, Logs::class, ['course' => $this->course])->viewData('rows')[0];
        $this->assertSame(['Completion changed', 'Ana Reef'], [$row['event'], $row['affected']]);
    }

    public function test_a_lesson_that_does_not_say_right_or_wrong_does_not_send_it_to_the_browser(): void
    {
        $lesson = $this->activity('lesson', ['offers_retry' => true, 'max_tries' => 3, 'default_feedback' => false]);
        Pages::add($lesson->lesson, null, ['type' => 'choice', 'title' => 'Tides', 'body' => 'Pick one', 'answers' => [
            ['id' => 'r', 'text' => 'Moon', 'points' => 1, 'jump' => 'next', 'feedback' => 'Read page 4'] + Pages::row(),
            ['id' => 'w', 'text' => 'Wind', 'points' => 0, 'jump' => 'this'] + Pages::row(),
        ]]);
        $answer = function (string $choice) use ($lesson): Testable {
            Attempts::start($lesson->fresh(), $person = $this->member());

            return $this->open($person, PlayLesson::class, ['activity' => $lesson])->set('response', $choice)->call('answer')->assertHasNoErrors();
        };

        foreach (['r', 'w'] as $choice) {
            $page = $answer($choice)->assertSee('Your answer')->assertDontSee(['That is right', 'That is not right', 'A teacher will read it']);
            $this->assertNull($page->get('result')['is_correct'], "The answer {$choice} is judged in the page data.");
        }

        $lesson->lesson->update(['default_feedback' => true]);
        $answer('r')->assertSee('That is right.');
        $answer('w')->assertSee('That is not right.')->assertSee('Try this question again');
    }
}
