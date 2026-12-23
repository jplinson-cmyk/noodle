<?php

namespace App\Backups;

use App\Models\Backup;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

class CreateBackup implements ShouldQueue
{
    use Queueable;

    public int $timeout = 1800;

    public int $tries = 1;

    public bool $deleteWhenMissingModels = true;

    public function __construct(public Backup $backup) {}

    public function handle(): void
    {
        $this->backup->update(['status' => 'running']);
        $disk = Storage::disk('local');
        $disk->makeDirectory('backups');
        $path = 'backups/'.Str::random(40).'.zip';

        try {
            Writer::write($this->backup->course, $disk->path($path), $this->backup->hasPeople(), (bool) ($this->backup->options['files'] ?? true), $this->backup->hasGrades());
        } catch (Throwable $e) {
            $disk->delete($path);

            throw $e;
        }

        $this->backup->update(['path' => $path, 'size' => $disk->size($path), 'status' => 'done', 'finished_at' => now()]);
    }

    /** Also runs when the worker stopped it for taking too long. The details are for the server log, not the page. */
    public function failed(?Throwable $e): void
    {
        $this->backup->update([
            'status' => 'failed',
            'finished_at' => now(),
            'error' => __('The backup could not be made. The server log has the reason.'),
        ]);
    }
}
