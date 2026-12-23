<?php

namespace App\Settings;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The site's own pictures. The log in page shows them, so they are open to everyone at route site.image,
 * unlike everything in the files table. The setting holds the path on the private disk.
 */
final class SiteImages
{
    public const KEYS = ['logo', 'logo_compact', 'favicon', 'login_background'];

    /** Callers check the person and the file type first. */
    public static function store(string $key, UploadedFile $file): void
    {
        self::replace($key, $file->storeAs('site', Str::random(40).'.'.$file->extension(), ['disk' => 'local']));
    }

    public static function remove(string $key): void
    {
        self::replace($key, null);
    }

    /** Null when the site has no such picture. The address changes with the picture, so browsers can keep it. */
    public static function url(string $key): ?string
    {
        $path = Settings::get($key);

        return $path === null ? null : route('site.image', ['key' => $key, 'v' => substr(md5($path), 0, 8)], absolute: false);
    }

    public static function response(string $key): StreamedResponse
    {
        $path = in_array($key, self::KEYS, true) ? Settings::get($key) : null;
        $disk = Storage::disk('local');

        abort_if($path === null || ! $disk->exists($path), 404);

        return $disk->response($path, $key.'.'.pathinfo($path, PATHINFO_EXTENSION), [
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'public, max-age=604800',
        ]);
    }

    private static function replace(string $key, ?string $path): void
    {
        abort_unless(in_array($key, self::KEYS, true), 404);

        $old = Settings::get($key);
        Settings::change($key, $path);

        if ($old !== null) {
            DB::afterCommit(fn () => Storage::disk('local')->delete($old));
        }
    }
}
