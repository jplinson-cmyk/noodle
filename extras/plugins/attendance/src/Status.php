<?php

namespace Addons\Attendance;

/** What a student can be marked as in one session. */
enum Status: string
{
    case Present = 'present';
    case Late = 'late';
    case Excused = 'excused';
    case Absent = 'absent';

    public function label(): string
    {
        return match ($this) {
            self::Present => __('Present'),
            self::Late => __('Late'),
            self::Excused => __('Excused'),
            self::Absent => __('Absent'),
        };
    }

    /** Flux icon name. */
    public function icon(): string
    {
        return match ($this) {
            self::Present => 'check',
            self::Late => 'clock',
            self::Excused => 'minus-circle',
            self::Absent => 'x-mark',
        };
    }

    /** The tone of x-badge. */
    public function tone(): string
    {
        return match ($this) {
            self::Present => 'success',
            self::Late => 'warning',
            self::Excused => 'info',
            self::Absent => 'danger',
        };
    }
}
