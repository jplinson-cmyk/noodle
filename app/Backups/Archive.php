<?php

namespace App\Backups;

use Generator;
use Illuminate\Support\Facades\Validator;
use ZipArchive;

/**
 * Reads a backup file that anyone may have made or changed. Nothing in it is unpacked under its own name,
 * and sizes are counted while reading, because the ones in the file may be lies.
 */
final class Archive
{
    public const string FORMAT = 'noodle-course';

    public const int VERSION = 1;

    private const int MAX_ENTRIES = 50000;

    private const int MAX_BYTES = 4 * 1024 ** 3;

    private const int MAX_LINE = 16 * 1024 ** 2;

    private int $read = 0;

    /** @param  array<string, mixed>  $manifest */
    private function __construct(private ZipArchive $zip, public readonly array $manifest) {}

    /** @throws BadBackup */
    public static function open(string $path): self
    {
        $zip = new ZipArchive;

        if (! is_file($path) || $zip->open($path, ZipArchive::RDONLY) !== true) {
            throw new BadBackup(__('This is not a Noodle course backup.'));
        }

        if ($zip->numFiles > self::MAX_ENTRIES) {
            throw new BadBackup(__('This file holds too much to restore.'));
        }

        $size = 0;

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $entry = $zip->statIndex($i);
            $size += $entry['size'] ?? 0;

            if (! preg_match('~^(manifest\.json|data/[a-z_]{1,64}\.jsonl|files/\d{1,18})$~D', $entry['name'] ?? '')) {
                throw new BadBackup(__('This is not a Noodle course backup.'));
            }
        }

        if ($size > self::MAX_BYTES) {
            throw new BadBackup(__('This file holds too much to restore.'));
        }

        $manifest = json_decode((string) $zip->getFromName('manifest.json', 65536), true);
        $check = Validator::make(is_array($manifest) ? $manifest : [], [
            'format' => ['required', 'in:'.self::FORMAT],
            'version' => ['required', 'integer'],
            'title' => ['required', 'string', 'max:200'],
            'code' => ['required', 'string', 'max:50'],
            'created_at' => ['required', 'date_format:Y-m-d\TH:i:s\Z'],
            'people' => ['required', 'boolean'],
            'files' => ['required', 'boolean'],
            'grades' => ['boolean'], // not in files from before the choice existed
            'sections' => ['required', 'integer', 'min:0'],
            'activities' => ['required', 'integer', 'min:0'],
        ]);

        if ($check->fails()) {
            throw new BadBackup(__('This is not a Noodle course backup.'));
        }

        if ((int) $manifest['version'] !== self::VERSION) {
            throw new BadBackup(__('This backup was made by another version of Noodle and cannot be read here.'));
        }

        return new self($zip, $check->validated());
    }

    /** @return Generator<int, array<string, mixed>> */
    public function rows(string $table): Generator
    {
        $in = $this->zip->getStream("data/{$table}.jsonl");

        if ($in === false) {
            return;
        }

        while (($line = stream_get_line($in, self::MAX_LINE, "\n")) !== false && $line !== '') {
            $this->count(strlen($line));
            $row = json_decode($line, true, 8);

            if (! is_array($row)) {
                throw new BadBackup(__('This file is damaged: some of it cannot be read.'));
            }

            yield $row;
        }

        fclose($in);
    }

    /** The content of one file in a new temporary file, or null when it is missing or above the limit. The caller deletes it. */
    public function extract(int $id, int $maxBytes): ?string
    {
        $in = $this->zip->getStream("files/{$id}");

        if ($in === false) {
            return null;
        }

        $path = tempnam(sys_get_temp_dir(), 'noodle');
        $out = fopen($path, 'w');
        $size = stream_copy_to_stream($in, $out, $maxBytes + 1);
        fclose($in);
        fclose($out);
        $this->count((int) $size);

        if ($size === false || $size > $maxBytes) {
            unlink($path);

            return null;
        }

        return $path;
    }

    private function count(int $bytes): void
    {
        $this->read += $bytes;

        if ($this->read > self::MAX_BYTES) {
            throw new BadBackup(__('This file holds too much to restore.'));
        }
    }

    public function close(): void
    {
        $this->zip->close();
    }
}
