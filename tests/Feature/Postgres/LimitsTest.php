<?php

namespace Tests\Feature\Postgres;

use App\Backups\Archive;
use App\Backups\BadBackup;
use App\Backups\Restorer;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Category;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\Section;
use App\Models\User;
use App\Models\Wiki;
use App\Models\WikiPage;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Authoring\Transfer;
use App\Support\Text;
use App\Wiki\WikiPages;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;
use ZipArchive;

/** SQLite takes any length, any number and any byte. PostgreSQL does not, so these must never reach it. */
class LimitsTest extends TestCase
{
    use RefreshDatabase;

    private const string BIG = '99999999999999999999';

    private Course $course;

    private User $teacher;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->admin = User::factory()->admin()->create();
    }

    public function test_a_number_too_big_for_an_id_is_a_page_that_does_not_exist(): void
    {
        $big = self::BIG;
        $activity = $this->activity('page')->id;

        $this->assertSame([], $this->problems([
            "/activities/$activity/feedback/responses/$big",
            "/activities/$activity/glossary/entries/$big",
            "/activities/$activity/glossary/entries/$big/edit",
            "/activities/$activity/lesson/pages/$big/edit",
            "/lti/grades/$big",
            "/admin/categories/$big/edit",
            "/courses/$big",
            "/activities/$big",
            "/courses/$big/backups",
            "/backups/$big/download",
            "/admin/cohorts/$big",
            "/admin/policies/$big",
            "/admin/policies/$big/agreements",
            "/account/data/$big",
            "/policies/$big",
            "/invitations/$big/abc",
            "/badges/$big/edit",
            "/courses/{$this->course->id}/questions/$big/edit",
            "/courses/{$this->course->id}/questions/$big/preview",
            "/quiz-files/$big",
            "/messages/$big",
            "/activities/$activity/workshop/submissions/$big",
            "/activities/$activity/workshop/submissions/$big/assess",
        ], 404));
    }

    public function test_a_number_too_big_for_an_id_in_a_filter_finds_nothing(): void
    {
        $big = self::BIG;
        $course = "/courses/{$this->course->id}";

        $this->assertSame([], $this->problems([
            "/admin/audit?person=$big", "/admin/audit?course=$big", "/admin/users?cohort=$big", "/calendar?course=$big", "/courses?category=$big",
            "/admin/courses?category=$big", "/admin/courses?course=$big", "$course/participants?group=$big", "$course/groups/overview?group=$big",
            "$course/groups/overview?grouping=$big", "$course/grades/history?student=$big", "$course/grades/history?item=$big",
            "$course/grades/single?item=$big", "$course/grades/single?student=$big", "$course/grades/user?student=$big",
            "$course/reports/logs?person=$big", "$course/reports/logs?activityId=$big", "$course/reports/participation?activityId=$big",
            "$course/reports/activity?group=$big", "$course?section=$big", "/messages?user=$big", "$course/questions?category=$big",
        ]));
    }

    public function test_broken_letters_in_an_address_or_a_form_are_replaced(): void
    {
        $this->assertSame([], $this->problems([
            '/admin/users?q=%FF', '/admin/audit?event=%FF', '/courses?search=%FF', '/courses?search=a%00b',
            "/courses/{$this->course->id}/participants?search=%FF", "/activities/{$this->wiki()->id}?title=%FF",
        ]));

        auth()->logout();
        $this->post('/login', ['email' => "a\xFF@example.com", 'password' => 'x'])->assertRedirect();
        $this->post('/forgot-password', ['email' => "a\xFF@example.com"])->assertRedirect();
    }

    public function test_text_after_a_zero_byte_is_kept(): void
    {
        $page = $this->actingAs($this->teacher)->get(route('profile.edit'))->assertOk()->getContent();
        preg_match('/wire:snapshot="([^"]*settings\.profile[^"]*)"/', $page, $snapshot);

        // A real request, because Livewire::test() skips the middleware.
        $this->withHeader('X-Livewire', '1')->postJson(app('livewire')->getUpdateUri(), ['components' => [[
            'snapshot' => html_entity_decode($snapshot[1], ENT_QUOTES),
            'updates' => ['name' => "Ann\0 Example"],
            'calls' => [['method' => 'updateProfileInformation', 'params' => [], 'metadata' => []]],
        ]]])->assertOk();

        $this->assertSame('Ann Example', $this->teacher->fresh()->name);
    }

    public function test_text_after_a_zero_byte_in_a_file_is_kept(): void
    {
        Transfer::import('gift', "::Pla\0net:: Which is\0 a planet? {=Mars ~The Sun}", QuestionCategory::defaultFor($this->course), $this->teacher, true, false, true);
        $this->assertSame(['Planet', 'Which is a planet?'], array_values(Question::sole()->latestVersion->only('name', 'text')));

        $this->assertSame('Zoë', Text::ofFile("\u{FEFF}Z\0oë"));
        $this->assertSame('Zoë', Text::ofFile("Z\0o\xEB"));
    }

    public function test_a_wiki_title_that_grows_in_small_letters_still_fits(): void
    {
        $wiki = $this->wiki();
        $title = str_repeat('İ', WikiPages::TITLE_LENGTH);

        $page = WikiPages::write($wiki, 'all', $title, 'Text', $this->teacher, 0);
        $this->assertTrue($page->is(WikiPages::find($wiki, 'all', $title)));
        WikiPages::remove($page);
        $this->assertNull(WikiPages::find($wiki, 'all', $title));
        $this->assertSame($title, WikiPage::withTrashed()->sole()->title);
    }

    public function test_decimals_add_up_and_round_the_same(): void
    {
        $item = GradeItem::factory()->create(['course_id' => $this->course->id]);

        foreach ([1.00, 1.01, 33.33, 66.67] as $points) {
            Grade::factory()->for($item)->create(['points' => $points, 'user_id' => User::factory()->enrolledIn($this->course)->create()->id]);
        }

        $all = GradeBook::statistics(GradeItem::whereKey($item->id)->get(), User::query(), $this->admin)->sole();
        $this->assertSame([25.5025, 1.0, 66.67], [(float) $all->average, (float) $all->lowest, (float) $all->highest]);

        // 0.1 + 0.2 + 0.705 of 3 is exactly half a hundredth, so any difference in the sum shows.
        $attempt = QuizAttempt::factory()->graded()->create();
        GradeBook::itemFor($attempt->activity)->update(['max_points' => 3]);
        QuizAnswer::factory()->count(3)->sequence(['points' => 0.1], ['points' => 0.2], ['points' => 0.705])->create(['quiz_attempt_id' => $attempt->id, 'max_points' => 1]);
        AttemptGrader::recordScore($attempt->activity->fresh(), $attempt->user);
        $this->assertSame('1.01', Grade::where('user_id', $attempt->user_id)->sole()->points);
    }

    public function test_a_backup_with_values_that_do_not_fit_is_called_damaged(): void
    {
        if (DB::getDriverName() === 'sqlite') {
            $this->markTestSkipped('SQLite takes any length and any number.');
        }

        $course = ['id' => 1, 'title' => 'x', 'code' => 'x', 'format' => 'sections'];
        $section = ['id' => 5, 'course_id' => 1, 'title' => 'S', 'position' => 1];
        $item = ['id' => 7, 'course_id' => 1, 'title' => 'G', 'position' => 1, 'max_points' => 10];
        $before = Course::withTrashed()->count();
        $as = ['title' => 'Copy', 'code' => 'COPY', 'category_id' => Category::factory()->create()->id];

        foreach ([
            'long text' => ['22001', ['sections' => [['title' => str_repeat('a', 201)] + $section]]],
            'a big whole number' => ['22003', ['sections' => [['position' => 99999999999] + $section]]],
            'a big number' => ['22003', ['grade_items' => [['max_points' => 123456789.5] + $item]]],
        ] as $what => [$code, $tables]) {
            $path = tempnam(sys_get_temp_dir(), 'noodle');
            $zip = new ZipArchive;
            $zip->open($path, ZipArchive::OVERWRITE);
            $zip->addFromString('manifest.json', json_encode([
                'format' => Archive::FORMAT, 'version' => Archive::VERSION, 'title' => 'x', 'code' => 'x', 'created_at' => '2026-01-01T00:00:00Z',
                'people' => false, 'files' => false, 'sections' => 1, 'activities' => 0,
            ]));

            foreach (['courses' => [$course]] + $tables as $table => $rows) {
                $zip->addFromString("data/{$table}.jsonl", implode('', array_map(fn (array $row) => json_encode($row)."\n", $rows)));
            }

            $zip->close();
            $archive = Archive::open($path);

            try {
                Restorer::restore($archive, $this->admin, $as, people: false);
                $this->fail("Accepted: $what");
            } catch (BadBackup $e) {
                $this->assertSame([$code, $before], [$e->getPrevious()?->getCode(), Course::withTrashed()->count()], $what);
            } finally {
                $archive->close();
                unlink($path);
            }
        }
    }

    private function activity(string $type): Activity
    {
        return Activity::factory()->for(Section::factory()->for($this->course))->create(['type' => $type]);
    }

    private function wiki(): Activity
    {
        return tap($this->activity('wiki'), fn (Activity $wiki) => Wiki::factory()->create(['activity_id' => $wiki->id]));
    }

    /**
     * @param  list<string>  $addresses
     * @return array<string, string> what went wrong, by address
     */
    private function problems(array $addresses, ?int $expected = null): array
    {
        $problems = [];

        foreach ($addresses as $address) {
            DB::beginTransaction(); // PostgreSQL refuses everything after an error until it is rolled back
            $answer = $this->actingAs($this->admin)->get($address);
            DB::rollBack();

            if ($expected === null ? $answer->status() >= 500 : $answer->status() !== $expected) {
                $problems[$address] = $answer->status().' '.mb_substr((string) $answer->exception?->getMessage(), 0, 100);
            }
        }

        return $problems;
    }
}
