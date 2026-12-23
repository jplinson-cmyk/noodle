<?php

namespace App\Assignments;

use App\Enums\HasLabel;

/** The marking workflow, in order. A student sees nothing before Released. */
enum WorkflowState: string
{
    use HasLabel;

    case NotMarked = 'not_marked';
    case InMarking = 'in_marking';
    case MarkingCompleted = 'marking_completed';
    case InReview = 'in_review';
    case ReadyForRelease = 'ready_for_release';
    case Released = 'released';

    /**
     * Assistants mark; reviewing and releasing belong to people who may release marks.
     *
     * @return list<self>
     */
    public static function choices(bool $mayRelease): array
    {
        return $mayRelease ? self::cases() : [self::NotMarked, self::InMarking, self::MarkingCompleted];
    }
}
