<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Checklist\Checklists;
use Addons\Checklist\ChecklistType;
use Addons\Checklist\Livewire\Overview;
use Addons\Checklist\Livewire\Student;
use Addons\Checklist\Livewire\View;
use Addons\Checklist\Models\Checklist;
use Addons\Checklist\Models\ChecklistItem;
use Addons\Checklist\Models\ChecklistTick;
use App\Accounts\ExportPersonalData;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Completion\Completion;
use App\Content\Outline;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Content\ActivityPage;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\People\Accounts;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\AddonTestCase;

class ChecklistTest extends AddonTestCase
{
    protected string $addon = 'checklist';

    private Course $course;

    private Section $section;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->section = Section::factory()->for($this->course)->create(['title' => 'Week one']);
    }

    private function person(string $role, ?Course $course = null): User
    {
        return $role === 'admin' ? User::factory()->admin()->create()
            : User::factory()->enrolledIn($course ?? $this->course, CourseRole::from($role))->create();
    }

    /**
     * @param  array<string, string|array<string, mixed>>  $items  text => kind, or text => columns
     * @param  array<string, mixed>  $activity
     */
    private function checklist(array $items = ['Bring a form' => 'must', 'Read the rules' => 'must', 'Say hello' => 'may'], string $who = 'student', array $activity = []): Activity
    {
        $list = Activity::factory()->for($this->section)->create(['type' => 'checklist', 'title' => 'Before you start', 'completion_rule' => 'submitted', ...$activity]);
        Checklist::create(['activity_id' => $list->id, 'who_ticks' => $who]);

        foreach (array_keys($items) as $position => $text) {
            ChecklistItem::create(['activity_id' => $list->id, 'text' => $text, 'position' => $position, ...is_array($items[$text]) ? $items[$text] : ['kind' => $items[$text]]]);
        }

        return $list->fresh();
    }

    private function item(Activity $list, string $text): int
    {
        return ChecklistItem::where('activity_id', $list->id)->where('text', $text)->sole()->id;
    }

    private function open(Activity $list, User $as): Testable
    {
        return Livewire::actingAs($as)->test(View::class, ['activity' => $list]);
    }

    private function openStudent(Activity $list, User $student, User $as): Testable
    {
        return Livewire::actingAs($as)->test(Student::class, ['activity' => $list, 'user' => $student]);
    }

    private function edit(Activity $list): Testable
    {
        return Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $list]);
    }

    private function isDone(Activity $activity, User $student): bool
    {
        return $activity->completions()->whereBelongsTo($student)->exists();
    }

    /** @return array{Course, array<string, mixed>} the course that comes back from a backup */
    private function thereAndBack(bool $people): array
    {
        $path = sys_get_temp_dir().'/checklist-'.Str::random(8).'.zip';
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
        $tables = ['checklist_lists', 'checklist_items', 'checklist_ticks'];
        $this->assertSame([true, true, true], array_map(Schema::hasTable(...), $tables));

        app('migrator')->reset([$this->folder().'/migrations']);
        $this->assertSame([], array_values(array_filter(Schema::getTableListing(schemaQualified: false), fn (string $table) => str_starts_with($table, 'checklist'))));
    }

    public function test_who_may_open_which_page(): void
    {
        $list = $this->checklist();
        $student = $this->person('student');
        $elsewhere = $this->person('student', Course::factory()->create());
        $page = route('activities.show', $list);
        $overview = route('checklist.overview', $list);
        $one = route('checklist.student', [$list, $student]);

        foreach ([$page, $overview, $one] as $address) {
            $this->get($address)->assertRedirect(route('login'));
        }

        $this->actingAs($student)->get($page)->assertOk()->assertSee('Bring a form')->assertSee('0 of 2 done');
        $this->get($overview)->assertForbidden();
        $this->get($one)->assertForbidden();

        foreach ([$page, $overview, $one] as $address) {
            $this->assertContains($this->actingAs($elsewhere)->get($address)->status(), [403, 404]);
        }

        foreach (['assistant', 'teacher', 'admin'] as $role) {
            $this->actingAs($this->person($role))->get($page)->assertOk()->assertSee('Bring a form')->assertDontSee('0 of 2 done');
            $this->get($overview)->assertOk()->assertSee($student->name)->assertSee('0 of 2');
            $this->get($one)->assertOk()->assertSee('Bring a form');
            $this->get(route('checklist.student', [$list, $elsewhere]))->assertNotFound();
        }

        // An activity of another kind, and one that is hidden.
        $other = Activity::factory()->for($this->section)->page()->create();
        $this->get(route('checklist.overview', $other))->assertNotFound();
        $this->get(route('checklist.student', [$other, $student]))->assertNotFound();
        $list->update(['is_visible' => false]);
        $this->actingAs($student)->get($page)->assertNotFound();
        $this->get($overview)->assertNotFound();
    }

    public function test_from_the_form_to_a_finished_list(): void
    {
        Activity::factory()->count(2)->for($this->section)->create(); // so the link has an id that differs from its place in the list
        $page = Activity::factory()->for($this->section)->page()->create(['title' => 'Safety rules', 'completion_rule' => 'manual']);
        $form = Livewire::actingAs($this->person('teacher'))->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'checklist'])
            ->set('title', 'Before you start')->set('completion_rule', 'submitted')
            ->assertSee('Safety rules')->assertSee('Tick everything you must do');

        $form->call('save')->assertHasErrors('settings.items');
        $form->set('settings.items.0.text', 'At home')->set('settings.items.0.kind', 'heading')->set('settings.items.0.due_at', '2030-01-01T10:00')
            ->call('save')->assertHasErrors('settings.items'); // nothing that must be done, so nobody could finish it
        $this->assertSame(0, Activity::where('type', 'checklist')->count());

        $form->set('settings.items.1.text', ' Pack your boots ')->set('settings.items.1.due_at', '2030-01-01T10:00')
            ->set('settings.items.3.text', 'Know the rules')->set('settings.items.3.linked_activity_id', (string) $page->id)
            ->set('settings.items.4.text', 'Bring cake')->set('settings.items.4.kind', 'may')
            ->call('save')->assertHasNoErrors();

        $list = Activity::where('type', 'checklist')->sole();
        $this->assertSame([
            ['At home', 'heading', null, null], ['Pack your boots', 'must', '2030-01-01 10:00:00', null],
            ['Know the rules', 'must', null, $page->id], ['Bring cake', 'may', null, null],
        ], ChecklistItem::orderBy('position')->get()->map(fn (ChecklistItem $item) => [$item->text, $item->kind, $item->due_at?->toDateTimeString(), $item->linked_activity_id])->all());

        $student = $this->person('student');
        $view = $this->open($list, $student)->assertSee('0 of 2 done')->assertSee('At home')->assertSee('Optional')->assertSee('Ticks itself when this is finished:')
            ->set('ticked.'.$this->item($list, 'Pack your boots'), true)->assertSee('1 of 2 done');
        $this->assertFalse($this->isDone($list, $student));

        Livewire::actingAs($student)->test(ActivityPage::class, ['activity' => $page])->call('toggleComplete');
        $this->assertTrue($this->isDone($list, $student));
        $this->open($list, $student)->assertSee('2 of 2 done')->assertSee('You have done everything on this list that you must do.');

        // And off again.
        $view->set('ticked.'.$this->item($list, 'Pack your boots'), false)->assertSee('1 of 2 done');
        $this->assertFalse($this->isDone($list, $student));
        $this->assertSame(0, ChecklistTick::count());
    }

    public function test_the_form_refuses_what_is_wrong(): void
    {
        $list = $this->checklist();
        $elsewhere = Activity::factory()->page()->create(['completion_rule' => 'manual']);
        $foreign = ChecklistItem::create(['activity_id' => Activity::factory()->create(['type' => 'checklist'])->id, 'text' => 'Not yours', 'kind' => 'must']);

        $this->edit($list)->set('settings.items.0.kind', 'nonsense')->set('settings.items.1.due_at', 'soon')->set('settings.items.2.text', str_repeat('x', 501))->set('settings.who_ticks', 'nobody')
            ->call('save')->assertHasErrors(['settings.items.0.kind', 'settings.items.1.due_at', 'settings.items.2.text', 'settings.who_ticks']);
        $this->edit($list)->set('settings.items', array_fill(0, 101, ChecklistType::EMPTY_ROW))->call('save')->assertHasErrors('settings.items');

        // A link to another course or to the list itself, and the id of an item elsewhere.
        $this->edit($list)->set('settings.items.0.linked_activity_id', $elsewhere->id)->set('settings.items.1.linked_activity_id', $list->id)
            ->set('settings.items.3', ['id' => $foreign->id, 'text' => 'Taken over', 'kind' => 'must', 'due_at' => '', 'linked_activity_id' => ''])
            ->call('save')->assertHasNoErrors();
        $this->assertSame(0, ChecklistItem::whereNotNull('linked_activity_id')->count());
        $this->assertSame('Not yours', $foreign->fresh()->text);
        $this->assertSame(4, ChecklistItem::where('activity_id', $list->id)->count());
    }

    public function test_a_full_list_can_be_saved_again(): void
    {
        $list = $this->checklist(array_fill_keys(array_map(fn (int $n) => "Thing {$n}", range(1, 100)), 'must'));

        $this->edit($list)->assertCount('settings.items', 100)->call('save')->assertHasNoErrors();
        $this->assertSame(100, ChecklistItem::count());
    }

    public function test_a_ticked_item_is_only_taken_out_after_a_warning(): void
    {
        $list = $this->checklist();
        $student = $this->person('student');
        Checklists::tick($list, $id = $this->item($list, 'Bring a form'), $student, true);
        $rows = array_values(array_filter(app(ChecklistType::class)->load($list)['items'], fn (array $row) => $row['id'] !== $id));

        $form = $this->edit($list)->assertDontSee('Delete "Bring a form"')->set('settings.items', $rows)->assertSee('Delete "Bring a form" and the tick of 1 person')
            ->call('save')->assertHasErrors('settings.removed');
        $this->assertSame([3, 1], [ChecklistItem::count(), ChecklistTick::count()]);

        // Another item was ticked in the meantime, and that one needs its own yes.
        Checklists::tick($list, $second = $this->item($list, 'Read the rules'), $student, true);
        $form->set('settings.items', array_values(array_filter($rows, fn (array $row) => $row['id'] !== $second)))->set('settings.removed', [(string) $id])
            ->call('save')->assertHasErrors('settings.items'); // and nothing must be done any more
        $form->set('settings.items.0.kind', 'must')->call('save')->assertHasErrors('settings.removed');
        $form->set('settings.removed', [(string) $id, (string) $second])->call('save')->assertHasNoErrors();
        $this->assertSame([['Say hello'], 0], [ChecklistItem::pluck('text')->all(), ChecklistTick::count()]);
    }

    public function test_changed_items_change_who_is_done(): void
    {
        $list = $this->checklist(['Bring a form' => 'must']);
        [$quick, $slow] = [$this->person('student'), $this->person('student')];
        Checklists::tick($list, $this->item($list, 'Bring a form'), $quick, true);
        $this->assertTrue($this->isDone($list, $quick));

        $this->edit($list)->set('settings.items.1.text', 'One more')->call('save')->assertHasNoErrors();
        $this->assertFalse($this->isDone($list, $quick));

        $this->edit($list)->set('settings.items.1.kind', 'may')->call('save')->assertHasNoErrors();
        $this->assertTrue($this->isDone($list, $quick));
        $this->assertFalse($this->isDone($list, $slow));

        $this->edit($list)->set('settings.who_ticks', 'teacher')->call('save')->assertHasNoErrors();
        $this->assertFalse($this->isDone($list, $quick));
    }

    public function test_the_teacher_ticks(): void
    {
        $list = $this->checklist(who: 'teacher');
        [$student, $teacher, $assistant] = [$this->person('student'), $this->person('teacher'), $this->person('assistant')];
        [$form, $rules] = [$this->item($list, 'Bring a form'), $this->item($list, 'Read the rules')];

        $this->open($list, $student)->assertSee('Your teacher ticks this list for you.')->assertSee('Not done yet')->assertDontSeeHtml('type="checkbox"')
            ->set("ticked.{$form}", true)->assertForbidden();

        $this->openStudent($list, $student, $teacher)->set("ticked.{$form}", true)->assertSee('1 of 2 done')->assertSee('Ticked by '.$teacher->name);
        // Somebody else ticks the same: the first tick stays.
        $this->openStudent($list, $student, $assistant)->set("ticked.{$form}", true)->set("ticked.{$rules}", true)->assertSee('2 of 2 done');
        $this->assertSame([$teacher->id, $assistant->id], ChecklistTick::orderBy('id')->pluck('teacher_id')->all());
        $this->assertTrue($this->isDone($list, $student));
        $this->open($list, $student)->assertSee('2 of 2 done')->assertDontSee($teacher->name);

        $this->openStudent($list, $student, $teacher)->set("ticked.{$rules}", false);
        $this->assertFalse($this->isDone($list, $student));
        $this->assertSame(1, ChecklistTick::count());
    }

    public function test_both_tick_and_the_teacher_counts(): void
    {
        $list = $this->checklist(['Bring a form' => 'must'], 'both');
        [$student, $teacher] = [$this->person('student'), $this->person('teacher')];
        $form = $this->item($list, 'Bring a form');

        $this->openStudent($list, $student, $teacher)->assertSee('Not ticked by the student');
        $view = $this->open($list, $student)->set("ticked.{$form}", true)->assertSee('0 of 1 done')->assertSee('Your teacher has not ticked it yet');
        $this->assertFalse($this->isDone($list, $student));

        $this->actingAs($teacher)->get(route('checklist.overview', $list))->assertSee('0 of 1')->assertSee('Ticked by the student: 1 of 1');
        $this->openStudent($list, $student, $teacher)->assertSee('Ticked by the student')->set("ticked.{$form}", true);
        $this->assertTrue($this->isDone($list, $student));

        // The student takes back only their own tick.
        Livewire::actingAs($student);
        $view->set("ticked.{$form}", false)->assertSee('1 of 1 done')->assertSee('Ticked by your teacher');
        $this->assertTrue($this->isDone($list, $student));
        $this->assertSame([[null, $teacher->id]], ChecklistTick::get()->map(fn (ChecklistTick $tick) => [$tick->by_student, $tick->teacher_id])->all());
    }

    public function test_staff_only_read_a_list_that_students_tick(): void
    {
        $list = $this->checklist();
        $student = $this->person('student');
        $form = $this->item($list, 'Bring a form');
        Checklists::tick($list, $form, $student, true);

        $this->openStudent($list, $student, $this->person('teacher'))->assertSee('1 of 2 done')->assertSee('Ticked by the student')->assertDontSeeHtml('type="checkbox"')
            ->set("ticked.{$form}", false)->assertForbidden();
        $this->open($list, $this->person('teacher'))->assertDontSeeHtml('type="checkbox"')->set("ticked.{$form}", true)->assertForbidden();
        $this->assertSame(1, ChecklistTick::count());
    }

    public function test_a_student_ticks_nothing_else(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['title' => 'Safety rules', 'completion_rule' => 'manual']);
        $list = $this->checklist(['At home' => 'heading', 'Bring a form' => 'must', 'Know the rules' => ['kind' => 'must', 'linked_activity_id' => $page->id]]);
        $foreign = $this->checklist(['Elsewhere' => 'must']);
        [$student, $other] = [$this->person('student'), $this->person('student')];

        $this->open($list, $student)->set('ticked.'.$this->item($list, 'At home'), true)->assertNotFound();
        $this->open($list, $student)->set('ticked.'.$this->item($list, 'Know the rules'), true)->assertForbidden();
        $this->open($list, $student)->set('ticked.'.$this->item($foreign, 'Elsewhere'), true)->assertNotFound();
        $this->open($list, $student)->set('ticked', ['x' => true])->assertNotFound();

        // The page of one student is not for students, and the person on it cannot be changed.
        $this->openStudent($list, $other, $student)->assertForbidden();
        $this->expectExceptionMessage('Cannot update locked property');

        try {
            $this->openStudent($list, $student, $this->person('teacher'))->set('user', $other->id);
        } finally {
            $this->assertSame(0, ChecklistTick::count());
        }
    }

    public function test_nobody_ticks_after_closing_or_in_a_course_that_ended(): void
    {
        $list = $this->checklist();
        $student = $this->person('student');
        $form = $this->item($list, 'Bring a form');
        $view = $this->open($list, $student)->assertSeeHtml('type="checkbox"');

        $list->update(['closes_at' => now()->subMinute()]);
        $view->set("ticked.{$form}", true)->assertForbidden();
        $this->open($list->fresh(), $student)->assertDontSeeHtml('type="checkbox"')->assertSee('Not done yet');

        $list->update(['closes_at' => null]);
        $this->course->update(['ends_at' => now()->subMinute()]);
        $this->open($list->fresh(), $student)->assertDontSeeHtml('type="checkbox"');
        $this->assertSame(0, ChecklistTick::count());
    }

    public function test_the_same_tick_twice_is_one_tick(): void
    {
        $list = $this->checklist();
        $student = $this->person('student');
        $form = $this->item($list, 'Bring a form');
        [$phone, $laptop] = [$this->open($list, $student), $this->open($list, $student)];

        $phone->set("ticked.{$form}", true);
        $this->travel(5)->minutes();
        $laptop->set("ticked.{$form}", true)->assertSee('1 of 2 done');

        $this->assertEquals(now()->subMinutes(5)->toDateTimeString(), ChecklistTick::sole()->by_student->toDateTimeString());
    }

    public function test_a_linked_item_follows_its_activity(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['title' => 'Safety rules', 'completion_rule' => 'manual']);
        $list = $this->checklist(['Know the rules' => ['kind' => 'must', 'linked_activity_id' => $page->id], 'Know them well' => ['kind' => 'must', 'linked_activity_id' => $page->id]]);
        $next = $this->checklist(['Do the first list' => ['kind' => 'must', 'linked_activity_id' => $list->id]]);
        $student = $this->person('student');

        Completion::record($page, $student, 'manual');
        $this->assertTrue($this->isDone($list, $student) && $this->isDone($next, $student));

        // Taking it back sets off nothing, so the list notices when its student opens it.
        Completion::forget($page, $student);
        $this->open($list, $student)->assertSee('0 of 2 done');
        $this->assertFalse($this->isDone($list, $student));

        // Without completion the activity can never tick the item, so people do. The same when it is deleted.
        $page->update(['completion_rule' => 'none']);
        $this->open($list, $student)->set('ticked.'.$this->item($list, 'Know the rules'), true)->assertSee('1 of 2 done');
        $page->update(['completion_rule' => 'manual']);
        $page->delete();
        $this->open($list, $student)->set('ticked.'.$this->item($list, 'Know them well'), true)->assertSee('2 of 2 done');
        $this->assertTrue($this->isDone($list, $student));
    }

    public function test_the_name_of_a_hidden_activity_stays_out(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['title' => 'Surprise exam', 'completion_rule' => 'manual', 'is_visible' => false]);
        $list = $this->checklist(['Be ready' => ['kind' => 'must', 'linked_activity_id' => $page->id]]);

        $this->open($list, $this->person('student'))->assertDontSee('Surprise exam')->assertSee('that you cannot open yet');
        $this->open($list, $this->person('teacher'))->assertSee('Surprise exam');
    }

    public function test_a_date_that_passed_is_said_in_words(): void
    {
        $list = $this->checklist(['Early' => ['kind' => 'must', 'due_at' => now()->subDay()], 'Late' => ['kind' => 'must', 'due_at' => now()->addDay()]]);
        $student = $this->person('student');

        $view = $this->open($list, $student)->assertSee('Past its date');
        $view->set('ticked.'.$this->item($list, 'Early'), true)->assertDontSee('Past its date');

        // Whoever ticked in time is not told off while the teacher still has to look.
        $both = $this->checklist(['Early' => ['kind' => 'must', 'due_at' => now()->subDay()]], 'both');
        $this->open($both, $student)->assertSee('Past its date')->set('ticked.'.$this->item($both, 'Early'), true)->assertDontSee('Past its date')->assertSee('0 of 1 done');
    }

    public function test_the_overview_follows_the_groups(): void
    {
        $list = $this->checklist(activity: ['group_mode' => 'separate']);
        [$red, $blue] = Group::factory()->count(2)->create(['course_id' => $this->course->id]);
        [$mine, $theirs, $assistant] = [$this->person('student'), $this->person('student'), $this->person('assistant')];
        Groups::add($red, [$mine->id, $assistant->id]);
        Groups::add($blue, [$theirs->id]);
        Checklists::tick($list, $this->item($list, 'Bring a form'), $theirs, true);

        $page = Livewire::actingAs($assistant)->test(Overview::class, ['activity' => $list])->assertSee($mine->name)->assertDontSee($theirs->name);
        $this->assertStringNotContainsString($theirs->email, $this->file($page->call('download', 'csv')));
        $page->set('group', (string) $blue->id)->assertDontSee($theirs->name);
        $this->openStudent($list, $theirs, $assistant)->assertNotFound();
        $this->openStudent($list, $mine, $assistant)->assertOk();

        $all = Livewire::actingAs($this->person('teacher'))->test(Overview::class, ['activity' => $list])->assertSee($mine->name)->assertSee($theirs->name)
            ->set('group', (string) $blue->id)->assertDontSee($mine->name)->assertSee('1 of 2');
        $file = $this->file($all->call('download', 'csv'));
        $this->assertStringContainsString('Name,Email,Done,"Out of","1. Bring a form","2. Read the rules","3. Say hello"', $file);
        $this->assertStringContainsString("{$theirs->email},1,2,", $file);
        $this->assertStringNotContainsString($mine->email, $file);
        $this->assertSame(2, AuditEvent::where('name', 'checklist.students.downloaded')->count());
        $all->call('download', 'json')->assertStatus(422);
    }

    private function file(Testable $page): string
    {
        return base64_decode($page->effects['download']['content']);
    }

    public function test_a_class_costs_no_more_queries_than_one_student(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'manual']);
        $list = $this->checklist(['Bring a form' => 'must', 'Know the rules' => ['kind' => 'must', 'linked_activity_id' => $page->id]]);
        $teacher = $this->person('teacher');
        $finish = function (User $student) use ($list, $page): void {
            Completion::record($page, $student, 'manual');
            Checklists::tick($list, $this->item($list, 'Bring a form'), $student, true);
        };
        $count = function (callable $do): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $do();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $look = fn () => $count(fn () => Livewire::actingAs($teacher->fresh())->test(Overview::class, ['activity' => $list->fresh()]));
        $finish($this->person('student'));
        [$one, $done] = [$look(), $count(fn () => Checklists::done($list->fresh()))];

        for ($i = 0; $i < 15; $i++) {
            $finish($this->person('student'));
        }

        $this->assertLessThanOrEqual($one, $look());
        $this->assertSame($done, $count(fn () => $this->assertCount(16, app(ChecklistType::class)->submitters($list->fresh()))));
    }

    public function test_the_copy_of_own_data_and_erasing(): void
    {
        $list = $this->checklist(who: 'both');
        [$student, $other, $teacher] = [$this->person('student'), $this->person('student'), $this->person('teacher')];
        Checklists::tick($list, $this->item($list, 'Bring a form'), $student, true);
        Checklists::tick($list, $this->item($list, 'Read the rules'), $other, true);
        Checklists::tick($list, $this->item($list, 'Bring a form'), $student, true, $teacher);

        $data = ExportPersonalData::data($student)['checklists'];
        $this->assertSame([['Before you start', ['Bring a form']]], array_map(fn (array $row) => [$row['checklist'], array_column($row['items'], 'item')], $data));
        $this->assertNotNull($data[0]['items'][0]['ticked_by_you']);
        $this->assertStringNotContainsString($teacher->name, json_encode($data));
        $this->assertSame([], ExportPersonalData::data($teacher)['checklists']);

        Accounts::erase($student);
        $this->assertSame([$other->id], ChecklistTick::pluck('user_id')->all());
    }

    public function test_a_backup_brings_the_list_back(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['title' => 'Safety rules', 'completion_rule' => 'manual']);
        // After the list in the course, so the link points at a row that comes later in the file too.
        $list = $this->checklist(['Bring a form' => ['kind' => 'must', 'due_at' => '2030-01-01 10:00:00'], 'Know the rules' => ['kind' => 'must', 'linked_activity_id' => $page->id]], 'both');
        [$student, $teacher] = [$this->person('student'), $this->person('teacher')];
        Checklists::tick($list, $this->item($list, 'Bring a form'), $student, true, $teacher);
        Completion::record($page, $student, 'manual');

        foreach ([false, true] as $people) {
            [$course, $notes] = $this->thereAndBack($people);
            $copy = $course->activities()->where('type', 'checklist')->sole();
            $this->assertSame([], $notes['check']);
            $this->assertSame('both', Checklists::of($copy)->who_ticks);
            $this->assertSame([['Bring a form', '2030-01-01 10:00:00', null], ['Know the rules', null, $course->activities()->where('title', 'Safety rules')->sole()->id]],
                Checklists::items($copy)->map(fn (ChecklistItem $item) => [$item->text, $item->due_at?->toDateTimeString(), $item->linked_activity_id])->all());
            $this->assertSame($people ? [[$student->id, $teacher->id]] : [], ChecklistTick::where('checklist_item_id', $this->item($copy, 'Bring a form'))->get()
                ->map(fn (ChecklistTick $tick) => [$tick->user_id, $tick->teacher_id])->all());
            $this->assertSame($people ? [$student->id] : [], Checklists::done($copy));
            $this->assertSame($people, $this->isDone($copy, $student));
        }
    }

    public function test_copies(): void
    {
        $page = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'manual']);
        $list = $this->checklist(['Bring a form' => ['kind' => 'must', 'due_at' => '2030-01-01 10:00:00'], 'Know the rules' => ['kind' => 'must', 'linked_activity_id' => $page->id]], 'teacher');
        $student = $this->person('student');
        Checklists::tick($list, $this->item($list, 'Bring a form'), $student, true, $this->person('teacher'));

        $this->actingAs($this->person('admin'));
        $here = Outline::duplicate($list);
        $there = Outline::duplicate($list, Section::factory()->create());

        foreach ([[$here, $page->id], [$there, null]] as [$copy, $link]) {
            $this->assertSame([['Bring a form', '2030-01-01 10:00:00', null], ['Know the rules', null, $link]],
                Checklists::items($copy)->map(fn (ChecklistItem $item) => [$item->text, $item->due_at?->toDateTimeString(), $item->linked_activity_id])->all());
            $this->assertSame('teacher', Checklists::of($copy)->who_ticks);
        }

        $this->assertSame([2, 1], [ChecklistItem::where('activity_id', $list->id)->count(), ChecklistTick::count()]);
    }

    public function test_resetting_the_course_empties_the_list(): void
    {
        $list = $this->checklist(['Bring a form' => 'must']);
        $student = $this->person('student');
        Checklists::tick($list, $this->item($list, 'Bring a form'), $student, true);
        $this->assertArrayHasKey('checklist', ResetCourse::types($this->course)->all());

        $this->actingAs($this->person('teacher'));
        ResetCourse::run($this->course, ['types' => ['checklist'], 'completion' => true]);

        $this->assertSame([0, 1], [ChecklistTick::count(), ChecklistItem::count()]);
        $this->assertFalse($this->isDone($list, $student));
    }

    public function test_an_activity_without_a_list_opens_everywhere(): void
    {
        // As it comes back from "Deleted items" after the plugin was removed with its data.
        $list = Activity::factory()->for($this->section)->create(['type' => 'checklist', 'completion_rule' => 'submitted'])->fresh();
        [$student, $teacher] = [$this->person('student'), $this->person('teacher')];

        $this->actingAs($student)->get(route('activities.show', $list))->assertOk()->assertSee('This list has no items yet')->assertDontSee('Add items');
        $this->actingAs($teacher)->get(route('activities.show', $list))->assertOk()->assertSee('Add items');
        $this->get(route('activities.edit', $list))->assertOk();
        $this->get(route('checklist.overview', $list))->assertOk()->assertSee('This list has no items yet');
        $this->get(route('checklist.student', [$list, $student]))->assertOk();
        $this->assertSame([], app(ChecklistType::class)->submitters($list));
        $this->assertSame('checklist', Outline::duplicate($list)->type);
        [$course, $notes] = $this->thereAndBack(true);
        $this->assertSame([1, []], [$course->activities()->count() - 1, $notes['check']]);

        // Only headings, and nobody in the course.
        ActivityCompletion::query()->delete();
        ChecklistItem::create(['activity_id' => $list->id, 'text' => 'At home', 'kind' => 'heading']);
        $this->actingAs($student)->get(route('activities.show', $list))->assertOk()->assertSee('At home');
        $student->enrolments()->delete();
        ChecklistItem::create(['activity_id' => $list->id, 'text' => 'Bring a form', 'kind' => 'must']);
        $this->actingAs($teacher)->get(route('checklist.overview', $list))->assertOk()->assertSee('No students here');
    }

    public function test_a_teacher_of_another_course_and_a_changed_group_reach_nothing(): void
    {
        $list = $this->checklist(['Bring a form' => 'must'], 'teacher', ['group_mode' => 'separate']);
        $form = $this->item($list, 'Bring a form');
        $red = Group::factory()->create(['course_id' => $this->course->id]);
        [$student, $assistant, $teacher] = [$this->person('student'), $this->person('assistant'), $this->person('teacher')];
        Groups::add($red, [$student->id, $assistant->id]);

        $stranger = $this->person('teacher', Course::factory()->create());
        foreach ([route('activities.show', $list), route('checklist.overview', $list), route('checklist.student', [$list, $student])] as $address) {
            $this->assertContains($this->actingAs($stranger)->get($address)->status(), [403, 404]);
        }

        // The way to the overview is a tab for staff only.
        $this->actingAs($teacher)->get(route('activities.show', $list))->assertSee(route('checklist.overview', $list));
        $this->actingAs($student)->get(route('activities.show', $list))->assertDontSee(route('checklist.overview', $list));

        // Every answer asks again, so an assistant who left the group while the page was open ticks nothing.
        $page = $this->openStudent($list, $student, $assistant);
        Groups::remove($red, [$assistant->id]);
        $assistant->unsetRelation('groups'); // a request in production starts with a fresh person
        $page->set("ticked.{$form}", true)->assertNotFound();
        $this->assertSame(0, ChecklistTick::count());
    }

    public function test_text_is_escaped_and_a_list_costs_the_same_queries_at_any_length(): void
    {
        $few = $this->checklist(['<script>alert(1)</script>' => 'must']);
        $many = $this->checklist(array_fill_keys(array_map(fn (int $n) => "Thing {$n}", range(1, 40)), 'must'));
        $student = $this->person('student');
        $this->actingAs($student)->get(route('activities.show', $few))->assertDontSee('<script>alert(1)</script>', false)->assertSee('&lt;script&gt;', false);

        $count = function (Activity $list) use ($student): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->open($list->fresh(), $student);

            return count(DB::getQueryLog());
        };
        $count($many); // the first look fills the caches
        $this->assertSame($count($few), $count($many));
    }

    public function test_dates_are_in_the_time_zone_of_the_teacher(): void
    {
        $teacher = $this->person('teacher');
        $teacher->forceFill(['timezone' => 'Pacific/Auckland'])->save();
        $list = $this->checklist(['Bring a form' => 'must']);

        Livewire::actingAs($teacher->fresh())->test(EditActivity::class, ['activity' => $list])->set('settings.items.0.due_at', '2030-06-01T10:00')->call('save')->assertHasNoErrors();
        $this->assertSame('2030-05-31 22:00:00', ChecklistItem::where('text', 'Bring a form')->sole()->due_at->toDateTimeString());
        Livewire::actingAs($teacher->fresh())->test(EditActivity::class, ['activity' => $list])->assertSet('settings.items.0.due_at', '2030-06-01T10:00');
    }
}
