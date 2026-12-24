<?php

namespace Tests\Feature\Addons;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Completion\Completion;
use App\Content\Outline;
use App\Courses\ImportContent;
use App\Livewire\Content\CourseIndex;
use App\Livewire\Content\CoursePage;
use App\Livewire\Home\Blocks\Recent;
use App\Livewire\Home\Blocks\Timeline;
use App\Livewire\Home\Dashboard;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\DashboardBlock;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Section;
use App\Models\User;
use App\Personal\DashboardLayout;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Tests\Feature\Content\ContentTestCase;

/** An add-on that is turned off or gone leaves activities and dashboard blocks behind that nothing knows any more. Every page still opens. */
class MissingTypeTest extends ContentTestCase
{
    private const string MESSAGE = 'This activity is not available at the moment.';

    private Activity $gone;

    private User $student;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->student = $this->person('student');
        $this->teacher = $this->person('teacher');
        $this->gone = Activity::factory()->for($this->section)->create([
            'type' => 'gone_exam', 'title' => 'Tide tables', 'completion_rule' => 'viewed',
            'opens_at' => now()->subHour(), 'due_at' => now()->addHour(), 'closes_at' => now()->addHours(2),
        ]);
        $item = GradeItem::factory()->create(['activity_id' => $this->gone->id]);
        Grade::factory()->create(['grade_item_id' => $item->id, 'user_id' => $this->student->id, 'points' => 7]);
    }

    public function test_every_page_of_the_course_opens(): void
    {
        $this->course->update(['completion_criteria' => ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$this->gone->id]]]]);
        $this->actingAs($this->student)->get(route('activities.show', $this->gone))->assertOk(); // for "Recently accessed items"

        foreach (['courses.show', 'activities.show', 'dashboard', 'calendar', 'grades.mine', 'grades.overview', 'courses.completion.mine'] as $page) {
            $this->get(route($page, match ($page) {
                'activities.show' => $this->gone,
                'dashboard', 'calendar', 'grades.overview' => [],
                default => $this->course,
            }))->assertOk();
        }

        foreach ([Timeline::class, Recent::class] as $block) {
            Livewire::test($block)->assertOk()->assertSee('Tide tables');
        }
        Livewire::test(Timeline::class)->set('search', 'unavailable')->assertSee('Tide tables');

        foreach ([false, true] as $editing) {
            $this->withSession(['edit_mode' => $editing])->actingAs($this->teacher);

            foreach (['courses.show', 'courses.edit', 'courses.participants', 'courses.completion', 'courses.completion.report', 'courses.import',
                'courses.reset', 'courses.backups', 'courses.reports', 'reports.logs', 'reports.live-logs', 'reports.activity', 'reports.participation',
                'reports.activity-completion', 'grades.course', 'grades.history', 'grades.summary', 'grades.outcomes', 'grades.single', 'grades.user',
                'grades.setup', 'grades.export.options', 'badges.create', 'courses.questions'] as $page) {
                $this->assertSame(200, $this->get(route($page, $this->course))->status(), $page);
            }
        }

        $this->actingAs($this->person('admin'));

        foreach (['courses.copy' => $this->course, 'admin.audit' => [], 'admin.plugins' => []] as $page => $of) {
            $this->get(route($page, $of))->assertOk();
        }
    }

    public function test_it_keeps_its_place_and_says_what_is_wrong(): void
    {
        $this->actingAs($this->student)->get(route('courses.show', $this->course))->assertOk()->assertSee('activity-'.$this->gone->id);
        Livewire::test(CourseIndex::class, ['course' => $this->course])->assertSee('Tide tables');
        $this->get(route('activities.show', $this->gone))->assertOk()->assertSee(self::MESSAGE)->assertDontSee('add-on');

        // Nothing was there to view, so nothing was viewed.
        $this->assertSame(0, $this->gone->completions()->count());
        $this->assertSame(0, AuditEvent::where('name', 'activity.viewed')->count());

        $this->actingAs($this->teacher)->get(route('activities.show', $this->gone))->assertOk()
            ->assertSee(self::MESSAGE)->assertSee('It needs the add-on "gone"')->assertDontSee(route('activities.edit', $this->gone));
        $this->get(route('activities.edit', $this->gone))->assertRedirect(route('activities.show', $this->gone));
        $this->actingAs($this->person('other'))->get(route('activities.show', $this->gone))->assertNotFound();
    }

    public function test_a_type_in_an_address_must_exist(): void
    {
        $this->assertInstanceOf(MissingType::class, ActivityTypes::for($this->gone));
        $this->actingAs($this->teacher)->get(route('activities.create', [$this->course, $this->section, 'gone_exam']))->assertNotFound();

        $this->expectException(NotFoundHttpException::class);
        ActivityTypes::get('gone_exam');
    }

    public function test_it_can_be_moved_and_hidden_but_not_deleted_or_copied(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['title' => 'Reef']);
        $this->actingAs($this->teacher)->withSession(['edit_mode' => true]);

        $course = Livewire::test(CoursePage::class, ['course' => $this->course])
            ->call('moveActivity', $this->gone->id, 1)
            ->call('deleteActivity', $this->gone->id)->assertSee('Its add-on is turned off or not installed')
            ->call('toggleActivity', $this->gone->id)->assertOk();

        $this->assertFalse($this->gone->fresh()->is_visible);
        $this->assertSame([$page->id, $this->gone->id], $this->section->activities()->pluck('id')->all());

        $course->call('toggleBulk')->set('picked', ["activity-{$this->gone->id}", "activity-{$page->id}"])->call('bulkDuplicate')->assertHasNoErrors();
        $this->assertSame(['Reef', 'Reef', 'Tide tables'], $this->section->activities()->pluck('title')->all());

        try {
            Outline::duplicate($this->gone->fresh());
            $this->fail('A copy without its settings was made.');
        } catch (ValidationException) {
            $this->assertSame(1, Activity::where('type', 'gone_exam')->count());
        }
    }

    public function test_copies_of_sections_and_courses_leave_it_out(): void
    {
        $nest = Activity::factory()->for($this->section)->create(['type' => 'subsection', 'title' => 'Shore']);
        $inside = Section::factory()->for($this->course)->create(['parent_activity_id' => $nest->id, 'title' => '']);
        Activity::factory()->for($inside)->create(['type' => 'gone', 'title' => 'Dunes']);
        Activity::factory()->for($inside)->page()->create(['title' => 'Rocks']);

        $copy = Outline::duplicateSection($this->section);
        $this->assertSame(['Shore'], $copy->activities()->pluck('title')->all());
        $this->assertSame(['Rocks'], $copy->activities()->sole()->subsection->activities()->pluck('title')->all());

        $target = Course::factory()->create();
        Outline::begin($target, 0);
        $result = ImportContent::run($this->course, $target, [$this->section->id], $this->section->activities()->pluck('id')->all(),
            ['names' => true, 'visibility' => true, 'groups' => false, 'gradebook' => false]);

        $this->assertSame(['sections' => 1, 'activities' => 2, 'skipped' => ['Tide tables', 'Dunes']], $result);
        $this->assertSame(['Rocks', 'Shore'], Activity::where('course_id', $target->id)->orderBy('title')->pluck('title')->all());
    }

    public function test_completions_stay_when_nobody_can_check_them(): void
    {
        $this->gone->completions()->create(['user_id' => $this->student->id, 'completed_at' => now()]);

        foreach (['submitted', 'viewed'] as $rule) {
            $this->gone->update(['completion_rule' => $rule]);
            Completion::recheck($this->gone);
            $this->assertSame(1, $this->gone->completions()->count());
        }
    }

    public function test_a_restored_course_has_it_under_deleted_items(): void
    {
        Storage::fake('local');
        $file = Storage::disk('local')->path('course.zip');
        Writer::write($this->course, $file, people: true, files: true);
        $archive = Archive::open($file);

        [$copy, $notes] = Restorer::restore($archive, $this->person('admin'), ['title' => 'Copy', 'code' => 'COPY', 'category_id' => Category::factory()->create()->id], true);
        $archive->close();

        $this->assertSame(['Tide tables'], $notes['check']);
        $restored = Activity::onlyTrashed()->where('course_id', $copy->id)->sole();

        $this->actingAs($this->person('admin'))->withSession(['edit_mode' => true]);
        Livewire::test(CoursePage::class, ['course' => $copy])->assertSee('Deleted items')->call('restoreActivity', $restored->id)->assertOk();
        $this->get(route('activities.show', $restored))->assertOk()->assertSee(self::MESSAGE);
    }

    public function test_a_block_of_a_missing_add_on_is_left_out_and_keeps_its_place(): void
    {
        DashboardLayout::add($this->student, 'text');
        $row = DashboardBlock::create(['user_id' => $this->student->id, 'type' => 'gone', 'region' => 'main', 'position' => 1]);

        $this->actingAs($this->student)->withSession(['edit_mode' => true])->get(route('dashboard'))->assertOk();
        Livewire::test(Dashboard::class)->call('stepBlock', 'timeline', 1)->call('removeBlock', 'recent')->call('askRemove', 'gone')->assertNotFound();

        $this->assertNotContains('gone', DashboardLayout::blocks($this->student, 'main')->pluck('type'));
        $this->assertModelExists($row);
    }
}
