<?php

namespace App\Resources;

use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\BookChapter;
use App\Models\File;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;

/** Pictures inside Markdown text. Each is a file of the record that holds the text, collection "content". */
final class BodyImages
{
    /** @return list<mixed> */
    public static function rules(): array
    {
        return ['nullable', new AllowedFile, 'mimes:jpg,jpeg,png,gif,webp'];
    }

    /** The text with the new picture at its end. */
    public static function append(Activity|BookChapter $owner, string $body, ?UploadedFile $image, ?string $alt): string
    {
        if (! $image) {
            return $body;
        }

        $file = FileStore::store($owner, $image, 'content', auth()->user());
        $alt = addcslashes(Str::squish((string) $alt), '\\[]');

        return trim("{$body}\n\n![{$alt}]({$file->url()})");
    }

    /** A picture taken out of the text must not stay open at its old address. */
    public static function prune(Activity|BookChapter $owner, string $body): void
    {
        foreach ($owner->files()->where('collection', 'content')->get() as $file) {
            if (! preg_match(self::pattern($file), $body)) {
                FileStore::delete($file);
            }
        }
    }

    /** Copies the pictures to another record and returns the text pointing at the copies. */
    public static function copy(Activity|BookChapter $from, Activity|BookChapter $to, string $body): string
    {
        foreach ($from->files()->where('collection', 'content')->get() as $file) {
            // Through a placeholder first: a new address could equal the old address of the next picture.
            $body = preg_replace(self::pattern($file), "\0".FileStore::copy($file, $to)->url()."\0", $body);
        }

        return str_replace("\0", '', $body);
    }

    private static function pattern(File $file): string
    {
        return '#(?<!\0)'.preg_quote($file->url(), '#').'(?!\d)#';
    }
}
