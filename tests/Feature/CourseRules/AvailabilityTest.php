<?php

namespace Tests\Feature\CourseRules;

use App\Availability\Availability;
use App\Availability\Result;
use App\Completion\Completion;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Group;
use App\Models\Grouping;
use App\Models\Section;
use App\Models\User;
use Illuminate\Support\Facades\DB;

class AvailabilityTest extends CourseRulesTestCase
{
    public function test_without_restrictions_everything_is_open(): void
    {
        $this->assertResult(true, true, [], $this->activity());
        $this->assertResult(true, true, [], $this->section);
    }

    public function test_a_date_opens_and_closes_at_the_exact_moment(): void
    {
        $this->freezeSecond();
        $from = $this->activity(['availability' => $this->rules([['type' => 'date', 'direction' => 'from', 'at' => now()->addMinute()->toIso8601ZuluString()]])]);
        $until = $this->activity(['availability' => $this->rules([['type' => 'date', 'direction' => 'until', 'at' => now()->addMinute()->toIso8601ZuluString()]])]);

        $this->assertFalse($this->check($from)->open);
        $this->assertStringStartsWith('Available from ', $this->check($from)->reasons[0]);
        $this->assertTrue($this->check($until)->open);

        $this->travel(1)->minutes();
        $this->assertTrue($this->check($from)->open);
        $this->assertFalse($this->check($until)->open);
    }

