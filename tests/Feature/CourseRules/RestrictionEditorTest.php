<?php

namespace Tests\Feature\CourseRules;

use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\Group;
use Livewire\Livewire;

class RestrictionEditorTest extends CourseRulesTestCase
{
    public function test_a_teacher_adds_and_removes_restrictions_with_the_form(): void
    {
        $first = $this->link('Read this');
        $second = $this->link('Then this');
        Group::factory()->for($this->course)->create(['name' => 'Red']);

        $page = Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $second])
            ->assertSee('Restrict access')
            ->call('addRestriction', 'date')
            ->call('addRestriction', 'set')
            ->call('addRestriction', 'completion', 'conditions.1')
            ->set('availability.match', 'any')->set('availability.show', false)
            ->set('availability.conditions.0.at', '2030-01-01T09:00')
            ->set('availability.conditions.1.conditions.0.activity_id', (string) $first->id)
            ->assertSee('Only students in one group')
            ->call('save')->assertHasNoErrors();

        $rules = $second->refresh()->availability;
        $this->assertSame(['any', false, 'date', 'set'], [$rules['match'], $rules['show'], $rules['conditions'][0]['type'], $rules['conditions'][1]['type']]);
        $this->assertSame($first->id, $rules['conditions'][1]['conditions'][0]['activity_id']);

        Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $second])
            ->assertSet('availability.conditions.0.at', '2030-01-01T09:00')
            ->call('removeRestriction', 'conditions.1')->call('removeRestriction', 'conditions.0')
            ->call('save')->assertHasNoErrors();
        $this->assertNull($second->refresh()->availability);
    }

    public function test_nothing_of_another_course_nor_the_activity_itself_can_be_used(): void
    {
        $activity = $this->link('Then this');
        $foreign = Activity::factory()->create(['completion_rule' => 'manual']);
        $group = Group::factory()->create();

        foreach ([
            ['type' => 'completion', 'activity_id' => (string) $foreign->id, 'state' => 'complete'],
            ['type' => 'completion', 'activity_id' => (string) $activity->id, 'state' => 'complete'],
            ['type' => 'group', 'group_id' => (string) $group->id],
            ['type' => 'group', 'group_id' => 'x'],
            ['type' => 'date', 'direction' => 'from', 'at' => 'tomorrow'],
            ['type' => 'grade', 'item' => 'total', 'min' => '90', 'max' => '10'],
            ['type' => 'script', 'code' => 'x'],
        ] as $condition) {
            $page = Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $activity])
                ->set('availability.conditions', [$condition + ['show' => true]])->call('save');

            $this->assertTrue($page->errors()->isNotEmpty() || $page->status() >= 400, json_encode($condition));
            $this->assertNull($activity->fresh()->availability);
        }
    }

    public function test_the_form_has_one_panel_and_says_what_pass_grade_needs(): void
    {
        $html = Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $this->link('Then this')])
            ->call('addRestriction', 'completion')->assertSee('only work when that activity has a pass mark')->html();

        $this->assertSame(1, preg_match_all('~<summary>(?:(?!</summary>).)*Restrict access~s', $html));
    }

    public function test_the_place_of_a_restriction_cannot_be_made_up(): void
    {
        $activity = $this->link('Then this');
        $page = fn () => Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $activity]);

        $page()->call('addRestriction', 'date', 'must')->assertNotFound();
        $page()->call('addRestriction', 'nonsense')->assertNotFound();
        $page()->call('removeRestriction', 'conditions')->assertNotFound();
    }

    private function link(string $title): Activity
    {
        $activity = $this->activity(['type' => 'link', 'title' => $title, 'completion_rule' => 'manual']);
        $activity->link()->create(['url' => 'https://example.org/']);

        return $activity;
    }
}
