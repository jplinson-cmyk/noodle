<?php

namespace App\Assignments;

use App\Grades\GradeBook;
use App\Models\Activity;
use App\People\Download;
use App\Support\Csv;
use App\Support\LocalTime;
use App\Support\Text;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** The offline grading worksheet: a CSV file with one line for each student, filled in elsewhere and brought back. */
final class Worksheet
{
    /** The first and last columns find the row again. Their names stay the same in every language. */
    private const COLUMNS = ['Identifier', 'Name', 'Status', 'Received', 'Maximum grade', 'Grade', 'Feedback comments', 'Check (do not change)'];

    /** @param  Collection<string, Row>  $rows */
    public static function download(Activity $activity, Collection $rows): StreamedResponse
    {
        $max = (float) GradeBook::itemFor($activity)->max_points;

        return Download::table('csv', $activity->title.' grading', self::COLUMNS, $rows->map(fn (Row $row) => [
            $row->key,
            $row->name,
            match ($row->status()) {
                'returned' => __('Returned'),
                'to_mark' => __('Submitted for grading'),
                'marked' => __('Graded'),
                'draft' => __('Draft (not submitted)'),
                default => __('Not submitted'),
            },
            LocalTime::display($row->sent?->submitted_at),
            $max,
            $row->points(),
            $row->feedback(),
            $row->fingerprint(),
        ])->values());
    }

    /** @return array<string, array{points: string, feedback: string, print: string}> for QuickGrading, by row key */
    public static function read(UploadedFile $file): array
    {
        $in = fopen($file->getRealPath(), 'r');
        $head = array_map(fn ($cell) => trim((string) $cell, "\xEF\xBB\xBF \"'"), fgetcsv($in, null, ',', '"', '') ?: []);
        $at = array_flip($head);

        if (array_diff(['Identifier', 'Grade', 'Feedback comments', 'Check (do not change)'], $head)) {
            fclose($in);

            throw ValidationException::withMessages(['worksheet' => __('This is not a grading worksheet. Download one here, fill it in and save it as CSV with commas.')]);
        }

        $typed = [];

        while (($cells = fgetcsv($in, null, ',', '"', '')) !== false && count($typed) < 10000) {
            $cell = fn (string $column) => Text::clean(trim((string) ($cells[$at[$column]] ?? '')));

            if ($cell('Identifier') !== '') {
                $typed[$cell('Identifier')] = [
                    'points' => $cell('Grade'),
                    // The download puts a quote in front of text that a spreadsheet would run as a formula.
                    'feedback' => Csv::plain($cell('Feedback comments')),
                    'print' => $cell('Check (do not change)'),
                ];
            }
        }

        fclose($in);

        return $typed;
    }
}
