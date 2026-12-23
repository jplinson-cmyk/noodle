<?php

namespace App\Resources;

use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/** The files of a Folder activity. Sub-folders exist only as the path kept on each file. */
final class FolderContents
{
    public const MAX_DEPTH = 5;

    /** @return Collection<int, File> */
    public static function files(Activity $activity): Collection
    {
        return $activity->files->where('collection', 'folder')
            ->sortBy(fn (File $file) => Str::lower($file->folder.'/'.$file->name), SORT_NATURAL)->values()->toBase();
    }

    public static function add(Activity $activity, UploadedFile $upload, ?string $folder, User $by): File
    {
        $file = FileStore::store($activity, $upload, 'folder', $by);
        self::place($file, $folder, $file->name);

        return $file;
    }

    /** Moves or renames. A name already used there gets a number, so nothing is replaced by accident. */
    public static function place(File $file, ?string $folder, string $name): void
    {
        $taken = File::where('attachable_type', $file->attachable_type)->where('attachable_id', $file->attachable_id)
            ->where('collection', 'folder')->where('folder', $folder)->whereKeyNot($file->id)
            ->pluck('name')->map(fn (string $other) => Str::lower($other))->all();

        $stem = pathinfo($name, PATHINFO_FILENAME);
        $extension = pathinfo($name, PATHINFO_EXTENSION);

        for ($number = 2; in_array(Str::lower($name), $taken, true); $number++) {
            $name = Str::limit($stem, 230, '')." ({$number}).{$extension}";
        }

        $file->forceFill(['folder' => $folder, 'name' => $name])->save();
    }

    /** "Week 1 / slides" becomes "Week 1/slides". Null means the top level. */
    public static function path(?string $typed): ?string
    {
        $parts = collect(preg_split('#[/\\\\]+#', Str::squish((string) $typed)))
            ->map(fn (string $part) => trim(preg_replace('/[\x00-\x1F\x7F:*?"<>|]+/', '', $part), ' .'))
            ->filter(fn (string $part) => $part !== '');

        return $parts->isEmpty() ? null : $parts->implode('/');
    }

    /**
     * @param  Collection<int, File>  $files  in order
     * @return array{files: list<File>, folders: array<string, mixed>} each folder has the same shape
     */
    public static function tree(Collection $files): array
    {
        $tree = ['files' => [], 'folders' => []];

        foreach ($files as $file) {
            $branch = &$tree;

            foreach ($file->folder === null ? [] : explode('/', $file->folder) as $name) {
                $branch['folders'][$name] ??= ['files' => [], 'folders' => []];
                $branch = &$branch['folders'][$name];
            }

            $branch['files'][] = $file;
            unset($branch);
        }

        return $tree;
    }
}
