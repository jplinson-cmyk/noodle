<?php

namespace Tests\Feature\Addons;

use Addons\Sample\Models\Answer;
use Addons\Sample\Models\Sample;
use App\Accounts\ExportPersonalData;
use App\Activities\ActivityTypes;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Tables;
use App\Backups\Writer;
use App\Content\Outline;
use App\Enums\CourseRole;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Home\Dashboard;
use App\Models\Activity;
use App\Models\Category;
use App\Models\Course;
use App\Models\DashboardBlock;
use App\Models\Section;
use App\Models\User;
use App\Personal\DashboardLayout;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use Tests\AddonTestCase;

/** What a plugin can add to the core, tried with a small one that is written into a temporary folder. */
class HooksTest extends AddonTestCase
{
    protected string $addon = 'sample';

    private static string $folder;

    private Course $course;

    private User $student;

    private User $teacher;

    public static function setUpBeforeClass(): void
    {
        parent::setUpBeforeClass();

        self::$folder = sys_get_temp_dir().'/noodle-sample-'.uniqid();

        foreach (self::FILES as $name => $text) {
            (new Filesystem)->ensureDirectoryExists(dirname(self::$folder.'/'.$name));
            file_put_contents(self::$folder.'/'.$name, $text);
        }
    }

    public static function tearDownAfterClass(): void
    {
        (new Filesystem)->deleteDirectory(self::$folder);

        parent::tearDownAfterClass();
    }

