<?php

namespace App\Grades;

use App\Groups\Groups;
use App\Models\Course;
use App\Models\GradeItem;
use App\Models\User;
use App\Support\Csv;
use App\Support\Text;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** Grades from a CSV file. One row for each student, found by email address. */
final class ImportGrades
{
    /** shortcut: the import runs inside the request, so queue it before raising this. */
    public const MOST_ROWS = 1000;

    /** @return array{list<string>, array<int, list<string>>} the column names, and the rows by row number */
    public static function read(string $path): array
    {
        $text = Text::ofFile(file_get_contents($path));
        $first = strtok($text, "\r\n") ?: '';
        $separator = collect([',', ';', "\t"])->sortByDesc(fn (string $sign) => substr_count($first, $sign))->first();

        $file = fopen('php://temp', 'r+');
        fwrite($file, $text);
        rewind($file);
        $rows = [];

        for ($number = 1; ($row = fgetcsv($file, null, $separator, '"', '')) !== false; $number++) {
            if (trim(implode('', $row)) !== '') {
                // The quote that the export puts in front of a possible formula goes away again.
                $rows[$number] = array_map(fn (?string $cell) => trim(Csv::plain((string) $cell, $separator)), $row);
            }

            if (count($rows) > self::MOST_ROWS + 1) {
                self::fail([__('Import at most :number rows at a time.', ['number' => self::MOST_ROWS])]);
            }
        }

        fclose($file);

        if (count($rows) < 2) {
            self::fail([__('The file needs column names in the first row and at least one student under them.')]);
        }

        return [reset($rows), array_slice($rows, 1, preserve_keys: true)];
    }

    /**
     * What each column most likely holds, by its name. It understands the names in our own export.
     *
     * @param  list<string>  $head
     * @param  iterable<GradeItem>  $items
     * @return list<string> "email", "item-1", "feedback-1" or empty
     */
    public static function guess(array $head, iterable $items): array
    {
        $names = ['email' => 'email', 'email address' => 'email', 'e-mail' => 'email'];

        foreach ($items as $item) {
            $title = Str::lower($item->displayTitle());
            $names += [$title => 'item-'.$item->id, $title.' feedback' => 'feedback-'.$item->id, $title.' ('.(float) $item->max_points.')' => 'item-'.$item->id];
        }

        return array_map(fn (string $name) => $names[Str::lower($name)] ?? '', $head);
    }

    /**
     * Saves the grades. If any row has a problem, nothing is saved. Empty cells and locked grades stay as they are.
     *
     * @param  array<int, list<string>>  $rows
     * @param  array<int, string>  $map  what each column holds, as guess() returns it, or "new" for a new grade item
     * @param  list<string>  $head  the column names, which become the names of new grade items
     * @param  bool  $replace  also change grades that were typed in the gradebook over the activity's own
     * @return array{saved: int, locked: int, overridden: int}
     */
    public static function run(Course $course, User $by, array $rows, array $map, array $head = [], bool $replace = false): array
    {
        return DB::transaction(fn () => self::import($course, $by, $rows, $map, $head, $replace));
    }

