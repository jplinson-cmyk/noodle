<?php

namespace Tests\Feature\QuizAuthoring;

use App\Enums\AttemptStatus;
use App\Grades\GradeBook;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Reports\MarkAnswer;

class AttemptGraderTest extends QuizAuthoringTestCase
{
    public function test_it_marks_every_answer_and_records_the_scaled_score(): void
    {
        $choice = $this->question(mark: 3);
        $number = $this->question('numeric');
        GradeBook::itemFor($this->quiz)->forceFill(['max_points' => 10])->save();

        $attempt = $this->attempt([$choice->id => ['selected' => ['a1']], $number->id => ['text' => '9']]);
        AttemptGrader::grade($attempt);

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertSame(['3.00000', '0.00000'], $attempt->answers()->pluck('points')->all());
        $this->assertSame('7.50', $this->gradeOf($this->student)->points);
        $this->assertNull($this->gradeOf($this->student)->graded_by);
    }

    public function test_a_third_of_a_mark_is_rounded_only_when_the_grade_is_recorded(): void
    {
        $attempt = $this->attempt([
            $this->question('matching', ['answer_key' => ['pairs' => ['s1' => 'o1', 's2' => 'o2', 's3' => 'o3']]])->id => ['pairs' => ['s1' => 'o1', 's2' => 'o2', 's3' => 'o1']],
            $this->question()->id => ['selected' => ['a1']],
            $this->question()->id => ['selected' => ['a1']],
        ]);
        AttemptGrader::grade($attempt);

        $this->assertSame('0.66667', $attempt->answers()->first()->points);
        $this->assertSame('88.89', $this->gradeOf($this->student)->points); // 2.66667 of 3, not 2.67 of 3 = 89.00

        // The mark box shows 0.67. Saving only a comment does not make that the mark.
        $answer = $attempt->answers()->first();
        app(MarkAnswer::class)($answer, MarkAnswer::shown($answer->points), 'Look at the third pair.', $this->teacher);
        $this->assertSame(['0.66667', null], [$answer->refresh()->points, $answer->marked_by]);
    }

    public function test_an_essay_waits_for_a_person_and_records_nothing(): void
    {
        $attempt = $this->attempt([
            $this->question()->id => ['selected' => ['a1']],
            $this->question('essay')->id => ['text' => 'The tilt of the axis.'],
        ]);
        AttemptGrader::grade($attempt);

        $this->assertSame(AttemptStatus::Submitted, $attempt->fresh()->status);
        $this->assertNull($this->gradeOf($this->student)?->points);
    }

    public function test_an_unanswered_essay_scores_zero_without_a_person(): void
    {
        $attempt = $this->attempt([$this->question('essay')->id => null]);
        AttemptGrader::grade($attempt);

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertSame('0.00', $this->gradeOf($this->student)->points);
    }

    public function test_the_highest_or_the_latest_attempt_counts(): void
    {
        $question = $this->question();
        $this->quiz->quiz->update(['max_attempts' => null]);

        AttemptGrader::grade($this->attempt([$question->id => ['selected' => ['a1']]]));
        AttemptGrader::grade($this->attempt([$question->id => ['selected' => ['a2']]]));
        $this->assertSame('100.00', $this->gradeOf($this->student)->points);

        $this->quiz->quiz->update(['grading_method' => 'latest']);
        AttemptGrader::recordAllScores($this->quiz->fresh());
        $this->assertSame('0.00', $this->gradeOf($this->student)->points);
    }

    public function test_a_later_attempt_that_waits_for_marking_does_not_remove_the_score(): void
    {
        $essay = $this->question('essay');
        $this->quiz->quiz->update(['grading_method' => 'latest']);

        $first = $this->attempt([$essay->id => ['text' => 'One']]);
        $first->answers()->first()->update(['points' => 1, 'marked_by' => $this->teacher->id]);
        AttemptGrader::grade($first);
        AttemptGrader::grade($this->attempt([$essay->id => ['text' => 'Two']]));

        $this->assertSame('100.00', $this->gradeOf($this->student)->points);
    }

    public function test_grading_again_keeps_marks_given_by_a_person(): void
    {
        $attempt = $this->attempt([$this->question()->id => ['selected' => ['a2']]]);
        $attempt->answers()->first()->update(['points' => 0.5, 'marked_by' => $this->teacher->id]);

        AttemptGrader::grade($attempt);

        $this->assertSame('0.50000', $attempt->answers()->first()->points);
        $this->assertSame('50.00', $this->gradeOf($this->student)->points);
    }

    public function test_a_score_never_replaces_a_mark_typed_in_the_gradebook(): void
    {
        GradeBook::record(GradeBook::itemFor($this->quiz), $this->student, 42, null, $this->teacher);

        AttemptGrader::grade($this->attempt([$this->question()->id => ['selected' => ['a1']]]));

        $this->assertSame('42.00', $this->gradeOf($this->student)->points);
    }

    public function test_it_marks_from_the_snapshot_after_the_question_is_edited_and_deleted(): void
    {
        $question = $this->question();
        $attempt = $this->attempt([$question->id => ['selected' => ['a1']]]);
        $question->latestVersion->update(['answer_key' => ['correct' => ['a2']], 'default_mark' => 9]);
        $this->quiz->slots()->update(['mark' => 9]);
        $question->delete();

        AttemptGrader::grade($attempt);

        $this->assertSame('1.00000', $attempt->answers()->first()->points);
    }
}
