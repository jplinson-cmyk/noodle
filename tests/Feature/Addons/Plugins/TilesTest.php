<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Tiles\Livewire\Settings;
use Addons\Tiles\Models\CourseTiles;
use Addons\Tiles\Models\Tile;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Content\Outline;
use App\Content\SubsectionType;
use App\Courses\ImportContent;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Section;
use App\Models\User;
use App\People\RoleSwitch;
use App\Support\Navigation;
use DOMDocument;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Livewire;
use Tests\AddonTestCase;

/** No people are kept, so there is nothing about "Your data", erasing or "Reset course" here. */
class TilesTest extends AddonTestCase
{
    protected string $addon = 'tiles';

    private Course $course;

    private Section $section;

    private User $teacher;

    private User $assistant;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Rivers', 'format_options' => ['layout' => 'one']]);
        Section::factory()->for($this->course)->create(['title' => '', 'position' => 0]);
        $this->section = Section::factory()->for($this->course)->create(['title' => 'Springs', 'position' => 1]);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    public function test_the_tables_come_and_go(): void
    {
        $with = array_column(Schema::getTables(), 'name');
        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertEqualsCanonicalizing(['tiles_courses', 'tiles_sections'], array_values(array_diff($with, array_column(Schema::getTables(), 'name'))));
    }

    public function test_who_may_open_the_settings(): void
    {
        $page = route('tiles.settings', $this->course);
        $elsewhere = User::factory()->enrolledIn(Course::factory()->create())->create();

        $this->get($page)->assertRedirect(route('login'));

        foreach ([[$this->student, 403], [$elsewhere, 404], [$this->assistant, 403], [$this->teacher, 200], [User::factory()->admin()->create(), 200]] as [$person, $status]) {
            $this->actingAs($person)->get($page)->assertStatus($status);
            $this->assertSame($status === 200, in_array('tiles.settings', array_column(Navigation::course($this->course, $person), 'route'), true));
        }

        $this->course->delete();
        $this->get($page)->assertNotFound();
    }

    public function test_every_action_asks_again(): void
    {
        $actions = [['turn', true], ['showOneSection'], ['edit', $this->section->id], ['save']];
        $this->course->update(['format_options' => null]);
        $open = fn () => Livewire::actingAs($this->teacher)->test(Settings::class, ['course' => $this->course])->call('edit', $this->section->id);
        $pages = array_map($open, $actions);

        // The role ends while the page is open.
        $this->teacher->enrolments()->update(['role' => CourseRole::Assistant]);
        $this->actingAs($this->teacher->fresh());
        foreach ($actions as $i => $action) {
            $pages[$i]->call(...$action)->assertForbidden();
        }

        $this->teacher->enrolments()->update(['role' => CourseRole::Teacher]);
        $this->teacher->refresh();
        $pages = array_map($open, $actions);
        $this->course->delete();
        foreach ($actions as $i => $action) {
            $pages[$i]->call(...$action)->assertNotFound();
        }

        $this->assertSame([0, 0, null], [CourseTiles::count(), Tile::count(), $this->course->fresh()->format_options]);
    }

    public function test_from_the_settings_to_the_tiles(): void
    {
        $this->course->update(['format_options' => ['layout' => 'all', 'activity_id' => 7]]);
        Activity::factory()->count(2)->for($this->section)->create();

        $page = Livewire::actingAs($this->teacher)->test(Settings::class, ['course' => $this->course])
            ->assertSee(['Tiles are off', 'Springs'])->assertDontSee('The tiles do not show yet')
            ->call('turn', true)->assertSee(['Tiles are on', 'The tiles do not show yet', 'Show one section per page']);
        $this->assertList();

        $this->actingAs($this->teacher);
        $page->call('showOneSection')->assertDontSee('The tiles do not show yet')->call('showOneSection');
        $this->assertSame(['layout' => 'one', 'activity_id' => 7], $this->course->fresh()->format_options);

        $page->call('edit', $this->section->id)->assertSet('icon', 'book-open')->assertSet('colour', 'resource')->assertSee('Icon and colour')
            ->set('icon', 'map')->set('colour', 'assessment')->call('save')->assertHasNoErrors()
            ->call('edit', $this->section->id)->assertSet('icon', 'map')->assertSet('colour', 'assessment');

        $this->assertTiles()->assertSee(['Springs', '2 activities', 'text-kind-assessment'])->assertSee($this->link($this->section), false);
        $this->assertSame(['course.updated', 'tiles.turned_on'], AuditEvent::where('course_id', $this->course->id)->where('name', '!=', 'course.viewed')->orderBy('name')->pluck('name')->all());

        $this->actingAs($this->teacher);
        $page->call('turn', false)->assertSee('Tiles are off');
        $this->assertList();
        $this->assertSame('map', Tile::sole()->icon);
    }

