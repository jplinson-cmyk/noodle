<?php

namespace Tests\Feature\People;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Courses\Participants;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Message;
use App\Models\User;
use App\Notifications\People\CourseNote;
use App\Settings\Settings;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

class ParticipantsPageTest extends AccessTestCase
{
    private function page(string $as = 'teacher'): Testable
    {
        return Livewire::actingAs($this->people[$as])->test(Participants::class, ['course' => $this->course]);
    }

    private function named(string $name, array $enrolment = []): User
    {
        $user = $this->person(CourseRole::Student);
        $user->update(['name' => $name]);
        $this->enrolmentOf($user)->update($enrolment);

        return $user;
    }

    /** @return list<string> */
    private function names(Testable $page): array
    {
        return $page->viewData('enrolments')->getCollection()->pluck('user.name')->sort()->values()->all();
    }

    public function test_filters_work_alone_together_and_as_any(): void
    {
        $this->student->update(['name' => 'Zoe Yang']);
        $ana = $this->named('Ana Lopez', ['status' => 'suspended', 'last_accessed_at' => now()]);
        $ben = $this->named('Ben Stone', ['method' => 'self', 'last_accessed_at' => now()->subDays(10)]);
        $this->named('Cleo Lamar', ['ends_at' => now()->subDay(), 'last_accessed_at' => now()]);
        $red = Groups::create($this->course, ['name' => 'Red']);
        Groups::add($red, [$ana->id, $ben->id]);

        $only = fn (array $filters) => $this->names($this->page()->set('show', 'student')->set($filters));

        $this->assertSame(['Ana Lopez'], $only(['status' => 'suspended']));
        $this->assertSame(['Cleo Lamar'], $only(['status' => 'not_current']));
        $this->assertSame(['Ben Stone', 'Zoe Yang'], $only(['status' => 'active']));
        $this->assertSame(['Ben Stone'], $only(['method' => 'self']));
        $this->assertSame(['Ana Lopez', 'Ben Stone'], $only(['group' => (string) $red->id]));
        $this->assertSame(['Cleo Lamar', 'Zoe Yang'], $only(['group' => 'none']));
        $this->assertSame(['Ben Stone', 'Zoe Yang'], $only(['inactive' => '7']));
        $this->assertSame(['Ana Lopez', 'Cleo Lamar'], $only(['last' => 'L']));
        $this->assertSame(['Cleo Lamar'], $only(['last' => 'L', 'first' => 'C']));
        $this->assertSame(['Ana Lopez'], $only(['group' => (string) $red->id, 'status' => 'suspended']));

        $any = $this->page()->set(['match' => 'any', 'status' => 'suspended', 'method' => 'self']);
        $this->assertSame(['Ana Lopez', 'Ben Stone'], $this->names($any));
        $any->call('clearFilters')->assertSet('status', '')->assertViewHas('enrolments', fn ($all) => $all->total() === 6);
    }

    public function test_wildcards_and_escapes_in_the_search(): void
    {
        $this->named('Percy 100% Sure');
        $this->named('Percy 1000 Sure');

        $this->assertSame(['Percy 100% Sure', 'Percy 1000 Sure'], $this->names($this->page()->set('search', 'p_rcy 1')));
        $this->assertSame(['Percy 100% Sure'], $this->names($this->page()->set('search', '100\%')));
    }

    public function test_classmates_never_filter_by_what_they_cannot_see(): void
    {
        $this->named('Ana Lopez', ['status' => 'suspended']);
        $other = $this->named('Ben Stone');

        $page = $this->page('student')->set('status', 'suspended')->set('search', $other->email);

        $this->assertSame([], $this->names($page));
        $this->assertNotContains('Ana Lopez', $this->names($this->page('student')));
        $this->page('student')->call('withSelected', 'csv')->assertForbidden();
        $this->page('student')->call('selectEveryone')->assertForbidden();
        $this->page('student')->call('openEnrolment', $this->enrolmentOf($other)->id)->assertForbidden();
    }

