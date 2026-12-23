<?php

namespace Tests\Feature\CourseRules;

use App\Availability\Availability;
use App\Content\Outline;
use App\Courses\RunImport;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Livewire\CourseTools\ImportCourse;
use App\Models\Activity;
use App\Models\Course;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\Group;
use App\Models\Question;
use App\Models\QuizAttempt;
use App\Models\Scale;
use App\Models\Section;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\Queue;
use Livewire\Livewire;

class ImportCourseTest extends CourseRulesTestCase
{
    private Course $target;

    protected function setUp(): void
    {
        parent::setUp();

        Section::factory()->for($this->course)->create(['position' => 0, 'title' => '']);
        $this->target = Course::factory()->create(['is_published' => true, 'starts_at' => null, 'ends_at' => null]);
        Outline::begin($this->target, 1);
        $this->target->enrolments()->create(['user_id' => $this->teacher->id, 'role' => CourseRole::Teacher]);
    }

    public function test_the_steps_add_everything_to_the_end_and_replace_nothing(): void
    {
        $general = Activity::factory()->for($this->course->sections()->where('position', 0)->sole())->page()->create(['course_id' => $this->course->id, 'title' => 'Welcome']);
        $first = $this->activity(['type' => 'link', 'title' => 'Read', 'completion_rule' => 'manual']);
        $first->link()->create(['url' => 'https://example.org/']);
        $essay = Activity::factory()->for($this->section)->assignment()->create(['course_id' => $this->course->id, 'title' => 'Essay', 'due_at' => '2030-05-01 10:00:00']);
        $category = GradeBook::saveCategory($this->course, ['name' => 'Work']);
        $scale = Scale::create(['course_id' => $this->course->id, 'name' => 'Words', 'words' => ['Poor', 'Good']]);
        GradeBook::updateItem(GradeBook::itemFor($essay), ['category_id' => $category->id, 'type' => 'scale', 'scale_id' => $scale->id, 'weight' => 30]);
        $essay->update(['availability' => $this->rules([['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete']])]);
        GradeBook::record(GradeItem::sole(), $this->student, 2, null, $this->teacher);

        $page = Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
            ->assertSee($this->course->title)
            ->call('next')->assertHasErrors('sourceId')
            ->set('sourceId', (string) $this->course->id)->call('next')->assertSee('Include activities and resources')
            ->call('next')->assertSee(['Week one', 'Essay', 'Welcome'])
            ->call('next')->assertSee('Perform import')
            ->call('import')->assertHasNoErrors()->assertSee('Import finished: 1 sections and 3 activities were added.')->assertDontSee('could not be copied');

        $page->call('import')->assertStatus(409);

        $this->assertSame(['General', 'Section 1', 'Week one'], $this->target->sections()->get()->pluck('title')->all());
        $this->assertSame(['Welcome'], $this->target->sections()->first()->activities()->pluck('title')->all());

        [$newFirst, $newEssay] = $this->target->sections()->get()->last()->activities()->get()->all();
        $this->assertNotSame($first->id, $newFirst->id);
        $this->assertSame('https://example.org/', $newFirst->link->url);
        $this->assertSame('2030-05-01 10:00:00', $newEssay->due_at->toDateTimeString());
        $this->assertSame($newFirst->id, $newEssay->availability['conditions'][0]['activity_id']);

        $item = $newEssay->gradeItem;
        $this->assertSame([null, '30.00', 'scale', $this->target->id], [$item->category_id, $item->weight, $item->type, $item->scale->course_id]);
        $this->assertSame(0, $item->grades()->count());

        // The original is as it was.
        $old = GradeItem::where('activity_id', $essay->id)->sole();
        $this->assertSame([$category->id, $scale->id], [$old->category_id, $old->scale_id]);
        $this->assertNotNull($general->fresh());
        $this->assertDatabaseHas('audit_events', ['name' => 'course.imported', 'course_id' => $this->target->id]);
    }

