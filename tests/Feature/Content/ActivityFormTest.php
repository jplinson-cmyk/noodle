<?php

namespace Tests\Feature\Content;

use App\Activities\ActivityTypes;
use App\Content\LinkType;
use App\Files\FileStore;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\File;
use App\Models\Page;
use App\Models\Section;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class ActivityFormTest extends ContentTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
    }

    private function create(string $type, ?User $as = null): Testable
    {
        return Livewire::actingAs($as ?? $this->person('teacher'))->test(CreateActivity::class, [
            'course' => $this->course, 'section' => $this->section, 'type' => $type,
        ])->set('title', 'New thing');
    }

    private function edit(Activity $activity): Testable
    {
        return Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity]);
    }

    public function test_dates_come_right_after_the_general_section(): void
    {
        $this->create('page')->assertSeeInOrder(['General', 'Dates', 'Content', 'Appearance', 'Common settings']);
    }

    public function test_only_people_who_can_edit_the_course_reach_the_form(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create();
        $urls = [
            route('activities.create', [$this->course, $this->section, 'page']),
            route('activities.edit', $activity),
        ];

        foreach (['admin' => 200, 'manager' => 200, 'teacher' => 200, 'assistant' => 403, 'student' => 403, 'other' => 404, 'teacher elsewhere' => 404] as $role => $status) {
            $this->actingAs($this->person($role));

            foreach ($urls as $url) {
                $this->get($url)->assertStatus($status);
            }
        }
    }

    public function test_the_section_in_the_address_must_belong_to_the_course(): void
    {
        $elsewhere = Section::factory()->create();

        $this->actingAs($this->person('teacher'))
            ->get(route('activities.create', [$this->course, $elsewhere, 'page']))->assertNotFound();
    }

    public function test_an_unknown_type_is_not_found(): void
    {
        $this->actingAs($this->person('teacher'))
            ->get(route('activities.create', [$this->course, $this->section, 'nonsense']))->assertNotFound();
    }

    public function test_the_form_opens_for_every_registered_type(): void
    {
        $this->actingAs($this->person('teacher'));

        foreach (ActivityTypes::all() as $key => $type) {
            $this->get(route('activities.create', [$this->course, $this->section, $key]))
                ->assertOk()->assertSee('Add '.$type->label());
        }
    }

    public function test_an_empty_page_says_what_is_missing(): void
    {
        $this->create('page')->set('title', 'Welcome')->call('save')
            ->assertHasErrors(['settings.body' => 'required_without'])
            ->assertSee('Write some content or add an image.');
    }

    public function test_a_teacher_creates_a_page_with_times_in_their_own_timezone(): void
    {
        $teacher = $this->person('teacher');
        $teacher->forceFill(['timezone' => 'Asia/Dhaka'])->save();

        $this->create('page', $teacher)
            ->set('settings.body', '# Hello')
            ->set('opens_at', '2027-01-10T09:00')->set('due_at', '2027-01-12T09:00')->set('closes_at', '2027-01-12T09:00')
            ->set('completion_rule', 'viewed')
            ->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $this->assertSame('page', $activity->type);
        $this->assertSame($this->section->id, $activity->section_id);
        $this->assertSame('# Hello', $activity->page->body);
        $this->assertSame('2027-01-10 03:00', $activity->opens_at->format('Y-m-d H:i'));
        $this->assertTrue(AuditEvent::where('name', 'activity.created')->where('user_id', $teacher->id)->exists());
    }

    public function test_saving_twice_makes_one_activity(): void
    {
        $this->create('link')->set('settings.url', 'https://example.com')
            ->call('save')->call('save')->assertHasNoErrors();

        $this->assertSame(1, Activity::count());
    }

    public function test_shared_fields_are_checked(): void
    {
        $this->create('page')
            ->set('title', '')->set('settings.body', '')->set('completion_rule', 'passed')->set('opens_at', 'soon')
            ->call('save')
            ->assertHasErrors(['title', 'settings.body', 'completion_rule', 'opens_at']);

        $this->assertSame(0, Activity::count());
    }

    public function test_dates_must_be_in_order(): void
    {
        $form = $this->create('page')->set('settings.body', 'Text');

        $form->set('opens_at', '2027-01-10T09:00')->set('due_at', '2027-01-10T09:00')
            ->call('save')->assertHasErrors('due_at');

        $form->set('due_at', '2027-01-11T09:00')->set('closes_at', '2027-01-11T08:59')
            ->call('save')->assertHasErrors('closes_at');

        $form->set('due_at', '')->set('closes_at', '2027-01-10T09:00')
            ->call('save')->assertHasErrors('closes_at');

        $form->set('closes_at', '2027-01-10T09:01')->call('save')->assertHasNoErrors();
    }

    public function test_a_link_accepts_only_web_addresses(): void
    {
        $form = $this->create('link');

        foreach (['', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'example'] as $bad) {
            $form->set('settings.url', $bad)->call('save')->assertHasErrors('settings.url');
        }

        $form->set('settings.url', 'https://example.com/tides')->call('save')->assertHasNoErrors();
        $this->assertSame('https://example.com/tides', Activity::sole()->link->url);
    }

    public function test_a_file_activity_needs_an_allowed_file_and_keeps_what_was_typed(): void
    {
        Settings::set('max_upload_mb', 1);
        $form = $this->create('file')->set('title', 'Tide tables');

        $form->call('save')->assertHasErrors('settings.file');
        $this->assertSame(0, Activity::count());

        $form->set('settings.file', UploadedFile::fake()->create('big.pdf', 1500, 'application/pdf'))
            ->call('save')->assertHasErrors('settings.file')->assertSet('title', 'Tide tables');

        $form->set('settings.file', UploadedFile::fake()->createWithContent('page.html', '<html><script>1</script></html>'))
            ->call('save')->assertHasErrors('settings.file');

        $form->set('settings.file', UploadedFile::fake()->create('tides.pdf', 100, 'application/pdf'))
            ->call('save')->assertHasNoErrors();
        $this->assertSame('tides.pdf', Activity::sole()->files()->sole()->name);
    }

    public function test_replacing_a_file_keeps_the_activity_and_its_completions(): void
    {
        $activity = Activity::factory()->for($this->section)->create();
        $old = FileStore::store($activity, UploadedFile::fake()->create('old.pdf', 10, 'application/pdf'), 'content', $this->person('teacher'));
        ActivityCompletion::factory()->create(['activity_id' => $activity->id]);

        $this->edit($activity)->assertSee('old.pdf')
            ->set('settings.file', UploadedFile::fake()->create('new.pdf', 10, 'application/pdf'))
            ->call('save')->assertHasNoErrors();

        $this->assertSame('new.pdf', $activity->files()->sole()->name);
        $this->assertNull($old->fresh());
        $this->assertSame(1, $activity->completions()->count());
    }

    public function test_editing_a_file_activity_without_a_new_file_keeps_the_old_one(): void
    {
        $activity = Activity::factory()->for($this->section)->create();
        FileStore::store($activity, UploadedFile::fake()->create('old.pdf', 10, 'application/pdf'), 'content', $this->person('teacher'));

        $this->edit($activity)->set('title', 'Renamed')->call('save')->assertHasNoErrors();

        $this->assertSame('Renamed', $activity->fresh()->title);
        $this->assertSame('old.pdf', $activity->files()->sole()->name);
    }

    public function test_a_page_image_needs_a_description_and_goes_when_its_text_goes(): void
    {
        $form = $this->create('page')->set('settings.body', 'Coral')->set('settings.image', UploadedFile::fake()->image('reef.png'));

        $form->call('save')->assertHasErrors('settings.image_alt');
        $form->set('settings.image_alt', 'A [bright] reef')->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $file = $activity->files()->sole();
        $this->assertStringContainsString('(/files/'.$file->id.')', $activity->page->body);

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))
            ->assertSee('src="/files/'.$file->id.'"', false)->assertSee('alt="A [bright] reef"', false);

        $this->edit($activity)->set('title', 'Reefs')->call('save')->assertHasNoErrors();
        $this->assertNotNull($file->fresh());

        $this->edit($activity)->set('settings.body', 'Coral only')->call('save')->assertHasNoErrors();
        $this->assertNull($file->fresh());
        Storage::disk('local')->assertMissing($file->path);
    }

    public function test_a_page_image_must_be_an_image(): void
    {
        $this->create('page')->set('settings.body', 'Coral')->set('settings.image_alt', 'x')
            ->set('settings.image', UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf'))
            ->call('save')->assertHasErrors('settings.image');

        $this->assertSame(0, File::count());
    }

    public function test_editing_changes_the_activity_and_can_move_it_to_another_section(): void
    {
        $activity = Activity::factory()->for($this->section)->page(['body' => 'Old'])->create(['due_at' => '2027-01-12 09:00:00']);
        $second = Section::factory()->for($this->course)->create();
        $there = Activity::factory()->for($second)->create();

        $this->edit($activity)->assertSet('settings.body', 'Old')
            ->set('title', 'New title')->set('settings.body', 'New')->set('section_id', $second->id)
            ->call('save')->assertHasNoErrors()->assertRedirect(route('activities.show', $activity));

        $activity->refresh();
        $this->assertSame('New title', $activity->title);
        $this->assertSame('New', $activity->page->body);
        $this->assertSame('2027-01-12 09:00', $activity->due_at->format('Y-m-d H:i'));
        $this->assertSame([$there->id, $activity->id], $second->activities()->pluck('id')->all());
        $this->assertSame(1, Page::count());
    }

    public function test_an_activity_cannot_be_moved_to_another_course_or_a_deleted_section(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create();
        $deleted = Section::factory()->for($this->course)->create();
        $deleted->delete();

        foreach ([Section::factory()->create()->id, $deleted->id, 'x', ''] as $bad) {
            $this->edit($activity)->set('section_id', $bad)->call('save')->assertHasErrors('section_id');
        }

        $this->assertSame($this->section->id, $activity->fresh()->section_id);
    }

    public function test_the_course_type_and_activity_cannot_be_swapped_by_the_browser(): void
    {
        foreach (['course' => 999, 'activity' => 999, 'type' => 'quiz'] as $property => $value) {
            try {
                $this->create('page')->set($property, $value);
                $this->fail("{$property} is not locked.");
            } catch (CannotUpdateLockedPropertyException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_saving_is_refused_once_the_teacher_role_ends(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create(['title' => 'Original']);
        $teacher = $this->person('teacher');
        $form = Livewire::actingAs($teacher)->test(EditActivity::class, ['activity' => $activity]);

        $teacher->enrolments()->update(['role' => 'student']);
        $this->actingAs($teacher->fresh());

        $form->call('save')->assertForbidden();
        $this->assertSame('Original', $activity->fresh()->title);
    }

    public function test_saving_is_refused_once_the_activity_is_deleted(): void
    {
        $activity = Activity::factory()->for($this->section)->page()->create(['title' => 'Original']);
        $form = $this->edit($activity)->set('title', 'Changed');

        $activity->delete();

        $form->call('save')->assertNotFound();
        $this->assertSame('Original', Activity::withTrashed()->sole()->title);
    }

    public function test_nothing_can_be_added_once_the_course_is_deleted(): void
    {
        $form = $this->create('link')->set('settings.url', 'https://example.com');

        $this->course->delete();

        $form->call('save')->assertNotFound();
        $this->assertSame(0, Activity::count());
    }

    public function test_settings_without_a_rule_never_reach_the_type(): void
    {
        $spy = new class extends LinkType
        {
            public array $received = [];

            public function save(Activity $a, array $settings): void
            {
                $this->received = $settings;
            }
        };
        $this->app->instance(LinkType::class, $spy);

        $this->create('link')->set('settings.url', 'https://example.com')->set('settings.activity_id', 999)
            ->call('save')->assertHasNoErrors();

        $this->assertSame('https://example.com', $spy->received['url']);
        $this->assertArrayNotHasKey('activity_id', $spy->received);
    }
}