    public function test_bulk_edit_and_delete_touch_only_rows_of_this_course_that_the_actor_may_change(): void
    {
        $elsewhere = Enrolment::factory()->for(Course::factory())->create();
        $colleague = $this->person(CourseRole::Teacher);
        $selected = [$this->enrolmentOf($this->student)->id, $this->enrolmentOf($colleague)->id, $elsewhere->id];

        $this->page()->set('selected', $selected)->set('newStatus', 'suspended')->call('saveSelected')->assertHasNoErrors();

        $this->assertSame('suspended', $this->enrolmentOf($this->student)->status);
        $this->assertSame('active', $this->enrolmentOf($colleague)->status);
        $this->assertSame('active', $elsewhere->fresh()->status);

        $this->page()->set('selected', $selected)->call('removeSelected');

        $this->assertNotNull($this->enrolmentOf($this->student)->ended_at);
        $this->assertNull($this->enrolmentOf($colleague)->ended_at);
        $this->assertNull($elsewhere->fresh()->ended_at);
    }

    public function test_an_assistant_reads_the_list_but_changes_nothing(): void
    {
        $row = $this->enrolmentOf($this->student);

        foreach ([['saveSelected'], ['removeSelected'], ['end', $row->id], ['openEnrolment', $row->id], ['openGroups', $row->id], ['changeRole', $row->id, 'assistant'], ['enrolPicked'], ['pick', $this->people['other']->id]] as $call) {
            $this->page('assistant')->set('selected', [$row->id])->call(...$call)->assertForbidden();
        }

        $this->page('assistant')->assertDontSee('Enrol users')->assertDontSee('Delete selected enrolments');
        $this->assertTrue($row->fresh()->isCurrent());
    }

    public function test_a_message_goes_to_the_ticked_people_only(): void
    {
        Notification::fake();
        $other = $this->person(CourseRole::Student);
        $rows = [$this->enrolmentOf($this->student)->id, Enrolment::factory()->for(Course::factory())->create()->id];

        $this->page('assistant')->set('selected', $rows)->set('message', 'Bring a ruler')->call('sendMessage')->assertHasNoErrors();

        $this->assertSame(['Bring a ruler'], Message::pluck('body')->all());
        $this->assertTrue(Message::sole()->conversation->members->contains($this->student));

        Settings::set('messaging_enabled', false);
        $this->page()->set('selected', $rows)->set('message', 'Second')->call('sendMessage');

        Notification::assertSentTo($this->student, CourseNote::class);
        Notification::assertNotSentTo($other, CourseNote::class);
    }

    public function test_people_are_picked_and_enrolled_with_a_start_and_an_end(): void
    {
        $new = User::factory()->create(['name' => 'Nora New']);
        $this->freezeSecond();

        $this->page()->set('person', 'nora')->assertSee('Nora New')
            ->call('pick', $new->id)->assertSet('picked', [$new->id])
            ->set(['duration' => 2, 'durationUnit' => 'weeks'])
            ->call('enrolPicked')->assertHasNoErrors();

        $row = $this->enrolmentOf($new);
        $this->assertSame('manual', $row->method);
        $this->assertSame($this->people['teacher']->id, $row->enrolled_by);
        $this->assertTrue($row->ends_at->equalTo(now()->addWeeks(2)));

        $this->travelTo(now()->addWeeks(3));
        $this->assertNull($new->fresh()->roleIn($this->course));
        $this->actingAs($new->fresh())->get(route('courses.show', $this->course))->assertNotFound();
    }

    public function test_suspending_and_dates_decide_who_gets_in(): void
    {
        $row = $this->enrolmentOf($this->student);

        $this->page()->call('openEnrolment', $row->id)->set('newStatus', 'suspended')->call('saveEnrolment')->assertHasNoErrors();
        $this->assertNull($this->student->fresh()->roleIn($this->course));

        $this->page()->call('openEnrolment', $row->id)
            ->set(['newStatus' => 'active', 'starts' => now()->addDay()->format('Y-m-d\TH:i'), 'ends' => now()->format('Y-m-d\TH:i')])
            ->call('saveEnrolment')->assertHasErrors('ends');

        $this->page()->call('openEnrolment', $row->id)->set(['newStatus' => 'active', 'starts' => '', 'ends' => ''])->call('saveEnrolment');
        $this->assertSame(CourseRole::Student, $this->student->fresh()->roleIn($this->course));
    }

