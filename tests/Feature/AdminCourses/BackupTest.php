<?php

namespace Tests\Feature\AdminCourses;

use App\Audit\Audit;
use App\Backups\Archive;
use App\Backups\Backups;
use App\Backups\BadBackup;
use App\Backups\Restorer;
use App\Backups\Tables;
use App\Backups\Writer;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\Backup;
use App\Models\Category;
use App\Models\Course;
use App\Models\File as StoredFile;
use App\Models\Grade;
use App\Models\Section;
use App\Models\User;
use App\Settings\Settings;
use Database\Seeders\DemoSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;
use ZipArchive;

class BackupTest extends TestCase
{
    use RefreshDatabase;

    /** Tables that point at a course and stay out of its backup on purpose. */
    private const array LEFT_OUT = [
        'audit_events', 'backups', 'badge_awards', 'badges', 'calendar_subscriptions', 'conversation_members', 'conversations',
        'course_copies', 'course_user_flags', 'post_reads', 'discussion_stars', 'enrolment_methods', 'feedback_templates',
        'messages', 'quiz_questions', 'recent_items', 'course_meta_links', 'question_favourites',
    ];

    private string $storage;

    protected function setUp(): void
    {
        parent::setUp();

        $this->storage = sys_get_temp_dir().'/noodle-backup-'.uniqid();
        File::makeDirectory($this->storage.'/app', recursive: true);
        $this->app->useStoragePath($this->storage);
        Storage::fake('local');
        Notification::fake();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->storage);

