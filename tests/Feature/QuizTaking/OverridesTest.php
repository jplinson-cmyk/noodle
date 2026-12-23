<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Quizzes\Reports\Overrides;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Group;
use App\Models\QuizAttempt;
use App\Models\QuizOverride;
use App\Models\User;
use App\Quizzes\Attempts;
use App\Support\LocalTime;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class OverridesTest extends QuizTakingTestCase
{
    public function test_a_teacher_gives_one_student_more_time_while_they_work(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        $attempt = $this->start($quiz);

        $this->page($quiz)
            ->assertSee('No user overrides yet')
            ->call('add')->set('who', (string) $this->student->id)->set('minutes', '30')
            ->call('save')->assertHasNoErrors()
            ->assertSee($this->student->name)->assertSee('30 minutes')->assertSee('As the quiz');

        $override = QuizOverride::sole();
        $this->assertSame([30, null, null, null, null], [$override->time_limit_minutes, $override->max_attempts, $override->opens_at, $override->closes_at, $override->password]);
        $this->assertEquals(now()->addMinutes(30), $attempt->fresh()->expires_at);
    }

    public function test_a_group_override_with_dates_and_a_password(): void
    {
        $quiz = $this->quiz([], ['opens_at' => now()->subDay(), 'closes_at' => now()->addDay()]);
        $group = Group::factory()->for($this->course)->create(['name' => 'Late shift']);
        $teacher = $this->member(CourseRole::Teacher);
        $closes = now()->addDays(3)->startOfMinute();

        $this->page($quiz, $teacher)->set('for', 'group')
            ->call('add')->set('who', (string) $group->id)
            ->set('closesAt', LocalTime::forInput($closes, $teacher))->set('attempts', '0')->set('password', 'late shift')
            ->call('save')->assertHasNoErrors()
            ->assertSee('Late shift')->assertSee('Unlimited')->assertSee('Own password');

        $override = QuizOverride::sole();
        $this->assertEquals($closes, $override->closes_at);
        $this->assertSame([null, $group->id, 0], [$override->user_id, $override->group_id, $override->max_attempts]);
        $this->assertTrue(Hash::check('late shift', $override->password));
    }

    public function test_an_override_can_be_changed_and_deleted(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        $override = QuizOverride::factory()->for($quiz)->for($this->student)->create(['time_limit_minutes' => 20, 'password' => 'secret']);
        $attempt = Attempts::start($quiz->fresh(), $this->student, 'secret');

        $page = $this->page($quiz)->call('edit', $override->id)->assertSet('minutes', '20')->assertSet('password', '')
            ->assertDontSee($override->password)
            ->set('minutes', '40')->set('who', '999')->call('save')->assertHasNoErrors();
        $this->assertSame([40, $this->student->id], [$override->fresh()->time_limit_minutes, $override->fresh()->user_id]);
        $this->assertNotNull($override->fresh()->password); // an empty field keeps it

        $page->call('edit', $override->id)->set('dropPassword', true)->call('save');
        $this->assertNull($override->fresh()->password);

        $page->call('askDelete', $override->id)->call('delete')->assertSee('No user overrides yet');
        $this->assertModelMissing($override);
        $this->assertEquals(now()->addMinutes(10), $attempt->fresh()->expires_at);
    }

    public function test_the_form_refuses_what_makes_no_sense(): void
    {
        $quiz = $this->quiz([], ['opens_at' => now()->addDay(), 'closes_at' => now()->addDays(2)]);
        $form = fn (): Testable => $this->page($quiz)->call('add')->set('who', (string) $this->student->id);

        $this->page($quiz)->call('add')->set('minutes', '5')->call('save')->assertHasErrors('who');
        $form()->call('save')->assertHasErrors('who'); // nothing is different
        $form()->set('closesAt', now()->addHour()->format('Y-m-d\TH:i'))->call('save')->assertHasErrors('closesAt'); // before the quiz opens
        $form()->set('dueAt', now()->addDays(5)->format('Y-m-d\TH:i'))->call('save')->assertHasErrors('dueAt');
        $form()->set('minutes', '-1')->call('save')->assertHasErrors('minutes');
        $form()->set('opensAt', 'soon')->call('save')->assertHasErrors('opensAt');
        $this->assertSame(0, QuizOverride::count());

        QuizOverride::factory()->for($quiz)->for($this->student)->create(['max_attempts' => 2]);
        $form()->set('minutes', '5')->call('save')->assertHasErrors('who');
        $this->assertSame(1, QuizOverride::count());
    }

    public function test_an_override_only_touches_the_attempts_of_its_people(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        $mine = $this->start($quiz);
        $other = $this->start($quiz, $this->member(CourseRole::Student));
        $grouped = $this->start($quiz, $member = $this->member(CourseRole::Student));
        $group = Group::factory()->for($this->course)->create();
        Groups::add($group, [$member->id]);
        QuizAttempt::query()->update(['expires_at' => $odd = now()->addMinutes(3)]);

        $this->page($quiz)->call('add')->set('who', (string) $this->student->id)->set('minutes', '30')->call('save')->assertHasNoErrors();
        $this->assertEquals([now()->addMinutes(30), $odd, $odd], [$mine->fresh()->expires_at, $other->fresh()->expires_at, $grouped->fresh()->expires_at]);

        $this->page($quiz)->set('for', 'group')->call('add')->set('who', (string) $group->id)->set('minutes', '20')->call('save')->assertHasNoErrors();
        $this->assertEquals([$odd, now()->addMinutes(20)], [$other->fresh()->expires_at, $grouped->fresh()->expires_at]);
    }

    public function test_new_dates_reach_every_running_attempt_without_a_query_for_each(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        QuizOverride::factory()->for($quiz)->create(['user_id' => null, 'group_id' => Group::factory()->for($this->course)->create()->id, 'time_limit_minutes' => 20]);
        $count = function () use ($quiz): int {
            $queries = 0;
            DB::listen(function () use (&$queries) {
                $queries++;
            });
            Attempts::retime(Activity::find($quiz->id));

            return $queries;
        };
        $this->start($quiz);
        $one = $count();
        $this->start($quiz, $this->member(CourseRole::Student));
        $this->start($quiz, $this->member(CourseRole::Student));

        $this->assertSame($one, $count());
    }

    public function test_an_emptied_field_goes_back_to_the_quiz(): void
    {
        $quiz = $this->quiz([], ['due_at' => now()->addDay(), 'closes_at' => now()->addDays(2)]);
        $override = QuizOverride::factory()->for($quiz)->for($this->student)->create(['due_at' => now()->addDays(3), 'closes_at' => now()->addDays(4)]);
        $teacher = $this->member(CourseRole::Teacher);

        $this->page($quiz, $teacher)->call('edit', $override->id)
            ->assertSee('The quiz: '.LocalTime::display($quiz->due_at, $teacher))
            ->set('dueAt', '')->call('save')->assertHasNoErrors()->assertSee('As the quiz');

        $this->assertNull($override->fresh()->due_at);
        $this->assertNotNull($override->fresh()->closes_at);
    }

    public function test_an_override_opens_a_quiz_early_for_one_student(): void
    {
        $quiz = $this->quiz([], ['opens_at' => now()->addDays(2), 'closes_at' => now()->addDays(3)]);
        $other = $this->member(CourseRole::Student);
        $teacher = $this->member(CourseRole::Teacher);

        $this->page($quiz, $teacher)->call('add')->set('who', (string) $this->student->id)
            ->set('opensAt', LocalTime::forInput(now()->subHour(), $teacher))->call('save')->assertHasNoErrors();

        $this->actingAs($this->student)->get(route('activities.show', $quiz))->assertOk()->assertSee('Attempt quiz');
        $this->start($quiz->fresh());
        $this->actingAs($other)->get(route('activities.show', $quiz))->assertOk()->assertSee('This quiz will open on')->assertDontSee('Attempt quiz');
        $this->assertSame([true, false], [Activity::openTo($this->student)->exists(), Activity::openTo($other)->exists()]);
    }

    public function test_an_override_reopens_a_quiz_for_a_group_and_can_open_it_later(): void
    {
        $quiz = $this->quiz([], ['opens_at' => now()->subDay(), 'closes_at' => now()->subHour()]);
        $member = $this->member(CourseRole::Student);
        Groups::add($group = Group::factory()->for($this->course)->create(), [$member->id]);
        QuizOverride::factory()->for($quiz)->create(['user_id' => null, 'group_id' => $group->id, 'closes_at' => now()->addDay()]);
        QuizOverride::factory()->for($quiz)->for($this->student)->create(['opens_at' => now()->addDays(4), 'closes_at' => now()->addDays(5)]);

        $this->actingAs($member->fresh())->get(route('activities.show', $quiz))->assertOk()->assertSee('Attempt quiz');
        $this->actingAs($this->member(CourseRole::Student))->get(route('activities.show', $quiz))->assertOk()->assertDontSee('Attempt quiz');
        $this->actingAs($this->student)->get(route('activities.show', $quiz))->assertOk()->assertSee('This quiz will open on')->assertDontSee('Attempt quiz');
    }

    public function test_only_people_and_overrides_of_this_quiz_can_be_reached(): void
    {
        $quiz = $this->quiz();
        $elsewhere = QuizOverride::factory()->create(['time_limit_minutes' => 5]);
        $group = Group::factory()->for(Course::factory())->create();

        $this->page($quiz)->call('add')->set('who', (string) User::factory()->create()->id)->set('minutes', '5')->call('save')->assertNotFound();
        $this->page($quiz)->set('for', 'group')->call('add')->set('who', (string) $group->id)->set('minutes', '5')->call('save')->assertNotFound();
        $this->page($quiz)->call('edit', $elsewhere->id)->assertNotFound();
        $this->page($quiz)->call('askDelete', $elsewhere->id)->assertNotFound();
        $this->assertSame(1, QuizOverride::count());
    }

    /** @return array<string, array{0: string, 1: int}> */
    public static function others(): array
    {
        return ['assistant' => ['assistant', 403], 'student' => ['student', 403], 'outsider' => ['outsider', 404]];
    }

    #[DataProvider('others')]
    public function test_only_teachers_manage_overrides(string $who, int $status): void
    {
        $this->actingAs($this->person($who))->get(route('quizzes.overrides', $this->quiz()))->assertStatus($status);
    }

    private function page(Activity $quiz, ?User $teacher = null): Testable
    {
        return Livewire::actingAs($teacher ?? $this->member(CourseRole::Teacher))->test(Overrides::class, ['activity' => $quiz->fresh()]);
    }
}
