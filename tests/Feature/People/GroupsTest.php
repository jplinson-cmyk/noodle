<?php

namespace Tests\Feature\People;

use App\Enums\CourseRole;
use App\Groups\AutoCreate;
use App\Groups\Groups;
use App\Livewire\Courses\Participants;
use App\Livewire\Groups\AutoCreateGroups;
use App\Livewire\Groups\Groupings;
use App\Livewire\Groups\Manage;
use App\Livewire\Groups\Members;
use App\Livewire\Groups\Overview;
use App\Models\Course;
use App\Models\Group;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Access\AccessTestCase;

class GroupsTest extends AccessTestCase
{
    /** @param  list<User>  $people */
    private function group(string $name, array $people = [], array $values = []): Group
    {
        $group = Groups::create($this->course, ['name' => $name] + $values);
        Groups::add($group, array_map(fn (User $user) => $user->id, $people));

        return $group;
    }

    public function test_only_people_in_the_course_join_and_they_leave_with_their_enrolment(): void
    {
        $red = $this->group('Red', [$this->student, $this->people['other']]);
        $this->assertSame([$this->student->id], $red->members()->pluck('users.id')->all());

        Livewire::actingAs($this->people['teacher'])->test(Participants::class, ['course' => $this->course])
            ->call('end', $this->enrolmentOf($this->student)->id);

        $this->assertSame(0, $red->members()->count());
    }

    /** @return array<string, array{string, bool, string, array<string, list<string>>}> */
    public static function modes(): array
    {
        $everyone = ['mine', 'other', 'loner'];

        return [
            'no groups' => ['none', false, 'none', ['teacher' => $everyone, 'assistant' => $everyone, 'student' => $everyone]],
            'separate' => ['separate', false, 'none', ['teacher' => $everyone, 'assistant' => [], 'student' => ['mine']]],
            'visible' => ['visible', false, 'none', ['teacher' => $everyone, 'assistant' => $everyone, 'student' => $everyone]],
            'forced by the course' => ['none', true, 'separate', ['teacher' => $everyone, 'assistant' => [], 'student' => ['mine']]],
        ];
    }

    #[DataProvider('modes')]
    public function test_the_mode_decides_whose_work_is_reached(string $mode, bool $forced, string $courseMode, array $expected): void
    {
        $this->courseWith(['group_mode' => $courseMode, 'group_mode_forced' => $forced]);
        $activity = $this->activity('assignment', ['group_mode' => $mode]);
        $people = ['mine' => $this->student, 'other' => $this->person(CourseRole::Student), 'loner' => $this->person(CourseRole::Student)];
        $this->group('Red', [$people['mine']]);
        $this->group('Blue', [$people['other']]);

        foreach ($people as $user) {
            Submission::factory()->submitted()->for($activity)->for($user)->create();
        }

        foreach ($expected as $viewer => $reached) {
            $viewer = $this->people[$viewer]->fresh();
            $ids = Groups::limit(Submission::where('activity_id', $activity->id), $viewer, $activity->fresh())->pluck('user_id')->all();

            foreach ($people as $name => $user) {
                $this->assertSame(in_array($name, $reached, true), in_array($user->id, $ids, true), "list: {$name}");
                $this->assertSame(in_array($name, $reached, true), Groups::reaches($viewer, $user, $activity->fresh()), "one: {$name}");
            }
        }
    }

    public function test_a_grouping_narrows_the_groups_of_an_activity(): void
    {
        $red = $this->group('Red', [$this->student]);
        $this->group('Blue');
        $grouping = $this->course->groupings()->create(['name' => 'Labs']);
        $grouping->groups()->attach($red);
        $activity = $this->activity(attributes: ['group_mode' => 'visible', 'grouping_id' => $grouping->id]);

        $this->assertSame(['Red'], Groups::in($activity)->pluck('name')->all());
        $this->assertFalse(Groups::deleteGrouping($grouping));

        $activity->update(['grouping_id' => null]);
        $this->assertTrue(Groups::deleteGrouping($grouping));
        $this->assertSame(2, $this->course->groups()->count());
    }

