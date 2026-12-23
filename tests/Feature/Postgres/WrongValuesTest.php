<?php

namespace Tests\Feature\Postgres;

use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Enums\CourseRole;
use App\Livewire\Admin\People\UploadUsers;
use App\Livewire\Admin\UserCreate;
use App\Livewire\Assignments\Overrides;
use App\Livewire\Courses\CreateCourse;
use App\Livewire\CourseTools\CopyCourse;
use App\Livewire\Grades\History;
use App\Livewire\Groups\AutoCreateGroups;
use App\Livewire\Notifications\Bell;
use App\Livewire\Notifications\NotificationCentre;
use App\Livewire\Profile\EditBadge;
use App\Livewire\Quizzes\Authoring\Questions;
use App\Livewire\Quizzes\Reports\Overrides as QuizOverrides;
use App\Livewire\Wiki\WikiView;
use App\Models\Activity;
use App\Models\CalendarEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuizSlot;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Models\RecordValue;
use App\Models\Section;
use App\Models\User;
use App\Models\Wiki;
use App\Personal\Subscriptions;
use App\Records\Records;
use App\Wiki\WikiPages;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** SQLite finds nothing when it looks for a word among numbers. PostgreSQL stops with an error, which people see as a broken page. */
class WrongValuesTest extends TestCase
{
    use RefreshDatabase;

    /** Too big for a whole number of four bytes, such as a version or a place in a list. */
    private const BIG = 99999999999;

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

    /** @param  class-string  $page */
    #[DataProvider('notificationActions')]
    public function test_a_notification_that_cannot_exist_is_not_found(string $page, string $action): void
    {
        Livewire::actingAs($this->teacher)->test($page)->call($action, 'abc')->assertNotFound();
    }

    /** @return array<string, array{class-string, string}> */
    public static function notificationActions(): array
    {
        return [
            'open in the bell' => [Bell::class, 'open'],
            'open in the list' => [NotificationCentre::class, 'open'],
            'mark as read' => [NotificationCentre::class, 'markRead'],
            'remove' => [NotificationCentre::class, 'removeNotification'],
        ];
    }

    /** @param  class-string  $form */
    #[DataProvider('choices')]
    public function test_a_choice_that_is_not_a_number_is_refused(string $form, bool $ofCourse, string $field, mixed $value, string $action, string $error): void
    {
        Livewire::actingAs($this->admin)->test($form, $ofCourse ? ['course' => $form === EditBadge::class ? (string) $this->course->id : $this->course] : [])
            ->set($field, $value)->call($action)->assertHasErrors($error);
    }

    /** @return array<string, array{class-string, bool, string, mixed, string, string}> */
    public static function choices(): array
    {
        return [
            'cohort of an upload' => [UploadUsers::class, false, 'cohort', 'abc', 'preview', 'cohort'],
            'cohort of a new account' => [UserCreate::class, false, 'cohort', 'abc', 'save', 'cohort'],
            'category of a new course' => [CreateCourse::class, false, 'form.category_id', 'abc', 'save', 'form.category_id'],
            'category of a copy' => [CopyCourse::class, true, 'category_id', 'abc', 'copy', 'category_id'],
            'grouping of new groups' => [AutoCreateGroups::class, true, 'grouping', 'abc', 'preview', 'grouping'],
            'activity of a badge' => [EditBadge::class, true, 'activities', ['abc'], 'save', 'activities.0'],
        ];
    }

    public function test_a_version_with_too_big_a_number_is_not_found(): void
    {
        $question = Question::factory()->create(['category_id' => QuestionCategory::defaultFor($this->course)->id]);

        $this->actingAs($this->teacher)->get(route('courses.questions.preview', [$this->course, $question, 'version' => self::BIG]))->assertNotFound();

        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $slot = QuizSlot::factory()->create(['activity_id' => $quiz->id, 'question_id' => $question->id]);
        $page = fn () => Livewire::actingAs($this->teacher)->test(Questions::class, ['activity' => $quiz]);
        $page()->call('useVersion', $slot->id, (string) self::BIG)->assertNotFound();
        $page()->call('addHeading', self::BIG)->assertNotFound();
        $page()->call('sortSlot', $slot->id, 0, self::BIG)->assertOk();
    }

