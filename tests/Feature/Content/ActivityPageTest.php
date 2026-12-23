<?php

namespace Tests\Feature\Content;

use App\Files\FileStore;
use App\Livewire\Content\ActivityContent;
use App\Livewire\Content\ActivityPage;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Submission;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;

class ActivityPageTest extends ContentTestCase
{
    public function test_each_role_reaches_only_what_it_may(): void
    {
        $activity = Activity::factory()->for($this->section)->page(['body' => 'About tides'])->create(['title' => 'Tides', 'intro' => 'Read **this**']);
        $url = route('activities.show', $activity);

        $this->get($url)->assertRedirect(route('login'));

        foreach (['admin', 'manager', 'teacher', 'assistant', 'student'] as $role) {
            $this->actingAs($this->person($role))->get($url)->assertOk()
                ->assertSee('Tides')->assertSee('About tides')->assertSee('<strong>this</strong>', false);
        }

        foreach (['other', 'teacher elsewhere'] as $role) {
            $this->actingAs($this->person($role))->get($url)->assertNotFound();
        }
    }

    public function test_hidden_and_deleted_activities_are_not_found_for_students(): void
    {
        $hidden = Activity::factory()->for($this->section)->page()->hidden()->create();
        $deleted = Activity::factory()->for($this->section)->page()->create();
        $deleted->delete();
        $inHidden = Activity::factory()->for($this->section)->page()->create();

        $this->actingAs($this->person('student'));
        $this->get(route('activities.show', $hidden))->assertNotFound();
        $this->get(route('activities.show', $deleted))->assertNotFound();

        $this->section->update(['is_visible' => false]);
        $this->get(route('activities.show', $inHidden))->assertNotFound();

        $this->actingAs($this->person('teacher'))->get(route('activities.show', $hidden))->assertOk()->assertSee('Hidden from students');
    }

    public function test_content_is_refused_before_it_opens_and_readable_after_it_closes(): void
    {
        $later = Activity::factory()->for($this->section)->page(['body' => 'Not for you yet'])->notYetOpen()->create();
        $closed = Activity::factory()->for($this->section)->page(['body' => 'Still here'])->closed()->create();

        $this->actingAs($this->person('student'));
        $this->get(route('activities.show', $later))->assertForbidden()->assertDontSee('Not for you yet');
        $this->get(route('activities.show', $closed))->assertOk()->assertSee('Still here')->assertSee('This is closed');

        $this->actingAs($this->person('teacher'))->get(route('activities.show', $later))->assertOk()->assertSee('Not for you yet');
    }