    public function test_a_group_is_created_edited_and_deleted_on_the_page(): void
    {
        $page = Livewire::actingAs($this->people['teacher'])->test(Manage::class, ['course' => $this->course]);

        $page->call('edit')->set(['name' => ' Red ', 'enrolmentKey' => 'secret1'])->call('save')->assertHasNoErrors();
        $red = $this->course->groups()->sole();
        $this->assertSame(['Red', 'SECRET1'], [$red->name, $red->enrolment_key]);

        $page->call('edit')->set('name', 'Red')->call('save')->assertHasErrors('name');
        $page->set(['name' => 'Blue', 'enrolmentKey' => 'Secret1'])->call('save')->assertHasErrors('enrolmentKey');

        Groups::add($red, [$this->student->id]);
        $page->call('edit', $red->id)->set('visibility', 'none')->call('save')->assertHasErrors('visibility');
        $page->set(['visibility' => 'all', 'name' => 'Crimson'])->call('save')->assertHasNoErrors();
        $this->assertSame('Crimson', $red->fresh()->name);

        $page->call('remove', $red->id);
        $this->assertSame(0, $this->course->groups()->count());
        $this->assertTrue($this->enrolmentOf($this->student)->isCurrent());
    }

    public function test_an_assistant_looks_but_does_not_touch_and_foreign_ids_fail(): void
    {
        $red = $this->group('Red');
        $foreign = Groups::create(Course::factory()->create(), ['name' => 'Foreign']);

        foreach ([['edit'], ['save'], ['remove', $red->id], ['importFile']] as $call) {
            Livewire::actingAs($this->people['assistant'])->test(Manage::class, ['course' => $this->course])->call(...$call)->assertForbidden();
        }

        foreach ([['edit'], ['save'], ['saveGroups'], ['remove', 1]] as $call) {
            Livewire::actingAs($this->people['assistant'])->test(Groupings::class, ['course' => $this->course])->call(...$call)->assertForbidden();
        }

        Livewire::actingAs($this->people['teacher'])->test(Manage::class, ['course' => $this->course])->call('remove', $foreign->id)->assertNotFound();
        $this->assertModelExists($foreign);
    }

    public function test_members_are_added_and_removed_in_two_lists(): void
    {
        $red = $this->group('Red');
        $page = Livewire::actingAs($this->people['teacher'])->test(Members::class, ['course' => $this->course, 'group' => $red]);

        $page->assertSee($this->student->email)->set('joining', [(string) $this->student->id, (string) $this->people['other']->id])->call('add');
        $this->assertSame([$this->student->id], $red->members()->pluck('users.id')->all());

        $page->set('leaving', [(string) $this->student->id])->call('drop');
        $this->assertSame(0, $red->members()->count());
    }

    public function test_groups_come_from_a_file(): void
    {
        $this->group('Red');
        $file = UploadedFile::fake()->createWithContent('groups.csv', "name,id_number,grouping,enrolment_key\nBlue,B1,Labs,blue-key\nred,,,\nGreen,,Labs,\n\n");

        Livewire::actingAs($this->people['teacher'])->test(Manage::class, ['course' => $this->course])->set('file', $file)->call('importFile')->assertHasNoErrors();

        $this->assertSame(['Blue', 'Green', 'Red'], $this->course->groups()->pluck('name')->sort()->values()->all());
        $this->assertSame('BLUE-KEY', $this->course->groups()->where('name', 'Blue')->sole()->enrolment_key);
        $this->assertSame(2, $this->course->groupings()->sole()->groups()->count());
    }

    public function test_a_grouping_takes_only_groups_of_its_course(): void
    {
        $red = $this->group('Red');
        $foreign = Groups::create(Course::factory()->create(), ['name' => 'Foreign']);
        $page = Livewire::actingAs($this->people['teacher'])->test(Groupings::class, ['course' => $this->course]);

        $page->call('edit')->set('name', 'Labs')->call('save')->assertHasNoErrors();
        $labs = $this->course->groupings()->sole();
        $page->call('chooseGroups', $labs->id)->set('groupIds', [(string) $red->id, (string) $foreign->id])->call('saveGroups');

        $this->assertSame(['Red'], $labs->groups()->pluck('name')->all());
    }

    public function test_names_of_automatic_groups(): void
    {
        $this->assertSame(['Group A', 'Group Z', 'Group AA', 'Team 28'],
            [AutoCreate::name('Group @', 0), AutoCreate::name('Group @', 25), AutoCreate::name('Group @', 26), AutoCreate::name('Team #', 27)]);
    }

