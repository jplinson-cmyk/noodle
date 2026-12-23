<?php

namespace Tests\Feature\People;

use App\Groups\Groups;
use App\Models\Course;
use App\Models\User;
use App\People\EnrolmentMethods;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Access\AccessTestCase;

class ScreensTest extends AccessTestCase
{
    /** @return array<string, array{string, string}> path, then the answer for admin, manager, teacher, assistant, student, other */
    public static function screens(): array
    {
        return [
            'participants' => ['participants', 'YYYYYn'],
            'groups' => ['groups', 'YYYYfn'],
            'groupings' => ['groupings', 'YYYYfn'],
            'groups overview' => ['groups/overview', 'YYYYfn'],
            'auto-create' => ['groups/auto-create', 'YYYffn'],
            'members' => ['groups/{group}/members', 'YYYffn'],
            'enrolment methods' => ['enrolment-methods', 'YYYffn'],
            'switch role' => ['switch-role', 'YYYffn'],
            'reports' => ['reports', 'YYYYfn'],
            'logs' => ['reports/logs', 'YYYffn'],
            'live logs' => ['reports/live-logs', 'YYYffn'],
            'activity report' => ['reports/activity', 'YYYYfn'],
            'participation' => ['reports/participation', 'YYYYfn'],
            'activity completion' => ['reports/activity-completion', 'YYYYfn'],
        ];
    }

    #[DataProvider('screens')]
    public function test_each_screen_opens_for_the_right_people(string $path, string $expected): void
    {
        $this->activity(attributes: ['completion_rule' => 'viewed']);
        $group = Groups::create($this->course, ['name' => 'Red']);
        Groups::add($group, [$this->student->id]);
        $this->course->groupings()->create(['name' => 'Colours'])->groups()->attach($group);
        EnrolmentMethods::all($this->course);

        $this->assertAccess($expected, fn (User $user) => $this->actingAs($user)
            ->get("/courses/{$this->course->id}/".str_replace('{group}', $group->id, $path))->status());
    }

    public function test_a_group_of_another_course_is_not_found(): void
    {
        $other = Groups::create(Course::factory()->create(), ['name' => 'Elsewhere']);

        $this->actingAs($this->people['teacher'])->get("/courses/{$this->course->id}/groups/{$other->id}/members")->assertNotFound();
    }
}
