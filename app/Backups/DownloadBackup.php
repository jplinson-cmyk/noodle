<?php

namespace App\Backups;

use App\Audit\Audit;
use App\Models\Backup;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Route backups.download. */
final class DownloadBackup
{
    public function __invoke(Backup $backup): StreamedResponse
    {
        Gate::authorize('view', $backup);
        abort_unless($backup->status === 'done' && Storage::disk('local')->exists((string) $backup->path), 404);

        Audit::log('backup.downloaded', $backup->course, $backup->course, ['people' => $backup->hasPeople()]);

        return Storage::disk('local')->download($backup->path, Writer::name($backup->course, $backup->created_at), [
            'Content-Type' => 'application/zip',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