    protected function folder(): string
    {
        return self::$folder;
    }

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['format_options' => ['layout' => 'one']]);
        Outline::begin($this->course, 1);
        $this->student = User::factory()->enrolledIn($this->course)->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
    }

    public function test_an_activity_is_made_shown_and_copied_like_any_other(): void
    {
        $section = $this->section();
        $this->actingAs($this->teacher)->get(route('activities.create', [$this->course, $section, 'sample']))->assertOk()->assertSee('Words of the sample');
        Livewire::test(CreateActivity::class, ['course' => $this->course, 'section' => $section, 'type' => 'sample'])
            ->set('title', 'Shells')->set('settings.words', 'Spiral and round')->call('save')->assertHasNoErrors();

        $activity = Activity::where('type', 'sample')->sole();
        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()->assertSee('Spiral and round');
        $this->get(route('sample.mine'))->assertOk()->assertSee('A page of its own');

        $copy = Outline::duplicate($activity);
        $this->assertSame('Spiral and round', Sample::find($copy->id)->words);
        $this->assertFalse(Outline::hasWork($activity));

        // Turned off: the page still opens, and nothing in the database changes.
        $this->turnOff();
        $this->get(route('activities.show', $activity))->assertOk()->assertSee('not available at the moment')->assertDontSee('Spiral and round');
        $this->assertSame(2, Sample::count());
    }

    public function test_a_block_can_be_placed_and_loads_after_the_page(): void
    {
        $this->actingAs($this->student);
        $this->assertContains('sample', DashboardLayout::available($this->student));
        Livewire::test(Dashboard::class)->call('addBlock', 'sample')->assertOk();

        $this->get(route('dashboard'))->assertOk()->assertSee('__lazyLoad')->assertDontSee('Inside the sample block');
        Livewire::test(DashboardLayout::component('sample'))->assertSee('Inside the sample block');
        $this->assertSame('home.course-overview', DashboardLayout::component('courses'));

        $this->turnOff();
        $this->get(route('dashboard'))->assertOk()->assertDontSee('__lazyLoad');
        $this->assertNotContains('sample', DashboardLayout::blocks($this->student, 'main')->pluck('type'));
        $this->assertSame(1, DashboardBlock::where('type', 'sample')->count());
    }

    public function test_sections_are_shown_another_way_only_where_the_plugin_says_so_and_the_page_lists_them(): void
    {
        $show = fn (User $user) => $this->actingAs($user)->get(route('courses.show', $this->course))->assertOk();

        $show($this->student)->assertDontSee('Sections as a sample');

        $this->course->update(['code' => 'SAMPLE']);
        $show($this->student)->assertSee('Sections as a sample: Section 1.')->assertDontSee('id="section-'.$this->section()->id.'"', false);
        $this->get(route('courses.show', [$this->course, 'section' => $this->section()->id]))->assertOk()->assertDontSee('Sections as a sample');

        $this->withSession(['edit_mode' => true]);
        $show($this->teacher)->assertDontSee('Sections as a sample');

        $this->course->update(['format_options' => null]);
        $show($this->student)->assertDontSee('Sections as a sample');
    }

    public function test_its_tables_are_in_a_backup_and_come_back(): void
    {
        $activity = Activity::factory()->for($this->section())->create(['type' => 'sample', 'title' => 'Shells']);
        Sample::create(['activity_id' => $activity->id, 'words' => 'Spiral', 'made_by' => $this->teacher->id, 'options' => ['size' => 'small']]);
        Answer::create(['activity_id' => $activity->id, 'user_id' => $this->student->id, 'answer' => 'Round']);

        $tables = array_keys(Tables::all(true));
        $this->assertLessThan(array_search('enrolments', $tables), array_search('sample', $tables));
        $this->assertGreaterThan(array_search('workshop_scores', $tables), array_search('sample_answers', $tables));
        $this->assertArrayNotHasKey('sample_answers', Tables::all(false));
        $this->assertTrue(Tables::isList('sample', 'options'));

        foreach ([false, true] as $people) {
            $copy = $this->restored($people);
            $new = Activity::where('course_id', $copy->id)->sole();
            $settings = Sample::findOrFail($new->id);

            $this->assertSame(['Spiral', ['size' => 'small'], $people ? $this->teacher->id : null], [$settings->words, $settings->options, $settings->made_by]);
            $this->assertSame($people ? [[$this->student->id, 'Round']] : [], Answer::where('activity_id', $new->id)->get()->map(fn (Answer $answer) => [$answer->user_id, $answer->answer])->all());
        }
    }

    public function test_the_copy_of_a_persons_data_has_what_the_plugin_knows(): void
    {
        $activity = Activity::factory()->for($this->section())->create(['type' => 'sample']);
        Answer::create(['activity_id' => $activity->id, 'user_id' => $this->student->id, 'answer' => 'Round']);

        $data = ExportPersonalData::data($this->student);
        $this->assertSame(['Round'], $data['sample']);
        $this->assertSame($this->student->email, $data['account']['email']); // a plugin never replaces what the core gives
        $this->assertSame([], ExportPersonalData::data($this->teacher)['sample']);
    }

    public function test_the_hooks_ask_the_database_nothing(): void
    {
        $count = function (): int {
            $this->actingAs($this->student->fresh());
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->get(route('courses.show', $this->course))->assertOk();
            $this->get(route('dashboard'))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $count(); // warms anything loaded once
        $with = $count();
        $this->turnOff();

        $this->assertSame($with, $count());
    }

    /** As on the next request after "Turn off". */
    private function turnOff(): void
    {
        app()->instance('noodle.modules', array_slice(app('noodle.modules'), 0, -1));
        $this->assertArrayNotHasKey('sample', ActivityTypes::all());
    }

    private function section(): Section
    {
        return $this->course->sections()->where('position', 1)->sole();
    }

    private function restored(bool $people): Course
    {
        Storage::fake('local');
        Writer::write($this->course, $file = Storage::disk('local')->path('course.zip'), $people, files: true);
        $archive = Archive::open($file);

        try {
            [$copy, $notes] = Restorer::restore($archive, User::factory()->admin()->create(), [
                'title' => 'Copy', 'code' => 'COPY'.(int) $people, 'category_id' => Category::factory()->create()->id,
            ], $people);
        } finally {
            $archive->close();
        }

        $this->assertSame([], $notes['check']);

        return $copy;
    }

    private const array FILES = [
        'register.php' => <<<'PHP'
            <?php
            use Addons\Sample\Models\{Answer, Sample};
            use Addons\Sample\SampleType;
            use App\Models\{Course, User};

            return [
                'activity_types' => [SampleType::class],
                'blocks' => ['sample' => ['label' => 'Sample block', 'component' => 'sample::latest']],
                'section_list' => [['view' => 'sample::sections', 'when' => fn (Course $course): bool => $course->code === 'SAMPLE']],
                'content_tables' => ['sample' => ['activities', 'activity_id', Sample::class]],
                'people_tables' => ['sample_answers' => ['activities', 'activity_id', Answer::class]],
                'own_data' => [fn (User $user): array => ['account' => [], 'sample' => Answer::where('user_id', $user->id)->pluck('answer')->all()]],
            ];
            PHP,
        'routes.php' => <<<'PHP'
            <?php
            use Illuminate\Support\Facades\Route;

            Route::livewire('mine', Addons\Sample\Livewire\Mine::class)->name('mine');
            PHP,
        'migrations/2026_12_23_000000_sample_create_tables.php' => <<<'PHP'
            <?php
            use Illuminate\Database\Migrations\Migration;
            use Illuminate\Database\Schema\Blueprint;
            use Illuminate\Support\Facades\Schema;

            return new class extends Migration
            {
                public function up(): void
                {
                    Schema::create('sample', function (Blueprint $table) {
                        $table->foreignId('activity_id')->primary()->constrained()->restrictOnDelete();
                        $table->text('words');
                        $table->json('options')->nullable();
                        $table->foreignId('made_by')->nullable()->constrained('users')->restrictOnDelete();
                    });
                    Schema::create('sample_answers', function (Blueprint $table) {
                        $table->id();
                        $table->foreignId('activity_id')->constrained()->restrictOnDelete();
                        $table->foreignId('user_id')->constrained()->restrictOnDelete();
                        $table->string('answer');
                        $table->timestamps();
                    });
                }

                public function down(): void
                {
                    Schema::dropIfExists('sample_answers');
                    Schema::dropIfExists('sample');
                }
            };
            PHP,
        'src/SampleType.php' => <<<'PHP'
            <?php
            namespace Addons\Sample;

            use Addons\Sample\Models\{Answer, Sample};
            use App\Activities\ActivityType;
            use App\Models\Activity;

            class SampleType extends ActivityType
            {
                public function key(): string { return 'sample'; }
                public function label(): string { return __('Sample'); }
                public function description(): string { return __('Shows some words.'); }
                public function icon(): string { return 'sparkles'; }
                public function defaults(): array { return ['words' => '']; }
                public function rules(): array { return ['words' => ['required', 'string', 'max:100']]; }
                public function settingsView(): string { return 'sample::settings'; }
                public function load(Activity $a): array { return Sample::firstOrNew(['activity_id' => $a->id], $this->defaults())->only('words'); }
                public function save(Activity $a, array $settings): void { Sample::updateOrCreate(['activity_id' => $a->id], ['words' => $settings['words']]); }
                public function component(): string { return 'sample::view'; }
                public function submitters(Activity $a): array { return Answer::where('activity_id', $a->id)->pluck('user_id')->all(); }
            }
            PHP,
        'src/Models/Sample.php' => <<<'PHP'
            <?php
            namespace Addons\Sample\Models;

            use Illuminate\Database\Eloquent\Model;

            class Sample extends Model
            {
                protected $table = 'sample';
                protected $primaryKey = 'activity_id';
                public $incrementing = false;
                public $timestamps = false;
                protected $guarded = [];
                protected $casts = ['options' => 'array'];
            }
            PHP,
        'src/Models/Answer.php' => <<<'PHP'
            <?php
            namespace Addons\Sample\Models;

            use Illuminate\Database\Eloquent\Model;

            class Answer extends Model
            {
                protected $table = 'sample_answers';
                protected $guarded = [];
            }
            PHP,
        'src/Livewire/View.php' => <<<'PHP'
            <?php
            namespace Addons\Sample\Livewire;

            use Addons\Sample\Models\Sample;
            use App\Models\Activity;
            use Livewire\Attributes\Locked;
            use Livewire\Component;

            class View extends Component
            {
                #[Locked]
                public Activity $activity;

                public function render() { return view('sample::livewire.view', ['words' => Sample::find($this->activity->id)?->words]); }
            }
            PHP,
        'src/Livewire/Latest.php' => <<<'PHP'
            <?php
            namespace Addons\Sample\Livewire;

            class Latest extends \Livewire\Component
            {
                public function render() { return view('sample::livewire.latest'); }
            }
            PHP,
        'src/Livewire/Mine.php' => <<<'PHP'
            <?php
            namespace Addons\Sample\Livewire;

            class Mine extends \Livewire\Component
            {
                public function render() { return view('sample::livewire.mine'); }
            }
            PHP,
        'views/settings.blade.php' => '<flux:input wire:model="settings.words" :label="__(\'Words of the sample\')" />',
        'views/sections.blade.php' => '<p>Sections as a sample: {{ $sections->pluck(\'title\')->join(\', \') }}.</p>',
        'views/livewire/view.blade.php' => '<div>{{ $words }}</div>',
        'views/livewire/latest.blade.php' => '<div><x-block :title="__(\'Sample block\')">Inside the sample block</x-block></div>',
        'views/livewire/mine.blade.php' => '<div>A page of its own</div>',
    ];
}
