<?php

namespace App\Files;

use App\Models\File;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use RuntimeException;

/** The only writer of the files table. Callers authorise first. */
final class FileStore
{
    /** @throws ValidationException when the file is too large, not an allowed type or could not be stored */
    public static function store(Model $owner, UploadedFile $file, string $collection, User $by): File
    {
        Validator::make(['file' => $file], ['file' => [new AllowedFile]])->validate();

        $disk = 'local';
        $path = $file->storeAs('files', Str::random(40), ['disk' => $disk]);

        // A full disk drops a file or cuts it short without an error, and the person would read "saved".
        if (! $path || @filesize(Storage::disk($disk)->path($path)) !== filesize($file->getRealPath())) {
            Storage::disk($disk)->delete((string) $path);

            // Forms call their upload field one of these, and show the message there.
            throw ValidationException::withMessages(array_fill_keys(['uploads', 'files', 'file'], __('The file could not be stored. Try again later.')));
        }

        $stored = new File;
        $stored->forceFill([
            'attachable_type' => $owner->getMorphClass(),
            'attachable_id' => $owner->getKey(),
            'collection' => $collection,
            'disk' => $disk,
            'path' => $path,
            'name' => self::cleanName($file->getClientOriginalName()),
            'mime' => $file->getMimeType(),
            'size' => $file->getSize(),
            'uploaded_by' => $by->getKey(),
        ])->save();

        return $stored;
    }

    /** A second file with its own content, for a duplicated activity. */
    public static function copy(File $file, Model $to): File
    {
        $copy = $file->replicate();
        $copy->forceFill([
            'attachable_type' => $to->getMorphClass(),
            'attachable_id' => $to->getKey(),
            'path' => 'files/'.Str::random(40),
        ])->save();

        if (! Storage::disk($file->disk)->copy($file->path, $copy->path)) {
            throw new RuntimeException("File {$file->id} could not be copied.");
        }

        return $copy;
    }

    public static function delete(File $file): void
    {
        $file->delete();

        // If the caller's transaction rolls back, the row returns and its content must still be there.
        DB::afterCommit(fn () => Storage::disk($file->disk)->delete($file->path));
    }

    /** Display only. Slashes and control characters would break the download header. */
    private static function cleanName(string $name): string
    {
        $name = trim(preg_replace('/[\x00-\x1F\x7F\/\\\\]+/', '', mb_scrub($name)));
        $extension = pathinfo($name, PATHINFO_EXTENSION);

        return mb_strlen($name) > 255
            ? mb_substr($name, 0, 254 - mb_strlen($extension)).'.'.$extension
            : $name;
    }
}
