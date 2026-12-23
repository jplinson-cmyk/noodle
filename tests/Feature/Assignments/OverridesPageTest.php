<?php

namespace Tests\Feature\Assignments;

use App\Livewire\Assignments\Overrides;
use App\Models\Activity;
use App\Models\AssignmentOverride;
use App\Models\Course;
use App\Models\Group;
use App\Models\User;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class OverridesPageTest extends AssignmentTestCase
{
    public function test_a_teacher_adds_changes_and_deletes_an_override(): void
    {
        $due = now()->addWeek()->startOfMinute();

        $this->overrides()->assertSee('No user overrides yet')->call('add')->set('who', (string) $this->student->id)
            ->call('save')->assertHasErrors('who')
            ->set('dueAt', $due->format('Y-m-d\TH:i'))->set('attempts', '3')->call('save')->assertHasNoErrors()->assertSee('Ada First');

        $override = AssignmentOverride::sole();
        $this->assertTrue($override->due_at->equalTo($due));
        $this->assertSame([3, null, null], [$override->max_attempts, $override->opens_at, $override->closes_at]);

        $this->overrides()->call('add')->set('who', (string) $this->student->id)->set('attempts', '5')->call('save')->assertHasErrors('who');
        $this->overrides()->call('edit', $override->id)->assertSet('attempts', '3')->set('who', (string) $this->classmate->id)->set('attempts', '')->call('save')->assertHasNoErrors();
        $this->assertSame([$this->student->id, null], [$override->fresh()->user_id, $override->fresh()->max_attempts]);

        $this->overrides()->call('delete', $override->id);
        $this->assertSame(0, AssignmentOverride::count());
        $this->assertDatabaseHas('audit_events', ['name' => 'assignment.override_deleted', 'user_id' => $this->teacher->id]);
    }

    public function test_group_overrides_and_dates_in_the_wrong_order(): void
    {
        $this->activity->update(['opens_at' => now()->addDays(2)]);
        $group = $this->group($this->student);

        $this->overrides()->set('for', 'group')->call('add')->set('who', (string) $group->id)
            ->set('dueAt', now()->addDay()->format('Y-m-d\TH:i'))->call('save')->assertHasErrors('dueAt')
            ->set('dueAt', now()->addDays(4)->format('Y-m-d\TH:i'))->set('closesAt', now()->addDays(3)->format('Y-m-d\TH:i'))->call('save')->assertHasErrors('closesAt')
            ->set('closesAt', '')->set('attempts', '0')->call('save')->assertHasErrors('attempts')
            ->set('attempts', '')->call('save')->assertHasNoErrors()->assertSee($group->name);
    }

    public function test_people_groups_and_overrides_from_elsewhere_are_refused(): void
    {
        $elsewhere = Course::factory()->create();
        $stranger = User::factory()->enrolledIn($elsewhere)->create();
        $foreign = AssignmentOverride::create(['activity_id' => Activity::factory()->for($elsewhere)->assignment()->create()->id, 'user_id' => $stranger->id, 'max_attempts' => 2]);

        $this->overrides()->set('who', (string) $stranger->id)->set('attempts', '2')->call('save')->assertNotFound();
        $this->overrides()->set('for', 'group')->set('who', (string) Group::factory()->for($elsewhere)->create()->id)->set('attempts', '2')->call('save')->assertNotFound();
        $this->overrides()->call('edit', $foreign->id)->assertNotFound();
        $this->overrides()->call('delete', $foreign->id)->assertNotFound();
        $this->assertSame(1, AssignmentOverride::count());
    }

    public function test_only_teachers_open_the_page(): void
    {
        $url = route('assignments.overrides', $this->activity);

        $this->actingAs($this->teacher)->get($url)->assertOk();
        $this->actingAs($this->assistant)->get($url)->assertForbidden();
        $this->actingAs($this->student)->get($url)->assertForbidden();
        $this->actingAs(User::factory()->create())->get($url)->assertNotFound();
    }

    private function overrides(): Testable
    {
        return Livewire::actingAs($this->teacher)->test(Overrides::class, ['activity' => $this->activity->fresh()]);
    }
}