    public function test_only_what_was_chosen_comes_along_and_a_lost_condition_keeps_people_out(): void
    {
        $first = $this->activity(['type' => 'link', 'title' => 'Read', 'completion_rule' => 'manual']);
        $first->link()->create(['url' => 'https://example.org/']);
        $second = $this->activity(['type' => 'link', 'title' => 'Then this', 'availability' => $this->rules([['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete']], must: false)]);
        $second->link()->create(['url' => 'https://example.org/2']);
        $this->section->update(['is_visible' => false]);
        $this->target->enrolments()->create(['user_id' => $this->student->id, 'role' => CourseRole::Student]);

        Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
            ->set('sourceId', (string) $this->course->id)->call('next')
            ->set('names', false)->set('visibility', false)->call('next')
            ->call('selectAll', false)->call('next')->assertHasErrors('sectionIds')
            ->set('sectionIds', [(string) $this->section->id])->set('activityIds', [(string) $second->id])
            ->call('next')->call('import')->assertHasNoErrors();

        $section = $this->target->sections()->get()->last();
        $this->assertSame('Section 2', $section->title);
        $this->assertTrue($section->is_visible);
        $this->assertSame(['Then this'], $section->activities()->pluck('title')->all());
        $this->assertFalse(Availability::check($section->activities()->sole(), $this->student->fresh())->open);
    }

    public function test_groups_are_matched_by_name_and_made_only_when_asked(): void
    {
        $red = Group::factory()->for($this->course)->create(['name' => 'Red', 'enrolment_key' => 'secret-key']);
        $activity = $this->activity(['type' => 'link', 'availability' => $this->rules([['type' => 'group', 'group_id' => $red->id]])]);
        $activity->link()->create(['url' => 'https://example.org/']);

        $import = fn (bool $groups) => Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
            ->set('sourceId', (string) $this->course->id)->call('next')->set('groups', $groups)->call('next')->call('next')->call('import')->assertHasNoErrors();

        $import(false);
        $this->assertSame(0, Group::where('course_id', $this->target->id)->count());

        $import(true);
        $new = Group::where('course_id', $this->target->id)->sole();
        $this->assertSame(['Red', null], [$new->name, $new->enrolment_key]);
        $this->assertSame($new->id, $this->target->sections()->get()->last()->activities()->sole()->availability['conditions'][0]['group_id']);
    }

    public function test_grade_categories_and_manual_items_come_along_when_asked(): void
    {
        $outer = GradeBook::saveCategory($this->course, ['name' => 'Outer', 'aggregation' => 'mean']);
        $inner = GradeBook::saveCategory($this->course, ['name' => 'Inner', 'parent_id' => $outer->id]);
        $manual = GradeBook::addManualItem($this->course, ['title' => 'Attendance', 'category_id' => $inner->id, 'max_points' => 20]);
        $essay = Activity::factory()->for($this->section)->assignment()->create([
            'course_id' => $this->course->id, 'availability' => $this->rules([['type' => 'grade', 'item' => $manual->id, 'min' => 50, 'max' => null]]),
        ]);
        GradeBook::updateItem(GradeBook::itemFor($essay), ['category_id' => $outer->id]);

        for ($time = 0; $time < 2; $time++) { // the second time nothing is made twice
            Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
                ->set('sourceId', (string) $this->course->id)->call('next')->set('gradebook', true)->call('next')->call('next')->call('import')->assertHasNoErrors();
        }

        $categories = GradeCategory::where('course_id', $this->target->id)->whereNotNull('parent_id')->get()->keyBy('name');
        $this->assertCount(2, $categories);
        $this->assertSame('mean', $categories['Outer']->aggregation->value);
        $this->assertSame($categories['Outer']->id, $categories['Inner']->parent_id);

        $new = GradeItem::where('course_id', $this->target->id)->whereNull('activity_id')->sole();
        $this->assertSame(['Attendance', '20.00', $categories['Inner']->id], [$new->title, $new->max_points, $new->category_id]);

        $copy = Activity::where('course_id', $this->target->id)->first();
        $this->assertSame($categories['Outer']->id, $copy->gradeItem->category_id);
        $this->assertSame($new->id, $copy->availability['conditions'][0]['item']);
        $this->assertSame([$inner->id, $outer->id], [$manual->fresh()->category_id, $essay->gradeItem()->sole()->category_id]);
    }

