<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Appointments\AppointmentsType;
use Addons\Appointments\Bookings;
use Addons\Appointments\Livewire\BookingList;
use Addons\Appointments\Livewire\Times;
use Addons\Appointments\Livewire\Upcoming;
use Addons\Appointments\Livewire\View;
use Addons\Appointments\Models\Book;
use Addons\Appointments\Models\Booking;
use Addons\Appointments\Models\Slot;
use Addons\Appointments\Notice;
use Addons\Appointments\Reminders;
use Addons\Appointments\Slots;
use App\Accounts\ExportPersonalData;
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
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\People\Accounts;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\AddonTestCase;

class AppointmentsTest extends AddonTestCase
{
    protected string $addon = 'appointments';

    private Course $course;

    private Section $section;

    private User $teacher;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2027-03-01 08:00:00'); // a Monday, in UTC
        Notification::fake();
        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->section = Section::factory()->for($this->course)->create();
        $this->teacher = $this->person('teacher');
        $this->student = $this->person('student');
    }

    private function person(string $role, ?Course $course = null, array $values = []): User
    {
        return $role === 'admin' ? User::factory()->admin()->create($values)
            : User::factory()->enrolledIn($course ?? $this->course, CourseRole::from($role))->create(['timezone' => 'UTC', ...$values]);
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $values
     */
    private function activity(array $settings = [], array $values = []): Activity
    {
        $activity = Activity::factory()->for($this->section)->create(['type' => 'appointments', 'title' => 'Oral exam', 'completion_rule' => 'submitted', ...$values]);
        Book::create(['activity_id' => $activity->id, ...$settings]);

        return $activity->fresh();
    }

    /** @param  array<string, mixed>  $values */
    private function slot(Activity $activity, string $start = '2027-03-03 10:00:00', array $values = []): Slot
    {
        return Slot::create(['activity_id' => $activity->id, 'host_id' => $this->teacher->id, 'starts_at' => $start, 'minutes' => 20, ...$values])->fresh();
    }

    private function booked(Slot $slot, User $user, array $values = []): Booking
    {
        return Booking::create(['appointments_slot_id' => $slot->id, 'user_id' => $user->id, ...$values]);
    }

    private function open(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as)->test(View::class, ['activity' => $activity]);
    }

    private function times(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as)->test(Times::class, ['activity' => $activity]);
    }

    private function bookings(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as)->test(BookingList::class, ['activity' => $activity]);
    }

    private function isDone(Activity $activity, User $student): bool
    {
        return $activity->completions()->whereBelongsTo($student)->exists();
    }

    /** @return list<string> the starts of all times of the activity */
    private function starts(Activity $activity): array
    {
        return Slot::where('activity_id', $activity->id)->orderBy('starts_at')->get()->map(fn (Slot $slot) => $slot->starts_at->format('Y-m-d H:i'))->all();
    }

    private function assertTold(User $user, string $kind, int $times = 1): void
    {
        $this->assertCount($times, Notification::sent($user, Notice::class, fn (Notice $notice) => $notice->kind === $kind), $kind);
    }

    /** @return array{Course, array<string, mixed>} the course that comes back from a backup */
    private function thereAndBack(bool $people): array
    {
        $path = sys_get_temp_dir().'/appointments-'.Str::random(8).'.zip';
        Writer::write($this->course, $path, $people, files: false);
        $archive = Archive::open($path);

        try {
            return Restorer::restore($archive, $this->person('admin'), ['title' => 'Copy', 'code' => Str::random(8), 'category_id' => Category::factory()->create()->id], $people);
        } finally {
            $archive->close();
            File::delete($path);
        }
    }

    public function test_the_tables_come_and_go(): void
    {
        $tables = fn () => array_values(array_filter(Schema::getTableListing(schemaQualified: false), fn (string $table) => str_starts_with($table, 'appointments')));
        $this->assertEqualsCanonicalizing(['appointments_books', 'appointments_slots', 'appointments_bookings'], $tables());

        app('migrator')->reset([$this->folder().'/migrations']);
        $this->assertSame([], $tables());
    }

    public function test_who_may_open_which_page(): void
    {
        $activity = $this->activity();
        $this->booked($this->slot($activity), $this->student);
        $page = route('activities.show', $activity);
        $list = route('appointments.list', $activity);
        $elsewhere = $this->person('student', Course::factory()->create());

        foreach ([$page, $list] as $address) {
            $this->get($address)->assertRedirect(route('login'));
            $this->assertContains($this->actingAs($elsewhere)->get($address)->status(), [403, 404]);
            auth()->logout();
        }

        $this->actingAs($this->student)->get($page)->assertOk()->assertSee('Your appointments')->assertDontSee('Add times');
        $this->get($list)->assertForbidden();

        foreach (['teacher', 'assistant', 'admin'] as $role) {
            $this->actingAs($this->person($role))->get($page)->assertOk()->assertSee('Add times')->assertDontSee('Your appointments');
            $this->get($list)->assertOk()->{$role === 'assistant' ? 'assertDontSee' : 'assertSee'}($this->student->name);
        }

        $this->get(route('appointments.list', Activity::factory()->for($this->section)->page()->create()))->assertNotFound();
        $activity->update(['is_visible' => false]);
        $this->actingAs($this->student)->get($page)->assertNotFound();
        $this->get($list)->assertNotFound();
    }

    public function test_every_action_asks_who_you_are(): void
    {
        $activity = $this->activity(['cancel_hours' => 0]);
        $slot = $this->slot($activity, values: ['places' => 3]);
        $booking = $this->booked($slot, $this->student);
        $elsewhere = $this->person('student', Course::factory()->create());

        // Booking is for students of this course.
        foreach ([$this->teacher, $this->person('assistant'), $this->person('admin')] as $staff) {
            $this->open($activity, $staff)->call('choose', $slot->id)->assertForbidden();
            $this->open($activity, $staff)->call('book')->assertForbidden();
            $this->open($activity, $staff)->call('cancel', $booking->id)->assertForbidden();
        }

        $this->open($activity, $elsewhere)->assertNotFound();
        $this->times($activity, $elsewhere)->assertNotFound();
        $this->bookings($activity, $elsewhere)->assertNotFound();

        // Somebody else's booking, and a time of another activity.
        $other = $this->person('student');
        $this->open($activity, $other)->call('cancel', $booking->id)->assertNotFound();
        $this->open($activity, $other)->call('choose', $this->slot($this->activity())->id)->assertSet('chosen', null);
        $this->open($activity, $other)->call('book')->assertNotFound(); // nothing was chosen

        // The pages of staff are not for students, also when they had one open before.
        $this->times($activity, $this->student)->assertForbidden();
        $this->bookings($activity, $this->student)->assertForbidden();
        [$times, $list] = [$this->times($activity, $this->teacher), $this->bookings($activity, $this->teacher)];
        Livewire::actingAs($other);

        foreach ([['add'], ['edit', $slot->id], ['save'], ['delete', $slot->id]] as $call) {
            (clone $times)->call(...$call)->assertForbidden();
        }

        foreach ([['mark', $booking->id, '1'], ['remove', $booking->id], ['downloadTable', 'csv']] as $call) {
            (clone $list)->call(...$call)->assertForbidden();
        }

        $this->assertSame([2, 1], [Slot::count(), Booking::count()]);
    }

    public function test_from_the_form_to_the_list(): void
    {
        Livewire::actingAs($this->teacher)->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'appointments'])
            ->assertSee('Times one student can book')->assertSee('Book a time')
            ->set('title', 'Oral exam')->set('completion_rule', 'submitted')
            ->set('settings.max_bookings', 0)->set('settings.cancel_hours', 721)->call('save')->assertHasErrors(['settings.max_bookings', 'settings.cancel_hours'])
            ->set('settings.max_bookings', 2)->set('settings.cancel_hours', 48)->set('settings.shows_names', true)->call('save')->assertHasNoErrors();
        $activity = Activity::where('type', 'appointments')->sole();
        $this->assertSame(['max_bookings' => 2, 'cancel_hours' => 48, 'shows_names' => true], app(AppointmentsType::class)->load($activity));
        Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $activity])->assertSet('settings.cancel_hours', 48)->call('save')->assertHasNoErrors();

        $this->times($activity, $this->teacher)->assertSee('No times from today on')
            ->call('add')->set('startsAt', '2027-03-05T09:00')->set('minutes', '30')->set('row', true)->set('until', '10:30')
            ->set('place', ' Room 12 ')->set('note', 'Bring your notebook')->call('save')->assertHasNoErrors()
            ->assertSee('Friday, 5 March')->assertSee('09:00 – 09:30')->assertSee('Room 12');
        $this->assertSame(['2027-03-05 09:00', '2027-03-05 09:30', '2027-03-05 10:00'], $this->starts($activity));
        $slot = Slot::orderBy('starts_at')->first();
        $this->assertSame([$this->teacher->id, 'Room 12', 'Bring your notebook'], [$slot->host_id, $slot->place, $slot->note]);

        $this->open($activity, $this->student)->assertSee('You have no appointment coming up.')->assertSee('3 free times')->assertSee('Room 12')
            ->call('choose', $slot->id)->assertSee('You can cancel until 3 Mar 2027, 09:00')
            ->set('note', str_repeat('x', 501))->call('book')->assertHasErrors('note')
            ->set('note', 'About chapter 3')->call('book')->assertHasNoErrors()
            ->assertSee('Your note: About chapter 3')->assertSee('2 free times')->assertSee('You can still book 1 time here.');
        $this->assertTrue($this->isDone($activity, $this->student));

        // On the day itself staff say who was there.
        $this->travelTo('2027-03-05 09:05:00');
        $booking = Booking::sole();
        $list = $this->bookings($activity, $this->teacher)->assertSee($this->student->name)->assertSee('About chapter 3')
            ->call('mark', $booking->id, '1');
        $this->assertTrue($booking->fresh()->attended);
        $list->call('mark', $booking->id, '0');
        $this->assertFalse($booking->fresh()->attended);
        $file = base64_decode($list->call('downloadTable', 'csv')->effects['download']['content']);
        $this->assertStringContainsString('Time,Minutes,With,Where,Student,"Email address",Note,"Was here"', $file);
        $this->assertStringContainsString("{$this->student->email},\"About chapter 3\",\"Did not come\"", $file);
        $this->assertSame(1, AuditEvent::where('name', 'appointments.bookings.downloaded')->count());
        $list->call('mark', $booking->id, '');
        $this->assertNull($booking->fresh()->attended);
        (clone $list)->call('mark', $booking->id, 'yes')->assertStatus(422);
        (clone $list)->call('downloadTable', 'json')->assertStatus(422);

        $this->travelTo('2027-03-06 09:00:00');
        $this->bookings($activity, $this->teacher)->assertSee('No bookings from today on')->set('earlier', true)->assertSee($this->student->name);
        $this->open($activity, $this->student)->assertSee('1 earlier appointment');
    }

    public function test_a_teacher_trying_out_the_student_role_books_nothing(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity);
        session(["role_switch.{$this->course->id}" => 'student']);

        $page = $this->open($activity, $this->teacher)->assertSee('Free times')->assertDontSeeHtml('wire:click="choose(');
        (clone $page)->call('choose', $slot->id)->assertStatus(403);
        (clone $page)->call('book')->assertStatus(403);
        $this->assertSame(0, Booking::count());
    }

    public function test_ids_from_the_browser_stay_inside_their_own_activity(): void
    {
        $activity = $this->activity(['max_bookings' => 9]);
        $other = $this->activity();
        $mine = $this->booked($this->slot($activity, values: ['places' => 5]), $this->student);
        $foreign = $this->slot($other, '2027-03-04 10:00:00');
        $foreignBooking = $this->booked($foreign, $this->person('student'));
        $assistant = $this->person('assistant');

        // Staff of the course cannot reach into another activity with an id of its slot or booking.
        $times = $this->times($activity, $this->teacher);
        $list = $this->bookings($activity, $this->teacher);
        foreach ([['edit', $foreign->id], ['delete', $foreign->id]] as $call) {
            (clone $times)->call(...$call)->assertNotFound();
        }
        foreach ([['mark', $foreignBooking->id, '1'], ['remove', $foreignBooking->id]] as $call) {
            (clone $list)->call(...$call)->assertNotFound();
        }
        $this->open($activity, $this->student)->call('choose', $foreign->id)->assertSet('chosen', null);
        $this->open($activity, $this->student)->call('cancel', $foreignBooking->id)->assertNotFound();

        // Staff of another course know nothing of it.
        $away = Course::factory()->create();
        foreach (['teacher', 'assistant'] as $role) {
            $stranger = $this->person($role, $away);
            $this->times($activity, $stranger)->assertNotFound();
            $this->bookings($activity, $stranger)->assertNotFound();
            $this->actingAs($stranger)->get(route('appointments.list', $activity))->assertNotFound();
        }

        // An assistant has no times, so no id of a time of the teacher gets through.
        $assistantTimes = $this->times($activity, $assistant);
        (clone $assistantTimes)->call('edit', $mine->appointments_slot_id)->assertNotFound();
        (clone $assistantTimes)->call('delete', $mine->appointments_slot_id)->assertNotFound();
        $this->bookings($activity, $assistant)->call('remove', $mine->id)->assertNotFound();

        $this->assertSame([2, 2], [Slot::count(), Booking::count()]);
    }

    /** The five names of a time are counted for each time, not for all times together. */
    public function test_staff_see_the_first_names_of_each_time(): void
    {
        $activity = $this->activity();
        [$crowded, $small] = [$this->slot($activity, values: ['places' => 9]), $this->slot($activity, '2027-03-04 10:00:00', ['places' => 9])];
        $names = collect(range(1, 7))->map(fn () => $this->person('student', values: ['name' => 'Crowd '.Str::random(6)]));
        $names->each(fn (User $student) => $this->booked($crowded, $student));

        $page = $this->times($activity, $this->teacher)->assertSee('and 2 more');
        $names->take(5)->each(fn (User $student) => $page->assertSee($student->name));
        $this->booked($small, $this->person('student', values: ['name' => 'Lonely Learner']));
        $this->times($activity, $this->teacher)->assertSee('Lonely Learner');
    }

    public function test_the_last_place_goes_to_one_student(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity);
        $other = $this->person('student');
        $first = $this->open($activity, $this->student)->call('choose', $slot->id);
        $second = $this->open($activity, $other)->call('choose', $slot->id);

        Livewire::actingAs($this->student);
        $first->call('book')->assertHasNoErrors();
        Livewire::actingAs($other);
        $second->call('book')->assertHasErrors('time')->assertSee('Somebody else was faster');
        $second->call('choose', $slot->id)->assertDispatched('toast-show');

        $this->assertSame([$this->student->id], Booking::pluck('user_id')->all());
        $this->assertFalse($this->isDone($activity, $other));
        $this->open($activity, $other)->assertSee('No free times at the moment');
    }

    public function test_a_student_does_not_book_more_than_allowed(): void
    {
        $activity = $this->activity(['max_bookings' => 2]);
        $slots = array_map(fn (int $hour) => $this->slot($activity, "2027-03-03 {$hour}:00:00"), [10, 11, 12]);
        // Another activity has its own limit.
        $this->booked($this->slot($this->activity()), $this->student);

        // Three windows, each opened before anything was booked.
        $windows = array_map(fn (Slot $slot) => $this->open($activity, $this->student)->call('choose', $slot->id), $slots);
        $windows[0]->call('book')->assertHasNoErrors();
        $windows[1]->call('book')->assertHasNoErrors()->assertSee('You have booked as many times as you can here.')->assertDontSeeHtml('wire:click="choose(');
        $windows[2]->call('book')->assertHasErrors('time')->assertSee('You can book 2 times here');
        $this->assertSame(2, Bookings::in($activity)->count());

        // The same time from two windows is one booking.
        $activity = $this->activity();
        $slot = $this->slot($activity, values: ['places' => 5]);
        [$phone, $laptop] = [$this->open($activity, $this->student)->call('choose', $slot->id), $this->open($activity, $this->student)->call('choose', $slot->id)];
        $phone->call('book')->assertHasNoErrors();
        $laptop->call('book')->assertHasNoErrors();
        $this->assertSame(1, Bookings::in($activity)->count());
    }

    public function test_cancelling_in_time_and_too_late(): void
    {
        $activity = $this->activity(['max_bookings' => 2, 'cancel_hours' => 24]);
        [$soon, $later] = [$this->booked($this->slot($activity, '2027-03-02 08:00:00'), $this->student), $this->booked($this->slot($activity, '2027-03-02 08:01:00'), $this->student)];
        Bookings::book($activity, $later->appointments_slot_id, $later->slot->starts_at, $this->student, null); // it is there already, so only the completion is new
        $this->assertTrue($this->isDone($activity, $this->student));

        $page = $this->open($activity, $this->student)->assertSee('It is too late to cancel this yourself.')->assertSee('You can cancel until 1 Mar 2027, 08:01');
        $page->call('cancel', $soon->id);
        $this->assertSame(2, Booking::count());

        $page->call('cancel', $later->id)->assertSee('1 free time');
        $this->assertSame([$soon->id], Booking::pluck('id')->all());
        $this->assertTrue($this->isDone($activity, $this->student)); // one is left

        Book::where('activity_id', $activity->id)->update(['cancel_hours' => 0]);
        $page->call('cancel', $soon->id);
        $this->assertSame(0, Booking::count());
        $this->assertFalse($this->isDone($activity, $this->student));

        // Done by looking at it stays done.
        $activity = $this->activity(values: ['completion_rule' => 'viewed']);
        $activity->completions()->create(['user_id' => $this->student->id, 'completed_at' => now()]);
        $this->open($activity, $this->student)->call('cancel', $this->booked($this->slot($activity), $this->student)->id);
        $this->assertTrue($this->isDone($activity, $this->student));
        Notification::assertNothingSent();
    }

    public function test_a_time_that_is_over_moved_or_gone_cannot_be_booked(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity);
        $page = $this->open($activity, $this->student)->call('choose', $slot->id);

        $slot->update(['starts_at' => '2027-03-04 10:00:00']);
        $page->call('book')->assertHasErrors('time')->assertSee('This time was moved a moment ago.');

        $page->call('choose', $slot->id);
        $this->travelTo('2027-03-04 10:00:01');
        $page->call('book')->assertHasErrors('time')->assertSee('This time has already started.');
        $this->open($activity, $this->student)->assertSee('No free times at the moment')->call('choose', $slot->id)->assertSet('chosen', null);

        $slot = $this->slot($activity, '2027-03-05 10:00:00');
        $page->call('choose', $slot->id);
        $slot->delete();
        $page->call('book')->assertHasErrors('time')->assertSee('This time was cancelled a moment ago.');
        $this->assertSame(0, Booking::count());
    }

    public function test_nobody_books_or_cancels_after_closing_or_in_a_course_that_ended(): void
    {
        $activity = $this->activity(['max_bookings' => 5, 'cancel_hours' => 0]);
        $booking = $this->booked($this->slot($activity), $this->student);
        $slot = $this->slot($activity, '2027-03-04 10:00:00');
        $page = $this->open($activity, $this->student)->call('choose', $slot->id);

        $activity->update(['closes_at' => now()->subMinute()]);
        (clone $page)->call('book')->assertForbidden();
        (clone $page)->call('cancel', $booking->id)->assertForbidden();
        $this->open($activity->fresh(), $this->student)->assertSee('You cannot book or cancel a time now.')->assertSee('Wednesday, 3 March')->assertDontSee('Thursday, 4 March')->assertDontSee('Remove my booking');

        $activity->update(['closes_at' => null]);
        $this->course->update(['ends_at' => now()->subMinute()]);
        $this->open($activity->fresh(), $this->student)->assertSee('You cannot book or cancel a time now.')->call('choose', $slot->id)->assertForbidden();
        $this->assertSame(1, Booking::count());
    }

    public function test_a_row_of_times(): void
    {
        $activity = $this->activity();
        $berlin = $this->person('teacher', values: ['timezone' => 'Europe/Berlin']);
        $form = $this->times($activity, $berlin);
        $fill = fn (string $start, string $until, string $minutes, string $pause) => $form->call('add')->set('row', true)
            ->set('startsAt', $start)->set('until', $until)->set('minutes', $minutes)->set('pause', $pause)->call('save');

        // With a pause, and nothing that would end too late.
        $fill('2027-03-10T09:00', '10:09', '20', '5')->assertHasNoErrors();
        $this->assertSame(['2027-03-10 08:00', '2027-03-10 08:25'], $this->starts($activity));
        Slot::query()->delete();

        // On this night the clock goes from two to three, so from one to five are three hours.
        $fill('2027-03-28T01:00', '05:00', '60', '0')->assertHasNoErrors();
        $this->assertSame(['2027-03-28 00:00', '2027-03-28 01:00', '2027-03-28 02:00'], $this->starts($activity));
        $form->assertSee('01:00 – 03:00')->assertSee('03:00 – 04:00')->assertSee('04:00 – 05:00');
        Slot::query()->delete();

        // On this one it goes back from three to two: five hours, and one time that says 02:00 twice.
        $fill('2027-10-31T01:00', '05:00', '60', '0')->assertHasNoErrors();
        $this->assertCount(5, $this->starts($activity));
        Slot::query()->delete();

        $fill('2027-03-10T09:00', '09:10', '20', '0')->assertHasErrors('until');
        $fill('2027-03-10T09:00', '08:00', '20', '0')->assertHasErrors('until');
        $fill('2027-03-10T09:00', '', '20', '')->assertHasErrors(['until', 'pause']);
        $fill('2027-03-10T00:00', '08:25', '5', '0')->assertHasErrors('until')->assertSee('more than 100 times'); // 101
        $fill('2027-03-01T08:59', '10:00', '20', '0')->assertHasErrors('startsAt'); // a minute ago in Berlin
        $this->assertSame(0, Slot::count());
        $fill('2027-03-10T00:00', '08:20', '5', '0')->assertHasNoErrors();
        $this->assertSame(100, Slot::count());
        $form->assertSee('00:00 – 00:05')->assertDontSee('08:15 – 08:20')->call('gotoPage', 2, 'offered')->assertSee('08:15 – 08:20');
    }

    public function test_the_form_refuses_what_is_wrong(): void
    {
        $activity = $this->activity();
        $form = $this->times($activity, $this->teacher)->call('add');

        $form->set('startsAt', 'soon')->set('minutes', '4')->set('places', '201')->set('place', str_repeat('x', 301))->set('note', str_repeat('x', 501))->set('host', (string) $this->student->id)
            ->call('save')->assertHasErrors(['startsAt', 'minutes', 'places', 'place', 'note', 'host']);
        $form->set('startsAt', '')->set('minutes', '')->set('places', '')->call('save')->assertHasErrors(['startsAt', 'minutes', 'places']);
        $this->assertSame(0, Slot::count());
    }

    public function test_moving_a_time_tells_people_once(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity, values: ['places' => 3, 'place' => 'Room 1']);
        [$second, $gone] = [$this->person('student'), $this->person('student')];
        [$one] = [$this->booked($slot, $this->student, ['reminded_at' => now()]), $this->booked($slot, $second), $this->booked($slot, $gone)];
        $gone->enrolments()->update(['ended_at' => now()]);
        $form = $this->times($activity, $this->teacher);

        // More places or another note is nothing to write about.
        $form->call('edit', $slot->id)->assertSet('startsAt', '2027-03-03T10:00')->assertSee('gets a message')->set('places', '4')->set('note', 'Second floor')->call('save')->assertHasNoErrors();
        Notification::assertNothingSent();
        $this->assertNotNull($one->fresh()->reminded_at);

        $form->call('edit', $slot->id)->set('startsAt', '2027-03-04T11:00')->set('place', 'Room 2')->call('save')->assertHasNoErrors();
        $this->assertTold($this->student, 'moved');
        $this->assertTold($second, 'moved');
        Notification::assertCount(2);
        Notification::assertNothingSentTo($gone);
        $this->assertNull($one->fresh()->reminded_at);

        $form->call('edit', $slot->id)->set('place', 'Room 3')->call('save')->assertHasNoErrors();
        $this->assertTold($this->student, 'changed');

        $form->call('edit', $slot->id)->set('places', '2')->call('save')->assertHasErrors('places')->assertSee('3 people have booked this time');
        $this->assertSame(['2027-03-04 11:00'], $this->starts($activity));
        $this->assertSame(3, Booking::count());
    }

    public function test_deleting_a_time_tells_people_and_undoes_their_completion(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity);
        $keep = $this->slot($activity, '2027-03-05 10:00:00');
        Bookings::book($activity, $slot->id, $slot->starts_at, $this->student, null);
        $this->assertTrue($this->isDone($activity, $this->student));

        $this->times($activity, $this->teacher)->assertSee($this->student->name)->call('delete', $slot->id)->assertDontSee($this->student->name);
        $this->assertTold($this->student, 'cancelled');
        $this->assertSame([[$keep->id], 0], [Slot::pluck('id')->all(), Booking::count()]);
        $this->assertFalse($this->isDone($activity, $this->student));

        // What has started stays as it is.
        $booking = $this->booked($keep, $this->student);
        $page = $this->times($activity, $this->teacher)->call('edit', $keep->id);
        $this->travelTo('2027-03-05 10:01:00');
        $page->set('startsAt', '2027-03-09T10:00')->call('save')->assertHasErrors('time');
        $page->call('delete', $keep->id)->assertHasErrors('time');
        $this->bookings($activity, $this->teacher)->call('remove', $booking->id)->assertHasErrors('time');
        $this->assertSame([['2027-03-05 10:00'], 1], [$this->starts($activity), Booking::count()]);
    }

    public function test_staff_take_one_person_off_a_time(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity, '2027-03-01 09:00:00', ['places' => 2]); // too late for the student
        Bookings::book($activity, $slot->id, $slot->starts_at, $this->student, null);
        $this->booked($slot, $other = $this->person('student'));

        $list = $this->bookings($activity, $this->teacher);
        (clone $list)->call('mark', Booking::first()->id, '1')->assertStatus(422); // nobody was there yet
        $list->call('remove', Booking::where('user_id', $this->student->id)->sole()->id)->assertDontSee($this->student->name)->assertSee($other->name);
        $this->assertTold($this->student, 'cancelled');
        Notification::assertCount(1);
        $this->assertFalse($this->isDone($activity, $this->student));
        $list->call('remove', $this->booked($this->slot($this->activity()), $this->student)->id)->assertNotFound();
    }

    public function test_a_page_that_was_open_too_long_says_what_is_gone(): void
    {
        $activity = $this->activity(['max_bookings' => 2, 'cancel_hours' => 0]);
        [$first, $second] = [$this->slot($activity), $this->slot($activity, '2027-03-04 10:00:00')];
        Bookings::book($activity, $first->id, $first->starts_at, $this->student, null);
        Bookings::book($activity, $second->id, $second->starts_at, $this->student, null);
        $booking = Booking::where('appointments_slot_id', $first->id)->sole();
        $colleague = $this->person('teacher');

        // The same booking is taken away by two teachers and by the student, and the student hears it once.
        [$one, $two, $own] = [$this->bookings($activity, $this->teacher), $this->bookings($activity, $colleague), $this->open($activity, $this->student)];
        Livewire::actingAs($colleague); // the last one who opened a page above is the student
        $one->call('remove', $booking->id)->assertOk()->assertHasNoErrors();
        $two->call('remove', $booking->id)->assertHasErrors('time')->assertSee('This was deleted already');
        $this->assertFalse(Bookings::remove($activity, $booking)); // this one had looked it up before
        Livewire::actingAs($this->student);
        $own->call('cancel', $booking->id)->assertOk()->assertDispatched('toast-show')->assertDontSee("cancel({$booking->id})");
        $this->assertTold($this->student, 'cancelled');
        $this->assertTrue($this->isDone($activity, $this->student)); // one is left

        // The same time is deleted by one teacher, and then deleted and moved by the other.
        [$page, $form] = [$this->times($activity, $colleague), $this->times($activity, $colleague)->call('edit', $second->id)];
        Slots::delete($second);
        $page->call('delete', $second->id)->assertHasErrors('time')->assertSee('This was deleted already');
        $form->set('startsAt', '2027-03-08T10:00')->call('save')->assertHasErrors('time');
        $this->assertThrows(fn () => Slots::delete($second), ValidationException::class);
        $this->assertTold($this->student, 'cancelled', 2);
        $this->assertSame([['2027-03-03 10:00'], 0], [$this->starts($activity), Booking::count()]);
        $this->assertFalse($this->isDone($activity, $this->student));
    }

    public function test_the_words_of_a_notice_follow_the_reader(): void
    {
        $slot = $this->slot($this->activity(), values: ['place' => 'Room 1']);
        $reader = $this->person('student', values: ['timezone' => 'America/New_York']);
        $notice = new Notice('moved', $slot, $slot->starts_at->subDay());

        $this->assertSame(['title' => 'Your appointment for Oral exam is now at 3 Mar 2027, 05:00 EST', 'url' => route('activities.show', $slot->activity_id), 'course_id' => $this->course->id], $notice->toArray($reader));
        $this->assertSame(['Your appointment for Oral exam is now at 3 Mar 2027, 05:00 EST', 'It was 2 Mar 2027, 05:00 EST before.', 'Where: Room 1'], $notice->toMail($reader)->introLines);
        $this->assertSame(['appointments.changed', 'appointments.reminder'], [$notice->databaseType(), (new Notice('hosting', $slot))->databaseType()]);

        foreach (['changed', 'cancelled', 'booked', 'hosting'] as $kind) {
            $this->assertStringContainsString('Oral exam', (new Notice($kind, $slot))->toMail($reader)->render());
            $this->assertStringNotContainsString($this->teacher->name, json_encode((new Notice($kind, $slot))->toArray($reader)));
        }
    }

    public function test_a_reminder_the_day_before(): void
    {
        $activity = $this->activity(['max_bookings' => 9]);
        [$suspended, $left, $cancelled] = [$this->person('student', values: ['suspended_at' => now()]), $this->person('student'), $this->person('student')];
        $left->enrolments()->update(['ended_at' => now()]);
        $slot = $this->slot($activity, '2027-03-02 07:30:00', ['places' => 9]);
        $noon = $this->slot($activity, '2027-03-02 12:00:00');
        $this->booked($slot, $this->student);
        $this->booked($slot, $suspended);
        $this->booked($slot, $left);
        $this->booked($slot, $cancelled)->delete();
        $this->booked($noon, $this->student);
        $this->booked($this->slot($activity, '2027-03-01 07:00:00'), $this->person('student')); // is over
        $this->booked($this->slot($this->activity(values: ['is_visible' => false]), '2027-03-02 07:00:00'), $this->person('student'));

        // The first run goes the way of the scheduler, which was made before the test loaded the plugin.
        $this->app->forgetInstance(Schedule::class);
        $task = collect(app(Schedule::class)->events())->sole(fn (Event $event) => $event->description === 'appointments-reminders');
        $this->assertSame('0 * * * *', $task->expression);
        $task->run($this->app);
        Reminders::send();
        $this->assertTold($this->student, 'booked');
        $this->assertTold($this->teacher, 'hosting');
        Notification::assertCount(2);

        // At noon the second time of that day comes near. The teacher heard about the day already.
        $this->travelTo('2027-03-01 13:00:00');
        Reminders::send();
        $this->assertTold($this->student, 'booked', 2);
        $this->assertTold($this->teacher, 'hosting');

        // A time that moved is another appointment.
        $this->times($activity, $this->teacher)->call('edit', $noon->id)->set('startsAt', '2027-03-05T12:00')->call('save')->assertHasNoErrors();
        Reminders::send();
        $this->assertTold($this->student, 'booked', 2);
        $this->travelTo('2027-03-04 13:00:00');
        Reminders::send();
        $this->assertTold($this->student, 'booked', 3);
        $this->assertTold($this->teacher, 'hosting', 2);
    }

    public function test_an_assistant_looks_after_their_own_times(): void
    {
        $activity = $this->activity();
        [$assistant, $colleague] = [$this->person('assistant'), $this->person('assistant')];
        $theirs = $this->slot($activity);
        $booking = $this->booked($theirs, $this->student);
        $page = $this->times($activity, $assistant)->assertSee('No times from today on')->assertDontSee($this->student->name);

        (clone $page)->call('edit', $theirs->id)->assertNotFound();
        (clone $page)->call('delete', $theirs->id)->assertNotFound();
        $list = $this->bookings($activity, $assistant)->assertDontSee($this->student->name);
        (clone $list)->call('remove', $booking->id)->assertNotFound();
        (clone $list)->call('mark', $booking->id, '1')->assertNotFound();

        // Not in somebody else's name either.
        $page->call('add')->set('startsAt', '2027-03-04T10:00')->set('host', (string) $this->teacher->id)->call('save')->assertHasErrors('host')
            ->set('host', (string) $assistant->id)->call('save')->assertHasNoErrors();
        $own = Slot::where('host_id', $assistant->id)->sole();
        $page->call('edit', $own->id)->set('host', (string) $colleague->id)->call('save')->assertHasErrors('host');

        // A teacher gives it to somebody else, and may take on a time of a colleague.
        $this->times($activity, $this->teacher)->call('edit', $own->id)->assertSee($colleague->name)->set('host', (string) $colleague->id)->call('save')->assertHasNoErrors();
        $this->assertSame($colleague->id, $own->fresh()->host_id);
        $this->times($activity, $assistant)->call('edit', $own->id)->assertNotFound();
    }

    public function test_an_assistant_reads_the_names_of_their_own_groups(): void
    {
        $activity = $this->activity(values: ['group_mode' => 'separate']);
        [$red, $blue] = Group::factory()->count(2)->create(['course_id' => $this->course->id]);
        [$assistant, $other] = [$this->person('assistant'), $this->person('student')];
        Groups::add($red, [$this->student->id, $assistant->id]);
        Groups::add($blue, [$other->id]);
        $slot = $this->slot($activity, values: ['host_id' => $assistant->id, 'places' => 9]);
        $this->booked($slot, $this->student);
        $hidden = $this->booked($slot, $other);

        $this->times($activity, $assistant)->assertSee($this->student->name)->assertSee('and 1 more')->assertDontSee($other->name);
        $list = $this->bookings($activity, $assistant)->assertSee($this->student->name)->assertDontSee($other->name);
        $this->assertStringNotContainsString($other->email, base64_decode((clone $list)->call('downloadTable', 'xlsx')->effects['download']['content']));
        $list->call('remove', $hidden->id)->assertNotFound();
        $this->bookings($activity, $this->teacher)->assertSee($other->name)->set('group', (string) $red->id)->assertDontSee($other->name);
    }

    public function test_two_times_at_the_same_moment_give_a_warning(): void
    {
        $activity = $this->activity();
        $this->slot($this->activity(), '2027-03-03 10:00:00', ['minutes' => 60]);
        $form = $this->times($activity, $this->teacher);

        $form->call('add')->set('startsAt', '2027-03-03T11:00')->call('save')->assertHasNoErrors()->assertSet('warning', '');
        $form->call('add')->set('startsAt', '2027-03-03T10:50')->set('minutes', '5')->call('save')->assertHasNoErrors()->assertSee('has another appointment at the same time');
        $form->call('add')->set('startsAt', '2027-03-04T10:00')->call('save')->assertSet('warning', '');

        // A time is never in the way of itself.
        $form->call('edit', Slot::where('starts_at', '2027-03-04 10:00:00')->sole()->id)->set('startsAt', '2027-03-04T10:05')->call('save')->assertHasNoErrors()->assertSet('warning', '');
        $this->assertSame(4, Slot::count());
    }

    public function test_a_link_is_for_people_who_come(): void
    {
        $activity = $this->activity();
        $slot = $this->slot($activity, values: ['place' => 'https://meet.example.org/room']);
        $this->slot($activity, '2027-03-04 10:00:00', ['place' => 'http://plain.example.org']);
        $this->slot($activity, '2027-03-05 10:00:00', ['place' => 'javascript:alert(1)']);

        $page = $this->open($activity, $this->student)->assertDontSee('meet.example.org')->assertSee('You get the link when you book.')
            ->assertSee('Where: http://plain.example.org')->assertDontSeeHtml('href="http://plain')->assertDontSeeHtml('href="javascript');
        $page->call('choose', $slot->id)->assertDontSee('meet.example.org')->call('book')->assertSeeHtml('href="https://meet.example.org/room"');
        $this->times($activity, $this->teacher)->assertSeeHtml('href="https://meet.example.org/room"')->assertDontSeeHtml('href="javascript');
    }

    public function test_names_of_others_only_when_the_teacher_wants_it(): void
    {
        $activity = $this->activity(values: ['group_mode' => 'separate']);
        [$friend, $stranger] = [$this->person('student'), $this->person('student')];
        Groups::add(Group::factory()->create(['course_id' => $this->course->id]), [$this->student->id, $friend->id]);
        $slot = $this->slot($activity, values: ['places' => 5]);
        $this->booked($slot, $friend, ['note' => 'A private matter']);
        $this->booked($slot, $stranger);

        $this->open($activity, $this->student)->assertSee('3 places left')->assertDontSee($friend->name);
        Book::where('activity_id', $activity->id)->update(['shows_names' => true]);
        $page = $this->open($activity, $this->student)->assertSee('Already there: '.$friend->name)->assertDontSee($stranger->name)->assertDontSee('A private matter');
        $page->call('choose', $slot->id)->call('book')->assertSee('Also there: '.$friend->name)->assertDontSee($stranger->name);
        $this->assertStringNotContainsString($stranger->name, json_encode($page->snapshot));
    }

    public function test_the_block_shows_the_next_five(): void
    {
        $activity = $this->activity(['max_bookings' => 9]);
        Livewire::actingAs($this->student)->test(Upcoming::class)->assertSee('You have no appointment coming up.');

        foreach (range(2, 7) as $day) {
            $this->booked($this->slot($activity, "2027-03-0{$day} 10:00:00"), $this->student);
        }

        $this->booked($this->slot($activity, '2027-03-01 07:00:00'), $this->student);
        $this->slot($activity, '2027-03-02 09:00:00'); // nobody comes

        Livewire::actingAs($this->student)->test(Upcoming::class)->assertSee('Tuesday, 2 March, 10:00 – 10:20')->assertSee('Saturday, 6 March')->assertDontSee('Sunday, 7 March')->assertDontSee('Monday, 1 March')->assertSee('With '.$this->teacher->name);
        Livewire::actingAs($this->teacher)->test(Upcoming::class)->assertSee('1 person comes to you')->assertDontSee('09:00 –')->assertDontSee($this->student->name);
        Livewire::actingAs($this->person('student'))->test(Upcoming::class)->assertSee('You have no appointment coming up.');

        $activity->update(['is_visible' => false]);
        Livewire::actingAs($this->student->fresh())->test(Upcoming::class)->assertDontSee('Oral exam');
    }

    public function test_own_data_and_erasing(): void
    {
        $activity = $this->activity(['max_bookings' => 9]);
        $other = $this->person('student');
        $old = $this->booked($this->slot($activity, '2027-02-01 10:00:00'), $this->student, ['note' => 'About my health', 'attended' => true]);
        $this->booked($next = $this->slot($activity, values: ['places' => 2]), $this->student, ['note' => 'Again']);
        $this->booked($next, $other, ['note' => 'Something else']);

        $data = ExportPersonalData::data($this->student)['appointments'];
        $this->assertSame([['Oral exam', '2027-02-01T10:00:00+00:00', 20, 'About my health', true], ['Oral exam', '2027-03-03T10:00:00+00:00', 20, 'Again', null]], array_map(array_values(...), $data));
        $this->assertStringNotContainsString('Something else', json_encode($data));
        $this->assertSame([], ExportPersonalData::data($this->teacher)['appointments']);

        Accounts::erase($this->student);
        $this->assertSame([[$old->id, null], [$other->id, 'Something else']], [[Booking::where('user_id', $this->student->id)->sole()->id, $old->fresh()->note], [Booking::where('appointments_slot_id', $next->id)->sole()->user_id, Booking::where('user_id', $other->id)->sole()->note]]);

        // Without its member of staff a time stays, and a teacher can give it to somebody else.
        $this->times($activity, $teacher = $this->person('teacher'));
        Accounts::erase($this->teacher->fresh());
        $this->times($activity, $teacher)->call('edit', $next->id)->set('host', (string) $teacher->id)->call('save')->assertHasNoErrors();
        $this->assertSame($teacher->id, $next->fresh()->host_id);

        // A free time of an erased member of staff would only be booked by somebody who then meets nobody.
        $this->slot($activity, '2027-03-05 10:00:00', ['host_id' => $teacher->id]);
        $this->slot($activity, '2027-02-05 10:00:00', ['host_id' => $teacher->id]);
        Accounts::erase($teacher->fresh());
        $this->assertSame(['2027-02-01 10:00', '2027-02-05 10:00', '2027-03-03 10:00'], $this->starts($activity));
    }

    public function test_a_backup_brings_it_back(): void
    {
        $activity = $this->activity(['max_bookings' => 3, 'cancel_hours' => 5, 'shows_names' => true]);
        $slot = $this->slot($activity, values: ['place' => 'Room 1', 'note' => 'Bring a pen', 'places' => 4]);
        Bookings::book($activity, $slot->id, $slot->starts_at, $this->student, 'Chapter 3');
        Booking::query()->update(['attended' => true, 'reminded_at' => '2027-03-02 10:00:00']);

        foreach ([false, true] as $people) {
            [$course, $notes] = $this->thereAndBack($people);
            $copy = $course->activities()->where('type', 'appointments')->sole();
            $this->assertSame([], $notes['check']);
            $this->assertSame(['max_bookings' => 3, 'cancel_hours' => 5, 'shows_names' => true], app(AppointmentsType::class)->load($copy));
            $this->assertSame($people ? [[$this->teacher->id, '2027-03-03 10:00:00', 20, 4, 'Room 1', 'Bring a pen']] : [], Slot::where('activity_id', $copy->id)->get()
                ->map(fn (Slot $slot) => [$slot->host_id, $slot->starts_at->toDateTimeString(), $slot->minutes, $slot->places, $slot->place, $slot->note])->all());
            $this->assertSame($people ? [[$this->student->id, 'Chapter 3', true, '2027-03-02 10:00:00']] : [], Bookings::in($copy)->get()
                ->map(fn (Booking $booking) => [$booking->user_id, $booking->note, $booking->attended, $booking->reminded_at->toDateTimeString()])->all());
            $this->assertSame($people, $this->isDone($copy, $this->student));
        }
    }

    public function test_a_copy_starts_without_times(): void
    {
        $activity = $this->activity(['max_bookings' => 3, 'cancel_hours' => 5, 'shows_names' => true]);
        $this->booked($this->slot($activity), $this->student);
        $this->actingAs($this->person('admin'));

        foreach ([Outline::duplicate($activity), Outline::duplicate($activity, Section::factory()->create())] as $copy) {
            $this->assertSame(['max_bookings' => 3, 'cancel_hours' => 5, 'shows_names' => true], app(AppointmentsType::class)->load($copy));
            $this->assertSame([], $this->starts($copy));
        }

        $this->assertSame([1, 1], [Slot::count(), Booking::count()]);
        $this->assertSame([true, false], [Outline::hasWork($activity), Outline::hasWork($copy)]);
    }

    public function test_resetting_the_course_takes_the_times_away(): void
    {
        $activity = $this->activity(['max_bookings' => 3]);
        $slot = $this->slot($activity);
        Bookings::book($activity, $slot->id, $slot->starts_at, $this->student, null);
        $elsewhere = $this->slot(Activity::factory()->create(['type' => 'appointments']));
        $this->assertArrayHasKey('appointments', ResetCourse::types($this->course)->all());

        $this->actingAs($this->teacher);
        ResetCourse::run($this->course, ['types' => ['appointments'], 'completion' => true]);
        $this->assertSame([[$elsewhere->id], 0], [Slot::pluck('id')->all(), Booking::count()]);
        $this->assertSame(3, Book::of($activity)->max_bookings);
        $this->assertFalse($this->isDone($activity, $this->student));
        Notification::assertNothingSent();
    }

    public function test_another_completion_rule_looks_at_the_bookings(): void
    {
        $activity = $this->activity(values: ['completion_rule' => 'none']);
        $this->booked($this->slot($activity), $this->student);
        $this->assertSame([$this->student->id], app(AppointmentsType::class)->submitters($activity));

        Livewire::actingAs($this->teacher)->test(EditActivity::class, ['activity' => $activity])->set('completion_rule', 'submitted')->call('save')->assertHasNoErrors();
        $this->assertTrue($this->isDone($activity, $this->student));
    }

    public function test_an_activity_without_settings_opens_everywhere(): void
    {
        // As it comes back from "Deleted items" after the plugin was removed with its data.
        $activity = Activity::factory()->for($this->section)->create(['type' => 'appointments', 'completion_rule' => 'submitted'])->fresh();

        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()->assertSee('No free times at the moment');
        $this->actingAs($this->teacher)->get(route('activities.show', $activity))->assertOk()->assertSee('No times from today on');
        $this->get(route('activities.edit', $activity))->assertOk();
        $this->get(route('appointments.list', $activity))->assertOk()->assertSee('No bookings from today on')->assertDontSee('Download');
        $this->assertSame([], app(AppointmentsType::class)->submitters($activity));
        $this->assertSame('appointments', Outline::duplicate($activity)->type);
        $this->assertSame([], $this->thereAndBack(true)[1]['check']);

        $slot = $this->slot($activity);
        $this->open($activity, $this->student)->call('choose', $slot->id)->call('book')->assertHasNoErrors();
    }

    public function test_a_class_costs_no_more_queries_than_one_student(): void
    {
        $activity = $this->activity(['shows_names' => true]);
        $count = function (string $page, User $as) use ($activity): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::actingAs($as->fresh())->test($page, ['activity' => $activity->fresh()]);
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $look = fn () => [$count(View::class, $this->student), $count(Times::class, $this->teacher), $count(BookingList::class, $this->teacher)];
        $fill = fn (int $day) => $this->booked($this->slot($activity, "2027-03-{$day} 10:00:00", ['places' => 9, 'host_id' => $this->person('assistant')->id]), $this->person('student'));
        $fill(10);
        $look(); // what is read once and kept
        $one = $look();

        foreach (range(11, 25) as $day) {
            $fill($day);
        }

        $this->assertEquals($one, $look());
    }
}