    public function test_a_course_with_one_activity_says_that_tiles_do_nothing(): void
    {
        $activity = Activity::factory()->for($this->section)->create();
        $this->course->update(['format' => 'single', 'format_options' => ['layout' => 'all', 'activity_id' => $activity->id]]);
        $this->on();

        $this->actingAs($this->student)->get(route('courses.show', $this->course))->assertRedirect(route('activities.show', $activity));
        $this->actingAs($this->teacher)->get(route('tiles.settings', $this->course))->assertOk()
            ->assertSee(['Tiles do nothing in this course', route('courses.edit', $this->course)])->assertDontSee('The tiles do not show yet');

        $this->course->update(['format' => 'sections']);
        $this->get(route('tiles.settings', $this->course))->assertSee('The tiles do not show yet')->assertDontSee('Tiles do nothing in this course');
    }

    public function test_a_wrong_icon_colour_or_section_is_refused(): void
    {
        $page = Livewire::actingAs($this->teacher)->test(Settings::class, ['course' => $this->course])->call('edit', $this->section->id);
        $page->set('icon', '../../secret')->call('save')->assertHasErrors('icon');
        $page->set('icon', 'trash')->call('save')->assertHasErrors('icon'); // a real icon, but not on the list
        $page->set('icon', 'map')->set('colour', 'red')->call('save')->assertHasErrors('colour');

        $general = $this->course->sections()->where('position', 0)->sole();
        foreach ([Section::factory()->create()->id, $general->id, 0] as $id) {
            $page->call('edit', $id)->assertNotFound();
            $page = Livewire::test(Settings::class, ['course' => $this->course])->call('edit', $this->section->id);
        }

        Livewire::test(Settings::class, ['course' => $this->course])->call('save')->assertNotFound(); // no section was opened

        foreach (['sectionId' => $general->id, 'course' => 999] as $property => $value) {
            try {
                $page->set($property, $value);
                $this->fail("{$property} is not locked.");
            } catch (CannotUpdateLockedPropertyException) {
                $this->addToAssertionCount(1);
            }
        }

        $this->assertSame(0, Tile::count());
    }

    public function test_two_teachers_at_the_same_time_leave_one_choice(): void
    {
        $pages = array_map(fn () => Livewire::actingAs($this->teacher)->test(Settings::class, ['course' => $this->course])->call('edit', $this->section->id), [1, 2]);

        foreach (['map', 'heart'] as $i => $icon) {
            $pages[$i]->call('turn', true)->set('icon', $icon)->call('save')->assertHasNoErrors();
        }

        $this->assertSame('heart', Tile::sole()->icon);
        $this->assertTrue(CourseTiles::sole()->is_on);

        // Somebody deleted the section while the dialog was open.
        $this->section->delete();
        $pages[0]->call('save')->assertNotFound();
    }

    public function test_a_tile_shows_where_the_keyboard_is_and_the_dialog_has_a_name(): void
    {
        $this->on();
        $this->assertTiles()->assertSee('has-focus-visible:outline-2', false);
        $this->actingAs($this->teacher)->get(route('tiles.settings', $this->course))->assertOk()->assertSee('aria-label="Icon and colour"', false);
    }