    public function test_a_subsection_comes_with_what_is_inside(): void
    {
        $subsection = $this->activity(['type' => 'subsection', 'title' => 'Extra']);
        $inner = $subsection->subsection()->create(['course_id' => $this->course->id, 'title' => '', 'position' => 0]);
        Activity::factory()->for($inner)->page()->create(['course_id' => $this->course->id, 'title' => 'Deep']);

        Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
            ->set('sourceId', (string) $this->course->id)->call('next')->call('next')->call('next')->call('import')->assertHasNoErrors();

        $copy = Activity::where('course_id', $this->target->id)->where('type', 'subsection')->sole();
        $this->assertSame(['Deep'], $copy->subsection->activities()->pluck('title')->all());
    }

    public function test_a_quiz_comes_with_its_questions_and_is_open_as_before(): void
    {
        $quiz = Activity::factory()->for($this->section)->quiz()->create(['course_id' => $this->course->id, 'title' => 'Check']);
        Question::factory()->singleChoice()->inQuiz($quiz)->create();
        QuizAttempt::factory()->for($quiz)->for($this->student)->create();

        Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
            ->set('sourceId', (string) $this->course->id)->call('next')->call('next')->call('next')->call('import')->assertHasNoErrors();

        $copy = Activity::where('course_id', $this->target->id)->where('type', 'quiz')->sole();
        $this->assertTrue($copy->is_visible);
        $this->assertSame(1, $copy->slots()->count());
        $this->assertSame(0, $copy->attempts()->count());
    }

    public function test_the_import_runs_in_the_background_and_asks_for_the_right_again(): void
    {
        Queue::fake();
        $page = Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
            ->set('sourceId', (string) $this->course->id)->call('next')->call('next')->call('next')
            ->call('import')->assertSee('The import is running');
        (clone $page)->call('import')->assertStatus(409);
        $page->call('arrive')->assertSee('The import is running');

        $job = Queue::pushed(RunImport::class)->sole();
        $this->target->enrolments()->where('user_id', $this->teacher->id)->update(['ended_at' => now()]);
        $job->by = $this->teacher->fresh();
        $this->assertThrows(fn () => $job->handle(), AuthorizationException::class);
        $job->failed(null);
        $this->target->enrolments()->where('user_id', $this->teacher->id)->update(['ended_at' => null]);
        $this->actingAs($this->teacher->fresh());
        $page->call('arrive')->assertSee('The import did not work')->call('import')->assertSee('The import is running');

        $job = Queue::pushed(RunImport::class)->last();
        $job->by = $this->teacher->fresh();
        $job->handle();
        $page->call('arrive')->assertSee('Import finished');
    }

    public function test_people_import_only_between_courses_they_teach(): void
    {
        $foreign = Course::factory()->create(['title' => 'Not mine at all']);
        $ended = Course::factory()->create(['title' => 'Left long ago']);
        $ended->enrolments()->create(['user_id' => $this->teacher->id, 'role' => CourseRole::Teacher, 'ended_at' => now()]);

        foreach ([$foreign, $ended] as $course) {
            Livewire::actingAs($this->teacher)->test(ImportCourse::class, ['course' => $this->target])
                ->assertDontSee($course->title)->set('sourceId', (string) $course->id)->call('next')->assertNotFound();
        }

        foreach ([$this->student, User::factory()->enrolledIn($this->target, CourseRole::Assistant)->create()] as $person) {
            $this->assertContains($this->actingAs($person)->get(route('courses.import', $this->target))->status(), [403, 404]);
        }

        Livewire::actingAs(User::factory()->admin()->create())->test(ImportCourse::class, ['course' => $this->target])->assertSee('Not mine at all');
    }
}
