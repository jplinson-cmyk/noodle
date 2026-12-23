<?php

namespace Tests\Feature\Gradebook;

use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Livewire\Grades\CourseGrades;
use App\Livewire\Grades\ExportOptions;
use App\Livewire\Grades\History;
use App\Livewire\Grades\Import;
use App\Livewire\Grades\LetterList;
use App\Livewire\Grades\OutcomeList;
use App\Livewire\Grades\ScaleList;
use App\Livewire\Grades\Setup;
use App\Livewire\Grades\SingleView;
use App\Livewire\Grades\Summary;
use App\Livewire\Grades\UserReport;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\GradeLetter;
use App\Models\Group;
use App\Models\Outcome;
use App\Models\Scale;
use App\Models\User;
use App\Support\EditMode;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Every gradebook page except the grader report and the student's own pages. */
class GradebookPagesTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $assistant;

    private User $student;

    private User $second;

    private GradeItem $item;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(['name' => 'Tess Teacher']);
        $this->assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create(['name' => 'Asha Assistant']);
        $this->student = User::factory()->enrolledIn($this->course)->create(['name' => 'Amina Student', 'email' => 'amina@example.test']);
        $this->second = User::factory()->enrolledIn($this->course)->create(['name' => 'Ben Student', 'email' => 'ben@example.test']);
        $this->item = GradeItem::factory()->for($this->course)->create(['title' => 'Paper exam']);
    }

    /** @param  array<string, int>  $statuses */
    #[DataProvider('pages')]
    public function test_who_can_open_each_page(string $route, array $statuses): void
    {
        GradeBook::saveCategory($this->course, ['name' => 'Homework']);
        GradeBook::record($this->item, $this->student, 64.5, 'Good', $this->teacher);
        $people = ['teacher' => $this->teacher, 'assistant' => $this->assistant, 'student' => $this->student, 'outsider' => User::factory()->create()];

        foreach ($statuses as $who => $status) {
            $response = $this->actingAs($people[$who])->get(route($route, $this->course));
            $this->assertSame($status, $response->getStatusCode(), "$who opens $route");
        }
    }

    public static function pages(): array
    {
        $marking = ['teacher' => 200, 'assistant' => 200, 'student' => 403, 'outsider' => 404];
        $managing = ['teacher' => 200, 'assistant' => 403, 'student' => 403, 'outsider' => 404];

        return [
            ['grades.history', $marking], ['grades.summary', $marking], ['grades.single', $marking], ['grades.user', $marking],
            ['grades.export.options', $marking], ['grades.export', $marking],
            ['grades.setup', $managing], ['grades.letters', $managing], ['grades.scales', $managing], ['grades.import', $managing],
            ['grades.outcomes', ['teacher' => 200, 'assistant' => 200, 'student' => 200, 'outsider' => 404]],
        ];
    }

    public function test_only_an_admin_opens_the_site_scales_and_letters(): void
    {
        foreach (['admin.scales', 'admin.letters'] as $route) {
            $this->actingAs(User::factory()->admin()->create())->get(route($route))->assertOk();
            $this->actingAs(User::factory()->manager()->create())->get(route($route))->assertForbidden();
            $this->actingAs($this->teacher)->get(route($route))->assertForbidden();
        }
    }

    public function test_setup_builds_a_tree_with_weights(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz'])->gradeItem;

        $this->page(Setup::class)->call('newCategory')
            ->set(['form.name' => 'Homework', 'form.aggregation' => 'mean', 'form.weight' => '40'])
            ->call('saveCategory')->assertHasNoErrors()->assertSee(['Homework', 'Homework total', 'Course total']);
        $homework = GradeCategory::firstWhere('name', 'Homework');

        $this->page(Setup::class)->set(['selected' => ['item-'.$quiz->id], 'moveTo' => (string) $homework->id])
            ->call('moveSelected')->assertHasNoErrors();
        $this->assertSame($homework->id, $quiz->fresh()->category_id);

        $this->page(Setup::class)->set('weights.item-'.$this->item->id, '25')->call('saveWeights')->assertHasNoErrors()->assertSee('38.46%'); // 25 of the 25 + 40 typed.
        $this->assertEquals(25, $this->item->fresh()->weight);
        $this->page(Setup::class)->set('weights.item-'.$this->item->id, 'much')->call('saveWeights')->assertHasErrors('weights.item-'.$this->item->id);

        $this->page(Setup::class)->call('step', 'category-'.$homework->id, 1);
        $this->assertGreaterThan($this->item->fresh()->position, $homework->fresh()->position);

        $this->page(Setup::class)->call('editCategory', 0)->set('form.aggregation', 'weighted_mean')->call('saveCategory')->assertHasNoErrors();
        $this->assertSame('weighted_mean', GradeBook::tree($this->course)->root->aggregation->value);

        $this->page(Setup::class)->call('editCategory', $homework->id)->set('form.parent_id', (string) $homework->id)
            ->call('saveCategory')->assertHasErrors('form.parent_id');

        $this->page(Setup::class)->call('deleteCategory', $homework->id)->assertDontSee('Homework total');
        $this->assertNull($quiz->fresh()->category_id);
    }

    public function test_the_weight_in_the_item_dialog_wins_over_the_table(): void
    {
        $this->page(Setup::class)->call('editItem', $this->item->id)->set('weight', '30')->call('saveItem')
            ->assertHasNoErrors()->assertSet('weights.item-'.$this->item->id, '30')
            ->call('saveWeights');

        $this->assertEquals(30, $this->item->fresh()->weight);
    }

    public function test_saving_one_weight_takes_as_many_queries_in_a_big_gradebook(): void
    {
        $count = function (string $weight): int {
            $page = $this->page(Setup::class)->set('weights.item-'.$this->item->id, $weight);
            DB::enableQueryLog();
            DB::flushQueryLog();
            $page->call('saveWeights')->assertHasNoErrors();

            return count(DB::getQueryLog());
        };

        $few = $count('10');
        GradeItem::factory()->count(10)->for($this->course)->create();
        GradeBook::saveCategory($this->course, ['name' => 'Homework']);

        $this->assertLessThanOrEqual($few + 3, $count('20')); // Three more: the places of the new rows are looked at once.
        $this->assertEquals(20, $this->item->fresh()->weight);
    }

    public function test_category_and_item_settings_are_checked_and_saved(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create()->gradeItem;
        $page = $this->page(Setup::class)->assertSee(route('activities.edit', $quiz->activity_id))->call('newCategory')
            ->set(['form.name' => 'Homework', 'form.aggregation' => 'mean', 'form.max_points' => '10', 'form.min_points' => '10', 'form.pass_points' => '11'])
            ->call('saveCategory')->assertHasErrors(['form.min_points', 'form.pass_points'])
            ->set(['form.min_points' => '1', 'form.pass_points' => '5.5', 'form.is_visible' => false, 'form.hidden_until' => '2099-01-02T10:00', 'form.locked' => true])
            ->call('saveCategory')->assertHasNoErrors()->assertSee('Hidden until');
        $category = GradeCategory::firstWhere('name', 'Homework');
        $this->assertSame(['1.00', '5.50', false, true, '2099-01-02'], [$category->min_points, $category->pass_points, $category->is_visible, $category->locked, $category->hidden_until->format('Y-m-d')]);
        $page->call('editCategory', $category->id)->assertSet('form.pass_points', '5.5')->assertSet('form.locked', true);

        $page->call('editItem', $this->item->id)->set(['info' => 'Bring a calculator', 'min_points' => '100'])->call('saveItem')->assertHasErrors('min_points')
            ->set('min_points', '-20')->call('saveItem')->assertHasNoErrors()->assertSee('Bring a calculator');
        $this->assertEquals(-20, $this->item->fresh()->min_points);
        $page->call('editItem', $quiz->id)->set('min_points', '5')->call('saveItem')->assertHasNoErrors();
        $this->assertEquals(0, $quiz->fresh()->min_points); // The activity marks from 0.
    }

    public function test_the_user_report_says_whether_the_pass_mark_is_reached(): void
    {
        GradeBook::updateItem($this->item, ['pass_points' => 50]);
        GradeBook::record($this->item, $this->student, 40, null, $this->teacher);
        $this->page(UserReport::class, ['student' => (string) $this->student->id])->assertSee('Below the pass mark of 50')->assertDontSee('Passed');
        GradeBook::saveCategory($this->course, ['pass_points' => 30], GradeBook::tree($this->course)->root);
        $this->page(UserReport::class, ['student' => (string) $this->student->id])->assertSeeInOrder(['Below the pass mark of 50', 'Course total', 'Passed']);
    }

    public function test_an_item_can_use_a_scale(): void
    {
        $scale = Scale::create(['course_id' => $this->course->id, 'name' => 'Effort', 'words' => ['Poor', 'Fair', 'Great']]);
        $this->page(Setup::class)->call('newItem')
            ->set(['title' => 'Class work', 'type' => 'scale', 'scale_id' => (string) $scale->id])->call('saveItem')->assertHasNoErrors();
        $item = GradeItem::firstWhere('title', 'Class work');

        $this->page(SingleView::class, ['item' => (string) $item->id])->set("rows.{$this->student->id}.points", '3')->call('save')->assertHasNoErrors();
        $this->assertEquals(3, Grade::sole()->points);
        $this->page(SingleView::class, ['item' => (string) $item->id])->set("rows.{$this->student->id}.points", '4')->call('save')
            ->assertHasErrors("rows.{$this->student->id}.points");
        $this->page(CourseGrades::class)->assertSee('Great');

        // A scale in use keeps its length and stays.
        $this->page(ScaleList::class)->call('editScale', $scale->id)->set('words', "Poor\nGreat")->call('save')->assertHasErrors('words')
            ->set('words', "Weak\nFair\nGreat")->call('save')->assertHasNoErrors()
            ->call('deleteScale', $scale->id);
        $this->assertNotSoftDeleted($scale->fresh());
        $this->assertSame(['Weak', 'Fair', 'Great'], $scale->fresh()->words);
    }

    public function test_ids_from_another_course_are_not_found(): void
    {
        $other = Course::factory()->create();
        $item = GradeItem::factory()->for($other)->create();
        $category = GradeBook::saveCategory($other, ['name' => 'Elsewhere']);
        $scale = Scale::create(['course_id' => $other->id, 'name' => 'Theirs', 'words' => ['No', 'Yes']]);
        $outcome = Outcome::create(['course_id' => $other->id, 'name' => 'Theirs', 'short_name' => 'T1']);
        $stranger = User::factory()->enrolledIn($other)->create();
        $group = Group::factory()->for($other)->create();

        foreach ([
            fn () => $this->page(Setup::class)->call('editCategory', $category->id),
            fn () => $this->page(Setup::class)->call('deleteCategory', $category->id),
            fn () => $this->page(Setup::class)->call('setCategoryHidden', $category->id, true),
            fn () => $this->page(Setup::class)->call('step', 'item-'.$item->id, 1),
            fn () => $this->page(Setup::class)->set(['selected' => ['item-'.$this->item->id], 'moveTo' => (string) $category->id])->call('moveSelected'),
            fn () => $this->page(SingleView::class)->set('item', (string) $item->id),
            fn () => $this->page(SingleView::class)->set('student', (string) $stranger->id),
            fn () => $this->page(SingleView::class)->set('group', (string) $group->id),
            fn () => $this->page(UserReport::class)->set('student', (string) $stranger->id),
            fn () => $this->page(History::class)->set('item', (string) $item->id),
            fn () => $this->page(ScaleList::class)->call('editScale', $scale->id),
            fn () => $this->page(ScaleList::class)->call('deleteScale', $scale->id),
            fn () => $this->page(OutcomeList::class)->call('editOutcome', $outcome->id),
            fn () => $this->page(OutcomeList::class)->call('deleteOutcome', $outcome->id),
        ] as $index => $call) {
            $this->assertRefused($call, (string) $index);
        }

        $this->page(Setup::class)->set('weights.item-'.$item->id, '5')->call('saveWeights');
        $this->assertNull($item->fresh()->weight);
        $this->assertNull($this->item->fresh()->category_id);
    }

    public function test_someone_without_the_role_cannot_replay_an_action(): void
    {
        foreach ([$this->student, $this->assistant] as $user) {
            foreach ([
                [Setup::class, 'saveWeights'], [Setup::class, 'saveCategory'], [Setup::class, 'saveItem'], [Import::class, 'save'],
                [LetterList::class, 'save'], [ScaleList::class, 'save'], [OutcomeList::class, 'save'], [OutcomeList::class, 'newOutcome'],
            ] as [$page, $action]) {
                $open = $this->page($page); // Opened by the teacher, then replayed by someone else.
                $this->actingAs($user->fresh());
                $this->assertRefused(fn () => $open->call($action), "$page $action");
            }
        }

        $open = $this->page(SingleView::class, ['item' => (string) $this->item->id])->set("rows.{$this->student->id}.points", '100');
        $this->actingAs($this->student->fresh());
        $this->assertRefused(fn () => $open->call('save'));
        $this->assertSame(0, Grade::whereNotNull('points')->count());
    }

    public function test_single_view_saves_changes_and_reports_errors_in_their_row(): void
    {
        $id = $this->student->id;
        $this->page(SingleView::class, ['item' => (string) $this->item->id], $this->assistant)
            ->assertSee(['Amina Student', 'Ben Student'])
            ->set(["rows.$id.points" => '101'])->call('save')->assertHasErrors("rows.$id.points")
            ->set(["rows.$id.points" => '55.5', "rows.$id.feedback" => 'Fine', "rows.$id.excluded" => true])->call('save')->assertHasNoErrors();

        $grade = Grade::where('user_id', $id)->sole();
        $this->assertSame([55.5, 'Fine', true, $this->assistant->id], [(float) $grade->points, $grade->feedback, $grade->excluded, $grade->graded_by]);
        $this->assertFalse($this->second->grades()->exists());

        // By student, on the same component.
        $this->page(SingleView::class, ['student' => (string) $this->second->id])->assertSee('Paper exam')
            ->set("rows.{$this->item->id}.points", '20')->call('save')->assertHasNoErrors();
        $this->assertEquals(20, $this->second->grades()->sole()->points);
    }

    public function test_single_view_does_not_overwrite_what_somebody_else_just_saved(): void
    {
        $row = "rows.{$this->student->id}.points";
        $page = $this->page(SingleView::class, ['item' => (string) $this->item->id])->set($row, '50');
        GradeBook::record($this->item, $this->student, 80, null, $this->assistant);

        $page->call('save')->assertHasErrors($row);
        $this->assertEquals(80, Grade::sole()->points);

        $page->call('save')->assertHasNoErrors();
        $this->assertEquals(50, Grade::sole()->points);
    }

    public function test_single_view_hides_locks_and_fills_one_students_grades(): void
    {
        $small = GradeItem::factory()->for($this->course)->create(['title' => 'Quick test', 'max_points' => 10]);
        $row = "rows.{$this->item->id}.";
        $page = $this->page(SingleView::class, ['student' => (string) $this->student->id])
            ->set([$row.'points' => '70', $row.'hidden' => true, $row.'locked' => true])->call('save')->assertHasNoErrors();
        $grade = $this->item->grades()->sole();
        $this->assertSame(['70.00', true, true], [$grade->points, $grade->is_hidden, $grade->locked]);

        // A value that does not fit every item changes nothing. The locked grade stays out of it.
        $page->set(['bulk' => 'all', 'bulk_points' => '11'])->call('insert')->assertHasErrors('bulk_points')->assertSee('Quick test: Enter a mark from 0 to 10');
        $page->set('bulk_points', '7')->call('insert')->assertHasNoErrors();
        $this->assertEquals([70, 7], [$grade->fresh()->points, $small->grades()->sole()->points]);

        $page->set($row.'locked', false)->call('save')->assertHasNoErrors();
        $this->assertFalse($grade->fresh()->locked);
        $this->assertTrue($grade->fresh()->is_hidden);
    }

    public function test_single_view_shows_nothing_when_the_chosen_group_leaves_the_student_out(): void
    {
        $this->course->update(['group_mode' => 'visible']);
        $group = Group::factory()->for($this->course)->create();

        $this->page(SingleView::class, ['student' => (string) $this->student->id])->assertSee('Paper exam')
            ->set('group', (string) $group->id)->assertOk()->assertSee('Nothing to show')
            ->set('group', '')->assertDontSee('Nothing to show');
    }

    public function test_bulk_insert_fills_empty_grades_and_clearing_an_override_brings_the_quiz_mark_back(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create()->gradeItem;
        GradeBook::record($quiz, $this->student, 70);

        $page = $this->page(SingleView::class, ['item' => (string) $quiz->id])->set('bulk_points', '10')->call('insert')->assertHasNoErrors();
        $this->assertEquals([70, 10], [$this->student->grades()->sole()->points, $this->second->grades()->sole()->points]);

        $page->set(['bulk' => 'all', 'bulk_points' => '20'])->call('insert');
        $this->assertEquals(20, $this->student->grades()->sole()->points);
        $this->assertTrue($this->student->grades()->sole()->overridden);

        $page->call('clearOverride', $this->student->id);
        $this->assertFalse($this->student->grades()->sole()->overridden);
        $this->assertNotEquals(20, $this->student->grades()->sole()->points);
    }

    public function test_an_assistant_with_separate_groups_only_reaches_their_own_students(): void
    {
        $this->course->update(['group_mode' => 'separate']);
        [$mine, $theirs] = Group::factory()->count(2)->for($this->course)->create();
        DB::table('group_members')->insert([
            ['group_id' => $mine->id, 'user_id' => $this->assistant->id, 'added_at' => now()],
            ['group_id' => $mine->id, 'user_id' => $this->student->id, 'added_at' => now()],
            ['group_id' => $theirs->id, 'user_id' => $this->second->id, 'added_at' => now()],
        ]);
        GradeBook::record($this->item, $this->second, 33.33, 'Private', $this->teacher);

        foreach ([CourseGrades::class, SingleView::class, UserReport::class, History::class] as $page) {
            $this->page($page, [], $this->assistant)->assertDontSee(['Ben Student', '33.33']);
        }

        $this->page(UserReport::class, ['student' => 'all'], $this->assistant)->assertSee('Amina Student')->assertDontSee('Ben Student');
        $this->assertRefused(fn () => $this->page(UserReport::class, [], $this->assistant)->set('student', (string) $this->second->id));
        $this->assertRefused(fn () => $this->page(CourseGrades::class, [], $this->assistant)->call('saveMark', $this->item->id, $this->second->id, '1'));
        $this->assertRefused(fn () => $this->page(CourseGrades::class, [], $this->assistant)->set('group', (string) $theirs->id));
        $this->assertStringNotContainsString('Ben Student', $this->actingAs($this->assistant->fresh())->get(route('grades.export', $this->course))->streamedContent());

        $this->page(SingleView::class, ['item' => (string) $this->item->id])->assertSee('Ben Student');
    }

    public function test_the_user_report_shows_weights_contribution_and_the_students_own_view(): void
    {
        $hidden = GradeItem::factory()->for($this->course)->hidden()->create(['title' => 'Draft marks']);
        GradeBook::record($this->item, $this->student, 40, null, $this->teacher);
        GradeBook::record($hidden, $this->student, 90, null, $this->teacher);

        // Two items of 100 points: each counts for half, so they add 20% and 45%.
        $this->page(UserReport::class, ['student' => (string) $this->student->id])
            ->assertSeeInOrder(['Paper exam', '50.00%', '40.00', '20.00%', 'Draft marks', '(hidden)', '45.00%', 'Course total', '65.00%'])
            ->set('as_student', true)->assertSee('Paper exam')->assertDontSee('Draft marks')->assertSee('40.00%');
    }

    public function test_summary_shows_the_numbers_of_each_item(): void
    {
        GradeBook::record($this->item, $this->student, 40, null, $this->teacher);
        GradeBook::record($this->item, $this->second, 80, null, $this->teacher);

        $this->page(Summary::class)->assertSeeInOrder(['Paper exam', '60.00', '40.00', '80.00', '2', 'Course total', '60.00%', '40.00%', '80.00%', '2']);
    }

    public function test_history_lists_and_filters_changes(): void
    {
        foreach ([[$this->teacher, $this->student, 40, null], [$this->assistant, $this->student, 45, 'Better'], [$this->teacher, $this->second, 80, null]] as [$marker, $student, $points, $feedback]) {
            $this->actingAs($marker);
            GradeBook::record($this->item, $student, $points, $feedback, $marker);
        }

        $this->assertCount(3, $this->page(History::class)->assertSee(['40.00', '45.00', 'Feedback changed', 'Asha Assistant'])->viewData('events'));
        $this->assertCount(1, $this->page(History::class, ['student' => (string) $this->second->id])->viewData('events'));
        $this->assertCount(1, $this->page(History::class, ['grader' => (string) $this->assistant->id])->viewData('events'));
        $this->assertCount(0, $this->page(History::class, ['grader' => 'none'])->viewData('events'));
        $this->actingAs($this->student);
        GradeBook::record(Activity::factory()->for($this->course)->quiz()->create()->gradeItem, $this->student, 77);
        $this->assertCount(1, $this->page(History::class, ['grader' => 'none'])->assertSee('Automatic')->viewData('events'));
        Grade::where('points', 77)->sole()->delete();
        $this->assertCount(1, $this->page(History::class)->set('revised', true)->viewData('events'));
        $this->assertCount(0, $this->page(History::class)->set('from', now()->addDays(2)->format('Y-m-d'))->viewData('events'));
        $this->assertCount(3, $this->page(History::class)->set('to', now()->addDays(2)->format('Y-m-d'))->viewData('events'));
        $this->assertCount(3, $this->page(History::class)->set('from', 'soon')->viewData('events'));
    }

    public function test_letters_follow_the_course_then_the_site(): void
    {
        GradeBook::saveCategory($this->course, ['display' => 'letter'], new GradeCategory);
        GradeBook::record($this->item, $this->student, 91, null, $this->teacher);
        $this->page(CourseGrades::class)->assertSee('A-');

        $this->page(LetterList::class)->set('own', true)
            ->set('rows', [['letter' => 'Pass', 'lower' => '50']])->call('save')->assertHasErrors('rows')
            ->set('rows', [['letter' => 'Pass', 'lower' => '50'], ['letter' => 'Fail', 'lower' => '0']])->call('save')->assertHasNoErrors();
        $this->page(CourseGrades::class)->assertSee('Pass');

        $this->page(LetterList::class)->set('own', false)->call('save');
        $this->assertSame(0, GradeLetter::count());
    }

    public function test_export_choices_reach_the_file(): void
    {
        $other = GradeItem::factory()->for($this->course)->create(['title' => 'Oral test']);
        GradeBook::record($this->item, $this->student, 91, 'Well done', $this->teacher);

        $url = $this->page(ExportOptions::class)->set(['items' => [(string) $this->item->id], 'display' => 'letter', 'feedback' => true, 'separator' => 'semicolon'])->viewData('url');
        $csv = $this->actingAs($this->teacher->fresh())->get($url)->assertOk()->streamedContent();

        $this->assertStringContainsString('amina@example.test;A-;"Well done";', $csv);
        $this->assertStringNotContainsString($other->title, $csv);
        $this->get(route('grades.export', [$this->course, 'display' => 'nonsense']))->assertSessionHasErrors('display');
    }

    public function test_an_exported_file_comes_back_in_and_locked_grades_stay(): void
    {
        $locked = GradeItem::factory()->for($this->course)->create(['title' => 'Oral test', 'locked' => true]);
        $csv = "\xEF\xBB\xBFName,Email,Paper exam (100),Paper exam feedback,Oral test (100)\n"
            ."Amina Student,AMINA@example.test,\"72,5\",Good,50\nBen Student,ben@example.test,,,\n";

        $this->page(Import::class)->set('file', UploadedFile::fake()->createWithContent('grades.csv', $csv))
            ->call('readFile')->assertHasNoErrors()
            ->assertSet('map', ['', 'email', 'item-'.$this->item->id, 'feedback-'.$this->item->id, 'item-'.$locked->id])
            ->call('save')->assertHasNoErrors()->assertSet('result', ['saved' => 1, 'locked' => 1, 'overridden' => 0]);

        $this->assertSame(['72.50', 'Good'], array_values(Grade::sole()->only('points', 'feedback')));
        $this->assertSame($this->teacher->id, Grade::sole()->graded_by);
    }

    public function test_an_import_makes_new_items_and_asks_before_replacing_a_typed_grade(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz'])->gradeItem;
        GradeBook::record($quiz, $this->student, 90, null, $this->teacher, 'gradebook');
        $import = fn (string $rows) => $this->page(Import::class)
            ->set('file', UploadedFile::fake()->createWithContent('grades.csv', "email,Week one quiz,Oral test (20)\n$rows"))
            ->call('readFile')->assertHasNoErrors();

        // A problem in a later row takes the new item back as well.
        $import("amina@example.test,60,15\nben@example.test,,21\n")->set('map.2', 'new')->call('save')->assertHasErrors('file');
        $this->assertFalse(GradeItem::where('title', 'Oral test')->exists());

        $import("amina@example.test,60,15\n")->set('map.2', 'new')->call('save')->assertHasNoErrors()
            ->assertSet('result', ['saved' => 1, 'locked' => 0, 'overridden' => 1])->assertSee('1 grade typed in the gradebook was kept.');
        $oral = GradeItem::where('title', 'Oral test')->sole();
        $this->assertEquals([20, 15, 90], [$oral->max_points, $oral->grades()->sole()->points, $quiz->grades()->sole()->points]);

        $import("amina@example.test,60,15\n")->set('replace', true)->call('save')->assertSet('result', ['saved' => 1, 'locked' => 0, 'overridden' => 0]);
        $this->assertEquals(60, $quiz->grades()->sole()->points);
    }

    public function test_an_import_with_a_problem_changes_nothing(): void
    {
        $csv = "email;Paper exam\namina@example.test;50\nstranger@example.test;60\nben@example.test;101\n";

        $page = $this->page(Import::class)->set('file', UploadedFile::fake()->createWithContent('grades.csv', $csv))
            ->call('readFile')->call('save')->assertHasErrors('file')->assertSee(['stranger@example.test', 'Row 4']);
        $this->assertSame(0, Grade::count());

        $page->set('map', ['email', ''])->call('save')->assertHasErrors('file');
        $this->page(Import::class)->set('file', UploadedFile::fake()->createWithContent('grades.csv', 'only one line'))->call('readFile')->assertHasErrors('file');
    }

    public function test_outcomes_are_written_by_teachers_and_read_by_students(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['title' => 'Week one quiz']);
        $secret = Activity::factory()->for($this->course)->quiz()->hidden()->create(['title' => 'Surprise quiz']);

        $this->page(OutcomeList::class)->call('newOutcome')
            ->set(['name' => 'Explains the water cycle', 'short_name' => 'LO1', 'linked' => [(string) $quiz->id, (string) $secret->id]])
            ->call('save')->assertHasNoErrors()->assertSee(['LO1', 'Week one quiz', 'Surprise quiz']);

        $foreign = Activity::factory()->quiz()->create();
        $this->page(OutcomeList::class)->call('newOutcome')->set(['name' => 'X', 'short_name' => 'X', 'linked' => [(string) $foreign->id]])
            ->call('save')->assertHasErrors('linked.0');

        $this->page(OutcomeList::class, [], $this->student)->assertSee(['LO1', 'Week one quiz'])->assertDontSee(['Surprise quiz', 'Add outcome']);
    }

    /** @param  array<string, mixed>  $data */
    private function page(string $class, array $data = [], ?User $as = null)
    {
        $page = Livewire::actingAs(($as ?? $this->teacher)->fresh());
        EditMode::put(true);

        return $page->test($class, ['course' => $this->course->fresh()] + $data);
    }

    /** 403, 404 or not found while looking the record up: never a success. */
    private function assertRefused(callable $call, string $what = ''): void
    {
        try {
            $status = (fn () => $this->lastState->getResponse()->status())->call($call());
        } catch (ModelNotFoundException) {
            $status = 404;
        }

        $this->assertContains($status, [403, 404], $what);
    }
}
