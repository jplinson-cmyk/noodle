<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Groupchoice\Choices;
use Addons\Groupchoice\GroupchoiceType;
use Addons\Groupchoice\Livewire\Members;
use Addons\Groupchoice\Livewire\View;
use Addons\Groupchoice\Models\Choice;
use Addons\Groupchoice\Models\Option;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Content\Outline;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\EnrolmentMethod;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\AddonTestCase;

class GroupchoiceTest extends AddonTestCase
{
    protected string $addon = 'groupchoice';

    private Course $course;

    private Section $section;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->section = Section::factory()->for($this->course)->create();
    }

    private function person(string $role = 'student'): User
    {
        return match ($role) {
            'admin' => User::factory()->admin()->create(),
            'stranger' => User::factory()->enrolledIn(Course::factory()->create())->create(),
            'teacher elsewhere' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create(),
            default => User::factory()->enrolledIn($this->course, CourseRole::from($role))->create(),
        };
    }

    /** @param  list<User>  $people */
    private function group(string $name, array $people = [], string $visibility = 'all'): Group
    {
        $group = Group::firstOrCreate(['course_id' => $this->course->id, 'name' => $name], ['visibility' => $visibility]);
        Groups::add($group, array_map(fn (User $person) => $person->id, $people));

        return $group;
    }

    /**
     * @param  array<string, ?int>  $places  by name of the group
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $values
     */
    private function offer(array $places = ['Red' => null, 'Blue' => null], array $settings = [], array $values = []): Activity
    {
        $activity = Activity::factory()->for($this->section)->create(['type' => 'groupchoice', 'title' => 'Pick a team', ...$values]);
        $byId = collect($places)->mapWithKeys(fn (?int $number, string $name) => [$this->group($name)->id => $number]);
        $type = app(GroupchoiceType::class);
        $type->save($activity, ['offered' => $byId->keys()->all(), 'places' => $byId->all(), ...$settings] + $type->defaults());

        return $activity->fresh();
    }

    private function option(Activity $activity, string $group): int
    {
        return Option::where('activity_id', $activity->id)->where('group_id', $this->group($group)->id)->sole()->id;
    }

    private function open(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(View::class, ['activity' => $activity->fresh()]);
    }

    private function members(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(Members::class, ['activity' => $activity->fresh()]);
    }

    /** @return list<string> */
    private function groupsOf(User $person): array
    {
        return $person->groups()->orderBy('name')->pluck('name')->all();
    }

    private function isDone(Activity $activity, User $person): bool
    {
        return ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $person->id)->exists();
    }

    public function test_the_tables_come_and_go_together(): void
    {
        $this->assertTrue(Schema::hasTable('groupchoice_choices') && Schema::hasTable('groupchoice_options'));

        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertFalse(Schema::hasTable('groupchoice_choices') || Schema::hasTable('groupchoice_options'));
    }

    public function test_a_teacher_offers_groups_and_a_student_chooses_one(): void
    {
        [$red, $blue] = [$this->group('Red'), $this->group('Blue')];
        $foreign = Group::factory()->create();

        Livewire::actingAs($this->person('teacher'))->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'groupchoice'])
            ->assertSee('Groups to choose from')->assertSee('Red')->assertDontSee($foreign->name)
            ->set('title', 'Teams')->set('completion_rule', 'submitted')
            ->set('settings.offered', [(string) $red->id, (string) $blue->id, (string) $foreign->id])
            ->set("settings.places.{$red->id}", '0')->call('save')->assertHasErrors("settings.places.{$red->id}")->assertSee('whole number from 1 to 9999')
            ->set("settings.places.{$red->id}", '2')->set("settings.places.{$blue->id}", '')
            ->set('settings.shows', 'everything')->call('save')->assertHasErrors('settings.shows')
            ->set('settings.shows', 'names')->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $this->assertEquals([$red->id => 2, $blue->id => null], Option::where('activity_id', $activity->id)->pluck('places', 'group_id')->all());

        $student = $this->person();
        $this->actingAs($student)->get(route('activities.show', $activity))->assertOk()->assertSee('2 places left')->assertSee('Choose one group.');

        $this->open($activity, $student)->call('choose', $this->option($activity, 'Red'))->assertHasNoErrors()
            ->assertSee('You are in Red.')->assertSee('One place left')->assertSee('Leave this group')->assertSee($student->name);

        $this->assertSame(['Red'], $this->groupsOf($student));
        $this->assertTrue($this->isDone($activity, $student));

        Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity])
            ->assertSet("settings.places.{$red->id}", 2)->assertSet('settings.shows', 'names')->assertCount('settings.offered', 2)
            ->set('settings.offered', [(string) $blue->id])->call('save')->assertHasNoErrors();
        $this->assertSame([$blue->id], Option::pluck('group_id')->all());
        $this->assertSame(['Red'], $this->groupsOf($student), 'the group itself is left alone');
        $this->assertFalse($this->isDone($activity, $student), 'and this student has to choose again');
    }

    public function test_the_form_helps_in_a_course_without_groups_and_minds_the_grouping(): void
    {
        $form = fn () => Livewire::actingAs($this->person('teacher'))->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'groupchoice'])->set('title', 'Teams');

        $form()->assertSee('This course has no groups yet.')->assertSee(route('courses.groups', $this->course))->call('save')->assertHasNoErrors();
        $this->assertSame(1, Choice::count());

        [$red, $blue] = [$this->group('Red'), $this->group('Blue')];
        $labs = $this->course->groupings()->create(['name' => 'Labs']);
        $labs->groups()->attach($red);

        $form()->set('grouping_id', $labs->id)->set('settings.offered', [(string) $red->id, (string) $blue->id])
            ->call('save')->assertHasErrors('settings.offered')->assertSee('"Blue" is not in the grouping of this activity.')
            ->set('settings.offered', [(string) $red->id])->call('save')->assertHasNoErrors();
        $this->assertSame([$red->id], Option::pluck('group_id')->all());
    }

    public function test_the_last_place_goes_to_one_student(): void
    {
        $activity = $this->offer(['Red' => 1, 'Blue' => null]);
        [$first, $second] = [$this->person(), $this->person()];
        $late = $this->open($activity, $second)->assertSee('One place left');

        $this->open($activity, $first)->call('choose', $this->option($activity, 'Red'))->assertHasNoErrors();
        $this->actingAs($second);
        $late->call('choose', $this->option($activity, 'Blue'))->assertHasNoErrors()
            ->call('choose', $this->option($activity, 'Red'))->assertHasErrors('group')->assertSee('Red is full now.')->assertSee('No places left');

        $this->assertSame(['Blue'], $this->groupsOf($second), 'the old group is kept');
        $this->assertSame([$first->id], $this->group('Red')->members()->pluck('users.id')->all());

        // Pressing twice is no second choice, and the error goes away with the next good one.
        $this->open($activity, $first)->call('choose', $this->option($activity, 'Red'))->assertHasNoErrors();
        $this->group('Red')->members()->detach($first);
        $this->actingAs($second);
        $late->call('choose', $this->option($activity, 'Red'))->assertHasNoErrors()->assertDontSee('Red is full now.');
        $this->assertSame(['Red'], $this->groupsOf($second));
    }

    public function test_only_students_of_the_course_take_a_place(): void
    {
        $activity = $this->offer(['Red' => 1]);
        [$gone, $student] = [$this->person(), $this->person()];
        $this->group('Red', [$gone, $this->person('teacher')]);
        $this->open($activity, $student)->assertSee('No places left')->call('choose', $this->option($activity, 'Red'))->assertHasErrors('group');

        $gone->enrolments()->update(['status' => 'suspended']);

        $this->open($activity, $student)->assertSee('One place left')->call('choose', $this->option($activity, 'Red'))->assertHasNoErrors();
        $this->assertSame(['Red'], $this->groupsOf($student));
    }

    /** Two people at the same moment need two connections, which a test inside one transaction does not have. */
    public function test_everyone_locks_in_the_same_order_before_the_places_are_counted(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            $this->markTestSkipped('SQLite has no row locks.');
        }

        $activity = $this->offer(['Red' => 1]);
        $option = $this->option($activity, 'Red');
        $student = $this->person();
        $queries = [];
        DB::listen(function ($query) use (&$queries): void {
            $queries[] = $query->sql;
        });

        foreach ([
            'choosing' => fn () => Choices::choose($activity, $student, $option),
            'moving' => fn () => Choices::move($activity, User::whereKey($student->id)->get(), null),
            'saving' => fn () => app(GroupchoiceType::class)->save($activity, app(GroupchoiceType::class)->load($activity)),
        ] as $what => $do) {
            $queries = [];
            $do();
            $first = array_search('for update', array_map(fn (string $sql) => substr($sql, -10), $queries), true);
            $locks = array_map(fn (string $sql) => preg_match('/^select \* from "(\w+)" .* for update$/', $sql, $found) ? $found[1] : $sql, array_slice($queries, $first, 2));
            // A group that is deleted lets go of its members first and then of its options.
            $this->assertSame(['group_members', 'groupchoice_options'], $locks, $what);
        }
    }

    public function test_done_is_written_together_with_the_choice(): void
    {
        $activity = $this->offer(values: ['completion_rule' => 'submitted']);
        $level = 0;
        ActivityCompletion::created(function () use (&$level): void {
            $level = DB::transactionLevel();
        });

        Choices::choose($activity, $this->person(), $this->option($activity, 'Red'));

        // Every new row has a savepoint of its own. This one is also inside the transaction of the choice.
        $this->assertSame(DB::transactionLevel() + 2, $level);
    }

    public function test_changing_and_leaving_only_when_allowed(): void
    {
        $free = $this->offer(values: ['completion_rule' => 'submitted']);
        $student = $this->person();
        $view = $this->open($free, $student)->call('leave')->assertHasNoErrors()
            ->call('choose', $this->option($free, 'Red'))->call('choose', $this->option($free, 'Blue'))->assertHasNoErrors()->assertSee('You are in Blue.');
        $this->assertSame(['Blue'], $this->groupsOf($student));
        $this->assertTrue($this->isDone($free, $student));

        $view->call('leave')->assertHasNoErrors()->assertDontSee('You are in Blue.');
        $this->assertSame([], $this->groupsOf($student));
        $this->assertFalse($this->isDone($free, $student));

        $fixed = $this->offer(['North' => null, 'South' => null], ['may_change' => false]);
        $view = $this->open($fixed, $student)->assertSee('You cannot change this afterwards.')->call('choose', $this->option($fixed, 'North'))->assertHasNoErrors()
            ->assertDontSee('Leave this group')->assertDontSee('Change to this group')->assertSee('Ask your teacher');
        $view->call('choose', $this->option($fixed, 'South'))->assertHasErrors('group');
        $view->call('leave')->assertForbidden();
        $this->assertSame(['North'], $this->groupsOf($student));
    }

    public function test_nobody_chooses_after_closing_or_in_the_wrong_role(): void
    {
        $activity = $this->offer();
        $red = $this->option($activity, 'Red');
        $student = $this->person();

        foreach (['teacher', 'assistant', 'admin'] as $role) {
            $this->open($activity, $this->person($role))->assertOk()->assertDontSee('Choose this group')->call('choose', $red)->assertForbidden();
            $this->open($activity, $this->person($role))->call('leave')->assertForbidden();
        }

        foreach (['stranger', 'teacher elsewhere'] as $role) {
            $this->open($activity, $this->person($role))->assertNotFound();
        }

        $page = $this->open($activity, $student);
        $activity->update(['is_visible' => false]);
        $page->call('choose', $red)->assertNotFound();

        $activity->update(['is_visible' => true, 'closes_at' => now()->subMinute()]);
        $this->open($activity, $student)->assertDontSee('Choose this group')->assertSee('You did not choose a group.')->call('choose', $red)->assertForbidden();
        $this->open($activity, $student)->call('leave')->assertForbidden();
        $this->assertSame(0, DB::table('group_members')->count());
    }

    public function test_a_teacher_trying_out_the_student_role_is_put_in_no_group(): void
    {
        $activity = $this->offer();
        session(["role_switch.{$this->course->id}" => 'student']);

        $this->open($activity, $this->person('teacher'))->assertDontSee('Choose this group')->call('choose', $this->option($activity, 'Red'))->assertForbidden();
        $this->assertSame(0, DB::table('group_members')->count());
    }

    public function test_two_choices_in_one_course_leave_each_other_alone(): void
    {
        $teams = $this->offer();
        $days = $this->offer(['Monday' => null, 'Friday' => null]);
        $student = $this->person();
        $this->group('Choir', [$student]);

        $this->open($teams, $student)->call('choose', $this->option($teams, 'Red'));
        $this->open($days, $student)->call('choose', $this->option($days, 'Monday'))
            ->call('choose', $this->option($teams, 'Blue'))->assertHasErrors('group')
            ->call('choose', $this->option($days, 'Friday'))->assertHasNoErrors();
        $this->assertSame(['Choir', 'Friday', 'Red'], $this->groupsOf($student));

        $this->open($days, $student)->call('leave');
        $this->assertSame(['Choir', 'Red'], $this->groupsOf($student));
    }

    public function test_names_are_shown_only_where_everyone_may_know_them(): void
    {
        [$anna, $bert, $viewer] = [$this->person(), $this->person(), $this->person()];
        $this->group('Red', [$anna]);
        $this->group('Secret', [$bert], 'members');
        $activity = $this->offer(['Red' => 5, 'Secret' => 5]);
        $page = fn (User $as) => $this->open($activity, $as);

        $page($viewer)->assertSee('4 places left')->assertDontSee($anna->name)->assertDontSee('Who is in it');

        Choice::query()->update(['shows' => 'names']);
        $page($viewer)->assertSee($anna->name)->assertDontSee($bert->name);
        $this->assertStringNotContainsString($bert->name, json_encode($page($viewer)->snapshot));
        $page($bert)->assertSee('You are in Secret.')->assertDontSee($bert->name);

        // Separate groups: only the names of your own group.
        $activity->update(['group_mode' => 'separate']);
        $page($viewer)->assertSee('4 places left')->assertDontSee($anna->name);
        $page($anna)->assertSee($anna->name);
        $activity->update(['group_mode' => 'none']);

        // Guests read the course without being in it.
        Settings::set('allow_guest_access', true);
        EnrolmentMethod::create(['course_id' => $this->course->id, 'type' => 'guest', 'enabled' => true, 'position' => 9]);
        $page(User::factory()->create())->assertOk()->assertSee('4 places left')->assertDontSee($anna->name);
    }

    public function test_deleting_a_group_takes_it_off_the_list(): void
    {
        $activity = $this->offer();
        $student = $this->person();
        $red = $this->option($activity, 'Red');
        $page = $this->open($activity, $student)->call('choose', $red);

        $this->assertTrue(Groups::delete($this->group('Red')));

        $this->assertSame([$this->group('Blue')->id], Option::pluck('group_id')->all());
        $page->call('choose', $red)->assertHasErrors('group')->assertSee('not offered any more')
            ->call('choose', $this->option($activity, 'Blue'))->assertHasNoErrors();
        $this->assertSame(['Blue'], $this->groupsOf($student));
    }

    public function test_who_reaches_which_page(): void
    {
        $activity = $this->offer();
        $student = $this->person();
        $this->group('Red', [$student]);
        $page = Activity::factory()->for($this->section)->page()->create();
        $show = route('activities.show', $activity);
        $members = route('groupchoice.members', $activity);
        $this->assertStringEndsWith("/addons/groupchoice/activities/{$activity->id}/members", $members);

        $this->get($show)->assertRedirect(route('login'));
        $this->get($members)->assertRedirect(route('login'));

        foreach (['student' => [200, 403], 'stranger' => [404, 404], 'teacher elsewhere' => [404, 404], 'assistant' => [200, 200], 'teacher' => [200, 200], 'admin' => [200, 200]] as $role => [$onShow, $onMembers]) {
            $this->actingAs($this->person($role));
            $this->get($show)->assertStatus($onShow);
            $this->get($members)->assertStatus($onMembers);
        }

        $this->actingAs($this->person('teacher'));
        $this->get($show)->assertSee($members)->assertSee('One student still has to choose.');
        $this->get($members)->assertSee($student->name)->assertSee('Not in a group yet (1)')->assertSee('1 of 2 students are in a group.');
        $this->get(route('groupchoice.members', $page))->assertNotFound();

        // The address too, as on the participants page and in the file.
        $this->actingAs($this->person('assistant'))->get($members)->assertSee($student->name)->assertSee($student->email)->assertDontSee('Put them in...');

        // Somebody who is no assistant any more, with the page still open.
        $assistant = $this->person('assistant');
        $open = $this->members($activity, $assistant);
        $assistant->enrolments()->update(['role' => 'student']);
        $this->actingAs($assistant->fresh());
        $open->call('download', 'csv')->assertForbidden();
    }

    public function test_a_teacher_puts_people_in_a_group_and_takes_them_out(): void
    {
        $activity = $this->offer(['Red' => 1, 'Blue' => null], ['may_change' => false], ['completion_rule' => 'submitted', 'closes_at' => now()->subDay()]);
        $days = $this->offer(['Monday' => null]);
        [$anna, $bert, $other] = [$this->person(), $this->person(), $this->person('stranger')];
        $this->group('Choir', [$anna]);
        $red = (string) $this->option($activity, 'Red');
        $ids = [(string) $anna->id, (string) $bert->id, (string) $other->id];

        $this->members($activity, $this->person('assistant'))->set('selected', $ids)->set('moveTo', $red)->call('move')->assertForbidden();
        $this->assertSame([], $this->groupsOf($bert));

        $page = $this->members($activity, $this->person('teacher'));
        $page->call('move')->assertHasErrors(['selected', 'moveTo'])->assertSee('Select at least one person first.')
            ->set('selected', $ids)->call('move')->assertHasErrors('moveTo')
            ->set('moveTo', (string) $this->option($days, 'Monday'))->call('move')->assertHasErrors('moveTo')
            ->set('moveTo', $red)->call('move')->assertHasNoErrors()->assertSet('selected', [])->assertSet('moveTo', '')
            ->assertSee('2 of 1 place taken')->assertSee('One person too many')->assertDontSee('Not in a group yet');

        $this->assertSame([['Choir', 'Red'], ['Red'], []], [$this->groupsOf($anna), $this->groupsOf($bert), $this->groupsOf($other)]);
        $this->assertTrue($this->isDone($activity, $anna) && $this->isDone($activity, $bert));

        $page->set('selected', [(string) $anna->id])->set('moveTo', (string) $this->option($activity, 'Blue'))->call('move')->assertHasNoErrors()->assertDontSee('too many');
        $page->set('selected', [(string) $bert->id])->set('moveTo', 'none')->call('move')->assertHasNoErrors()->assertSee('Not in a group yet (1)');
        $this->assertSame([['Blue', 'Choir'], []], [$this->groupsOf($anna), $this->groupsOf($bert)]);
        $this->assertSame([true, false], [$this->isDone($activity, $anna), $this->isDone($activity, $bert)]);
        $this->assertSame([$bert->id], AuditEvent::where('name', 'group.member_removed')->latest('id')->first()->data['people']);
    }

    public function test_an_assistant_sees_only_people_of_their_own_groups(): void
    {
        $activity = $this->offer(['Red' => 5, 'Blue' => 5], values: ['group_mode' => 'separate']);
        [$assistant, $anna, $bert, $loner] = [$this->person('assistant'), $this->person(), $this->person(), $this->person()];
        $this->group('Red', [$assistant, $anna]);
        $this->group('Blue', [$bert]);

        $page = $this->members($activity, $assistant)->assertSee($anna->name)->assertDontSee($bert->name)->assertDontSee($loner->name)
            ->assertSee('You see only people from your own groups.')->assertSee('1 of 5 places taken')->call('download', 'csv');
        $csv = base64_decode($page->effects['download']['content']);
        $this->assertStringContainsString($anna->email, $csv);
        $this->assertStringNotContainsString($bert->email, $csv);
        $this->open($activity, $assistant)->assertDontSee('still has to choose');

        $this->members($activity, $this->person('teacher'))->assertSee($bert->name)->assertSee($loner->name)->assertDontSee('You see only people');
    }

    public function test_the_list_can_be_downloaded(): void
    {
        $activity = $this->offer();
        $anna = User::factory()->enrolledIn($this->course)->create(['name' => 'Anna', 'email' => 'anna@example.test']);
        User::factory()->enrolledIn($this->course)->create(['name' => '=Bert', 'email' => 'bert@example.test']);
        $this->group('Red', [$anna]);
        $this->group('Blue', [$anna]);

        $page = $this->members($activity, $this->person('teacher'))->call('download', 'csv')->assertFileDownloaded('pick-a-team-members.csv');
        $csv = base64_decode($page->effects['download']['content']);

        $this->assertStringContainsString('Name,Email,Group', $csv);
        $this->assertStringContainsString('Anna,anna@example.test,"Blue, Red"', $csv);
        $this->assertStringContainsString("'=Bert,bert@example.test,", $csv);
        $this->assertSame(1, AuditEvent::where('name', 'groupchoice.members.downloaded')->count());
    }

    public function test_groups_filled_elsewhere_count_too(): void
    {
        $activity = $this->offer(values: ['completion_rule' => 'submitted']);
        $student = $this->person();
        $this->group('Red', [$student]);
        $this->assertSame([$student->id], app(GroupchoiceType::class)->submitters($activity));
        $this->assertFalse($this->isDone($activity, $student));

        $this->open($activity, $student)->assertJs('$wire.$parent?.$refresh()')->assertSee('You are in Red.');
        $this->assertTrue($this->isDone($activity, $student));

        // In two groups at once: choosing puts that right.
        $this->group('Blue', [$student]);
        $this->open($activity, $student)->assertSee('You are in Blue, Red.')->call('choose', $this->option($activity, 'Blue'))->assertHasNoErrors();
        $this->assertSame(['Blue'], $this->groupsOf($student));

        // Under another rule, choosing and leaving change nothing about being done.
        $viewed = $this->offer(['Monday' => null], values: ['completion_rule' => 'viewed']);
        ActivityCompletion::create(['activity_id' => $viewed->id, 'user_id' => $student->id, 'completed_at' => now()]);
        $this->open($viewed, $student)->call('choose', $this->option($viewed, 'Monday'))->call('leave');
        $this->assertTrue($this->isDone($viewed, $student));

        // Offered after people joined it.
        $late = $this->offer(['Blue' => null], values: ['completion_rule' => 'submitted']);
        $this->assertTrue($this->isDone($late, $student));
    }

    public function test_empty_pages_open(): void
    {
        // As after "Remove with data": the activity came back and its rows did not.
        $activity = Activity::factory()->for($this->section)->create(['type' => 'groupchoice']);

        foreach (['student', 'assistant', 'teacher', 'admin'] as $role) {
            $this->actingAs($this->person($role))->get(route('activities.show', $activity))->assertOk()->assertSee('There are no groups to choose from yet');
            $role === 'student' || $this->get(route('groupchoice.members', $activity))->assertOk()->assertSee('There are no groups to choose from yet');
        }

        $this->actingAs($this->person('teacher'))->get(route('activities.edit', $activity))->assertOk();

        // Groups, but nobody in the course.
        DB::table('enrolments')->where('role', 'student')->delete();
        $empty = $this->offer();
        $this->get(route('groupchoice.members', $empty))->assertOk()->assertSee('There are no students to show.');
        $this->get(route('activities.show', $empty))->assertOk()->assertSee('Nobody is in it yet');
    }

    public function test_a_big_course_needs_no_query_for_each_person(): void
    {
        $activity = $this->offer(['Red' => null, 'Blue' => 50], ['shows' => 'names']);
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $count = function () use ($activity, $teacher, $student): array {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->members($activity, $teacher)->assertOk();
            $staff = count(DB::getQueryLog());
            $this->open($activity, $student)->assertOk();

            return [$staff, count(DB::getQueryLog())];
        };
        $this->group('Red', [$this->person()]);
        $count(); // the site settings are read once
        $few = $count();

        $this->group('Red', array_map(fn () => $this->person(), range(1, 15)));
        $this->group('Blue', array_map(fn () => $this->person(), range(1, 15)));

        $this->assertSame($few, $count());
    }

    public function test_a_copy_keeps_the_groups_only_in_the_same_course(): void
    {
        $activity = $this->offer(['Red' => 3, 'Blue' => null], ['may_change' => false, 'shows' => 'names']);
        $places = fn (Activity $of) => Option::where('activity_id', $of->id)->orderBy('group_id')->pluck('places', 'group_id')->all();

        $copy = Outline::duplicate($activity);
        $this->assertSame($places($activity), $places($copy));
        $this->assertSame([false, 'names'], [Choices::settings($copy)->may_change, Choices::settings($copy)->shows]);

        $away = Outline::duplicate($activity, Section::factory()->for(Course::factory()->create())->create());
        $this->assertSame([], $places($away));
        $this->assertFalse(Choices::settings($away)->may_change);
        $this->actingAs($this->person('admin'))->get(route('activities.show', $away))->assertOk()->assertSee('There are no groups to choose from yet');
    }

    public function test_a_backup_brings_the_groups_back(): void
    {
        Storage::fake('local');
        $activity = $this->offer(['Red' => 3, 'Blue' => null], ['may_change' => false, 'shows' => 'names'], ['completion_rule' => 'submitted']);
        $student = $this->person();
        Choices::choose($activity, $student, $this->option($activity, 'Red'));
        $admin = $this->person('admin');
        $this->actingAs($admin);

        foreach ([false, true] as $people) {
            $path = tempnam(sys_get_temp_dir(), 'groupchoice');

            try {
                Writer::write($this->course, $path, $people, files: true);
                $archive = Archive::open($path);
                [$course, $notes] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();
            } finally {
                unlink($path);
            }

            $copy = Activity::where('course_id', $course->id)->sole();
            $options = Choices::options($copy);
            $this->assertSame([], $notes['check']);
            $this->assertSame([['Blue', null, 0], ['Red', 3, $people ? 1 : 0]], $options->map(fn (Option $option) => [$option->group->name, $option->places, (int) $option->group->taken])->all());
            $this->assertSame([$course->id], $options->pluck('group.course_id')->unique()->all());
            $this->assertSame([false, 'names'], [Choices::settings($copy)->may_change, Choices::settings($copy)->shows]);
            $this->assertSame($people, $this->isDone($copy, $student));
        }
    }

    public function test_group_names_are_escaped(): void
    {
        $name = '<b onmouseover="x">Red</b> "q"';
        $activity = $this->offer([$name => 1], ['shows' => 'names']);
        $this->group($name, [$this->person()]);

        foreach ([$this->open($activity, $this->person()), $this->members($activity, $this->person('teacher'))] as $page) {
            $page->assertDontSeeHtml('<b onmouseover')->assertSee($name);
        }
    }

    public function test_it_adds_nothing_to_the_reset_of_a_course(): void
    {
        $this->offer();

        $this->assertFalse(ResetCourse::types($this->course)->has('groupchoice'));
    }

    public function test_nothing_changes_when_the_group_is_gone_at_that_moment(): void
    {
        $activity = $this->offer();
        $student = $this->person();
        $this->group('Red', [$student]);

        $this->assertThrows(fn () => Choices::move($activity, new Collection([$student]), 999999), ModelNotFoundException::class);
        $this->assertThrows(fn () => Choices::choose($activity, $student, 999999), ValidationException::class);
        $this->assertSame(['Red'], $this->groupsOf($student));
    }
}
