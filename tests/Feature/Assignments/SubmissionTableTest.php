<?php

namespace Tests\Feature\Assignments;

use App\Assignments\Submissions;
use App\Enums\SubmissionStatus;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Course;
use App\Models\File;
use App\Models\Grade;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\Finder\Finder;
use ZipArchive;

/** The staff table: filters, bulk actions, quick grading, the worksheet and the ZIP file. */
class SubmissionTableTest extends AssignmentTestCase
{
    public function test_initials_sorting_and_page_size(): void
    {
        $this->sent($this->classmate);
        User::factory()->count(12)->enrolledIn($this->course)->create(['name' => 'Zoe Last']);
        $rows = fn ($page) => substr_count($page->html(), 'wire:key="student-');

        $this->listing()->set('first', 'A')->assertSee('Ada First')->assertDontSee('Ben Second')
            ->set('first', '')->set('last', 'S')->assertSee('Ben Second')->assertDontSee('Ada First');
        $this->listing()->call('sortBy', 'name')->assertSet('direction', 'desc')->assertDontSee('Ada First');
        $this->listing()->call('sortBy', 'received')->call('sortBy', 'received')->assertSeeInOrder(['Ben Second', 'Ada First']);
        $this->listing()->call('sortBy', 'id; drop')->assertStatus(422);

        $this->assertSame(14, $rows($this->listing()->set('perPage', 'all')));
        $this->assertSame(4, $rows($this->listing()->call('gotoPage', 2)));
        $this->assertSame(10, $rows($this->listing()->set('perPage', '99999')->set('perPage', '10')));
    }

    public function test_bulk_actions_lock_extend_and_revert(): void
    {
        $sent = $this->sent();
        $everyone = [(string) $this->student->id, (string) $this->classmate->id];

        $this->listing()->call('applyToSelected')->assertHasErrors('bulk')
            ->set('bulk', 'lock')->call('applyToSelected')->assertHasErrors('bulk')
            ->call('selectPage', true)->assertSet('selected', $everyone)->call('applyToSelected')->assertHasNoErrors()->assertSee('Locked');
        $this->assertTrue($this->work()->locked && $this->work($this->classmate)->locked);
        $this->listing()->call('change', (string) $this->student->id, 'unlock');
        $this->assertFalse($this->work()->locked);

        $until = now()->addWeeks(3)->startOfMinute();
        $this->listing()->set('selected', $everyone)->set('bulk', 'extend')->call('applyToSelected')->assertSet('extending', $everyone)
            ->set('until', $until->format('Y-m-d\TH:i'))->call('saveExtension')->assertHasNoErrors()->assertSee('Extension until');
        $this->assertTrue($this->work($this->classmate)->extended_until->equalTo($until));

        // Only Ada has something to turn back.
        $this->listing()->set('selected', $everyone)->set('bulk', 'draft')->call('applyToSelected')->assertHasNoErrors();
        $this->assertSame(SubmissionStatus::Draft, $sent->fresh()->status);
        $this->actingAs($this->teacher)->get(route('assignments.mark', $sent))->assertNotFound();
        $this->home()->assertSet('body', $sent->body)->call('submit')->assertHasNoErrors();
    }

    public function test_unknown_actions_and_students_from_elsewhere_are_refused(): void
    {
        $stranger = User::factory()->enrolledIn(Course::factory()->create())->create();
        $key = (string) $this->student->id;

        $this->listing()->call('change', (string) $stranger->id, 'lock')->assertNotFound();
        $this->listing()->call('change', $key, 'explode')->assertNotFound();
        // These need settings that are off.
        $this->listing()->call('change', $key, 'state:released')->assertNotFound();
        $this->listing()->call('change', $key, 'marker:'.$this->teacher->id)->assertNotFound();
    }

    public function test_quick_grading_saves_only_what_changed(): void
    {
        $sent = $this->sent();
        Submissions::mark($this->sent($this->classmate), $this->assistant, 30, 'Keep');
        [$ada, $ben] = [$this->student->id, $this->classmate->id];

        $this->listing()->set('quick', true)->assertSet("marks.$ben.points", '30')->assertSet("marks.$ben.feedback", 'Keep')
            ->set("marks.$ada.points", '77.5')->set("marks.$ada.feedback", 'Quick note')->call('saveQuick')->assertHasNoErrors();

        $this->assertSame(['77.50', 'Quick note', $this->teacher->id], array_values(Grade::where('user_id', $ada)->first()->only('points', 'feedback', 'graded_by')));
        $this->assertSame($this->assistant->id, Grade::where('user_id', $ben)->value('graded_by'));
        $this->assertSame(SubmissionStatus::Marked, $sent->fresh()->status);

        $this->listing()->set('quick', true)->set("marks.$ada.points", '101')->set("marks.$ben.points", '31')->call('saveQuick')
            ->assertHasErrors("marks.$ada.points")->assertHasNoErrors("marks.$ben.points")->assertSet("marks.$ada.points", '101');
        $this->assertEquals([77.5, 31], [Grade::where('user_id', $ada)->value('points'), Grade::where('user_id', $ben)->value('points')]);
    }

