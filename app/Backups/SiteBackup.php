<?php

namespace App\Backups;

use FilesystemIterator;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use RecursiveCallbackFilterIterator;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use RuntimeException;
use SplFileInfo;
use Throwable;
use ZipArchive;

/**
 * The whole site in one zip: database, uploads, settings and program.
 * Unpacked in an empty folder, start-noodle.cmd builds the database again from it (dev/restore.php).
 */
final class SiteBackup
{
    /** Kept at least this many days, and never fewer files than this. */
    public const KEEP = 14;

    private const NEEDED_SPACE = 2 * 1024 ** 3;

    /** Too big, only useful on this PC, or made again by itself. */
    private const LEFT_OUT = '~^(\.git|node_modules|database\.dump|public/storage|storage/(postgres[^/]*|backups|logs/.+\.log|app/private/livewire-tmp|framework/.+(?<!\.gitignore))|bootstrap/cache/.+\.php)$~';

    /** @return string the new file */
    public static function make(): string
    {
        $folder = self::folder() ?? throw new RuntimeException(__('No backup folder is set. Set BACKUP_FOLDER in the server file to a folder on another disk.'));
        File::ensureDirectoryExists($folder);
        self::clean();
        // What a run that was cut off left behind.
        File::delete(array_filter(File::glob("{$folder}/unfinished-*"), fn (string $file) => File::lastModified($file) < now()->subHours(6)->timestamp));

        if (disk_free_space($folder) < self::NEEDED_SPACE) {
            throw new RuntimeException(__('Less than 2 GB is free on the disk with the backups, so no backup was made.'));
        }

        $part = "{$folder}/unfinished-".Str::random(12);
        $to = "{$folder}/noodle-".now()->format('Y-m-d-His').'.zip';

        try {
            // The database first: a file uploaded during the backup is then only extra, never missing.
            self::dump("{$part}.dump");
            self::zip("{$part}.dump", "{$part}.zip");
            File::move("{$part}.zip", $to);
            Cache::forget('site-backup-failed');
        } catch (Throwable $e) {
            Cache::put('site-backup-failed', true, now()->addHour());

            throw $e;
        } finally {
            File::delete(["{$part}.dump", "{$part}.zip"]);
        }

        File::copy(base_path('dev/how-to-restore.txt'), "{$folder}/how-to-restore.txt");

        return $to;
    }

    /** Once a day. A little early, so that it does not move to a later hour every day. After a failure it waits an hour, because every try reads the whole site. */
    public static function due(): bool
    {
        return self::folder() !== null && ! Cache::has('site-backup-failed') && (self::latest() ?? 0) < now()->subHours(20)->timestamp;
    }

    /** When the newest backup was made. One from the future, made while the clock was wrong, does not count: it would stop all later ones. */
    public static function latest(): ?int
    {
        return collect(self::files())->map(File::lastModified(...))->first(fn (int $made) => $made <= now()->addHour()->timestamp);
    }

    /** Then one broken disk takes both. */
    public static function onSameDisk(): bool
    {
        return stat(base_path())['dev'] === stat(self::folder())['dev'];
    }

    public static function folder(): ?string
    {
        return rtrim((string) config('app.backup_folder'), '/\\') ?: null;
    }

    private static function dump(string $to): void
    {
        $db = DB::connection()->getConfig();
        $windows = (getenv('ProgramFiles') ?: 'C:/Program Files').'/PostgreSQL/16/bin/pg_dump.exe';

        Process::env(['PGPASSWORD' => $db['password'] ?? ''])->timeout(1200)->run([
            is_file($windows) ? $windows : 'pg_dump', '-w', '-Fc',
            // Whoever has these is signed in as somebody else, and a restored site must not open sessions again that were ended.
            '--exclude-table-data=sessions', '--exclude-table-data=password_reset_tokens',
            '-h', $db['host'] ?? '', '-p', (string) ($db['port'] ?? ''), '-U', $db['username'] ?? '', '-f', $to, $db['database'],
        ])->throw();
    }

    private static function zip(string $dump, string $to): void
    {
        $zip = new ZipArchive;
        $failed = fn () => throw new RuntimeException(__('The backup file could not be written: :reason', ['reason' => $zip->getStatusString()]));
        $zip->open($to, ZipArchive::CREATE | ZipArchive::EXCL) === true || $failed();
        $zip->addFile($dump, 'database.dump') || $failed();
        $root = strlen(base_path()) + 1;
        $name = fn (SplFileInfo $file) => str_replace('\\', '/', substr($file->getPathname(), $root));
        $unreadable = fn (SplFileInfo $file, ?Throwable $e = null) => throw new RuntimeException(__('The file :file could not be read, so no backup was made.', ['file' => $name($file)]), previous: $e);

        $files = new RecursiveIteratorIterator(new RecursiveCallbackFilterIterator(
            new RecursiveDirectoryIterator(base_path(), FilesystemIterator::SKIP_DOTS),
            fn (SplFileInfo $file) => $file->isDir() ? ! preg_match(self::LEFT_OUT, $name($file)) || str_starts_with($name($file), 'storage/framework/') : ! preg_match(self::LEFT_OUT, $name($file)),
        ));

        foreach ($files as $file) {
            @$zip->addFile($file->getPathname(), $name($file)) || $unreadable($file);
        }

        $count = $zip->numFiles;

        try {
            $zip->close() || $failed();
        } catch (Throwable $e) {
            // The zip only says that a file could not be read, not which one.
            foreach ($files as $file) {
                @fopen($file->getPathname(), 'rb') || $unreadable($file, $e);
            }

            throw $e;
        }

        // Read it back before it counts as a backup.
        $zip->open($to, ZipArchive::CHECKCONS) === true || $failed();
        $whole = $zip->numFiles === $count && $zip->statName('database.dump')['size'] === filesize($dump);
        $zip->close();
        $whole || throw new RuntimeException(__('The backup file is not complete.'));
    }

    private static function clean(): void
    {
        foreach (array_slice(self::files(), self::KEEP) as $file) {
            if (File::lastModified($file) < now()->subDays(self::KEEP)->timestamp) {
                File::delete($file);
            }
        }
    }

    /** @return list<string> newest first. The date in the name is what sorts them. */
    private static function files(): array
    {
        if (self::folder() === null || ! is_dir(self::folder())) {
            return [];
        }

        return array_map(fn (string $name) => self::folder().'/'.$name, array_values(preg_grep('/^noodle-\d{4}-\d\d-\d\d-\d{6}\.zip$/', scandir(self::folder(), SCANDIR_SORT_DESCENDING))));
    }
}
