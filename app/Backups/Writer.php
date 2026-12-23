<?php

namespace App\Backups;

use App\Models\Course;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File as Disk;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;
use stdClass;
use ZipArchive;

/**
 * Writes one course to a zip: manifest.json, data/{table}.jsonl with one row on each line, and files/{old file id}.
 * Passwords, join keys and tool secrets are never in it. Neither are deleted sections and activities.
 */
final class Writer
{
    /** @var array<string, list<int>> what was written, for finding the rows that hang on it */
    private array $ids = [];

    /** @var array<int, true> */
    private array $people = [];

    private string $work;

    private function __construct(private Course $course, private bool $withPeople, private bool $withFiles, private bool $withGrades) {}

    /** @param  string  $to  full path of the new zip */
    public static function write(Course $course, string $to, bool $people, bool $files, bool $grades = true): void
    {
        $writer = new self($course, $people, $files, $grades);
        $writer->work = $to.'-work';
        Disk::ensureDirectoryExists($writer->work);

        try {
            $writer->fill($to);
        } finally {
            Disk::deleteDirectory($writer->work);
        }
    }

    private function fill(string $to): void
    {
        $zip = new ZipArchive;

        if ($zip->open($to, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('The backup file could not be created.');
        }

        // One moment in time, although people keep working.
        DB::transaction(function () use ($zip): void {
            // SQLite always reads like this. PostgreSQL has to be told, before the first query of the transaction.
            if (DB::getDriverName() === 'pgsql' && DB::transactionLevel() === 1) {
                DB::statement('set transaction isolation level repeatable read');
            }

            $leave = $this->withGrades ? [] : array_flip(Tables::GRADES);

            foreach (array_diff_key(Tables::all($this->withPeople), $leave) as $table => $parent) {
                $this->save($zip, $table, $this->rows($table, $parent));
            }

            if ($this->withPeople) {
                $this->save($zip, 'users', $this->userRows());
            }

            if ($this->withFiles) {
                $this->save($zip, 'files', $this->fileRows($zip));
            }
        });

        $zip->addFromString('manifest.json', json_encode([
            'format' => Archive::FORMAT,
            'version' => Archive::VERSION,
            'title' => $this->course->title,
            'code' => $this->course->code,
            'created_at' => now()->toIso8601ZuluString(),
            'people' => $this->withPeople,
            'files' => $this->withFiles,
            'grades' => $this->withPeople && $this->withGrades,
            'sections' => count($this->ids['sections'] ?? []),
            'activities' => count($this->ids['activities'] ?? []),
        ], JSON_THROW_ON_ERROR));

        if (! $zip->close()) {
            throw new RuntimeException('The backup file could not be written. The disk may be full.');
        }
    }

    /** @param  iterable<stdClass>  $rows */
    private function save(ZipArchive $zip, string $table, iterable $rows): void
    {
        $path = "{$this->work}/{$table}.jsonl";
        $out = fopen($path, 'w');

        foreach ($rows as $row) {
            fwrite($out, json_encode($row, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR)."\n");
        }

        fclose($out);
        $zip->addFile($path, "data/{$table}.jsonl");
    }

    /**
     * @param  array{string, string}|null  $parent
     * @return iterable<stdClass>
     */
    private function rows(string $table, ?array $parent): iterable
    {
        $columns = Tables::columns($table);
        $people = array_keys(array_filter(Tables::links($table), fn (array $link) => $link[0] === 'users'));

        foreach ($this->queries($table, $parent) as $query) {
            foreach ($query->select(array_map(fn (string $column) => "$table.$column", array_keys($columns)))->cursor() as $row) {
                foreach ($people as $column) {
                    if (! $this->withPeople) {
                        $row->{$column} = null;
                    } elseif ($row->{$column} !== null) {
                        $this->people[$row->{$column}] = true;
                    }
                }

                if ($table === 'submissions' && ! $this->withGrades) {
                    $row->held_points = $row->held_feedback = $row->held_by = null;
                    $row->workflow_state = 'not_marked';
                    $row->status = $row->status === 'marked' ? 'submitted' : $row->status;
                }

                if (isset($row->id)) {
                    $this->ids[$table][] = $row->id;
                }

                yield $row;
            }
        }
    }

    /** @param  array{string, string}|null  $parent */
    private function queries(string $table, ?array $parent): iterable
    {
        $id = $this->course->id;
        $all = DB::table($table);

        if (isset(Tables::columns($table)['id'])) {
            $all->orderBy("$table.id");
        }

        // Scales and tools of the whole site come along when the course uses them, and become its own on the way back.
        $own = match ($table) {
            'courses' => $all->where('id', $id),
            'sections' => $all->where('course_id', $id)->whereNull('deleted_at')
                ->where(fn ($place) => $place->whereNull('parent_activity_id')
                    ->orWhereIn('parent_activity_id', DB::table('activities')->where('course_id', $id)->whereNull('deleted_at')->select('id'))),
            'grade_items' => $all->where('course_id', $id)->whereNull('deleted_at'),
            'calendar_events' => $all->where('course_id', $id)->where('type', 'course'),
            'scales' => $all->where(fn ($used) => $used->where('course_id', $id)
                ->orWhereIn('id', DB::table('grade_items')->where('course_id', $id)->select('scale_id'))
                ->orWhereIn('id', DB::table('outcomes')->where('course_id', $id)->select('scale_id'))),
            'lti_tools' => $all->whereIn('id', DB::table('lti_activities')
                ->join('activities', 'activities.id', '=', 'lti_activities.activity_id')
                ->where('activities.course_id', $id)->whereNull('activities.deleted_at')->select('lti_tool_id')),
            default => null,
        };

        if ($own) {
            return [$own];
        }

        if ($table === 'activities') {
            $all->whereNull('deleted_at');
        }

        return array_map(
            fn (array $some) => (clone $all)->whereIn("$table.{$parent[1]}", $some),
            array_chunk($this->ids[$parent[0]] ?? [], 500),
        );
    }

    /** @return iterable<stdClass> only what is needed to recognise someone */
    private function userRows(): iterable
    {
        foreach (array_chunk(array_keys($this->people), 500) as $some) {
            yield from DB::table('users')->whereIn('id', $some)->whereNull('erased_at')->get(['id', 'name', 'email']);
        }
    }

    /** @return iterable<stdClass> */
    private function fileRows(ZipArchive $zip): iterable
    {
        foreach (Relation::morphMap() as $alias => $model) {
            foreach (array_chunk($this->ids[(new $model)->getTable()] ?? [], 500) as $some) {
                $files = DB::table('files')->where('attachable_type', $alias)->whereIn('attachable_id', $some)
                    ->orderBy('id')->get(['id', 'attachable_type', 'attachable_id', 'collection', 'folder', 'name', 'uploaded_by', 'disk', 'path']);

                foreach ($files as $file) {
                    if (Storage::disk($file->disk)->exists($file->path)) {
                        $zip->addFile(Storage::disk($file->disk)->path($file->path), "files/{$file->id}");
                        yield (object) array_diff_key((array) $file, ['disk' => 1, 'path' => 1] + ($this->withPeople ? [] : ['uploaded_by' => 1]));
                    }
                }
            }
        }
    }

    /** A name for the person who downloads it, such as BIO-101-2026-12-23.zip */
    public static function name(Course $course, \DateTimeInterface $at): string
    {
        return (Str::slug($course->code) ?: 'course-'.$course->id).'-'.$at->format('Y-m-d-Hi').'.zip';
    }
}
