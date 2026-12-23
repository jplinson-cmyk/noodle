<?php

namespace App\Resources;

use App\Models\Activity;
use App\Models\File;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\StreamedResponse;
use ZipArchive;

/** The ways to get a file that files.show does not cover. */
class ServeFile
{
    /** Always saved, even when the browser could show it. */
    public function download(File $file): StreamedResponse
    {
        Gate::authorize('view', $file);
        abort_unless(Storage::disk($file->disk)->exists($file->path), 404);

        return Storage::disk($file->disk)->download($file->path, $file->name, [
            'Content-Type' => $file->mime,
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    /** For the audio and video players. Unlike files.show it answers range requests, without which nobody can skip ahead. */
    public function play(File $file): BinaryFileResponse
    {
        Gate::authorize('view', $file);
        abort_unless(in_array($file->kind(), ['audio', 'video'], true) && Storage::disk($file->disk)->exists($file->path), 404);

        return response()->file(Storage::disk($file->disk)->path($file->path), [
            'Content-Type' => $file->mime,
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function folder(Activity $activity): BinaryFileResponse
    {
        Gate::authorize('view', $activity);

        $files = $activity->type === 'folder' ? FolderContents::files($activity) : collect();
        abort_unless($activity->folder?->show_download && $files->isNotEmpty(), 404);

        $path = tempnam(sys_get_temp_dir(), 'noodle-folder-');
        $zip = new ZipArchive;
        abort_unless($zip->open($path, ZipArchive::OVERWRITE) === true, 500);

        foreach ($files as $file) {
            $disk = Storage::disk($file->disk);

            if ($disk->exists($file->path)) {
                $zip->addFile($disk->path($file->path), ltrim("{$file->folder}/{$file->name}", '/'));
            }
        }

        // An archive with nothing in it is never written, so there would be nothing to send.
        abort_unless($zip->numFiles > 0 && $zip->close(), 404);

        return response()->download($path, (Str::slug($activity->title) ?: 'folder').'.zip', ['Content-Type' => 'application/zip'])
            ->deleteFileAfterSend();
    }
}
