<?php

namespace App\Backups;

use App\Audit\Audit;
use App\Models\AuditEvent;
use App\Models\Backup;
use App\Models\Course;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Support\Facades\Storage;

/** The only writer of the backups table. Callers authorise first. */
final class Backups
{
    /** The file is made in the background. */
    public static function start(Course $course, ?User $by, bool $people, bool $files = true, bool $grades = true): Backup
    {
        $options = ['people' => $people, 'files' => $files, 'grades' => $people && $grades];
        $backup = new Backup;
        $backup->forceFill([
            'course_id' => $course->id,
            'created_by' => $by?->id,
            'options' => $options,
        ])->save();

        Audit::log('backup.created', $course, $course, $options);
        CreateBackup::dispatch($backup);

        return $backup;
    }

    public static function delete(Backup $backup): void
    {
        $backup->delete();

        if ($backup->path) {
            Storage::disk('local')->delete($backup->path);
        }

        Audit::log('backup.deleted', $backup->course, $backup->course, ['made' => $backup->created_at?->toIso8601String()]);
    }

    /** Every night: a backup of each course in which something happened since the last automatic one. */
    public static function nightly(): void
    {
        $disk = Storage::disk('local');

        // Uploads that someone chose and never restored. They may hold names and marks.
        foreach ($disk->files('backups/uploads') as $path) {
            if ($disk->lastModified($path) < now()->subDay()->timestamp) {
                $disk->delete($path);
            }
        }

        if (! Settings::get('backup_auto')) {
            return;
        }

        Course::query()->each(function (Course $course): void {
            $made = Backup::where('course_id', $course->id)->whereNull('created_by')->orderByDesc('id')->get();
            $last = $made->firstWhere('status', '!=', 'failed')?->created_at;

            // Every change to a course is in the log. Looking at it or saving a copy is not a change, and neither is a backup.
            if ($last === null || AuditEvent::where('course_id', $course->id)->where('created_at', '>', $last)
                ->whereNotIn('name', ['activity.viewed', 'course.viewed', 'backup.created', 'backup.deleted'])->whereNotLike('name', '%.downloaded')->exists()) {
                self::start($course, null, people: true);
                $made->slice(max(1, (int) Settings::get('backup_keep')) - 1)->each(self::delete(...));
            }
        });
    }
}