    public function test_when_the_tiles_are_off_the_page_is_as_without_the_plugin(): void
    {
        CourseTiles::create(['course_id' => $this->course->id, 'is_on' => false]);
        $text = fn () => preg_replace('/\s+/', ' ', $this->page($this->assertList()->getContent())->getElementsByTagName('main')->item(0)->textContent);
        $off = $text();

        app()->instance('noodle.modules', array_slice(app('noodle.modules'), 0, -1));
        $this->assertStringContainsString('Springs', $off);
        $this->assertSame($text(), $off);
    }

    public function test_the_list_shows_in_edit_mode_and_a_section_has_its_own_page(): void
    {
        $this->on();

        foreach ([$this->student, $this->assistant, $this->teacher, User::factory()->admin()->create()] as $person) {
            $this->assertTiles($person);
        }

        $this->withSession(['edit_mode' => true]);
        $this->assertList($this->teacher)->assertSee('Add section');
        $this->assertTiles($this->assistant)->assertDontSee('Add section'); // the switch alone does nothing
        $this->assertTiles($this->student);

        $activity = Activity::factory()->for($this->section)->create(['title' => 'Read this']);
        $this->get(route('courses.show', [$this->course, 'section' => $this->section->id]))->assertOk()->assertSee('Read this')->assertDontSee($this->grid(), false);
    }

    public function test_people_outside_the_course_see_nothing(): void
    {
        $this->on();

        $this->get(route('courses.show', $this->course))->assertRedirect(route('login'));
        $this->actingAs(User::factory()->enrolledIn(Course::factory()->create())->create())->get(route('courses.show', $this->course))->assertNotFound();
    }

    public function test_a_hidden_section_is_only_there_for_staff(): void
    {
        $this->on();
        $hidden = Section::factory()->for($this->course)->hidden()->create(['title' => 'Secret delta']);

        $this->assertTiles($this->student)->assertDontSee('Secret delta');

        foreach ([$this->assistant, $this->teacher] as $person) {
            $this->assertTiles($person)->assertSee(['Secret delta', 'Hidden from students'])->assertSee($this->link($hidden), false);
        }
    }

    public function test_a_locked_section_says_why_and_has_no_link(): void
    {
        $this->on();
        $from = fn (bool $shown) => ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [
            ['type' => 'date', 'direction' => 'from', 'at' => now()->addYears(10)->toIso8601String(), 'show' => $shown],
        ]];
        $locked = Section::factory()->for($this->course)->create(['title' => 'Deep water', 'availability' => $from(true)]);
        Section::factory()->for($this->course)->create(['title' => 'Kept quiet', 'availability' => $from(false)]);
        Activity::factory()->count(3)->for($locked)->create();

        // The course index beside the page links to it too, so look at the tile alone.
        $tile = $this->tile($this->assertTiles($this->student)->assertDontSee('Kept quiet')->getContent(), $locked);
        $this->assertStringContainsString('Deep water', $tile);
        $this->assertStringContainsString('Not available unless:', $tile);
        $this->assertStringContainsString((string) now()->addYears(10)->year, $tile);
        $this->assertStringNotContainsString('<a ', $tile);
        $this->assertStringNotContainsString('activities', $tile);

