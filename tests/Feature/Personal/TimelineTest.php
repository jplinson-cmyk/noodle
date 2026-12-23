<?php

namespace Tests\Feature\Personal;

use App\Enums\CourseRole;
use App\Livewire\Calendar\Entries;
use App\Livewire\Home\Blocks\Timeline;
use App\Models\Activity;
use App\Models\AssignmentOverride;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Group;
use App\Models\Post;
use App\Models\QuizOverride;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

class TimelineTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-03-10 08:00:00');
        $this->course = Course::factory()->create(['title' => 'Marine biology']);
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    private function timeline(?User $user = null)
    {
        return Livewire::actingAs(($user ?? $this->student)->fresh())->test(Timeline::class);
    }

    private function activity(string $type, string $title, array $state = []): Activity
    {
        return Activity::factory()->for($this->course)->{$type}()->create(['title' => $title, ...$state]);
    }

    public function test_an_override_for_a_person_or_their_group_moves_the_date(): void
    {
        $essay = $this->activity('assignment', 'Kelp essay', ['due_at' => '2026-03-08 08:00:00', 'closes_at' => '2026-03-09 08:00:00']);
        $quiz = $this->activity('quiz', 'Reef quiz', ['due_at' => '2026-03-12 08:00:00']);
        $mate = User::factory()->enrolledIn($this->course)->create();
        $group = Group::factory()->for($this->course)->create();
        $this->student->groups()->attach($group, ['added_at' => now()]);

        AssignmentOverride::create(['activity_id' => $essay->id, 'user_id' => $this->student->id, 'due_at' => '2026-03-15 08:00:00', 'closes_at' => '2026-03-16 08:00:00']);
        QuizOverride::create(['activity_id' => $quiz->id, 'group_id' => $group->id, 'due_at' => '2026-03-20 08:00:00', 'opens_at' => '2026-03-11 08:00:00']);

        $dates = fn (User $user) => Entries::between($user->fresh(), now()->subMonth(), now()->addMonth())
            ->map(fn (array $entry) => "{$entry['label']} {$entry['title']} {$entry['at']->format('j')}")->sort()->values()->all();

        $this->assertSame(['Closes Kelp essay 16', 'Due Kelp essay 15', 'Due Reef quiz 20', 'Opens Reef quiz 11'], $dates($this->student));
        $this->assertSame(['Closes Kelp essay 9', 'Due Kelp essay 8', 'Due Reef quiz 12'], $dates($mate));

        $this->timeline()->assertSee('Kelp essay')->assertDontSee('Reef quiz'); // the quiz opens tomorrow for this group
        $this->timeline($mate)->assertDontSee('Kelp essay')->assertSee('Reef quiz');
        $this->actingAs($this->student)->get(route('activities.show', $essay))->assertSee('15 Mar 2026')->assertDontSee(' 8 Mar 2026');
        $this->actingAs($mate)->get(route('activities.show', $essay))->assertSee('8 Mar 2026')->assertDontSee('15 Mar 2026');
        $this->assertSame('2026-03-08', $essay->fresh()->due_at->toDateString());
    }

    public function test_work_handed_in_by_the_group_is_done_for_everyone_in_it(): void
    {
        $essay = $this->activity('assignment', 'Team essay', ['due_at' => '2026-03-12 08:00:00']);
        $essay->assignment->update(['team_submission' => true]);
        $mate = User::factory()->enrolledIn($this->course)->create();
        $outsider = User::factory()->enrolledIn($this->course)->create();
        $group = Group::factory()->for($this->course)->create();
        $group->members()->attach([$this->student->id, $mate->id], ['added_at' => now()]);
        Submission::factory()->submitted()->create(['activity_id' => $essay->id, 'user_id' => $mate->id, 'group_id' => $group->id]);

        $this->timeline()->assertDontSee('Team essay');
        $this->timeline($mate)->assertDontSee('Team essay');
        $this->timeline($outsider)->assertSee('Team essay');
        $this->timeline(User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create())->assertSee('1 to mark');
    }

    public function test_work_kept_in_other_tables_also_counts_as_done(): void
    {
        $forum = $this->activity('forum', 'Say hello', ['due_at' => '2026-03-12 08:00:00']);
        $this->timeline()->assertSee('Say hello');

        Post::factory()->for(Discussion::factory()->create(['activity_id' => $forum->id]))->create(['user_id' => $this->student->id]);
        $this->timeline()->assertDontSee('Say hello');
    }

    public function test_it_can_be_sorted_by_course_searched_and_opened_further(): void
    {
        foreach (range(1, 7) as $i) {
            $this->activity('assignment', "Essay {$i}", ['due_at' => now()->addDays($i)]);
        }

        $page = $this->timeline()->assertSeeInOrder(['Essay 1', 'Essay 7'])->call('choose', 'sort', 'courses');
        $page->assertSeeInOrder(['Marine biology', 'Essay 1', 'Essay 5'])->assertDontSee('Essay 6')->call('openCourse', $this->course->id)->assertSee('Essay 7');
        $page->set('search', 'essay 3')->assertSee('Essay 3')->assertDontSee('Essay 4');
        $this->timeline()->assertSet('sort', 'courses');
        $page->call('choose', 'filter', 'nonsense')->assertStatus(422);
    }
}
