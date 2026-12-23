<?php

namespace Tests\Feature\AdminCourses;

use App\Backups\Backups;
use App\Backups\RestoreCourse;
use App\Backups\Writer;
use App\Courses\Categories;
use App\Enums\CourseRole;
use App\Livewire\Admin\CategoryManager;
use App\Livewire\Admin\Courses\CategoryForm;
use App\Livewire\Admin\Courses\CourseBackups;
use App\Livewire\Admin\Courses\RestoreBackup;
use App\Livewire\Courses\CreateCourse;
use App\Models\AuditEvent;
use App\Models\Backup;
use App\Models\Category;
use App\Models\Course;
use App\Models\User;
use App\Settings\Settings;
use App\Support\Navigation;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use Tests\TestCase;

class ScreensTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        Notification::fake();
    }

    public function test_each_page_opens_for_the_right_people_only(): void
    {
        $course = Course::factory()->create();
        $people = [
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'teacher' => User::factory()->enrolledIn($course, CourseRole::Teacher)->create(),
            'assistant' => User::factory()->enrolledIn($course, CourseRole::Assistant)->create(),
            'student' => User::factory()->enrolledIn($course)->create(),
            'other' => User::factory()->create(),
        ];
        $pages = [
            [route('admin.courses'), ['admin', 'manager']],
            [route('admin.categories.create'), ['admin', 'manager']],
            [route('admin.categories.edit', $course->category), ['admin', 'manager']],
            [route('admin.backups'), ['admin', 'manager']],
            [route('admin.restore'), ['admin', 'manager']],
            [route('admin.mail'), ['admin']],
            [route('admin.tasks'), ['admin']],
            [route('courses.backups', $course), ['admin', 'manager', 'teacher']],
        ];

        foreach ($pages as [$url, $roles]) {
            auth()->logout();
            $this->get($url)->assertRedirect(route('login'));

            foreach ($people as $role => $person) {
                $response = $this->actingAs($person)->get($url);
                in_array($role, $roles, true) ? $response->assertOk() : $this->assertContains($response->status(), [403, 404], "$role $url");
            }
        }

        $labels = array_column(Navigation::admin($people['manager']), 'label');
        $this->assertContains('Restore a course', $labels);
        $this->assertNotContains('Scheduled tasks', $labels);
    }

    public function test_a_teacher_backs_up_content_and_never_gets_people(): void
    {
        $course = Course::factory()->create();
        $teacher = User::factory()->enrolledIn($course, CourseRole::Teacher)->create();
        $this->actingAs($teacher);

        Livewire::test(CourseBackups::class, ['course' => $course])->assertDontSee('Include enrolled people')
            ->call('start')->assertHasNoErrors()->assertSee('Download');
        $own = Backup::sole();
        $this->assertSame('done', $own->status);
        $this->assertFalse($own->hasPeople());
        $this->get(route('backups.download', $own))->assertOk()->assertHeader('Content-Type', 'application/zip');
        $this->assertSame(1, AuditEvent::where('name', 'backup.downloaded')->count());

        Livewire::test(CourseBackups::class, ['course' => $course])->set('people', true)->call('start')->assertForbidden();

        $full = Backups::start($course, User::factory()->admin()->create(), people: true);
        $elsewhere = Backups::start(Course::factory()->create(), null, people: false);

        foreach ([$full, $elsewhere] as $backup) {
            $this->get(route('backups.download', $backup))->assertNotFound();
        }

        Livewire::test(CourseBackups::class, ['course' => $course])->assertDontSee('Course and people')->call('delete', $full->id)->assertNotFound();
        $this->assertModelExists($full);

        Livewire::test(CourseBackups::class, ['course' => $course])->call('delete', $own->id);
        $this->assertModelMissing($own);
        Storage::disk('local')->assertMissing($own->path);

        $this->actingAs(User::factory()->enrolledIn($course)->create())->get(route('backups.download', $full))->assertNotFound();
    }

    public function test_grades_are_a_choice_that_only_comes_with_people(): void
    {
        $course = Course::factory()->create();
        $this->actingAs(User::factory()->manager()->create());

        Livewire::test(CourseBackups::class, ['course' => $course])->assertDontSee('Include grades')
            ->set('people', true)->assertSee('Include grades')->assertSet('grades', true)
            ->set('grades', false)->call('start')->assertHasNoErrors()->assertSee('Course and people, without grades');
        $this->assertSame(['people' => true, 'files' => true, 'grades' => false], Backup::sole()->options);

        // A second one waits until the first is done.
        Backup::sole()->update(['status' => 'running']);
        Livewire::test(CourseBackups::class, ['course' => $course])->assertSee('Being made')->assertDontSee('Delete this backup')
            ->call('start')->assertHasErrors('start');
    }

    public function test_an_uploaded_backup_becomes_a_new_course(): void
    {
        $manager = User::factory()->manager()->create();
        $student = User::factory()->create();
        $old = Course::factory()->hasSections(2)->create(['title' => 'Pottery', 'code' => 'POT-1']);
        $old->enrolments()->create(['user_id' => $student->id, 'role' => 'student']);
        Writer::write($old, $path = Storage::disk('local')->path('made.zip'), people: true, files: true);
        $upload = UploadedFile::fake()->createWithContent('made.zip', file_get_contents($path));

        $page = Livewire::actingAs($manager)->test(RestoreBackup::class)
            ->set('file', $upload)->call('check')->assertHasNoErrors()
            ->assertSet('title', 'Pottery (restored)')->assertSet('code', 'POT-1-2')->assertSee('2 sections')
            ->set('category_id', '')->set('code', 'POT-1')->call('restore')->assertHasErrors(['category_id', 'code'])
            ->set('category_id', (string) $old->category_id)->set('code', 'POT-2')->set('people', true)
            ->call('restore')->assertHasNoErrors()->assertSee('is restored');

        $new = Course::firstWhere('code', 'POT-2');
        $page->assertSeeHtml(route('courses.show', $new));
        $this->assertFalse($new->is_published);
        $this->assertSame(2, $new->sections()->count());
        $this->assertSame([$student->id], $new->enrolments()->pluck('user_id')->all());
        $this->assertSame([], Storage::disk('local')->files('backups/uploads'));
        $this->assertSame($manager->id, AuditEvent::where('name', 'course.restored')->sole()->user_id);
        $this->assertSame($manager->id, auth()->id());
    }

    public function test_a_backup_on_this_site_goes_back_into_its_own_category(): void
    {
        $course = Course::factory()->create();
        $this->actingAs($admin = User::factory()->admin()->create());
        $backup = Backups::start($course, $admin, people: false);

        Livewire::withQueryParams(['backup' => $backup->id])->test(RestoreBackup::class)
            ->assertSet('category_id', (string) $course->category_id)->call('restore')->assertHasNoErrors()->assertSee('Go to the new course');
    }

    public function test_a_new_course_starts_in_the_category_that_was_open(): void
    {
        $this->actingAs(User::factory()->manager()->create());
        [$first, $second] = Category::factory()->count(2)->create()->all();
        Settings::set('course_default_category', $first->id);

        Livewire::withQueryParams(['category' => $second->id])->test(CreateCourse::class)->assertSet('form.category_id', (string) $second->id);
        Livewire::withQueryParams(['category' => 999])->test(CreateCourse::class)->assertSet('form.category_id', (string) $first->id);
    }

    public function test_other_files_are_refused_and_not_kept(): void
    {
        $zip = new \ZipArchive;
        $zip->open($path = Storage::disk('local')->path('other.zip'), \ZipArchive::CREATE);
        $zip->addFromString('readme.txt', 'hello');
        $zip->close();

        foreach ([UploadedFile::fake()->createWithContent('other.zip', file_get_contents($path)), UploadedFile::fake()->createWithContent('page.html', '<b>x</b>')] as $file) {
            Livewire::actingAs(User::factory()->admin()->create())->test(RestoreBackup::class)
                ->set('file', $file)->call('check')->assertHasErrors('file')->assertSet('path', null);
        }

        $this->assertSame([], Storage::disk('local')->files('backups/uploads'));
        $this->assertNull(RestoreCourse::state(auth()->user()));
    }

    public function test_someone_who_lost_the_right_does_not_get_their_course(): void
    {
        $course = Course::factory()->create();
        $by = User::factory()->manager()->create();
        $backup = Backups::start($course, $by, people: false);
        $by->forceFill(['site_role' => 'member'])->save();

        try {
            RestoreCourse::dispatch($by, $backup->refresh()->path, ['title' => 'New', 'code' => 'NEW', 'category_id' => $course->category_id], false, false);
            $this->fail('It was restored.');
        } catch (AuthorizationException) {
        }

        $this->assertSame(1, Course::count());
        $this->assertSame('failed', RestoreCourse::state($by)['status']);
    }

    public function test_a_category_is_added_and_edited(): void
    {
        $top = Category::factory()->create(['name' => 'Science', 'idnumber' => 'SCI']);
        $this->actingAs(User::factory()->manager()->create());

        Livewire::withQueryParams(['parent' => $top->id])->test(CategoryForm::class)->assertSet('parent', (string) $top->id)
            ->call('save')->assertHasErrors('name')
            ->set('name', 'Biology')->set('idnumber', 'SCI')->call('save')->assertHasErrors('idnumber')
            ->set('idnumber', '')->set('description', 'Living things')->call('save')->assertHasNoErrors()->assertRedirect();
        $biology = Category::firstWhere('name', 'Biology');
        $this->assertSame([$top->id, null, 'Living things'], [$biology->parent_id, $biology->idnumber, $biology->description]);

        Livewire::test(CategoryForm::class, ['category' => $top])->assertDontSee('Science / Biology')
            ->set('parent', (string) $biology->id)->call('save')->assertHasErrors('parent')
            ->set('parent', '')->set('name', 'Sciences')->call('save')->assertHasNoErrors();
        $this->assertSame('Sciences', $top->fresh()->name);
        $this->assertSame(['category.created', 'category.updated'], AuditEvent::where('name', 'like', 'category.%')->pluck('name')->all());
    }

    public function test_hiding_a_category_hides_its_courses_and_showing_brings_back_only_those(): void
    {
        $top = Category::factory()->create();
        $inner = Category::factory()->create(['parent_id' => $top->id]);
        $open = Course::factory()->for($inner)->create(['is_published' => true]);
        $draft = Course::factory()->for($inner)->create(['is_published' => false]);
        $moved = Course::factory()->create(['is_published' => true]);
        $student = User::factory()->enrolledIn($open)->create();
        $page = Livewire::actingAs(User::factory()->manager()->create())->test(CategoryManager::class);

        $page->call('hideCategory', $top->id)->assertHasNoErrors();
        $this->assertFalse($open->fresh()->is_published);
        $this->actingAs($student)->get(route('courses.show', $open))->assertNotFound();
        $this->assertArrayNotHasKey($top->id, Categories::options());
        $this->assertArrayNotHasKey($inner->id, Categories::options());

        $this->actingAs(User::factory()->manager()->create());
        $this->assertArrayHasKey($top->id, Categories::options());
        Livewire::test(CategoryManager::class)
            ->call('showCategory', $inner->id)->assertHasErrors('category')
            ->call('showCourse', $draft->id)
            ->set('picked', [(string) $moved->id])->set('moveTo', (string) $top->id)->call('moveCourses')->assertHasNoErrors();
        $this->assertFalse($draft->fresh()->is_published);
        $this->assertFalse($moved->fresh()->is_published);
        $this->assertSame($top->id, $moved->fresh()->category_id);

        // Someone hides one by hand, so it stays hidden.
        Livewire::test(CategoryManager::class)->call('hideCourse', $draft->id)->call('showCategory', $top->id)->assertHasNoErrors();
        $this->assertTrue($open->fresh()->is_published);
        $this->assertTrue($moved->fresh()->is_published);
        $this->assertFalse($draft->fresh()->is_published);
        $this->assertFalse($open->fresh()->hidden_by_category);
    }

    public function test_courses_are_found_moved_deleted_and_brought_back(): void
    {
        $here = Category::factory()->create(['name' => 'Arts']);
        $there = Category::factory()->create(['name' => 'Sports']);
        [$dance, $drawing] = [Course::factory()->for($here)->create(['title' => 'Dance']), Course::factory()->for($here)->create(['title' => 'Drawing'])];
        $rowing = Course::factory()->for($there)->create(['title' => 'Rowing']);

        $page = Livewire::actingAs(User::factory()->manager()->create())->test(CategoryManager::class)
            ->call('choose', $here->id)->assertSee(['Dance', 'Drawing'])->assertDontSee('Rowing')
            ->set('search', 'row')->assertSee('Rowing')->assertDontSee('Dance')
            ->set('search', '')->call('showDetails', $dance->id)->assertSee('Enrolled users')
            ->call('moveCourses')->assertHasErrors('picked')
            ->set('picked', [(string) $dance->id])->set('moveTo', '999')->call('moveCourses')->assertHasErrors('moveTo');

        $page->call('deleteCourse', $drawing->id)->assertDontSee('Drawing')->set('status', 'deleted')->assertSee('Drawing')
            ->call('restoreCourse', $drawing->id);
        $this->assertNotSoftDeleted($drawing);

        $page->call('askDelete', $here->id)->call('deleteCategory')->assertHasErrors('category')
            ->set('deleteInto', (string) $here->id)->call('deleteCategory')->assertHasErrors('category')
            ->set('deleteInto', (string) $there->id)->call('deleteCategory')->assertHasNoErrors();
        $this->assertModelMissing($here);
        $this->assertEqualsCanonicalizing([$dance->id, $drawing->id, $rowing->id], $there->courses()->pluck('id')->all());
    }

    public function test_categories_sort_by_name_or_id_number(): void
    {
        foreach (['Year 10' => 'B', 'art' => null, 'Year 9' => 'c'] as $name => $number) {
            Category::factory()->create(['name' => $name, 'idnumber' => $number]);
        }

        $page = Livewire::actingAs(User::factory()->manager()->create())->test(CategoryManager::class);

        foreach ([
            [['art', 'Year 9', 'Year 10'], 'name', false],
            [['Year 10', 'Year 9', 'art'], 'name', true],
            [['Year 10', 'Year 9', 'art'], 'idnumber', false],
            [['Year 9', 'Year 10', 'art'], 'idnumber', true], // without a number: last either way
        ] as [$order, $by, $down]) {
            $page->call('sortCategories', null, $by, $down);
            $this->assertSame($order, Category::orderBy('position')->pluck('name')->all());
        }

        $page->call('sortCategories', null, 'password')->assertStatus(422);
    }

    public function test_showing_a_category_leaves_what_was_hidden_inside_it(): void
    {
        $top = Category::factory()->create();
        $archive = Category::factory()->create(['parent_id' => $top->id]);
        $old = Course::factory()->for($archive)->create(['is_published' => true]);
        $deep = Course::factory()->for(Category::factory()->create(['parent_id' => $archive->id]))->create(['is_published' => true]);
        $open = Course::factory()->for($top)->create(['is_published' => true]);
        $this->actingAs(User::factory()->manager()->create());

        Livewire::test(CategoryManager::class)->call('hideCategory', $archive->id)->call('hideCategory', $top->id)
            ->assertSee('Hidden by the category around it')->call('showCategory', $top->id)->assertHasNoErrors();
        $this->assertSame([true, false], [$top->fresh()->visible, $archive->fresh()->visible]);
        $this->assertTrue($open->fresh()->is_published);
        $this->assertFalse($old->fresh()->is_published);
        $this->assertFalse($deep->fresh()->is_published);

        // Publishing a course two levels down does not get round it.
        Livewire::test(CategoryManager::class)->call('showCourse', $deep->id);
        $this->assertFalse($deep->fresh()->is_published);

        Livewire::test(CategoryManager::class)->call('showCategory', $archive->id)->assertHasNoErrors();
        $this->assertTrue($old->fresh()->is_published);
        $this->assertTrue($deep->fresh()->is_published);
    }

    public function test_courses_follow_a_category_that_moves_and_a_deleted_course_that_returns(): void
    {
        [$hidden, $shown] = [Category::factory()->create(['visible' => false]), Category::factory()->create()];
        $moving = Category::factory()->create(['parent_id' => $shown->id]);
        $course = Course::factory()->for($moving)->create(['is_published' => true]);
        $this->actingAs(User::factory()->manager()->create());

        Livewire::test(CategoryForm::class, ['category' => $moving])->set('parent', (string) $hidden->id)->call('save')->assertHasNoErrors();
        $this->assertFalse($course->fresh()->is_published);
        Livewire::test(CategoryForm::class, ['category' => $moving->fresh()])->set('parent', (string) $shown->id)->call('save')->assertHasNoErrors();
        $this->assertTrue($course->fresh()->is_published);

        $course->delete();
        Livewire::test(CategoryManager::class)->call('hideCategory', $moving->id)->call('restoreCourse', $course->id);
        $this->assertFalse($course->fresh()->is_published);
    }

    public function test_the_list_of_backups_costs_the_same_however_long_it_is(): void
    {
        $course = Course::factory()->create();
        $teacher = User::factory()->enrolledIn($course, CourseRole::Teacher)->create();
        $count = function (int $backups) use ($course, $teacher): int {
            foreach (range(1, $backups) as $ignored) {
                (new Backup)->forceFill(['course_id' => $course->id, 'created_by' => $teacher->id, 'status' => 'done', 'size' => 1, 'options' => ['people' => false]])->save();
            }

            DB::enableQueryLog();
            DB::flushQueryLog();
            Livewire::actingAs($teacher->fresh())->test(CourseBackups::class, ['course' => $course])->assertSee('Download');

            return count(DB::getQueryLog());
        };

        $count(1); // fills the caches of settings and the like
        $this->assertSame($count(1), $count(10));
    }
}
