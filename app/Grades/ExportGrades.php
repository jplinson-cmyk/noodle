<?php

namespace App\Grades;

use App\Audit\Audit;
use App\Models\Course;
use App\Models\GradeItem;
use App\Support\Csv;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The grades of every active student as a text file for a spreadsheet.
 * Options in the address, all optional: items (ids), display, decimals, feedback, group and separator.
 */
class ExportGrades
{
    public const SEPARATORS = ['comma' => ',', 'semicolon' => ';', 'tab' => "\t"];

    public function __invoke(Request $request, Course $course): StreamedResponse
    {
        Gate::authorize('viewGradebook', $course);

        $options = $request->validate([
            'items' => ['array'],
            'items.*' => ['integer'],
            'display' => ['nullable', Rule::in(array_keys(Scales::displays()))],
            'decimals' => ['nullable', 'integer', 'between:0,5'],
            'feedback' => ['nullable', 'boolean'],
            'group' => ['nullable', 'integer'],
            'separator' => ['nullable', Rule::in(array_keys(self::SEPARATORS))],
        ]);

        $viewer = $request->user();
        $all = GradeBook::items([$course->id])->get();
        $tree = new GradeTree($course->loadMissing('gradeCategories'), $all);
        $items = isset($options['items']) ? $all->whereIn('id', $options['items'])->values() : $all;
        $items->each(fn (GradeItem $item) => $item->setRelation('course', $course)->forceFill(['decimals' => $options['decimals'] ?? $item->decimals]));
        $feedback = (bool) ($options['feedback'] ?? false);
        $display = $options['display'] ?? 'real';
        $students = GradeBook::studentsFor($course, $viewer, isset($options['group']) ? (int) $options['group'] : null);
        $separator = $options['separator'] ?? 'comma';
        Audit::log('grades.downloaded', $course, $course);

        return response()->streamDownload(function () use ($viewer, $all, $items, $tree, $students, $feedback, $display, $separator) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.
            $line = fn (array $cells) => $this->line($out, $cells, self::SEPARATORS[$separator]);

            $line([
                __('Name'),
                __('Email'),
                ...$items->flatMap(fn (GradeItem $item) => [
                    $item->displayTitle().' ('.(float) $item->max_points.')',
                    ...($feedback ? [__(':item feedback', ['item' => $item->displayTitle()])] : []),
                ]),
                __('Total %'),
                __('Share marked %'),
            ]);

            $students->chunk(200, function ($people) use ($line, $viewer, $all, $items, $tree, $feedback, $display) {
                $grades = GradeBook::gradesFor($all, $people->modelKeys(), $viewer);

                foreach ($people as $student) {
                    $own = $grades->get($student->id, collect());
                    $total = $tree->totals($own);

                    $line([
                        $student->name,
                        $student->email,
                        ...$items->flatMap(function (GradeItem $item) use ($own, $feedback, $display) {
                            $grade = $own->get($item->id);

                            return [
                                $grade?->points === null ? '' : Scales::format($item, (float) $grade->points, $display),
                                ...($feedback ? [$grade?->feedback] : []),
                            ];
                        }),
                        $total['percent'] === null ? null : number_format(round($total['percent'], 2), 2, '.', ''),
                        number_format(round($total['marked_share'], 2), 2, '.', ''),
                    ]);
                }
            });

            fclose($out);
        }, Str::slug($course->code).'-grades.'.($separator === 'tab' ? 'txt' : 'csv'), ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * A quote in front stops a spreadsheet from running a name or title as a formula.
     *
     * @param  resource  $out
     * @param  list<?string>  $cells
     */
    private function line($out, array $cells, string $separator): void
    {
        fputcsv($out, array_map(
            fn (?string $cell) => Csv::cell((string) $cell, $separator),
            $cells,
        ), $separator, '"', '');
    }
}
