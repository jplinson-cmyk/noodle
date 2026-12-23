<?php

namespace Tests\Feature\Postgres;

use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Glossary\Entries;
use App\Livewire\Forums\SearchForum;
use App\Livewire\Glossary\GlossaryHome;
use App\Livewire\Messages\Messenger;
use App\Livewire\Notifications\NotificationCentre;
use App\Livewire\Quizzes\Reports\Grades;
use App\Livewire\Records\RecordList;
use App\Messages\Conversations;
use App\Messages\People;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Glossary;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Models\User;
use App\Quizzes\Attempts;
use App\Quizzes\Authoring\Bank;
use App\Records\Records;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

/** PostgreSQL puts empty values, equal values and backslashes elsewhere than SQLite unless a query says where. */
class SearchAndSortTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $ada;

    private User $ben;

    protected function setUp(): void
    {
        parent::setUp();

        $this->freezeSecond();
        $this->course = Course::factory()->create();
        $this->teacher = $this->member('Tara', CourseRole::Teacher);
        $this->ada = $this->member('Ada');
        $this->ben = $this->member('Ben');
    }

    private function member(string $name, CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create(['name' => $name]);
    }

    public function test_notifications_of_the_same_second_are_on_one_page_only(): void
    {
        DB::table('notifications')->insert(array_map(fn (int $number) => [
            'id' => (string) Str::uuid(), 'type' => 'test', 'notifiable_type' => $this->ada->getMorphClass(), 'notifiable_id' => $this->ada->id,
            'data' => json_encode(['title' => "Note {$number}", 'text' => '', 'url' => '/']), 'created_at' => now()->subMinutes($number % 5), 'updated_at' => now(),
        ], range(1, 150)));

        $seen = collect(range(1, 8))->flatMap(fn (int $page) => Livewire::actingAs($this->ada)->withQueryParams(['page' => $page])
            ->test(NotificationCentre::class)->viewData('notifications')->pluck('id'));

        $this->assertCount(150, $seen);
        $this->assertCount(150, $seen->unique());
    }

    #[TestWith(['text', 'Zebra', 'apple'])]
    #[TestWith(['number', '10', '-999999999999999'])]
    public function test_entries_without_an_answer_come_before_the_lowest(string $type, string $high, string $low): void
    {
        $activity = Activity::factory()->for($this->course)->create(['type' => 'database']);
        RecordSet::factory()->create(['activity_id' => $activity->id]);
        $field = RecordField::create(['activity_id' => $activity->id, 'type' => $type, 'name' => 'Field', 'position' => 1]);
        $add = fn (?string $answer) => Records::save($activity->fresh(), $this->ada, ["f{$field->id}" => $answer])->id;
        [$highest, $empty, $lowest] = [$add($high), $add(null), $add($low)];

        $list = Livewire::actingAs($this->ada)->test(RecordList::class, ['activity' => $activity->fresh()])->set('sort', (string) $field->id);

        $this->assertSame([$empty, $lowest, $highest], $list->viewData('records')->pluck('id')->all());
        $this->assertSame([$highest, $lowest, $empty], $list->set('order', 'desc')->viewData('records')->pluck('id')->all());
    }

    #[TestWith(['started'])]
    #[TestWith(['completed'])]
    public function test_students_without_an_attempt_stay_together_when_sorting_by_time(string $column): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        Question::factory()->inQuiz($quiz, [])->create();
        Attempts::submit(Attempts::start($quiz->fresh(), $this->ada));
        $this->travel(1)->hours();
        Attempts::submit(Attempts::start($quiz->fresh(), $this->member('Cleo')));

        $report = Livewire::actingAs($this->teacher)->test(Grades::class, ['activity' => $quiz->fresh()])->set('who', 'either')->call('sortBy', $column);

        $this->assertSame(['Ben', 'Ada', 'Cleo'], $report->viewData('people')->pluck('name')->all());
        $this->assertSame(['Cleo', 'Ada', 'Ben'], $report->call('sortBy', $column)->viewData('people')->pluck('name')->all());
    }

    /** Two people who ask each other at the same moment have two rows, and only one of them gets accepted. */
    public function test_a_contact_who_also_asked_is_still_a_contact(): void
    {
        foreach ([[$this->ada, $this->ben, now()], [$this->ben, $this->ada, null]] as [$from, $to, $accepted]) {
            DB::table('contacts')->insert(['user_id' => $from->id, 'contact_id' => $to->id, 'accepted_at' => $accepted]);
        }

        $this->assertSame('contact', People::relation($this->ada, $this->ben));
        $this->assertSame('contact', People::relation($this->ben, $this->ada));
    }

    public function test_a_backslash_is_found_like_any_other_character(): void
    {
        $category = QuestionCategory::defaultFor($this->course);
        $question = Question::factory()->for($category, 'category')->version(['name' => 'Circle', 'text' => 'Work out $2\pi r$ now'])->create();
        $found = function (string $words): array {
            $query = Bank::questions($this->course);
            Bank::search($query, $words);

            return $query->pluck('id')->all();
        };
        $this->assertSame([$question->id], $found('2\PI'));
        $this->assertSame([], $found('2pi'));

        $forum = Activity::factory()->for($this->course)->forum()->create();
        Discussions::start($forum, $this->ada, 'Circles', 'It is 2\pi r');
        Livewire::actingAs($this->ben)->test(SearchForum::class, ['activity' => $forum->fresh()])->set('words', '2\pi')->assertSee('1 message found');

        Conversations::send(Conversations::between($this->ada, $this->ben), $this->ada, 'Is it 2\pi r?');
        Livewire::test(Messenger::class)->set('search', '2\pi')->assertDontSee('No messages found');
    }

    public function test_glossary_entries_with_a_backslash_are_found(): void
    {
        $activity = Activity::factory()->for($this->course)->create(['type' => 'glossary']);
        Glossary::create(['activity_id' => $activity->id]);
        Entries::save($activity->fresh(), $this->teacher, null, [
            'concept' => 'C:\temp', 'definition' => 'A folder', 'aliases' => [], 'categories' => [],
            'is_linked' => false, 'is_case_sensitive' => false, 'is_whole_word' => true,
        ]);

        Livewire::actingAs($this->ben)->test(GlossaryHome::class, ['activity' => $activity->fresh()])->set('search', 'C:\temp')->assertViewHas('entries', fn ($entries) => $entries->total() === 1);
    }
}