    /** @return array<string, array{string, int, bool, list<int>}> sizes for ten people */
    public static function splits(): array
    {
        return [
            'number of groups' => ['groups', 4, false, [3, 3, 2, 2]],
            'more groups than people' => ['groups', 12, false, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]],
            'members per group' => ['members', 4, false, [4, 4, 2]],
            'a small last group is spread' => ['members', 4, true, [5, 5]],
            'a last group of 75 percent stays' => ['members', 4, true, [4, 4, 3], 11],
            'exact' => ['members', 5, true, [5, 5]],
        ];
    }

    #[DataProvider('splits')]
    public function test_people_are_split_evenly(string $by, int $count, bool $preventSmall, array $sizes, int $people = 10): void
    {
        for ($i = 1; $i < $people; $i++) {
            $this->person(CourseRole::Student);
        }

        $options = ['scheme' => 'Group @', 'by' => $by, 'count' => $count, 'role' => 'student', 'order' => 'random', 'prevent_small' => $preventSmall, 'skip_grouped' => false];
        $plan = AutoCreate::plan($this->course, $options, 7);

        $this->assertSame($sizes, array_map(fn (array $group) => count($group['people']), $plan));
        $this->assertSame($plan, AutoCreate::plan($this->course, $options, 7));
        $this->assertCount($people, array_unique(array_merge(...array_map(fn (array $group) => array_column($group['people'], 'id'), $plan))));
    }

    public function test_automatic_groups_are_previewed_and_made_in_a_new_grouping(): void
    {
        $this->person(CourseRole::Student);

        $page = Livewire::actingAs($this->people['teacher'])->test(AutoCreateGroups::class, ['course' => $this->course])
            ->set(['scheme' => 'Same name', 'count' => 2])->call('preview')->assertHasErrors('scheme')
            ->set(['scheme' => 'Team #', 'grouping' => 'new', 'groupingName' => 'Teams'])->call('preview')->assertHasNoErrors()->assertSee('Team 2');

        $this->assertSame(0, $this->course->groups()->count());
        $page->call('create')->assertRedirect(route('courses.groups', $this->course));

        $this->assertSame(['Team 1', 'Team 2'], $this->course->groupings()->sole()->groups()->orderBy('name')->pluck('name')->all());
        $this->assertSame([1, 1], $this->course->groups()->withCount('members')->pluck('members_count')->all());

        Livewire::actingAs($this->people['teacher'])->test(AutoCreateGroups::class, ['course' => $this->course])
            ->set(['scheme' => 'Team #', 'count' => 2])->call('create')->assertHasErrors('scheme');
    }

    public function test_separate_groups_limit_the_group_pages_of_an_assistant(): void
    {
        $this->courseWith(['group_mode' => 'separate']);
        $stranger = $this->person(CourseRole::Student);
        $loner = $this->person(CourseRole::Student);
        $red = $this->group('Red team', [$this->people['assistant'], $this->student]);
        $blue = $this->group('Blue team', [$stranger]);
        $this->course->groupings()->create(['name' => 'Labs'])->groups()->attach([$red->id, $blue->id]);
        $page = fn (string $class, string $as) => Livewire::actingAs($this->people[$as]->fresh())->test($class, ['course' => $this->course]);

        foreach ([Manage::class, Overview::class, Groupings::class] as $class) {
            $page($class, 'assistant')->assertSee('Red team')->assertDontSee('Blue team')->assertDontSee($stranger->name)->assertDontSee($loner->name);
            $page($class, 'teacher')->assertSee('Red team')->assertSee('Blue team');
        }

        $page(Manage::class, 'assistant')->set('chosen', $blue->id)->assertDontSee($stranger->name);
        $page(Overview::class, 'assistant')->set('group', (string) $blue->id)->assertDontSee($stranger->name);
        $page(Overview::class, 'teacher')->assertSee($loner->name);
    }

    public function test_a_naming_scheme_never_makes_a_name_that_is_too_long(): void
    {
        $page = Livewire::actingAs($this->people['teacher'])->test(AutoCreateGroups::class, ['course' => $this->course])
            ->set(['scheme' => str_repeat('@', 80), 'count' => 27])->call('create')->assertHasErrors('scheme');
        $this->assertSame(0, $this->course->groups()->count());

        $page->set('count', 26)->call('create')->assertHasNoErrors();
        $this->assertSame(26, $this->course->groups()->count());
    }
}
