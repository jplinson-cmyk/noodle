<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Levels\Livewire\Block;
use Addons\Levels\Livewire\CoursePoints;
use Addons\Levels\Livewire\Settings;
use Addons\Levels\Models\ActivityPoints;
use Addons\Levels\Models\CourseRules;
use Addons\Levels\Models\Shown;
use Addons\Levels\Points;
use App\Accounts\ExportPersonalData;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Completion\Completion;
use App\Content\Outline;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Category;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\Post;
use App\Models\Section;
use App\Models\User;
use App\People\Accounts;
use App\People\RoleSwitch;
use App\Personal\DashboardLayout;
use App\Settings\Settings as Site;
use App\Support\Navigation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\AddonTestCase;

class LevelsTest extends AddonTestCase
{
    protected string $addon = 'levels';

    private Course $course;

    private Section $section;

    private User $teacher;

    private User $assistant;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['title' => 'Rivers']);
        $this->section = Section::factory()->for($this->course)->create(['position' => 1]);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(['name' => 'Tess Teacher']);
        $this->assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create(['name' => 'Asa Assistant']);
        $this->student = User::factory()->enrolledIn($this->course)->create(['name' => 'Sam Student']);
    }

    public function test_the_tables_come_and_go(): void
    {
        $with = array_column(Schema::getTables(), 'name');
        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertEqualsCanonicalizing(['levels_courses', 'levels_activities', 'levels_shown'], array_values(array_diff($with, array_column(Schema::getTables(), 'name'))));
    }

    public function test_without_the_switch_there_is_no_menu_item_and_no_page(): void
    {
        foreach ([$this->student, $this->assistant, $this->teacher, User::factory()->admin()->create()] as $person) {
            $this->actingAs($person)->get(route('levels.course', $this->course))->assertNotFound();
            $this->assertNotContains('levels.course', $this->menu($person));
        }

        $this->rules(['is_on' => false]);
        $this->actingAs($this->student)->get(route('levels.course', $this->course))->assertNotFound();
        Livewire::test(Block::class)->assertSee('None of your courses gives points.');

        $this->rules();
        $this->get(route('levels.course', $this->course))->assertOk();
        $this->assertContains('levels.course', $this->menu($this->student));
        $this->assertNotContains('levels.settings', $this->menu($this->student));
        $this->assertContains('levels.settings', $this->menu($this->teacher));
    }

    public function test_who_may_open_the_pages(): void
    {
        $this->rules();
        $elsewhere = User::factory()->enrolledIn(Course::factory()->create())->create();
        [$points, $settings] = [route('levels.course', $this->course), route('levels.settings', $this->course)];

        $this->get($points)->assertRedirect(route('login'));
        $this->get($settings)->assertRedirect(route('login'));

        foreach ([
            [$this->student, 200, 403], [$elsewhere, 404, 404], [$this->assistant, 200, 403], [$this->teacher, 200, 200],
            [User::factory()->admin()->create(), 200, 200],
        ] as [$person, $first, $second]) {
            $this->actingAs($person)->get($points)->assertStatus($first);
            $this->actingAs($person)->get($settings)->assertStatus($second);
        }

        $this->course->update(['is_published' => false]);
        $this->actingAs($this->student)->get($points)->assertNotFound();
        $this->actingAs($this->teacher)->get($points)->assertOk();
        $this->course->delete();
        $this->get($points)->assertNotFound();
    }

    public function test_every_action_asks_again(): void
    {
        $this->rules(['ranking' => true]);

        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])->call('download', 'csv')->assertForbidden();
        Livewire::actingAs($this->teacher)->test(CoursePoints::class, ['course' => $this->course])->set('shown', true)->assertForbidden();
        Livewire::test(CoursePoints::class, ['course' => $this->course])->call('download', 'exe')->assertStatus(422);

        // The rights go while the page is open.
        $settings = Livewire::test(Settings::class, ['course' => $this->course]);
        $overview = Livewire::test(CoursePoints::class, ['course' => $this->course]);
        $own = Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course]);
        Enrolment::query()->update(['ended_at' => now()]);
        $this->actingAs($this->student->fresh());
        $own->set('shown', true)->assertNotFound();
        $this->actingAs($this->teacher->fresh());
        $settings->call('save')->assertNotFound();
        $overview->call('download', 'csv')->assertNotFound();
        $this->assertSame(0, Shown::count());
    }

    public function test_from_the_settings_to_a_level(): void
    {
        $quiz = $this->activity(['title' => 'Big quiz']);
        $this->activity(['title' => 'Read this']);
        $forum = $this->forum();

        $this->actingAs($this->teacher)->get(route('levels.settings', $this->course))->assertOk()
            ->assertSee(['Level 2 starts at 100.', 'Level 3 starts at 300.', 'Level 20 starts at 19000.', 'Big quiz']);
        Livewire::test(Settings::class, ['course' => $this->course])
            ->set('settings.is_on', true)->set('settings.points_activity', '30')->set('settings.points_second_level', '50')
            ->assertSee('Level 3 starts at 150.')
            ->set("own.{$quiz->id}", '100')
            ->call('save')->assertHasNoErrors()->assertRedirect(route('levels.course', $this->course));
        $this->assertDatabaseHas('audit_events', ['name' => 'levels.settings_updated', 'course_id' => $this->course->id]);

        $this->actingAs($this->student)->get(route('levels.course', $this->course))->assertOk()
            ->assertSee(['Level 1', '0 points', '50 more points to level 2', 'Nothing yet.', 'Finish an activity: 30 points', 'Write in a forum: 5 points for a post', 'up to 3 posts a day count'])
            ->assertSeeInOrder(['Still to do', 'Big quiz', '100 points', 'Read this', '30 points'])
            ->assertDontSee('Ranking');

        Completion::record($quiz, $this->student, 'manual');
        $this->writePost($forum, $this->student);

        $this->get(route('levels.course', $this->course))
            ->assertSee(['Level 2', '105 points', '45 more points to level 3', '1 forum post'])->assertDontSee('Nothing yet.');
        Livewire::test(Block::class)->assertSee(['Rivers', 'Level 2', '45 more points to level 3']);
        Livewire::actingAs($this->teacher)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSeeInOrder(['Sam Student', '2', '105'])->assertDontSee('Asa Assistant');

        // An empty field goes back to the standard number.
        Livewire::test(Settings::class, ['course' => $this->course])->assertSet("own.{$quiz->id}", 100)->set("own.{$quiz->id}", '')->call('save')->assertHasNoErrors();
        $this->assertSame(35, $this->points());
        $this->assertSame(0, ActivityPoints::count());
        $this->assertSame(1, CourseRules::count());
    }

    public function test_the_settings_refuse_wrong_numbers_and_activities_of_others(): void
    {
        $here = $this->activity();
        $there = Activity::factory()->create(['completion_rule' => 'manual']);

        Livewire::actingAs($this->teacher)->test(Settings::class, ['course' => $this->course])
            ->set('settings.points_activity', '')->set('settings.points_post', '1001')->set('settings.posts_per_day', '0')->set('settings.points_course', '-1')
            ->set('settings.points_second_level', '0')->set("own.{$here->id}", '1.5')
            ->call('save')->assertHasErrors(['settings.points_activity', 'settings.points_post', 'settings.posts_per_day', 'settings.points_course', 'settings.points_second_level', "own.{$here->id}"]);
        $this->assertSame(0, CourseRules::count());

        Livewire::test(Settings::class, ['course' => $this->course])->set("own.{$there->id}", '7')->set("own.{$here->id}", '0')
            ->call('save')->assertHasNoErrors()->assertRedirect(route('courses.show', $this->course));
        $this->assertSame([$here->id => 0], ActivityPoints::pluck('points', 'activity_id')->all());
        $this->assertFalse(CourseRules::sole()->is_on);
    }

    public function test_two_teachers_can_save_at_the_same_time(): void
    {
        $quiz = $this->activity();
        $first = Livewire::actingAs($this->teacher)->test(Settings::class, ['course' => $this->course]);
        $second = Livewire::test(Settings::class, ['course' => $this->course]);
        $first->set("own.{$quiz->id}", '5')->call('save')->assertHasNoErrors();
        $second->set("own.{$quiz->id}", '6')->call('save')->assertHasNoErrors();

        $this->assertSame([6], ActivityPoints::pluck('points')->all());
        $this->assertSame(1, CourseRules::count());
    }

    public function test_every_source_gives_its_points_and_takes_them_back(): void
    {
        $this->rules();
        $one = $this->activity();
        $two = $this->activity();
        ActivityPoints::create(['activity_id' => $two->id, 'points' => 7]);

        Completion::record($one, $this->student, 'manual');
        $this->assertSame(20, $this->points());
        Completion::record($two, $this->student, 'manual'); // the last one, so the course is finished too
        $this->assertSame(20 + 7 + 100, $this->points());
        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])->assertSee(['You finished the course', '127 points', 'Level 2']);

        Completion::forget($two, $this->student);
        $this->assertSame(20, $this->points());
        $one->delete();
        $this->assertSame(0, $this->points());

        // People who are no student stay out of it, and so does another course.
        Completion::record($two, $this->student, 'manual');
        ActivityCompletion::factory()->create(['activity_id' => $two->id, 'user_id' => $this->teacher->id]);
        $this->assertSame([$this->student->id => 107], Points::for($this->course)->all());
        $this->assertSame([], Points::for($this->course, [$this->teacher->id])->all());
        $this->assertSame([], Points::for(Course::factory()->create())->all());
    }

    public function test_posts_count_up_to_the_limit_of_a_day(): void
    {
        $this->rules();
        $forum = $this->forum();
        $this->travelTo('2026-03-10 12:00');

        foreach (range(1, 5) as $ignored) {
            $this->writePost($forum, $this->student);
        }
        $this->assertSame(15, $this->points());

        $this->writePost($forum, $this->student, ['created_at' => '2026-03-09 23:59:59']);
        $this->assertSame(20, $this->points());
        $this->writePost($forum, $this->student, ['created_at' => '2026-03-08 10:00:00', 'private_to_user_id' => $this->teacher->id]);
        $this->writePost($forum, $this->student, ['created_at' => '2026-03-08 10:00:00', 'deleted_at' => now()]);
        $this->writePost($forum, $this->teacher, ['created_at' => '2026-03-08 10:00:00']);
        $this->assertSame(20, $this->points());
        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSeeInOrder(['Forum posts: 3 of 5 counted', '15 points', '1 forum post', '5 points']);

        // In Manila that second before midnight is the morning of the 10th.
        Site::set('timezone', 'Asia/Manila');
        $this->assertSame(15, $this->points());

        Discussion::query()->update(['deleted_at' => now()]);
        $this->assertSame(0, $this->points());
    }

    /** @return array<string, array{int, int, ?int, int}> */
    public static function borders(): array
    {
        return [
            'nothing' => [0, 1, 100, 0], 'one below level 2' => [99, 1, 1, 99], 'exactly level 2' => [100, 2, 200, 0],
            'one below level 3' => [299, 2, 1, 99], 'exactly level 3' => [300, 3, 300, 0],
            'one below the highest' => [18999, 19, 1, 99], 'the highest' => [19000, 20, null, 100], 'far above' => [500000, 20, null, 100],
        ];
    }

    #[DataProvider('borders')]
    public function test_the_borders_of_the_levels(int $points, int $level, ?int $left, int $percent): void
    {
        $this->assertSame(compact('points', 'level', 'left', 'percent'), (new CourseRules)->standing($points));
    }

    public function test_the_highest_level_has_no_bar(): void
    {
        $this->rules(['points_second_level' => 1, 'points_activity' => 1000]);
        Completion::record($this->activity(), $this->student, 'manual');

        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])->assertSee(['Level 20', 'You have reached the highest level.'])->assertDontSee('more points to level');
    }

    public function test_only_students_who_say_yes_are_in_the_ranking(): void
    {
        $rules = $this->rules();
        $other = User::factory()->enrolledIn($this->course)->create(['name' => 'Olga Other']);
        User::factory()->enrolledIn($this->course)->create(['name' => 'Shy Sheila']);
        $gone = User::factory()->create(['name' => 'Gone George']);
        Enrolment::factory()->ended()->create(['course_id' => $this->course->id, 'user_id' => $gone->id]);
        $activity = $this->activity();
        Completion::record($activity, $other, 'manual');
        Shown::insert([['course_id' => $this->course->id, 'user_id' => $other->id], ['course_id' => $this->course->id, 'user_id' => $gone->id]]);

        $page = Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])->assertDontSee(['Ranking', 'Olga Other']);
        $page->set('shown', true)->assertSet('shown', false);
        $this->assertSame(2, Shown::count(), 'no yes while the teacher has it off');

        $rules->update(['ranking' => true]);
        $page = Livewire::test(CoursePoints::class, ['course' => $this->course])
            ->assertSee(['Ranking', 'Olga Other'])->assertDontSee(['Shy Sheila', 'Gone George', 'Sam Student'])->assertDontSeeHtml('>2.</span>')
            ->set('shown', true)->assertSeeInOrder(['1.', 'Olga Other', '2.', 'Sam Student', 'You']);

        // Twice yes, from two windows, is one row.
        Livewire::test(CoursePoints::class, ['course' => $this->course])->assertSet('shown', true)->set('shown', true);
        $this->assertSame(1, Shown::where('user_id', $this->student->id)->count());

        Completion::record($activity, $this->student, 'manual');
        Livewire::test(CoursePoints::class, ['course' => $this->course])->assertSee('Sam Student')->assertDontSeeHtml('>2.</span>'); // the same points share a place

        $page->set('shown', false)->assertDontSee('Sam Student')->assertSee('Olga Other');
        $this->assertDatabaseMissing('levels_shown', ['user_id' => $this->student->id]);
    }

    public function test_the_ranking_shows_twenty_places_and_your_own(): void
    {
        $this->rules(['ranking' => true]);
        $activity = $this->activity();
        $others = User::factory()->count(22)->enrolledIn($this->course)->sequence(fn ($sequence) => ['name' => 'Classmate '.($sequence->index + 1).'!'])->create();
        $others->each(fn (User $other) => ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $other->id]));
        Shown::insert($others->concat([$this->student])->map(fn (User $user) => ['course_id' => $this->course->id, 'user_id' => $user->id])->all());

        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSee('Classmate 20!')->assertDontSee('Classmate 21!')->assertSeeInOrder(['23.', 'Sam Student']);
    }

    public function test_separate_groups_keep_the_ranking_and_the_overview_apart(): void
    {
        $this->rules(['ranking' => true]);
        $this->course->update(['group_mode' => 'separate']);
        $mate = User::factory()->enrolledIn($this->course)->create(['name' => 'Mia Mate']);
        $far = User::factory()->enrolledIn($this->course)->create(['name' => 'Fay Faraway']);
        [$red, $blue] = Group::factory()->for($this->course)->count(2)->sequence(['name' => 'Red'], ['name' => 'Blue'])->create()->all();
        $this->join($red, $this->student, $mate, $this->assistant);
        $this->join($blue, $far);
        Shown::insert(array_map(fn (User $user) => ['course_id' => $this->course->id, 'user_id' => $user->id], [$mate, $far]));

        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])->assertSee(['Mia Mate', 'The people in your groups'])->assertDontSee('Fay Faraway');

        Livewire::actingAs($this->assistant)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSee(['Mia Mate', 'Sam Student', 'Red'])->assertDontSee(['Fay Faraway', 'Blue', route('levels.settings', $this->course)])
            ->set('group', (string) $blue->id)->assertDontSee(['Fay Faraway', 'Mia Mate'])->assertSee('No students found');

        Livewire::actingAs($this->teacher)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSee(['Mia Mate', 'Fay Faraway', route('levels.settings', $this->course)])->set('group', (string) $blue->id)->assertSee('Fay Faraway')->assertDontSee('Mia Mate');
    }

    public function test_staff_sort_and_download_what_they_see(): void
    {
        $this->rules();
        $best = User::factory()->enrolledIn($this->course)->create(['name' => 'Zoe Zenith', 'email' => 'zoe@example.com']);
        $activity = $this->activity(['is_visible' => false]); // hidden later, still earned
        ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $best->id]);
        $group = Group::factory()->for($this->course)->create();
        $this->join($group, $best);

        $page = Livewire::actingAs($this->assistant)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSeeInOrder(['Sam Student', 'Zoe Zenith'])->set('order', 'points')->assertSeeInOrder(['Zoe Zenith', 'Sam Student']);
        $page->call('download', 'xlsx')->assertFileDownloaded();
        $page->set('group', (string) $group->id)->call('download', 'csv')->assertFileDownloaded();
        $csv = base64_decode($page->effects['download']['content']);
        $this->assertStringContainsString('"Zoe Zenith",zoe@example.com,1,20', $csv);
        $this->assertStringNotContainsString('Sam Student', $csv);
        $this->assertDatabaseHas('audit_events', ['name' => 'levels.points.downloaded', 'course_id' => $this->course->id, 'user_id' => $this->assistant->id]);
    }

    public function test_the_number_of_queries_does_not_grow_with_the_class(): void
    {
        $this->rules(['ranking' => true]);
        $activity = $this->activity();
        $forum = $this->forum();
        $grow = function (int $to) use ($activity, $forum): void {
            User::factory()->count($to - $this->course->students()->count())->enrolledIn($this->course)->create()->each(function (User $user) use ($activity, $forum): void {
                ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $user->id]);
                $this->writePost($forum, $user);
                Shown::create(['course_id' => $this->course->id, 'user_id' => $user->id]);
            });
        };
        $count = function (callable $what): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $what();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $page = fn (User $user) => fn () => $this->actingAs($user->fresh())->get(route('levels.course', $this->course))->assertOk();
        $all = fn (): array => [$count(fn () => Points::for($this->course)), $count($page($this->teacher)), $count($page($this->student))];

        $grow(5);
        $all(); // the first pages of a test also read the settings of the site
        $few = $all();
        $grow(50);

        $this->assertSame($few, $all());
        $this->assertSame(3, $few[0]);
        $this->assertCount(50, Points::for($this->course));
    }

    public function test_all_pages_open_when_there_is_nothing(): void
    {
        $this->rules(['ranking' => true]);
        $this->section->delete();

        $this->actingAs($this->student)->get(route('levels.course', $this->course))->assertOk()->assertSee(['Nothing yet.', 'Nobody is in the ranking yet.']);
        $this->actingAs($this->teacher)->get(route('levels.settings', $this->course))->assertOk()->assertSee('No activity in this course has completion conditions');
        $this->course->enrolments()->where('role', CourseRole::Student)->delete();
        $this->get(route('levels.course', $this->course))->assertOk()->assertSee('No students found');

        // Without completion tracking, and after the end.
        $this->course->update(['completion_enabled' => false, 'ends_at' => now()->subDay()]);
        $this->get(route('levels.settings', $this->course))->assertSee('Completion tracking is off for this course');
        Enrolment::factory()->create(['course_id' => $this->course->id, 'user_id' => $this->student->id]);
        $this->actingAs($this->student->fresh())->get(route('levels.course', $this->course))->assertOk()->assertSee('This course has ended')->assertDontSee('Finish an activity');
    }

    public function test_a_teacher_can_look_as_a_student(): void
    {
        $this->rules(['ranking' => true]);
        $this->actingAs($this->teacher);
        RoleSwitch::start($this->course, 'student');

        Livewire::test(CoursePoints::class, ['course' => $this->course])->assertSee(['Your level', '0 points'])->assertDontSee(['Show me in the ranking', 'Sam Student'])
            ->set('shown', true)->assertForbidden();
        RoleSwitch::start($this->course, 'guest');
        $this->get(route('levels.course', $this->course))->assertNotFound();
    }

    public function test_the_name_of_an_activity_that_was_hidden_is_not_shown(): void
    {
        $this->rules();
        $activity = $this->activity(['title' => 'Secret plan']);
        Completion::record($activity, $this->student, 'manual');
        $activity->update(['is_visible' => false]);

        Livewire::actingAs($this->student)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSee('An activity that is not shown now')->assertDontSee('Secret plan');
        $this->assertSame(120, $this->points());
    }

    public function test_the_dashboard_block_has_each_course_of_the_student_only(): void
    {
        $this->rules();
        $draft = Course::factory()->unpublished()->create(['title' => 'Still a draft']);
        $off = Course::factory()->create(['title' => 'Without points']);
        $taught = Course::factory()->create(['title' => 'I teach here']);
        CourseRules::insert([['course_id' => $draft->id, 'is_on' => true], ['course_id' => $off->id, 'is_on' => false], ['course_id' => $taught->id, 'is_on' => true]]);
        Enrolment::factory()->create(['course_id' => $draft->id, 'user_id' => $this->student->id]);
        Enrolment::factory()->create(['course_id' => $off->id, 'user_id' => $this->student->id]);
        Enrolment::factory()->teacher()->create(['course_id' => $taught->id, 'user_id' => $this->student->id]);

        Livewire::actingAs($this->student)->test(Block::class)->assertSee(['Rivers', 'Level 1'])->assertDontSee(['Still a draft', 'Without points', 'I teach here']);

        DashboardLayout::add($this->student, 'levels');
        $this->get(route('dashboard'))->assertOk();
    }

    public function test_your_data_has_your_own_points_and_nobody_elses(): void
    {
        $this->rules(['ranking' => true]);
        $other = User::factory()->enrolledIn($this->course)->create();
        Completion::record($this->activity(), $this->student, 'manual');
        Shown::create(['course_id' => $this->course->id, 'user_id' => $this->student->id]);

        $this->assertSame([['course' => 'Rivers', 'points' => 120, 'level' => 2, 'in_ranking' => true]], ExportPersonalData::data($this->student)['levels']);
        $this->assertSame([['course' => 'Rivers', 'points' => 0, 'level' => 1, 'in_ranking' => false]], ExportPersonalData::data($other)['levels']);
        $this->assertSame([], ExportPersonalData::data(User::factory()->create())['levels']);
    }

    public function test_erasing_a_person_takes_them_out_of_the_ranking(): void
    {
        $this->rules(['ranking' => true]);
        $other = User::factory()->enrolledIn($this->course)->create();
        Shown::insert([['course_id' => $this->course->id, 'user_id' => $this->student->id], ['course_id' => $this->course->id, 'user_id' => $other->id]]);

        Accounts::erase($this->student);

        $this->assertSame([$other->id], Shown::pluck('user_id')->all());
        $this->assertSame([$other->id], Points::for($this->course)->keys()->all());
    }

    public function test_a_backup_brings_the_settings_and_with_people_also_who_is_shown(): void
    {
        Storage::fake('local');
        Notification::fake();
        $this->rules(['points_post' => 9, 'ranking' => true]);
        $this->activity(['title' => 'Read']);
        $second = $this->activity(['title' => 'Write']);
        ActivityPoints::create(['activity_id' => $second->id, 'points' => 60]);
        Completion::record($second, $this->student, 'manual');
        Shown::create(['course_id' => $this->course->id, 'user_id' => $this->student->id]);
        $admin = User::factory()->admin()->create();
        $file = sys_get_temp_dir().'/levels-'.uniqid().'.zip';

        try {
            foreach ([true, false] as $people) {
                Writer::write($this->course, $file, people: $people, files: false);
                $archive = Archive::open($file);
                [$copy] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY-'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();

                $rules = CourseRules::of($copy);
                $this->assertSame([true, 9, true], [$rules->is_on, $rules->points_post, $rules->ranking]);
                $new = $copy->activities()->pluck('id', 'title');
                $this->assertSame([$new['Write'] => 60], ActivityPoints::whereKey($new)->pluck('points', 'activity_id')->all());
                $this->assertSame($people ? [$this->student->id] : [], Shown::where('course_id', $copy->id)->pluck('user_id')->all());
                $this->assertSame($people ? [$this->student->id => 60] : [], Points::for($copy)->all());
            }
        } finally {
            File::delete($file);
        }

        $this->assertSame(1, Shown::where('course_id', $this->course->id)->count());
    }

    public function test_a_copied_activity_starts_with_the_standard_number(): void
    {
        $this->rules();
        $activity = $this->activity();
        ActivityPoints::create(['activity_id' => $activity->id, 'points' => 60]);
        $elsewhere = Course::factory()->create();
        CourseRules::create(['course_id' => $elsewhere->id, 'is_on' => true, 'points_activity' => 3]);
        $elsewhere->enrolments()->create(['user_id' => $this->student->id, 'role' => CourseRole::Student]);

        $activity->refresh();
        $here = Outline::duplicate($activity);
        $there = Outline::duplicate($activity, Section::factory()->for($elsewhere)->create());
        ActivityCompletion::factory()->create(['activity_id' => $here->id, 'user_id' => $this->student->id]);
        ActivityCompletion::factory()->create(['activity_id' => $there->id, 'user_id' => $this->student->id]);

        $this->assertSame(20, $this->points());
        $this->assertSame([3], Points::for($elsewhere)->values()->all());
        $this->assertEquals([$this->course->id => 20, $elsewhere->id => 3], Points::of($this->student, [$this->course->id, $elsewhere->id])->all());
    }

    public function test_a_reset_of_the_course_takes_the_points_along(): void
    {
        $this->rules();
        Completion::record($this->activity(), $this->student, 'manual');
        $this->writePost($this->forum(), $this->student);
        $this->assertSame(125, $this->points());

        ResetCourse::run($this->course, ['types' => ['forum'], 'completion' => true]);

        $this->assertSame(0, $this->points());
        $this->assertTrue(CourseRules::of($this->course)->is_on);
    }

    public function test_a_wrong_address_is_not_found(): void
    {
        $this->rules();
        $this->actingAs($this->teacher)->get('/addons/levels/courses/abc')->assertNotFound();
        $this->get('/addons/levels/courses/'.($this->course->id + 99))->assertNotFound();
        $this->get('/addons/levels/courses/'.($this->course->id + 99).'/settings')->assertNotFound();
    }

    public function test_names_are_never_taken_as_html(): void
    {
        $this->rules(['ranking' => true]);
        $evil = User::factory()->enrolledIn($this->course)->create(['name' => '<script>alert(1)</script>']);
        Shown::create(['course_id' => $this->course->id, 'user_id' => $evil->id]);
        $this->course->update(['title' => '<b>Bold course</b>']);
        $this->activity(['title' => '<i>Quiz</i>']);

        foreach ([$this->student, $this->teacher] as $person) {
            $this->actingAs($person)->get(route('levels.course', $this->course))->assertOk()->assertDontSeeHtml(['<script>alert(1)', '<i>Quiz</i>', '<b>Bold course</b>']);
        }
        $this->get(route('levels.settings', $this->course))->assertOk()->assertDontSeeHtml(['<i>Quiz</i>', '<b>Bold course</b>']);
        Livewire::actingAs($this->student)->test(Block::class)->assertDontSeeHtml('<b>Bold course</b>');
    }

    public function test_a_long_class_is_paged(): void
    {
        $this->rules();
        User::factory()->count(54)->enrolledIn($this->course)->sequence(fn ($sequence) => ['name' => sprintf('Pupil %02d', $sequence->index + 1)])->create();

        Livewire::actingAs($this->teacher)->test(CoursePoints::class, ['course' => $this->course])
            ->assertSee('Pupil 01')->assertDontSee('Pupil 54')
            ->call('nextPage')->assertSee('Pupil 54')->assertDontSee('Pupil 01')
            ->set('order', 'points')->assertSee('Pupil 01');
    }

    public function test_the_day_of_a_post_goes_by_a_time_zone_west_of_greenwich(): void
    {
        $this->rules();
        $forum = $this->forum();
        $this->travelTo('2026-03-10 12:00');
        Site::set('timezone', 'America/New_York');

        // 03:00 UTC on the 10th is still the evening of the 9th there; the next two are the 10th.
        $this->writePost($forum, $this->student, ['created_at' => '2026-03-10 03:00:00']);
        $this->writePost($forum, $this->student, ['created_at' => '2026-03-10 05:00:00']);
        $this->writePost($forum, $this->student, ['created_at' => '2026-03-10 06:00:00']);
        $this->rules(['posts_per_day' => 1]);

        $this->assertSame(10, $this->points());
    }

    public function test_the_day_of_a_post_goes_by_the_summer_time_of_that_day(): void
    {
        $this->rules(['posts_per_day' => 1]);
        $forum = $this->forum();
        Site::set('timezone', 'Europe/Berlin');

        // Winter there is one hour ahead and summer two; the clock changed on 29 March. Asked in summer and in winter.
        foreach (['2026-07-01 12:00', '2026-12-01 12:00'] as $now) {
            Post::query()->delete();
            $this->travelTo($now);
            $this->writePost($forum, $this->student, ['created_at' => '2026-03-10 12:00:00']);
            $this->writePost($forum, $this->student, ['created_at' => '2026-03-10 22:30:00']); // 23:30, still the 10th
            $this->assertSame(5, $this->points());
            $this->writePost($forum, $this->student, ['created_at' => '2026-05-10 12:00:00']);
            $this->writePost($forum, $this->student, ['created_at' => '2026-05-10 22:30:00']); // 00:30, the 11th
            $this->assertSame(15, $this->points());
            $this->writePost($forum, $this->student, ['created_at' => '2019-05-10 12:00:00']); // before the first change on the list
            $this->assertSame(20, $this->points());
        }
    }

    /** @param  array<string, mixed>  $values */
    private function rules(array $values = []): CourseRules
    {
        return CourseRules::updateOrCreate(['course_id' => $this->course->id], $values + ['is_on' => true]);
    }

    /** @param  array<string, mixed>  $values */
    private function activity(array $values = []): Activity
    {
        return Activity::factory()->for($this->section)->page()->create($values + ['course_id' => $this->course->id, 'completion_rule' => 'manual']);
    }

    private function forum(): Discussion
    {
        $activity = Activity::factory()->for($this->section)->forum()->create(['course_id' => $this->course->id]);

        return Discussion::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->teacher->id]);
    }

    /** @param  array<string, mixed>  $values */
    private function writePost(Discussion $discussion, User $user, array $values = []): void
    {
        Post::factory()->create($values + ['discussion_id' => $discussion->id, 'user_id' => $user->id]);
    }

    private function join(Group $group, User ...$people): void
    {
        DB::table('group_members')->insert(array_map(fn (User $user) => ['group_id' => $group->id, 'user_id' => $user->id, 'added_at' => now()], $people));
    }

    private function points(): ?int
    {
        return Points::for($this->course, [$this->student->id])->get($this->student->id);
    }

    /** @return list<string> */
    private function menu(User $user): array
    {
        $this->actingAs($user);

        return array_column(Navigation::course($this->course, $user), 'route');
    }
}