    public function test_quick_grading_never_overwrites_somebody_elses_newer_mark(): void
    {
        $sent = $this->sent();
        $open = $this->listing()->set('quick', true)->set("marks.{$this->student->id}.points", '10');
        Submissions::mark($sent, $this->assistant, 90, null);

        $open->call('saveQuick')->assertHasErrors("marks.{$this->student->id}.points")->assertSee('Somebody else changed this grade');
        $this->assertEquals(90, Grade::sole()->points);

        // The marker has seen the warning now, so the second try counts.
        $open->call('saveQuick')->assertHasNoErrors();
        $this->assertEquals(10, Grade::sole()->points);
    }

    public function test_quick_grading_ignores_people_who_are_not_in_the_list(): void
    {
        $stranger = User::factory()->enrolledIn(Course::factory()->create())->create();
        $manager = User::factory()->manager()->enrolledIn($this->course)->create();
        $this->sent($manager);

        $this->listing($manager)->set('quick', true)->set("marks.{$stranger->id}", ['points' => '5', 'feedback' => '', 'print' => ''])
            ->set("marks.{$manager->id}.points", '100')->call('saveQuick');
        $this->assertSame(0, Grade::whereNotNull('points')->count());
        $this->listing()->call('saveQuick')->assertForbidden();
    }

    public function test_the_worksheet_goes_out_and_comes_back(): void
    {
        $this->activity->assignment->update(['offline_worksheet' => true]);
        $this->student->update(['name' => '=SUM(1)']);
        Submissions::mark($this->sent($this->classmate), $this->teacher, 20, '=Old');

        $csv = $this->worksheet();
        $this->assertStringContainsString("'=SUM(1)", $csv);
        $rows = array_map(fn (string $line) => str_getcsv($line, ',', '"', ''), explode("\n", trim(ltrim($csv, "\xEF\xBB\xBF"))));
        $this->assertSame(['Identifier', 'Grade'], [$rows[0][0], $rows[0][5]]);

        // Nothing changed, so nothing is saved.
        $grade = Grade::sole();
        $this->travel(5)->minutes();
        $this->import($rows)->assertHasNoErrors();
        $this->assertTrue($grade->updated_at->equalTo($grade->fresh()->updated_at));

        $line = array_search((string) $this->student->id, array_column($rows, 0), true);
        $rows[$line][5] = '66';
        $rows[$line][6] = 'From the sheet';
        $this->import([...$rows, ['999999', 'Nobody', '', '', '', '50', '', '']])->assertHasErrors('worksheet')->assertSee('999999');
        $this->assertSame(['66.00', 'From the sheet'], array_values(Grade::where('user_id', $this->student->id)->first()->only('points', 'feedback')));

        // The same file again is out of date.
        $rows[$line][5] = '1';
        $this->import($rows)->assertHasErrors('worksheet');
        $this->assertEquals(66, Grade::where('user_id', $this->student->id)->value('points'));

        $this->listing()->set('worksheet', UploadedFile::fake()->createWithContent('other.csv', "a,b\n1,2\n"))->call('importWorksheet')->assertHasErrors('worksheet');
        $this->activity->assignment->update(['offline_worksheet' => false]);
        $this->listing()->call('downloadWorksheet')->assertNotFound();
    }

    public function test_the_table_tells_a_draft_from_nothing_without_showing_it(): void
    {
        Submissions::saveDraft($this->activity, $this->student, 'Secret draft');
        Submissions::extend($this->activity, $this->classmate, now()->addMonth());
        $row = fn (User $student) => preg_match('~wire:key="student-'.$student->id.'".*?</tr>~s', $this->listing()->html(), $found) ? $found[0] : '';

        $this->assertStringContainsString('Draft (not submitted)', $row($this->student));
        $this->assertStringNotContainsString('Draft (not submitted)', $row($this->classmate));
        $this->listing()->assertDontSee('Secret draft')
            ->set('show', 'draft')->assertSee('Ada First')->assertDontSee('Ben Second')
            ->set('show', 'not_submitted')->assertSee(['Ada First', 'Ben Second']);
    }

