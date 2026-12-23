<?php

namespace Tests\Feature\Teamwork;

use App\Enums\CourseRole;
use App\Enums\WorkshopPhase;
use App\Groups\Groups;
use App\Livewire\Workshop\Allocations;
use App\Livewire\Workshop\WorkshopHome;
use App\Models\Group;
use App\Models\User;
use App\Models\WorkshopAssessment;
use App\Workshop\Allocation;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;

class WorkshopAllocationTest extends WorkshopTestCase
{
    public function test_random_allocation_is_even_and_fills_gaps_only(): void
    {
        $workshop = $this->workshop();
        $this->everyoneSubmits(7);
        $idle = $this->member('Zed Idle');

        $this->assertSame(['added' => 21, 'missing' => 0], Allocation::random($workshop, Allocation::defaults()));
        $this->assertSame([3], $this->pairs()->countBy('reviewer')->unique()->values()->all());
        $this->assertSame([3], $this->pairs()->countBy('author')->unique()->values()->all());
        $this->assertTrue($this->pairs()->every(fn (array $pair) => $pair['author'] !== $pair['reviewer']));
        $this->assertFalse($this->pairs()->contains('reviewer', $idle->id));

        $this->assertSame(['added' => 0, 'missing' => 0], Allocation::random($workshop, Allocation::defaults()));
        $this->assertSame(['added' => 7, 'missing' => 0], Allocation::random($workshop, ['count' => 4] + Allocation::defaults()));
    }

    public function test_per_assessor_includes_people_without_work_when_asked(): void
    {
        $workshop = $this->workshop(['self_assessment' => true]);
        $this->everyoneSubmits(3);
        $idle = $this->member('Zed Idle');

        $result = Allocation::random($workshop, ['per' => 'reviewer', 'count' => 2, 'without_submission' => true, 'self' => true] + Allocation::defaults());

        $this->assertSame(['added' => 11, 'missing' => 0], $result);
        $this->assertSame(2, $this->pairs()->where('reviewer', $idle->id)->count());
        $this->assertSame(3, $this->pairs()->filter(fn (array $pair) => $pair['author'] === $pair['reviewer'])->count());
    }

    public function test_replacing_keeps_what_is_done_and_too_few_people_is_reported(): void
    {
        $workshop = $this->workshop();
        $done = $this->assess($this->submit($this->student), $this->classmate, [5, 5]);
        Allocation::add($this->submit($this->classmate), $this->student);

        $result = Allocation::random($workshop, ['replace' => true, 'count' => 2] + Allocation::defaults());

        $this->assertSame(['added' => 1, 'missing' => 2], $result);
        $this->assertModelExists($done);
    }

    public function test_groups_are_respected(): void
    {
        $this->workshop();
        $people = $this->everyoneSubmits(6);
        [$red, $blue] = [Group::factory()->for($this->course)->create(), Group::factory()->for($this->course)->create()];
        Groups::add($red, $people->take(3)->pluck('id')->all());
        Groups::add($blue, $people->skip(3)->pluck('id')->all());
        $isRed = fn (int $id) => $people->take(3)->contains('id', $id);

        $this->activity->update(['group_mode' => 'separate']);
        $this->assertSame(['added' => 12, 'missing' => 6], Allocation::random($this->fresh(), Allocation::defaults()));
        $this->assertTrue($this->pairs()->every(fn (array $pair) => $isRed($pair['author']) === $isRed($pair['reviewer'])));

        $this->activity->update(['group_mode' => 'visible']);
        $this->assertSame(['added' => 18, 'missing' => 0], Allocation::random($this->fresh(), ['replace' => true, 'other_groups' => true] + Allocation::defaults()));
        $this->assertTrue($this->pairs()->every(fn (array $pair) => $isRed($pair['author']) !== $isRed($pair['reviewer'])));
    }

    public function test_a_teacher_allocates_by_hand(): void
    {
        $this->workshop();
        $submission = $this->submit($this->student);
        $outsider = User::factory()->create();
        $this->actingAs($this->teacher)->get(route('workshops.allocations', $this->activity))->assertOk()->assertSee('Ada First');
        $choose = fn (User $reviewer) => Livewire::test(Allocations::class, ['activity' => $this->activity])
            ->set('author', $submission->id)->set('reviewer', $reviewer->id)->call('allocate');

        Livewire::test(Allocations::class, ['activity' => $this->activity])->call('allocate')->assertHasErrors(['author', 'reviewer'])->assertSee('Choose a person.');
        $choose($this->student)->assertHasErrors('reviewer');
        $choose($this->classmate)->assertHasNoErrors();
        $choose($this->classmate)->assertHasErrors('reviewer');
        $this->assertNotFound(fn () => $choose($outsider));

        $one = WorkshopAssessment::sole();
        $this->assertSame($this->classmate->id, $one->user_id);
        Livewire::test(Allocations::class, ['activity' => $this->activity])->call('deallocate', $one->id);
        $this->assertDatabaseCount('workshop_assessments', 0);
    }

