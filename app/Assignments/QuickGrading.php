<?php

namespace App\Assignments;

use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;

/** Saves marks typed into the submissions table or a grading worksheet. One bad row does not stop the others. */
final class QuickGrading
{
    /**
     * @param  Collection<string, Row>  $rows  fresh from the Roster of this marker
     * @param  array<string, array{points?: ?string, feedback?: ?string, print?: ?string}>  $typed  by row key; print is Row::fingerprint() from when the row was read
     * @return array{saved: int, errors: array<string, string>} errors by row key
     */
    public static function save(Activity $activity, User $marker, Collection $rows, array $typed): array
    {
        $item = GradeBook::itemFor($activity);
        $mayRelease = $marker->can('update', $activity);
        $comments = $activity->assignment->feedback_comments;
        $saved = 0;
        $errors = [];

        foreach ($typed as $key => $cells) {
            $row = $rows->get($key);
            $points = trim((string) ($cells['points'] ?? ''));
            $points = $item->takesPoints() && $points !== '' ? $points : null;
            $feedback = trim((string) ($cells['feedback'] ?? ''));

            if ($row === null) {
                $errors[$key] = __('This student is not in your list.');

                continue;
            }

            $sameNote = ! $comments || self::plain($feedback) === self::plain($row->feedback());

            if ($sameNote && ($points === null ? $row->points() === null : is_numeric($points) && (float) $points === $row->points())) {
                continue;
            }

            $work = $row->work()?->setRelation('user', $row->student) ?? Submissions::blank($activity, $row->student);
            $errors[$key] = match (true) {
                ($cells['print'] ?? null) !== $row->fingerprint() => __('Somebody else changed this grade meanwhile. Check it and try again.'),
                Gate::forUser($marker)->denies('mark', $work) => __('You cannot mark this student.'),
                $row->isFrozen($item, $mayRelease) => __('This grade is locked, released or changed in the gradebook.'),
                $points !== null && ! preg_match('/^\d{1,8}(\.\d{1,2})?$/', $points) => __('Enter a number with up to 2 decimals.'),
                mb_strlen($feedback) > 50000 => __('This feedback is too long.'),
                default => null,
            };

            if ($errors[$key] === null) {
                try {
                    $work = $row->work() ?? Submissions::currentOrNew($activity, $row->student);
                    Submissions::mark(
                        $work, $marker, $points === null ? null : (float) $points, $comments ? $feedback : null,
                        only: $work->group_id && $work->markIsFree() ? $row->student : null,
                    );
                    $saved++;
                } catch (ValidationException $e) {
                    $errors[$key] = $e->validator->errors()->first();
                }
            }
        }

        return ['saved' => $saved, 'errors' => array_filter($errors)];
    }

    /** Browsers and spreadsheets change line endings, which is not an edit. */
    private static function plain(string $text): string
    {
        return trim(str_replace("\r\n", "\n", $text));
    }
}
