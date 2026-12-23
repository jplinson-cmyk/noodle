<?php

namespace App\Personal;

use App\Files\FileStore;
use App\Models\File;
use App\Models\PrivateFolder;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use RuntimeException;
use ZipArchive;

/** A person's own files and folders. Everything is looked up through that person; callers pass the signed-in one. */
final class PrivateFiles
{
    public const COLLECTION = 'private';

    public const QUOTA_MB = 100;

    /** @return Builder<File> */
    public static function of(User $user): Builder
    {
        return File::query()
            ->where('attachable_type', $user->getMorphClass())
            ->where('attachable_id', $user->id)
            ->where('collection', self::COLLECTION);
    }

    /** @return Builder<File> the files directly in one folder; null is the top */
    public static function in(User $user, ?PrivateFolder $folder): Builder
    {
        $placed = fn ($query) => $query->select('file_id')->from('private_folder_files')
            ->when($folder, fn ($in) => $in->where('folder_id', $folder->id));

        return $folder
            ? self::of($user)->whereIn('id', $placed)
            : self::of($user)->whereNotIn('id', $placed);
    }

    /** @return Collection<int, Collection<int, File>> every file by the id of its folder; 0 is the top */
    public static function byFolder(User $user): Collection
    {
        $places = DB::table('private_folder_files')->whereIn('file_id', self::of($user)->select('id'))->pluck('folder_id', 'file_id');

        return self::of($user)->orderBy('name')->get()->toBase()->groupBy(fn (File $file) => $places->get($file->id, 0));
    }

    /** @return Builder<PrivateFolder> */
    public static function folders(User $user): Builder
    {
        return PrivateFolder::query()->where('user_id', $user->id);
    }

    public static function used(User $user): int
    {
        return (int) self::of($user)->sum('size');
    }

    public static function add(User $user, UploadedFile $file, ?PrivateFolder $folder): File
    {
        if (self::used($user) + $file->getSize() > self::QUOTA_MB * 1024 * 1024) {
            throw ValidationException::withMessages(['uploads' => __(':name does not fit in your :size MB.', [
                'name' => $file->getClientOriginalName(), 'size' => self::QUOTA_MB,
            ])]);
        }

        $stored = FileStore::store($user, $file, self::COLLECTION, $user);
        self::put($stored, $folder);

        return $stored;
    }

    /** Moves a file to a folder, or to the top. */
    public static function put(File $file, ?PrivateFolder $folder): void
    {
        DB::transaction(function () use ($file, $folder) {
            DB::table('private_folder_files')->where('file_id', $file->id)->delete();

            if ($folder) {
                DB::table('private_folder_files')->insert(['file_id' => $file->id, 'folder_id' => $folder->id]);
            }
        });
    }

    public static function moveFolder(PrivateFolder $folder, ?PrivateFolder $into): void
    {
        for ($above = $into; $above; $above = $above->parent) {
            if ($above->is($folder)) {
                throw ValidationException::withMessages(['target' => __('A folder cannot go inside itself.')]);
            }
        }

        $folder->update(['parent_id' => $into?->id]);
    }

    /** The ending stays, so a renamed file still opens in the right program. */
    public static function rename(File $file, string $name): void
    {
        $ending = pathinfo($file->name, PATHINFO_EXTENSION);

        $file->update(['name' => Str::endsWith(Str::lower($name), Str::lower('.'.$ending)) || $ending === '' ? $name : "{$name}.{$ending}"]);
    }

    public static function delete(File $file): void
    {
        DB::transaction(function () use ($file) {
            DB::table('private_folder_files')->where('file_id', $file->id)->delete();
            FileStore::delete($file);
        });
    }

    /** With everything in it. */
    public static function deleteFolder(User $user, PrivateFolder $folder): void
    {
        DB::transaction(function () use ($user, $folder) {
            $folder->children()->get()->each(fn (PrivateFolder $child) => self::deleteFolder($user, $child));
            self::in($user, $folder)->get()->each(fn (File $file) => self::delete($file));
            $folder->delete();
        });
    }

    /** @return string the path of a temporary ZIP with every file, in its folders */
    public static function zip(User $user): string
    {
        $path = tempnam(sys_get_temp_dir(), 'noodle');
        $zip = new ZipArchive;

        if ($zip->open($path, ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('Could not create the ZIP file.');
        }

        $folders = self::folders($user)->get()->keyBy('id');
        $places = DB::table('private_folder_files')->whereIn('folder_id', $folders->keys())->pluck('folder_id', 'file_id');
        $taken = [];

        $zip->addEmptyDir('files');

        foreach (self::of($user)->orderBy('id')->get() as $file) {
            $names = [];

            for ($folder = $folders->get($places->get($file->id)); $folder; $folder = $folders->get($folder->parent_id)) {
                array_unshift($names, $folder->name);
            }

            $name = implode('/', ['files', ...$names, $file->name]);

            // Two files may share a name. Zip tools would keep only one.
            for ($copy = 2; isset($taken[Str::lower($name)]); $copy++) {
                $name = implode('/', ['files', ...$names, "({$copy}) {$file->name}"]);
            }

            $taken[Str::lower($name)] = true;
            $zip->addFile(Storage::disk($file->disk)->path($file->path), $name);
        }

        $zip->close();

        return $path;
    }
}
