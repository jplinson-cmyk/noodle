<?php

namespace Tests\Feature\Personal;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Calendar\Entries;
use App\Livewire\Calendar\EventForm;
use App\Livewire\Calendar\Export;
use App\Livewire\Calendar\Imports;
use App\Livewire\Calendar\MonthCalendar;
use App\Models\Activity;
use App\Models\CalendarEvent;
use App\Models\CalendarSubscription;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use App\Personal\Ical;
use App\Personal\Subscriptions;
use GuzzleHttp\Handler\CurlFactory;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class CalendarEventsTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-03-10 08:00:00');
        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->student = User::factory()->enrolledIn($this->course)->create(['timezone' => 'Australia/Sydney']);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(['timezone' => 'Australia/Sydney']);
    }

    /** @return list<string> */
    private function seenBy(User $user): array
    {
        return Entries::between($user->fresh(), now()->subMonth(), now()->addMonths(3))->pluck('title')->all();
    }

    public function test_an_event_is_kept_in_utc_and_repeats_at_the_same_local_time(): void
    {
        Livewire::actingAs($this->student)->test(EventForm::class)
            ->dispatch('new-event', date: '2026-03-30')
            ->set('title', 'Reef dive')->set('starts_at', '2026-03-30T09:00')
            ->set('duration', 'minutes')->set('minutes', '90')
            ->set('repeat', true)->set('weeks', '2')
            ->call('save')->assertHasNoErrors()->assertDispatched('calendar-changed');

        // Sydney goes from UTC+11 to UTC+10 on 5 April 2026.
        $this->assertSame(['2026-03-29 22:00', '2026-04-05 23:00'], CalendarEvent::orderBy('starts_at')->get()->map(fn ($event) => $event->starts_at->format('Y-m-d H:i'))->all());
        $this->assertSame('2026-03-29 23:30', CalendarEvent::orderBy('starts_at')->first()->ends_at->format('Y-m-d H:i'));
    }

    public function test_only_staff_add_course_events_and_only_site_staff_add_site_events(): void
    {
        $save = fn (User $user, string $type, ?Course $course = null) => Livewire::actingAs($user)->test(EventForm::class)
            ->set('title', 'Notice')->set('starts_at', '2026-03-12T09:00')->set('type', $type)->set('course_id', (string) $course?->id)->call('save');

        $save($this->student, 'course', $this->course)->assertForbidden();
        $save($this->student, 'site')->assertForbidden();
        $save($this->teacher, 'site')->assertForbidden();
        $save($this->teacher, 'course', Course::factory()->create())->assertNotFound();
        $save($this->teacher, 'course')->assertHasErrors('course_id');
        $this->assertDatabaseCount('calendar_events', 0);

        $save($this->teacher, 'course', $this->course)->assertHasNoErrors();
        $save(User::factory()->manager()->create(), 'site')->assertHasNoErrors();
        $this->assertSame(['course', 'site'], CalendarEvent::orderBy('id')->pluck('type')->all());
    }

    public function test_people_see_their_own_course_and_site_events_only(): void
    {
        $event = fn (string $title, array $state) => CalendarEvent::factory()->create(['title' => $title, 'starts_at' => now()->addDay()] + $state);
        $event('Mine', ['user_id' => $this->student->id, 'type' => 'user']);
        $event('Theirs', ['user_id' => $this->teacher->id, 'type' => 'user']);
        $event('Course', ['user_id' => $this->teacher->id, 'type' => 'course', 'course_id' => $this->course->id]);
        $event('Site', ['user_id' => $this->teacher->id, 'type' => 'site']);
        $event('Other course', ['user_id' => $this->teacher->id, 'type' => 'course', 'course_id' => Course::factory()->create()->id]);

        $this->assertEqualsCanonicalizing(['Mine', 'Course', 'Site'], $this->seenBy($this->student));

        $this->course->update(['is_published' => false]);
        $this->assertEqualsCanonicalizing(['Mine', 'Site'], $this->seenBy($this->student));
        $this->assertEqualsCanonicalizing(['Theirs', 'Course', 'Site'], $this->seenBy($this->teacher));

        $this->course->update(['is_published' => true]);
        Enrolment::where('user_id', $this->student->id)->update(['status' => 'suspended']);
        $this->assertEqualsCanonicalizing(['Mine', 'Site'], $this->seenBy($this->student));
    }

    public function test_a_group_event_is_for_its_members_and_for_staff_who_see_the_group(): void
    {
        [$red, $blue] = [Group::factory()->for($this->course)->create(['name' => 'Red']), Group::factory()->for($this->course)->create(['name' => 'Blue'])];
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $mate = User::factory()->enrolledIn($this->course)->create();
        Groups::add($red, [$this->student->id, $assistant->id]);
        Groups::add($blue, [$mate->id]);
        $save = fn (User $user, Group $group) => Livewire::actingAs($user->fresh())->test(EventForm::class)
            ->set('title', "{$group->name} meets")->set('starts_at', '2026-03-12T09:00')->set('type', 'group')->set('group_id', (string) $group->id)->call('save');

        $save($this->student, $red)->assertForbidden();
        $save($this->teacher, Group::factory()->create())->assertNotFound();
        $save($this->teacher, $red)->assertHasNoErrors();
        $save($assistant, $blue)->assertHasNoErrors();
        $this->assertSame([$this->course->id, $red->id], [CalendarEvent::first()->course_id, CalendarEvent::first()->group_id]);

        $this->assertSame(['Red meets'], $this->seenBy($this->student));
        $this->assertSame(['Blue meets'], $this->seenBy($mate));
        $this->assertCount(2, $this->seenBy($this->teacher));
        $this->assertCount(2, $this->seenBy($assistant));
        $export = fn (string $events) => Livewire::actingAs($this->student->fresh())->test(Export::class)->set('events', $events)->call('getUrl')->get('url');
        $this->get($export('groups'))->assertSee('SUMMARY:Red: Red meets');
        $this->get($export('courses'))->assertDontSee('Red meets');
        Livewire::actingAs($this->student->fresh())->test(MonthCalendar::class)->assertSee('Red meets')->call('switchType', 'group')->assertDontSee('Red meets');

        // With separate groups an assistant works only with their own.
        $this->course->update(['group_mode' => 'separate']);
        $this->assertSame(['Red meets'], $this->seenBy($assistant));
        $save($assistant, $blue)->assertForbidden();
        Livewire::actingAs($assistant->fresh())->test(EventForm::class)->dispatch('edit-event', id: CalendarEvent::firstWhere('group_id', $blue->id)->id)->assertForbidden();

        // Its events go with the group, and nobody sees one after leaving the course.
        $this->assertTrue(Groups::delete($blue));
        $this->assertSame(['Red meets'], CalendarEvent::pluck('title')->all());
        Enrolment::where('user_id', $this->student->id)->update(['status' => 'suspended']);
        $this->assertSame([], $this->seenBy($this->student));
    }

    public function test_an_event_of_someone_else_cannot_be_opened_changed_or_deleted(): void
    {
        $theirs = CalendarEvent::factory()->create(['user_id' => $this->teacher->id]);
        $course = CalendarEvent::factory()->create(['user_id' => $this->teacher->id, 'type' => 'course', 'course_id' => $this->course->id]);
        $form = fn () => Livewire::actingAs($this->student)->test(EventForm::class);

        $form()->dispatch('edit-event', id: $theirs->id)->assertNotFound();
        $form()->dispatch('delete-event', id: $theirs->id)->assertNotFound();
        $form()->dispatch('edit-event', id: $course->id)->assertForbidden();
        $this->assertDatabaseCount('calendar_events', 2);
    }

    public function test_one_or_all_of_a_repeated_event_can_be_changed_and_deleted(): void
    {
        Livewire::actingAs($this->student)->test(EventForm::class)
            ->set('title', 'Swim')->set('starts_at', '2026-03-12T09:00')->set('repeat', true)->set('weeks', '3')->call('save');
        [$first, $second, $third] = CalendarEvent::orderBy('starts_at')->get();

        $form = fn () => Livewire::test(EventForm::class);
        $form()->dispatch('edit-event', id: $second->id)->set('title', 'Only this')->call('save')->assertHasNoErrors();
        $this->assertSame(['Swim', 'Only this', 'Swim'], CalendarEvent::orderBy('starts_at')->pluck('title')->all());

        $form()->dispatch('edit-event', id: $first->id)->set('title', 'All')->set('starts_at', '2026-03-12T10:30')->set('whole_series', true)->call('save');
        $this->assertSame(['All', 'All', 'All'], CalendarEvent::orderBy('starts_at')->pluck('title')->all());
        $this->assertSame('2026-03-25 23:30', $third->fresh()->starts_at->format('Y-m-d H:i'));

        $form()->dispatch('delete-event', id: $third->id)->call('delete');
        $this->assertDatabaseCount('calendar_events', 2);
        $form()->dispatch('delete-event', id: $first->id)->set('whole_series', true)->call('delete');
        $this->assertDatabaseCount('calendar_events', 0);
    }

    public function test_the_calendar_shows_day_and_upcoming_views_and_hides_kinds(): void
    {
        CalendarEvent::factory()->create(['title' => 'Reef dive', 'user_id' => $this->student->id, 'starts_at' => '2026-03-12 01:00:00']);
        Activity::factory()->for($this->course)->assignment()->create(['title' => 'Kelp essay', 'due_at' => '2026-03-13 01:00:00']);
        $page = fn (array $query = []) => Livewire::actingAs($this->student->fresh())->withQueryParams($query)->test(MonthCalendar::class);

        $page()->assertSee('Reef dive')->assertSee('Kelp essay');
        $page(['view' => 'day', 'day' => '2026-03-12'])->assertSee('Reef dive')->assertDontSee('Kelp essay');
        $page(['view' => 'day', 'day' => 'nonsense'])->assertDontSee('Reef dive');
        $page(['view' => 'upcoming'])->assertSeeInOrder(['Reef dive', 'Kelp essay']);

        $page()->call('switchType', 'course')->assertSee('Reef dive')->assertDontSee('Kelp essay');
        $page()->assertDontSee('Kelp essay'); // remembered
    }

    public function test_the_feed_needs_the_secret_and_shows_only_that_person(): void
    {
        CalendarEvent::factory()->create(['title' => "Reef; dive,\nnow", 'user_id' => $this->student->id, 'starts_at' => '2026-03-12 01:00:00']);
        CalendarEvent::factory()->create(['title' => 'Private meeting', 'user_id' => $this->teacher->id, 'starts_at' => '2026-03-12 01:00:00']);

        $page = Livewire::actingAs($this->student)->test(Export::class)->call('getUrl')->assertHasNoErrors();
        $url = $page->get('url');
        $page->call('download')->assertFileDownloaded('calendar.ics');
        auth()->logout();

        $this->get($url)->assertOk()->assertHeader('Content-Type', 'text/calendar; charset=utf-8')
            ->assertSee('SUMMARY:Reef\; dive\,\nnow', false)->assertSee('DTSTART:20260312T010000Z')->assertDontSee('Private meeting');
        $this->get(route('calendar.feed', ['token' => str_repeat('x', 40), 'events' => 'all', 'period' => 'recent']))->assertNotFound();

        $this->actingAs($this->student->fresh());
        $page->call('newUrl');
        auth()->logout();
        $this->get($url)->assertNotFound();
        $this->get($page->get('url'))->assertOk();

        $this->student->fresh()->forceFill(['suspended_at' => now()])->save();
        $this->get($page->get('url'))->assertNotFound();
    }

    public function test_a_calendar_file_is_read_with_folded_lines_zones_repeats_and_broken_events(): void
    {
        $events = Ical::parse(implode("\r\n", [
            'BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Reef\, kelp', ' and sand', 'DTSTART;TZID=Europe/Paris:20260312T090000', 'DTEND;TZID=Europe/Paris:20260312T100000', 'END:VEVENT',
            'BEGIN:VEVENT', 'SUMMARY:Weekly', 'DTSTART:20260311T000000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'EXDATE:20260318T000000Z', 'END:VEVENT',
            'BEGIN:VEVENT', 'SUMMARY:All day', 'DTSTART;VALUE=DATE:20260320', 'END:VEVENT',
            'BEGIN:VEVENT', 'SUMMARY:Broken', 'DTSTART:tomorrow', 'END:VEVENT',
            'BEGIN:VEVENT', 'SUMMARY:For ever', 'DTSTART:20260101T000000Z', 'RRULE:FREQ=DAILY', 'END:VEVENT', 'END:VCALENDAR',
        ]), 'Australia/Sydney');
        $events = collect($events);

        $this->assertSame(['Reef, kelpand sand', '2026-03-12 08:00', '2026-03-12 09:00'], [$events[0]['title'], $events[0]['starts_at']->format('Y-m-d H:i'), $events[0]['ends_at']->format('Y-m-d H:i')]);
        $this->assertSame(['2026-03-11', '2026-03-25'], $events->where('title', 'Weekly')->map(fn ($event) => $event['starts_at']->toDateString())->values()->all());
        $this->assertSame('2026-03-19 13:00', $events->firstWhere('title', 'All day')['starts_at']->format('Y-m-d H:i'));
        $this->assertNull($events->firstWhere('title', 'Broken'));
        $this->assertLessThanOrEqual(200, $events->where('title', 'For ever')->count());
    }

    /** @param  list<string>  $expected  in the zone of the event */
    #[DataProvider('repeatRules')]
    public function test_a_repeat_rule_falls_on_the_days_it_names(string $start, string $rule, array $expected): void
    {
        $events = Ical::parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Class\nDTSTART;TZID=Europe/Paris:{$start}\nRRULE:{$rule}\nEND:VEVENT\nEND:VCALENDAR", 'Australia/Sydney');

        $this->assertSame($expected, array_map(fn (array $event) => $event['starts_at']->setTimezone('Europe/Paris')->format('m-d H:i'), $events));
    }

    /** @return array<string, array{string, string, list<string>}> */
    public static function repeatRules(): array
    {
        return [
            // Monday evening in Paris is already Tuesday in Sydney, and Paris changes its clocks on 29 March.
            'a timetable' => ['20260323T200000', 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4', ['03-23 20:00', '03-25 20:00', '03-30 20:00', '04-01 20:00']],
            'starting in the middle of a week' => ['20260325T090000', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20260410T000000Z', ['03-25 09:00', '04-06 09:00', '04-08 09:00']],
            'weekdays only' => ['20260319T090000', 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=3', ['03-19 09:00', '03-20 09:00', '03-23 09:00']],
            'days of the month' => ['20260315T090000', 'FREQ=MONTHLY;BYMONTHDAY=15,-1;COUNT=4', ['03-15 09:00', '03-31 09:00', '04-15 09:00', '04-30 09:00']],
            'second Tuesday and last Friday' => ['20260310T090000', 'FREQ=MONTHLY;BYDAY=2TU,-1FR;COUNT=4', ['03-10 09:00', '03-27 09:00', '04-14 09:00', '04-24 09:00']],
            'last weekday of the month' => ['20260331T090000', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3', ['03-31 09:00', '04-30 09:00', '05-29 09:00']],
            'a day some months do not have' => ['20260331T090000', 'FREQ=MONTHLY;COUNT=2', ['03-31 09:00', '05-31 09:00']],
            'a day that does not exist' => ['20260331T090000', 'FREQ=MONTHLY;BYDAY=XX', []],
            'every year' => ['20250401T090000', 'FREQ=YEARLY;COUNT=2', ['04-01 09:00', '04-01 09:00']],
        ];
    }

    public function test_what_we_export_can_be_imported_again(): void
    {
        $event = CalendarEvent::factory()->create(['title' => str_repeat('Größe, ', 20), 'description' => "One\nTwo; \\three", 'user_id' => $this->student->id, 'starts_at' => '2026-03-12 01:00:00', 'ends_at' => '2026-03-12 02:00:00']);
        [$read] = Ical::parse(Ical::write(Entries::between($this->student, now(), now()->addWeek())), 'UTC');

        $this->assertSame([trim($event->title), $event->description, true, true], [$read['title'], $read['description'], $event->starts_at->equalTo($read['starts_at']), $event->ends_at->equalTo($read['ends_at'])]);
    }

    public function test_a_calendar_can_be_imported_updated_and_removed_by_its_owner_only(): void
    {
        Storage::fake('local');
        Http::preventStrayRequests();
        $text = fn (string $title) => "BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:{$title}\nDTSTART:20260312T000000Z\nEND:VEVENT\nEND:VCALENDAR";
        Http::fakeSequence()->push($text('First'))->push($text('Second'));

        $page = Livewire::actingAs($this->student)->test(Imports::class)
            ->set('name', 'Work')->set('source', 'https://203.0.114.10/work.ics')->call('add')->assertHasNoErrors()->assertSee('Work');
        $this->assertSame(['First'], $this->seenBy($this->student));
        $this->assertSame([], $this->seenBy($this->teacher));

        $calendar = CalendarSubscription::sole();
        $this->travel(2)->days();
        Subscriptions::refreshDue();
        $this->assertSame(['Second'], $this->seenBy($this->student));

        // Imported events change only through their calendar.
        Livewire::test(EventForm::class)->dispatch('edit-event', id: CalendarEvent::sole()->id)->assertForbidden();
        Livewire::actingAs($this->teacher)->test(Imports::class)->call('remove', $calendar->id)->assertNotFound();

        Livewire::actingAs($this->student)->test(Imports::class)
            ->set('from', 'file')->set('name', 'File')->set('file', UploadedFile::fake()->createWithContent('my.ics', $text('From file')))->call('add')->assertHasNoErrors()
            ->set('from', 'file')->set('name', 'Bad')->set('file', UploadedFile::fake()->createWithContent('my.ics', 'hello'))->call('add')->assertHasErrors('source')
            ->set('from', 'file')->set('name', 'Course')->set('type', 'course')->set('course_id', (string) $this->course->id)->call('add')->assertForbidden();

        Livewire::test(Imports::class)->call('remove', $calendar->id);
        $this->assertSame(['From file'], $this->seenBy($this->student));
    }

    public function test_the_web_client_accepts_the_options_of_a_calendar_import(): void
    {
        // Http::fake() alone never hands the options to the real client, which refuses some of them.
        Http::fake(function (Request $request, array $options) {
            (new CurlFactory(1))->create($request->toPsrRequest(), $options);

            return Http::response("BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Real\nDTSTART:20260312T000000Z\nEND:VEVENT\nEND:VCALENDAR");
        });

        Livewire::actingAs($this->student)->test(Imports::class)
            ->set('name', 'Work')->set('source', 'https://203.0.114.10/work.ics')->call('add')->assertHasNoErrors();
        $this->assertSame(['Real'], $this->seenBy($this->student));
    }

    #[DataProvider('unsafeAddresses')]
    public function test_the_server_never_reads_its_own_network(string $address): void
    {
        Http::fake();

        Livewire::actingAs($this->student)->test(Imports::class)
            ->set('name', 'Trick')->set('source', $address)->call('add')->assertHasErrors('source');

        Http::assertNothingSent();
        $this->assertDatabaseCount('calendar_subscriptions', 0);
    }

    /** @return array<string, array{string}> */
    public static function unsafeAddresses(): array
    {
        return [
            'this machine' => ['http://127.0.0.1/x.ics'],
            'its name' => ['http://localhost/x.ics'],
            'private network' => ['https://192.168.1.1/x.ics'],
            'cloud secrets' => ['http://169.254.169.254/latest/meta-data'],
            'new style address' => ['http://[::1]/x.ics'],
            'number address' => ['http://2130706433/x.ics'],
            'another port' => ['https://203.0.114.10:6379/x.ics'],
            'a file' => ['file:///etc/passwd'],
            'name and password' => ['https://a:b@203.0.114.10/x.ics'],
        ];
    }
}
