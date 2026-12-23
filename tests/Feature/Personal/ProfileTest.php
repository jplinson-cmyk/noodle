<?php

namespace Tests\Feature\Personal;

use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Forums\ForumKind;
use App\Livewire\Profile\Posts;
use App\Livewire\Profile\Show;
use App\Livewire\Settings\Profile;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\File;
use App\Models\ProfileField;
use App\Models\User;
use App\Notifications\Profile\EmailChanged;
use App\Settings\Settings;
use App\Support\LocalTime;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use Tests\TestCase;

class ProfileTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    private User $mate;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->student = User::factory()->enrolledIn($this->course)->create(['email' => 'student@example.com']);
        $this->mate = User::factory()->enrolledIn($this->course)->create();
    }

    private function profileFor(User $viewer, ?string $course = null)
    {
        $viewer = $viewer->fresh();

        return Livewire::actingAs($viewer)->withQueryParams(array_filter(['course' => $course]))->test(Show::class, ['user' => (string) $this->student->id]);
    }

    public function test_all_fields_are_saved_and_shown(): void
    {
        Livewire::actingAs($this->student)->test(Profile::class)
            ->set('city', 'Bondi')->set('country', 'AU')->set('description', 'I like **reefs**')->set('interests', 'Surfing, surfing , ,Kelp')
            ->set('web_page', 'https://example.com/me')->set('phone', '+61 2 5550 0000')->set('timezone', 'Australia/Sydney')
            ->call('updateProfileInformation')->assertHasNoErrors();

        $this->assertSame(['Surfing', 'Kelp'], $this->student->fresh()->interests);
        $this->profileFor($this->mate)->assertSee('Bondi')->assertSee('Australia')->assertSeeHtml('<strong>reefs</strong>')
            ->assertSee('Surfing')->assertSee('Marine biology')->assertDontSee('5550 0000');
        $this->profileFor($this->student)->assertSee('5550 0000');
    }

    public function test_bad_values_are_refused(): void
    {
        Livewire::actingAs($this->student)->test(Profile::class)
            ->set('web_page', 'javascript:alert(1)')->set('country', 'XX')->set('phone', '<b>')->set('timezone', 'Mars/One')->set('email_visibility', 'nobody')
            ->call('updateProfileInformation')->assertHasErrors(['web_page', 'country', 'phone', 'timezone', 'email_visibility']);
    }

    public function test_the_address_is_shown_as_the_person_chose_but_always_to_staff(): void
    {
        $teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $manager = User::factory()->manager()->create();
        $expected = ['hidden' => [false, true, true], 'course' => [true, true, true], 'everyone' => [true, true, true]];

        foreach ($expected as $choice => $seen) {
            $this->student->forceFill(['email_visibility' => $choice])->save();

            foreach ([$this->mate, $teacher, $manager] as $i => $viewer) {
                $seen[$i] ? $this->profileFor($viewer)->assertSee('student@example.com') : $this->profileFor($viewer)->assertDontSee('student@example.com');
            }
        }
    }

    public function test_extra_fields_show_to_those_who_may_read_them_and_the_email_domain_rule_holds(): void
    {
        foreach (['everyone' => 'North', 'user' => 'Private answer'] as $visibility => $answer) {
            ProfileField::factory()->create(['name' => "Asked {$visibility}", 'type' => 'text', 'visibility' => $visibility])
                ->values()->create(['user_id' => $this->student->id, 'value' => $answer]);
        }

        $this->profileFor($this->mate)->assertSee('North')->assertDontSee('Private answer');
        $this->profileFor($this->student)->assertSee('Private answer');

        Settings::set('allowed_email_domains', 'example.com');
        Livewire::actingAs($this->student)->test(Profile::class)->set('email', 'me@elsewhere.org')->set('current_password', 'password')
            ->call('updateProfileInformation')->assertHasErrors('email');
    }

    public function test_forum_posts_list_only_what_the_reader_could_read_in_the_forum(): void
    {
        Notification::fake();
        $teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $forum = fn (array $settings = [], array $activity = []) => Activity::factory()->for($this->course)->forum($settings)->create($activity)->fresh();
        $open = $forum();
        $hidden = $forum(activity: ['is_visible' => false]);
        $questions = $forum(['type' => ForumKind::QandA]);
        $secret = Course::factory()->create();
        Enrolment::factory()->for($this->student)->for($secret)->create();

        $talk = Discussions::start($open, $this->student, 'Kelp talk', 'Kelp **forests** grow fast');
        Discussions::reply(Discussions::start($open, $this->mate, 'Tides', 'High'), $this->student, 'Low tide answer');
        Discussions::reply($talk, $this->student, 'Between us two', Discussions::reply($talk, $teacher, 'Hello'), ['private' => true]);
        Discussions::start($hidden, $this->student, 'Hidden talk', 'Behind a curtain');
        Discussions::reply(Discussions::start($questions, $teacher, 'Why is the sea salty?', 'Explain'), $this->student, 'Because of rivers');
        Discussions::start(Activity::factory()->for($secret)->forum()->create()->fresh(), $this->student, 'Elsewhere', 'In another course');

        $list = fn (User $viewer, array $query = []) => Livewire::actingAs($viewer->fresh())->withQueryParams($query)->test(Posts::class, ['user' => (string) $this->student->id]);

        $list($this->mate)->assertSeeHtml('<strong>forests</strong>')->assertSee('Low tide answer')
            ->assertDontSee('Between us two')->assertDontSee('Behind a curtain')->assertDontSee('Because of rivers')->assertDontSee('In another course');
        $list($teacher)->assertSee('Between us two')->assertSee('Behind a curtain')->assertSee('Because of rivers')->assertDontSee('In another course');
        $list($this->student)->assertSee('In another course')->assertSee('Because of rivers')->assertDontSee('Behind a curtain');
        $list($this->mate, ['starts' => '1'])->assertSee('Kelp talk')->assertDontSee('Low tide answer');
        $list($this->mate, ['course' => (string) $secret->id])->assertNotFound();
        $list(User::factory()->create())->assertNotFound();

        $this->profileFor($this->mate)->assertSee(route('user.posts', $this->student));
        $this->student->forceFill(['suspended_at' => now()])->save();
        $list($this->mate)->assertNotFound();
    }

    public function test_staff_reach_the_grades_and_logs_of_a_student_from_the_course_profile(): void
    {
        $teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $grades = route('grades.user', [$this->course, 'student' => $this->student->id]);
        $logs = route('reports.logs', [$this->course, 'person' => $this->student->id]);

        $this->profileFor($teacher, (string) $this->course->id)->assertSee($grades)->assertSee($logs)->assertDontSee(route('user.sessions'));
        $this->actingAs($teacher)->get($grades)->assertOk();
        $this->get($logs)->assertOk();
        $this->profileFor($teacher)->assertDontSee($grades);
        $this->profileFor($this->mate, (string) $this->course->id)->assertDontSee($grades)->assertDontSee($logs);

        // An assistant in a course with separate groups finds nobody from another group.
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $this->profileFor($assistant, (string) $this->course->id)->assertOk()->assertSee($grades)->assertDontSee($logs);
        $this->course->update(['group_mode' => 'separate']);
        $this->profileFor($assistant, (string) $this->course->id)->assertNotFound();
    }

    public function test_the_reports_page_lists_what_each_person_may_open(): void
    {
        $teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();

        $this->actingAs($this->student)->get(route('user.reports'))->assertOk()->assertSee(route('grades.overview'))
            ->assertDontSee(route('courses.reports', $this->course))->assertDontSee(route('admin.audit'));
        $this->actingAs($teacher)->get(route('user.reports'))->assertSee(route('courses.reports', $this->course));
        $this->actingAs(User::factory()->admin()->create())->get(route('user.reports'))->assertSee(route('admin.audit'));
    }

    public function test_strangers_get_a_404_and_a_course_view_needs_a_shared_course(): void
    {
        $other = Course::factory()->create(['title' => 'Secret course']);
        Enrolment::factory()->for($this->student)->for($other)->create();

        $this->profileFor(User::factory()->create())->assertNotFound();
        $this->profileFor($this->mate, (string) $this->course->id)->assertOk();
        $this->profileFor($this->mate, (string) $other->id)->assertNotFound();
        $this->profileFor($this->mate)->assertDontSee('Secret course');
    }

    public function test_a_picture_is_drawn_again_as_a_square_and_seen_only_by_those_who_see_the_profile(): void
    {
        $form = Livewire::actingAs($this->student)->test(Profile::class)
            ->set('picture', UploadedFile::fake()->image('me.png', 900, 300))->set('avatar_description', 'Me at the beach')
            ->call('updateProfileInformation')->assertHasNoErrors();

        $file = File::sole();
        $this->assertSame([512, 512, 'image/jpeg'], [...array_slice(getimagesizefromstring(Storage::disk('local')->get($file->path)), 0, 2), $file->mime]);
        $this->actingAs($this->mate)->get(route('files.show', $file))->assertOk();
        $this->actingAs(User::factory()->create())->get(route('files.show', $file))->assertNotFound();

        // A new one replaces the old one.
        $this->actingAs($this->student);
        $form->set('picture', UploadedFile::fake()->image('new.jpg', 200, 200))->call('updateProfileInformation')->assertHasNoErrors();
        Storage::disk('local')->assertMissing($file->path);
        $this->assertNotSame($file->id, File::sole()->id);

        $form->set('remove_picture', true)->call('updateProfileInformation');
        $this->assertDatabaseCount('files', 0);
        $this->assertNull($this->student->fresh()->avatar_file_id);

        $form->set('picture', UploadedFile::fake()->create('me.svg', 5, 'image/svg+xml'))->call('updateProfileInformation')->assertHasErrors('picture');
    }

    /** A decoded picture takes four bytes for each pixel, and PHP often has 128 MB. */
    public function test_a_picture_too_large_for_memory_is_refused_but_a_phone_photo_is_not(): void
    {
        $picture = function (int $width, int $height) {
            $image = imagecreate($width, $height); // one byte for each pixel, so the test itself needs little
            imagecolorallocate($image, 0, 90, 160);
            ob_start();
            imagepng($image);

            return UploadedFile::fake()->createWithContent('photo.png', ob_get_clean());
        };

        $form = Livewire::actingAs($this->student)->test(Profile::class)
            ->set('picture', $picture(5000, 3600))->call('updateProfileInformation')->assertHasErrors('picture');
        $form->set('picture', $picture(4032, 3024))->call('updateProfileInformation')->assertHasNoErrors();
        $this->assertDatabaseCount('files', 1);
    }

    public function test_a_forced_site_time_zone_is_used_for_everyone_and_keeps_earlier_choices(): void
    {
        $this->student->forceFill(['timezone' => 'Pacific/Auckland'])->save();
        Settings::set('timezone', 'Europe/London');
        Settings::set('force_timezone', true);
        $noon = Date::parse('2026-07-01 12:00:00', 'UTC');

        $this->assertSame('2026-07-01T13:00', LocalTime::forInput($noon, $this->student->fresh()));

        Livewire::actingAs($this->student->fresh())->test(Profile::class)
            ->set('timezone', 'Asia/Tokyo')->set('city', 'Leeds')->call('updateProfileInformation')->assertHasNoErrors();
        $this->assertSame('2026-07-01T13:00', LocalTime::forInput($noon, $this->student->fresh()));

        Settings::set('force_timezone', false);
        $this->assertSame(['Pacific/Auckland', 'Leeds'], [$this->student->fresh()->timezone, $this->student->fresh()->city]);
    }

    public function test_a_new_address_needs_the_password_warns_the_old_one_and_kills_old_reset_links(): void
    {
        Notification::fake();
        DB::table('password_reset_tokens')->insert(['email' => 'student@example.com', 'token' => 'x', 'created_at' => now()]);
        $form = Livewire::actingAs($this->student)->test(Profile::class)->set('email', 'New@Example.com');

        $form->call('updateProfileInformation')->assertHasErrors('current_password');
        $form->set('current_password', 'wrong')->call('updateProfileInformation')->assertHasErrors('current_password')->assertSet('current_password', '');
        Notification::assertNothingSent();

        $form->set('current_password', 'password')->call('updateProfileInformation')->assertHasNoErrors();
        $this->assertSame('new@example.com', $this->student->fresh()->email);
        $this->assertNull($this->student->fresh()->email_verified_at);
        $this->assertDatabaseCount('password_reset_tokens', 0);
        Notification::assertSentOnDemand(EmailChanged::class, fn ($notice, $channels, AnonymousNotifiable $to) => $to->routes['mail'] === 'student@example.com');
    }
}
