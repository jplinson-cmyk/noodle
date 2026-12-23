<?php

namespace Tests\Feature\Review;

use App\Accounts\PeopleImport;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Enums\SiteRole;
use App\Livewire\Calendar\Imports;
use App\Livewire\Records\RecordImport;
use App\Lti\Launch;
use App\Models\Category;
use App\Models\Course;
use App\Models\LtiTool;
use App\Models\Record;
use App\Models\RecordField;
use App\Models\RecordValue;
use App\Models\User;
use App\People\Download;
use App\Personal\Ical;
use App\Records\Records;
use App\Support\Csv;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Activities\ActivitiesTestCase;

/** Backups that were changed by hand, calendars made to be slow, and spreadsheets that split a cell in two. */
class V4FilesTest extends ActivitiesTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
    }

    public function test_a_signed_launch_never_goes_to_another_site_than_the_tool(): void
    {
        $tool = LtiTool::create([
            'name' => 'Quiz maker', 'url' => 'https://tool.example/start', 'version' => '1.1', 'consumer_key' => 'noodle', 'secret' => 'tool secret',
            'client_id' => 'quizmaker', 'is_enabled' => true,
        ]);
        $activity = $this->activity('lti', ['lti_tool_id' => $tool->id, 'url' => 'https://TOOL.example/unit/2']);
        $this->assertSame('https://TOOL.example/unit/2', Launch::url($activity, $tool));

        // Written past the settings form, as a changed backup does.
        foreach (['https://evil.example/start', 'https://evil.example\@tool.example/', 'javascript://tool.example/%0Aalert(1)'] as $url) {
            DB::table('lti_activities')->where('activity_id', $activity->id)->update(['url' => $url]);

            $this->assertSame($tool->url, Launch::url($activity->fresh(), $tool), $url);
        }

        $this->actingAs($this->student)->get(route('lti.launch', $activity))->assertOk()->assertSee('action="https://tool.example/start"', false);
    }

    public function test_a_calendar_full_of_skipped_dates_is_refused_at_once(): void
    {
        $dates = implode(',', array_fill(0, 110000, '20260318T000000Z'));
        $from = microtime(true);

        try {
            Ical::parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20260311T000000Z\nEXDATE:{$dates}\nEND:VEVENT\nEND:VCALENDAR", 'UTC');
            $this->fail('This must be refused.');
        } catch (ValidationException) {
            $this->assertLessThan(2, microtime(true) - $from);
        }
    }

    public function test_a_calendar_is_asked_for_unpacked(): void
    {
        Http::fake(['*' => Http::response("BEGIN:VCALENDAR\nEND:VCALENDAR")]);

        Livewire::actingAs($this->student)->test(Imports::class)
            ->set('name', 'Plain')->set('source', 'https://203.0.114.10/x.ics')->call('add')->assertHasNoErrors();

        Http::assertSent(fn (Request $request) => $request->header('Accept-Encoding') === ['identity']);
    }

    /** Excel in many countries splits a file at semicolons, whatever sign the file uses. */
    #[DataProvider('trickyCells')]
    public function test_no_part_of_a_cell_is_a_formula_wherever_a_spreadsheet_splits_it(string $text): void
    {
        foreach ([',', ';', "\t"] as $written) {
            $file = fopen('php://memory', 'r+');
            fputcsv($file, ['first', Csv::cell($text, $written), 'last'], $written, '"', '');

            foreach ([',', ';', "\t"] as $read) {
                rewind($file);

                while (($cells = fgetcsv($file, null, $read, '"', '')) !== false) {
                    $this->assertSame([], preg_grep('/^\s*[=+\-@]/', array_map(strval(...), $cells)), "Written with [{$written}], read with [{$read}]");
                }
            }

            $this->assertSame($text, Csv::plain(Csv::cell($text, $written), $written));
        }
    }

    /** @return array<string, array{string}> */
    public static function trickyCells(): array
    {
        return [
            'at the start' => [' =1+1'],
            'after a semicolon' => ['Eve;=HYPERLINK(A1);x'],
            'after a semicolon and a quote' => ['Eve;"=1+1;x'],
            'after a comma' => ['Eve,=1+1,x'],
            'after a tab' => ["Eve\t@SUM(A1)"],
            'on a new line' => ["Eve\r\n\n-2+3"],
            'behind a quote that was typed' => ["Eve;'=1+1"],
        ];
    }

    public function test_ordinary_text_stays_as_it_is_in_a_spreadsheet(): void
    {
        foreach (['Good; see page 3 - or 4', 'Tom; a=b; me@school.example', '51.5074, -0.1278', "First line\nSecond line", ''] as $text) {
            $this->assertSame($text, Csv::cell($text));
        }
    }

    public function test_every_csv_file_is_written_with_safe_cells(): void
    {
        $writers = collect(File::allFiles(app_path()))->filter(fn ($file) => str_contains($file->getContents(), 'fputcsv('));

        $this->assertGreaterThan(5, $writers->count());
        $this->assertSame([], $writers->reject(fn ($file) => str_contains($file->getContents(), 'Csv::cell('))->map->getRelativePathname()->values()->all());
    }

    public function test_entries_with_semicolons_and_lists_survive_the_way_out_and_in(): void
    {
        $activity = $this->activity('database');
        $field = RecordField::create(['activity_id' => $activity->id, 'type' => 'textarea', 'name' => 'Notes', 'position' => 1]);
        $text = "Eve;=HYPERLINK(A1);x\n- first; second\n- '-3' is a number";
        Records::save($activity->fresh(), $this->student, ["f{$field->id}" => $text]);

        $csv = $this->actingAs($this->teacher)->get(route('records.export', $activity))->assertOk()->streamedContent();
        $this->assertStringContainsString("Eve;'=HYPERLINK(A1);x", $csv);

        Livewire::test(RecordImport::class, ['activity' => $activity->fresh()])
            ->set('csv', UploadedFile::fake()->createWithContent('notes.csv', $csv))->call('importRows')->assertHasNoErrors();
        $this->assertSame([$text, $text], RecordValue::pluck('value')->all());
    }

    public function test_a_row_never_starts_with_a_bare_negative_number_or_dash(): void
    {
        // Excel with semicolons reads '-1,5+cmd...' as one cell, and the comma as its decimal sign.
        $activity = $this->activity('database');
        $field = RecordField::create(['activity_id' => $activity->id, 'type' => 'text', 'name' => 'One', 'position' => 1]);
        Records::save($activity->fresh(), $this->student, ["f{$field->id}" => '-1']);
        $entries = $this->actingAs($this->teacher)->get(route('records.export', $activity))->assertOk()->streamedContent();
        ob_start();
        Download::table('csv', 'list', ['Name', 'Marks'], [['-', '-'], [-1, -1]])->sendContent();
        $table = ob_get_clean();

        $this->assertStringContainsString("\n'-1", $entries);
        $this->assertStringContainsString("\n'-,-\n'-1,-1\n", $table);
    }

    public function test_a_downloaded_name_comes_back_without_the_added_quotes(): void
    {
        $name = 'Eve;=HYPERLINK(A1);x';
        Storage::disk('local')->put('users.csv', "email,name\neve@school.example,".Csv::cell($name)."\n");
        $path = Storage::disk('local')->path('users.csv');

        $rows = (new PeopleImport($path, ',', 'add', User::factory()->admin()->create(), SiteRole::Member, null))->check();
        $this->assertSame([$name, []], [$rows[0]['name'], $rows[0]['problems']]);
    }

    public function test_pictures_and_files_of_entries_show_after_a_restore(): void
    {
        $activity = $this->activity('database');
        [$photo, $sheet] = array_map(fn (string $type) => RecordField::create(['activity_id' => $activity->id, 'type' => $type, 'name' => $type, 'position' => 1]), ['picture', 'file']);
        Records::save($activity->fresh(), $this->student, [], [
            "f{$photo->id}" => UploadedFile::fake()->image('heron.png'), "f{$sheet->id}" => UploadedFile::fake()->createWithContent('notes.txt', 'Some notes.'),
        ]);

        foreach ([true, false] as $files) {
            $last = Record::max('id');
            $copy = $this->copy($files);
            $entry = Record::where('id', '>', $last)->sole();

            // Without its file an answer is empty, so a required field asks for the file again.
            $this->assertSame($files ? ['heron.png', 'notes.txt'] : [], $entry->values()->orderBy('id')->pluck('value')->map(fn (string $id) => $entry->files()->find((int) $id)?->name)->all());
            $page = $this->get(route('activities.show', $copy->activities()->sole()))->assertOk();
            $files ? $page->assertSee('alt="picture: heron"', false)->assertSee('notes.txt') : $page->assertDontSee('heron');
        }
    }

    public function test_broken_lists_in_a_changed_backup_do_not_break_the_pages_of_a_database(): void
    {
        $activity = $this->activity('database');
        $types = ['menu', 'radio', 'multiselect', 'checkbox', 'text'];
        $fields = array_map(fn (string $type) => RecordField::create([
            'activity_id' => $activity->id, 'type' => $type, 'name' => $type, 'position' => 1, 'choices' => $type === 'text' ? null : ['Red', 'Blue'],
        ]), $types);
        $answers = fn (array $values) => collect($fields)->mapWithKeys(fn (RecordField $field, int $at) => ["f{$field->id}" => $values[$at]])->all();
        Records::save($activity->fresh(), $this->teacher, $answers(['Red', 'Red', ['Red', 'Blue'], ['Blue'], 'x']));
        // The teacher has since taken "Red" off one list. The answer stays, here and in the copy.
        $fields[2]->update(['choices' => ['Blue', 'Green']]);

        $good = RecordValue::pluck('value')->all();
        $last = RecordValue::max('id');
        $this->open($this->copy());
        $this->assertSame($good, RecordValue::where('id', '>', $last)->orderBy('id')->pluck('value')->all());

        foreach ([['"text"', '[["Red"]]'], ['{"a":{"b":1}}', '{"a":{"b":"Red"}}'], ['7', null]] as [$answer, $choices]) {
            DB::table('record_values')->where('record_field_id', $fields[2]->id)->orWhere('record_field_id', $fields[3]->id)->update(['value' => $answer]);
            DB::table('record_fields')->where('activity_id', $activity->id)->update(['choices' => $choices]);

            $this->open($this->copy());
        }
    }

    private function open(Course $copy): void
    {
        $activity = $copy->activities()->sole();
        $entry = Record::where('activity_id', $activity->id)->sole();

        foreach ([route('activities.show', $activity), route('records.create', $activity), route('records.edit', [$activity, $entry]), route('records.fields', $activity)] as $page) {
            $this->get($page)->assertOk();
        }

        $this->assertNotEmpty($this->get(route('records.export', $activity))->assertOk()->streamedContent());
    }

    /** The course from a backup of itself, opened by an administrator. */
    private function copy(bool $files = true): Course
    {
        $path = Storage::disk('local')->path('course.zip');
        Writer::write($this->course, $path, people: true, files: $files);
        $this->actingAs($admin = User::factory()->admin()->create());
        $archive = Archive::open($path);

        try {
            return Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => fake()->unique()->bothify('COPY-####'), 'category_id' => Category::factory()->create()->id], true)[0];
        } finally {
            $archive->close();
        }
    }
}
