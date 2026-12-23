<?php

namespace Tests\Feature\Courses;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Livewire\Courses\CreateCourse;
use App\Livewire\Courses\EditCourse;
use App\Models\Category;
use App\Models\Course;
use App\Models\User;
use App\Notifications\Courses\AddedToCourse;
use App\Settings\Settings;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class CourseSettingsTest extends CoursesTestCase
{
    /** @return array<string, array{SiteRole}> */
    public static function managers(): array
    {
        return ['admin' => [SiteRole::Admin], 'manager' => [SiteRole::Manager]];
    }

    #[DataProvider('managers')]
    public function test_managers_create_a_draft_course_with_its_first_sections(SiteRole $role): void
    {
        $category = Category::factory()->create();

        Livewire::actingAs($this->siteUser($role))->test(CreateCourse::class)
            ->set('form.title', 'Marine Biology')->set('form.code', 'BIO-101')->set('form.category_id', (string) $category->id)
            ->call('save')
            ->assertHasNoErrors()
            ->assertRedirect(route('courses.participants', Course::sole()));

        $course = Course::sole();
        $this->assertFalse($course->is_published);
        $this->assertFalse($course->self_enrolment);
        $this->assertSame(['General', 'Section 1', 'Section 2', 'Section 3', 'Section 4'], $course->sections->pluck('title')->all());
        $this->assertDatabaseHas('audit_events', ['name' => 'course.created', 'course_id' => $course->id]);
    }

    public function test_the_create_page_points_to_categories_when_there_are_none(): void
    {
        $this->actingAs($this->siteUser(SiteRole::Manager));

        $this->get(route('courses.create'))->assertOk()->assertSee(route('admin.categories'))->assertDontSee('Create course');

        Category::factory()->create();
        $this->get(route('courses.create'))->assertOk()->assertSee('Create course');
    }

    public function test_nobody_else_can_create_a_course(): void
    {
        $course = $this->course();

        foreach ([$this->enrolled($course, CourseRole::Teacher), $this->enrolled($course, CourseRole::Assistant), $this->enrolled($course, CourseRole::Student), User::factory()->create()] as $person) {
            $this->actingAs($person)->get(route('courses.create'))->assertForbidden();
            Livewire::actingAs($person)->test(CreateCourse::class)->assertForbidden();
        }

        $this->assertDatabaseCount('courses', 1);
    }

    public function test_someone_demoted_while_the_form_is_open_cannot_create_a_course(): void
    {
        $manager = $this->siteUser(SiteRole::Manager);
        $page = Livewire::actingAs($manager)->test(CreateCourse::class)->set('form.title', 'T');
        $manager->forceFill(['site_role' => SiteRole::Member])->save();

        $page->call('save')->assertForbidden();
        $this->assertDatabaseEmpty('courses');
    }

    public function test_course_details_are_validated(): void
    {
        $this->course(['code' => 'USED']);
        $this->course(['code' => 'BINNED'])->delete();

        $page = Livewire::actingAs($this->siteUser(SiteRole::Admin))->test(CreateCourse::class);

        $page->call('save')->assertHasErrors(['form.title', 'form.code', 'form.category_id']);
        $page->set('form.code', 'USED')->call('save')->assertHasErrors(['form.code' => 'unique']);
        $page->set('form.code', 'BINNED')->call('save')->assertHasErrors(['form.code' => 'unique']);
        $page->set('form.category_id', '999')->call('save')->assertHasErrors(['form.category_id' => 'exists']);
        $page->set('form.title', str_repeat('a', 201))->call('save')->assertHasErrors(['form.title' => 'max']);
        $page->set('form.starts_at', '2026-05-02T09:00')->set('form.ends_at', '2026-05-02T09:00')->call('save')->assertHasErrors(['form.ends_at' => 'after']);
        $page->set('form.starts_at', 'tomorrow')->call('save')->assertHasErrors(['form.starts_at' => 'date_format']);

        $this->assertSame(2, Course::withTrashed()->count());
    }

    public function test_a_course_can_have_only_one_of_its_two_dates(): void
    {
        $course = $this->course();
        $page = Livewire::actingAs($this->siteUser(SiteRole::Admin))->test(EditCourse::class, ['course' => $course]);

        $page->set('form.starts_at', '')->set('form.ends_at', '2026-05-02T09:00')->call('save')->assertHasNoErrors();
        $this->assertNull($course->refresh()->starts_at);
        $this->assertNotNull($course->ends_at);

        $page->set('form.starts_at', '2026-05-01T09:00')->set('form.ends_at', '')->call('save')->assertHasNoErrors();
        $this->assertNotNull($course->refresh()->starts_at);
        $this->assertNull($course->ends_at);
    }

    public function test_dates_are_typed_in_the_persons_timezone_and_stored_in_utc(): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $teacher->forceFill(['timezone' => 'Asia/Manila'])->save();

        Livewire::actingAs($teacher)->test(EditCourse::class, ['course' => $course])
            ->set('form.starts_at', '2026-05-02T09:00')->call('save')->assertHasNoErrors();

        $this->assertDatabaseHas('courses', ['id' => $course->id, 'starts_at' => '2026-05-02 01:00:00']);
        Livewire::actingAs($teacher)->test(EditCourse::class, ['course' => $course->fresh()])->assertSet('form.starts_at', '2026-05-02T09:00');
    }

    public function test_a_teacher_edits_details_but_not_the_category(): void
    {
        $this->course(['code' => 'TAKEN']);
        $course = $this->course(['title' => 'Old', 'code' => 'KEEP']);
        $other = Category::factory()->create();

        Livewire::actingAs($this->enrolled($course, CourseRole::Teacher))->test(EditCourse::class, ['course' => $course])
            ->assertSeeInOrder(['Course full name', 'Course short name', 'Course category', 'Course visibility'])
            ->assertDontSeeHtml('wire:model="form.category_id"')
            ->set('form.title', 'New')->set('form.code', 'TAKEN')->set('form.category_id', (string) $other->id)
            ->call('save')->assertHasErrors(['form.code' => 'unique'])
            ->set('form.code', 'CHANGED')->call('save')->assertHasNoErrors();

        $course->refresh();
        $this->assertSame(['New', 'CHANGED'], [$course->title, $course->code]);
        $this->assertNotSame($other->id, $course->category_id);
        $this->assertDatabaseHas('audit_events', ['name' => 'course.updated', 'course_id' => $course->id]);
    }

    public function test_a_manager_changes_the_code_and_category(): void
    {
        $course = $this->course();
        $other = Category::factory()->create();

        Livewire::actingAs($this->siteUser(SiteRole::Manager))->test(EditCourse::class, ['course' => $course])
            ->set('form.code', 'CHANGED')->set('form.category_id', (string) $other->id)
            ->call('save')->assertHasNoErrors();

        $this->assertSame('CHANGED', $course->refresh()->code);
        $this->assertSame($other->id, $course->category_id);
    }

    public function test_only_people_who_teach_the_course_open_its_settings(): void
    {
        $course = $this->course();
        $draft = $this->course(['is_published' => false]);

        $this->actingAs($this->enrolled($course, CourseRole::Teacher))->get(route('courses.edit', $course))->assertOk();
        $this->actingAs($this->siteUser(SiteRole::Manager))->get(route('courses.edit', $draft))->assertOk();
        $this->actingAs($this->enrolled($draft, CourseRole::Student))->get(route('courses.edit', $draft))->assertNotFound();

        foreach ([$this->enrolled($course, CourseRole::Assistant), $this->enrolled($course, CourseRole::Student), $this->enrolled($course, CourseRole::Teacher, ended: true), $this->enrolled($draft, CourseRole::Teacher), User::factory()->create()] as $person) {
            $this->assertContains($this->actingAs($person)->get(route('courses.edit', $course))->status(), [403, 404]);
        }
    }

    /** @return array<string, array{string}> */
    public static function actions(): array
    {
        return array_map(fn (string $name): array => [$name], array_combine(
            $names = ['save', 'saveCover', 'removeCover', 'publish', 'unpublish', 'openSelfEnrolment', 'closeSelfEnrolment', 'delete'],
            $names,
        ));
    }

    #[DataProvider('actions')]
    public function test_every_settings_action_is_refused_once_someone_stops_teaching(string $action): void
    {
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $before = $course->fresh()->getAttributes();

        $page = Livewire::actingAs($teacher)->test(EditCourse::class, ['course' => $course])->set('form.title', 'Changed');
        $course->enrolments()->update(['role' => CourseRole::Assistant]);
        $this->actingAs($teacher->fresh());

        $page->call($action)->assertForbidden();
        $this->assertSame($before, $course->fresh()->getAttributes());
    }

    public function test_a_teacher_cannot_delete_a_course(): void
    {
        $course = $this->course();

        Livewire::actingAs($this->enrolled($course, CourseRole::Teacher))->test(EditCourse::class, ['course' => $course])
            ->assertDontSee('Delete course')
            ->call('delete')->assertForbidden();

        $this->assertNotSoftDeleted($course);
    }

    #[DataProvider('managers')]
    public function test_managers_delete_a_course_and_its_page_is_gone(SiteRole $role): void
    {
        $course = $this->course();
        $student = $this->enrolled($course, CourseRole::Student);
        $manager = $this->siteUser($role);

        Livewire::actingAs($manager)->test(EditCourse::class, ['course' => $course])->call('delete')->assertRedirect(route('courses.index'));

        $this->assertSoftDeleted($course);
        $this->assertDatabaseHas('enrolments', ['user_id' => $student->id]);
        $this->assertDatabaseHas('audit_events', ['name' => 'course.deleted', 'course_id' => $course->id]);
        $this->actingAs($manager)->get(route('courses.edit', $course))->assertNotFound();
    }

    public function test_publishing_tells_waiting_students_once(): void
    {
        $course = $this->course(['is_published' => false]);
        $student = $this->enrolled($course, CourseRole::Student);
        $suspended = $this->enrolled($course, CourseRole::Student);
        $suspended->forceFill(['suspended_at' => now()])->save();
        $gone = $this->enrolled($course, CourseRole::Student, ended: true);
        $teacher = $this->enrolled($course, CourseRole::Teacher);

        $page = Livewire::actingAs($teacher)->test(EditCourse::class, ['course' => $course]);
        $page->call('publish')->assertHasNoErrors();
        $this->assertTrue($course->refresh()->is_published);
        $page->call('unpublish');
        $this->assertFalse($course->refresh()->is_published);
        $page->call('publish');

        $this->assertCount(1, $student->notifications);
        $this->assertSame(AddedToCourse::TYPE, $student->notifications->first()->type);
        $this->assertCount(0, $suspended->notifications);
        $this->assertCount(0, $gone->notifications);
        $this->assertCount(0, $teacher->notifications);
    }

    public function test_joining_by_key_makes_a_new_random_key_each_time_and_is_never_logged(): void
    {
        $course = $this->course();
        $page = Livewire::actingAs($this->enrolled($course, CourseRole::Teacher))->test(EditCourse::class, ['course' => $course]);

        $page->call('openSelfEnrolment');
        $first = $course->refresh()->enrolment_key;
        $this->assertTrue($course->self_enrolment);
        $this->assertMatchesRegularExpression('/^[A-HJKMNP-Z2-9]{8}$/', $first);
        $page->assertSee($first);

        $page->call('openSelfEnrolment');
        $this->assertNotSame($first, $second = $course->refresh()->enrolment_key);

        $page->call('closeSelfEnrolment');
        $this->assertFalse($course->refresh()->self_enrolment);
        $this->assertNull($course->enrolment_key);

        $log = DB::table('audit_events')->pluck('data')->join('');
        $this->assertStringContainsString('self_enrolment', $log);
        $this->assertStringNotContainsString($first, $log);
        $this->assertStringNotContainsString($second, $log);
        $this->assertStringNotContainsString('eyJ', $log); // nor the encrypted form
    }

    public function test_a_cover_image_can_be_added_replaced_and_removed(): void
    {
        Storage::fake('local');
        $course = $this->course();
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $page = Livewire::actingAs($teacher)->test(EditCourse::class, ['course' => $course]);

        $page->set('cover', UploadedFile::fake()->image('first.png'))->call('saveCover')->assertHasNoErrors();
        $page->set('cover', UploadedFile::fake()->image('second.jpg'))->call('saveCover')->assertHasNoErrors();

        $file = $course->files()->sole();
        $this->assertSame('cover', $file->collection);
        $this->assertSame('second.jpg', $file->name);

        $page->call('removeCover');
        $this->assertCount(0, $course->files()->get());
    }

    public function test_the_cover_shows_to_everyone_who_sees_the_course_in_the_list(): void
    {
        Storage::fake('local');
        $course = $this->course(['self_enrolment' => true]);
        Livewire::actingAs($this->enrolled($course, CourseRole::Teacher))->test(EditCourse::class, ['course' => $course])
            ->set('cover', UploadedFile::fake()->image('cover.png'))->call('saveCover')->assertHasNoErrors();
        $url = route('files.show', $course->files()->sole());

        $this->actingAs(User::factory()->create())->get(route('courses.index'))->assertSee($url);
        $this->get($url)->assertOk();

        $course->update(['is_published' => false]);
        $this->get($url)->assertNotFound();
    }

    public function test_a_cover_must_be_a_raster_image_within_the_size_limit(): void
    {
        Storage::fake('local');
        Settings::set('max_upload_mb', 1);
        $course = $this->course();
        $page = Livewire::actingAs($this->enrolled($course, CourseRole::Teacher))->test(EditCourse::class, ['course' => $course]);

        $page->call('saveCover')->assertHasErrors(['cover' => 'required']);
        $page->set('cover', UploadedFile::fake()->createWithContent('x.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'))->call('saveCover')->assertHasErrors('cover');
        $page->set('cover', UploadedFile::fake()->createWithContent('x.html', '<html></html>'))->call('saveCover')->assertHasErrors('cover');
        $page->set('cover', UploadedFile::fake()->image('big.png')->size(1025))->call('saveCover')->assertHasErrors('cover');

        $this->assertCount(0, $course->files()->get());
    }
}
