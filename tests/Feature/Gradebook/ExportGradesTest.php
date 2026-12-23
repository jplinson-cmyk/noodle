<?php

namespace Tests\Feature\Gradebook;

use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\GradeItem;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ExportGradesTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create(['code' => 'BIO 101']);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
    }

    public function test_it_holds_names_emails_marks_and_totals_of_active_students(): void
    {
        $essay = GradeItem::factory()->for($this->course)->create(['title' => 'Essay', 'weight' => 40]);
        GradeItem::factory()->for($this->course)->create(['title' => 'Exam', 'weight' => 60]);
        $amina = User::factory()->enrolledIn($this->course)->create(['name' => 'Amina "Mina" Khan, Jr', 'email' => 'amina@example.com']);
        User::factory()->enrolledIn($this->course)->create(['name' => 'Zed', 'email' => 'zed@example.com']);
        $left = Enrolment::factory()->for($this->course)->ended()->create()->user;
        GradeBook::record($essay, $amina, 72.5, null, $this->teacher);

        $response = $this->actingAs($this->teacher)->get(route('grades.export', $this->course))
            ->assertOk()->assertDownload('bio-101-grades.csv');

        $this->assertSame([
            ['Name', 'Email', 'Essay (100)', 'Exam (100)', 'Total %', 'Share marked %'],
            ['Amina "Mina" Khan, Jr', 'amina@example.com', '72.50', '', '72.50', '40.00'],
            ['Zed', 'zed@example.com', '', '', '', '0.00'],
        ], $this->rows($response->streamedContent()));
        $this->assertStringNotContainsString($left->email, $response->streamedContent());
    }

    public function test_cells_cannot_run_as_formulas(): void
    {
        GradeItem::factory()->for($this->course)->create(['title' => '@SUM(A1)']);
        foreach (['=HYPERLINK("http://x")', '+1', '-1', ' =1+1'] as $name) {
            User::factory()->enrolledIn($this->course)->create(['name' => $name]);
        }

        $rows = $this->rows($this->actingAs($this->teacher)->get(route('grades.export', $this->course))->streamedContent());

        $this->assertSame("'@SUM(A1) (100)", $rows[0][2]);
        $this->assertEqualsCanonicalizing(["'=HYPERLINK(\"http://x\")", "'+1", "'-1", "' =1+1"], array_column(array_slice($rows, 1), 0));
    }

    #[DataProvider('access')]
    public function test_who_can_export(string $who, int $status): void
    {
        $user = match ($who) {
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'assistant' => User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create(),
            'student' => User::factory()->enrolledIn($this->course)->create(),
            'teacher of another course' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create(),
        };

        $this->actingAs($user)->get(route('grades.export', $this->course))->assertStatus($status);
    }

    public static function access(): array
    {
        return [['admin', 200], ['manager', 200], ['assistant', 200], ['student', 403], ['teacher of another course', 404]];
    }

    public function test_signed_out_visitors_get_no_file(): void
    {
        $this->get(route('grades.export', $this->course))->assertRedirect(route('login'));
    }

    /** @return list<list<string>> */
    private function rows(string $csv): array
    {
        $this->assertStringStartsWith("\xEF\xBB\xBF", $csv);

        return array_map(
            fn (string $line) => str_getcsv($line, ',', '"', ''),
            explode("\n", trim(substr($csv, 3))),
        );
    }
}
