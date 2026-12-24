<?php

namespace Addons\Attendance;

use Addons\Attendance\Models\Mark;
use Addons\Attendance\Models\Sheet;
use App\Activities\ActivityType;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Modules\Activities\GradeColumn;
use Illuminate\Support\Arr;
use Illuminate\Validation\ValidationException;

class AttendanceType extends ActivityType
{
    public function key(): string
    {
        return 'attendance';
    }

    public function label(): string
    {
        return __('Attendance');
    }

    public function description(): string
    {
        return __('A register of who was there. Students can also mark themselves with a code.');
    }

    public function icon(): string
    {
        return 'clipboard-document-check';
    }

    public function defaults(): array
    {
        return ['points_present' => '2', 'points_late' => '1', 'points_absent' => '0', 'graded' => false, 'pass_points' => ''];
    }

    public function rules(): array
    {
        return [
            'points_present' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999'],
            'points_late' => ['required', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.points_present'],
            'points_absent' => ['required', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.points_present'],
            'graded' => ['required', 'boolean'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'between:0,100'],
        ];
    }

    public function settingsView(): string
    {
        return 'attendance::settings';
    }

    public function load(Activity $a): array
    {
        $sheet = Sheet::of($a);
        $pass = GradeColumn::find($a)?->pass_points;

        return [
            ...array_map(fn (string $points) => (string) (float) $points, $sheet->only('points_present', 'points_late', 'points_absent')),
            'graded' => $sheet->graded,
            'pass_points' => $pass === null ? '' : (string) (float) $pass,
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $sheet = Sheet::updateOrCreate(['activity_id' => $a->id], Arr::only($settings, ['points_present', 'points_late', 'points_absent', 'graded']));

        if (! $sheet->graded) {
            GradeColumn::close($a, __('Without a grade nobody can receive one. Switch the grade on, or choose another completion rule.'));

            return;
        }

        try {
            $item = GradeBook::updateItem(GradeColumn::open($a), ['pass_points' => filled($settings['pass_points']) ? $settings['pass_points'] : null]);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(Arr::prependKeysWith($e->errors(), 'settings.'));
        }

        $a->setRelation('gradeItem', $item);
        Attendance::grade($a);
    }

    public function component(): string
    {
        return 'attendance::view';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'passed'];
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Report'), 'url' => route('attendance.report', $a)]];
    }

    public function reset(Activity $a): void
    {
        Attendance::clear($a);
    }

    public function submitters(Activity $a): array
    {
        return Mark::whereRelation('session', 'activity_id', $a->id)->distinct()->pluck('user_id')->all();
    }
}
