<?php

namespace Tests\Feature\Personal;

use App\Badges\Badges;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Livewire\Profile\BadgeList;
use App\Livewire\Profile\EditBadge;
use App\Livewire\Profile\MyBadges;
use App\Models\Activity;
use App\Models\Badge;
use App\Models\BadgeAward;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\File;
use App\Models\User;
use App\Notifications\Profile\BadgeAwarded;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use Tests\TestCase;

class BadgesTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $student;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        Storage::fake('local');
        $this->course = Course::factory()->create();
        $this->student = User::factory()->enrolledIn($this->course)->create(['name' => 'Kai Reef']);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
    }

    private function badge(array $criteria, array $state = []): Badge
    {
        return Badge::factory()->create(['course_id' => $this->course->id, 'status' => 'active', 'criteria' => $criteria, ...$state]);
    }

    /** @return list<int> badge ids */
    private function heldBy(User $user): array
    {
        return BadgeAward::where('user_id', $user->id)->orderBy('badge_id')->pluck('badge_id')->all();
    }

    public function test_finishing_activities_earns_the_badges_that_ask_for_all_or_any_of_them(): void
    {
        [$one, $two] = Activity::factory()->count(2)->for($this->course)->page()->create(['completion_rule' => CompletionRule::Viewed]);
        $all = $this->badge(['activities' => [$one->id, $two->id], 'all' => true]);
        $any = $this->badge(['activities' => [$one->id, $two->id], 'all' => false]);
        $this->badge(['activities' => [$one->id]], ['status' => 'draft']);
        $this->badge(['manual' => true]);

        Completion::record($one, $this->student, 'viewed');
        $this->assertSame([$any->id], $this->heldBy($this->student));

        Completion::record($two, $this->student, 'viewed');
        $this->assertSame([$all->id, $any->id], $this->heldBy($this->student));

        Badges::review(); // a second look gives nothing twice
        $this->assertDatabaseCount('badge_awards', 2);
        Notification::assertSentToTimes($this->student, BadgeAwarded::class, 2);
    }

    public function test_finishing_the_course_earns_its_badge_for_students_who_are_still_in_it(): void
    {
        $badge = $this->badge(['course' => true]);
        $left = Enrolment::factory()->for($this->course)->ended()->create();
        $left->update(['completed_at' => now()]);
        $this->student->enrolments()->first()->update(['completed_at' => now()]);

        $this->assertSame([$badge->id], $this->heldBy($this->student));
        $this->assertDatabaseCount('badge_awards', 1);
    }

    public function test_a_teacher_makes_a_badge_switches_it_on_and_gives_it_by_hand(): void
    {
        Livewire::actingAs($this->teacher)->test(EditBadge::class, ['course' => (string) $this->course->id])
            ->call('save')->assertHasErrors(['name', 'description', 'image'])->assertSeeHtml('sticky-footer')
            ->set('name', 'Diver')->set('description', 'Can dive')->set('image', UploadedFile::fake()->image('b.png'))->set('message_body', 'Well done')->set('tags', 'Ocean, ocean, Safety')
            ->call('save')->assertHasNoErrors()->assertRedirect();

        $badge = Badge::sole();
        $this->assertSame(['draft', $this->course->id, $this->teacher->id], [$badge->status, $badge->course_id, $badge->created_by]);
        $this->actingAs($this->student)->get(route('files.show', File::sole()))->assertNotFound(); // still a draft

        $page = Livewire::actingAs($this->teacher)->test(EditBadge::class, ['badge' => (string) $badge->id]);
        $page->call('give', $this->student->id)->assertStatus(422);

        $page = Livewire::test(EditBadge::class, ['badge' => (string) $badge->id])->call('switchOn')->assertHasNoErrors();
        $page->set('search', 'kai')->assertSee('Kai Reef')->call('give', $this->student->id);
        $this->assertSame([$badge->id], $this->heldBy($this->student));
        $this->get(route('badges.edit', $badge->id))->assertOk()->assertSee('Kai Reef');
        $this->actingAs($this->student)->get(route('files.show', File::sole()))->assertOk();
        $this->assertSame(['Ocean', 'Safety'], $badge->tags);
        $this->get(route('badges.show', BadgeAward::sole()->hash))->assertSee('Safety');
        Notification::assertSentTo($this->student, fn (BadgeAwarded $note) => in_array('Well done', $note->toMail($this->student)->introLines, true));

        // The ways to earn it are now fixed, and an outsider cannot get it.
        Livewire::actingAs($this->teacher)->test(EditBadge::class, ['badge' => (string) $badge->id])
            ->set('manual', false)->set('name', 'Master diver')->call('save')->assertHasNoErrors()
            ->call('give', User::factory()->create()->id)->assertNotFound();
        $this->assertSame(['Master diver', true], [$badge->fresh()->name, $badge->fresh()->criteria['manual']]);

        Livewire::test(EditBadge::class, ['badge' => (string) $badge->id])->call('delete')->assertStatus(422);
        Livewire::test(EditBadge::class, ['badge' => (string) $badge->id])->call('takeBack', BadgeAward::sole()->id);
        $this->assertDatabaseCount('badge_awards', 0);
        Livewire::test(EditBadge::class, ['badge' => (string) $badge->id])->call('delete')->assertRedirect(route('badges.course', $this->course));
        $this->assertDatabaseCount('files', 0);
    }

    public function test_a_badge_needs_a_way_to_earn_it_and_only_activities_of_its_own_course(): void
    {
        $foreign = Activity::factory()->for(Course::factory())->page()->create(['completion_rule' => CompletionRule::Viewed]);
        $form = Livewire::actingAs($this->teacher)->test(EditBadge::class, ['course' => (string) $this->course->id])
            ->set('name', 'A')->set('description', 'B')->set('manual', false)->set('activities', [(string) $foreign->id]);

        $form->call('save')->assertHasErrors(['activities.0', 'image']);
        $form->set('activities', [])->set('image', UploadedFile::fake()->image('a.png'))->call('save')->assertHasNoErrors();
        Livewire::test(EditBadge::class, ['badge' => (string) Badge::sole()->id])->call('switchOn')->assertHasErrors('manual');
        $this->assertSame('draft', Badge::sole()->status);
    }

    public function test_who_may_run_badges(): void
    {
        $badge = $this->badge(['manual' => true]);
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $otherTeacher = User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create();

        foreach ([$this->student, $assistant, $otherTeacher] as $user) {
            $this->actingAs($user);
            $this->get(route('badges.edit', $badge->id))->assertNotFound();
            $this->get(route('badges.create', $this->course))->assertNotFound();
            $this->get(route('badges.site'))->assertNotFound();
            $this->get(route('badges.site.create'))->assertNotFound();
        }

        $this->actingAs($this->teacher)->get(route('badges.create', $this->course))->assertOk();
        $this->get(route('badges.site.create'))->assertNotFound();
        $this->actingAs(User::factory()->manager()->create());
        $this->get(route('badges.site'))->assertOk();
        $this->get(route('badges.site.create'))->assertOk();
        $this->get(route('badges.edit', $badge->id))->assertOk();
    }

    public function test_students_see_only_badges_they_can_earn(): void
    {
        $this->badge(['manual' => true], ['name' => 'Open badge']);
        $this->badge(['manual' => true], ['name' => 'Draft badge', 'status' => 'draft']);

        $this->actingAs($this->student)->get(route('badges.course', $this->course))->assertOk()->assertSee('Open badge')->assertDontSee('Draft badge');
        $this->actingAs($this->teacher)->get(route('badges.course', $this->course))->assertSee('Draft badge');
        $this->actingAs(User::factory()->create())->get(route('badges.course', Course::factory()->unpublished()->create()))->assertNotFound();
    }

    public function test_the_list_names_the_activities_without_a_query_for_each_badge(): void
    {
        $hidden = Activity::factory()->for($this->course)->page()->hidden()->create(['title' => 'Secret page']);
        $add = fn (string $title) => $this->badge(['activities' => [Activity::factory()->for($this->course)->page()->create(['title' => $title])->id, $hidden->id], 'all' => true]);
        $queries = function (): int {
            $count = 0;
            DB::listen(function () use (&$count) {
                $count++;
            });
            Livewire::actingAs($this->student->fresh())->test(BadgeList::class, ['course' => (string) $this->course->id])
                ->assertSee('Complete all of these: Reef map.')->assertDontSee('Secret page');

            return $count;
        };

        $add('Reef map');
        $queries(); // fills what is kept for the whole request
        $before = $queries();
        array_map($add, ['Kelp quiz', 'Tide table', 'Dive log']);
        $this->assertSame($before, $queries());
    }

    public function test_a_private_badge_is_hidden_from_others(): void
    {
        $badge = $this->badge(['manual' => true], ['name' => 'Diver']);
        Badges::give($badge, $this->student);
        $award = BadgeAward::sole();
        $mate = User::factory()->enrolledIn($this->course)->create();

        $this->actingAs($mate)->get(route('badges.show', $award->hash))->assertOk()->assertSee('Kai Reef');
        $this->get(route('user.show', $this->student))->assertSee('Diver');
        Livewire::actingAs($mate)->test(MyBadges::class)->call('show', $award->id, false)->assertNotFound();

        Livewire::actingAs($this->student)->test(MyBadges::class)->assertSee('Diver')->call('show', $award->id, false);
        $this->get(route('badges.show', $award->hash))->assertOk();
        $this->actingAs($this->teacher)->get(route('badges.show', $award->hash))->assertOk();
        $this->actingAs($mate)->get(route('badges.show', $award->hash))->assertNotFound();
        $this->get(route('user.show', $this->student))->assertDontSee('Diver');
    }
}
