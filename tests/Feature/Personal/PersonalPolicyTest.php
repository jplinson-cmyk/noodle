<?php

namespace Tests\Feature\Personal;

use App\Models\Badge;
use App\Models\CalendarEvent;
use App\Models\Group;
use App\Models\User;
use Illuminate\Support\Facades\Gate;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Access\AccessTestCase;

class PersonalPolicyTest extends AccessTestCase
{
    /**
     * Columns: admin, manager, teacher, assistant, student, other.
     *
     * @return array<string, array{callable(self, User): mixed, string}>
     */
    public static function permissions(): array
    {
        $own = fn (self $t) => CalendarEvent::factory()->create(['type' => 'user', 'user_id' => $t->student->id]);
        $inCourse = fn (self $t) => CalendarEvent::factory()->create(['type' => 'course', 'user_id' => $t->people['teacher']->id, 'course_id' => $t->course->id]);
        $badge = fn (string $status) => fn (self $t) => Badge::factory()->create(['course_id' => $t->course->id, 'status' => $status]);

        return [
            'UserPolicy@viewProfile of a student' => [fn (self $t) => $t->student, 'YYYYYn'],
            'UserPolicy@viewProfile of self' => [fn (self $t, User $user) => $user, 'YYYYYY'],

            'BadgePolicy@view' => [$badge('active'), 'YYYYYY'],
            'BadgePolicy@view a draft' => [$badge('draft'), 'YYYnnn'],
            'BadgePolicy@create in a course' => [fn (self $t) => [Badge::class, $t->course], 'YYYnnn'],
            'BadgePolicy@create for the site' => [fn () => Badge::class, 'YYnnnn'],
            'BadgePolicy@manage' => [$badge('active'), 'YYYnnn'],

            'CalendarEventPolicy@create an own event' => [fn () => [CalendarEvent::class, 'user'], 'YYYYYY'],
            'CalendarEventPolicy@create a course event' => [fn (self $t) => [CalendarEvent::class, 'course', $t->course], 'YYYYfn'],
            'CalendarEventPolicy@create a group event' => [fn (self $t) => [CalendarEvent::class, 'group', $t->course, Group::factory()->for($t->course)->create()], 'YYYYfn'],
            'CalendarEventPolicy@create an event for a group of another course' => [fn (self $t) => [CalendarEvent::class, 'group', $t->course, Group::factory()->create()], 'fffffn'],
            'CalendarEventPolicy@create a site event' => [fn () => [CalendarEvent::class, 'site'], 'YYffff'],
            'CalendarEventPolicy@update an own event' => [$own, 'nnnnYn'],
            'CalendarEventPolicy@update a course event' => [$inCourse, 'YYYYfn'],
            'CalendarEventPolicy@delete an own event' => [$own, 'nnnnYn'],
            'CalendarEventPolicy@delete a course event' => [$inCourse, 'YYYYfn'],
        ];
    }

    #[DataProvider('permissions')]
    public function test_each_role_gets_exactly_what_the_design_allows(callable $arguments, string $expected): void
    {
        preg_match('/@(\w+)/', (string) $this->dataName(), $ability);

        $this->assertAccess($expected, function (User $user) use ($arguments, $ability): int {
            $answer = Gate::forUser($user)->inspect($ability[1], $arguments($this, $user));

            return $answer->allowed() ? 200 : ($answer->status() ?? 403);
        });
    }
}