    public function test_opening_records_a_view_for_students_only(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'viewed']);
        $student = $this->person('student');

        $this->actingAs($this->person('teacher'))->get(route('activities.show', $activity));
        $this->assertSame(0, ActivityCompletion::count());

        $this->actingAs($student)->get(route('activities.show', $activity))->assertSee('Done');
        $this->assertSame($student->id, ActivityCompletion::sole()->user_id);
        $this->assertSame(2, AuditEvent::where('name', 'activity.viewed')->count());
    }

    public function test_a_student_ticks_and_unticks_an_activity(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'manual']);
        $page = Livewire::actingAs($this->person('student'))->test(ActivityPage::class, ['activity' => $activity]);

        $this->assertSame(0, ActivityCompletion::count());
        $page->assertSee('Mark as done')->call('toggleComplete')->assertSee('as not done');
        $this->assertSame(1, ActivityCompletion::count());
        $page->call('toggleComplete')->assertSee('Mark as done');
        $this->assertSame(0, ActivityCompletion::count());
    }

    public function test_nobody_can_tick_when_it_is_not_theirs_to_tick(): void
    {
        $viewed = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'viewed']);
        $manual = Activity::factory()->for($this->section)->page()->create(['completion_rule' => 'manual']);

        Livewire::actingAs($this->person('student'))->test(ActivityPage::class, ['activity' => $viewed])
            ->assertDontSee('Mark as done')->call('toggleComplete')->assertForbidden();
        $this->assertSame(1, ActivityCompletion::count());

        foreach (['teacher', 'assistant', 'admin'] as $role) {
            Livewire::actingAs($this->person($role))->test(ActivityPage::class, ['activity' => $manual])
                ->assertDontSee('Mark as done')->call('toggleComplete')->assertForbidden();
        }

        $this->assertSame(1, ActivityCompletion::count());
    }

    public function test_an_open_page_stops_working_once_the_student_is_removed(): void
    {
        $activity = Activity::factory()->for($this->section)->page(['body' => 'Private notes'])->create(['completion_rule' => 'manual']);
        $student = $this->person('student');
        Livewire::actingAs($student);
        $page = Livewire::test(ActivityPage::class, ['activity' => $activity]);
        $content = Livewire::test(ActivityContent::class, ['activity' => $activity])->assertSee('Private notes');

        $student->enrolments()->update(['ended_at' => now()]);
        $this->actingAs($student->fresh());

        $page->call('toggleComplete')->assertNotFound();
        $content->call('$refresh')->assertNotFound();
    }

    public function test_staff_links_and_editing_follow_the_role(): void
    {
        $activity = Activity::factory()->for($this->section)->assignment()->create();
        $url = route('activities.show', $activity);
        $edit = route('activities.edit', $activity);
        $submissions = route('assignments.submissions', $activity);

        $this->actingAs($this->person('student'))->get($url)->assertDontSee($edit)->assertDontSee($submissions);
        $this->actingAs($this->person('assistant'))->get($url)->assertDontSee($edit)->assertSee($submissions);
        $this->actingAs($this->person('teacher'))->get($url)->assertSee($edit)->assertSee($submissions);
    }

    public function test_a_personal_extension_replaces_the_shown_deadline(): void
    {
        $student = $this->person('student');
        $activity = Activity::factory()->for($this->section)->assignment()->closed()->create();
        Submission::factory()->create(['activity_id' => $activity->id, 'user_id' => $student->id, 'extended_until' => now()->addDay()]);

        $this->actingAs($student)->get(route('activities.show', $activity))
            ->assertSee('Your extended deadline:')->assertDontSee('Closed:');
        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))
            ->assertDontSee('Your extended deadline:')->assertSee('Closed:');
    }

    public function test_html_and_script_links_never_reach_the_page(): void
    {
        $body = "<script>alert('body')</script> [click](javascript:alert('link')) <img src=x onerror=alert('img')>";
        $activity = Activity::factory()->for($this->section)->page(['body' => $body])
            ->create(['title' => "<script>alert('title')</script>", 'intro' => "<script>alert('intro')</script>"]);
        $this->section->update(['title' => "<script>alert('section')</script>", 'summary' => "<script>alert('summary')</script>"]);

        $this->actingAs($this->person('student'));

        foreach ([route('activities.show', $activity), route('courses.show', $this->course)] as $url) {
            $this->get($url)->assertOk()
                ->assertDontSee('<script>alert(', false)->assertDontSee('href="javascript:', false)->assertDontSee('<img src=x', false);
        }
    }

    public function test_a_link_opens_in_a_new_tab(): void
    {
        $activity = Activity::factory()->for($this->section)->link(['url' => 'https://example.com/tides'])->create();

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))
            ->assertSee('href="https://example.com/tides"', false)->assertSee('target="_blank"', false)->assertSee('noopener', false);
    }

    public function test_a_file_follows_the_rules_of_its_activity(): void
    {
        Storage::fake('local');
        $activity = Activity::factory()->for($this->section)->create();
        $file = FileStore::store($activity, UploadedFile::fake()->create('tides.pdf', 10, 'application/pdf'), 'content', $this->person('teacher'));
        $student = $this->person('student');
        $url = route('files.show', $file);

        $this->get($url)->assertRedirect(route('login'));
        $this->actingAs($student)->get(route('activities.show', $activity))->assertSee('tides.pdf')->assertSee($url);
        $this->get($url)->assertOk();
        $this->actingAs($this->person('other'))->get($url)->assertNotFound();

        $this->actingAs($student);
        $activity->update(['opens_at' => now()->addDay()]);
        $this->get($url)->assertForbidden();
        $activity->update(['opens_at' => null, 'is_visible' => false]);
        $this->get($url)->assertNotFound();
        $activity->update(['is_visible' => true]);
        $student->enrolments()->update(['ended_at' => now()]);
        $this->actingAs($student->fresh())->get($url)->assertNotFound();
    }
}