    public function test_groups_are_changed_from_the_list_and_foreign_groups_are_ignored(): void
    {
        $red = Groups::create($this->course, ['name' => 'Red']);
        $blue = Groups::create($this->course, ['name' => 'Blue']);
        $foreign = Groups::create(Course::factory()->create(), ['name' => 'Foreign']);
        Groups::add($red, [$this->student->id]);

        $this->page()->call('openGroups', $this->enrolmentOf($this->student)->id)->assertSet('memberOf', [$red->id])
            ->set('memberOf', [(string) $blue->id, (string) $foreign->id])->call('saveGroups');

        $this->assertSame(['Blue'], $this->student->fresh()->groups->pluck('name')->all());
    }

    public function test_the_visibility_of_a_group_is_kept_on_the_list(): void
    {
        $this->people['mate'] = $mate = $this->person(CourseRole::Student);

        foreach (['all' => 'Open team', 'members' => 'Inner team', 'own' => 'Private team', 'none' => 'Secret team'] as $visibility => $name) {
            Groups::add(Groups::create($this->course, ['name' => $name, 'visibility' => $visibility]), [$mate->id]);
        }

        $this->page('student')->assertSee('Open team')->assertDontSee('Inner team')->assertDontSee('Private team')->assertDontSee('Secret team');
        $this->page('mate')->assertSee('Inner team')->assertSee('Private team')->assertDontSee('Secret team');
        $this->page('teacher')->assertSee('Secret team');
    }

    public function test_separate_groups_limit_the_list_of_people_who_do_not_teach(): void
    {
        $this->courseWith(['group_mode' => 'separate']);
        $mate = $this->named('Mate Inside');
        $this->named('Stranger Outside');
        Groups::add(Groups::create($this->course, ['name' => 'Red']), [$this->student->id, $mate->id]);

        $this->page('student')->assertSee('Mate Inside')->assertDontSee('Stranger Outside');
        $this->page('assistant')->assertDontSee('Stranger Outside');
        $this->page('teacher')->assertSee('Stranger Outside');
    }

    public function test_the_table_downloads_without_formulas(): void
    {
        $this->student->update(['name' => '=SUM(A1)']);

        foreach (['csv', 'xlsx', 'html', 'json'] as $format) {
            $page = $this->page()->set('selected', [$this->enrolmentOf($this->student)->id])->call('withSelected', $format)->assertFileDownloaded();
            $text = base64_decode($page->effects['download']['content']);

            match ($format) {
                'csv' => $this->assertStringContainsString("'=SUM(A1)", $text),
                'xlsx' => $this->assertStringStartsWith('PK', $text),
                'html' => $this->assertStringContainsString('<td>=SUM(A1)</td>', $text),
                'json' => $this->assertSame('=SUM(A1)', json_decode($text, true)[0]['Name']),
            };
        }
    }

    public function test_opening_the_course_is_noted_at_most_once_in_five_minutes(): void
    {
        $this->freezeSecond();
        $this->actingAs($this->student)->get(route('courses.show', $this->course))->assertOk();
        $this->assertTrue($this->enrolmentOf($this->student)->last_accessed_at->equalTo($first = now()));

        $this->travel(2)->minutes();
        $this->get(route('courses.show', $this->course));
        $this->assertTrue($this->enrolmentOf($this->student)->last_accessed_at->equalTo($first));

        $this->travel(4)->minutes();
        $this->get(route('activities.show', $this->activity()))->assertOk();
        $this->assertTrue($this->enrolmentOf($this->student)->last_accessed_at->equalTo(now()));
        $this->assertSame(1, AuditEvent::where('name', 'course.viewed')->count());
    }

