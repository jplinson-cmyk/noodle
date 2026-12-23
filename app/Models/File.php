<?php

namespace App\Models;

use Database\Factories\FileFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphTo;
use Illuminate\Support\Str;

/**
 * collection is cover, content, work, feedback, folder (with the sub-folder in `folder`) or media.
 * Create and delete only through App\Files\FileStore.
 */
#[Unguarded]
#[Hidden(['disk', 'path'])]
class File extends Model
{
    /** @use HasFactory<FileFactory> */
    use HasFactory;

    /**
     * Includes soft-deleted owners: staff may still open the files of a removed post.
     *
     * @return MorphTo<Model, $this>
     */
    public function attachable(): MorphTo
    {
        return $this->morphTo()->withTrashed();
    }

    /** @return BelongsTo<User, $this> */
    public function uploader(): BelongsTo
    {
        return $this->belongsTo(User::class, 'uploaded_by');
    }

    /** Without the host, so text that holds it survives a move to another domain. */
    public function url(): string
    {
        return route('files.show', $this, absolute: false);
    }

    /** What a browser can do with it: show an image or pdf, play audio or video, or only download "other". */
    public function kind(): string
    {
        return match (true) {
            in_array($this->mime, ['image/jpeg', 'image/png', 'image/gif', 'image/webp'], true) => 'image',
            $this->mime === 'application/pdf' => 'pdf',
            str_starts_with($this->mime, 'audio/'), $this->mime === 'application/ogg' => 'audio',
            str_starts_with($this->mime, 'video/'), $this->mime === 'application/mp4' => 'video',
            default => 'other',
        };
    }

    /** A Flux icon name for lists of files. */
    public function icon(): string
    {
        return match ($this->kind()) {
            'image' => 'photo',
            'audio' => 'musical-note',
            'video' => 'film',
            'pdf' => 'document-text',
            default => match ($this->typeLabel()) {
                'ZIP' => 'archive-box',
                'XLS', 'XLSX', 'ODS', 'CSV' => 'table-cells',
                'PPT', 'PPTX', 'ODP' => 'presentation-chart-bar',
                default => 'document-text',
            },
        };
    }

    public function typeLabel(): string
    {
        return Str::upper(pathinfo($this->name, PATHINFO_EXTENSION));
    }

    public function sizeLabel(): string
    {
        return $this->size >= 1048576
            ? round($this->size / 1048576, 1).' MB'
            : max(1, round($this->size / 1024)).' KB';
    }
}