        parent::tearDown();
    }

    public function test_every_table_of_a_course_is_in_a_backup_or_left_out_on_purpose(): void
    {
        $known = array_keys(Tables::all(true));
        $forgotten = [];

        foreach (Schema::getTables() as $table) {
            $parents = array_column(Schema::getForeignKeys($table['name']), 'foreign_table');

            if (array_intersect($parents, $known) && ! in_array($table['name'], [...$known, ...self::LEFT_OUT], true)) {
                $forgotten[] = $table['name'];
            }
        }

        $this->assertSame([], $forgotten, 'Add these to App\Backups\Tables, or to LEFT_OUT here.');
    }

    public function test_no_id_from_a_file_is_taken_as_it_is(): void
    {
        // Set by Restorer::fixed() or relinkLists(), or not an id of another table.
        $fine = ['courses.id_number', 'groups.id_number', 'grade_items.id_number', 'activities.id_number', 'sections.id_number', 'lti_tools.client_id', 'enrolments.method_id', 'submissions.confirmed_by', 'record_sets.sort_by', 'file_resources.show_type'];
        $raw = [];

        foreach (array_keys(Tables::all(true)) as $table) {
            foreach (array_keys(array_diff_key(Tables::columns($table), Tables::links($table), ['id' => 1])) as $column) {
                if (Str::is(['*_id', '*_by', '*_type', 'path', 'disk', '*password*', '*secret*', '*token*'], $column) && ! in_array("$table.$column", $fine, true)) {
                    $raw[] = "$table.$column";
                }
            }
        }

        $this->assertSame([], $raw);
    }

    public function test_a_course_comes_back_whole_as_a_new_draft(): void
    {
        $this->seed(DemoSeeder::class);
        $admin = User::firstWhere('site_role', 'admin');
        $this->actingAs($admin);
        // The demo files start with "Date:", which PHP takes for an email.
        StoredFile::all()->each(fn (StoredFile $file) => Storage::disk('local')->put($file->path, 'Some notes.'));

        foreach (Course::all() as $course) {
            $before = DB::table('activities')->where('course_id', $course->id)->get();
            $first = $this->pack($course, people: true);
            [$copy, $notes] = $this->restore($first, $admin, people: true);

            $this->assertSame(['missing_people' => 0, 'missing_files' => 0, 'check' => []], $notes);
            $this->assertNotSame($course->id, $copy->id);
            $this->assertFalse($copy->is_published);
            $this->assertSame('Copy', $copy->title);
            $this->assertEquals($before, DB::table('activities')->where('course_id', $course->id)->get());

            // A backup of the copy has as many rows of everything.
            $second = $this->pack($copy, people: true);

            foreach ([...array_keys(Tables::all(true)), 'files'] as $table) {
                $this->assertCount(count($this->rows($first, $table)), $this->rows($second, $table), $table);
            }

            // The same people, and whoever restored it: the calendar events of the copy are theirs.
            $emails = fn (string $path) => array_column($this->rows($path, 'users'), 'email');
            $this->assertSame([], array_diff($emails($first), $emails($second), [$admin->email]));
            $this->assertSame([], array_diff($emails($second), $emails($first), [$admin->email]));

            // Nothing in the copy still points at the first course.
            $this->assertSame(0, DB::table('activities')->where('activities.course_id', $copy->id)
                ->join('sections', 'sections.id', '=', 'activities.section_id')->where('sections.course_id', '!=', $copy->id)->count());
        }
    }

    public function test_content_only_has_no_names_and_passwords_never_leave(): void
    {
        $this->seed(DemoSeeder::class);
        $course = Course::firstWhere('code', 'AST-101');
        $course->update(['enrolment_key' => 'join-us-123']);
        $path = $this->pack($course, people: false);

        $zip = new ZipArchive;
        $zip->open($path);
        $text = '';

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = $zip->getNameIndex($i);
            $text .= Str::startsWith($name, 'files/') ? '' : $zip->getFromIndex($i);
            $this->assertStringNotContainsString('enrolments', $name);
            $this->assertStringNotContainsString('submissions', $name);
        }

        $zip->close();
        $this->assertStringNotContainsString('@noodle.test', $text);
        $this->assertStringNotContainsString('enrolment_key', $text);
        $this->assertStringNotContainsString('"password"', $text);
        $this->assertStringContainsString('Introduction to Astronomy', $text);

        [$copy] = $this->restore($path, User::firstWhere('site_role', 'admin'), people: true);
        $this->assertSame(0, $copy->enrolments()->count());
        $this->assertNull($copy->enrolment_key);
    }

    public function test_without_grades_the_work_comes_back_unmarked(): void
    {
        $this->seed(DemoSeeder::class);
        $course = Course::firstWhere('code', 'AST-101');
        $work = DB::table('submissions')->join('activities', 'activities.id', '=', 'submissions.activity_id')->where('course_id', $course->id);
        $this->assertTrue((clone $work)->where('submissions.status', 'marked')->exists());
        (clone $work)->update(['held_points' => 5, 'held_feedback' => 'Secret remark', 'workflow_state' => 'released']);

        Writer::write($course, $path = $this->storage.'/plain.zip', people: true, files: false, grades: false);

        $this->assertSame([], [...$this->rows($path, 'grades'), ...$this->rows($path, 'grading_results')]);
        [$copy] = $this->restore($path, User::firstWhere('site_role', 'admin'), people: true);
        $this->assertSame(0, Grade::whereRelation('gradeItem', 'course_id', $copy->id)->count());
        $copied = DB::table('submissions')->whereIn('activity_id', $copy->activities()->select('id'));
        $this->assertSame((clone $work)->count(), $copied->count());
        $this->assertSame(0, $copied->where(fn ($marked) => $marked->where('status', 'marked')->orWhereNotNull('held_points')
            ->orWhereNotNull('held_feedback')->orWhere('workflow_state', '!=', 'not_marked'))->count());
    }

    public function test_people_without_an_account_are_left_out_and_nobody_gets_an_account(): void
    {
        $this->seed(DemoSeeder::class);
        $path = $this->pack(Course::firstWhere('code', 'AST-101'), people: true);
        User::firstWhere('email', 'student1@noodle.test')->update(['email' => 'moved@noodle.test']);
        $people = User::count();

        [$copy, $notes] = $this->restore($path, $admin = User::firstWhere('site_role', 'admin'), people: true);

        $this->assertSame(1, $notes['missing_people']);
        $this->assertSame($people, User::count());
        $this->assertSame(0, $copy->enrolments()->whereRelation('user', 'email', 'moved@noodle.test')->count());
        $this->assertGreaterThan(0, Grade::whereRelation('gradeItem', 'course_id', $copy->id)->count());

        [$empty] = $this->restore($path, $admin, people: false);
        $this->assertSame(0, $empty->enrolments()->count());
    }

    public function test_restrictions_and_addresses_in_text_follow_the_new_ids(): void
    {
        $course = Course::factory()->create();
        $section = Section::factory()->for($course)->create();
        $group = $course->groups()->create(['name' => 'Blue']);
        $first = Activity::factory()->for($section)->create(['type' => 'page', 'title' => 'First', 'completion_rule' => 'viewed']);
        $first->page()->create(['body' => 'x']);
        $restrict = fn (int $group) => ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [
            ['type' => 'completion', 'activity_id' => $first->id, 'state' => 'complete', 'show' => true],
            ['type' => 'group', 'group_id' => $group, 'show' => false],
        ]];
        $second = Activity::factory()->for($section)->create(['type' => 'page', 'title' => 'Second', 'availability' => $restrict($group->id)]);
        $broken = Activity::factory()->for($section)->create(['type' => 'page', 'title' => 'Broken', 'availability' => $restrict(99999), 'is_visible' => true]);
        $broken->page()->create(['body' => 'x']);
        $course->update(['completion_criteria' => ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$first->id]], 'date' => null, 'grade' => null, 'self' => false]]);
        // Ids of the copy must differ from the old ones for this to prove anything.
        Activity::factory()->create(['type' => 'page']);
        Course::factory()->create()->groups()->create(['name' => 'Other']);
        $admin = User::factory()->admin()->create();
        $picture = FileStore::store($second, UploadedFile::fake()->image('map.png'), 'text', $admin);
        $second->page()->create(['body' => "![Map](/files/{$picture->id}) and [first](/activities/{$first->id}), not https://example.com/files/{$picture->id}"]);

        [$copy, $notes] = $this->restore($this->pack($course, people: false), $admin, people: false);
        $new = Activity::where('course_id', $copy->id)->get()->keyBy('title');
        $conditions = $new['Second']->availability['conditions'];
        $this->assertSame([$new['First']->id, $copy->groups()->sole()->id], [$conditions[0]['activity_id'], $conditions[1]['group_id']]);
        $this->assertTrue($new['Second']->is_visible);
        $this->assertSame([$new['First']->id], $copy->completion_criteria['activities']['ids']);

        // A restriction that no longer means anything must not open the activity to everyone.
        $this->assertSame(['Broken'], $notes['check']);
        $this->assertFalse($new['Broken']->is_visible);
        $file = StoredFile::where('attachable_id', $new['Second']->id)->where('attachable_type', $new['Second']->getMorphClass())->sole();

        $this->assertSame(
            "![Map](/files/{$file->id}) and [first](/activities/{$new['First']->id}), not https://example.com/files/{$picture->id}",
            $new['Second']->page->body,
        );
        $this->assertNotSame($picture->path, $file->path);
        Storage::disk('local')->assertExists($file->path);
    }

    public function test_feedback_answers_come_back_whatever_their_form(): void
    {
        $course = Course::factory()->create();
        $activity = Activity::factory()->for(Section::factory()->for($course))->create(['type' => 'feedback']);
        DB::table('feedbacks')->insert(['activity_id' => $activity->id]);
        $item = DB::table('feedback_items')->insertGetId(['activity_id' => $activity->id, 'type' => 'text', 'prompt' => 'Why?', 'position' => 1]);
        $values = ['"See /activities/'.$activity->id.'"', '4', '["a","b"]'];

        foreach ($values as $i => $value) {
            DB::table('feedback_answers')->insert([
                'feedback_response_id' => DB::table('feedback_responses')->insertGetId(['activity_id' => $activity->id, 'number' => $i + 1, 'submitted_at' => now()]),
                'feedback_item_id' => $item, 'value' => $value,
            ]);
        }

        [$copy] = $this->restore($this->pack($course, people: true), User::factory()->admin()->create(), people: true);
        $new = $copy->activities()->sole()->id;
        $this->assertSame(
            ['See /activities/'.$new, 4, ['a', 'b']],
            DB::table('feedback_answers')->where('feedback_item_id', '!=', $item)->orderBy('id')->pluck('value')->map(fn (string $value) => json_decode($value, true))->all(),
        );
    }

    public function test_a_forged_file_cannot_reach_anything_else(): void
    {
        $admin = User::factory()->admin()->create();
        $manager = User::factory()->manager()->create();
        $victim = Course::factory()->create(['title' => 'Untouched']);
        $theirs = Section::factory()->for($victim)->create();
        $outsider = User::factory()->create();
        $path = $this->forge([
            'courses' => [['id' => 50, 'title' => 'x', 'code' => 'x', 'is_published' => 1, 'self_enrolment' => 1, 'category_id' => 999, 'format' => 'sections', 'enrolment_key' => 'abc']],
            'sections' => [
                ['id' => 5, 'course_id' => $victim->id, 'title' => 'Mine', 'position' => 1],
            ],
            'activities' => [
                ['id' => 7, 'course_id' => $victim->id, 'section_id' => $theirs->id, 'type' => 'page', 'title' => 'Smuggled', 'position' => 1],
                ['id' => 8, 'course_id' => 1, 'section_id' => 5, 'type' => 'made_up', 'title' => 'Unknown type', 'position' => 1],
            ],
            'calendar_events' => [['id' => 1, 'type' => 'site', 'title' => 'For all', 'user_id' => $outsider->id, 'course_id' => null, 'starts_at' => '2026-01-01 00:00:00']],
            'users' => [['id' => 1, 'name' => 'A', 'email' => $outsider->email, 'site_role' => 'admin'], ['id' => 2, 'name' => 'New', 'email' => 'new@example.com', 'site_role' => 'admin']],
            'enrolments' => [
                ['id' => 1, 'course_id' => 1, 'user_id' => 1, 'role' => 'student', 'status' => 'active', 'method' => 'sync', 'method_id' => 44],
                ['id' => 2, 'course_id' => 1, 'user_id' => 99, 'role' => 'teacher', 'status' => 'active'],
            ],
            'files' => [
                ['id' => 1, 'attachable_type' => 'user', 'attachable_id' => 1, 'collection' => 'private', 'name' => 'note.txt'],
                ['id' => 1, 'attachable_type' => 'course', 'attachable_id' => $victim->id, 'collection' => 'cover', 'name' => 'note.txt'],
            ],
        ], ['files/1' => 'hello']);

        [$copy, $notes] = $this->restore($path, $manager, people: true);

        $this->assertFalse($copy->is_published);
        $this->assertFalse($copy->self_enrolment);
        $this->assertNull($copy->enrolment_key);
        $this->assertSame([$theirs->id], $victim->sections()->pluck('id')->all());
        $this->assertSame([], Activity::get(['title', 'type', 'course_id', 'section_id'])->toArray());
        $this->assertSame(['Unknown type'], $notes['check']);
        $this->assertSame([], StoredFile::get(['attachable_type', 'attachable_id'])->toArray());
        $this->assertSame(0, DB::table('calendar_events')->where('type', '!=', 'course')->count());
        $this->assertSame([$copy->id], DB::table('calendar_events')->pluck('course_id')->all());
        $this->assertSame([$outsider->id], $copy->enrolments()->pluck('user_id')->all());
        $this->assertSame(['manual', null], [$copy->enrolments()->first()->method, $copy->enrolments()->first()->method_id]);
        $this->assertSame('member', $outsider->fresh()->site_role->value);
        $this->assertDatabaseMissing('users', ['email' => 'new@example.com']);
    }

    public function test_bad_values_stop_the_restore_and_leave_nothing(): void
    {
        $admin = User::factory()->admin()->create();
        $course = ['id' => 1, 'title' => 'x', 'code' => 'x', 'format' => 'sections'];
        $section = ['id' => 5, 'course_id' => 1, 'title' => 'S', 'position' => 1];
        $link = ['id' => 8, 'course_id' => 1, 'section_id' => 5, 'type' => 'link', 'title' => 'L', 'position' => 1];

        foreach ([
            'a script as an address' => ['courses' => [$course], 'sections' => [$section], 'activities' => [$link], 'links' => [['activity_id' => 8, 'url' => 'javascript:alert(1)']]],
            'an unknown course format' => ['courses' => [['format' => '../../x'] + $course]],
            'a list where text belongs' => ['courses' => [['summary' => ['a']] + $course]],
            'an unknown completion rule' => ['courses' => [$course], 'sections' => [$section], 'activities' => [['completion_rule' => 'O:8:"stdClass":0:{}'] + $link]],
            'no course' => [],
        ] as $what => $tables) {
            try {
                $this->restore($this->forge($tables), $admin, people: true);
                $this->fail("Accepted: $what");
            } catch (BadBackup) {
                $this->assertSame(0, Course::withTrashed()->count(), $what);
            }
        }
    }

    public function test_other_zip_files_are_refused(): void
    {
        foreach ([
            'climbs out of its folder' => fn (ZipArchive $zip) => $zip->addFromString('files/../../evil.php', 'x'),
            'holds a program' => fn (ZipArchive $zip) => $zip->addFromString('shell.php', 'x'),
            'has no manifest' => fn (ZipArchive $zip) => $zip->deleteName('manifest.json'),
            'comes from a later version' => fn (ZipArchive $zip) => $zip->addFromString('manifest.json', json_encode(['version' => 2] + $this->manifest())),
        ] as $what => $change) {
            $path = $this->forge(['courses' => []]);
            $zip = new ZipArchive;
            $zip->open($path);
            $change($zip);
            $zip->close();

            try {
                Archive::open($path);
                $this->fail("Accepted a zip that $what");
            } catch (BadBackup) {
                $this->addToAssertionCount(1);
            }
        }

        File::put($text = $this->storage.'/not-a.zip', 'hello');
        $this->expectException(BadBackup::class);
        Archive::open($text);
    }

    public function test_nightly_backups_follow_changes_and_only_the_newest_are_kept(): void
    {
        $course = Course::factory()->create();
        Storage::disk('local')->put('backups/uploads/left.zip', 'x');
        Backups::nightly();
        $this->assertSame(0, Backup::count());
        Storage::disk('local')->assertExists('backups/uploads/left.zip');

        Settings::set('backup_auto', true);
        Settings::set('backup_keep', 2);
        Backups::nightly();
        $this->assertSame(['done'], Backup::pluck('status')->all());
        $first = Backup::sole();
        $this->assertNull($first->created_by);

        $this->travel(1)->days();
        Backups::nightly();
        $this->assertSame(1, Backup::count(), 'Nothing changed.');
        $this->travel(1)->hours();
        Backups::nightly();
        Storage::disk('local')->assertMissing('backups/uploads/left.zip');

        foreach ([1, 2] as $day) {
            $this->travel(1)->days();
            Audit::log('course.updated', $course, $course);
            $this->travel(1)->minutes();
            Backups::nightly();
        }

        $this->assertSame(2, Backup::count());
        $this->assertModelMissing($first);
        Storage::disk('local')->assertMissing($first->path);
        $this->assertCount(2, Storage::disk('local')->files('backups'));
    }

    private function pack(Course $course, bool $people): string
    {
        $path = $this->storage.'/'.Str::random(8).'.zip';
        Writer::write($course, $path, $people, files: true);

        return $path;
    }

    /** @return array{Course, array<string, mixed>} */
    private function restore(string $path, User $by, bool $people): array
    {
        $archive = Archive::open($path);

        try {
            return Restorer::restore($archive, $by, [
                'title' => 'Copy', 'code' => Str::random(8), 'category_id' => Category::factory()->create()->id,
            ], $people);
        } finally {
            $archive->close();
        }
    }

    /** @return list<array<string, mixed>> */
    private function rows(string $path, string $table): array
    {
        $archive = Archive::open($path);
        $rows = iterator_to_array($archive->rows($table), false);
        $archive->close();

        return $rows;
    }

    /** @return array<string, mixed> */
    private function manifest(): array
    {
        return [
            'format' => Archive::FORMAT, 'version' => Archive::VERSION, 'title' => 'x', 'code' => 'x', 'created_at' => '2026-01-01T00:00:00Z',
            'people' => true, 'files' => true, 'sections' => 1, 'activities' => 1,
        ];
    }

    /**
     * A backup file made by hand.
     *
     * @param  array<string, list<array<string, mixed>>>  $tables
     * @param  array<string, string>  $files
     */
    private function forge(array $tables, array $files = []): string
    {
        $path = $this->storage.'/'.Str::random(8).'.zip';
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::CREATE);
        $zip->addFromString('manifest.json', json_encode($this->manifest()));

        foreach ($tables as $table => $rows) {
            $zip->addFromString("data/{$table}.jsonl", implode('', array_map(fn (array $row) => json_encode($row)."\n", $rows)));
        }

        foreach ($files as $name => $content) {
            $zip->addFromString($name, $content);
        }

        $zip->close();

        return $path;
    }
}