    /**
     * Inside a transaction, so a problem in a row also takes back the new grade items.
     *
     * @param  array<int, list<string>>  $rows
     * @param  array<int, string>  $map
     * @param  list<string>  $head
     * @return array{saved: int, locked: int, overridden: int}
     */
    private static function import(Course $course, User $by, array $rows, array $map, array $head, bool $replace): array
    {
        $email = array_search('email', $map, true);
        $columns = array_filter($map, fn (string $use) => $use !== '' && $use !== 'email');

        foreach ($email === false ? [] : array_keys($columns, 'new', true) as $column) {
            $columns[$column] = 'item-'.self::newItem($course, $head[$column] ?? '', $column + 1)->id;
        }

        if ($email === false || $columns === []) {
            self::fail([__('Choose the column with the email address and at least one column with grades or feedback.')]);
        }

        if (count($columns) !== count(array_unique($columns)) || count(array_keys($map, 'email', true)) > 1) {
            self::fail([__('Two columns are used for the same thing. Choose each one once.')]);
        }

        GradeBook::hold(array_map(fn (string $use) => (int) (explode('-', $use)[1] ?? 0), array_values($columns)));
        $items = GradeBook::items([$course->id])->get()->keyBy('id');
        $students = GradeBook::studentsFor($course, $by)->get()->keyBy(fn (User $student) => Str::lower($student->email));
        $grades = GradeBook::gradesFor($items, $students->pluck('id')->all(), $by);
        $changes = $problems = $seen = [];
        $locked = $overridden = 0;

        foreach ($rows as $line => $row) {
            $address = Str::lower($row[$email] ?? '');
            $student = $students->get($address);

            $problem = match (true) {
                $student === null => __('no active student of this course has the email address ":email"', ['email' => $address]),
                isset($seen[$address]) => __('this student is in the file twice'),
                $student->is($by) => __('you cannot mark your own work'),
                default => null,
            };
            $seen[$address] = true;
            $cells = [];

            foreach ($problem === null ? $columns : [] as $column => $use) {
                $value = $row[$column] ?? '';
                [$kind, $id] = explode('-', $use.'-');
                $item = $items->get((int) $id) ?? abort(404);

                if ($kind === 'feedback') {
                    $cells[$item->id]['feedback'] = Str::limit($value, 20000, '');
                } elseif (! in_array($value, ['', '-', '–'], true)) {
                    $points = self::points($item, $value);
                    $cells[$item->id]['points'] = $points;
                    $problem ??= $points === null ? __('":value" is not a grade for :item', ['value' => $value, 'item' => $item->displayTitle()]) : null;
                }
            }

            if ($problem !== null) {
                $problems[] = __('Row :row: :problem.', ['row' => $line, 'problem' => $problem]);

                continue;
            }

            foreach ($cells as $id => $cell) {
                $item = $items[$id];
                $grade = $grades->get($student->id)?->get($id);
                $points = $cell['points'] ?? ($grade?->points === null ? null : (float) $grade->points);
                $feedback = ($cell['feedback'] ?? '') === '' ? null : $cell['feedback'];

                if ($points === ($grade?->points === null ? null : (float) $grade->points) && ($feedback === null || $feedback === $grade?->feedback)) {
                    continue;
                }

                if ($item->isLocked() || $grade?->locked) {
                    $locked++;
                } elseif ($grade?->overridden && ! $replace && $points !== (float) $grade->points) {
                    $overridden++;
                } else {
                    $changes[] = [$item, $student, $points, $feedback];
                }
            }
        }

        if ($problems) {
            self::fail([...array_slice($problems, 0, 10), ...(count($problems) > 10 ? [__('And :count more rows.', ['count' => count($problems) - 10])] : [])]);
        }

        foreach ($changes as [$item, $student, $points, $feedback]) {
            abort_unless($item->activity === null || Groups::reaches($by, $student, $item->activity), 404);
            GradeBook::record($item, $student, $points, $feedback, $by, 'import');
        }

        return ['saved' => count($changes), 'locked' => $locked, 'overridden' => $overridden];
    }

    /** "Oral test (20)" becomes the item "Oral test" with a maximum of 20. Without a number the maximum is 100. */
    private static function newItem(Course $course, string $name, int $number): GradeItem
    {
        preg_match('/^(.*?)(?:\s*\((\d{1,5}(?:\.\d{1,2})?)\))?$/su', $name, $parts);

        return GradeBook::addManualItem($course, [
            'title' => Str::limit($parts[1] ?? '', 200, '') ?: __('Column :number', ['number' => $number]),
            'max_points' => (float) ($parts[2] ?? 0) ?: 100,
        ]);
    }

    /** A number, with a dot or a comma, or a word of the item's scale. Null when it is neither. */
    private static function points(GradeItem $item, string $value): ?float
    {
        if ($item->type === 'scale') {
            $place = array_search(Str::lower($value), array_map(Str::lower(...), $item->scale->words), true);

            return $place === false ? null : (float) $place + 1;
        }

        $number = preg_match('/^\d+(?:[.,]\d+)?$/', $value) ? round((float) str_replace(',', '.', $value), 2) : null;

        return $item->takesPoints() && $number !== null && $number <= (float) $item->max_points ? $number : null;
    }

    /** @param  list<string>  $problems */
    private static function fail(array $problems): never
    {
        throw ValidationException::withMessages(['file' => $problems]);
    }
}
