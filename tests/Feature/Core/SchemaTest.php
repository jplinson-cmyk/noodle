<?php

namespace Tests\Feature\Core;

use App\Models;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class SchemaTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{class-string<Model>}> */
    public static function models(): array
    {
        return array_map(fn (string $model) => [$model], [
            'user' => Models\User::class,
            'category' => Models\Category::class,
            'course' => Models\Course::class,
            'enrolment' => Models\Enrolment::class,
            'section' => Models\Section::class,
            'activity' => Models\Activity::class,
            'page' => Models\Page::class,
            'link' => Models\Link::class,
            'assignment' => Models\Assignment::class,
            'quiz' => Models\Quiz::class,
            'forum' => Models\Forum::class,
            'submission' => Models\Submission::class,
            'question_category' => Models\QuestionCategory::class,
            'question' => Models\Question::class,
            'question_version' => Models\QuestionVersion::class,
            'quiz_section' => Models\QuizSection::class,
            'quiz_slot' => Models\QuizSlot::class,
            'quiz_override' => Models\QuizOverride::class,
            'quiz_feedback_band' => Models\QuizFeedbackBand::class,
            'quiz_attempt' => Models\QuizAttempt::class,
            'quiz_answer' => Models\QuizAnswer::class,
            'discussion' => Models\Discussion::class,
            'post' => Models\Post::class,
            'grade_item' => Models\GradeItem::class,
            'grade' => Models\Grade::class,
            'activity_completion' => Models\ActivityCompletion::class,
            'file' => Models\File::class,
            'audit_event' => Models\AuditEvent::class,
        ]);
    }

    /** @param  class-string<Model>  $model */
    #[DataProvider('models')]
    public function test_every_factory_saves_a_row_that_can_be_read_back(string $model): void
    {
        $this->assertTrue($model::factory()->create()->fresh()->exists);
    }
}
