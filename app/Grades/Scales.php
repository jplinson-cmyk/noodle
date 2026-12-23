<?php

namespace App\Grades;

use App\Models\Course;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\GradeLetter;
use App\Settings\Settings;
use Illuminate\Support\Collection;

/** How a grade is shown: as points, percentage, letter, or a word from a scale. */
final class Scales
{
    /** Used until an admin or a teacher sets other letters. */
    public const LETTERS = [
        'A' => 93, 'A-' => 90, 'B+' => 87, 'B' => 83, 'B-' => 80, 'C+' => 77,
        'C' => 73, 'C-' => 70, 'D+' => 67, 'D' => 60, 'F' => 0,
    ];

    /** @return array<string, string> */
    public static function displays(): array
    {
        return [
            'real' => __('Points'),
            'percent' => __('Percentage'),
            'letter' => __('Letter'),
            'real_percent' => __('Points (percentage)'),
            'real_letter' => __('Points (letter)'),
            'percent_real' => __('Percentage (points)'),
            'percent_letter' => __('Percentage (letter)'),
            'letter_real' => __('Letter (points)'),
            'letter_percent' => __('Letter (percentage)'),
        ];
    }

    public static function format(GradeItem $item, ?float $points, ?string $display = null): string
    {
        if ($points === null) {
            return '–';
        }

        return self::show($item->course, $item, $points, (float) $item->min_points, (float) $item->max_points, $display,
            $item->type === 'scale' ? $item->scale?->words[(int) $points - 1] ?? null : null);
    }

    /** @param  ?array{points: ?float, min: float, max: float}  $total  from GradeTree::totals() */
    public static function total(Course $course, GradeCategory $category, ?array $total, ?string $display = null): string
    {
        return ($total['points'] ?? null) === null ? '–' : self::show($course, $category, $total['points'], $total['min'], $total['max'], $display);
    }

    /**
     * The course's own letters, else the site's, else the built-in ones. Highest first.
     *
     * @return Collection<int, GradeLetter>
     */
    public static function letters(Course $course): Collection
    {
        if ($course->gradeLetters->isEmpty()) {
            $course->setRelation('gradeLetters', self::siteLetters()); // Kept on the course, so a table asks once.
        }

        return $course->gradeLetters;
    }

    /** @return Collection<int, GradeLetter> */
    public static function siteLetters(): Collection
    {
        $site = GradeLetter::whereNull('course_id')->orderByDesc('lower_percent')->get();

        return $site->isNotEmpty() ? $site : collect(self::LETTERS)
            ->map(fn (int $from, string $letter) => new GradeLetter(['letter' => $letter, 'lower_percent' => $from]))->values();
    }

    public static function letter(Course $course, float $percent): string
    {
        return self::letters($course)->first(fn (GradeLetter $letter) => round($percent, 2) >= (float) $letter->lower_percent)->letter ?? '–';
    }

    private static function show(Course $course, GradeItem|GradeCategory $settings, float $points, float $min, float $max, ?string $display, ?string $word = null): string
    {
        $defaults = $course->gradeCategories->firstWhere('parent_id', null);
        $decimals = $settings->decimals ?? $defaults->decimals ?? (int) Settings::get('grades_decimal_places');
        $percent = 100 * ($points - $min) / ($max - $min);

        $parts = array_map(fn (string $part) => match ($part) {
            'percent' => number_format(round($percent, $decimals), $decimals).'%',
            'letter' => self::letter($course, $percent),
            default => $word ?? number_format(round($points, $decimals), $decimals, '.', ''),
        }, explode('_', $display ?? $settings->display ?? $defaults->display ?? (Settings::get('grades_show_percent') ? 'real_percent' : 'real')));

        return $parts[0].(isset($parts[1]) ? " ($parts[1])" : '');
    }
}
