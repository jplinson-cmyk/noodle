<?php

namespace App\Addons;

use ErrorException;
use FilesystemIterator;
use Generator;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use ZipArchive;

/**
 * A plugin or theme, read from a zip or a folder that anyone may have made or changed. Nothing in it runs here.
 * Sizes are counted while reading, because the ones in the file may be lies.
 */
final class Package
{
    private const int MAX_ZIP = 5 * 1024 ** 2;

    private const int MAX_FILES = 300;

    private const int MAX_BYTES = 20 * 1024 ** 2;

    /** One folder and what is in it. A name that ends in / is a folder of its own. */
    private const string NAME = '~^[a-z]{3,20}/([A-Za-z0-9_][A-Za-z0-9_.-]*/)*([A-Za-z0-9_][A-Za-z0-9_.-]*)?$~D';

    /**
     * @param  array<string, mixed>  $manifest
     * @param  array<string, string>  $files  what is in every file, by its path inside the folder
     */
    private function __construct(public readonly array $manifest, public readonly array $files) {}

    /** @throws BadAddon */
    public static function open(string $path): self
    {
        $files = [];
        $left = self::MAX_BYTES;
        $id = null;

        try {
            foreach (is_dir($path) ? self::folder($path) : self::zip($path) as $name => $in) {
                if (! is_resource($in) || strlen($name) > 150 || ! preg_match(self::NAME, $name) || preg_match('~\.\.|\.(/|$)~D', $name)) {
                    throw new BadAddon(__('This add-on cannot be used. It holds something that does not belong in it: :name', ['name' => Str::limit($name, 80)]));
                }

                [$top, $file] = explode('/', $name, 2);
                $id ??= $top;

                if ($top !== $id) {
                    throw new BadAddon(__('This zip holds more than one folder. A plugin or theme for Noodle has exactly one.'));
                }

                if ($file === '' || str_ends_with($file, '/')) {
                    continue;
                }

                $files[$file] = (string) stream_get_contents($in, $left + 1);
                fclose($in);
                $left -= strlen($files[$file]);

                if ($left < 0 || count($files) > self::MAX_FILES) {
                    throw self::tooMuch();
                }
            }
        } catch (ErrorException $e) {
            throw new BadAddon(__('This file is damaged: some of it cannot be read. Download it again.'), previous: $e);
        }

        $manifest = self::manifest($files['noodle.json'] ?? '');

        if ($manifest['id'] !== $id || ($manifest['kind'] === 'plugin' && ! isset($files['register.php']))) {
            throw self::notOurs();
        }

        return new self($manifest, $files);
    }

    /**
     * Reads noodle.json. Every field has to be there, and no other.
     *
     * @return array<string, mixed>
     *
     * @throws BadAddon
     */
    public static function manifest(string $json): array
    {
        $manifest = json_decode($json, true, 8);
        $manifest = is_array($manifest) ? $manifest : [];
        $text = fn (int $max) => ['required', 'string', "max:{$max}", 'not_regex:/[<>\x00-\x1F\x7F]/'];
        $number = ['required', 'string', 'regex:/^\d{1,4}\.\d{1,4}\.\d{1,4}$/D'];
        $rules = [
            'id' => ['required', 'string', 'regex:/^[a-z]{3,20}$/D'],
            'name' => $text(60),
            'kind' => ['required', 'string', 'in:plugin,theme'],
            'version' => $number,
            'needs' => $number,
            'description' => $text(300),
            'author' => $text(100),
            'licence' => $text(60),
            ...(($manifest['kind'] ?? null) === 'theme' ? ['theme' => ['required', 'array']] : []),
        ];

        if (Validator::make($manifest, $rules)->fails() || array_diff_key($manifest, $rules)) {
            throw self::notOurs();
        }

        return $manifest;
    }

    /** One number for all files together. It changes with every byte. */
    public function sum(): string
    {
        $lines = array_map(fn (string|int $path, string $content) => hash('sha256', $content)."  {$path}\n", array_keys($this->files), $this->files);
        sort($lines, SORT_STRING);

        return hash('sha256', implode('', $lines));
    }

    /** Whether these are exactly the files of a plugin that was published with Noodle. */
    public function published(): bool
    {
        $official = json_decode((string) file_get_contents(config('addons.official')), true);

        return ($official[$this->manifest['id']][$this->manifest['version']] ?? null) === $this->sum();
    }

    /** Of a theme only noodle.json is kept, because nothing else in it is ever read. */
    public function unpack(string $folder): void
    {
        foreach ($this->manifest['kind'] === 'theme' ? Arr::only($this->files, 'noodle.json') : $this->files as $path => $content) {
            File::ensureDirectoryExists(dirname("{$folder}/{$path}"));
            File::put("{$folder}/{$path}", $content);
        }
    }

    /** @return Generator<string, resource|null> an open file by name; null for a link, or anything else that is no file */
    private static function zip(string $path): Generator
    {
        $zip = new ZipArchive;

        if (filesize($path) > self::MAX_ZIP) {
            throw self::tooMuch();
        }

        if ($zip->open($path, ZipArchive::RDONLY) !== true) {
            throw new BadAddon(__('This file cannot be opened as a zip file. Choose the zip you downloaded, without unpacking it.'));
        }

        if ($zip->numFiles > self::MAX_FILES) {
            throw self::tooMuch();
        }

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $zip->getExternalAttributesIndex($i, $system, $attributes);
            // Zips made on Linux and macOS say here what kind of file it was: 4 is a folder, 8 a file, 0 not said.
            $kind = ($attributes >> 28) & 15;

            yield (string) $zip->getNameIndex($i) => in_array($kind, [0, 4, 8], true) ? ($zip->getStreamIndex($i) ?: null) : null;
        }
    }

    /** @return Generator<string, resource|null> */
    private static function folder(string $path): Generator
    {
        $start = strlen($path) + 1;

        foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($path, FilesystemIterator::SKIP_DOTS)) as $file) {
            yield basename($path).'/'.str_replace('\\', '/', substr($file->getPathname(), $start)) => $file->isFile() && ! $file->isLink() ? (fopen($file->getPathname(), 'rb') ?: null) : null;
        }
    }

    private static function tooMuch(): BadAddon
    {
        return new BadAddon(__('This file is too large to be a plugin or theme for Noodle. Choose a zip whose name starts with plugin- or theme-.'));
    }

    private static function notOurs(): BadAddon
    {
        return new BadAddon(__('This is not a plugin or theme for Noodle: its file noodle.json is missing or not right. Choose a zip whose name starts with plugin- or theme-.'));
    }
}