    public function test_the_table_shows_plain_text_and_always_offers_to_grade(): void
    {
        $this->listing()->assertSeeHtml(route('assignments.grader', [$this->activity, $this->student->id]).'"')->assertSeeInOrder(['Grade', 'Actions']);
        Submissions::mark($this->sent(values: ['body' => '# My *Moon*']), $this->teacher, 80, 'It\'s **well** done');

        $this->listing()->assertSee(['My Moon', "It's well done"])->assertDontSee(['*Moon*', '**well**'])->assertViewHas('next', $this->student->id);
    }

    /** Livewire hands what follows "live" to the network only, so the browser would send the text "true". */
    public function test_no_select_puts_its_cast_after_live(): void
    {
        foreach (Finder::create()->files()->in(resource_path('views')) as $file) {
            $this->assertDoesNotMatchRegularExpression('/wire:model\.live\.(boolean|number)/', $file->getContents(), $file->getRelativePathname());
        }
    }

    public function test_the_zip_file_holds_sent_work_and_no_drafts(): void
    {
        $sent = $this->sent(values: ['body' => 'My essay']);
        FileStore::store($sent, UploadedFile::fake()->createWithContent('essay.txt', 'file text'), 'work', $this->student);
        Submissions::saveDraft($this->activity, $this->classmate, 'Secret draft');

        $response = $this->actingAs($this->teacher)->get(route('assignments.download', $this->activity))->assertOk();
        $zip = new ZipArchive;
        $zip->open($response->baseResponse->getFile()->getPathname());
        $folder = 'ada-first-'.$this->student->id;
        $this->assertSame('My essay', $zip->getFromName("$folder/online-text.md"));
        $this->assertSame('file text', $zip->getFromName("$folder/1-essay.txt"));
        $names = implode(' ', array_map(fn (int $i) => $zip->getNameIndex($i), range(0, $zip->numFiles - 1)));
        $zip->close();
        $this->assertStringNotContainsString('ben', $names);

        $this->get(route('assignments.download', [$this->activity, 'only' => $this->classmate->id]))->assertNotFound();
        $this->actingAs($this->student)->get(route('assignments.download', $this->activity))->assertForbidden();
        $this->actingAs(User::factory()->create())->get(route('assignments.download', $this->activity))->assertNotFound();
    }

    public function test_a_page_that_no_longer_exists_shows_the_last_one(): void
    {
        $this->listing()->call('gotoPage', 9)->assertSee(['Ada First', 'Ben Second'])->assertDontSee('Nobody matches');
    }

    /** A new key would replace the box while somebody is on it, and keyboard users would start again at the top. */
    public function test_the_select_all_box_stays_the_same_element_while_students_are_selected(): void
    {
        $key = fn ($page) => preg_match('/wire:key="(page-[^"]+)"/', $page->html(), $found) ? $found[1] : null;
        $page = $this->listing();
        $before = $key($page);

        $this->assertNotNull($before);
        $this->assertSame($before, $key($page->call('selectPage', true)));
        $this->assertSame($before, $key($page->set('selected', [(string) $this->student->id])));
    }

    public function test_the_zip_file_says_which_file_is_missing_on_the_server(): void
    {
        $sent = $this->sent(values: ['body' => 'My essay']);
        foreach (['kept.txt', 'gone.txt'] as $name) {
            FileStore::store($sent, UploadedFile::fake()->createWithContent($name, $name), 'work', $this->student);
        }
        Storage::disk('local')->delete(File::where('name', 'gone.txt')->value('path'));

        $names = $this->zip(route('assignments.download', $this->activity));
        $folder = 'ada-first-'.$this->student->id;
        $this->assertSame('kept.txt', $names["$folder/1-kept.txt"]);
        $this->assertStringContainsString('gone.txt', $names["$folder/2-gone.txt-MISSING.txt"]);
    }

    /** @return array<string, string> contents by name */
    public function test_the_table_shows_when_work_and_grade_changed_feedback_files_and_the_final_grade(): void
    {
        $this->activity->assignment->update(['feedback_files' => true]);
        $sent = $this->sent();
        Submissions::mark($sent, $this->teacher, 40, null, [UploadedFile::fake()->createWithContent('notes.txt', 'x')]);
        GradeBook::record($this->activity->gradeItem, $this->student, 91, null, $this->teacher, 'gradebook');

        $this->listing()->assertSee(['Last modified (submission)', 'Last modified (grade)', 'Final grade', 'notes.txt', '91.00'])
            ->call('sortBy', 'modified')->call('sortBy', 'modified')->assertSeeInOrder(['Ada First', 'Ben Second']);

        $this->activity->assignment->update(['feedback_files' => false]);
        $this->listing()->assertDontSee('notes.txt');
    }

