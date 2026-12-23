<?php

namespace Tests\Feature\Integration;

use App\Assignments\Submissions;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use Tests\Feature\Assignments\AssignmentTestCase;

class GradebookMarkClosesSubmissionTest extends AssignmentTestCase
{
    public function test_a_gradebook_mark_takes_only_that_students_work_off_the_needs_marking_list(): void
    {
        $marked = $this->sent();
        $waiting = $this->sent($this->classmate);

        GradeBook::record($this->activity->gradeItem, $this->student, 60, null, $this->teacher);

        $this->assertSame(SubmissionStatus::Marked, $marked->fresh()->status);
        $this->assertSame([$waiting->id], Submissions::toMark($this->activity)->pluck('id')->all());
    }

    public function test_clearing_a_mark_does_not_close_the_work(): void
    {
        $sent = $this->sent();

        GradeBook::record($this->activity->gradeItem, $this->student, null, 'Please see me.', $this->teacher);

        $this->assertSame(SubmissionStatus::Submitted, $sent->fresh()->status);
    }

    public function test_giving_the_same_mark_to_a_newer_version_still_closes_it(): void
    {
        $first = $this->sent();
        GradeBook::record($this->activity->gradeItem, $this->student, 60, null, $this->teacher);
        $second = $this->sent(null, ['number' => $first->number + 1]);

        GradeBook::record($this->activity->gradeItem, $this->student, 60, null, $this->teacher);

        $this->assertSame(SubmissionStatus::Marked, $second->fresh()->status);
    }
}