    public function test_a_teacher_allocates_at_random_and_on_a_schedule(): void
    {
        $workshop = $this->workshop();
        $this->everyoneSubmits(4);
        $this->actingAs($this->teacher);

        Livewire::test(Allocations::class, ['activity' => $this->activity])->set('method', 'random')->assertSee('Allocate now')
            ->set('options.count', 0)->call('allocateAtRandom')->assertHasErrors('options.count')
            ->set('options.count', 2)->call('allocateAtRandom')->assertHasNoErrors();
        $this->assertDatabaseCount('workshop_assessments', 8);

        $schedule = fn () => Livewire::test(Allocations::class, ['activity' => $this->activity->fresh()])
            ->set('method', 'scheduled')->set('scheduled', true)->call('schedule');
        $schedule()->assertHasErrors('scheduled');
        $this->activity->update(['due_at' => now()->addDay()]);
        $schedule()->assertHasNoErrors();
        $this->assertTrue($workshop->fresh()->scheduled_allocation['enabled']);

        $workshop->fresh()->update(['scheduled_allocation' => ['enabled' => true, 'count' => 5] + Allocation::defaults()]);
        Livewire::test(Allocations::class, ['activity' => $this->activity->fresh()])
            ->set('method', 'scheduled')->assertSet('options.count', 5)->set('method', 'random')->assertSet('options.count', 3);
        $this->get(route('workshops.allocations', $this->activity).'?method=other')->assertOk();
    }

    public function test_an_assistant_with_groups_reaches_only_those(): void
    {
        $assistant = $this->member('Ann Assistant', CourseRole::Assistant);
        $this->workshop(values: ['group_mode' => 'separate']);
        $group = Group::factory()->for($this->course)->create();
        Groups::add($group, [$this->student->id, $assistant->id]);
        $mine = $this->submit($this->student, 'Inside work');
        $other = $this->submit($this->classmate, 'Outside work');
        Allocation::add($other, $this->member('Cara Third'));
        $this->phase(WorkshopPhase::Assessment);
        $this->actingAs($assistant);

        $this->get(route('activities.show', $this->activity))->assertOk()->assertSee('Inside work')->assertDontSee('Outside work');
        $this->get(route('workshops.submission', [$this->activity, $mine->id]))->assertOk();
        $this->get(route('workshops.submission', [$this->activity, $other->id]))->assertNotFound();

        $this->get(route('workshops.allocations', $this->activity).'?method=scheduled')->assertOk()->assertDontSee('Outside work');

        // The phase and the grades are everyone's.
        $home = fn () => Livewire::test(WorkshopHome::class, ['activity' => $this->activity->fresh()]);
        $home()->assertDontSee('Switch to')->call('changePhase', 'closed')->assertForbidden();
        $this->phase(WorkshopPhase::Evaluation);
        $home()->assertDontSee('Re-calculate grades')->call('calculate')->assertForbidden();
        $this->assertSame(WorkshopPhase::Evaluation, $this->fresh()->phase);

        $page = fn () => Livewire::test(Allocations::class, ['activity' => $this->activity]);
        $page()->assertDontSee('Outside work')->call('allocateAtRandom')->assertForbidden();
        $page()->call('deallocate', $other->assessments()->sole()->id)->assertNotFound();
        $this->assertNotFound(fn () => $page()->set('author', $other->id)->set('reviewer', $this->student->id)->call('allocate'));
    }

    public function test_the_staff_pages_need_no_more_queries_for_more_people(): void
    {
        $workshop = $this->workshop();
        $this->actingAs($this->teacher);
        $count = function (): array {
            $pages = [route('activities.show', $this->activity), route('workshops.allocations', $this->activity)];

            return array_map(function (string $url) {
                DB::enableQueryLog();
                DB::flushQueryLog();
                $this->get($url)->assertOk();

                return count(DB::getQueryLog());
            }, $pages);
        };

        $this->everyoneSubmits(3);
        Allocation::random($workshop, ['count' => 2] + Allocation::defaults());
        $count();
        $few = $count();

        foreach (range(1, 8) as $n) {
            $this->submit($this->member("More $n"), "Extra $n");
        }
        Allocation::random($workshop, ['count' => 2] + Allocation::defaults());

        $this->assertSame($few, $count());
    }

    private function assertNotFound(callable $action): void
    {
        try {
            $action()->assertNotFound();
        } catch (ModelNotFoundException) {
            $this->addToAssertionCount(1);
        }
    }

    /** @return Collection<int, User> */
    private function everyoneSubmits(int $count): Collection
    {
        return collect([$this->student, $this->classmate])
            ->concat(collect(range(3, $count))->map(fn (int $n) => $this->member("Person $n")))
            ->each(fn (User $person) => $this->submit($person, "Work of $person->name"));
    }

    /** @return Collection<int, array{author: int, reviewer: int}> */
    private function pairs(): Collection
    {
        return WorkshopAssessment::with('submission')->get()->toBase()
            ->map(fn (WorkshopAssessment $one) => ['author' => $one->submission->user_id, 'reviewer' => $one->user_id]);
    }
}