    public function test_everybody_is_locked_and_unlocked_from_the_menu(): void
    {
        $this->sent();

        $this->listing()->set('show', 'submitted')->call('changeAll', 'lock');
        $this->assertTrue($this->work()->locked && $this->work($this->classmate)->locked);
        $this->listing()->call('changeAll', 'unlock');
        $this->assertFalse($this->work()->locked || $this->work($this->classmate)->locked);

        $this->listing()->call('changeAll', 'draft')->assertNotFound();
        $this->assertSame(SubmissionStatus::Submitted, $this->work()->status);
    }

    public function test_the_marker_filter_and_the_picture_switch(): void
    {
        $this->sent(values: ['marker_id' => $this->assistant->id]);
        // Without marking allocation the filter does nothing.
        $this->listing()->set('allocated', 'none')->assertSee('Ada First');

        $this->activity->assignment->update(['workflow' => true, 'allocation' => true]);
        $this->listing()->set('allocated', (string) $this->assistant->id)->assertSee('Ada First')->assertDontSee('Ben Second')
            ->set('allocated', 'none')->assertSee('Ben Second')->assertDontSee('Ada First');

        $pictures = fn ($page) => substr_count($page->html(), 'rounded-full bg-neutral-soft');
        $this->assertGreaterThan($pictures($this->listing()->set('pictures', false)), $pictures($this->listing()));
    }

    public function test_feedback_files_and_grades_download_without_any_draft_text(): void
    {
        $this->home()->set('body', 'My secret draft')->call('saveDraft');
        Submissions::mark($this->work(), $this->teacher, 12, 'Nothing came in', [UploadedFile::fake()->createWithContent('notes.txt', 'Read this')]);

        $files = $this->zip(route('assignments.download', [$this->activity, 'feedback' => 1]));

        $this->assertSame('Read this', $files['ada-first-'.$this->student->id.'/1-notes.txt']);
        $this->assertStringContainsString('Nothing came in', $files['grades.csv']);
        $this->assertStringContainsString('Ben Second', $files['grades.csv']);
        $this->assertStringNotContainsString('secret', implode($files).implode(array_keys($files)));
        $this->actingAs($this->student->fresh())->get(route('assignments.download', [$this->activity, 'feedback' => 1]))->assertForbidden();
    }

    public function test_work_of_a_student_who_left_can_still_be_found_read_and_downloaded(): void
    {
        $sent = $this->sent(values: ['body' => 'Left behind']);
        $this->student->enrolments()->update(['ended_at' => now()]);
        $stranger = User::factory()->enrolledIn(Course::factory()->create())->create(['name' => 'Someone Else']);

        $this->listing()->assertDontSee('Ada First')->set('active', false)->assertSee(['Ada First', 'Ben Second'])->assertDontSee('Someone Else');
        $this->marking($sent)->assertSee(['Ada First', 'Left behind']);
        $this->grader($this->student)->assertSee('Left behind');
        $this->grader($stranger)->assertNotFound();

        $this->actingAs($this->teacher->fresh())->get(route('assignments.download', $this->activity))->assertNotFound();
        $files = $this->zip(route('assignments.download', [$this->activity, 'left' => 1]));
        $this->assertSame('Left behind', $files['ada-first-'.$this->student->id.'/online-text.md']);
    }

    private function zip(string $url): array
    {
        $response = $this->actingAs($this->teacher->fresh())->get($url)->assertOk();
        $zip = new ZipArchive;
        $zip->open($response->baseResponse->getFile()->getPathname());
        $names = array_map(fn (int $i) => $zip->getNameIndex($i), range(0, $zip->numFiles - 1));
        $files = array_combine($names, array_map(fn (string $name) => (string) $zip->getFromName($name), $names));
        $zip->close();

        return $files;
    }

    private function worksheet(): string
    {
        $download = $this->listing()->call('downloadWorksheet')->effects['download'];

        return base64_decode($download['content']);
    }

    private function import(array $rows)
    {
        $out = fopen('php://memory', 'w+');
        array_walk($rows, fn (array $row) => fputcsv($out, $row, ',', '"', ''));
        rewind($out);

        return $this->listing()->set('worksheet', UploadedFile::fake()->createWithContent('sheet.csv', stream_get_contents($out)))->call('importWorksheet');
    }
}
