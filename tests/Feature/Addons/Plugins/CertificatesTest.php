<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Certificates\CertificateReady;
use Addons\Certificates\Certificates;
use Addons\Certificates\CertificateType;
use Addons\Certificates\Livewire\IssuedList;
use Addons\Certificates\Livewire\Latest;
use Addons\Certificates\Livewire\Mine;
use Addons\Certificates\Livewire\View;
use Addons\Certificates\Models\Certificate;
use Addons\Certificates\Models\Issued;
use App\Accounts\ExportPersonalData;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Completion\Completion;
use App\Content\Outline;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\People\Accounts;
use App\People\RoleSwitch;
use App\Settings\Settings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\AddonTestCase;

class CertificatesTest extends AddonTestCase
{
    protected string $addon = 'certificates';

    private Course $course;

    private Section $section;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Bread baking']);
        $this->section = Section::factory()->for($this->course)->create();
    }

    /** @param  array<string, mixed>  $values */
    private function person(string $role = 'student', array $values = []): User
    {
        return match ($role) {
            'admin' => User::factory()->admin()->create($values),
            'stranger' => User::factory()->enrolledIn(Course::factory()->create())->create($values),
            'teacher elsewhere' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create($values),
            default => User::factory()->enrolledIn($this->course, CourseRole::from($role))->create($values),
        };
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $values
     */
    private function certificate(array $settings = [], array $values = []): Activity
    {
        $activity = Activity::factory()->for($this->section)->create(['type' => 'certificates', 'title' => 'Your certificate', ...$values]);
        $type = app(CertificateType::class);
        $type->save($activity, $settings + $type->defaults());

        return $activity->fresh();
    }

    /** The one thing to do in the course. */
    private function task(): Activity
    {
        return Activity::factory()->for($this->section)->create(['completion_rule' => 'manual']);
    }

    private function open(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(View::class, ['activity' => $activity->fresh()]);
    }

    private function issuedList(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(IssuedList::class, ['activity' => $activity->fresh()]);
    }

    private function isDone(Activity $activity, User $person): bool
    {
        return ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $person->id)->exists();
    }

    public function test_the_tables_come_and_go_together(): void
    {
        $this->assertTrue(Schema::hasTable('certificates') && Schema::hasTable('certificates_issued'));

        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertFalse(Schema::hasTable('certificates') || Schema::hasTable('certificates_issued'));
    }

    public function test_from_settings_to_the_printed_page(): void
    {
        Livewire::actingAs($teacher = $this->person('teacher'))
            ->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'certificates'])
            ->assertSee(['What it says', 'How it looks'])
            ->set('title', 'Your certificate')->set('completion_rule', 'submitted')
            ->set('settings.title', '')->set('settings.body', str_repeat('a', 601))->set('settings.design', 'gold')
            ->call('save')->assertHasErrors(['settings.title', 'settings.body', 'settings.design'])
            ->set('settings.title', 'Well done')->set('settings.body', '{name} baked in {course} on {date}.')
            ->set('settings.design', 'ribbon')->set('settings.orientation', 'portrait')
            ->set('settings.signer_name', 'Rosa Baker')->set('settings.signer_role', 'Head of the kitchen')
            ->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $student = $this->person(values: ['name' => 'Anna']);
        $this->actingAs($teacher)->get(route('activities.show', $activity))->assertOk()->assertSee(['Example', 'Well done', $teacher->name, 'Certificates given']);
        $this->actingAs($student)->get(route('activities.show', $activity))->assertOk()->assertSee('Get my certificate')->assertDontSee('Certificates given');

        $this->travelTo('2027-03-04 12:00');
        $page = $this->open($activity, $student)->call('claim')->assertHasNoErrors()
            ->assertSee('You have your certificate')->assertDontSee('Get my certificate')->assertJs('$wire.$parent?.$refresh()');
        $issued = Issued::sole();
        $this->assertMatchesRegularExpression('/^[A-HJKMNP-Z2-9]{16}$/', $issued->code);
        $this->assertTrue($this->isDone($activity, $student));
        $this->assertSame([$student->id], app(CertificateType::class)->submitters($activity));

        // A second click gives the same one.
        $page->call('claim');
        $this->assertSame($issued->code, Issued::sole()->code);

        // Everything on it stays as it was on that day.
        $student->update(['name' => 'Anna Married']);
        $this->course->update(['title' => 'Bread 2']);
        $this->get(route('certificates.print', $issued))->assertOk()
            ->assertSee(['size: A4 portrait', 'certificate-ribbon', 'Well done', 'Anna baked in Bread baking on 4 March 2027.', 'Rosa Baker', 'Head of the kitchen', $issued->spacedCode(), '<svg'], false)
            ->assertDontSee(['Anna Married', 'Bread 2', 'Course grade']);
        $this->get(route('certificates.mine'))->assertOk()->assertSee(['Bread baking', '4 March 2027', route('certificates.print', $issued)]);
    }

    public function test_a_finished_course_gives_it_once_with_a_notice(): void
    {
        Notification::fake();
        $task = $this->task();
        $activity = $this->certificate(['waits_for' => 'course']);
        $hidden = $this->certificate(['waits_for' => 'course'], ['is_visible' => false]);
        $closed = $this->certificate(['waits_for' => 'course'], ['closes_at' => now()->subDay()]);
        $byHand = $this->certificate();
        [$student, $other] = [$this->person(), $this->person()];

        $this->open($activity, $student)->assertSee('Not yet')->assertDontSee('Get my certificate')->call('claim')->assertForbidden();

        Completion::record($task, $student, 'manual');
        $issued = Issued::sole();
        $this->assertSame([$activity->id, $student->id], [$issued->activity_id, $issued->user_id]);
        Notification::assertSentTo($student, CertificateReady::class, fn (CertificateReady $notice) => $notice->url === route('certificates.print', $issued)
            && $notice->toArray($student)['title'] === 'Your certificate for "Bread baking" is ready' && $notice->databaseType() === 'certificates.issued');
        $this->open($activity, $student)->assertSee('You have your certificate');

        // The course is not finished any more, and then it is again.
        Completion::forget($task, $student);
        $this->assertNull($student->enrolments()->sole()->completed_at);
        Completion::record($task, $student, 'manual');
        $this->assertSame($issued->code, Issued::sole()->code);
        Notification::assertCount(1);
        $this->assertTrue(Issued::where('user_id', $other->id)->doesntExist());

        // One that was hidden at that moment is waiting for them.
        $hidden->update(['is_visible' => true]);
        $this->open($hidden, $student)->assertSee('Get my certificate')->call('claim')->assertSee('You have your certificate');
        $this->open($closed, $student)->assertSee('You have no certificate');
        $this->open($byHand, $student)->assertSee('Get my certificate');
        Notification::assertCount(1); // nobody needs a message about their own click
    }

    public function test_a_course_that_ended_can_still_give_it(): void
    {
        $activity = $this->certificate(['waits_for' => 'course']);
        $task = $this->task();
        $student = $this->person();
        $this->course->update(['starts_at' => now()->subMonth(), 'ends_at' => now()->subDay()]);

        Completion::record($task->fresh(), $student->fresh(), 'manual');

        $this->assertSame([$activity->id], Issued::pluck('activity_id')->all());
    }

    public function test_the_notice_is_kept_and_sent_with_plain_values(): void
    {
        $this->certificate(['waits_for' => 'course']);
        $student = $this->person();
        Completion::record($this->task(), $student, 'manual');

        $issued = Issued::sole();
        $notice = $student->notifications()->sole();
        $this->assertSame(['certificates.issued', route('certificates.print', $issued)], [$notice->type, $notice->data['url']]);
        $mail = (new CertificateReady('Bread baking', $notice->data['url'], $this->course->id))->toMail($student)->render();
        $this->assertStringContainsString('Open your certificate', (string) $mail);
        $this->assertFalse((new CertificateReady('x', 'x', 1))->shouldSend(User::factory()->suspended()->create()));
    }

    public function test_the_course_and_the_certificate_never_wait_for_each_other(): void
    {
        $activity = $this->certificate();
        $form = Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity])
            ->set('settings.waits_for', 'course');

        foreach (['manual', 'viewed', 'submitted'] as $rule) {
            $form->set('completion_rule', $rule)->call('save')->assertHasErrors('completion_rule');
        }

        $this->assertSame('access', Certificate::of($activity)->waits_for);
        $form->set('completion_rule', 'none')->call('save')->assertHasNoErrors();
        $this->assertSame('course', Certificate::of($activity)->waits_for);
    }

    public function test_only_students_who_may_take_part_get_one(): void
    {
        $activity = $this->certificate(values: ['completion_rule' => 'submitted']);

        foreach (['assistant', 'teacher', 'admin'] as $role) {
            $this->open($activity, $this->person($role))->assertSee('Example')->assertDontSee('Get my certificate')->call('claim')->assertForbidden();
        }

        $student = $this->person();
        $activity->update(['closes_at' => now()->subMinute()]);
        $this->open($activity, $student)->assertSee('You have no certificate')->assertDontSee('Get my certificate')->call('claim')->assertForbidden();
        $activity->update(['closes_at' => null]);

        $page = $this->open($activity, $student)->assertSee('Get my certificate');
        Enrolment::where('user_id', $student->id)->delete();
        auth()->user()->unsetRelations();
        $page->call('claim')->assertNotFound();

        $this->actingAs($teacher = $this->person('teacher'));
        RoleSwitch::start($this->course, 'student');
        $this->open($activity, $teacher)->assertDontSee('Example')->call('claim')->assertForbidden();

        $this->assertSame(0, Issued::count());
    }

    public function test_who_reaches_which_page(): void
    {
        $activity = $this->certificate();
        $issued = Certificates::issue($activity, $owner = $this->person());
        [$list, $print, $mine, $show] = [route('certificates.issued', $activity), route('certificates.print', $issued), route('certificates.mine'), route('activities.show', $activity)];

        foreach ([$list, $print, $mine, $show] as $address) {
            $this->get($address)->assertRedirect(route('login'));
        }

        foreach (['student' => [403, 404], 'stranger' => [404, 404], 'teacher elsewhere' => [404, 404], 'assistant' => [200, 200], 'teacher' => [200, 200], 'admin' => [200, 200]] as $role => [$lists, $prints]) {
            $this->actingAs($this->person($role));
            $this->assertSame([$lists, $prints, 200], [$this->get($list)->status(), $this->get($print)->status(), $this->get($mine)->status()], $role);
            $this->get($mine)->assertSee('No certificates yet');
        }

        $this->get(route('certificates.print', 999999))->assertNotFound();
        $this->get('/addons/certificates/99999999999999999999/print')->assertNotFound();
        $this->get(route('certificates.issued', Activity::factory()->for($this->section)->create()))->assertNotFound();

        // It stays theirs after they leave, and when the activity or the whole course is deleted.
        Enrolment::where('user_id', $owner->id)->delete();
        $this->actingAs($owner->fresh())->get($print)->assertOk();
        $activity->delete();
        $this->get($print)->assertOk();
        $this->course->delete();
        $this->get($print)->assertOk();
        $this->actingAs($this->person('admin'))->get($print)->assertNotFound();
    }

    public function test_an_assistant_sees_only_their_own_groups(): void
    {
        $activity = $this->certificate(values: ['group_mode' => 'separate']);
        [$anna, $bert] = [$this->person(values: ['name' => 'Anna']), $this->person(values: ['name' => 'Bert'])];
        [$hers, $his] = [Certificates::issue($activity, $anna), Certificates::issue($activity, $bert)];
        $assistant = $this->person('assistant');
        Groups::add(Group::factory()->for($this->course)->create(), [$anna->id, $assistant->id]);

        $page = $this->issuedList($activity, $assistant)->assertSee('Anna')->assertDontSee(['Bert', 'Withdraw', 'Download']);
        $this->get(route('certificates.print', $hers))->assertOk();
        $this->get(route('certificates.print', $his))->assertNotFound();

        foreach ([['withdraw', $hers->id], ['giveBack', $hers->id], ['downloadTable', 'csv']] as [$action, $value]) {
            $this->issuedList($activity, $assistant)->call($action, $value)->assertForbidden();
        }

        $this->issuedList($activity, $this->person('teacher'))->assertSee(['Anna', 'Bert', 'Withdraw', 'Download']);
    }

    public function test_a_teacher_withdraws_it_and_gives_it_back(): void
    {
        $activity = $this->certificate(values: ['completion_rule' => 'submitted']);
        $student = $this->person();
        $issued = Certificates::issue($activity, $student);
        $elsewhere = Certificates::issue($this->certificate(), $student);
        $teacher = $this->person('teacher');

        $this->issuedList($activity, $teacher)->call('withdraw', $issued->id)->assertSee(['Withdrawn', 'Give back']);
        $this->assertSame([$teacher->id, false, []], [$issued->fresh()->withdrawn_by, $this->isDone($activity, $student), app(CertificateType::class)->submitters($activity)]);
        $this->actingAs($student)->get(route('certificates.print', $issued))->assertNotFound();
        $this->get(route('certificates.mine'))->assertSee('Withdrawn');
        // The student does not get another one instead.
        $this->open($activity, $student)->assertSee('Your certificate was withdrawn')->assertDontSee('Get my certificate')->call('claim');
        $this->assertNotNull($issued->fresh()->withdrawn_at);
        $this->assertFalse($this->isDone($activity, $student));

        $this->issuedList($activity, $teacher)->call('giveBack', $issued->id)->assertSee('Valid');
        $this->assertSame([null, null, true], [$issued->fresh()->withdrawn_at, $issued->fresh()->withdrawn_by, $this->isDone($activity, $student)]);
        $this->actingAs($student)->get(route('certificates.print', $issued))->assertOk();
        $this->assertSame([[$student->id], [$student->id]], AuditEvent::whereIn('name', ['certificates.withdrawn', 'certificates.given_back'])->get()->map(fn (AuditEvent $event) => $event->data['people'])->all());

        // Only certificates of this activity.
        $this->issuedList($activity, $teacher)->call('withdraw', $elsewhere->id)->assertNotFound();
        $this->assertNull($elsewhere->fresh()->withdrawn_at);
    }

    public function test_withdrawing_leaves_another_completion_rule_alone(): void
    {
        $activity = $this->certificate(values: ['completion_rule' => 'viewed']);
        $student = $this->person();
        Completion::record($activity, $student, 'viewed');

        Certificates::withdraw(Certificates::issue($activity, $student), $this->person('teacher'));

        $this->assertTrue($this->isDone($activity, $student));
    }

    public function test_the_list_can_be_downloaded(): void
    {
        $activity = $this->certificate();
        $issued = Certificates::issue($activity, $this->person(values: ['name' => '=Anna', 'email' => 'anna@example.test']));

        $csv = base64_decode($this->issuedList($activity, $this->person('teacher'))->call('downloadTable', 'csv')->assertFileDownloaded()->effects['download']['content']);

        $this->assertStringContainsString('Received,Code,Grade,Status', $csv);
        $this->assertStringContainsString("'=Anna,anna@example.test,", $csv);
        $this->assertStringContainsString($issued->spacedCode().',,Valid', $csv);
        $this->assertSame(1, AuditEvent::where('name', 'certificates.list.downloaded')->count());
        $this->issuedList($activity, $this->person('teacher'))->call('downloadTable', 'exe')->assertStatus(422);
    }

    public function test_anybody_can_check_a_code_and_reads_nothing_more(): void
    {
        $student = $this->person(values: ['name' => 'Anna <b>Berg</b>', 'email' => 'anna@example.test']);
        $issued = Certificates::issue($this->certificate(['shows_grade' => true]), $student);
        $issued->update(['grade_text' => '87.00%']);
        $address = route('certificates.check', $issued->code);

        $this->get($address)->assertOk()->assertHeader('X-Robots-Tag', 'noindex')
            ->assertSee(['This certificate is real', 'Anna <b>Berg</b>', 'Bread baking', $issued->day()])
            ->assertDontSee(['anna@example.test', '87.00%']);
        $this->get(route('certificates.check', strtolower($issued->spacedCode())))->assertOk()->assertSee('This certificate is real');

        foreach (['AAAAAAAAAAAAAAAA', "x' or 1=1", substr($issued->code, 0, 15)] as $wrong) {
            $this->get(route('certificates.check', $wrong))->assertNotFound()->assertSee('We do not know this code');
        }

        Certificates::withdraw($issued, $this->person('teacher'));
        $this->get($address)->assertOk()->assertSee(['This certificate is not valid any more', 'Bread baking'])->assertDontSee('This certificate is real');

        // Somebody who is logged in sees the same.
        $this->actingAs($this->person('stranger'))->get($address)->assertOk()->assertSee('This certificate is not valid any more');
    }

    public function test_checking_codes_is_limited(): void
    {
        foreach (range(1, 30) as $try) {
            $this->get(route('certificates.check', "CODE{$try}"))->assertNotFound();
        }

        $this->get(route('certificates.check', 'CODE31'))->assertStatus(429);
    }

    public function test_the_grade_counts_only_what_the_student_can_see(): void
    {
        $activity = $this->certificate(['shows_grade' => true]);
        $shown = Activity::factory()->for($this->section)->quiz()->create()->gradeItem;
        $kept = Activity::factory()->for($this->section)->quiz()->create()->gradeItem;
        GradeBook::updateItem($kept, ['is_visible' => false]);
        [$anna, $bert, $dora] = [$this->person(), $this->person(), $this->person()];

        foreach ([$anna, $dora] as $student) {
            GradeBook::record($shown, $student, 0.8 * $shown->max_points);
            GradeBook::record($kept, $student, 0);
        }
        GradeBook::record($kept, $bert, 0);

        $this->assertSame('80.00%', Certificates::issue($activity, $anna)->grade_text);
        $this->assertNull(Certificates::issue($activity, $bert)->grade_text);
        $this->assertNull(Certificates::issue($this->certificate(), $anna)->grade_text); // it does not ask for one

        // A course that keeps its totals back while a mark is hidden.
        GradeBook::saveCategory($this->course, ['hides_partial_total' => true], GradeBook::tree($this->course)->root);
        $this->assertNull(Certificates::issue($activity->fresh(), $dora)->grade_text);

        $print = fn (User $person) => $this->actingAs($person)->get(route('certificates.print', Issued::where('activity_id', $activity->id)->where('user_id', $person->id)->sole()))->assertOk();
        $print($anna)->assertSee('Course grade: 80.00%');
        $print($bert)->assertDontSee('Course grade');

        // Where the teacher put it in the text it has no line of its own. The box has to be ticked for it.
        $form = Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity])->set('settings.body', 'It was {grade}.');
        $form->set('settings.shows_grade', false)->call('save')->assertHasErrors('settings.body');
        $form->set('settings.shows_grade', true)->call('save')->assertHasNoErrors();
        $print($anna)->assertSee('It was 80.00%.')->assertDontSee('Course grade');
        $print($bert)->assertSee('It was –.');
    }

    public function test_names_and_titles_are_printed_letter_for_letter(): void
    {
        $name = '<script>alert(1)</script> **O\'Brien** [x](https://example.test) # {course} &amp; www.example.test _a_';
        $this->course->update(['title' => '1. `Bread` | <i>{name}</i>']);
        $student = $this->person(values: ['name' => $name]);
        $issued = Certificates::issue($this->certificate(['title' => '<b>Bravo</b>', 'body' => "{name}\n\n{course}", 'signer_name' => '<u>Me</u>']), $student);

        $page = $this->actingAs($student)->get(route('certificates.print', $issued))->assertOk()
            ->assertSee(['<b>Bravo</b>', '<u>Me</u>'])
            ->assertDontSee(['<b>Bravo</b>', '<u>Me</u>', '<script>alert', '<a href="https://example.test', '<a href="http://www'], false)->getContent();

        preg_match('~<div class="reading">(.*?)</div>~s', $page, $text);
        $this->assertSame([$name, '1. `Bread` | <i>{name}</i>'], array_map(fn (string $line) => htmlspecialchars_decode(preg_replace('~^<p>|</p>$~', '', $line)), explode("\n", trim($text[1]))));
        $this->issuedList($issued->activity, $this->person('teacher'))->assertDontSeeHtml('<script>alert(1)');
    }

    public function test_every_design_prints_in_both_directions_with_the_logo_of_the_site(): void
    {
        $student = $this->person();

        foreach (['frame', 'ribbon', 'band'] as $design) {
            foreach (['landscape', 'portrait'] as $orientation) {
                $issued = Certificates::issue($this->certificate(['design' => $design, 'orientation' => $orientation]), $student);
                $this->actingAs($student)->get(route('certificates.print', $issued))->assertOk()
                    ->assertSee(["certificate-{$design} certificate-{$orientation}", "size: A4 {$orientation}"], false)->assertDontSee('<img', false);
            }
        }

        Settings::change('logo', 'site/logo.png');
        $this->get(route('certificates.print', $issued))->assertSee('<img src="'.route('site.image', ['key' => 'logo'], absolute: false), false);
    }

    public function test_the_dashboard_block_has_the_latest_three(): void
    {
        $student = $this->person();
        Livewire::actingAs($student)->test(Latest::class)->assertSee('You have no certificates yet.');
        $issued = [];

        foreach (range(1, 5) as $day) {
            $this->travelTo("2027-03-0{$day} 12:00");
            $this->course->update(['title' => "Course {$day}"]);
            $issued[$day] = Certificates::issue($this->certificate(), $student);
        }
        Certificates::withdraw($issued[5], $this->person('teacher'));
        Certificates::issue($this->certificate(), $this->person());

        Livewire::actingAs($student)->test(Latest::class)->assertSeeInOrder(['Course 4', 'Course 3', 'Course 2'])->assertDontSee(['Course 1', 'Course 5']);
        Livewire::actingAs($student)->test(Mine::class)->assertSeeInOrder(['Course 5', 'Withdrawn', 'Course 4', 'Course 1']);
    }

    public function test_own_data_and_erasing(): void
    {
        $activity = $this->certificate(['shows_grade' => true]);
        [$anna, $bert] = [$this->person(values: ['name' => 'Anna']), $this->person(values: ['name' => 'Bert'])];
        [$hers, $his] = [Certificates::issue($activity, $anna), Certificates::issue($activity, $bert)];
        $hers->update(['grade_text' => '87.00%']);

        $this->assertSame([['course' => 'Bread baking', 'date' => $hers->fresh()->issued_at->toIso8601String(), 'code' => $hers->code, 'withdrawn' => false]], ExportPersonalData::data($anna)['certificates']);
        $this->assertSame([], ExportPersonalData::data($this->person('teacher'))['certificates']);

        Accounts::erase($anna);
        $this->assertSame([null, null, 'Bert'], [$hers->fresh()->student_name, $hers->fresh()->grade_text, $his->fresh()->student_name]);
        $this->get(route('certificates.check', $hers->code))->assertOk()->assertSee(['This certificate is real', 'The personal details were removed.', 'Bread baking'])->assertDontSee('Anna');
        $this->actingAs($this->person('teacher'))->get(route('certificates.print', $hers))->assertNotFound();
        $this->issuedList($activity, $this->person('teacher'))->assertOk()->assertDontSee('Anna');
    }

    public function test_a_backup_has_the_settings_and_no_certificates_of_people(): void
    {
        Storage::fake('local');
        $settings = ['title' => 'Bravo', 'body' => '{name} did it', 'signer_name' => 'Rosa', 'design' => 'band', 'orientation' => 'portrait', 'waits_for' => 'course'];
        $activity = $this->certificate($settings);
        Completion::record($this->task(), $this->person(), 'manual');
        $this->assertSame([$activity->id], Issued::pluck('activity_id')->all());
        $this->actingAs($admin = $this->person('admin'));

        foreach ([false, true] as $people) {
            $path = tempnam(sys_get_temp_dir(), 'certificates');

            try {
                Writer::write($this->course, $path, $people, files: true);
                $archive = Archive::open($path);
                [$course, $notes] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();
            } finally {
                unlink($path);
            }

            $copy = Activity::where('course_id', $course->id)->where('type', 'certificates')->sole();
            $this->assertSame([], $notes['check']);
            $this->assertSame($settings, Certificate::of($copy)->only(array_keys($settings)));
            $this->assertSame([$activity->id], Issued::pluck('activity_id')->all());
        }
    }

    public function test_a_copy_has_the_settings_and_no_certificates_of_people(): void
    {
        $activity = $this->certificate($settings = ['title' => 'Bravo', 'waits_for' => 'course', 'shows_grade' => true]);
        Certificates::issue($activity, $this->person());

        foreach ([null, Section::factory()->for(Course::factory()->create())->create()] as $section) {
            $copy = Outline::duplicate($activity, $section);
            $this->assertSame($settings, Certificate::of($copy)->only(array_keys($settings)));
        }

        $this->assertSame(1, Issued::count());
    }

    public function test_a_reset_of_the_course_keeps_what_people_received(): void
    {
        $this->certificate();

        $this->assertFalse(ResetCourse::types($this->course)->has('certificates'));
    }

    public function test_empty_pages_open(): void
    {
        // As after "Remove with data": the activity came back and its row did not.
        $activity = Activity::factory()->for($this->section)->create(['type' => 'certificates']);

        foreach (['student' => 'Get my certificate', 'assistant' => 'Example', 'teacher' => 'Example', 'admin' => 'Example'] as $role => $text) {
            $this->actingAs($this->person($role))->get(route('activities.show', $activity))->assertOk()->assertSee($text);
            $role === 'student' || $this->get(route('certificates.issued', $activity))->assertOk()->assertSee('Nobody has this certificate yet');
        }

        $this->get(route('activities.edit', $activity))->assertOk()->assertSee('Certificate of completion');
        $issued = Certificates::issue($activity, $student = $this->person());
        $this->actingAs($student)->get(route('certificates.print', $issued))->assertOk()->assertSee(['Certificate of completion', $student->name]);
    }

    public function test_a_long_list_needs_no_query_for_each_person(): void
    {
        $activity = $this->certificate();
        $teacher = $this->person('teacher');
        $count = function () use ($activity, $teacher): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->issuedList($activity, $teacher)->assertOk();

            return count(DB::getQueryLog());
        };
        Certificates::issue($activity, $this->person());
        $count(); // the site settings are read once
        $few = $count();

        foreach (range(1, 10) as $_) {
            Certificates::issue($activity, $this->person());
        }

        $this->assertSame($few, $count());
    }
}