    public function test_a_wiki_version_with_too_big_a_number_is_not_found(): void
    {
        $wiki = $this->activity('wiki');
        Wiki::factory()->create(['activity_id' => $wiki->id, 'first_page' => 'Home']);
        WikiPages::write($wiki->fresh(), 'all', 'Home', 'Text', $this->teacher, 0);

        foreach ([['openVersion', self::BIG], ['restoreVersion', self::BIG], ['removeVersion', self::BIG]] as [$action, $number]) {
            Livewire::actingAs($this->teacher)->test(WikiView::class, ['activity' => $wiki->fresh()])->call($action, $number)->assertNotFound();
        }

        Livewire::actingAs($this->teacher)->test(WikiView::class, ['activity' => $wiki->fresh()])
            ->set('from', '1')->set('to', (string) self::BIG)->call('compare')->assertNotFound();
    }

    public function test_an_answer_with_too_big_a_number_is_not_found(): void
    {
        $survey = $this->activity('feedback');

        $this->actingAs($this->teacher)->get(route('feedback.response', [$survey, self::BIG]))->assertNotFound();
    }

    public function test_a_list_where_one_word_belongs_is_not_found(): void
    {
        $this->actingAs($this->teacher);

        foreach ([
            route('courses.questions.create', $this->course),
            route('lesson.pages.create', $this->activity('lesson')),
        ] as $address) {
            $this->get($address.'?type[]=abc')->assertNotFound();
        }

        $this->get(route('assignments.download', Activity::factory()->for($this->course)->assignment()->create()).'?only[]=abc')->assertNotFound();
    }

    /** @param  class-string  $page */
    #[DataProvider('overridePages')]
    public function test_overrides_are_for_people_or_groups_and_nothing_else(string $page, string $type): void
    {
        $activity = Activity::factory()->for($this->course)->{$type}()->create();

        Livewire::actingAs($this->teacher)->test($page, ['activity' => $activity])->set('for', 'abc')->assertOk()->assertSet('for', 'user');
    }

    /** @return array<string, array{class-string, string}> */
    public static function overridePages(): array
    {
        return ['assignment' => [Overrides::class, 'assignment'], 'quiz' => [QuizOverrides::class, 'quiz']];
    }

    public function test_a_day_in_the_year_zero_does_not_break_a_page(): void
    {
        foreach (['/admin/audit?from=0000-01-01', '/admin/audit?to=0000-01-01', '/admin/audit/export?from=0000-01-01', "/courses/{$this->course->id}/reports/logs?day=0000-01-01"] as $address) {
            $this->actingAs($this->admin)->get($address)->assertOk();
        }

        Livewire::test(History::class, ['course' => $this->course])->set('from', '0000-01-01')->assertOk();
    }

    public function test_an_imported_event_that_never_ends_does_not_stop_the_import(): void
    {
        $event = fn (string $title, string $length) => "BEGIN:VEVENT\nSUMMARY:{$title}\nDTSTART:20270101T100000Z\nDURATION:{$length}\nEND:VEVENT\n";
        Subscriptions::add($this->teacher, ['name' => 'Club', 'type' => 'user', 'course_id' => null, 'url' => null, 'interval_minutes' => 0],
            "BEGIN:VCALENDAR\n{$event('Forever', 'P999999999D')}{$event('Lab', 'PT1H')}END:VCALENDAR");

        $this->assertSame(['Lab'], CalendarEvent::pluck('title')->all());
    }

    public function test_a_restored_database_with_a_word_in_a_number_field_still_sorts(): void
    {
        $activity = $this->activity('database');
        RecordSet::factory()->create(['activity_id' => $activity->id]);
        $field = RecordField::create(['activity_id' => $activity->id, 'type' => 'number', 'name' => 'Height', 'position' => 1]);
        RecordSet::whereKey($activity->id)->update(['sort_by' => (string) $field->id]);

        foreach (['2', '3'] as $height) {
            Records::save($activity->fresh(), $this->teacher, ["f{$field->id}" => $height]);
        }

        RecordValue::where('value', '3')->update(['value' => 'tall']);
        $path = Storage::disk('local')->path('course.zip');
        Writer::write($this->course, $path, people: true, files: false);
        $archive = Archive::open($path);
        [$copy] = Restorer::restore($archive, $this->admin, ['title' => 'Copy', 'code' => 'COPY-1', 'category_id' => Category::factory()->create()->id], true);
        $archive->close();

        $this->actingAs($this->admin)->get(route('activities.show', $copy->activities()->sole()))->assertOk()->assertSee('Height');
    }

    private function activity(string $type): Activity
    {
        return Activity::factory()->for(Section::factory()->for($this->course))->create(['type' => $type]);
    }
}