    public function test_an_activity_waits_for_another_one_and_opens_in_the_same_request(): void
    {
        $first = $this->activity(['title' => 'Read this', 'completion_rule' => 'manual']);
        $second = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete']])]);
        $reverse = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $first->id, 'state' => 'incomplete']])]);

        $this->assertResult(false, true, ['The activity Read this is marked complete'], $second);
        $this->assertTrue($this->check($reverse)->open);

        Completion::record($first, $this->student, 'manual');

        $this->assertTrue($this->check($second)->open);
        $this->assertFalse($this->check($reverse)->open);
    }

    public function test_the_address_of_a_closed_activity_lists_what_is_missing(): void
    {
        $first = $this->activity(['title' => 'Read this', 'completion_rule' => 'manual']);
        $rules = [['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete']];
        $second = $this->activity(['title' => 'Then this', 'availability' => $this->rules($rules)]);

        $this->actingAs($this->student)->get(route('activities.show', $second))->assertForbidden()
            ->assertSeeInOrder(['Not available yet', 'Then this', 'Not available unless:', 'The activity Read this is marked complete'])
            ->assertSee(route('courses.show', $this->course));

        $second->update(['availability' => $this->rules([['show' => false] + $rules[0]])]);
        $this->get(route('activities.show', $second))->assertNotFound()->assertDontSee('Read this');
    }

    public function test_the_closed_eye_hides_an_activity_and_gives_no_reason(): void
    {
        $late = now()->addDay()->toIso8601ZuluString();
        $first = $this->activity(['completion_rule' => 'manual']);
        $hidden = $this->activity(['availability' => $this->rules([
            ['type' => 'date', 'direction' => 'from', 'at' => $late],
            ['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete', 'show' => false],
        ])]);

        $this->assertResult(false, false, [], $hidden);
        $this->assertContains($hidden->id, Availability::hiddenIds($this->student));

        // Only the open-eyed condition is left, so it shows again, still closed.
        Completion::record($first, $this->student, 'manual');
        $this->assertTrue($this->check($hidden)->shown);
        $this->assertFalse($this->check($hidden)->open);
        $this->assertNotContains($hidden->id, Availability::hiddenIds($this->student));
        $this->assertContains($hidden->id, Availability::closedIds($this->student));
    }

    public function test_any_must_not_and_nested_sets(): void
    {
        $past = ['type' => 'date', 'direction' => 'from', 'at' => now()->subDay()->toIso8601ZuluString()];
        $future = ['type' => 'date', 'direction' => 'from', 'at' => now()->addDay()->toIso8601ZuluString()];

        foreach ([
            'all' => [[$past, $future], true, 'all', false],
            'any' => [[$past, $future], true, 'any', true],
            'any of none' => [[$future, $future], true, 'any', false],
            'not all' => [[$past, $future], false, 'all', true],
            'not all when all are true' => [[$past, $past], false, 'all', false],
            'not any' => [[$past, $future], false, 'any', false],
            'not any when none is true' => [[$future, $future], false, 'any', true],
            'nested any inside all' => [[$past, ['type' => 'set', 'must' => true, 'match' => 'any', 'conditions' => [$past, $future]]], true, 'all', true],
            'nested not inside all' => [[$past, ['type' => 'set', 'must' => false, 'match' => 'any', 'conditions' => [$past, $future]]], true, 'all', false],
            'nested not inside not' => [[['type' => 'set', 'must' => false, 'match' => 'all', 'conditions' => [$past]]], false, 'all', true],
        ] as $case => [$conditions, $must, $match, $open]) {
            $activity = $this->activity(['availability' => $this->rules($conditions, $must, $match)]);
            $this->assertSame($open, $this->check($activity)->open, $case);
        }

        // One eye decides for the whole set when a single condition is enough.
        $this->assertFalse($this->check($this->activity(['availability' => $this->rules([$future, $future], true, 'any', show: false)]))->shown);
        $this->assertTrue($this->check($this->activity(['availability' => $this->rules([$future, $future], true, 'any', show: true)]))->shown);
    }

    public function test_grades_count_from_the_minimum_to_just_under_the_maximum_and_only_once_released(): void
    {
        $quiz = Activity::factory()->for($this->section)->assignment()->create(['course_id' => $this->course->id, 'title' => 'Essay']);
        $item = GradeBook::itemFor($quiz);
        GradeBook::updateItem($item, ['max_points' => 20, 'pass_points' => 10, 'is_visible' => false]);
        $between = $this->activity(['availability' => $this->rules([['type' => 'grade', 'item' => $item->id, 'min' => 50, 'max' => 80]])]);
        $passed = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $quiz->id, 'state' => 'passed']])]);
        $failed = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $quiz->id, 'state' => 'failed']])]);
        $total = $this->activity(['availability' => $this->rules([['type' => 'grade', 'item' => 'total', 'min' => 50, 'max' => null]])]);

        GradeBook::record($item->refresh(), $this->student, 10, null, $this->teacher);
        foreach ([$between, $passed, $failed, $total] as $activity) {
            $this->assertFalse($this->check($activity)->open, 'a hidden mark must not open or explain anything');
        }

        GradeBook::updateItem($item, ['is_visible' => true]);
        $this->assertTrue($this->check($between)->open);
        $this->assertTrue($this->check($passed)->open);
        $this->assertFalse($this->check($failed)->open);
        $this->assertTrue($this->check($total)->open);

        GradeBook::record($item->refresh(), $this->student, 16, null, $this->teacher);
        $this->assertResult(false, true, ['You have a grade from 50% to under 80% in Essay'], $between);

        GradeBook::record($item, $this->student, 9, null, $this->teacher);
        $this->assertFalse($this->check($passed)->open);
        $this->assertTrue($this->check($failed)->open);
    }

    public function test_groups_groupings_and_profile_fields(): void
    {
        [$red, $blue] = [Group::factory()->for($this->course)->create(['name' => 'Red']), Group::factory()->for($this->course)->create(['name' => 'Blue'])];
        $grouping = Grouping::factory()->for($this->course)->create(['name' => 'Colours']);
        DB::table('grouping_groups')->insert(['grouping_id' => $grouping->id, 'group_id' => $red->id]);
        $this->student->update(['email' => 'pat@school.example']);

        $rules = [
            'red' => $this->activity(['availability' => $this->rules([['type' => 'group', 'group_id' => $red->id]])]),
            'any' => $this->activity(['availability' => $this->rules([['type' => 'group', 'group_id' => null]])]),
            'grouping' => $this->activity(['availability' => $this->rules([['type' => 'grouping', 'grouping_id' => $grouping->id]])]),
        ];
        $blueOnly = $this->activity(['availability' => $this->rules([['type' => 'group', 'group_id' => $blue->id]])]);
        $school = $this->activity(['availability' => $this->rules([['type' => 'profile', 'field' => 'email', 'operator' => 'ends', 'value' => '@School.example']])]);

        foreach ($rules as $name => $activity) {
            $this->assertFalse($this->check($activity)->open, $name);
        }
        $this->assertTrue($this->check($school)->open);

        Groups::add($red, [$this->student->id]);
        $this->student = $this->student->fresh();

        foreach ($rules as $name => $activity) {
            $this->assertTrue($this->check($activity)->open, $name);
        }
        $this->assertResult(false, true, ['You belong to Blue'], $blueOnly);
    }

    public function test_something_deleted_keeps_people_out_whichever_way_it_was_asked(): void
    {
        $gone = $this->activity(['completion_rule' => 'manual']);
        $must = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $gone->id, 'state' => 'complete']])]);
        $mustNot = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $gone->id, 'state' => 'complete']], must: false)]);
        $gone->delete();

        $this->assertFalse($this->check($must)->open);
        $this->assertFalse($this->check($mustNot)->open);
        $this->assertStringContainsString('(a deleted activity)', $this->check($must)->reasons[0]);
    }

    public function test_the_title_of_a_hidden_activity_is_not_given_away(): void
    {
        $secret = $this->activity(['title' => 'Secret exam', 'completion_rule' => 'manual', 'is_visible' => false]);
        $activity = $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $secret->id, 'state' => 'complete']])]);

        $this->assertStringNotContainsString('Secret exam', $this->check($activity)->reasons[0]);
        $this->assertStringContainsString('Secret exam', Availability::check($activity, $this->teacher)->reasons[0]);
    }

    public function test_the_title_of_an_activity_restricted_away_from_this_student_is_not_given_away(): void
    {
        $red = Group::factory()->for($this->course)->create();
        $rule = fn (int $id) => $this->rules([['type' => 'completion', 'activity_id' => $id, 'state' => 'complete']]);
        $away = ['availability' => $this->rules([['type' => 'group', 'group_id' => $red->id, 'show' => false]])];
        $secret = $this->activity(['title' => 'Secret exam', 'completion_rule' => 'manual'] + $away);
        $hidden = $this->activity(['type' => 'subsection', 'is_visible' => false]);
        $inner = $hidden->subsection()->create(['course_id' => $this->course->id, 'title' => '', 'position' => 0]);
        $deep = Activity::factory()->for($inner)->create(['course_id' => $this->course->id, 'title' => 'Secret exam', 'completion_rule' => 'manual']);

        foreach ([$secret, $deep] as $target) {
            $this->assertSame(['The activity another activity is marked complete'], $this->check($this->activity(['availability' => $rule($target->id)]))->reasons);
        }

        $item = GradeBook::itemFor($secret);
        $this->assertStringNotContainsString('Secret exam', $this->check($this->activity(['availability' => $this->rules([['type' => 'grade', 'item' => $item->id, 'min' => 50, 'max' => null]])]))->reasons[0]);

        // Two that wait for each other still answer, and an open eye keeps the title.
        $one = $this->activity(['title' => 'One', 'completion_rule' => 'manual']);
        $two = $this->activity(['title' => 'Two', 'completion_rule' => 'manual', 'availability' => $rule($one->id)]);
        $one->update(['availability' => $rule($two->id)]);
        $this->assertSame(['The activity Two is marked complete'], $this->check($one)->reasons);
    }

    public function test_a_closed_section_closes_what_is_inside_even_a_subsection(): void
    {
        $inside = $this->activity();
        $subsection = $this->activity(['type' => 'subsection']);
        $inner = $subsection->subsection()->create(['course_id' => $this->course->id, 'title' => '', 'position' => 0]);
        $deep = Activity::factory()->for($inner)->create(['course_id' => $this->course->id]);

        foreach ([$inside, $inner, $deep] as $item) {
            $this->assertTrue($this->check($item)->open);
        }

        $this->section->update(['availability' => $this->rules([['type' => 'date', 'direction' => 'from', 'at' => now()->addDay()->toIso8601ZuluString()]])]);

        $this->assertFalse($this->check($this->section)->open);
        $this->assertTrue($this->check($this->section)->shown);

        foreach ([$inside, $inner, $deep] as $item) {
            $this->assertResult(false, false, [], $item);
        }

        $this->assertEqualsCanonicalizing([$inside->id, $subsection->id, $deep->id], Availability::closedIds($this->student));
    }

    public function test_staff_always_get_in_and_see_every_restriction(): void
    {
        $activity = $this->activity(['availability' => $this->rules([
            ['type' => 'date', 'direction' => 'from', 'at' => now()->addDay()->toIso8601ZuluString(), 'show' => false],
            ['type' => 'date', 'direction' => 'until', 'at' => now()->addWeek()->toIso8601ZuluString()],
        ])]);

        foreach ([$this->teacher, User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create(), User::factory()->admin()->create()] as $person) {
            $result = Availability::check($activity, $person);
            $this->assertTrue($result->open && $result->shown);
            $this->assertCount(2, $result->reasons);
        }

        $this->assertSame([], Availability::closedIds($this->teacher));
    }

    public function test_a_long_page_asks_the_database_the_same_few_questions(): void
    {
        $first = $this->activity(['completion_rule' => 'manual']);
        $make = fn () => $this->activity(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete']])]);
        $count = function (): int {
            $activities = $this->section->activities()->get();
            $student = $this->student->fresh();
            $student->load('enrolments');
            DB::flushQueryLog();
            DB::enableQueryLog();
            $activities->each(fn (Activity $activity) => Availability::check($activity, $student));
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $make();
        $few = $count();
        collect(range(1, 10))->each($make);

        $this->assertSame($few, $count());
    }

    /** @param  list<string>  $reasons */
    private function assertResult(bool $open, bool $shown, array $reasons, Activity|Section $item): void
    {
        $result = $this->check($item);

        $this->assertSame([$open, $shown, $reasons], [$result->open, $result->shown, $result->reasons]);
    }

    private function check(Activity|Section $item): Result
    {
        return Availability::check($item, $this->student);
    }
}
