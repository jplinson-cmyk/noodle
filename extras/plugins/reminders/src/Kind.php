<?php

namespace Addons\Reminders;

/** What a reminder is about. A backup file with any other word in this column is refused. */
enum Kind: string
{
    case Away = 'away';
    case Never = 'never';
    case Unfinished = 'unfinished';

    /** Finishes the sentence "Write to students who". */
    public function label(): string
    {
        return match ($this) {
            self::Away => __('stay away for a while'),
            self::Never => __('never opened the course'),
            self::Unfinished => __('have work due soon'),
        };
    }

    /** The name of the field with the number of days. */
    public function days(): string
    {
        return match ($this) {
            self::Away => __('Days without a visit'),
            self::Never => __('Days since the student could first open the course'),
            self::Unfinished => __('Days before the due date'),
        };
    }

    /** What a teacher starts with. */
    public function subject(): string
    {
        return match ($this) {
            self::Away => __('We miss you in {course}'),
            self::Never => __('{course} is waiting for you'),
            self::Unfinished => __('{activity} is due soon'),
        };
    }

    public function body(): string
    {
        return match ($this) {
            self::Away => __("Hello {name},\n\nYou have not been in {course} for a while. Come and see what is new. If something holds you back, tell your teacher."),
            self::Never => __("Hello {name},\n\nYou have not opened {course} yet. Have a first look today: it only takes a few minutes. If you cannot get in, tell your teacher."),
            self::Unfinished => __("Hello {name},\n\n{activity} in {course} is due soon, and you have not finished it yet. There is still time. If you need help, ask your teacher."),
        };
    }
}