        $tile = $this->tile($this->assertTiles($this->teacher)->assertSee('Kept quiet')->getContent(), $locked);
        $this->assertStringContainsString('Restricted', $tile);
        $this->assertStringContainsString('3 activities', $tile);
        $this->assertStringContainsString($this->link($locked), $tile);
    }

    public function test_the_numbers_are_those_of_the_list(): void
    {
        $make = fn (string $rule, ?Section $in = null) => Activity::factory()->for($in ?? $this->section)->create(['course_id' => $this->course->id, 'completion_rule' => $rule]);
        $subsection = Activity::factory()->for($this->section)->create(['type' => SubsectionType::KEY]);
        (new SubsectionType)->save($subsection, []);
        $done = [$make('manual'), $make('viewed', $subsection->fresh()->subsection)];
        $make('manual');
        $make('none');
        foreach ($done as $activity) {
            ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->student->id]);
        }
        $empty = Section::factory()->for($this->course)->create();
        Section::factory()->for($this->course)->create();
        $make('none', $empty);

        $numbers = function (User $person, bool $tiles): array {
            CourseTiles::updateOrCreate(['course_id' => $this->course->id], ['is_on' => $tiles]);
            $html = ($tiles ? $this->assertTiles($person) : $this->assertList($person))->getContent();

            return $this->course->sections()->where('position', '>', 0)->get()->map(function (Section $section) use ($html): array {
                preg_match_all('/\d+ activit(?:y|ies)|\d+ of \d+ done/', strip_tags($this->tile($html, $section)), $found);

                return $found[0];
            })->all();
        };

        $this->assertSame([['5 activities', '2 of 3 done'], ['1 activity'], ['0 activities']], $numbers($this->student, true));
        $this->assertSame($numbers($this->student, false), $numbers($this->student, true));
        $this->assertSame([['5 activities'], ['1 activity'], ['0 activities']], $numbers($this->teacher, true));

        $this->course->update(['completion_enabled' => false]);
        $this->assertSame([['5 activities'], ['1 activity'], ['0 activities']], $numbers($this->student, true));

        // A teacher who looks as a student gets the tiles of a student.
        $this->course->update(['completion_enabled' => true]);
        $this->actingAs($this->teacher);
        RoleSwitch::start($this->course, 'student');
        $this->assertTiles($this->teacher)->assertSee('0 of 3 done');
    }

    public function test_the_highlighted_section_and_this_week_are_named(): void
    {
        $this->on();
        $this->assertTiles()->assertDontSee('Highlighted');

        $this->section->update(['is_highlighted' => true]);
        $this->assertStringContainsString('Highlighted', $this->tile($this->assertTiles()->getContent(), $this->section));

        $this->course->update(['format' => 'weekly', 'starts_at' => now()->subDays(8)]);
        $second = Section::factory()->for($this->course)->create(['title' => '']);
        $html = $this->assertTiles()->assertDontSee('Highlighted')->getContent();
        $this->assertStringContainsString('This week', $this->tile($html, $second));
        $this->assertStringNotContainsString('This week', $this->tile($html, $this->section));
        $this->actingAs($this->teacher)->get(route('tiles.settings', $this->course))->assertOk()->assertSee($second->fresh()->title);
    }

    public function test_a_name_that_is_not_on_the_list_becomes_the_standard_one(): void
    {
        $this->on();
        Tile::create(['section_id' => $this->section->id, 'icon' => '../../layouts/app', 'colour' => '"><b>']);

        $this->assertTiles()->assertSee('text-kind-resource')->assertDontSee('"><b>', false);
        $this->actingAs($this->teacher)->get(route('tiles.settings', $this->course))->assertOk();
    }

    public function test_all_pages_open_when_the_course_is_empty(): void
    {
        $this->on();
        $this->course->sections()->delete();

        foreach ([$this->student, $this->teacher] as $person) {
            $this->actingAs($person)->get(route('courses.show', $this->course))->assertOk()->assertSee('This course is empty');
        }

        $this->get(route('tiles.settings', $this->course))->assertOk()->assertSee('This course has no sections yet.');
    }

    public function test_the_number_of_queries_does_not_grow_with_the_course(): void
    {
        $this->on();
        $count = function (User $person, string $page): int {
            $this->actingAs($person->fresh());
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->get(route($page, $this->course))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $all = fn () => [$count($this->student, 'courses.show'), $count($this->teacher, 'courses.show'), $count($this->teacher, 'tiles.settings')];
        Activity::factory()->for($this->section)->create();

        $all(); // warms anything loaded once
        $few = $all();
        Section::factory()->count(15)->for($this->course)->create()->each(function (Section $section): void {
            Activity::factory()->count(3)->for($section)->create();
            Tile::create(['section_id' => $section->id, 'icon' => 'map', 'colour' => 'other']);
        });
        $this->assertSame($few, $all());

        // One to ask whether they are on, one for the icons.
        CourseTiles::query()->update(['is_on' => false]);
        $this->assertSame($few[0] - 1, $count($this->student, 'courses.show'));
    }

    public function test_a_backup_keeps_the_switch_and_the_icons(): void
    {
        Storage::fake('local');
        $this->on();
        Section::factory()->for($this->course)->create(['title' => 'Delta']);
        Tile::create(['section_id' => $this->section->id, 'icon' => 'map', 'colour' => 'assessment']);
        $admin = User::factory()->admin()->create();
        $file = sys_get_temp_dir().'/tiles-'.uniqid().'.zip';

        try {
            foreach ([true, false] as $people) {
                Writer::write($this->course, $file, people: $people, files: false);
                $archive = Archive::open($file);
                [$copy] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY-'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();

                $this->assertTrue(CourseTiles::areOn($copy));
                $tiles = Tile::of($copy->sections()->where('position', '>', 0)->get());
                $this->assertSame([['map', 'assessment'], ['book-open', 'resource']], array_map(fn (Tile $tile) => [$tile->icon, $tile->colour], array_values($tiles)));
                $this->actingAs($admin)->get(route('courses.show', $copy))->assertOk()->assertSee($this->grid(), false)->assertSee('text-kind-assessment');
            }
        } finally {
            File::delete($file);
        }

        $this->assertSame(1, Tile::where('section_id', $this->section->id)->count());
    }

    public function test_a_copied_section_starts_with_the_standard_icon(): void
    {
        $this->on();
        Activity::factory()->for($this->section)->page()->create(['title' => 'Read this']);
        Tile::create(['section_id' => $this->section->id, 'icon' => 'map', 'colour' => 'assessment']);

        $copy = Outline::duplicateSection($this->section->fresh());
        $elsewhere = Course::factory()->create();
        Section::factory()->for($elsewhere)->create(['title' => '', 'position' => 0]);
        $this->actingAs($this->teacher);
        ImportContent::run($this->course, $elsewhere, [$this->section->id], $this->section->activities()->pluck('id')->all(), ['names' => true, 'visibility' => true, 'groups' => false, 'gradebook' => false]);
        $there = $elsewhere->sections()->where('title', 'Springs')->sole();

        $this->assertSame([$this->section->id], Tile::pluck('section_id')->all());
        $this->assertStringContainsString('text-kind-resource', $this->tile($this->assertTiles()->getContent(), $copy));
        $this->assertFalse(CourseTiles::areOn($elsewhere));
        $this->assertSame(1, $there->activities()->count());
    }

    private function on(): void
    {
        CourseTiles::create(['course_id' => $this->course->id, 'is_on' => true]);
    }

    private function assertTiles(?User $person = null): TestResponse
    {
        return $this->actingAs(($person ?? $this->student)->fresh())->get(route('courses.show', $this->course))->assertOk()->assertSee($this->grid(), false);
    }

    private function assertList(?User $person = null): TestResponse
    {
        return $this->actingAs(($person ?? $this->student)->fresh())->get(route('courses.show', $this->course))->assertOk()
            ->assertDontSee($this->grid(), false)->assertSee('<section'."\n".'    id="section-', false);
    }

    /** The class of the grid, which only the view of the tiles has. */
    private function grid(): string
    {
        return '@3xl:grid-cols-3';
    }

    private function link(Section $section): string
    {
        return 'href="'.route('courses.show', [$this->course, 'section' => $section->id]).'"';
    }

    /** The part of the course page about one section. */
    private function tile(string $html, Section $section): string
    {
        $page = $this->page($html);
        $this->assertNotNull($part = $page->getElementById('section-'.$section->id));

        return $page->saveHTML($part);
    }

    private function page(string $html): DOMDocument
    {
        $page = new DOMDocument;
        $page->loadHTML($html, LIBXML_NOERROR);

        return $page;
    }
}
