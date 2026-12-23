<?php

namespace Tests\Feature\Postgres;

use App\Backups\Writer;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use ZipArchive;

class BackupMomentTest extends SameMomentTestCase
{
    public function test_a_backup_holds_one_moment_although_someone_moves_an_activity_meanwhile(): void
    {
        $course = Course::factory()->create();
        $page = Activity::factory()->for(Section::factory()->for($course))->page()->create(['title' => 'Moved meanwhile']);
        $path = sys_get_temp_dir().'/noodle-'.Str::random(8).'.zip';

        $this->during(
            fn () => Writer::write($course, $path, people: true, files: false),
            'from "sections"',
            fn () => DB::transaction(function () use ($course, $page): void {
                $section = Section::factory()->create(['course_id' => $course->id, 'position' => 2]);
                Activity::whereKey($page->id)->update(['section_id' => $section->id]);
            }),
        );

        $zip = new ZipArchive;
        $zip->open($path);
        $activities = $zip->getFromName('data/activities.jsonl');
        $pages = $zip->getFromName('data/pages.jsonl');
        $zip->close();
        unlink($path);

        $this->assertStringContainsString('Moved meanwhile', $activities);
        $this->assertStringContainsString("\"activity_id\":{$page->id}", $pages);
        $this->assertSame(0, DB::transactionLevel());
        $this->assertSame('read committed', DB::selectOne('show transaction_isolation')->transaction_isolation, 'only the backup reads like this');
    }
}
