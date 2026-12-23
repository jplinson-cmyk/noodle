<?php

namespace App\Glossary;

use App\Grades\ImportGrades;
use App\Models\Activity;
use App\Models\GlossaryEntry;
use App\Models\User;
use App\People\Download;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** The entries of a glossary as a CSV file, and such a file as entries. */
final class Spreadsheet
{
    public const array COLUMNS = ['concept', 'definition', 'keywords', 'categories', 'linked', 'case sensitive', 'whole words'];

    /** Approved entries only, because the import approves what it adds. */
    public function __invoke(Activity $activity): StreamedResponse
    {
        abort_unless($activity->type === 'glossary', 404);
        Gate::authorize('view', $activity);
        Gate::authorize('update', $activity);
        Download::start('glossary_entries.downloaded', $activity, $activity->course);

        $entries = $activity->glossary->entries()->where('is_approved', true)->with(['aliases', 'categories'])->orderBy('sort_key')->orderBy('id');

        return Download::table('csv', $activity->title ?: 'glossary', self::COLUMNS, $entries->get()->map(fn (GlossaryEntry $entry) => [
            $entry->concept, $entry->definition, $entry->aliases->implode('name', '|'), $entry->categories->implode('name', '|'),
            ...array_map(fn (bool $on) => $on ? 'yes' : 'no', [$entry->is_linked, $entry->is_case_sensitive, $entry->is_whole_word]),
        ]));
    }

    /**
     * Adds an entry for each row, in this person's name. If any row has a problem, nothing is added.
     *
     * @return array{added: int, skipped: int} skipped: concepts the glossary already has
     */
    public static function import(Activity $activity, User $by, string $path): array
    {
        try {
            [$head, $rows] = ImportGrades::read($path);
        } catch (ValidationException) {
            self::fail([__('The file needs column names in the first row and between 1 and :number entries under them.', ['number' => ImportGrades::MOST_ROWS])]);
        }

        // column name => place in the row
        $places = array_intersect_key(array_flip(array_map(Str::lower(...), $head)), array_flip(self::COLUMNS));

        if (! isset($places['concept'], $places['definition'])) {
            self::fail([__('The first row must name the columns "concept" and "definition".')]);
        }

        $valid = $problems = [];

        foreach ($rows as $line => $row) {
            $cells = array_map(fn (int $place) => $row[$place] ?? '', $places);
            $yes = fn (string $name, bool $default) => ($cells[$name] ?? '') === '' ? $default : in_array(Str::lower($cells[$name]), ['yes', 'true', '1'], true);
            $values = [
                'concept' => Str::squish($cells['concept']),
                'definition' => $cells['definition'],
                'aliases' => self::names($cells['keywords'] ?? ''),
                'categories' => self::names($cells['categories'] ?? ''),
                'is_linked' => $yes('linked', $activity->glossary->auto_links),
                'is_case_sensitive' => $yes('case sensitive', false),
                'is_whole_word' => $yes('whole words', true),
            ];
            $check = Validator::make($values, [
                'concept' => ['required', 'string', 'max:200'],
                'definition' => ['required', 'string', 'max:50000'],
                'aliases' => ['array', 'max:20'],
                'aliases.*' => ['string', 'max:200'],
                'categories.*' => ['string', 'max:100'],
            ], attributes: ['aliases' => __('keywords'), 'aliases.*' => __('keyword'), 'categories.*' => __('category')]);

            if ($check->fails()) {
                $problems[] = __('Row :row: :problem', ['row' => $line, 'problem' => $check->errors()->first()]);
            } else {
                $valid[] = $values;
            }
        }

        if ($problems) {
            self::fail([...array_slice($problems, 0, 10), ...(count($problems) > 10 ? [__('And :count more rows.', ['count' => count($problems) - 10])] : [])]);
        }

        return DB::transaction(function () use ($activity, $by, $valid) {
            $glossary = $activity->glossary;
            $categories = $glossary->categories()->pluck('id', 'name')->mapWithKeys(fn (int $id, string $name) => [Str::lower($name) => $id])->all();
            $added = 0;

            foreach ($valid as $values) {
                if (! $glossary->allows_duplicates && Entries::exists($activity, $values['concept'], null)) {
                    continue;
                }

                foreach ($values['categories'] as $i => $name) {
                    $values['categories'][$i] = $categories[Str::lower($name)] ??= $glossary->categories()->create(['name' => $name])->id;
                }

                Entries::save($activity, $by, null, $values);
                $added++;
            }

            return ['added' => $added, 'skipped' => count($valid) - $added];
        });
    }

    /** @return list<string> */
    private static function names(string $cell): array
    {
        return collect(explode('|', $cell))->map(fn (string $name) => Str::squish($name))->filter(fn (string $name) => $name !== '')
            ->unique(fn (string $name) => Str::lower($name))->values()->all();
    }

    /** @param  list<string>  $problems */
    private static function fail(array $problems): never
    {
        throw ValidationException::withMessages(['csv' => $problems]);
    }
}
