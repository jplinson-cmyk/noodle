<?php

namespace App\Records;

use App\Models\Activity;
use App\Models\Record;
use App\Models\RecordField;
use App\Models\User;
use App\People\Download;
use App\Support\Csv;
use App\Support\Text;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** The entries of a Database as CSV, out and in. The same column names work both ways. */
final class Spreadsheet
{
    public const MOST_ROWS = 1000;

    /** Download. Entries this person may see, for teachers and assistants. */
    public function __invoke(Activity $activity): StreamedResponse
    {
        Gate::authorize('moderate', [Record::class, $activity]);
        Download::start('database_entries.downloaded', $activity, $activity->course);

        $fields = $activity->recordSet->fields;
        $user = auth()->user();

        return response()->streamDownload(function () use ($activity, $fields, $user) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.
            self::line($out, [...$fields->pluck('name'), __('Added by'), __('Email'), __('Added (UTC)'), __('Changed (UTC)'), __('Approved')]);

            Records::visible($user, $activity)->with('values', 'files', 'user')->chunkById(200, function ($records) use ($out, $fields) {
                foreach ($records as $record) {
                    $answers = $record->values->pluck('value', 'record_field_id');
                    self::line($out, [
                        ...$fields->map(fn (RecordField $field) => Fields::toText($field, $answers->get($field->id), $record)),
                        $record->user->name,
                        $record->user->email,
                        $record->created_at->format('Y-m-d H:i'),
                        $record->updated_at->format('Y-m-d H:i'),
                        $record->is_approved ? __('Yes') : __('No'),
                    ]);
                }
            });

            fclose($out);
        }, (Str::slug($activity->title) ?: 'database').'-entries.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * Adds one entry for each row, in this person's name. If any row has a problem, nothing is added.
     *
     * @return int the number of new entries
     */
    public static function import(Activity $activity, User $by, string $path, ?int $groupId = null): int
    {
        $fields = $activity->recordSet->fields->whereNotIn('type', Fields::FILES);
        [$head, $rows] = self::read($path);
        $columns = [];

        foreach ($fields as $field) {
            $column = array_search(Str::lower($field->name), $head, true);

            if ($column !== false) {
                $columns[$column] = $field;
            } elseif ($field->is_required) {
                self::fail([__('The file has no column ":name", and that field is required.', ['name' => $field->name])]);
            }
        }

        if ($columns === [] || $rows === []) {
            self::fail([$columns === []
                ? __('No column has the name of a field. Write the field names in the first row.')
                : __('The file has no rows under the column names.')]);
        }

        $valid = $problems = [];

        foreach ($rows as $line => $row) {
            $values = [];

            foreach ($columns as $column => $field) {
                $values[Fields::key($field)] = Fields::fromText($field, (string) ($row[$column] ?? ''));
            }

            $check = Validator::make(['values' => $values], Fields::rules($fields), Fields::messages(), Fields::names($fields));

            if ($check->fails()) {
                $problems[] = __('Row :row: :problem', ['row' => $line, 'problem' => $check->errors()->first()]);
            } else {
                $valid[] = $values;
            }
        }

        if ($problems) {
            self::fail([...array_slice($problems, 0, 10), ...(count($problems) > 10 ? [__('And :count more rows.', ['count' => count($problems) - 10])] : [])]);
        }

        DB::transaction(function () use ($activity, $by, $valid, $groupId) {
            foreach ($valid as $values) {
                Records::save($activity, $by, $values, groupId: $groupId);
            }
        });

        return count($valid);
    }

    /** @return array{list<string>, array<int, list<string>>} the lower-case column names, and the rows by row number */
    private static function read(string $path): array
    {
        $text = Text::ofFile(file_get_contents($path));
        $first = strtok($text, "\r\n") ?: '';
        $separator = collect([',', ';', "\t"])->sortByDesc(fn (string $sign) => substr_count($first, $sign))->first();

        $file = fopen('php://temp', 'r+');
        fwrite($file, $text);
        rewind($file);
        $rows = [];

        for ($number = 1; ($row = fgetcsv($file, null, $separator, '"', '')) !== false; $number++) {
            if (implode('', $row) !== '') {
                // The quote that line() puts in front of a possible formula goes away again.
                $rows[$number] = array_map(fn (?string $cell) => Csv::plain((string) $cell, $separator), $row);
            }

            if (count($rows) > self::MOST_ROWS + 1) {
                self::fail([__('Import at most :number rows at a time.', ['number' => self::MOST_ROWS])]);
            }
        }

        fclose($file);
        $head = array_map(fn (string $name) => Str::lower(trim($name)), reset($rows) ?: []);

        return [$head, array_slice($rows, 1, preserve_keys: true)];
    }

    /**
     * A quote in front stops a spreadsheet from running an answer as a formula. Plain numbers are safe.
     *
     * @param  resource  $out
     * @param  list<string>  $cells
     */
    private static function line($out, array $cells): void
    {
        fputcsv($out, array_map(
            // Never bare in the first cell: a reader that splits at semicolons joins it with the cells after it.
            fn (string $cell, int $i) => $i > 0 && is_numeric($cell) ? $cell : Csv::cell($cell),
            $cells,
            array_keys($cells),
        ), ',', '"', '');
    }

    /** @param  list<string>  $problems */
    private static function fail(array $problems): never
    {
        throw ValidationException::withMessages(['csv' => $problems]);
    }
}
