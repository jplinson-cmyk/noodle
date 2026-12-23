<?php

namespace App\Courses;

use App\Models\Course;
use Illuminate\Contracts\Queue\ShouldBeUniqueUntilProcessing;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

/** Works out again who has finished a course. Many changes at once, such as to grade items, wait as one job. */
class CheckCompletion implements ShouldBeUniqueUntilProcessing, ShouldQueue
{
    use Queueable;

    public int $timeout = 600;

    /** Seconds after which a job that got lost no longer holds back a new one. */
    public int $uniqueFor = 600;

    public bool $deleteWhenMissingModels = true;

    public function __construct(public Course $course)
    {
        $this->afterCommit();
    }

    public function uniqueId(): string
    {
        return (string) $this->course->id;
    }

    public function handle(): void
    {
        CourseCompletion::evaluateAll($this->course);
    }
}
