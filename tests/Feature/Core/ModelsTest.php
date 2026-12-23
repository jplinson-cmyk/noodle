<?php

namespace Tests\Feature\Core;

use App\Enums\Availability;
use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\File;
use App\Models\GradeItem;
use App\Models\Post;
use App\Models\QuestionVersion;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Database\ClassMorphViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ModelsTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array<int, mixed>> */
    public static function people(): array
    {
        // who, admin, managesSite, canTeach, canMark, learnsIn
        return [
            'admin' => ['admin', null, true, true, true, true, false],
            'manager' => ['manager', null, false, true, true, true, false],
            'manager who also learns' => ['manager', 'student', false, true, true, true, true],
            'teacher' => ['member', 'teacher', false, false, true, true, false],
            'assistant' => ['member', 'assistant', false, false, false, true, false],
            'student' => ['member', 'student', false, false, false, false, true],
            'other' => ['member', null, false, false, false, false, false],
        ];
    }

    #[DataProvider('people')]
    public function test_role_helpers(string $site, ?string $role, bool $admin, bool $manages, bool $teaches, bool $marks, bool $learns): void
    {
        $course = Course::factory()->create();
        $user = User::factory()->create(['site_role' => $site]);
        Enrolment::factory()->for($user)->teacher()->create(); // another course, which must not count here

        if ($role) {
            Enrolment::factory()->for($user)->for($course)->create(['role' => $role]);
        }

        $this->assertSame($role, $user->roleIn($course)?->value);
        $this->assertSame(
            [$admin, $manages, $teaches, $marks, $learns],
            [$user->isAdmin(), $user->managesSite(), $user->canTeach($course), $user->canMark($course), $user->learnsIn($course)],
        );
    }

    public function test_an_ended_enrolment_gives_no_role(): void
    {
        $enrolment = Enrolment::factory()->teacher()->ended()->create();

        $this->assertNull($enrolment->user->roleIn($enrolment->course));
        $this->assertFalse($enrolment->user->canMark($enrolment->course));
        $this->assertCount(0, $enrolment->user->courses);
        $this->assertCount(0, $enrolment->course->students);
    }

    public function test_role_checks_cost_one_query(): void
    {
        $user = User::factory()->create();
        $courses = Course::factory()->count(3)->create();

        DB::enableQueryLog();
        $courses->each(fn (Course $course) => $user->canMark($course) || $user->learnsIn($course));

        $this->assertCount(1, DB::getQueryLog());
    }

    public function test_site_role_and_suspension_cannot_be_mass_assigned(): void
    {
        $user = User::factory()->suspended()->create();
        $user->fill(['site_role' => 'admin', 'suspended_at' => null, 'erased_at' => now()])->save();

        $this->assertSame(SiteRole::Member, $user->fresh()->site_role);
        $this->assertNotNull($user->fresh()->suspended_at);
        $this->assertNull($user->fresh()->erased_at);
    }

    public function test_answer_keys_and_secrets_never_serialise(): void
    {
        $answer = QuizAnswer::factory()->create()->fresh();
        $question = QuestionVersion::firstOrFail();
        $course = Course::factory()->create(['enrolment_key' => 'open-sesame'])->fresh();
        $file = File::factory()->create();

        foreach (['toArray' => json_encode([$answer->load('bankQuestion.versions'), $question]), 'attempt' => QuizAttempt::with('answers.bankQuestion.versions', 'quiz.slots.question.versions')->get()->toJson()] as $json) {
            $this->assertStringContainsString('Mercury', $json);
            $this->assertStringNotContainsString('answer_key', $json);
            $this->assertStringNotContainsString('"correct":["', $json);
            $this->assertStringNotContainsString('nearest to the Sun.', $json);
        }

        $this->assertStringNotContainsString('open-sesame', $course->toJson());
        $this->assertStringNotContainsString($file->path, $file->toJson());
        $this->assertSame('open-sesame', $course->enrolment_key);
        $this->assertNotSame('open-sesame', DB::table('courses')->where('id', $course->id)->value('enrolment_key'));
    }

    public function test_late_follows_the_due_date_and_the_extension(): void
    {
        $this->freezeSecond();
        $activity = Activity::factory()->assignment()->create(['due_at' => now()]);
        $submission = Submission::factory()->for($activity)->submitted()->create();

        $this->assertFalse($submission->isLate());
        $this->assertTrue($submission->fill(['submitted_at' => now()->addSecond()])->isLate());
        $this->assertFalse($submission->fill(['extended_until' => now()->addDay()])->isLate());
        $this->assertFalse(Submission::factory()->for($activity)->create()->isLate());
        $this->assertFalse(Submission::factory()->submitted()->create()->isLate());
    }

    public function test_an_attempt_expires_exactly_on_time(): void
    {
        $this->freezeSecond();

        $this->assertFalse(QuizAttempt::factory()->make()->isExpired());
        $this->assertFalse(QuizAttempt::factory()->make(['expires_at' => now()->addSecond()])->isExpired());
        $this->assertTrue(QuizAttempt::factory()->make(['expires_at' => now()])->isExpired());
    }

    public function test_graded_types_get_one_grade_item_named_after_the_activity(): void
    {
        $quiz = Activity::factory()->quiz()->create(['title' => 'Week 1 quiz']);
        Activity::factory()->page()->create();

        $this->assertSame(1, GradeItem::count());
        $this->assertSame('Week 1 quiz', $quiz->gradeItem->displayTitle());
        $this->assertTrue($quiz->gradeItem->course->is($quiz->course));
        $this->assertSame('Paper exam', GradeItem::factory()->create()->displayTitle());
    }

    public function test_only_old_views_and_sign_ins_are_pruned(): void
    {
        foreach (['activity.viewed', 'user.login', 'grade.changed'] as $name) {
            AuditEvent::factory()->create(['name' => $name, 'created_at' => now()->subDays(181)]);
            AuditEvent::factory()->create(['name' => $name, 'created_at' => now()->subDays(179)]);
        }

        $this->artisan('model:prune', ['--model' => [AuditEvent::class]])->assertSuccessful();

        $this->assertSame(4, AuditEvent::count());
        $this->assertSame(2, AuditEvent::where('name', 'grade.changed')->count());
    }

    public function test_class_names_never_enter_the_database(): void
    {
        $submission = Submission::factory()->create();
        $file = File::factory()->for($submission, 'attachable')->create();

        $this->assertSame('submission', $file->attachable_type);
        $this->assertTrue($file->fresh()->attachable->is($submission));

        $this->expectException(ClassMorphViolationException::class);
        (new class extends Post {})->getMorphClass();
    }

    public function test_the_file_of_a_removed_post_still_finds_its_owner(): void
    {
        $post = Post::factory()->create();
        $file = File::factory()->for($post, 'attachable')->create();
        $post->delete();

        $this->assertTrue($file->fresh()->attachable->is($post));
    }

    public function test_enum_labels_read_as_plain_words(): void
    {
        $this->assertSame('Not yet open', Availability::NotYetOpen->label());
        $this->assertSame('Teacher', CourseRole::Teacher->label());
    }
}