    public function test_classmates_cannot_read_emails_or_visits_from_the_order(): void
    {
        $this->student->update(['name' => 'Mia', 'email' => 'm@example.com']);
        $this->named('Ana')->update(['email' => 'z@example.com']);
        $this->named('Zed', ['last_accessed_at' => now()])->update(['email' => 'a@example.com']);
        $order = fn (string $as, string $column) => $this->page($as)->set('show', 'student')->set('sort', $column)
            ->viewData('enrolments')->getCollection()->pluck('user.name')->all();

        $this->assertSame(['Zed', 'Mia', 'Ana'], $order('teacher', 'email'));
        $this->assertSame(['Ana', 'Mia', 'Zed'], $order('student', 'email'));
        $this->assertSame(['Ana', 'Mia', 'Zed'], $order('student', 'last_accessed_at'));
        $this->page('student')->call('sortBy', 'email')->assertStatus(422);
    }

    public function test_bulk_edit_keeps_what_was_not_changed(): void
    {
        $this->freezeSecond();
        $early = $this->enrolmentOf($this->named('Ana', ['ends_at' => now()->addDays(10)]));
        $late = $this->enrolmentOf($this->named('Ben', ['starts_at' => now()->addDays(20), 'ends_at' => now()->addDays(90)]));
        $page = $this->page()->set('selected', [$early->id, $late->id])->call('withSelected', 'edit');

        $page->call('saveSelected')->assertHasErrors('newStatus');
        $page->set('newStatus', 'suspended')->call('saveSelected')->assertHasNoErrors();
        $this->assertSame(['suspended', 'suspended'], [$early->refresh()->status, $late->refresh()->status]);
        $this->assertTrue($early->ends_at->equalTo(now()->addDays(10)));
        $this->assertTrue($late->ends_at->equalTo(now()->addDays(90)));

        // The new end is before the start Ben has.
        $page->set('selected', [$early->id, $late->id])->call('withSelected', 'edit')
            ->set(['changeEnds' => true, 'ends' => now()->addDays(15)->format('Y-m-d\TH:i')])->call('saveSelected')->assertHasErrors('ends');
        $this->assertTrue($early->refresh()->ends_at->equalTo(now()->addDays(10)));

        $page->set('ends', '')->call('saveSelected')->assertHasNoErrors();
        $this->assertNull($early->refresh()->ends_at);
        $this->assertNull($late->refresh()->ends_at);
        $this->assertSame('suspended', $early->status);
        $this->assertTrue($late->starts_at->equalTo(now()->addDays(20)));
    }

    public function test_everyone_is_selected_in_a_very_large_course(): void
    {
        $now = now();
        $people = array_map(fn (int $i) => ['name' => "Person {$i}", 'email' => "p{$i}@example.com", 'password' => 'x', 'created_at' => $now, 'updated_at' => $now], range(1, Participants::SHOW_ALL + 5));
        array_map(User::insert(...), array_chunk($people, 500));
        Enrolment::query()->insertUsing(['course_id', 'user_id', 'role', 'created_at', 'updated_at'],
            User::where('name', 'like', 'Person %')->selectRaw('?, id, ?, ?, ?', [$this->course->id, 'student', $now, $now]));

        $page = $this->page()->set('search', 'person')->assertSee('Show 2000 per page')->call('selectEveryone');

        $this->assertCount(Participants::SHOW_ALL + 5, $page->get('selected'));
        $page->call('withSelected', 'csv');
        $this->assertSame(Participants::SHOW_ALL + 6, substr_count(trim(base64_decode($page->effects['download']['content'])), "\n") + 1);
    }

    public function test_each_cell_names_itself_for_the_cards_on_a_phone(): void
    {
        $this->page()->assertSeeHtml('data-label="Roles"')->assertSeeHtml('data-label="Status"');
        $this->page('student')->assertSeeHtml('data-label="Groups"')->assertDontSeeHtml('data-label="Email address"');
    }
}
