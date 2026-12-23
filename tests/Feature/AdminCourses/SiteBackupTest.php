<?php

namespace Tests\Feature\AdminCourses;

use App\Backups\SiteBackup;
use App\Models\ScheduledRun;
use App\Modules\AdminCourses\RunTask;
use App\Modules\AdminCourses\ScheduledTasks;
use App\Settings\SecurityChecks;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Tests\TestCase;
use ZipArchive;

class SiteBackupTest extends TestCase
{
    use RefreshDatabase;

    private string $site;

    private string $folder;

    protected function setUp(): void
    {
        parent::setUp();
        $root = sys_get_temp_dir().'/noodle-backup-'.uniqid();
        [$this->site, $this->folder] = ["{$root}/site", "{$root}/kept"];

        foreach (['.env', 'app/Code.php', 'dev/how-to-restore.txt', 'public/build/app.js', 'storage/app/private/files/essay.pdf', 'storage/logs/.gitignore', 'storage/framework/views/.gitignore', 'bootstrap/cache/.gitignore',
            'node_modules/big.js', 'storage/postgres/base', 'storage/postgres-unfinished/base', 'storage/backups/old.zip', 'storage/logs/laravel.log', 'storage/framework/views/page.php', 'storage/app/private/livewire-tmp/half', 'bootstrap/cache/config.php', 'database.dump'] as $file) {
            File::ensureDirectoryExists(dirname("{$this->site}/{$file}"));
            File::put("{$this->site}/{$file}", $file);
        }

        $this->app->setBasePath($this->site);
        config(['app.backup_folder' => $this->folder]);
        $this->beforeApplicationDestroyed(fn () => File::deleteDirectory($root));
    }

    private function fakeDump(int $exit = 0): void
    {
        Process::fake(function ($process) use ($exit) {
            File::put($process->command[array_search('-f', $process->command, true) + 1], 'new dump');

            return Process::result(errorOutput: $exit ? 'connection refused' : '', exitCode: $exit);
        });
    }

    public function test_a_backup_holds_what_is_needed_to_start_again_and_nothing_else(): void
    {
        $this->fakeDump();
        $this->assertTrue(SiteBackup::due());

        $zip = new ZipArchive;
        $this->assertTrue($zip->open(SiteBackup::make()));
        $names = array_map(fn (int $i) => $zip->getNameIndex($i), range(0, $zip->numFiles - 1));

        $this->assertEqualsCanonicalizing(['database.dump', '.env', 'app/Code.php', 'dev/how-to-restore.txt', 'public/build/app.js', 'storage/app/private/files/essay.pdf',
            'storage/logs/.gitignore', 'storage/framework/views/.gitignore', 'bootstrap/cache/.gitignore'], $names);
        $this->assertSame('new dump', $zip->getFromName('database.dump'));
        $zip->close();

        $this->assertFileExists("{$this->folder}/how-to-restore.txt");
        $this->assertSame([], File::glob("{$this->folder}/unfinished-*"));
        $this->assertFalse(SiteBackup::due());
        $this->travel(21)->hours();
        $this->assertTrue(SiteBackup::due());
    }

    public function test_a_failed_backup_is_recorded_leaves_nothing_and_keeps_the_old_ones(): void
    {
        File::ensureDirectoryExists($this->folder);
        File::put($old = "{$this->folder}/noodle-2020-01-01-000000.zip", 'old');
        touch($old, now()->subDays(2)->timestamp);
        $this->fakeDump(1);

        (new RunTask('whole-site-backup-once-a-day'))->handle();

        $run = ScheduledRun::sole();
        $this->assertFalse($run->ok);
        $this->assertStringContainsString('connection refused', $run->output);
        $this->assertSame([$old], File::glob("{$this->folder}/*"));
        $this->assertFalse(SiteBackup::due()); // not again within the hour
        $this->travel(61)->minutes();
        $this->assertTrue(SiteBackup::due());
    }

    public function test_run_now_does_not_say_done_when_another_run_holds_the_lock(): void
    {
        $task = ScheduledTasks::all()['whole-site-backup-once-a-day'];
        $task->mutex->create($task);

        (new RunTask('whole-site-backup-once-a-day'))->handle();

        $this->assertFalse(ScheduledRun::sole()->ok);
        $this->assertStringContainsString('already running', ScheduledRun::sole()->output);
    }

    public function test_a_file_that_cannot_be_read_is_named(): void
    {
        if (PHP_OS_FAMILY !== 'Windows') {
            $this->markTestSkipped('Takes the right to read away in the way of Windows.');
        }

        $this->fakeDump();
        $file = str_replace('/', '\\', "{$this->site}/app/Code.php");
        exec("icacls \"{$file}\" /deny *S-1-1-0:(R)");

        try {
            $this->expectExceptionMessage('app/Code.php');
            SiteBackup::make();
        } finally {
            exec("icacls \"{$file}\" /remove:d *S-1-1-0");
        }
    }

    public function test_a_backup_from_the_future_or_a_folder_with_brackets_does_not_stop_the_next_ones(): void
    {
        config(['app.backup_folder' => $this->folder .= ' [usb]']);
        $this->fakeDump();
        touch(SiteBackup::make(), now()->addYear()->timestamp);
        $this->assertTrue(SiteBackup::due());

        $this->travel(1)->minutes();
        SiteBackup::make();
        $this->assertFalse(SiteBackup::due());
    }

    public function test_two_weeks_are_kept_and_other_files_are_left_alone(): void
    {
        $this->fakeDump();
        File::ensureDirectoryExists($this->folder);
        File::put($mine = "{$this->folder}/noodle-holiday.zip", 'mine');
        touch($mine, now()->subYear()->timestamp);

        foreach (range(1, 20) as $days) {
            File::put($file = "{$this->folder}/noodle-".now()->subDays($days)->format('Y-m-d-His').'.zip', 'x');
            touch($file, now()->subDays($days)->timestamp);
        }

        SiteBackup::make();

        $this->assertFileExists($mine);
        $this->assertCount(SiteBackup::KEEP + 1, $kept = File::glob("{$this->folder}/noodle-2*.zip"));
        $this->assertStringContainsString(now()->subDays(14)->format('Y-m-d'), $kept[0]);
    }

    public function test_administrators_are_warned_when_there_is_no_recent_backup(): void
    {
        $check = fn () => collect(SecurityChecks::all())->firstWhere('key', 'backup');
        $this->assertSame('warning', $check()['status']);

        $this->fakeDump();
        SiteBackup::make();
        $this->assertStringContainsString('same disk', $check()['detail']); // a test has only one disk

        config(['app.backup_folder' => $this->folder.'/unplugged']);
        $this->assertStringContainsString('cannot be reached', $check()['detail']);

        config(['app.backup_folder' => null]);
        $this->assertFalse(SiteBackup::due());
        $this->assertStringContainsString('BACKUP_FOLDER', $check()['detail']);
        $this->expectException(RuntimeException::class);
        SiteBackup::make();
    }
}
